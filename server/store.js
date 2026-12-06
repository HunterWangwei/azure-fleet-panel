import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve('.data');
const dataFile = path.join(dataDir, 'accounts.enc.json');
const settingsFile = path.join(dataDir, 'settings.enc.json');
const keyFile = path.join(dataDir, 'master.key');

export function getMasterKey() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (process.env.AZURE_PANEL_MASTER_KEY) {
    return crypto.scryptSync(process.env.AZURE_PANEL_MASTER_KEY, 'azure-fleet-panel', 32);
  }
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32), { mode: 0o600 });
  return fs.readFileSync(keyFile);
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decrypt(payload) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
  return JSON.parse(Buffer.concat([
    decipher.update(Buffer.from(payload.data, 'base64')),
    decipher.final(),
  ]).toString('utf8'));
}

export function loadAccounts() {
  if (!fs.existsSync(dataFile)) return [];
  return decrypt(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
}

export function saveAccounts(accounts) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(encrypt(accounts), null, 2), { mode: 0o600 });
}

export function loadSettings() {
  if (!fs.existsSync(settingsFile)) return {};
  return decrypt(JSON.parse(fs.readFileSync(settingsFile, 'utf8')));
}

export function saveSettings(settings) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(settingsFile, JSON.stringify(encrypt(settings), null, 2), { mode: 0o600 });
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
  return {
    id: account.id,
    name: account.name,
    email: account.email || null,
    appId: account.appId,
    tenant: account.tenant,
    createdAt: account.createdAt,
    proxy,
  };
}
