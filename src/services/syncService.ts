/**
 * Client-side encrypted delta sync service supporting:
 * 1) Standalone delta `.stbl` files (cloud drive / Syncthing / manual transfer)
 * 2) Rust/Node companion `/api/vault/*` push/pull using WebCrypto AES-256-GCM envelopes
 */

import {
  decodeStblBundle,
  encodeStblBundle,
} from '../core/stbl';
import type { SyncTombstones } from '../types/sable';
import {
  MIN_NEW_SYNC_PASSPHRASE_LENGTH,
  buildDeltaWorkspacePayload,
  decodeEncryptedSyncEnvelope,
  encodeEncryptedSyncEnvelope,
  ensureSyncDeviceId,
  mergeDeltaWorkspacePayload,
  type DeltaWorkspaceSlice,
  type FullWorkspaceLike,
  type SyncMergeReport,
} from '../core/stblDelta';

export interface VaultSyncStatus {
  exists: boolean;
  sizeBytes: number;
  updatedAt: number | null;
  revision: number;
  deviceId: string | null;
  ephemeralWarning?: boolean;
}

function normalizeVaultBaseUrl(rawUrl?: string): string {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  // Reject unsafe schemes
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Vault URL must use http:// or https://.');
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch (err) {
    if (trimmed.startsWith('/')) return trimmed;
    throw err instanceof Error ? err : new Error('Invalid vault sync URL.');
  }
}

function buildVaultHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token && token.trim()) {
    headers['X-Stable-Token'] = token.trim();
  }
  return headers;
}

export async function exportDeltaStblFile(
  workspace: FullWorkspaceLike,
  options: {
    deviceId?: string;
    sinceTimestamp: number;
    passphrase?: string;
    tombstones?: SyncTombstones;
  }
): Promise<{ bytes: Uint8Array; filename: string; slice: DeltaWorkspaceSlice; encrypted: boolean }> {
  const trimmedPass = (options.passphrase ?? '').trim();
  if (trimmedPass.length > 0 && trimmedPass.length < MIN_NEW_SYNC_PASSPHRASE_LENGTH) {
    throw new Error(
      `Encryption passphrase must be at least ${MIN_NEW_SYNC_PASSPHRASE_LENGTH} characters (or leave blank for unencrypted export).`
    );
  }
  const deviceId = ensureSyncDeviceId(options.deviceId);
  const slice = buildDeltaWorkspacePayload(workspace, {
    deviceId,
    sinceTimestamp: options.sinceTimestamp,
    tombstones: options.tombstones,
  });
  const packed = await encodeStblBundle({
    kind: 'workspace',
    tier: 'balanced',
    meta: slice,
    compress: true,
    formatVersion: 3,
    packDomainChunks: false,
  });
  const stamp = new Date(slice.manifest.exportedAt).toISOString().slice(0, 10);
  if (trimmedPass.length >= MIN_NEW_SYNC_PASSPHRASE_LENGTH) {
    const encryptedBytes = await encodeEncryptedSyncEnvelope(packed, trimmedPass);
    return {
      bytes: encryptedBytes,
      filename: `stable-delta-${stamp}.stblsync`,
      slice,
      encrypted: true,
    };
  }
  return {
    bytes: packed,
    filename: `stable-delta-${stamp}.stbl`,
    slice,
    encrypted: false,
  };
}

export async function importDeltaStblFile(
  bytes: Uint8Array,
  localWorkspace: FullWorkspaceLike,
  passphrase?: string
): Promise<{ merged: FullWorkspaceLike; report: SyncMergeReport; slice: DeltaWorkspaceSlice }> {
  const isEncrypted =
    bytes.byteLength > 5 &&
    bytes[0] === 0x53 &&
    bytes[1] === 0x53 &&
    bytes[2] === 0x59 &&
    bytes[3] === 0x4e;
  const plainBytes = isEncrypted
    ? await decodeEncryptedSyncEnvelope(bytes, (passphrase ?? '').trim())
    : bytes;
  const decoded = await decodeStblBundle<DeltaWorkspaceSlice>(plainBytes, 'workspace');
  if (!decoded.meta || decoded.meta.kind !== 'stable-delta-sync' || !decoded.meta.manifest) {
    throw new Error('Selected archive is not a Stable delta sync snapshot.');
  }
  const { merged, report } = mergeDeltaWorkspacePayload(localWorkspace, decoded.meta);
  return { merged, report, slice: decoded.meta };
}

