import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import {
  clearSessionCookie,
  createSessionCookie,
  getAuthStatus,
  requireAuth,
  updateSavedPassword,
  verifyPassword,
} from './auth.js';
import {
  createVm,
  deleteVmNsgRule,
  getAccountCost,
  getRegionalQuotas,
  getRegionalVmSkus,
  getSubscriptionCost,
  getSubscriptionOverview,
  getSubscriptionRegionCapabilities,
  getToken,
  getVmDetails,
  getVmMetrics,
  invalidateTokens,
  enrichSubscriptionsWithAiTier,
  listAllAccountSubscriptions,
  listSubscriptions,
  listVms,
  resetVmAccess,
  resolveAccountIdentity,
  rotateVmPublicIp,
  runVmCommand,
  upsertVmNsgRule,
  vmAction,
} from './azure.js';
import { cacheStatus, invalidateCache } from './cache.js';
import {
  createDoDroplet,
  deleteDoFirewallRule,
  doDropletAction,
  getDoAccountCost,
  getDoAccountOverview,
  getDoCapabilities,
  getDoDropletDetails,
  getDoDropletMetrics,
  getDoRegionalQuotas,
  getDoRegionSkus,
  getDoSubscriptionOverview,
  listDoDroplets,
  resetDoDropletAccess,
  rotateDoDropletIp,
  upsertDoFirewallRule,
  verifyDoAccount,
} from './digitalocean.js';
import {
  getPublicAlertSettings,
  restartMonitorScheduler,
  runFleetHealthCheck,
  sendWebhookNotification,
} from './monitor.js';
import {
  addSshKey,
  createGeneratedSshKey,
  deleteSshKey,
  getDatabaseStats,
  getSshPrivateKey,
  listSshKeys,
  loadAccounts,
  loadSettings,
  maskedProxy,
  publicAccount,
  saveAccounts,
  saveSettings,
} from './store.js';

const app = express();
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
app.use(express.json({ limit: '2mb' }));

// Origin protection for state-mutating API calls
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      const reqHost = (req.headers.host || '').split(':')[0];
      const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]', host, reqHost].filter(Boolean));
      if (!allowedHosts.has(parsed.hostname)) {
        return res.status(403).json({ error: '拒绝跨站来源请求 (Origin 校验未通过)' });
      }
    } catch {
      return res.status(403).json({ error: '非法的 Origin 请求头' });
    }
  }
  return next();
});

app.use('/api', requireAuth);

function findAccount(id) {
  const account = loadAccounts().find((item) => item.id === id);
  if (!account) {
    const error = new Error('账号不存在');
    error.status = 404;
    throw error;
  }
  return account;
}

function isDoAccount(account) {
  return account?.provider === 'digitalocean' || account?.tenant === 'digitalocean';
}

function validateProxy(proxy) {
  if (!proxy) return null;
  if (!/^socks5h?:\/\//i.test(proxy)) throw new Error('代理地址必须以 socks5:// 或 socks5h:// 开头');
  const parsed = new URL(proxy);
  if (!parsed.hostname || !parsed.port) throw new Error('代理地址必须包含主机和端口');
  return proxy;
}

async function testAccountConnection(account) {
  if (isDoAccount(account)) {
    return verifyDoAccount(account);
  }
  return getToken(account, { forceRefresh: true });
}

// Health & Auth APIs
app.get('/api/health', (_req, res) => res.json({ ok: true, storage: 'sqlite', providers: ['azure', 'digitalocean'] }));
app.get('/api/auth/status', (req, res) => res.json(getAuthStatus(req)));

app.post('/api/auth/login', (req, res) => {
  const { password } = req.body || {};
  if (!verifyPassword(password)) {
    return res.status(401).json({ error: '面板访问密码错误' });
  }
  res.setHeader('Set-Cookie', createSessionCookie());
  return res.json({ ok: true, ...getAuthStatus(req), authenticated: true });
});

app.post('/api/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', clearSessionCookie());
  res.status(204).end();
});

