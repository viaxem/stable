use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Json, Response},
};
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header::{HeaderValue, CONTENT_TYPE, HOST, ORIGIN},
};
use serde_json::json;
use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::Instant,
};
use url::Url;
use crate::config::*;
use crate::http::{route_body_limit_bytes, AppState, InflightBodyGuard, json_error};

pub(crate) struct RateLimiter {
    pub(crate) buckets: HashMap<IpAddr, VecDeque<Instant>>,
    pub(crate) order: VecDeque<IpAddr>,
    pub(crate) last_prune_at: Option<Instant>,
}

impl RateLimiter {
    pub(crate) fn new() -> Self {
        Self {
            buckets: HashMap::new(),
            order: VecDeque::new(),
            last_prune_at: None,
        }
    }

    pub(crate) fn prune(&mut self, now: Instant) {
        self.buckets.retain(|_, list| {
            while let Some(&front) = list.front() {
                if now.duration_since(front) >= RATE_LIMIT_WINDOW {
                    list.pop_front();
                } else {
                    break;
                }
            }
            !list.is_empty()
        });
        let buckets = &self.buckets;
        self.order.retain(|ip| buckets.contains_key(ip));
        self.last_prune_at = Some(now);
    }

    pub(crate) fn check(&mut self, ip: IpAddr, now: Instant, max_requests: usize) -> bool {
        let should_prune = self.buckets.len() > 500
            && self
                .last_prune_at
                .map(|t| now.duration_since(t) >= RATE_PRUNE_INTERVAL)
                .unwrap_or(true);
        if should_prune {
            self.prune(now);
        }
        if !self.buckets.contains_key(&ip) && self.buckets.len() >= MAX_RATE_BUCKETS {
            self.prune(now);
            while self.buckets.len() >= MAX_RATE_BUCKETS {
                if let Some(evicted) = self.order.pop_front() {
                    self.buckets.remove(&evicted);
                } else {
                    break;
                }
            }
        }
        let is_new = !self.buckets.contains_key(&ip);
        let entry = self.buckets.entry(ip).or_default();
        if is_new {
            self.order.push_back(ip);
        }
        while let Some(&front) = entry.front() {
            if now.duration_since(front) >= RATE_LIMIT_WINDOW {
                entry.pop_front();
            } else {
                break;
            }
        }
        if entry.len() >= max_requests {
            return false;
        }
        entry.push_back(now);
        true
    }
}

pub(crate) fn clean_authority_host(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

pub(crate) fn canonical_dns_host(raw: &str) -> String {
    let without_zone = raw.split('%').next().unwrap_or(raw);
    clean_authority_host(without_zone)
}

pub(crate) fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

pub(crate) struct DnsPinCache {
    pub(crate) entries: HashMap<String, (Vec<IpAddr>, Instant)>,
    pub(crate) order: VecDeque<String>,
    pub(crate) capacity: usize,
}

impl DnsPinCache {
    pub(crate) fn new(capacity: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            capacity: capacity.max(1),
        }
    }

    pub(crate) fn prune_expired(&mut self, now: Instant) {
        self.entries.retain(|_, (_, expires_at)| now < *expires_at);
        let entries = &self.entries;
        self.order.retain(|k| entries.contains_key(k));
    }

    pub(crate) fn remove(&mut self, host: &str) {
        let key = canonical_dns_host(host);
        self.entries.remove(&key);
        self.order.retain(|k| k != &key);
    }

    pub(crate) fn get_valid(&mut self, host: &str, now: Instant) -> Option<Vec<IpAddr>> {
        let key = canonical_dns_host(host);
        if let Some((addrs, expires_at)) = self.entries.get(&key) {
            if now < *expires_at {
                let result = addrs.clone();
                self.order.retain(|k| k != &key);
                self.order.push_back(key);
                return Some(result);
            }
        }
        self.entries.remove(&key);
        self.order.retain(|k| k != &key);
        None
    }

    pub(crate) fn insert(&mut self, host: &str, addrs: Vec<IpAddr>, now: Instant) {
        self.prune_expired(now);
        let key = canonical_dns_host(host);
        if !self.entries.contains_key(&key) {
            while self.entries.len() >= self.capacity {
                if let Some(oldest) = self.order.pop_front() {
                    self.entries.remove(&oldest);
                } else {
                    break;
                }
            }
            self.order.push_back(key.clone());
        }
        self.entries.insert(key, (addrs, now + DNS_CACHE_TTL));
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }
}

