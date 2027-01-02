import http from 'http';
import https from 'https';
import type express from 'express';
import {
  MAX_PINNED_AGENTS,
  MAX_SSE_BUFFER_BYTES,
  PINNED_AGENT_TTL_MS,
  UPSTREAM_CHAT_HEADER_TIMEOUT_MS,
  UPSTREAM_STREAM_IDLE_TIMEOUT_MS,
  UPSTREAM_STREAM_MAX_DURATION_MS,
} from './config';
import type { PinnedEndpoint, PinnedRecord } from './security';

const pinnedAgents = new Map<string, { agent: http.Agent | https.Agent; lastUsed: number }>();

const RETRYABLE_CONNECT_CODES = new Set([
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ETIMEDOUT',
]);

export function buildEndpointTarget(
  baseUrl: URL,
  resolvePath: (cleanPath: string) => string
): string {
  const pathOnly = baseUrl.pathname.replace(/\/+$/, '');
  const nextPath = resolvePath(pathOnly);
  const out = new URL(baseUrl.origin);
  out.pathname = nextPath.startsWith('/') ? nextPath : `/${nextPath}`;
  out.search = baseUrl.search;
  return out.toString();
}

function createPinnedLookup(record: PinnedRecord): http.RequestOptions['lookup'] {
  return ((
    _hostname: string,
    options: unknown,
    callback?: (err: NodeJS.ErrnoException | null, addr: unknown, fam?: number) => void
  ) => {
    if (typeof options === 'function') {
      (options as (err: NodeJS.ErrnoException | null, addr: string, fam: number) => void)(
        null,
        record.address,
        record.family
      );
      return;
    }
    const optsObj = options as { all?: boolean } | undefined;
    if (optsObj?.all) {
      callback?.(null, [{ address: record.address, family: record.family }]);
      return;
    }
    callback?.(null, record.address, record.family);
  }) as http.RequestOptions['lookup'];
}

function getPinnedAgent(params: {
  isHttps: boolean;
  hostname: string;
  port: number;
  record: PinnedRecord;
}): http.Agent | https.Agent {
  const { isHttps, hostname, port, record } = params;
  const now = Date.now();
  const key = `${isHttps ? 'https' : 'http'}|${hostname.toLowerCase()}|${record.address}|${record.family}|${port}`;
  const existing = pinnedAgents.get(key);
  if (existing) {
    existing.lastUsed = now;
    pinnedAgents.delete(key);
    pinnedAgents.set(key, existing);
    return existing.agent;
  }
  for (const [k, entry] of pinnedAgents) {
    if (now - entry.lastUsed > PINNED_AGENT_TTL_MS) {
      entry.agent.destroy();
      pinnedAgents.delete(k);
    }
  }
  while (pinnedAgents.size >= MAX_PINNED_AGENTS) {
    const oldestKey = pinnedAgents.keys().next().value;
    if (oldestKey === undefined) break;
    pinnedAgents.get(oldestKey)?.agent.destroy();
    pinnedAgents.delete(oldestKey);
  }
  const agentOpts = {
    keepAlive: true,
    keepAliveMsecs: 15_000,
    maxSockets: 8,
    maxFreeSockets: 4,
    lookup: createPinnedLookup(record),
  };
  const agent = isHttps
    ? new https.Agent({ ...agentOpts, servername: hostname })
    : new http.Agent(agentOpts);
  pinnedAgents.set(key, { agent, lastUsed: now });
  return agent;
}

