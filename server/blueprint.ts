import fs from 'fs';
import path from 'path';
import { safeJsonParse } from '../src/core/coreUtils';

const MAX_RUST_BLUEPRINT_BYTES = 2 * 1024 * 1024;
const MAX_RUST_FILES = 128;
const MAX_MODULE_FILE_BYTES = 1024 * 1024;
const MAX_DISCOVERED_MODULES = 256;
const BLUEPRINT_CACHE_TTL_MS = 2_000;
const MODULES_CACHE_TTL_MS = 2_000;
const SAFE_MODULE_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/;
const SAFE_RUST_REL_RE = /^[a-zA-Z0-9_./-]+\.rs$/;

export interface BlueprintFileEntry {
  path: string;
  content: string;
  sizeBytes: number;
}

export interface RustBlueprintResponse {
  cargoToml: string;
  mainRs: string;
  files: BlueprintFileEntry[];
}

export interface TackRoomModuleEntry {
  filename: string;
  manifest: Record<string, unknown>;
}

interface BlueprintCacheEntry {
  rootDir: string;
  fingerprint: string;
  checkedAt: number;
  payload: RustBlueprintResponse;
  jsonBuffer: Buffer;
}

interface ModulesCacheEntry {
  rootDir: string;
  fingerprint: string;
  checkedAt: number;
  modules: TackRoomModuleEntry[];
  jsonBuffer: Buffer;
}

let rustBlueprintCache: BlueprintCacheEntry | null = null;
let modulesCache: ModulesCacheEntry | null = null;

function collectRustSources(srcDir: string, realBase: string, out: string[]): void {
  if (!fs.existsSync(srcDir) || out.length >= MAX_RUST_FILES) return;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (out.length >= MAX_RUST_FILES) break;
    const full = path.join(srcDir, entry.name);
    if (entry.isDirectory()) {
      collectRustSources(full, realBase, out);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.rs')) continue;
    try {
      const realFile = fs.realpathSync(full);
      if (!realFile.startsWith(realBase + path.sep)) continue;
      const stat = fs.statSync(realFile);
      if (!stat.isFile() || stat.size > MAX_RUST_BLUEPRINT_BYTES) continue;
      const rel = path.relative(realBase, realFile).replace(/\\/g, '/');
      if (!SAFE_RUST_REL_RE.test(rel)) continue;
      out.push(realFile);
    } catch {
      // Skip unreadable entries
    }
  }
}

function getRustBlueprintCache(rootDir: string): BlueprintCacheEntry | null {
  const now = Date.now();
  if (
    rustBlueprintCache &&
    rustBlueprintCache.rootDir === rootDir &&
    now - rustBlueprintCache.checkedAt < BLUEPRINT_CACHE_TTL_MS
  ) {
    return rustBlueprintCache;
  }

  const baseDir = path.resolve(rootDir, 'rust-server');
  const cargoPath = path.resolve(baseDir, 'Cargo.toml');
  const srcDir = path.resolve(baseDir, 'src');
  const mainPath = path.resolve(srcDir, 'main.rs');
  if (!cargoPath.startsWith(baseDir + path.sep) || !mainPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(cargoPath) || !fs.existsSync(mainPath)) return null;
  const realBase = fs.realpathSync(baseDir);
  const realCargo = fs.realpathSync(cargoPath);
  const realMain = fs.realpathSync(mainPath);
  if (!realCargo.startsWith(realBase + path.sep) || !realMain.startsWith(realBase + path.sep)) {
    return null;
  }
  const cargoStat = fs.statSync(realCargo);
  if (!cargoStat.isFile() || cargoStat.size > MAX_RUST_BLUEPRINT_BYTES) return null;

  const rsPaths: string[] = [];
  collectRustSources(srcDir, realBase, rsPaths);
  rsPaths.sort();

  const stats = rsPaths.map((p) => {
    const s = fs.statSync(p);
    return { p, rel: path.relative(realBase, p).replace(/\\/g, '/'), mtimeMs: s.mtimeMs, size: s.size };
  });
  const fingerprint = `${cargoStat.mtimeMs}:${cargoStat.size}|${stats
    .map((s) => `${s.rel}:${s.mtimeMs}:${s.size}`)
    .join('|')}`;

  if (
    rustBlueprintCache &&
    rustBlueprintCache.rootDir === rootDir &&
    rustBlueprintCache.fingerprint === fingerprint
  ) {
    rustBlueprintCache.checkedAt = now;
    return rustBlueprintCache;
  }

  const cargoToml = fs.readFileSync(realCargo, 'utf8');
  let mainRs = '';
  const files: BlueprintFileEntry[] = [
    { path: 'Cargo.toml', content: cargoToml, sizeBytes: cargoStat.size },
  ];
  let totalBytes = cargoStat.size;
  for (const s of stats) {
    if (totalBytes + s.size > MAX_RUST_BLUEPRINT_BYTES * 2) break;
    const content = fs.readFileSync(s.p, 'utf8');
    if (s.rel === 'src/main.rs') mainRs = content;
    files.push({ path: s.rel, content, sizeBytes: s.size });
    totalBytes += s.size;
  }

  const payload: RustBlueprintResponse = { cargoToml, mainRs, files };
  const entry: BlueprintCacheEntry = {
    rootDir,
    fingerprint,
    checkedAt: now,
    payload,
    jsonBuffer: Buffer.from(JSON.stringify(payload), 'utf8'),
  };
  rustBlueprintCache = entry;
  return entry;
}