pub(crate) struct ValidatedDnsResolver {
    pub(crate) cache: Arc<Mutex<DnsPinCache>>,
}

impl Resolve for ValidatedDnsResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let raw_name = name.as_str();
        if raw_name.contains('%') {
            return Box::pin(async {
                Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Zone identifiers in endpoint hostnames are not allowed.",
                )) as Box<dyn std::error::Error + Send + Sync>)
            });
        }
        let host = canonical_dns_host(raw_name);
        let cache = self.cache.clone();
        Box::pin(async move {
            let now = Instant::now();
            let cached = cache
                .lock()
                .ok()
                .and_then(|mut c| c.get_valid(&host, now));
            let ips = match cached {
                Some(list) => {
                    for ip in &list {
                        if is_blocked_ip(*ip) {
                            if let Ok(mut guard) = cache.lock() {
                                guard.remove(&host);
                            }
                            return Err(Box::new(std::io::Error::new(
                                std::io::ErrorKind::PermissionDenied,
                                "Endpoint hostname resolves to a private or loopback address.",
                            ))
                                as Box<dyn std::error::Error + Send + Sync>);
                        }
                    }
                    list
                }
                None => {
                    let mut resolved: Vec<IpAddr> =
                        tokio::net::lookup_host((host.as_str(), 0))
                            .await
                            .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { Box::new(e) })?
                            .map(|sa| sa.ip())
                            .collect();
                    if resolved.is_empty() {
                        return Err(Box::new(std::io::Error::new(
                            std::io::ErrorKind::NotFound,
                            "Endpoint hostname resolved to no addresses.",
                        ))
                            as Box<dyn std::error::Error + Send + Sync>);
                    }
                    for ip in &resolved {
                        if is_blocked_ip(*ip) {
                            return Err(Box::new(std::io::Error::new(
                                std::io::ErrorKind::PermissionDenied,
                                "Endpoint hostname resolves to a private or loopback address.",
                            ))
                                as Box<dyn std::error::Error + Send + Sync>);
                        }
                    }
                    resolved.sort_by_key(|ip| if ip.is_ipv4() { 0u8 } else { 1u8 });
                    if let Ok(mut guard) = cache.lock() {
                        guard.insert(&host, resolved.clone(), now);
                    }
                    resolved
                }
            };
            let addrs: Addrs = Box::new(ips.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(addrs)
        })
    }
}

pub(crate) fn is_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