export async function fetchVaultStatus(
  baseUrl?: string,
  accessToken?: string
): Promise<VaultSyncStatus> {
  const base = normalizeVaultBaseUrl(baseUrl);
  const res = await fetch(`${base}/api/vault/status`, {
    method: 'GET',
    headers: buildVaultHeaders(accessToken),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Vault status failed (${res.status}).`);
  }
  return (await res.json()) as VaultSyncStatus;
}

export async function pushEncryptedVaultSync(
  workspace: FullWorkspaceLike,
  options: {
    baseUrl?: string;
    accessToken?: string;
    passphrase: string;
    deviceId?: string;
    sinceTimestamp: number;
    expectedRevision?: number;
    tombstones?: SyncTombstones;
  }
): Promise<{ revision: number; sizeBytes: number; updatedAt: number; deviceId: string }> {
  const base = normalizeVaultBaseUrl(options.baseUrl);
  const deviceId = ensureSyncDeviceId(options.deviceId);
  const slice = buildDeltaWorkspacePayload(workspace, {
    deviceId,
    sinceTimestamp: options.sinceTimestamp,
    tombstones: options.tombstones,
  });
  const stblBytes = await encodeStblBundle({
    kind: 'workspace',
    tier: 'balanced',
    meta: slice,
    compress: true,
    formatVersion: 3,
    packDomainChunks: false,
  });
  const encrypted = await encodeEncryptedSyncEnvelope(stblBytes, options.passphrase.trim());

  const headers: Record<string, string> = {
    ...buildVaultHeaders(options.accessToken),
    'Content-Type': 'application/octet-stream',
    'X-Stable-Vault-Device': deviceId,
  };
  if (typeof options.expectedRevision === 'number') {
    headers['X-Stable-Vault-Revision'] = String(options.expectedRevision);
  }

  const res = await fetch(`${base}/api/vault/push`, {
    method: 'POST',
    headers,
    body: encrypted as BodyInit,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Vault push failed (${res.status}).`);
  }
  return {
    revision: Number(data.revision ?? 1),
    sizeBytes: Number(data.sizeBytes ?? encrypted.byteLength),
    updatedAt: Number(data.updatedAt ?? Date.now()),
    deviceId,
  };
}

export async function pullEncryptedVaultSync(
  localWorkspace: FullWorkspaceLike,
  options: {
    baseUrl?: string;
    accessToken?: string;
    passphrase: string;
  }
): Promise<{
  merged: FullWorkspaceLike;
  report: SyncMergeReport;
  slice: DeltaWorkspaceSlice;
  revision: number;
  updatedAt: number;
  deviceId: string | null;
}> {
  const base = normalizeVaultBaseUrl(options.baseUrl);
  const res = await fetch(`${base}/api/vault/pull`, {
    method: 'GET',
    headers: buildVaultHeaders(options.accessToken),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Vault pull failed (${res.status}).`);
  }
  const revision = Number(res.headers.get('X-Stable-Vault-Revision') || 1);
  const updatedAt = Number(res.headers.get('X-Stable-Vault-Updated-At') || Date.now());
  const deviceId = res.headers.get('X-Stable-Vault-Device');
  const buf = new Uint8Array(await res.arrayBuffer());
  const { merged, report, slice } = await importDeltaStblFile(buf, localWorkspace, options.passphrase);
  return { merged, report, slice, revision, updatedAt, deviceId };
}
