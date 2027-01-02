import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { MAX_VAULT_BYTES, isCloudRunEnv } from './config';
import { safeJsonParse } from '../src/core/coreUtils';

interface VaultMeta {
  revision: number;
  sizeBytes: number;
  updatedAt: number;
  deviceId: string | null;
}

interface EffectiveVaultPaths {
  snapPath: string;
  metaPath: string;
  isLegacy: boolean;
  stat: fs.Stats;
}

export function registerVaultRoutes(app: express.Express, rootDir: string): void {
  const explicitVaultDir = (process.env.STABLE_VAULT_DIR || '').trim();
  const vaultBaseDir = path.resolve(explicitVaultDir || path.join(rootDir, '.stable-vault'));
  const ephemeralWarning = isCloudRunEnv() && !explicitVaultDir;
  const vaultSnapshotFile = path.resolve(vaultBaseDir, 'vault.stblsync');
  const vaultMetaFile = path.resolve(vaultBaseDir, 'vault.meta.json');
  const legacyVaultSnapshotFile = path.resolve(vaultBaseDir, 'sync-snapshot.stblsync');
  const legacyVaultMetaFile = path.resolve(vaultBaseDir, 'sync-meta.json');

  const assertVaultPath = (target: string) => {
    if (!target.startsWith(vaultBaseDir + path.sep)) {
      throw new Error('Vault path escaped base directory.');
    }
  };

  const statVaultFileIfExists = async (target: string): Promise<fs.Stats | null> => {
    assertVaultPath(target);
    try {
      const stat = await fs.promises.lstat(target);
      if (stat.isSymbolicLink()) {
        throw new Error('Vault file must not be a symbolic link.');
      }
      const realBase = await fs.promises.realpath(vaultBaseDir);
      const realTarget = await fs.promises.realpath(target);
      if (!realTarget.startsWith(realBase + path.sep)) {
        throw new Error('Vault path escaped base directory.');
      }
      return stat;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
  };

  const resolveEffectiveVaultPaths = async (): Promise<EffectiveVaultPaths | null> => {
    const primaryStat = await statVaultFileIfExists(vaultSnapshotFile);
    if (primaryStat) {
      return {
        snapPath: vaultSnapshotFile,
        metaPath: vaultMetaFile,
        isLegacy: false,
        stat: primaryStat,
      };
    }
    const legacyStat = await statVaultFileIfExists(legacyVaultSnapshotFile);
    if (legacyStat) {
      return {
        snapPath: legacyVaultSnapshotFile,
        metaPath: legacyVaultMetaFile,
        isLegacy: true,
        stat: legacyStat,
      };
    }
    return null;
  };

  let cachedMeta: { metaPath: string; mtimeMs: number; size: number; meta: VaultMeta } | null = null;

  const makeVaultEtag = (revision: number, updatedAt: number, sizeBytes: number): string =>
    `"v${revision}-${Math.trunc(updatedAt)}-${sizeBytes}"`;

  const ifNoneMatchMatches = (header: string | string[] | undefined, etag: string): boolean => {
    if (!header) return false;
    const raw = Array.isArray(header) ? header.join(',') : header;
    if (raw.trim() === '*') return true;
    const bare = etag.startsWith('W/') ? etag.slice(2) : etag;
    for (const part of raw.split(',')) {
      const token = part.trim();
      if (!token) continue;
      const tokenBare = token.startsWith('W/') ? token.slice(2) : token;
      if (token === etag || tokenBare === bare) return true;
    }
    return false;
  };

  const readVaultMeta = async (metaPath: string): Promise<VaultMeta | null> => {
    try {
      const stat = await statVaultFileIfExists(metaPath);
      if (!stat || !stat.isFile()) {
        if (cachedMeta?.metaPath === metaPath) cachedMeta = null;
        return null;
      }
      if (
        cachedMeta &&
        cachedMeta.metaPath === metaPath &&
        cachedMeta.mtimeMs === stat.mtimeMs &&
        cachedMeta.size === stat.size
      ) {
        return cachedMeta.meta;
      }
      const rawText = await fs.promises.readFile(metaPath, 'utf8');
      const raw = safeJsonParse<Record<string, unknown>>(rawText);
      const revision = Number(raw?.revision);
      const sizeBytes = Number(raw?.sizeBytes);
      const updatedAt = Number(raw?.updatedAt);
      if (!Number.isSafeInteger(revision) || revision < 0) return null;
      const meta: VaultMeta = {
        revision,
        sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
        deviceId: typeof raw?.deviceId === 'string' ? raw.deviceId.slice(0, 64) : null,
      };
      cachedMeta = { metaPath, mtimeMs: stat.mtimeMs, size: stat.size, meta };
      return meta;
    } catch {
      return null;
    }
  };

  const isValidSsynEnvelope = (buf: Buffer): boolean => {
    if (buf.byteLength <= 48 || buf.byteLength > MAX_VAULT_BYTES) return false;
    return buf[0] === 0x53 && buf[1] === 0x53 && buf[2] === 0x59 && buf[3] === 0x4e && buf[4] === 1;
  };

  let vaultQueueTail: Promise<void> = Promise.resolve();
  let vaultTempSeq = 0;

  const withVaultLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = vaultQueueTail;
    vaultQueueTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const unlinkQuietly = async (target: string): Promise<void> => {
    try {
      assertVaultPath(target);
      await fs.promises.unlink(target);
    } catch {
      // Best-effort cleanup
    }
  };

  app.get('/api/vault/status', async (_req, res) => {
    try {
      const payload = await withVaultLock(async () => {
        const effective = await resolveEffectiveVaultPaths();
        if (!effective) {
          return {
            exists: false,
            sizeBytes: 0,
            updatedAt: null,
            revision: 0,
            deviceId: null,
            ephemeralWarning,
          };
        }
        if (!effective.stat.isFile()) {
          throw new Error('Stored vault snapshot path is not a regular file.');
        }
        const meta = await readVaultMeta(effective.metaPath);
        return {
          exists: true,
          sizeBytes: effective.stat.size,
          updatedAt: meta?.updatedAt || effective.stat.mtimeMs,
          revision: meta && meta.revision >= 1 ? meta.revision : 1,
          deviceId: meta?.deviceId || null,
          ephemeralWarning,
        };
      });
      res.json(payload);
    } catch {
      res.status(500).json({ error: 'Failed to read vault status.' });
    }
  });

  app.post('/api/vault/push', async (req, res) => {
    const body = req.body;
    if (!Buffer.isBuffer(body) || !isValidSsynEnvelope(body)) {
      res.status(400).json({
        error: 'Vault payload must be a valid client-encrypted SSYN v1 envelope (max 32 MiB).',
      });
      return;
    }
    try {
      const result = await withVaultLock(async () => {
        assertVaultPath(vaultSnapshotFile);
        assertVaultPath(vaultMetaFile);
        const effective = await resolveEffectiveVaultPaths();
        const current = effective ? await readVaultMeta(effective.metaPath) : null;
        const currentRev = effective ? (current && current.revision >= 1 ? current.revision : 1) : 0;
        const expectedHeader = String(req.headers['x-stable-vault-revision'] || '').trim();
        if (expectedHeader !== '') {
          const expectedRev = Number(expectedHeader);
          if (!Number.isSafeInteger(expectedRev) || expectedRev !== currentRev) {
            return { kind: 'conflict' as const, currentRevision: currentRev };
          }
        }
        const rawDevice = String(req.headers['x-stable-vault-device'] || '').trim();
        const deviceId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawDevice) ? rawDevice : null;
        const nextMeta: VaultMeta = {
          revision: currentRev + 1,
          sizeBytes: body.byteLength,
          updatedAt: Date.now(),
          deviceId,
        };
        await fs.promises.mkdir(vaultBaseDir, { recursive: true });
        vaultTempSeq += 1;
        const nonce = `${process.pid}.${nextMeta.updatedAt}.${vaultTempSeq}.${crypto.randomBytes(4).toString('hex')}`;
        const tmpSnap = `${vaultSnapshotFile}.${nonce}.tmp`;
        const tmpMeta = `${vaultMetaFile}.${nonce}.tmp`;
        const bakSnap = `${vaultSnapshotFile}.${nonce}.bak`;
        assertVaultPath(tmpSnap);
        assertVaultPath(tmpMeta);
        assertVaultPath(bakSnap);
        try {
          await fs.promises.writeFile(tmpSnap, body);
          await fs.promises.writeFile(tmpMeta, JSON.stringify(nextMeta), 'utf8');
        } catch (writeErr) {
          await unlinkQuietly(tmpSnap);
          await unlinkQuietly(tmpMeta);
          throw writeErr;
        }
        const hadPrevPrimary = (await statVaultFileIfExists(vaultSnapshotFile)) !== null;
        if (hadPrevPrimary) {
          try {
            await fs.promises.link(vaultSnapshotFile, bakSnap);
          } catch (linkErr) {
            const code = (linkErr as NodeJS.ErrnoException)?.code;
            if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP' || code === 'EACCES') {
              try {
                await fs.promises.copyFile(vaultSnapshotFile, bakSnap);
              } catch (bakErr) {
                await unlinkQuietly(tmpSnap);
                await unlinkQuietly(tmpMeta);
                await unlinkQuietly(bakSnap);
                throw bakErr;
              }
            } else {
              await unlinkQuietly(tmpSnap);
              await unlinkQuietly(tmpMeta);
              await unlinkQuietly(bakSnap);
              throw linkErr;
            }
          }
        }
        try {
          await fs.promises.rename(tmpSnap, vaultSnapshotFile);
          await fs.promises.rename(tmpMeta, vaultMetaFile);
          cachedMeta = null;
        } catch (renameErr) {
          if (hadPrevPrimary && (await statVaultFileIfExists(bakSnap)) !== null) {
            try {
              await fs.promises.rename(bakSnap, vaultSnapshotFile);
            } catch {
              // Best-effort rollback
            }
          }
          await unlinkQuietly(tmpSnap);
          await unlinkQuietly(tmpMeta);
          throw renameErr;
        } finally {
          if (hadPrevPrimary) {
            await unlinkQuietly(bakSnap);
          }
        }
        return { kind: 'ok' as const, meta: nextMeta };
      });
      if (result.kind === 'conflict') {
        res.status(409).json({
          error: 'Vault revision conflict — pull the latest snapshot before pushing.',
          currentRevision: result.currentRevision,
        });
        return;
      }
      res.json({ ok: true, ...result.meta, ephemeralWarning });
    } catch {
      res.status(500).json({ error: 'Failed to store encrypted vault snapshot.' });
    }
  });

  app.get('/api/vault/pull', async (req, res) => {
    try {
      const ifNoneMatch = req.headers['if-none-match'];
      const result = await withVaultLock(async () => {
        const effective = await resolveEffectiveVaultPaths();
        if (!effective) return { kind: 'not_found' as const };
        if (!effective.stat.isFile() || effective.stat.size > MAX_VAULT_BYTES) {
          return { kind: 'invalid' as const };
        }
        const meta = await readVaultMeta(effective.metaPath);
        const revision = meta && meta.revision >= 1 ? meta.revision : 1;
        const updatedAt = meta?.updatedAt || effective.stat.mtimeMs;
        const deviceId = meta?.deviceId || null;
        const etag = makeVaultEtag(revision, updatedAt, effective.stat.size);
        if (ifNoneMatchMatches(ifNoneMatch, etag)) {
          return { kind: 'not_modified' as const, etag, revision, updatedAt, deviceId };
        }
        const fh = await fs.promises.open(effective.snapPath, 'r');
        return {
          kind: 'ok' as const,
          fh,
          size: effective.stat.size,
          etag,
          revision,
          updatedAt,
          deviceId,
        };
      });
      if (result.kind === 'not_found') {
        res.status(404).json({ error: 'No encrypted vault snapshot found.' });
        return;
      }
      if (result.kind === 'invalid') {
        res.status(500).json({ error: 'Stored vault snapshot is invalid.' });
        return;
      }
      res.setHeader('ETag', result.etag);
      res.setHeader('X-Stable-Vault-Revision', String(result.revision));
      res.setHeader('X-Stable-Vault-Updated-At', String(result.updatedAt));
      if (result.deviceId) res.setHeader('X-Stable-Vault-Device', result.deviceId);
      if (result.kind === 'not_modified') {
        res.status(304).end();
        return;
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(result.size));
      res.status(200);
      const stream = result.fh.createReadStream({ autoClose: true });
      const onClose = () => {
        if (!res.writableEnded) stream.destroy();
      };
      res.once('close', onClose);
      stream.once('end', () => res.off('close', onClose));
      stream.once('error', () => {
        res.off('close', onClose);
        if (!res.destroyed && !res.writableEnded) res.destroy();
      });
      stream.pipe(res);
    } catch {
      res.status(500).json({ error: 'Failed to read encrypted vault snapshot.' });
    }
  });
}