app.patch('/api/settings/password', (req, res, next) => {
  try {
    const nextPwd = req.body.password?.trim() || '';
    updateSavedPassword(nextPwd);
    if (nextPwd) {
      res.setHeader('Set-Cookie', createSessionCookie());
    } else {
      res.setHeader('Set-Cookie', clearSessionCookie());
    }
    res.json(getAuthStatus(req));
  } catch (error) { next(error); }
});

// Cache, SQLite Storage & Proxy Settings
app.get('/api/cache', (_req, res) => res.json(cacheStatus()));
app.delete('/api/cache', (_req, res) => {
  invalidateCache();
  res.status(204).end();
});

app.get('/api/settings', (_req, res) => {
  const saved = loadSettings().proxy;
  const proxy = saved || process.env.AZURE_PANEL_PROXY || null;
  res.json({
    proxy: maskedProxy(proxy),
    source: saved ? 'saved' : process.env.AZURE_PANEL_PROXY ? 'environment' : null,
    alerts: getPublicAlertSettings(),
    storage: getDatabaseStats(),
  });
});

app.patch('/api/settings/proxy', async (req, res, next) => {
  try {
    const proxy = validateProxy(req.body.proxy?.trim());
    const accounts = loadAccounts();
    if (proxy && accounts.length) await testAccountConnection({ ...accounts[0], proxy });
    const settings = loadSettings();
    settings.proxy = proxy;
    saveSettings(settings);
    invalidateTokens();
    res.json({
      proxy: maskedProxy(proxy),
      source: proxy ? 'saved' : null,
      tested: Boolean(proxy && accounts.length),
    });
  } catch (error) { next(error); }
});

// SSH Keybook APIs (SQLite-backed: Import, Generate Ed25519/RSA4096, Export .pub / .pem / authorized_keys)
app.get('/api/ssh-keys', (_req, res) => {
  res.json(listSshKeys());
});

app.post('/api/ssh-keys', (req, res, next) => {
  try {
    const entry = addSshKey({
      name: req.body?.name,
      publicKey: req.body?.publicKey,
    });
    res.status(201).json(entry);
  } catch (error) { next(error); }
});

