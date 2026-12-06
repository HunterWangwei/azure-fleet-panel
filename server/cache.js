import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const dataDir = path.resolve('.data');
const cacheFile = path.join(dataDir, 'cache.json');
const FLUSH_DELAY_MS = 800;

let memoryCache = null;
let flushTimer = null;
let flushChain = Promise.resolve();
let dirty = false;
const inflightLoaders = new Map();

function ensureLoaded() {
  if (memoryCache !== null) return memoryCache;
  memoryCache = new Map();
  try {
    if (fs.existsSync(cacheFile)) {
      const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      const now = Date.now();
      for (const [key, entry] of Object.entries(raw || {})) {
        if (entry && typeof entry === 'object' && entry.expiresAt > now) {
          memoryCache.set(key, entry);
        }
      }
    }
  } catch {
    memoryCache = new Map();
  }
  return memoryCache;
}

function serializeValidEntries() {
  const store = ensureLoaded();
  const now = Date.now();
  const output = {};
  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt > now) {
      output[key] = entry;
    } else {
      store.delete(key);
    }
  }
  return JSON.stringify(output);
}

export function flushCacheAsync() {
  if (!dirty) return flushChain;
  dirty = false;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const payload = serializeValidEntries();
  flushChain = flushChain
    .then(async () => {
      await fsp.mkdir(dataDir, { recursive: true });
      const temporary = `${cacheFile}.${process.pid}.tmp`;
      await fsp.writeFile(temporary, payload, 'utf8');
      await fsp.rename(temporary, cacheFile);
    })
    .catch((err) => {
      console.error('[cache] 异步落盘失败:', err.message);
    });
  return flushChain;
}

export function flushCacheSync() {
  if (!dirty || memoryCache === null) return;
  dirty = false;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  try {
    const payload = serializeValidEntries();
    fs.mkdirSync(dataDir, { recursive: true });
    const temporary = `${cacheFile}.${process.pid}.sync.tmp`;
    fs.writeFileSync(temporary, payload, 'utf8');
    fs.renameSync(temporary, cacheFile);
  } catch (err) {
    console.error('[cache] 退出同步落盘失败:', err.message);
  }
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushCacheAsync();
  }, FLUSH_DELAY_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    flushCacheSync();
    process.exit(0);
  });
}
process.once('beforeExit', flushCacheSync);

export function cacheGet(key) {
  const store = ensureLoaded();
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    scheduleFlush();
    return null;
  }
  return entry.value;
}

export function cacheSet(key, value, ttlMs) {
  const store = ensureLoaded();
  const now = Date.now();
  store.set(key, { value, updatedAt: now, expiresAt: now + ttlMs });
  scheduleFlush();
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
  let changed = false;
  if (!prefix) {
    if (store.size > 0) {
      store.clear();
      changed = true;
    }
  } else {
    for (const key of store.keys()) {
      if (key.startsWith(prefix)) {
        store.delete(key);
        changed = true;
      }
    }
  }
  if (changed) scheduleFlush();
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
    mode: 'memory-debounced-async',
  };
}
