import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import type express from 'express';
import {
  ALLOW_INSECURE_HTTP_UPSTREAM,
  ALLOWED_ATTACHMENT_MIMES,
  DNS_CACHE_TTL_MS,
  HOST,
  MAX_ADDITIONAL_PARAMS_CHARS,
  MAX_ADDITIONAL_PARAMS_DEPTH,
  MAX_API_KEY_CHARS,
  MAX_ATTACHMENTS_PER_TURN,
  MAX_CONCURRENT_PROXY_REQUESTS,
  MAX_DNS_CACHE_ENTRIES,
  MAX_INFLIGHT_BODY_BYTES,
  MAX_RATE_BUCKETS,
  MAX_SINGLE_ATTACHMENT_B64_CHARS,
  OPTIONAL_ACCESS_TOKEN,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  RAW_ALLOWED_HOSTS,
  RESERVED_PROXY_PARAM_KEYS,
  UNSAFE_JSON_KEYS,
  VAULT_RATE_LIMIT_MAX_REQUESTS,
  isCloudRunEnv,
  isLoopbackHost,
} from './config';

export type PinnedRecord = {
  address: string;
  family: 4 | 6;
};

export type PinnedEndpoint = {
  url: URL;
  pinnedRecords: PinnedRecord[];
};

export type SanitizedImageAttachment = {
  mimeType: string;
  dataBase64: string;
  name?: string;
};

export type IncomingTurn = {
  role: 'user' | 'assistant' | 'system';
  content: string;
  attachments?: unknown;
};

const BASE64_CLEAN_RE = /^[A-Za-z0-9+/]+={0,2}$/;

interface RateBucket {
  timestamps: number[];
  head: number;
}

const rateBuckets = new Map<string, RateBucket>();
const vaultRateBuckets = new Map<string, RateBucket>();
const dnsCache = new Map<string, { records: PinnedRecord[]; expiresAt: number }>();

let activeProxyRequests = 0;
let activeInflightBodyBytes = 0;
let lastRatePruneAt = 0;

export function acquireProxySlot(): boolean {
  if (activeProxyRequests >= MAX_CONCURRENT_PROXY_REQUESTS) return false;
  activeProxyRequests += 1;
  return true;
}

export function releaseProxySlot(): void {
  activeProxyRequests = Math.max(0, activeProxyRequests - 1);
}

export function tryReserveInflightBodyBytes(bytes: number): boolean {
  const safeBytes = Math.max(0, Math.floor(bytes));
  if (activeInflightBodyBytes + safeBytes > MAX_INFLIGHT_BODY_BYTES) return false;
  activeInflightBodyBytes += safeBytes;
  return true;
}

export function releaseInflightBodyBytes(bytes: number): void {
  const safeBytes = Math.max(0, Math.floor(bytes));
  activeInflightBodyBytes = Math.max(0, activeInflightBodyBytes - safeBytes);
}

function cloneSafeJson(
  value: unknown,
  depth: number,
  budget: { chars: number },
  seen: Set<object>
): unknown {
  if (depth > MAX_ADDITIONAL_PARAMS_DEPTH) {
    throw new Error('Additional parameters nesting limit exceeded.');
  }
  if (value === null) {
    budget.chars += 4;
    if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
      throw new Error('Additional parameters size limit exceeded.');
    }
    return null;
  }
  const t = typeof value;
  if (t === 'string') {
    budget.chars += (value as string).length + 2;
    if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
      throw new Error('Additional parameters size limit exceeded.');
    }
    return value;
  }
  if (t === 'boolean') {
    budget.chars += value ? 4 : 5;
    if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
      throw new Error('Additional parameters size limit exceeded.');
    }
    return value;
  }
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number rejected.');
    budget.chars += 12;
    if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
      throw new Error('Additional parameters size limit exceeded.');
    }
    return value;
  }
  if (t === 'object') {
    const obj = value as object;
    if (seen.has(obj)) throw new Error('Circular reference rejected.');
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        budget.chars += 2;
        if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
          throw new Error('Additional parameters size limit exceeded.');
        }
        const arr = new Array<unknown>(obj.length);
        for (let i = 0; i < obj.length; i += 1) {
          const item = cloneSafeJson(obj[i], depth + 1, budget, seen);
          arr[i] = item === undefined ? null : item;
          budget.chars += 1;
        }
        if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
          throw new Error('Additional parameters size limit exceeded.');
        }
        return arr;
      }
      const proto = Object.getPrototypeOf(obj);
      if (proto !== Object.prototype && proto !== null) {
        return undefined;
      }
      budget.chars += 2;
      if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
        throw new Error('Additional parameters size limit exceeded.');
      }
      const out: Record<string, unknown> = {};
      const keys = Object.keys(obj);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (UNSAFE_JSON_KEYS.has(k)) continue;
        const cloned = cloneSafeJson((obj as Record<string, unknown>)[k], depth + 1, budget, seen);
        if (cloned !== undefined) {
          budget.chars += k.length + 4;
          if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) {
            throw new Error('Additional parameters size limit exceeded.');
          }
          out[k] = cloned;
        }
      }
      return out;
    } finally {
      seen.delete(obj);
    }
  }
  return undefined;
}

