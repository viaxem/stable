import fs from 'fs';
import path from 'path';

const MAX_RUST_BLUEPRINT_BYTES = 2 * 1024 * 1024;
const MAX_RUST_FILES = 64;
const MAX_MODULE_FILE_BYTES = 256 * 1024;
const MAX_DISCOVERED_MODULES = 64;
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

interface BlueprintCacheEntry {
  fingerprint: string;
  payload: RustBlueprintResponse;
}

let rustBlueprintCache: BlueprintCacheEntry | null = null;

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

export function readRustBlueprintFiles(rootDir: string): RustBlueprintResponse | null {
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

  if (rustBlueprintCache && rustBlueprintCache.fingerprint === fingerprint) {
    return rustBlueprintCache.payload;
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
  rustBlueprintCache = { fingerprint, payload };
  return payload;
}

export function readTackRoomModules(
  rootDir: string
): Array<{ filename: string; manifest: Record<string, unknown> }> {
  const modulesDir = path.resolve(rootDir, 'modules');
  if (!fs.existsSync(modulesDir)) return [];
  let realBase: string;
  try {
    realBase = fs.realpathSync(modulesDir);
  } catch {
    return [];
  }
  let dirEntries: fs.Dirent[];
  try {
    dirEntries = fs.readdirSync(realBase, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ filename: string; manifest: Record<string, unknown> }> = [];
  for (const entry of dirEntries) {
    if (results.length >= MAX_DISCOVERED_MODULES) break;
    if (!entry.isFile() || !SAFE_MODULE_FILENAME_RE.test(entry.name)) continue;
    const candidate = path.resolve(realBase, entry.name);
    if (!candidate.startsWith(realBase + path.sep)) continue;
    try {
      const lstat = fs.lstatSync(candidate);
      if (!lstat.isFile() || lstat.isSymbolicLink() || lstat.size > MAX_MODULE_FILE_BYTES) {
        continue;
      }
      const rawText = fs.readFileSync(candidate, 'utf8');
      const parsed = JSON.parse(rawText) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.id !== 'string' || typeof obj.name !== 'string') continue;
      results.push({ filename: entry.name, manifest: obj });
    } catch {
      // Skip unreadable or malformed module JSON files cleanly
    }
  }
  results.sort((a, b) => a.filename.localeCompare(b.filename));
  return results;
}
