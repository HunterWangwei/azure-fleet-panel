import { getDb } from './db.js';
import { getDatabaseStats } from './store.js';

let memoryCache = null;
const inflightLoaders = new Map();

function ensureLoaded() {
  if (memoryCache !== null) return memoryCache;
  memoryCache = new Map();
  try {
    const db = getDb();
    const now = Date.now();
    // Clean expired entries on boot
    db.prepare('DELETE FROM resource_cache WHERE expires_at <= ?').run(now);
    const rows = db.prepare('SELECT cache_key, payload_json, updated_at, expires_at FROM resource_cache WHERE expires_at > ?').all(now);
    for (const row of rows) {
      try {
        memoryCache.set(row.cache_key, {
          value: JSON.parse(row.payload_json),
          updatedAt: Number(row.updated_at),
          expiresAt: Number(row.expires_at),
        });
      } catch {
        /* skip malformed entry */
      }
    }
  } catch (err) {
    console.error('[cache] SQLite 缓存加载异常:', err.message);
  }
  return memoryCache;
}

export function cacheGet(key) {
  const store = ensureLoaded();
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    try {
      getDb().prepare('DELETE FROM resource_cache WHERE cache_key = ?').run(key);
    } catch { /* ignore */ }
    return null;
  }
  return entry.value;
}

export function cacheSet(key, value, ttlMs) {
  const store = ensureLoaded();
  const now = Date.now();
  const expiresAt = now + ttlMs;
  store.set(key, { value, updatedAt: now, expiresAt });
  try {
    getDb().prepare(`
      INSERT INTO resource_cache (cache_key, payload_json, updated_at, expires_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at,
        expires_at = excluded.expires_at
    `).run(key, JSON.stringify(value), now, expiresAt);
  } catch (err) {
    console.error('[cache] SQLite 写入缓存失败:', err.message);
  }
  return value;
}

export async function remember(key, ttlMs, loader, force = false) {
  if (!force) {
    const cached = cacheGet(key);
    if (cached !== null) return cached;
    if (inflightLoaders.has(key)) return inflightLoaders.get(key);
  }
  const promise = (async () => {
    try {
      const value = await loader();
      return cacheSet(key, value, ttlMs);
    } finally {
      inflightLoaders.delete(key);
    }
  })();
  inflightLoaders.set(key, promise);
  return promise;
}

export function invalidateCache(prefix = '') {
  const store = ensureLoaded();
  if (!prefix) {
    store.clear();
    try {
      getDb().prepare('DELETE FROM resource_cache').run();
    } catch { /* ignore */ }
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
  try {
    const escaped = prefix.replace(/[\\%_]/g, '\\$&');
    getDb().prepare("DELETE FROM resource_cache WHERE cache_key LIKE ? ESCAPE '\\'").run(`${escaped}%`);
  } catch { /* ignore */ }
}

export function cacheStatus() {
  const store = ensureLoaded();
  const now = Date.now();
  const entries = [];
  for (const [key, entry] of store.entries()) {
    entries.push({
      key,
      updatedAt: entry.updatedAt,
      expiresAt: entry.expiresAt,
      valid: entry.expiresAt > now,
    });
  }
  return {
    entries,
    validCount: entries.filter((entry) => entry.valid).length,
    totalCount: entries.length,
    mode: 'sqlite-wal-l1-memory',
    storage: getDatabaseStats(),
  };
}