export function readRustBlueprintFiles(rootDir: string): RustBlueprintResponse | null {
  return getRustBlueprintCache(rootDir)?.payload ?? null;
}

export function readRustBlueprintJsonBuffer(rootDir: string): Buffer | null {
  return getRustBlueprintCache(rootDir)?.jsonBuffer ?? null;
}

const EMPTY_MODULES_JSON = Buffer.from('{"modules":[]}', 'utf8');

function getTackRoomModulesCache(rootDir: string): ModulesCacheEntry | null {
  const now = Date.now();
  if (
    modulesCache &&
    modulesCache.rootDir === rootDir &&
    now - modulesCache.checkedAt < MODULES_CACHE_TTL_MS
  ) {
    return modulesCache;
  }

  const modulesDir = path.resolve(rootDir, 'modules');
  if (!fs.existsSync(modulesDir)) {
    const empty: ModulesCacheEntry = {
      rootDir,
      fingerprint: 'missing',
      checkedAt: now,
      modules: [],
      jsonBuffer: EMPTY_MODULES_JSON,
    };
    modulesCache = empty;
    return empty;
  }
  let realBase: string;
  try {
    realBase = fs.realpathSync(modulesDir);
  } catch {
    return null;
  }
  let dirEntries: fs.Dirent[];
  try {
    dirEntries = fs.readdirSync(realBase, { withFileTypes: true });
  } catch {
    return null;
  }

  const candidates: Array<{ name: string; fullPath: string; mtimeMs: number; size: number }> = [];
  for (const entry of dirEntries) {
    if (candidates.length >= MAX_DISCOVERED_MODULES) break;
    if (!entry.isFile() || !SAFE_MODULE_FILENAME_RE.test(entry.name)) continue;
    const candidate = path.resolve(realBase, entry.name);
    if (!candidate.startsWith(realBase + path.sep)) continue;
    try {
      const lstat = fs.lstatSync(candidate);
      if (!lstat.isFile() || lstat.isSymbolicLink() || lstat.size > MAX_MODULE_FILE_BYTES) {
        continue;
      }
      candidates.push({ name: entry.name, fullPath: candidate, mtimeMs: lstat.mtimeMs, size: lstat.size });
    } catch {
      // Skip unreadable entries
    }
  }
  candidates.sort((a, b) => a.name.localeCompare(b.name));
  const fingerprint = candidates.map((c) => `${c.name}:${c.mtimeMs}:${c.size}`).join('|');

  if (modulesCache && modulesCache.rootDir === rootDir && modulesCache.fingerprint === fingerprint) {
    modulesCache.checkedAt = now;
    return modulesCache;
  }

  const results: TackRoomModuleEntry[] = [];
  for (const c of candidates) {
    try {
      const rawText = fs.readFileSync(c.fullPath, 'utf8');
      const parsed = safeJsonParse<unknown>(rawText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.id !== 'string' || typeof obj.name !== 'string') continue;
      results.push({ filename: c.name, manifest: obj });
    } catch {
      // Skip unreadable or malformed module JSON files cleanly
    }
  }

  const entry: ModulesCacheEntry = {
    rootDir,
    fingerprint,
    checkedAt: now,
    modules: results,
    jsonBuffer: Buffer.from(JSON.stringify({ modules: results }), 'utf8'),
  };
  modulesCache = entry;
  return entry;
}

export function readTackRoomModules(rootDir: string): TackRoomModuleEntry[] {
  return getTackRoomModulesCache(rootDir)?.modules ?? [];
}

export function readTackRoomModulesJsonBuffer(rootDir: string): Buffer {
  return getTackRoomModulesCache(rootDir)?.jsonBuffer ?? EMPTY_MODULES_JSON;
}