app.post('/api/ssh-keys/generate', (req, res, next) => {
  try {
    const result = createGeneratedSshKey({
      name: req.body?.name,
      type: req.body?.type || 'ed25519',
      comment: req.body?.comment || '',
      savePrivateKey: req.body?.savePrivateKey !== false,
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.get('/api/ssh-keys/export/authorized-keys', (_req, res) => {
  const keys = listSshKeys();
  const content = keys.map((k) => `# ${k.name} (${k.algorithm} · ${k.fingerprint})\n${k.publicKey}`).join('\n\n') + (keys.length ? '\n' : '');
  res.json({ count: keys.length, content });
});

app.get('/api/ssh-keys/:id/private-key', (req, res, next) => {
  try {
    res.json(getSshPrivateKey(req.params.id));
  } catch (error) { next(error); }
});

app.delete('/api/ssh-keys/:id', (req, res, next) => {
  try {
    deleteSshKey(req.params.id);
    res.status(204).end();
  } catch (error) { next(error); }
});

// Webhook Alerts & Scheduled Health Check APIs
app.patch('/api/settings/alerts', (req, res, next) => {
  try {
    const settings = loadSettings();
    const prev = settings.alerts || {};
    const webhookInput = req.body.webhookUrl !== undefined ? req.body.webhookUrl.trim() : prev.webhookUrl;
    if (webhookInput) {
      const parsed = new URL(webhookInput);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Webhook 必须为 http(s) URL');
    }
    settings.alerts = {
      ...prev,
      enabled: req.body.enabled !== undefined ? Boolean(req.body.enabled) : Boolean(prev.enabled),
      webhookUrl: webhookInput || null,
      budgetThresholdUsd: Math.max(0, Number(req.body.budgetThresholdUsd ?? prev.budgetThresholdUsd ?? 0)),
      intervalMinutes: Math.max(5, Number(req.body.intervalMinutes ?? prev.intervalMinutes ?? 60)),
    };
    saveSettings(settings);
    restartMonitorScheduler();
    res.json(getPublicAlertSettings());
  } catch (error) { next(error); }
});

app.post('/api/settings/alerts/test', async (req, res, next) => {
  try {
    const url = req.body?.webhookUrl?.trim() || loadSettings().alerts?.webhookUrl;
    await sendWebhookNotification(url, 'Azure Fleet 测试通知', [
      'Webhook 告警通道连接测试成功',
      `触发时间：${new Date().toLocaleString('zh-CN')}`,
    ]);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post('/api/settings/alerts/check', async (_req, res, next) => {
  try {
    res.json(await runFleetHealthCheck({ manual: true }));
  } catch (error) { next(error); }
});

// Accounts & Subscriptions APIs (Azure + DigitalOcean)
app.get('/api/accounts', (_req, res) => res.json(loadAccounts().map(publicAccount)));

app.get('/api/accounts/:id/overview', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';

    if (isDoAccount(account)) {
      const doOverview = await getDoAccountOverview(account, force);
      if (!account.email && doOverview.email) {
        const accounts = loadAccounts();
        const saved = accounts.find((item) => item.id === account.id);
        if (saved) {
          saved.email = doOverview.email;
          saved.name = doOverview.email;
          saveAccounts(accounts);
        }
      }
      return res.json({
        ...publicAccount({
          ...account,
          email: account.email || doOverview.email,
          name: account.name || account.email || doOverview.email,
        }),
        ...doOverview,
      });
    }

    const [identity, rawSubscriptions] = await Promise.all([
      resolveAccountIdentity(account, force),
      listAllAccountSubscriptions(account, force),
    ]);
    const { subscriptions, aiTier } = await enrichSubscriptionsWithAiTier(account, rawSubscriptions, force);
    if (!account.email && identity.email) {
      const accounts = loadAccounts();
      const saved = accounts.find((item) => item.id === account.id);
      if (saved) {
        saved.email = identity.email;
        saved.name = identity.email;
        saveAccounts(accounts);
      }
    }

    const enabledCount = subscriptions.filter((s) => s.state === 'Enabled').length;
    const warnedCount = subscriptions.filter((s) => s.state === 'Warned' || s.state === 'PastDue').length;
    const disabledCount = subscriptions.filter((s) => s.state === 'Disabled' || s.state === 'Expired').length;

    let status = 'connected';
    let accountStatus = '状态正常';
    if (subscriptions.length === 0) {
      status = 'warning';
      accountStatus = '无订阅权限';
    } else if (enabledCount === 0 && warnedCount === 0) {
      status = 'disabled';
      accountStatus = '订阅已禁用';
    } else if (warnedCount > 0) {
      status = 'warning';
      accountStatus = '账单告警/逾期';
    } else if (disabledCount > 0) {
      accountStatus = `正常 (${disabledCount} 禁用)`;
    }

    return res.json({
      ...publicAccount({
        ...account,
        email: account.email || identity.email,
        name: account.name || account.email || identity.email,
      }),
      displayName: identity.displayName,
      status,
      accountStatus,
      subscriptionCount: subscriptions.length,
      enabledSubscriptionCount: enabledCount + warnedCount,
      aiTier,
      subscriptions,
    });
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/cost', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    if (isDoAccount(account)) {
      return res.json(await getDoAccountCost(account, req.query.refresh === '1'));
    }
    return res.json(await getAccountCost(account));
  } catch (error) { next(error); }
});

app.post('/api/accounts', async (req, res, next) => {
  try {
    const inputs = Array.isArray(req.body) ? req.body : [req.body];
    if (!inputs.length) throw new Error('没有可导入的账号');
    const accounts = loadAccounts();
    const created = [];

    for (const input of inputs) {
      const isDo = input.provider === 'digitalocean' || Boolean(input.token && !input.appId);

      if (isDo) {
        const rawToken = String(input.token || input.password || '').trim();
        if (!rawToken) throw new Error('请填写 DigitalOcean Personal Access Token (dop_v1_...)');
        const proxy = validateProxy(input.proxy?.trim());
        const verified = await verifyDoAccount({ token: rawToken, proxy });
        const email = input.email?.trim() || verified.email || null;
        const name = input.name?.trim() || email || verified.name || `DO ${verified.uuid.slice(0, 8)}`;

        const duplicate = accounts.find((item) => isDoAccount(item) && item.appId === verified.uuid);
        if (duplicate) {
          duplicate.provider = 'digitalocean';
          duplicate.token = rawToken;
          duplicate.password = rawToken;
          duplicate.name = name;
          duplicate.email = email;
          duplicate.proxy = proxy;
          created.push(publicAccount(duplicate));
        } else {
          const account = {
            id: crypto.randomUUID(),
            provider: 'digitalocean',
            appId: verified.uuid,
            password: rawToken,
            token: rawToken,
            tenant: 'digitalocean',
            name,
            email,
            proxy,
            createdAt: new Date().toISOString(),
          };
          accounts.push(account);
          created.push(publicAccount(account));
        }
        continue;
      }

      if (!input.appId || !input.password || !input.tenant) {
        throw new Error('Azure 服务主体需要包含 appId、password 和 tenant');
      }
      const candidate = {
        ...input,
        provider: 'azure',
        email: input.email || null,
        name: input.email || input.name || input.displayName || `Azure ${input.appId.slice(0, 8)}`,
      };
      candidate.proxy = validateProxy(input.proxy);
      await getToken(candidate, { forceRefresh: true });
      if (!candidate.email) {
        const identity = await resolveAccountIdentity(candidate);
        candidate.email = identity.email;
        candidate.name = identity.email || candidate.name || identity.displayName;
      }
      const duplicate = accounts.find((item) => !isDoAccount(item) && item.appId === input.appId && item.tenant === input.tenant);
      if (duplicate) {
        duplicate.provider = 'azure';
        duplicate.password = input.password;
        duplicate.name = candidate.name;
        duplicate.email = candidate.email;
        duplicate.proxy = candidate.proxy;
        invalidateTokens(duplicate.id);
        created.push(publicAccount(duplicate));
      } else {
        const account = {
          id: crypto.randomUUID(),
          provider: 'azure',
          appId: input.appId,
          password: input.password,
          tenant: input.tenant,
          name: candidate.name,
          email: candidate.email,
          proxy: candidate.proxy,
          createdAt: new Date().toISOString(),
        };
        accounts.push(account);
        created.push(publicAccount(account));
      }
    }

    saveAccounts(accounts);
    invalidateCache();
    res.status(201).json(created);
  } catch (error) { next(error); }
});

app.patch('/api/accounts/:id/proxy', async (req, res, next) => {
  try {
    const accounts = loadAccounts();
    const account = accounts.find((item) => item.id === req.params.id);
    if (!account) return res.status(404).json({ error: '账号不存在' });
    const proxy = validateProxy(req.body.proxy?.trim());
    const candidate = { ...account, proxy };
    await testAccountConnection(candidate);
    account.proxy = proxy;
    saveAccounts(accounts);
    invalidateTokens(account.id);
    invalidateCache(`identity:${account.id}`);
    invalidateCache(`subscriptions:${account.id}`);
    invalidateCache(`do:overview:${account.id}`);
    invalidateCache(`vms:${account.id}`);
    res.json(publicAccount(account));
  } catch (error) { next(error); }
});

app.patch('/api/accounts/:id/profile', (req, res, next) => {
  try {
    const accounts = loadAccounts();
    const account = accounts.find((item) => item.id === req.params.id);
    if (!account) return res.status(404).json({ error: '账号不存在' });
    const rawEmail = req.body.email !== undefined ? String(req.body.email || '').trim() : account.email;
    const rawName = req.body.name !== undefined ? String(req.body.name || '').trim() : '';
    if (rawEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rawEmail)) {
      throw new Error('邮箱格式不正确，请填写有效邮箱或留空');
    }
    if (!rawName && !rawEmail) {
      throw new Error('备注名称与邮箱不能同时为空');
    }
    account.email = rawEmail || null;
    account.name = rawName || rawEmail || account.name;
    saveAccounts(accounts);
    invalidateCache(`identity:${account.id}`);
    invalidateCache(`do:overview:${account.id}`);
    invalidateCache(`vms:${account.id}`);
    res.json(publicAccount(account));
  } catch (error) { next(error); }
});

app.post('/api/accounts/batch-proxy', async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (!ids.length) throw new Error('请先选择需要配置代理的账号');
    const proxy = validateProxy(req.body?.proxy?.trim());
    const accounts = loadAccounts();
    const targets = accounts.filter((item) => ids.includes(item.id));
    if (!targets.length) throw new Error('未找到匹配的账号');

    if (proxy) {
      await testAccountConnection({ ...targets[0], proxy });
    }
    for (const acc of targets) {
      acc.proxy = proxy;
      invalidateTokens(acc.id);
      invalidateCache(`identity:${acc.id}`);
      invalidateCache(`subscriptions:${acc.id}`);
      invalidateCache(`subscriptions:all:${acc.id}`);
      invalidateCache(`do:overview:${acc.id}`);
      invalidateCache(`vms:${acc.id}`);
    }
    saveAccounts(accounts);
    res.json({ updated: targets.length, proxy });
  } catch (error) { next(error); }
});

app.post('/api/accounts/batch-delete', (req, res, next) => {
  try {
    const ids = new Set(Array.isArray(req.body?.ids) ? req.body.ids : []);
    if (!ids.size) throw new Error('请先选择需要移除的账号');
    const accounts = loadAccounts();
    const nextAccounts = accounts.filter((item) => !ids.has(item.id));
    const removed = accounts.length - nextAccounts.length;
    saveAccounts(nextAccounts);
    for (const id of ids) invalidateTokens(id);
    invalidateCache();
    res.json({ removed });
  } catch (error) { next(error); }
});

app.delete('/api/accounts/:id', (req, res, next) => {
  try {
    const accounts = loadAccounts();
    const nextAccounts = accounts.filter((item) => item.id !== req.params.id);
    if (accounts.length === nextAccounts.length) return res.status(404).json({ error: '账号不存在' });
    saveAccounts(nextAccounts);
    invalidateTokens(req.params.id);
    invalidateCache();
    res.status(204).end();
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      const ov = await getDoAccountOverview(account, force);
      return res.json(ov.subscriptions || []);
    }
    return res.json(await listAllAccountSubscriptions(account, force));
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions/:subscriptionId', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoSubscriptionOverview(account, force));
    }
    return res.json(await getSubscriptionOverview(account, req.params.subscriptionId, force));
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions/:subscriptionId/quotas', async (req, res, next) => {
  try {
    if (!req.query.location) throw new Error('请选择区域');
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoRegionalQuotas(account, req.query.location, force));
    }
    return res.json(await getRegionalQuotas(account, req.params.subscriptionId, req.query.location, force));
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions/:subscriptionId/region-capabilities', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      const caps = await getDoCapabilities(account, force);
      return res.json(caps.regions);
    }
    return res.json(await getSubscriptionRegionCapabilities(account, req.params.subscriptionId, force));
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions/:subscriptionId/vm-skus', async (req, res, next) => {
  try {
    if (!req.query.location) throw new Error('请选择区域');
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoRegionSkus(account, req.query.location, force));
    }
    return res.json(await getRegionalVmSkus(account, req.params.subscriptionId, req.query.location, force));
  } catch (error) { next(error); }
});

