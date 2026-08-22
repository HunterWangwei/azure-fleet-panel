import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve('.data');
const cacheFile = path.join(dataDir, 'cache.json');

function readCache() {
  try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { return {}; }
}

function writeCache(cache) {
  fs.mkdirSync(dataDir, { recursive: true });
  const temporary = `${cacheFile}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(cache));
  fs.renameSync(temporary, cacheFile);
}

export function cacheGet(key) {
  const entry = readCache()[key];
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.value;
}

export function cacheSet(key, value, ttlMs) {
  const cache = readCache();
  cache[key] = { value, updatedAt: Date.now(), expiresAt: Date.now() + ttlMs };
  writeCache(cache);
  return value;
}

export async function remember(key, ttlMs, loader, force = false) {
  if (!force) {
    const cached = cacheGet(key);
    if (cached !== null) return cached;
  }
  return cacheSet(key, await loader(), ttlMs);
}

export function invalidateCache(prefix = '') {
  const cache = readCache();
  for (const key of Object.keys(cache)) if (!prefix || key.startsWith(prefix)) delete cache[key];
  writeCache(cache);
}

export function cacheStatus() {
  const cache = readCache();
  const now = Date.now();
  const entries = Object.entries(cache).map(([key, entry]) => ({ key, updatedAt: entry.updatedAt, expiresAt: entry.expiresAt, valid: entry.expiresAt > now }));
  return { entries, validCount: entries.filter((entry) => entry.valid).length, totalCount: entries.length };
}