pub(crate) fn redact_secrets(raw: &str) -> String {
    let mut s = raw.to_string();
    // Redact Google API keys (AIza...) and word-bounded sk- / sk_ant_ / ghp_ keys
    for (prefix, min_len, need_boundary) in [
        ("AIza", 24usize, false),
        ("sk-", 19usize, true),
        ("sk_ant_", 23usize, true),
        ("ghp_", 24usize, true),
    ] {
        let mut out = String::with_capacity(s.len());
        let bytes = s.as_bytes();
        let pbytes = prefix.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            let boundary_ok = !need_boundary || i == 0 || !is_word_char(bytes[i - 1]);
            if boundary_ok && bytes[i..].starts_with(pbytes) {
                let mut j = i + pbytes.len();
                while j < bytes.len() {
                    let b = bytes[j];
                    if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                        j += 1;
                    } else {
                        break;
                    }
                }
                if j - i >= min_len {
                    out.push_str("[redacted]");
                    i = j;
                    continue;
                }
            }
            if let Some(ch) = s[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
        s = out;
    }
    // Redact word-bounded Bearer <token> (case-insensitive).
    // Safe to index `lower` with byte offsets from `s` because `to_ascii_lowercase` preserves byte lengths 1:1.
    let mut out = String::with_capacity(s.len());
    let lower = s.to_ascii_lowercase();
    let lbytes = lower.as_bytes();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let boundary_ok = i == 0 || !is_word_char(bytes[i - 1]);
        if boundary_ok && lbytes[i..].starts_with(b"bearer") {
            let mut ws = i + 6;
            while ws < bytes.len() && bytes[ws].is_ascii_whitespace() {
                ws += 1;
            }
            if ws > i + 6 && ws < bytes.len() {
                let mut tok_end = ws;
                while tok_end < bytes.len()
                    && !matches!(
                        bytes[tok_end],
                        b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b'"' | b'\'' | b')' | b']' | b'}'
                    )
                {
                    tok_end += 1;
                }
                out.push_str("Bearer [redacted]");
                i = tok_end;
                continue;
            }
        }
        if let Some(ch) = s[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    // Redact header/JSON-style api_key, apiKey, x-goog-api-key values.
    let mut final_out = String::with_capacity(out.len());
    let lower_out = out.to_ascii_lowercase();
    let obytes = out.as_bytes();
    let lobytes = lower_out.as_bytes();
    let mut k = 0;
    while k < obytes.len() {
        let matched = [
            b"\"api_key\"".as_slice(),
            b"\"apikey\"".as_slice(),
            b"\"x-goog-api-key\"".as_slice(),
            b"\"authorization\"".as_slice(),
            b"x-goog-api-key".as_slice(),
            b"authorization".as_slice(),
        ]
        .into_iter()
        .find(|pat| {
            if !lobytes[k..].starts_with(pat) {
                return false;
            }
            if !pat.starts_with(b"\"") && k > 0 {
                let prev = obytes[k - 1];
                if prev.is_ascii_alphanumeric() || prev == b'_' || prev == b'-' {
                    return false;
                }
            }
            true
        });
        if let Some(pat) = matched {
            let mut p = k + pat.len();
            while p < obytes.len() && (obytes[p] == b' ' || obytes[p] == b'\t') {
                p += 1;
            }
            if p < obytes.len() && (obytes[p] == b':' || obytes[p] == b'=') {
                let sep_end = p + 1;
                let mut v = sep_end;
                while v < obytes.len() && (obytes[v] == b' ' || obytes[v] == b'\t') {
                    v += 1;
                }
                let is_auth_key = pat == b"authorization" || pat == b"\"authorization\"";
                let already_redacted_bearer = is_auth_key
                    && (lobytes[v..].starts_with(b"bearer [redacted]")
                        || lobytes[v..].starts_with(b"\"bearer [redacted]\""));
                if !already_redacted_bearer {
                    final_out.push_str(&out[k..v]);
                    if v < obytes.len() && obytes[v] == b'"' {
                        let mut end_q = v + 1;
                        while end_q < obytes.len() && obytes[end_q] != b'"' {
                            end_q += 1;
                        }
                        if end_q < obytes.len() {
                            final_out.push_str("\"[redacted]\"");
                            k = end_q + 1;
                            continue;
                        }
                    } else {
                        let mut end_v = v;
                        while end_v < obytes.len()
                            && !matches!(obytes[end_v], b' ' | b'\t' | b'\r' | b'\n' | b',' | b';')
                        {
                            end_v += 1;
                        }
                        if is_auth_key {
                            let scheme = &lobytes[v..end_v];
                            if matches!(
                                scheme,
                                b"basic"
                                    | b"token"
                                    | b"apikey"
                                    | b"api-key"
                                    | b"digest"
                                    | b"oauth"
                                    | b"hmac"
                            ) {
                                let mut ws = end_v;
                                while ws < obytes.len()
                                    && (obytes[ws] == b' ' || obytes[ws] == b'\t')
                                {
                                    ws += 1;
                                }
                                if ws > end_v && ws < obytes.len() {
                                    let mut cred_end = ws;
                                    while cred_end < obytes.len()
                                        && !matches!(
                                            obytes[cred_end],
                                            b' ' | b'\t' | b'\r' | b'\n' | b',' | b';'
                                        )
                                    {
                                        cred_end += 1;
                                    }
                                    if cred_end > ws {
                                        end_v = cred_end;
                                    }
                                }
                            }
                        }
                        final_out.push_str("[redacted]");
                        k = end_v;
                        continue;
                    }
                }
            }
        }
        if let Some(ch) = out[k..].chars().next() {
            final_out.push(ch);
            k += ch.len_utf8();
        } else {
            break;
        }
    }
    final_out
}

pub(crate) fn sanitize_upstream_error(raw: &str, status: StatusCode) -> String {
    let redacted = redact_secrets(raw);
    let mut out = String::with_capacity(redacted.len().min(380));
    let mut prev_space = true;
    let bytes = redacted.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Only strip well-formed <...> tags so an unclosed '<' never truncates remaining text.
            let limit = (i + 257).min(bytes.len());
            let mut close_idx: Option<usize> = None;
            let mut j = i + 1;
            while j < limit {
                if bytes[j] == b'<' || bytes[j] == b'\n' {
                    break;
                }
                if bytes[j] == b'>' {
                    close_idx = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(end) = close_idx {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                i = end + 1;
                continue;
            }
            out.push('<');
            prev_space = false;
            i += 1;
            continue;
        }
        let ch = match redacted[i..].chars().next() {
            Some(c) => c,
            None => break,
        };
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
        i += ch.len_utf8();
    }
    let trimmed = out.trim();
    if trimmed.is_empty() {
        return format!("Upstream returned HTTP {status}.");
    }
    let mut chars = trimmed.chars();
    let snippet: String = chars.by_ref().take(360).collect();
    if chars.next().is_some() {
        format!("{snippet}…")
    } else {
        snippet
    }
}


pub(crate) fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len: u64 = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (dst, word) in w.iter_mut().zip(chunk.as_chunks::<4>().0) {
            *dst = u32::from_be_bytes(*word);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub(crate) fn timing_safe_token_match(expected: &str, actual: &str) -> bool {
    let a = sha256(expected.as_bytes());
    let b = sha256(actual.as_bytes());
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    std::hint::black_box(diff) == 0
}

pub(crate) fn parse_trust_proxy_hops(raw: Option<&str>, has_k_service: bool) -> usize {
    let val = raw.unwrap_or("").trim().to_ascii_lowercase();
    if val == "false" || val == "0" {
        return 0;
    }
    if let Ok(n) = val.parse::<usize>() {
        return n;
    }
    if val == "true" || has_k_service {
        return 1;
    }
    0
}

pub(crate) fn resolve_client_ip(headers: &HeaderMap, peer: IpAddr, trust_proxy_hops: usize) -> IpAddr {
    if trust_proxy_hops == 0 {
        return peer;
    }
    let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) else {
        return peer;
    };
    let mut valid_from_right: Vec<IpAddr> = Vec::new();
    for part in xff.rsplit(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.parse::<IpAddr>() {
            Ok(ip) => valid_from_right.push(ip),
            Err(_) => break,
        }
        if valid_from_right.len() >= trust_proxy_hops {
            break;
        }
    }
    valid_from_right.last().copied().unwrap_or(peer)
}

pub(crate) fn split_host_and_port(authority: &str) -> (&str, Option<u16>) {
    let trimmed = authority.trim();
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(end) = rest.find(']') {
            let host = &rest[..end];
            let port_part = &rest[end + 1..];
            if port_part.is_empty() {
                return (host, None);
            }
            if let Some(p_str) = port_part.strip_prefix(':') {
                if !p_str.is_empty() && p_str.bytes().all(|b| b.is_ascii_digit()) {
                    if let Ok(port) = p_str.parse::<u16>() {
                        return (host, Some(port));
                    }
                }
            }
            return (trimmed, None);
        }
        return (trimmed, None);
    }
    if let Some((host, port_str)) = trimmed.rsplit_once(':') {
        if !host.contains(':')
            && !port_str.is_empty()
            && port_str.bytes().all(|b| b.is_ascii_digit())
        {
            if let Ok(port) = port_str.parse::<u16>() {
                return (host, Some(port));
            }
        }
    }
    (trimmed, None)
}