function requestPinnedUpstreamOnce(params: {
  target: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string | Buffer;
  signal?: AbortSignal;
  record: PinnedRecord;
  headerTimeoutMs: number;
  idleTimeoutMs: number;
}): Promise<http.IncomingMessage> {
  const { target, method, headers, body, signal, record, headerTimeoutMs, idleTimeoutMs } = params;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const targetUrl = new URL(target);
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const reqHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      const cleanKey = k.replace(/[\r\n\0:]+/g, '').trim();
      if (!cleanKey) continue;
      reqHeaders[cleanKey] = String(v ?? '').replace(/[\r\n\0]+/g, '');
    }
    if (body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body));
    }

    const cleanHostname = targetUrl.hostname.replace(/^\[|\]$/g, '');
    const effectivePort = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
    const agent = getPinnedAgent({ isHttps, hostname: cleanHostname, port: effectivePort, record });
    const reqOptions: https.RequestOptions = {
      protocol: targetUrl.protocol,
      hostname: cleanHostname,
      port: targetUrl.port ? Number(targetUrl.port) : undefined,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method,
      headers: reqHeaders,
      agent,
      ...(isHttps ? { servername: cleanHostname } : {}),
    };

    let settled = false;
    let headerTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!settled) {
        const timeoutErr = new Error('Upstream server timed out waiting for response headers.');
        timeoutErr.name = 'TimeoutError';
        settled = true;
        cleanup();
        req.destroy(timeoutErr);
        reject(timeoutErr);
      }
    }, headerTimeoutMs);

    let upstreamRef: http.IncomingMessage | null = null;
    const clearHeaderTimer = () => {
      if (headerTimer) {
        clearTimeout(headerTimer);
        headerTimer = null;
      }
    };
    const removeAbortListener = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const cleanup = () => {
      clearHeaderTimer();
      removeAbortListener();
    };

    const onAbort = () => {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      req.destroy(abortErr);
      upstreamRef?.destroy(abortErr);
      if (!settled) {
        settled = true;
        cleanup();
        reject(abortErr);
      }
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const req = transport.request(reqOptions, (upstreamRes) => {
      upstreamRef = upstreamRes;
      clearHeaderTimer();
      const status = upstreamRes.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        upstreamRes.destroy();
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Upstream redirects are blocked for security.'));
        }
        return;
      }
      upstreamRes.once('close', removeAbortListener);
      upstreamRes.once('end', removeAbortListener);
      upstreamRes.once('error', removeAbortListener);
      if (signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        upstreamRes.destroy(abortErr);
        if (!settled) {
          settled = true;
          cleanup();
          reject(abortErr);
        }
        return;
      }
      upstreamRes.setTimeout(idleTimeoutMs, () => {
        const idleErr = new Error('Upstream stream timed out due to inactivity.');
        idleErr.name = 'TimeoutError';
        upstreamRes.destroy(idleErr);
      });
      req.setTimeout(0);
      if (!settled) {
        settled = true;
        resolve(upstreamRes);
      }
    });

    req.setTimeout(headerTimeoutMs, () => {
      const timeoutErr = new Error('Upstream connection timed out.');
      timeoutErr.name = 'TimeoutError';
      req.destroy(timeoutErr);
    });

    req.on('error', (err) => {
      req.setTimeout(0);
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });

    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

export async function requestPinnedUpstream(params: {
  target: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string | Buffer;
  signal?: AbortSignal;
  pinned: PinnedEndpoint;
  headerTimeoutMs?: number;
  idleTimeoutMs?: number;
}): Promise<http.IncomingMessage> {
  const {
    pinned,
    headerTimeoutMs = UPSTREAM_CHAT_HEADER_TIMEOUT_MS,
    idleTimeoutMs = UPSTREAM_STREAM_IDLE_TIMEOUT_MS,
    ...rest
  } = params;
  const records = pinned.pinnedRecords;
  let lastErr: unknown;
  for (let i = 0; i < records.length; i += 1) {
    try {
      return await requestPinnedUpstreamOnce({
        ...rest,
        record: records[i],
        headerTimeoutMs,
        idleTimeoutMs,
      });
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      const isAbort = (err as Error)?.name === 'AbortError';
      if (isAbort || i === records.length - 1 || !code || !RETRYABLE_CONNECT_CODES.has(code)) {
        throw err;
      }
    }
  }
  throw lastErr ?? new Error('Upstream connection failed.');
}

const UPSTREAM_TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

const UPSTREAM_BAD_GATEWAY_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'EAI_AGAIN',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

export function classifyProxyErrorStatus(err: unknown): 400 | 502 | 504 {
  if (err instanceof SyntaxError) {
    return 502;
  }
  if (err && typeof err === 'object') {
    const name = String((err as Error).name ?? '');
    const code = String((err as NodeJS.ErrnoException).code ?? '');
    const msg = String((err as Error).message ?? '');
    if (name === 'TimeoutError' || UPSTREAM_TIMEOUT_CODES.has(code) || /timed out/i.test(msg)) {
      return 504;
    }
    if (UPSTREAM_BAD_GATEWAY_CODES.has(code) || /redirect|socket hang up|unexpected end|bad gateway/i.test(msg)) {
      return 502;
    }
  }
  return 400;
}

export async function readNodeBodyCapped(
  stream: http.IncomingMessage,
  maxBytes: number
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error('Upstream response exceeded safety size limit.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export function readNodeBufferCapped(
  stream: http.IncomingMessage,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        stream.destroy(new Error('Upstream audio response exceeded safety size cap.'));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks, total)));
    stream.on('error', reject);
  });
}

export function streamNodeResponseCapped(
  upstream: http.IncomingMessage,
  res: express.Response,
  maxBytes: number,
  contentType: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    let total = 0;
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      res.off('close', onClientClose);
      upstream.off('data', onData);
      upstream.off('end', onEnd);
      upstream.off('error', onError);
      if (err) reject(err);
      else resolve();
    };
    const onClientClose = () => {
      if (!res.writableEnded) {
        upstream.destroy();
        finish();
      }
    };
    const onData = (chunk: Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        const capErr = new Error('Upstream audio response exceeded safety size cap.');
        upstream.destroy(capErr);
        if (!res.headersSent) {
          finish(capErr);
        } else {
          res.destroy();
          finish();
        }
        return;
      }
      if (!res.headersSent) {
        res.setHeader('Content-Type', contentType);
        res.status(200);
        res.flushHeaders?.();
      }
      if (!res.destroyed && !res.writableEnded) {
        if (!res.write(buf)) {
          upstream.pause();
          res.once('drain', () => {
            if (!settled && !res.destroyed) upstream.resume();
          });
        }
      }
    };
    const onEnd = () => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', contentType);
        res.status(200).end();
      } else if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
      finish();
    };
    const onError = (err: Error) => {
      if (!res.headersSent) {
        finish(err);
      } else {
        res.destroy();
        finish();
      }
    };
    res.once('close', onClientClose);
    upstream.on('data', onData);
    upstream.once('end', onEnd);
    upstream.once('error', onError);
  });
}