export function sanitizeAdditionalParams(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return {};
  try {
    const clean: Record<string, unknown> = {};
    const budget = { chars: 2 };
    const seen = new Set<object>([raw as object]);
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (UNSAFE_JSON_KEYS.has(key) || RESERVED_PROXY_PARAM_KEYS.has(key.toLowerCase())) continue;
      const cloned = cloneSafeJson((raw as Record<string, unknown>)[key], 1, budget, seen);
      if (cloned !== undefined) {
        budget.chars += key.length + 4;
        if (budget.chars > MAX_ADDITIONAL_PARAMS_CHARS) return {};
        clean[key] = cloned;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function sanitizeTurnAttachments(
  raw: unknown,
  remainingBudget: { count: number }
): SanitizedImageAttachment[] {
  if (!Array.isArray(raw) || raw.length === 0 || remainingBudget.count <= 0) return [];
  const out: SanitizedImageAttachment[] = [];
  for (const item of raw) {
    if (out.length >= MAX_ATTACHMENTS_PER_TURN || remainingBudget.count <= 0) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawMime = typeof rec.mimeType === 'string' ? rec.mimeType.trim().toLowerCase() : '';
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) continue;
    const rawData = typeof rec.dataBase64 === 'string' ? rec.dataBase64.replace(/\s+/g, '') : '';
    if (!rawData || rawData.length > MAX_SINGLE_ATTACHMENT_B64_CHARS) continue;
    if (!BASE64_CLEAN_RE.test(rawData)) continue;
    const name =
      typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 120) : undefined;
    out.push({ mimeType, dataBase64: rawData, ...(name ? { name } : {}) });
    remainingBudget.count -= 1;
  }
  return out;
}

export function validateApiKeyString(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_API_KEY_CHARS) {
    throw new Error('API key exceeds maximum allowed length.');
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error('API key contains invalid HTTP header characters.');
  }
  return trimmed;
}

export function getCloudRunAllowedHostnames(): Set<string> {
  const allowed = new Set<string>();
  const raw = (process.env.APP_URL || '').trim();
  if (!raw) return allowed;
  try {
    const appHost = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (appHost) {
      allowed.add(appHost);
      if (appHost.startsWith('ais-dev-')) {
        allowed.add(`ais-pre-${appHost.slice('ais-dev-'.length)}`);
      } else if (appHost.startsWith('ais-pre-')) {
        allowed.add(`ais-dev-${appHost.slice('ais-pre-'.length)}`);
      }
    }
  } catch {
    // ignore invalid APP_URL
  }
  return allowed;
}

export function parseHostHeaderHostname(rawHostHeader: string): string | null {
  const trimmed = rawHostHeader.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    if (end < 0) return null;
    const rest = trimmed.slice(end + 1);
    if (rest && !/^:\d+$/.test(rest)) return null;
    return trimmed.slice(1, end).toLowerCase().replace(/\.+$/, '');
  }
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx > -1 && !trimmed.slice(0, colonIdx).includes(':')) {
    const portPart = trimmed.slice(colonIdx + 1);
    if (!/^\d+$/.test(portPart)) return null;
    return trimmed.slice(0, colonIdx).toLowerCase().replace(/\.+$/, '');
  }
  if (trimmed.includes(':')) return null;
  return trimmed.toLowerCase().replace(/\.+$/, '');
}