pub(crate) fn is_allowed_cloud_run_hostname(clean: &str, app_url_hostname: &str) -> bool {
    if app_url_hostname.is_empty() {
        return false;
    }
    if clean == app_url_hostname {
        return true;
    }
    if let Some(rest) = app_url_hostname.strip_prefix("ais-dev-") {
        return clean.strip_prefix("ais-pre-") == Some(rest);
    }
    if let Some(rest) = app_url_hostname.strip_prefix("ais-pre-") {
        return clean.strip_prefix("ais-dev-") == Some(rest);
    }
    false
}

pub(crate) fn resolve_body_reserve_bytes(declared_len: Option<usize>, route_limit: usize) -> usize {
    declared_len.unwrap_or(route_limit)
}

#[cfg(test)]
pub(crate) fn is_same_origin_request(headers: &HeaderMap, trust_proxy_hops: usize) -> bool {
    is_same_origin_request_with_env(headers, trust_proxy_hops, false)
}

#[cfg(test)]
pub(crate) fn is_same_origin_request_with_env(
    headers: &HeaderMap,
    trust_proxy_hops: usize,
    is_cloud_run: bool,
) -> bool {
    is_same_origin_request_inner(headers, trust_proxy_hops, is_cloud_run, "", None)
}

pub(crate) fn is_same_origin_request_with_state(headers: &HeaderMap, state: &AppState) -> bool {
    is_same_origin_request_inner(
        headers,
        state.trust_proxy_hops,
        state.is_cloud_run,
        &state.app_url_hostname,
        Some(state),
    )
}