export function openSseStream(res: express.Response): {
  write: (chunk: string) => void;
  sendKv: (key: 'delta' | 'reasoning' | 'error', value: string) => void;
  sendJson: (payload: Record<string, unknown>) => void;
  closeKeepAlive: () => void;
  isClosed: () => boolean;
} {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  let closed = false;
  const write = (chunk: string) => {
    if (closed || res.destroyed || res.writableEnded) return;
    try {
      res.write(chunk);
    } catch {
      closed = true;
    }
  };
  write(': connected\n\n');
  const keepAliveTimer = setInterval(() => write(': keepalive\n\n'), 10_000);
  return {
    write,
    sendKv: (key, value) => write(`data: {"${key}":${JSON.stringify(value)}}\n\n`),
    sendJson: (payload) => write(`data: ${JSON.stringify(payload)}\n\n`),
    closeKeepAlive: () => clearInterval(keepAliveTimer),
    isClosed: () => closed || res.destroyed || res.writableEnded,
  };
}

/**
 * Shared bounded SSE line pump for upstream HTTP streams (Anthropic / OpenAI).
 */
export async function pumpUpstreamSseLines(params: {
  upstream: http.IncomingMessage;
  res: express.Response;
  signal: AbortSignal;
  onLine: (rawLine: string) => void;
  shouldStop: () => boolean;
}): Promise<{ timedOut: boolean; overflow: boolean }> {
  const { upstream, res, signal, onLine, shouldStop } = params;
  // Byte-level accumulator scanning for LF (0x0a), which never occurs inside multi-byte UTF-8 sequences.
  let buf = Buffer.allocUnsafe(Math.min(8192, MAX_SSE_BUFFER_BYTES));
  let bufStart = 0;
  let bufLen = 0;
  const streamStartedAt = Date.now();
  let timedOut = false;
  let overflow = false;

  const abortHandler = () => upstream.destroy();
  signal.addEventListener('abort', abortHandler, { once: true });

  const ensureCapacity = (incomingLen: number): boolean => {
    const active = bufLen - bufStart;
    if (active + incomingLen > MAX_SSE_BUFFER_BYTES) return false;
    if (bufStart > 0 && (bufStart >= 4096 || bufLen + incomingLen > buf.length)) {
      if (active > 0) buf.copy(buf, 0, bufStart, bufLen);
      bufStart = 0;
      bufLen = active;
    }
    if (bufLen + incomingLen > buf.length) {
      let nextCap = buf.length * 2;
      while (nextCap < bufLen + incomingLen && nextCap < MAX_SSE_BUFFER_BYTES) {
        nextCap *= 2;
      }
      if (nextCap > MAX_SSE_BUFFER_BYTES) nextCap = MAX_SSE_BUFFER_BYTES;
      const grown = Buffer.allocUnsafe(nextCap);
      if (active > 0) buf.copy(grown, 0, bufStart, bufLen);
      buf = grown;
      bufStart = 0;
      bufLen = active;
    }
    return true;
  };

  try {
    for await (const rawChunk of upstream) {
      if (signal.aborted || res.destroyed) break;
      if (Date.now() - streamStartedAt > UPSTREAM_STREAM_MAX_DURATION_MS) {
        timedOut = true;
        upstream.destroy();
        break;
      }
      const bufChunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (!ensureCapacity(bufChunk.byteLength)) {
        overflow = true;
        upstream.destroy();
        break;
      }
      bufChunk.copy(buf, bufLen);
      bufLen += bufChunk.byteLength;

      while (true) {
        const nl = buf.indexOf(0x0a, bufStart);
        if (nl === -1 || nl >= bufLen) break;
        const lineEnd = nl > bufStart && buf[nl - 1] === 0x0d ? nl - 1 : nl;
        if (lineEnd > bufStart) {
          onLine(buf.toString('utf8', bufStart, lineEnd));
        } else {
          onLine('');
        }
        bufStart = nl + 1;
        if (shouldStop()) break;
      }
      if (bufStart === bufLen) {
        bufStart = 0;
        bufLen = 0;
      }
      if (shouldStop()) {
        upstream.destroy();
        break;
      }
    }
    if (!signal.aborted && !shouldStop() && !timedOut && !overflow && bufLen > bufStart) {
      const tailEnd = buf[bufLen - 1] === 0x0d ? bufLen - 1 : bufLen;
      const tail = buf.toString('utf8', bufStart, tailEnd);
      if (tail.trim()) onLine(tail);
    }
  } finally {
    signal.removeEventListener('abort', abortHandler);
    upstream.destroy();
  }

  return { timedOut, overflow };
}