export function isAllowedRequestHost(rawHostHeader: string | undefined): boolean {
  if (!rawHostHeader) return false;
  const hostname = parseHostHeaderHostname(rawHostHeader);
  if (!hostname) return false;
  if (isLoopbackHost(hostname)) return true;
  const configuredHost = HOST.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    configuredHost &&
    configuredHost !== '0.0.0.0' &&
    configuredHost !== '::' &&
    hostname === configuredHost
  ) {
    return true;
  }
  if (
    RAW_ALLOWED_HOSTS.some((entry) =>
      entry.startsWith('.')
        ? hostname === entry.slice(1) || hostname.endsWith(entry)
        : hostname === entry
    )
  ) {
    return true;
  }
  if (isCloudRunEnv()) {
    const cloudRunAllowed = getCloudRunAllowedHostnames();
    return cloudRunAllowed.size > 0 && cloudRunAllowed.has(hostname);
  }
  return false;
}

export function isSameOriginRequest(
  req: express.Request,
  hasTrustProxy: boolean,
  isCloudRun: boolean
): boolean {
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string') {
    const originTrimmed = originHeader.trim();
    if (!originTrimmed || originTrimmed.toLowerCase() === 'null') return false;
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(originTrimmed);
    } catch {
      return false;
    }
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
    const hostRaw = String(req.headers.host || '').trim();
    if (!hostRaw) return false;
    const originHost = parsedOrigin.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
    const splitHostPort = (raw: string): { host: string; port: string | null } | null => {
      if (raw.startsWith('[')) {
        const end = raw.indexOf(']');
        if (end < 0) return null;
        const rest = raw.slice(end + 1);
        return {
          host: raw.slice(1, end).replace(/\.+$/, '').toLowerCase(),
          port: rest.startsWith(':') ? rest.slice(1) : null,
        };
      }
      const colonIdx = raw.lastIndexOf(':');
      if (colonIdx > -1 && !raw.slice(0, colonIdx).includes(':')) {
        return {
          host: raw.slice(0, colonIdx).replace(/\.+$/, '').toLowerCase(),
          port: raw.slice(colonIdx + 1),
        };
      }
      return { host: raw.replace(/\.+$/, '').toLowerCase(), port: null };
    };
    const parsedReqHost = splitHostPort(hostRaw);
    if (!parsedReqHost) return false;

    let effectiveReqHost = parsedReqHost.host;
    let effectiveReqPort = parsedReqHost.port;

    if (originHost !== effectiveReqHost && hasTrustProxy) {
      const fwdHostRaw = String(req.headers['x-forwarded-host'] || '')
        .split(',')[0]
        .trim();
      const parsedFwd = fwdHostRaw ? splitHostPort(fwdHostRaw) : null;
      if (parsedFwd && parsedFwd.host === originHost && isAllowedRequestHost(fwdHostRaw)) {
        effectiveReqHost = parsedFwd.host;
        effectiveReqPort = parsedFwd.port;
      } else if (
        isCloudRun &&
        isLoopbackHost(effectiveReqHost) &&
        (() => {
          const cloudRunAllowed = getCloudRunAllowedHostnames();
          return cloudRunAllowed.size > 0 && cloudRunAllowed.has(originHost);
        })()
      ) {
        effectiveReqHost = originHost;
        effectiveReqPort = null;
      }
    }

    if (originHost !== effectiveReqHost) return false;
    const originPort = parsedOrigin.port || (parsedOrigin.protocol === 'https:' ? '443' : '80');
    let expectedPort: string;
    if (effectiveReqPort) {
      expectedPort = effectiveReqPort;
    } else if (hasTrustProxy) {
      const fwdProto = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (fwdProto === 'https') expectedPort = '443';
      else if (fwdProto === 'http') expectedPort = '80';
      else if (req.secure || (isCloudRun && parsedOrigin.protocol === 'https:')) expectedPort = '443';
      else expectedPort = '80';
    } else {
      expectedPort = '80';
    }
    if (!hasTrustProxy && parsedOrigin.protocol === 'https:' && !effectiveReqPort) return false;
    return originPort === expectedPort;
  }
  const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') return false;
  return true;
}

function pruneRateBucketsInMap(map: Map<string, RateBucket>, now: number): void {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  for (const [k, bucket] of map) {
    if (
      bucket.head >= bucket.timestamps.length ||
      bucket.timestamps[bucket.timestamps.length - 1] <= cutoff
    ) {
      map.delete(k);
    }
  }
}