pub(crate) fn is_same_origin_request_inner(
    headers: &HeaderMap,
    trust_proxy_hops: usize,
    is_cloud_run: bool,
    app_url_hostname: &str,
    host_allowlist_state: Option<&AppState>,
) -> bool {
    if let Some(origin_raw) = headers.get(ORIGIN) {
        let Ok(origin_str) = origin_raw.to_str() else {
            return false;
        };
        let origin_trimmed = origin_str.trim();
        if origin_trimmed.is_empty() || origin_trimmed.eq_ignore_ascii_case("null") {
            return false;
        }
        let Ok(parsed) = Url::parse(origin_trimmed) else {
            return false;
        };
        let scheme = parsed.scheme();
        if scheme != "http" && scheme != "https" {
            return false;
        }
        let Some(origin_host) = parsed.host_str() else {
            return false;
        };
        let Some(host_raw) = headers.get(HOST).and_then(|v| v.to_str().ok()) else {
            return false;
        };
        let (req_host, req_port) = split_host_and_port(host_raw);
        let origin_host_clean = clean_authority_host(origin_host);
        let mut effective_host_clean = clean_authority_host(req_host);
        let mut effective_port = req_port;
        if origin_host_clean != effective_host_clean && trust_proxy_hops > 0 {
            if let Some(fwd_host_raw) = headers
                .get("x-forwarded-host")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.split(',').next())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let (fwd_host, fwd_port) = split_host_and_port(fwd_host_raw);
                let fwd_host_clean = clean_authority_host(fwd_host);
                let fwd_allowed = match host_allowlist_state {
                    Some(st) => is_allowed_request_host_header(fwd_host_raw, st),
                    None => is_cloud_run
                        && is_allowed_cloud_run_hostname(&fwd_host_clean, app_url_hostname),
                };
                if fwd_host_clean == origin_host_clean && fwd_allowed {
                    effective_host_clean = fwd_host_clean;
                    effective_port = fwd_port;
                }
            } else if is_cloud_run
                && is_loopback_bind_host(&effective_host_clean)
                && is_allowed_cloud_run_hostname(&origin_host_clean, app_url_hostname)
            {
                effective_host_clean = origin_host_clean.clone();
                effective_port = None;
            }
        }
        if origin_host_clean != effective_host_clean {
            return false;
        }
        let origin_port = parsed.port_or_known_default();
        let expected_port = effective_port.or_else(|| {
            if trust_proxy_hops > 0 {
                let proto = headers
                    .get("x-forwarded-proto")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.split(',').next())
                    .map(|s| s.trim().to_ascii_lowercase());
                match proto.as_deref() {
                    Some("https") => Some(443),
                    Some("http") => Some(80),
                    _ if is_cloud_run && scheme == "https" => Some(443),
                    _ => Some(80),
                }
            } else {
                Some(80)
            }
        });
        if trust_proxy_hops == 0 && scheme == "https" && effective_port.is_none() {
            return false;
        }
        return origin_port == expected_port;
    }

    if let Some(fetch_site) = headers
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim())
    {
        if fetch_site.eq_ignore_ascii_case("cross-site") {
            return false;
        }
    }
    true
}


pub(crate) enum PathKind {
    NoCacheRoot,
    Api,
    Assets,
    Other,
}

pub(crate) fn classify_path(path: &str) -> PathKind {
    if path == "/" || path == "/index.html" || path == "/sw.js" || path == "/manifest.webmanifest" {
        PathKind::NoCacheRoot
    } else if path.starts_with("/api/") || path == "/api" {
        PathKind::Api
    } else if path.starts_with("/assets/") {
        PathKind::Assets
    } else {
        PathKind::Other
    }
}

pub(crate) fn is_loopback_bind_host(raw_host: &str) -> bool {
    let clean = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean == "localhost"
        || clean == "127.0.0.1"
        || clean == "::1"
        || clean.ends_with(".localhost")
    {
        return true;
    }
    clean
        .parse::<Ipv4Addr>()
        .map(|ip| ip.octets()[0] == 127)
        .unwrap_or(false)
}