app.get('/api/accounts/:id/subscriptions/:subscriptionId/cost', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoAccountCost(account, force));
    }
    return res.json(await getSubscriptionCost(account, req.params.subscriptionId, force));
  } catch (error) { next(error); }
});

// Unified Virtual Machine & Droplet APIs
app.get('/api/vms', async (req, res) => {
  const force = req.query.refresh === '1';
  const accounts = loadAccounts();
  const results = await Promise.allSettled(
    accounts.map((account) => (isDoAccount(account) ? listDoDroplets(account, force) : listVms(account, force)))
  );
  res.json({
    items: results.filter((item) => item.status === 'fulfilled').flatMap((item) => item.value),
    errors: results
      .map((item, index) => (item.status === 'rejected' ? { account: accounts[index]?.name, message: item.reason.message } : null))
      .filter(Boolean),
  });
});

app.post('/api/vms/action', async (req, res, next) => {
  try {
    const { targets, action, cleanupResources = true } = req.body;
    if (!Array.isArray(targets) || !targets.length) throw new Error('请选择实例');
    const results = await Promise.allSettled(
      targets.map((vm) => {
        const account = findAccount(vm.accountId);
        return isDoAccount(account)
          ? doDropletAction(account, vm, action, { cleanupResources })
          : vmAction(account, vm, action, { cleanupResources });
      })
    );
    res.json(results.map((result, index) => ({
      id: targets[index].id,
      ok: result.status === 'fulfilled',
      cleaned: result.status === 'fulfilled' ? result.value?.cleaned || null : null,
      error: result.reason?.message,
    })));
  } catch (error) { next(error); }
});

