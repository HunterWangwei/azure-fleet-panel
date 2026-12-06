import crypto from 'node:crypto';
import { getMasterKey, loadSettings, saveSettings } from './store.js';

const COOKIE_NAME = 'azure_fleet_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function signHmac(data) {
  return crypto.createHmac('sha256', getMasterKey()).update(data).digest('base64url');
}

function activePasswordState() {
  const envPassword = process.env.AZURE_PANEL_PASSWORD?.trim();
  if (envPassword) {
    const fingerprint = crypto.createHash('sha256').update(`env:${envPassword}`).digest('hex').slice(0, 16);
    return { enabled: true, source: 'environment', fingerprint, envPassword };
  }
  const settings = loadSettings();
  if (settings.passwordHash && settings.passwordSalt) {
    const fingerprint = crypto.createHash('sha256').update(`saved:${settings.passwordHash}`).digest('hex').slice(0, 16);
    return {
      enabled: true,
      source: 'saved',
      fingerprint,
      hash: settings.passwordHash,
      salt: settings.passwordSalt,
    };
  }
  return { enabled: false, source: null, fingerprint: 'none' };
}

export function verifyPassword(candidate) {
  const state = activePasswordState();
  if (!state.enabled) return true;
  if (!candidate || typeof candidate !== 'string') return false;

  if (state.source === 'environment') {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(state.envPassword).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const derived = crypto.scryptSync(candidate, Buffer.from(state.salt, 'base64'), 32);
  const expected = Buffer.from(state.hash, 'base64');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export function updateSavedPassword(newPassword) {
  if (process.env.AZURE_PANEL_PASSWORD?.trim()) {
    throw new Error('当前面板密码由环境变量 AZURE_PANEL_PASSWORD 托管，请修改环境变量后重启');
  }
  const settings = loadSettings();
  if (!newPassword) {
    delete settings.passwordHash;
    delete settings.passwordSalt;
  } else {
    if (newPassword.length < 6) throw new Error('面板访问密码至少需要 6 位字符');
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(newPassword, salt, 32);
    settings.passwordSalt = salt.toString('base64');
    settings.passwordHash = hash.toString('base64');
  }
  saveSettings(settings);
}

function parseCookies(header) {
  const map = {};
  if (!header) return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      map[k] = decodeURIComponent(v);
    }
  }
  return map;
}

export function createSessionCookie() {
  const state = activePasswordState();
  const payload = Buffer.from(JSON.stringify({
    exp: Date.now() + SESSION_TTL_MS,
    ver: state.fingerprint,
  })).toString('base64url');
  const sig = signHmac(payload);
  const token = `${payload}.${sig}`;
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function isRequestAuthenticated(req) {
  const state = activePasswordState();
  if (!state.enabled) return true;
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[COOKIE_NAME];
  if (!raw || !raw.includes('.')) return false;
  const [payload, sig] = raw.split('.');
  const expectedSig = signHmac(payload);
  const sigBuf = Buffer.from(sig || '');
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp <= Date.now()) return false;
    if (parsed.ver !== state.fingerprint) return false;
    return true;
  } catch {
    return false;
  }
}

export function getAuthStatus(req) {
  const state = activePasswordState();
  return {
    enabled: state.enabled,
    source: state.source,
    authenticated: isRequestAuthenticated(req),
  };
}

export function requireAuth(req, res, next) {
  if (['/health', '/auth/status', '/auth/login', '/auth/logout'].includes(req.path)) {
    return next();
  }
  if (!isRequestAuthenticated(req)) {
    return res.status(401).json({ error: '面板已启用访问保护，请先输入访问密码登录', code: 'AUTH_REQUIRED' });
  }
  return next();
}