pub(crate) fn is_allowed_request_host_header(host_raw: &str, state: &AppState) -> bool {
    let (req_host, _) = split_host_and_port(host_raw);
    let clean = clean_authority_host(req_host);
    if clean.is_empty() {
        return false;
    }
    if is_loopback_bind_host(&clean) {
        return true;
    }
    let configured = clean_authority_host(&state.configured_host);
    if !configured.is_empty() && configured != "0.0.0.0" && configured != "::" && clean == configured
    {
        return true;
    }
    if state.allowed_hosts.iter().any(|entry| {
        let normalized_entry = entry.trim_start_matches('[').trim_end_matches(']');
        if let Some(suffix) = normalized_entry.strip_prefix('.') {
            clean == suffix || clean.ends_with(normalized_entry)
        } else {
            clean == normalized_entry
        }
    }) {
        return true;
    }
    if state.is_cloud_run {
        return is_allowed_cloud_run_hostname(&clean, &state.app_url_hostname);
    }
    false
}

pub(crate) fn is_allowed_request_host(headers: &HeaderMap, state: &AppState) -> bool {
    let Some(host_raw) = headers.get(HOST).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    is_allowed_request_host_header(host_raw, state)
}

pub(crate) fn is_json_content_type(headers: &HeaderMap) -> bool {
    let Some(raw) = headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let mime = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime == "application/json" || mime.ends_with("+json")
}

pub(crate) fn is_octet_stream_content_type(headers: &HeaderMap) -> bool {
    let Some(raw) = headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let mime = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime == "application/octet-stream"
}

pub(crate) fn is_known_json_mutating_api_path(path: &str) -> bool {
    matches!(
        path,
        "/api/test/gemini"
            | "/api/models/gemini"
            | "/api/chat/gemini"
            | "/api/test/anthropic"
            | "/api/models/anthropic"
            | "/api/chat/anthropic"
            | "/api/models/openai"
            | "/api/chat/openai"
            | "/api/audio/speech"
            | "/api/audio/transcriptions"
            | "/api/embeddings"
    )
}

pub(crate) async fn api_guard(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    if (path == "/api" || path.starts_with("/api/")) && path != "/api/health" {
        let is_mutating = !matches!(req.method(), &Method::GET | &Method::HEAD | &Method::OPTIONS);
        if !state.access_token.is_empty() {
            let provided = req
                .headers()
                .get("x-stable-token")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .unwrap_or("");
            if provided.is_empty() || !timing_safe_token_match(&state.access_token, provided) {
                let mut resp = (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({
                        "error": "Unauthorized: invalid access token.",
                        "authRequired": true,
                    })),
                )
                    .into_response();
                resp.headers_mut().insert(
                    "x-stable-auth-required",
                    HeaderValue::from_static("1"),
                );
                return resp;
            }
        } else {
            if !is_allowed_request_host(req.headers(), &state) {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "Untrusted Host header rejected when STABLE_ACCESS_TOKEN is unset.",
                );
            }
            if is_mutating && !is_same_origin_request_with_state(req.headers(), &state) {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "Cross-origin API requests are blocked when STABLE_ACCESS_TOKEN is unset.",
                );
            }
        }
        let now = Instant::now();
        let ip = resolve_client_ip(req.headers(), addr.ip(), state.trust_proxy_hops);
        let allowed = state
            .rate_limiter
            .lock()
            .map(|mut limiter| limiter.check(ip, now, state.rate_limit_max))
            .unwrap_or(false);
        if !allowed {
            return json_error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many requests. Please wait a moment and try again.",
            );
        }
        if path == "/api/vault" || path.starts_with("/api/vault/") {
            let vault_allowed = state
                .vault_rate_limiter
                .lock()
                .map(|mut limiter| limiter.check(ip, now, state.vault_rate_limit_max))
                .unwrap_or(false);
            if !vault_allowed {
                return json_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Too many vault sync requests. Please wait a moment and try again.",
                );
            }
        }
        let mut _body_guard: Option<InflightBodyGuard> = None;
        if is_mutating {
            if path == "/api/vault/push" {
                if !is_octet_stream_content_type(req.headers()) {
                    return json_error(
                        StatusCode::UNSUPPORTED_MEDIA_TYPE,
                        "Content-Type must be application/octet-stream.",
                    );
                }
            } else if is_known_json_mutating_api_path(path) && !is_json_content_type(req.headers()) {
                return json_error(
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    "Content-Type must be application/json.",
                );
            }
            let route_limit = route_body_limit_bytes(path);
            let declared_len = req
                .headers()
                .get(axum::http::header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<usize>().ok());
            if let Some(len) = declared_len {
                if len > route_limit {
                    return json_error(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "Request payload exceeds route size limit.",
                    );
                }
            }
            let reserve_bytes = resolve_body_reserve_bytes(declared_len, route_limit);
            match InflightBodyGuard::try_reserve(state.inflight_body_bytes.clone(), reserve_bytes) {
                Some(guard) => _body_guard = Some(guard),
                None => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "Server memory budget busy. Please retry shortly.",
                    );
                }
            }
        }
        return next.run(req).await;
    }
    next.run(req).await
}