app.post('/api/vms/details', async (req, res, next) => {
  try {
    const account = findAccount(req.body.accountId);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoDropletDetails(account, req.body, force));
    }
    return res.json(await getVmDetails(account, req.body, force));
  } catch (error) { next(error); }
});

app.post('/api/vms/metrics', async (req, res, next) => {
  try {
    const account = findAccount(req.body.accountId);
    const force = req.query.refresh === '1';
    if (isDoAccount(account)) {
      return res.json(await getDoDropletMetrics(account, req.body, force));
    }
    return res.json(await getVmMetrics(account, req.body, force));
  } catch (error) { next(error); }
});

app.post('/api/vms/rotate-ip', async (req, res, next) => {
  try {
    const account = findAccount(req.body.accountId);
    if (isDoAccount(account)) {
      return res.json(await rotateDoDropletIp(account, req.body));
    }
    return res.json(await rotateVmPublicIp(account, req.body));
  } catch (error) { next(error); }
});

app.post('/api/vms/nsg-rules', async (req, res, next) => {
  try {
    const { target, rule } = req.body;
    const account = findAccount(target.accountId);
    if (isDoAccount(account)) {
      return res.json(await upsertDoFirewallRule(account, target, rule));
    }
    return res.json(await upsertVmNsgRule(account, target, rule));
  } catch (error) { next(error); }
});