function checkRateLimitInMap(
  map: Map<string, RateBucket>,
  ip: string,
  maxRequests: number
): boolean {
  const now = Date.now();
  if (map.size > 500 && now - lastRatePruneAt >= 30_000) {
    pruneRateBucketsInMap(rateBuckets, now);
    pruneRateBucketsInMap(vaultRateBuckets, now);
    lastRatePruneAt = now;
  }
  let bucket = map.get(ip);
  if (!bucket) {
    if (map.size >= MAX_RATE_BUCKETS) {
      pruneRateBucketsInMap(map, now);
      while (map.size >= MAX_RATE_BUCKETS) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === undefined) break;
        map.delete(oldestKey);
      }
    }
    bucket = { timestamps: [now], head: 0 };
    map.set(ip, bucket);
    return true;
  }
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const ts = bucket.timestamps;
  while (bucket.head < ts.length && ts[bucket.head] <= cutoff) {
    bucket.head += 1;
  }
  if (bucket.head >= 64 && bucket.head * 2 >= ts.length) {
    const remaining = ts.length - bucket.head;
    if (remaining > 0) ts.copyWithin(0, bucket.head);
    ts.length = remaining;
    bucket.head = 0;
  }
  if (ts.length - bucket.head >= maxRequests) return false;
  ts.push(now);
  return true;
}

export function checkRateLimit(ip: string): boolean {
  return checkRateLimitInMap(rateBuckets, ip, RATE_LIMIT_MAX_REQUESTS);
}

export function checkVaultRateLimit(ip: string): boolean {
  return checkRateLimitInMap(vaultRateBuckets, ip, VAULT_RATE_LIMIT_MAX_REQUESTS);
}

export function timingSafeTokenMatch(expected: string, actual: string): boolean {
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(actual).digest();
  return crypto.timingSafeEqual(a, b);
}

export function checkApiAuth(
  req: express.Request,
  res: express.Response,
  hasTrustProxy: boolean,
  isCloudRun: boolean
): boolean {
  const isMutating = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
  if (OPTIONAL_ACCESS_TOKEN) {
    const provided = String(req.headers['x-stable-token'] || '').trim();
    if (!provided || !timingSafeTokenMatch(OPTIONAL_ACCESS_TOKEN, provided)) {
      res.setHeader('X-Stable-Auth-Required', '1');
      res.status(401).json({ error: 'Unauthorized: invalid access token.', authRequired: true });
      return false;
    }
    return true;
  }
  if (!isAllowedRequestHost(req.headers.host)) {
    res.status(403).json({
      error: 'Untrusted Host header rejected when STABLE_ACCESS_TOKEN is unset.',
    });
    return false;
  }
  if (isMutating && !isSameOriginRequest(req, hasTrustProxy, isCloudRun)) {
    res.status(403).json({
      error: 'Cross-origin API requests are blocked when STABLE_ACCESS_TOKEN is unset.',
    });
    return false;
  }
  return true;
}