pub(crate) async fn security_headers(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Response {
    let kind = classify_path(req.uri().path());
    let mut resp = next.run(req).await;
    let status = resp.status();
    let is_html = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.to_ascii_lowercase().starts_with("text/html"))
        .unwrap_or(false);

    let headers = resp.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert(
        "permissions-policy",
        HeaderValue::from_static("camera=(), microphone=(self), geolocation=(), payment=()"),
    );
    headers.insert(
        "x-permitted-cross-domain-policies",
        HeaderValue::from_static("none"),
    );
    if state.is_prod {
        headers.insert("content-security-policy", HeaderValue::from_static(PROD_CSP));
    }
    match kind {
        PathKind::NoCacheRoot => {
            headers.insert("cache-control", HeaderValue::from_static("no-cache"));
        }
        PathKind::Api => {
            headers.insert("cache-control", HeaderValue::from_static("no-store"));
        }
        PathKind::Assets => {
            if is_html {
                headers.insert("cache-control", HeaderValue::from_static("no-cache"));
            } else if status.is_success() {
                headers.insert(
                    "cache-control",
                    HeaderValue::from_static("public, max-age=31536000, immutable"),
                );
            }
        }
        PathKind::Other => {
            if is_html {
                headers.insert("cache-control", HeaderValue::from_static("no-cache"));
            } else if status.is_success() {
                headers.insert(
                    "cache-control",
                    HeaderValue::from_static("public, max-age=86400"),
                );
            }
        }
    }
    resp
}


pub(crate) fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 127
        || a == 10
        || a == 0
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

pub(crate) fn is_blocked_ipv6(ipv6: Ipv6Addr) -> bool {
    if ipv6.is_loopback() || ipv6.is_unspecified() || ipv6.is_multicast() {
        return true;
    }
    if let Some(mapped) = ipv6.to_ipv4_mapped() {
        return is_blocked_ipv4(mapped);
    }
    if let Some(compat) = ipv6.to_ipv4() {
        return is_blocked_ipv4(compat);
    }
    let segs = ipv6.segments();
    let [s0, s1, s2, s3, s4, s5, _, _] = segs;
    // Discard-only 100::/64 (RFC 6666)
    if s0 == 0x0100 && s1 == 0 && s2 == 0 && s3 == 0 {
        return true;
    }
    // NAT64 well-known 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if s0 == 0x0064 && s1 == 0xff9b && ((s2 == 0 && s3 == 0 && s4 == 0 && s5 == 0) || s2 == 0x0001) {
        return true;
    }
    // Teredo 2001:0000::/32, ORCHIDv2 2001:20::/28, Documentation 2001:db8::/32
    if s0 == 0x2001 && (s1 == 0x0000 || (s1 & 0xfff0) == 0x0020 || s1 == 0x0db8) {
        return true;
    }
    // 6to4 2002::/16
    if s0 == 0x2002 {
        return true;
    }
    // Link-local fe80::/10, deprecated site-local fec0::/10, unique local fc00::/7
    (s0 & 0xffc0) == 0xfe80 || (s0 & 0xffc0) == 0xfec0 || (s0 & 0xfe00) == 0xfc00
}

