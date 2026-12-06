import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './runtime-paths.js';

// Silence Node's ExperimentalWarning specifically for built-in SQLite so console stays clean
const origEmit = process.emit;
process.emit = function patchedEmit(event, data, ...args) {
  if (
    event === 'warning' &&
    data &&
    data.name === 'ExperimentalWarning' &&
    String(data.message || '').includes('SQLite')
  ) {
    return false;
  }
  return origEmit.call(process, event, data, ...args);
};

const sqliteModule = typeof process.getBuiltinModule === 'function'
  ? process.getBuiltinModule('node:sqlite')
  : null;

if (!sqliteModule?.DatabaseSync) {
  throw new Error('当前 Node.js 版本不支持内置 node:sqlite，请使用 Node.js 22.5.0 或更高版本（推荐 Node 22 LTS）');
}

const { DatabaseSync } = sqliteModule;

let dbInstance = null;

export function getDbFilePath() {
  return path.join(resolveDataDir(), 'azure-fleet.db');
}

export function getDb() {
  if (dbInstance) return dbInstance;
  const dataDir = resolveDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = getDbFilePath();

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'azure',
      name TEXT NOT NULL,
      email TEXT,
      app_id TEXT NOT NULL,
      tenant TEXT NOT NULL,
      secret_enc TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(app_id, tenant)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_enc TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ssh_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      algorithm TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      public_key TEXT NOT NULL,
      private_key_enc TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS resource_cache (
      cache_key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_resource_cache_expires ON resource_cache(expires_at);
  `);

  // Seamless schema migration for v3.3 -> v4.0 (adds `provider` column if missing)
  const cols = db.prepare('PRAGMA table_info(accounts)').all();
  if (!cols.some((c) => c.name === 'provider')) {
    db.exec("ALTER TABLE accounts ADD COLUMN provider TEXT NOT NULL DEFAULT 'azure';");
  }

  dbInstance = db;
  return dbInstance;
}

export function runInTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore rollback error */ }
    throw err;
  }
}

export function closeDatabase() {
  if (!dbInstance) return;
  try {
    dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    dbInstance.close();
  } catch {
    /* ignore close error */
  } finally {
    dbInstance = null;
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, () => {
    closeDatabase();
    process.exit(0);
  });
}
process.once('beforeExit', closeDatabase);
