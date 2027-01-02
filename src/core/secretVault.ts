import type { SecretEntry } from '../types/sable';
import { safeJsonParse } from './coreUtils';

export const VAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_NEW_PASSPHRASE_LENGTH = 8;
export const LEGACY_MIN_PASSPHRASE_LENGTH = 4;
const VAULT_MIN_ITERATIONS = 10_000;
const VAULT_MAX_ITERATIONS = 5_000_000;
const VAULT_SALT_BYTES = 16;
const VAULT_IV_BYTES = 12;

export function isWeakPassphrase(passphrase: string): boolean {
  return passphrase.length < MIN_NEW_PASSPHRASE_LENGTH;
}

export function getPassphraseStrength(passphrase: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
} {
  if (!passphrase || passphrase.length < MIN_NEW_PASSPHRASE_LENGTH) {
    return { score: passphrase ? 1 : 0, label: 'Too short' };
  }
  let pts = 0;
  if (passphrase.length >= 8) pts += 1;
  if (passphrase.length >= 12) pts += 1;
  if (/[a-z]/.test(passphrase) && /[A-Z]/.test(passphrase)) pts += 1;
  if (/\d/.test(passphrase) || /[^a-zA-Z0-9]/.test(passphrase)) pts += 1;
  if (pts <= 1) return { score: 1, label: 'Weak' };
  if (pts === 2) return { score: 2, label: 'Fair' };
  if (pts === 3) return { score: 3, label: 'Strong' };
  return { score: 4, label: 'Very strong' };
}

export interface PlainSecretVaultRecord {
  version: 1;
  mode: 'plain';
  entries: SecretEntry[];
  updatedAt: number;
}

export interface EncryptedSecretVaultRecord {
  version: 1;
  mode: 'encrypted';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: number;
}

export type SecretVaultRecord = PlainSecretVaultRecord | EncryptedSecretVaultRecord;

export interface SecretVaultStatus {
  encrypted: boolean;
  locked: boolean;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto API is unavailable in this environment.');
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(buf.byteLength);
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function maskPreview(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 8) return '••••';
  return `${clean.slice(0, 4)}…${clean.slice(-4)}`;
}

export function normalizeSecretEntries(raw: unknown): SecretEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SecretEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const value = typeof rec.value === 'string' ? rec.value : '';
    if (!id || !label || !value || seen.has(id)) continue;
    seen.add(id);
    const maskedPreview =
      typeof rec.maskedPreview === 'string' && rec.maskedPreview.trim()
        ? rec.maskedPreview
        : maskPreview(value);
    out.push({
      id,
      label,
      value,
      maskedPreview,
      createdAt:
        typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt)
          ? rec.createdAt
          : Date.now(),
    });
  }
  return out;
}

export function isPlainVaultRecord(value: unknown): value is PlainSecretVaultRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return rec.version === 1 && rec.mode === 'plain' && Array.isArray(rec.entries);
}

export function isEncryptedVaultRecord(value: unknown): value is EncryptedSecretVaultRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.version === 1 &&
    rec.mode === 'encrypted' &&
    typeof rec.iterations === 'number' &&
    Number.isInteger(rec.iterations) &&
    rec.iterations >= VAULT_MIN_ITERATIONS &&
    rec.iterations <= VAULT_MAX_ITERATIONS &&
    typeof rec.saltB64 === 'string' &&
    rec.saltB64.length > 0 &&
    typeof rec.ivB64 === 'string' &&
    rec.ivB64.length > 0 &&
    typeof rec.ciphertextB64 === 'string' &&
    rec.ciphertextB64.length > 0
  );
}

export function createPlainVaultRecord(entries: SecretEntry[]): PlainSecretVaultRecord {
  return {
    version: 1,
    mode: 'plain',
    entries: normalizeSecretEntries(entries),
    updatedAt: Date.now(),
  };
}

async function deriveVaultAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const encoder = new TextEncoder();
  const passBytes = encoder.encode(passphrase);
  const baseKey = await subtle.importKey(
    'raw',
    toArrayBuffer(passBytes),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecretsWithPassphrase(
  entries: SecretEntry[],
  passphrase: string,
  iterations = VAULT_PBKDF2_ITERATIONS,
  options?: { allowLegacy?: boolean }
): Promise<EncryptedSecretVaultRecord> {
  const cleanPass = passphrase;
  const minLen = options?.allowLegacy ? LEGACY_MIN_PASSPHRASE_LENGTH : MIN_NEW_PASSPHRASE_LENGTH;
  if (!cleanPass || cleanPass.length < minLen) {
    throw new Error(`Passphrase must be at least ${minLen} characters long.`);
  }
  const safeIterations = Math.max(
    VAULT_MIN_ITERATIONS,
    Math.min(VAULT_MAX_ITERATIONS, Math.floor(iterations))
  );
  const subtle = getSubtleCrypto();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(VAULT_SALT_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(VAULT_IV_BYTES));
  const aesKey = await deriveVaultAesKey(cleanPass, salt, safeIterations);
  const payload = new TextEncoder().encode(JSON.stringify(normalizeSecretEntries(entries)));
  const cipherBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(payload)
  );
  return {
    version: 1,
    mode: 'encrypted',
    iterations: safeIterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
    updatedAt: Date.now(),
  };
}

export async function decryptSecretsWithPassphrase(
  record: EncryptedSecretVaultRecord,
  passphrase: string
): Promise<SecretEntry[]> {
  if (!isEncryptedVaultRecord(record)) {
    throw new Error('Encrypted secrets vault record is malformed.');
  }
  if (!passphrase) {
    throw new Error('Enter your vault passphrase to unlock API keys.');
  }
  const subtle = getSubtleCrypto();
  const salt = base64ToBytes(record.saltB64);
  const iv = base64ToBytes(record.ivB64);
  const ciphertext = base64ToBytes(record.ciphertextB64);
  if (salt.byteLength < 8 || iv.byteLength !== VAULT_IV_BYTES || ciphertext.byteLength < 16) {
    throw new Error('Encrypted secrets vault payload is invalid or corrupted.');
  }
  const aesKey = await deriveVaultAesKey(passphrase, salt, record.iterations);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext)
    );
  } catch {
    throw new Error('Incorrect passphrase — could not unlock secrets vault.');
  }
  const text = new TextDecoder().decode(plainBuf);
  let parsed: unknown;
  try {
    parsed = safeJsonParse(text);
  } catch {
    throw new Error('Decrypted secrets vault payload is unreadable.');
  }
  return normalizeSecretEntries(parsed);
}