pub(crate) fn is_blocked_private_host(hostname: &str) -> bool {
    let without_zone = hostname.split('%').next().unwrap_or(hostname);
    let host = without_zone
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();

    if host.is_empty()
        || host == "localhost"
        || host == "0.0.0.0"
        || host == "::1"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return true;
    }

    if let Ok(ipv4) = host.parse::<Ipv4Addr>() {
        return is_blocked_ipv4(ipv4);
    }

    if let Ok(ipv6) = host.parse::<Ipv6Addr>() {
        return is_blocked_ipv6(ipv6);
    }

    false
}

pub(crate) fn normalize_validated_openai_url(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
) -> Result<(Url, String, u16, bool), String> {
    let mut parsed =
        Url::parse(raw_base_url.trim()).map_err(|_| "Invalid endpoint URL.".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("Endpoint URL must use http:// or https://.".to_string());
    }
    if parsed.port() == Some(0) {
        return Err("Invalid endpoint port 0.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Credentials in endpoint URL are not allowed.".to_string());
    }
    if scheme == "http" && has_api_key && !allow_insecure_http_upstream {
        return Err("External endpoints with an API key must use https:// to protect your credentials. Use Direct Browser mode for local HTTP servers.".to_string());
    }
    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "Invalid endpoint URL.".to_string())?
        .to_string();
    let is_explicit_test_loopback = allow_loopback_for_tests
        && matches!(
            raw_host
                .trim()
                .trim_start_matches('[')
                .trim_end_matches(']'),
            "127.0.0.1" | "::1"
        );
    if !is_explicit_test_loopback && is_blocked_private_host(&raw_host) {
        return Err("Localhost and private network URLs must use Direct Browser mode so your browser connects directly to your local server.".to_string());
    }
    let clean_host = raw_host
        .split('%')
        .next()
        .unwrap_or(&raw_host)
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean_host.is_empty() {
        return Err("Invalid endpoint URL.".to_string());
    }
    if raw_host.ends_with('.') {
        let stripped = raw_host.trim_end_matches('.');
        if stripped.is_empty() {
            return Err("Invalid endpoint URL.".to_string());
        }
        parsed
            .set_host(Some(stripped))
            .map_err(|_| "Invalid endpoint URL.".to_string())?;
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let needs_dns_pinning =
        clean_host.parse::<Ipv4Addr>().is_err() && clean_host.parse::<Ipv6Addr>().is_err();
    parsed.set_fragment(None);
    Ok((parsed, clean_host, port, needs_dns_pinning))
}

pub(crate) async fn validate_external_openai_url_cached(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
    dns_cache: Option<&Mutex<DnsPinCache>>,
) -> Result<Url, String> {
    let (parsed, clean_host, port, needs_dns_pinning) = normalize_validated_openai_url(
        raw_base_url,
        has_api_key,
        allow_insecure_http_upstream,
        allow_loopback_for_tests,
    )?;
    if needs_dns_pinning {
        let now = Instant::now();
        let cached = dns_cache
            .and_then(|m| m.lock().ok())
            .and_then(|mut c| c.get_valid(&clean_host, now));
        let was_cached = cached.is_some();
        let ips = match cached {
            Some(list) => list,
            None => {
                let mut resolved: Vec<IpAddr> =
                    tokio::net::lookup_host((clean_host.as_str(), port))
                        .await
                        .map_err(|_| "Could not resolve endpoint hostname.".to_string())?
                        .map(|sa| sa.ip())
                        .collect();
                if resolved.is_empty() {
                    return Err("Endpoint hostname resolved to no addresses.".to_string());
                }
                resolved.sort_by_key(|ip| if ip.is_ipv4() { 0u8 } else { 1u8 });
                resolved
            }
        };
        for ip in &ips {
            if is_blocked_ip(*ip) {
                if let Some(mut guard) = dns_cache.and_then(|m| m.lock().ok()) {
                    guard.remove(&clean_host);
                }
                return Err("Endpoint hostname resolves to a private or loopback address. Use Direct Browser mode for local servers.".to_string());
            }
        }
        if !was_cached {
            let guard = dns_cache.and_then(|m| m.lock().ok());
            if let Some(mut guard) = guard {
                guard.insert(&clean_host, ips, now);
            }
        }
    }
    Ok(parsed)
}

#[cfg(test)]
pub(crate) async fn validate_external_openai_url(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
) -> Result<Url, String> {
    validate_external_openai_url_cached(
        raw_base_url,
        has_api_key,
        allow_insecure_http_upstream,
        allow_loopback_for_tests,
        None,
    )
    .await
}

