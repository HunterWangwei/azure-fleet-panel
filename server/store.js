import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, getDbFilePath, runInTransaction } from './db.js';
import { resolveDataDir } from './runtime-paths.js';
import { generateSshKeyPair, parsePublicKeyInfo, sanitizeKeyFilename } from './ssh-keygen.js';

let migrationChecked = false;

export function getMasterKey() {
  const dataDir = resolveDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  if (process.env.AZURE_PANEL_MASTER_KEY) {
    return crypto.scryptSync(process.env.AZURE_PANEL_MASTER_KEY, 'azure-fleet-panel', 32);
  }
  const keyFile = path.join(dataDir, 'master.key');
  if (!fs.existsSync(keyFile)) {
    fs.writeFileSync(keyFile, crypto.randomBytes(32), { mode: 0o600 });
  }
  return fs.readFileSync(keyFile);
}

export function encryptJson(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return JSON.stringify({
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  });
}

export function decryptJson(serializedPayload) {
  const payload = typeof serializedPayload === 'string' ? JSON.parse(serializedPayload) : serializedPayload;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(payload.data, 'base64')),
    decipher.final(),
  ]).toString('utf8'));
}

function ensureLegacyMigrated() {
  if (migrationChecked) return;
  migrationChecked = true;
  const db = getDb();
  const doneRow = db.prepare('SELECT value FROM app_meta WHERE key = ?').get('legacy_json_migrated');
  if (doneRow) return;

  const dataDir = resolveDataDir();
  const legacyAccountsFile = path.join(dataDir, 'accounts.enc.json');
  const legacySettingsFile = path.join(dataDir, 'settings.enc.json');
  const legacyCacheFile = path.join(dataDir, 'cache.json');

  const hasAnyLegacy = [legacyAccountsFile, legacySettingsFile, legacyCacheFile].some((f) => fs.existsSync(f));
  if (!hasAnyLegacy) {
    db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('legacy_json_migrated', new Date().toISOString());
    return;
  }

  try {
    runInTransaction((tx) => {
      const nowIso = new Date().toISOString();

      if (fs.existsSync(legacyAccountsFile)) {
        const legacyAccounts = decryptJson(fs.readFileSync(legacyAccountsFile, 'utf8'));
        const upsertAcc = tx.prepare(`
          INSERT OR REPLACE INTO accounts (id, provider, name, email, app_id, tenant, secret_enc, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const acc of Array.isArray(legacyAccounts) ? legacyAccounts : []) {
          if (!acc?.appId || !acc?.password || !acc?.tenant) continue;
          upsertAcc.run(
            acc.id || crypto.randomUUID(),
            acc.provider || 'azure',
            acc.name || acc.email || `Azure ${acc.appId.slice(0, 8)}`,
            acc.email || null,
            acc.appId,
            acc.tenant,
            encryptJson({ password: acc.password, token: acc.token || null, proxy: acc.proxy || null }),
            acc.createdAt || nowIso,
            nowIso,
          );
        }
      }

      if (fs.existsSync(legacySettingsFile)) {
        const legacySettings = decryptJson(fs.readFileSync(legacySettingsFile, 'utf8')) || {};
        const { sshKeys: legacyKeys, ...restSettings } = legacySettings;
        tx.prepare('INSERT OR REPLACE INTO settings (key, value_enc, updated_at) VALUES (?, ?, ?)').run(
          'core',
          encryptJson(restSettings),
          nowIso,
        );
        if (Array.isArray(legacyKeys)) {
          const insertKey = tx.prepare(`
            INSERT OR REPLACE INTO ssh_keys (id, name, algorithm, fingerprint, public_key, private_key_enc, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `);
          for (const k of legacyKeys) {
            if (!k?.name || !k?.publicKey) continue;
            let algorithm = 'SSH';
            let fingerprint = '—';
            try {
              const info = parsePublicKeyInfo(k.publicKey);
              algorithm = info.algorithm;
              fingerprint = info.fingerprint;
            } catch { /* preserve legacy key */ }
            insertKey.run(
              k.id || crypto.randomUUID(),
              k.name,
              algorithm,
              fingerprint,
              k.publicKey,
              null,
              k.createdAt || nowIso,
            );
          }
        }
      }

      if (fs.existsSync(legacyCacheFile)) {
        try {
          const rawCache = JSON.parse(fs.readFileSync(legacyCacheFile, 'utf8')) || {};
          const nowMs = Date.now();
          const upsertCache = tx.prepare(`
            INSERT OR REPLACE INTO resource_cache (cache_key, payload_json, updated_at, expires_at)
            VALUES (?, ?, ?, ?)
          `);
          for (const [cacheKey, entry] of Object.entries(rawCache)) {
            if (entry && typeof entry === 'object' && entry.expiresAt > nowMs) {
              upsertCache.run(
                cacheKey,
                JSON.stringify(entry.value),
                Number(entry.updatedAt || nowMs),
                Number(entry.expiresAt),
              );
            }
          }
        } catch { /* ignore corrupt cache file */ }
      }

      tx.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run('legacy_json_migrated', nowIso);
    });

    for (const legacyFile of [legacyAccountsFile, legacySettingsFile, legacyCacheFile]) {
      if (fs.existsSync(legacyFile)) {
        try { fs.renameSync(legacyFile, `${legacyFile}.migrated.bak`); } catch { /* ignore */ }
      }
    }
    console.log('[sqlite] 已将旧版 .data JSON 数据自动平滑迁移至 SQLite 数据库 (.data/azure-fleet.db)');
  } catch (err) {
    console.error('[sqlite] 旧版数据迁移警告:', err.message);
  }
}

export function loadAccounts() {
  ensureLegacyMigrated();
  const db = getDb();
  const rows = db.prepare('SELECT id, provider, name, email, app_id, tenant, secret_enc, created_at FROM accounts ORDER BY created_at ASC').all();
  return rows.map((row) => {
    const secret = decryptJson(row.secret_enc);
    const provider = row.provider || (row.tenant === 'digitalocean' ? 'digitalocean' : 'azure');
    return {
      id: row.id,
      provider,
      name: row.name,
      email: row.email || null,
      appId: row.app_id,
      tenant: row.tenant,
      password: secret.password || secret.token || '',
      token: secret.token || (provider === 'digitalocean' ? secret.password : null),
      proxy: secret.proxy || null,
      createdAt: row.created_at,
    };
  });
}

export function saveAccounts(accounts) {
  ensureLegacyMigrated();
  const nowIso = new Date().toISOString();
  runInTransaction((tx) => {
    const keepIds = new Set();
    const upsert = tx.prepare(`
      INSERT INTO accounts (id, provider, name, email, app_id, tenant, secret_enc, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        provider = excluded.provider,
        name = excluded.name,
        email = excluded.email,
        app_id = excluded.app_id,
        tenant = excluded.tenant,
        secret_enc = excluded.secret_enc,
        updated_at = excluded.updated_at
    `);
    for (const acc of accounts) {
      const id = acc.id || crypto.randomUUID();
      const provider = acc.provider || (acc.tenant === 'digitalocean' ? 'digitalocean' : 'azure');
      keepIds.add(id);
      upsert.run(
        id,
        provider,
        acc.name,
        acc.email || null,
        acc.appId,
        acc.tenant,
        encryptJson({
          password: acc.password || acc.token || '',
          token: acc.token || (provider === 'digitalocean' ? acc.password : null),
          proxy: acc.proxy || null,
        }),
        acc.createdAt || nowIso,
        nowIso,
      );
    }
    const existingRows = tx.prepare('SELECT id FROM accounts').all();
    const delStmt = tx.prepare('DELETE FROM accounts WHERE id = ?');
    for (const row of existingRows) {
      if (!keepIds.has(row.id)) delStmt.run(row.id);
    }
  });
}

export function loadSettings() {
  ensureLegacyMigrated();
  const db = getDb();
  const row = db.prepare('SELECT value_enc FROM settings WHERE key = ?').get('core');
  if (!row) return {};
  try {
    return decryptJson(row.value_enc) || {};
  } catch {
    return {};
  }
}

export function saveSettings(settings) {
  ensureLegacyMigrated();
  const db = getDb();
  const { sshKeys: _ignoredLegacyField, ...cleanSettings } = settings || {};
  db.prepare(`
    INSERT INTO settings (key, value_enc, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_enc = excluded.value_enc,
      updated_at = excluded.updated_at
  `).run('core', encryptJson(cleanSettings), new Date().toISOString());
}

// SSH Keybook SQLite CRUD
export function listSshKeys() {
  ensureLegacyMigrated();
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, name, algorithm, fingerprint, public_key,
           CASE WHEN private_key_enc IS NOT NULL THEN 1 ELSE 0 END AS has_private_key,
           created_at
    FROM ssh_keys
    ORDER BY created_at DESC
  `).all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    algorithm: r.algorithm,
    fingerprint: r.fingerprint,
    publicKey: r.public_key,
    hasPrivateKey: Boolean(r.has_private_key),
    createdAt: r.created_at,
  }));
}

export function addSshKey({ name, publicKey }) {
  ensureLegacyMigrated();
  const trimmedName = String(name || '').trim();
  if (!trimmedName) throw new Error('请填写密钥备注名称');
  const { normalizedPublicKey, algorithm, fingerprint } = parsePublicKeyInfo(publicKey);
  const entry = {
    id: crypto.randomUUID(),
    name: trimmedName,
    algorithm,
    fingerprint,
    publicKey: normalizedPublicKey,
    hasPrivateKey: false,
    createdAt: new Date().toISOString(),
  };
  getDb().prepare(`
    INSERT INTO ssh_keys (id, name, algorithm, fingerprint, public_key, private_key_enc, created_at)
    VALUES (?, ?, ?, ?, ?, NULL, ?)
  `).run(entry.id, entry.name, entry.algorithm, entry.fingerprint, entry.publicKey, entry.createdAt);
  return entry;
}

export function createGeneratedSshKey({ name, type = 'ed25519', comment = '', savePrivateKey = true }) {
  ensureLegacyMigrated();
  const trimmedName = String(name || '').trim();
  if (!trimmedName) throw new Error('请填写要生成的密钥名称');
  const generated = generateSshKeyPair({
    name: trimmedName,
    type,
    comment: comment || trimmedName,
  });
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const privateKeyEnc = savePrivateKey ? encryptJson({ privateKey: generated.privateKey }) : null;

  getDb().prepare(`
    INSERT INTO ssh_keys (id, name, algorithm, fingerprint, public_key, private_key_enc, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, trimmedName, generated.algorithm, generated.fingerprint, generated.publicKey, privateKeyEnc, createdAt);

  return {
    entry: {
      id,
      name: trimmedName,
      algorithm: generated.algorithm,
      fingerprint: generated.fingerprint,
      publicKey: generated.publicKey,
      hasPrivateKey: Boolean(savePrivateKey),
      createdAt,
    },
    privateKey: generated.privateKey,
    publicKey: generated.publicKey,
    filenameBase: generated.filenameBase,
  };
}

export function getSshPrivateKey(id) {
  ensureLegacyMigrated();
  const row = getDb().prepare('SELECT id, name, algorithm, public_key, private_key_enc FROM ssh_keys WHERE id = ?').get(id);
  if (!row) {
    const err = new Error('未找到该 SSH 密钥');
    err.status = 404;
    throw err;
  }
  if (!row.private_key_enc) {
    const err = new Error('该条目仅导入了公钥（或生成时未托管私钥），不包含可导出的私钥');
    err.status = 400;
    throw err;
  }
  const secret = decryptJson(row.private_key_enc);
  return {
    id: row.id,
    name: row.name,
    algorithm: row.algorithm,
    filenameBase: sanitizeKeyFilename(row.name),
    publicKey: row.public_key,
    privateKey: secret.privateKey,
  };
}

export function deleteSshKey(id) {
  ensureLegacyMigrated();
  getDb().prepare('DELETE FROM ssh_keys WHERE id = ?').run(id);
}

export function getDatabaseStats() {
  ensureLegacyMigrated();
  const db = getDb();
  const dbPath = getDbFilePath();
  let sizeBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      if (fs.existsSync(dbPath + suffix)) sizeBytes += fs.statSync(dbPath + suffix).size;
    } catch { /* ignore */ }
  }
  const accountCount = db.prepare('SELECT COUNT(*) AS c FROM accounts').get()?.c || 0;
  const sshKeyCount = db.prepare('SELECT COUNT(*) AS c FROM ssh_keys').get()?.c || 0;
  const cacheCount = db.prepare('SELECT COUNT(*) AS c FROM resource_cache WHERE expires_at > ?').get(Date.now())?.c || 0;
  return {
    engine: 'SQLite (WAL + AES-256-GCM)',
    fileName: '.data/azure-fleet.db',
    sizeBytes,
    accountCount: Number(accountCount),
    sshKeyCount: Number(sshKeyCount),
    cacheCount: Number(cacheCount),
  };
}

export function maskedProxy(proxy) {
  if (!proxy) return null;
  try {
    const url = new URL(proxy);
    return `${url.protocol}//${url.username ? '***@' : ''}${url.hostname}:${url.port}`;
  } catch {
    return '已配置';
  }
}

export function maskedWebhook(webhookUrl) {
  if (!webhookUrl) return null;
  try {
    const url = new URL(webhookUrl);
    const segs = url.pathname.split('/').filter(Boolean);
    const tail = segs.length ? `/${segs[0]}/${segs.length > 1 ? '***' : ''}` : '';
    return `${url.protocol}//${url.host}${tail}`;
  } catch {
    return '已配置';
  }
}

export function publicAccount(account) {
  const proxy = maskedProxy(account.proxy);
  const provider = account.provider || (account.tenant === 'digitalocean' ? 'digitalocean' : 'azure');
  return {
    id: account.id,
    provider,
    name: account.name,
    email: account.email || null,
    appId: account.appId,
    tenant: account.tenant,
    createdAt: account.createdAt,
    proxy,
  };
}