app.delete('/api/vms/nsg-rules', async (req, res, next) => {
  try {
    const { target, nsgId, ruleName } = req.body;
    const account = findAccount(target.accountId);
    if (isDoAccount(account)) {
      return res.json(await deleteDoFirewallRule(account, target, { nsgId, ruleName }));
    }
    return res.json(await deleteVmNsgRule(account, target, { nsgId, ruleName }));
  } catch (error) { next(error); }
});

app.post('/api/vms/run-command', async (req, res, next) => {
  try {
    const { target, script } = req.body;
    const account = findAccount(target.accountId);
    if (isDoAccount(account)) {
      throw new Error('DigitalOcean 暂未开放宿主机免 SSH RunCommand 接口，请直接使用 SSH 终端连接或在创建实例时通过 Cloud-init 脚本执行');
    }
    return res.json(await runVmCommand(account, target, { script, os: target.os }));
  } catch (error) { next(error); }
});

app.post('/api/vms/reset-access', async (req, res, next) => {
  try {
    const { target, username, password } = req.body;
    const account = findAccount(target.accountId);
    if (isDoAccount(account)) {
      return res.json(await resetDoDropletAccess(account, target));
    }
    return res.json(await resetVmAccess(account, target, { username, password, os: target.os }));
  } catch (error) { next(error); }
});

app.post('/api/vms', async (req, res, next) => {
  try {
    const account = findAccount(req.body.accountId);
    if (isDoAccount(account)) {
      return res.status(202).json(await createDoDroplet(account, req.body));
    }
    return res.status(202).json(await createVm(account, req.body));
  } catch (error) { next(error); }
});

app.use(express.static(path.resolve('dist')));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  const file = path.resolve('dist/index.html');
  res.sendFile(file, (error) => error && next());
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || 500).json({ error: error.message || '服务器错误', code: error.code });
});

restartMonitorScheduler();
app.listen(port, host, () => console.log(`Azure Fleet API: http://${host}:${port}`));
