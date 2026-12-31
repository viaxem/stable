/**
 * Zero-heavy-dependency primitives extracted from `stbl.ts` so the main boot
 * bundle avoids pulling in the full `.stbl` container codec & compression tables.
 */

export interface StblBinaryAsset {
  id: string;
  mime: string;
  sha256: Uint8Array;
  bytes: Uint8Array;
}

export interface IdbCompressedEnvelope {
  __stblCompressed: 1;
  codec: 'deflate-raw';
  rawBytes: number;
  data: Uint8Array;
}

function isUint8ArrayCrossRealm(value: unknown): value is Uint8Array {
  if (value instanceof Uint8Array) return true;
  return (
    ArrayBuffer.isView(value) &&
    value.byteLength >= 0 &&
    Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
}

export function isIdbCompressedEnvelope(value: unknown): value is IdbCompressedEnvelope {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.__stblCompressed === 1 &&
    rec.codec === 'deflate-raw' &&
    isUint8ArrayCrossRealm(rec.data)
  );
}

function stripEndpointCredentials(endpoint: unknown): unknown {
  if (!endpoint || typeof endpoint !== 'object') return endpoint;
  const obj = endpoint as Record<string, unknown>;
  if (!('apiKey' in obj) && !('secretId' in obj)) return endpoint;
  return {
    ...obj,
    ...('apiKey' in obj ? { apiKey: '' } : {}),
    ...('secretId' in obj ? { secretId: '' } : {}),
  };
}

export function stripSecretsFromPayload<T>(meta: T): T {
  if (!meta || typeof meta !== 'object') return meta;
  const obj = meta as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;

  if ('secrets' in obj) {
    next = { ...obj, secrets: [] };
  }
  if ('settings' in obj && obj.settings && typeof obj.settings === 'object') {
    const settings = { ...(obj.settings as Record<string, unknown>) };
    if ('secrets' in settings) {
      settings.secrets = [];
      next = { ...(next ?? obj), settings };
    }
  }
  if ('backendConfig' in obj && obj.backendConfig && typeof obj.backendConfig === 'object') {
    const bc = obj.backendConfig as Record<string, unknown>;
    const sanitizedProfiles = Array.isArray(bc.connectionProfiles)
      ? bc.connectionProfiles.map((profile) => {
          if (!profile || typeof profile !== 'object') return profile;
          const p = profile as Record<string, unknown>;
          return {
            ...p,
            ...('geminiSecretId' in p ? { geminiSecretId: '' } : {}),
            ...('anthropic' in p ? { anthropic: stripEndpointCredentials(p.anthropic) } : {}),
            ...('llamaCpp' in p ? { llamaCpp: stripEndpointCredentials(p.llamaCpp) } : {}),
            ...('openaiCompat' in p ? { openaiCompat: stripEndpointCredentials(p.openaiCompat) } : {}),
          };
        })
      : bc.connectionProfiles;
    const sanitizedBc: Record<string, unknown> = {
      ...bc,
      ...('geminiSecretId' in bc ? { geminiSecretId: '' } : {}),
      ...('anthropic' in bc ? { anthropic: stripEndpointCredentials(bc.anthropic) } : {}),
      ...('llamaCpp' in bc ? { llamaCpp: stripEndpointCredentials(bc.llamaCpp) } : {}),
      ...('openaiCompat' in bc ? { openaiCompat: stripEndpointCredentials(bc.openaiCompat) } : {}),
      ...(Array.isArray(bc.connectionProfiles) ? { connectionProfiles: sanitizedProfiles } : {}),
    };
    next = { ...(next ?? obj), backendConfig: sanitizedBc };
  }
  return (next ?? meta) as T;
}

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const view =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes as Uint8Array<ArrayBuffer>)
        : new Uint8Array(bytes);
    const digest = await subtle.digest('SHA-256', view);
    return new Uint8Array(digest);
  }
  const { sha256Bytes: stblSha256 } = await import('./stbl');
  return stblSha256(bytes);
}