export function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Hextets(ip: string): number[] | null {
  const cleaned = ip.split('%')[0];
  const halves = cleaned.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (tok.includes('.')) {
        const octets = tok.split('.').map((o) => Number(o));
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) return isBlockedIpv4(mapped);
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isBlockedIpv4(ipv4);
      }
    }
    return true;
  }
  const hextets = parseIpv6Hextets(ip);
  if (!hextets) return true;
  const [h0, h1, h2, h3, h4, h5] = hextets;
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) return true;
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  if (h0 === 0x0064 && h1 === 0xff9b && ((h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) || h2 === 0x0001)) return true;
  if (h0 === 0x2001 && h1 === 0x0000) return true;
  if (h0 === 0x2001 && (h1 & 0xfff0) === 0x0020) return true;
  if (h0 === 0x2001 && h1 === 0x0db8) return true;
  if (h0 === 0x2002) return true;
  if ((h0 & 0xfe00) === 0xfc00) return true;
  if ((h0 & 0xffc0) === 0xfe80) return true;
  if ((h0 & 0xffc0) === 0xfec0) return true;
  if ((h0 & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedHostnameOrIp(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipVer = net.isIP(host);
  if (ipVer === 4) return isBlockedIpv4(host);
  if (ipVer === 6) return isBlockedIpv6(host);
  return false;
}

export async function validateExternalOpenAiUrl(
  rawBaseUrl: string,
  options?: { hasApiKey?: boolean }
): Promise<PinnedEndpoint> {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error('Invalid endpoint URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Endpoint URL must use http:// or https://.');
  }
  const rawAuthority = rawBaseUrl
    .trim()
    .replace(/^https?:\/\//i, '')
    .split(/[/?#]/, 1)[0];
  if (parsed.port === '0' || /:0+$/.test(rawAuthority)) {
    throw new Error('Invalid endpoint port 0.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in endpoint URL are not allowed.');
  }
  if (parsed.protocol === 'http:' && options?.hasApiKey && !ALLOW_INSECURE_HTTP_UPSTREAM) {
    throw new Error(
      'External endpoints with an API key must use https:// to protect your credentials. Use Direct Browser mode for local HTTP servers.'
    );
  }
  const cleanHost = parsed.hostname
    .split('%')[0]
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (parsed.hostname.endsWith('.')) {
    parsed.hostname = cleanHost;
  }
  if (isBlockedHostnameOrIp(cleanHost)) {
    throw new Error(
      'Localhost and private network URLs must use Direct Browser mode so your browser connects directly to your local server.'
    );
  }
  let pinnedRecords: PinnedRecord[];
  const ipVer = net.isIP(cleanHost);
  if (ipVer === 4 || ipVer === 6) {
    pinnedRecords = [{ address: cleanHost, family: ipVer }];
  } else {
    const now = Date.now();
    const cached = dnsCache.get(cleanHost);
    let records: PinnedRecord[];
    if (cached && now < cached.expiresAt) {
      records = cached.records;
    } else {
      let resolved: Array<{ address: string; family: number }>;
      try {
        resolved = await dns.lookup(cleanHost, { all: true, verbatim: true });
      } catch {
        throw new Error('Could not resolve endpoint hostname.');
      }
      if (resolved.length === 0) {
        throw new Error('Endpoint hostname resolved to no addresses.');
      }
      records = [...resolved]
        .sort((a, b) => (a.family === 4 ? -1 : 1) - (b.family === 4 ? -1 : 1))
        .map((r) => ({ address: r.address, family: (r.family === 6 ? 6 : 4) as 4 | 6 }));
    }
    for (const rec of records) {
      const blocked = rec.family === 6 ? isBlockedIpv6(rec.address) : isBlockedIpv4(rec.address);
      if (blocked) {
        dnsCache.delete(cleanHost);
        throw new Error(
          'Endpoint hostname resolves to a private or loopback address. Use Direct Browser mode for local servers.'
        );
      }
    }
    if (!cached || now >= cached.expiresAt) {
      if (!dnsCache.has(cleanHost) && dnsCache.size >= MAX_DNS_CACHE_ENTRIES) {
        for (const [k, entry] of dnsCache) {
          if (now >= entry.expiresAt) dnsCache.delete(k);
        }
        if (dnsCache.size >= MAX_DNS_CACHE_ENTRIES) {
          const oldest = dnsCache.keys().next().value;
          if (oldest !== undefined) dnsCache.delete(oldest);
        }
      }
      dnsCache.set(cleanHost, { records, expiresAt: now + DNS_CACHE_TTL_MS });
    }
    pinnedRecords = records;
  }
  parsed.hash = '';
  return { url: parsed, pinnedRecords };
}

export function sanitizeUpstreamError(rawText: string, status: number): string {
  const redacted = rawText
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[redacted]')
    .replace(/\bsk_ant_[A-Za-z0-9_-]{16,}/gi, '[redacted]')
    .replace(/\bghp_[A-Za-z0-9]{20,}/g, '[redacted]')
    .replace(
      /\b(x-goog-api-key|authorization)\s*[:=]\s*(?:(?:Bearer|Basic|Token|Api-?Key|Digest|OAuth|HMAC)[ \t]+)?[^\s,;]+/gi,
      '$1: [redacted]'
    )
    .replace(/\bBearer\s+(?!\[redacted\])\S+/gi, 'Bearer [redacted]')
    .replace(/"(api_key|apiKey|x-goog-api-key|authorization)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"');
  const cleaned = redacted.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return `Upstream returned HTTP ${status}.`;
  return cleaned.length > 360 ? `${cleaned.slice(0, 360)}…` : cleaned;
}
