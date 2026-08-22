import crypto from 'node:crypto';
import express from 'express';
import path from 'node:path';
import { createVm, getAccountCost, getRegionalQuotas, getSubscriptionCost, getSubscriptionOverview, getToken, getVmDetails, listSubscriptions, listVms, resolveAccountIdentity, vmAction } from './azure.js';
import { cacheStatus, invalidateCache } from './cache.js';
import { loadAccounts, loadSettings, maskedProxy, publicAccount, saveAccounts, saveSettings } from './store.js';

const app = express();
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
app.use(express.json({ limit: '2mb' }));

function findAccount(id) {
  const account = loadAccounts().find((item) => item.id === id);
  if (!account) { const error = new Error('账号不存在'); error.status = 404; throw error; }
  return account;
}

function validateProxy(proxy) {
  if (!proxy) return null;
  if (!/^socks5h?:\/\//i.test(proxy)) throw new Error('代理地址必须以 socks5:// 或 socks5h:// 开头');
  const parsed = new URL(proxy);
  if (!parsed.hostname || !parsed.port) throw new Error('代理地址必须包含主机和端口');
  return proxy;
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/cache', (_req, res) => res.json(cacheStatus()));
app.delete('/api/cache', (_req, res) => { invalidateCache(); res.status(204).end(); });
app.get('/api/settings', (_req, res) => {
  const proxy = loadSettings().proxy || process.env.AZURE_PANEL_PROXY || null;
  res.json({ proxy: maskedProxy(proxy), source: loadSettings().proxy ? 'saved' : process.env.AZURE_PANEL_PROXY ? 'environment' : null });
});
app.patch('/api/settings/proxy', async (req, res, next) => {
  try {
    const proxy = validateProxy(req.body.proxy?.trim());
    const accounts = loadAccounts();
    if (proxy && accounts.length) await getToken({ ...accounts[0], proxy });
    const settings = loadSettings();
    settings.proxy = proxy;
    saveSettings(settings);
    res.json({ proxy: maskedProxy(proxy), source: proxy ? 'saved' : null, tested: Boolean(proxy && accounts.length) });
  } catch (error) { next(error); }
});
app.get('/api/accounts', (_req, res) => res.json(loadAccounts().map(publicAccount)));
app.get('/api/accounts/:id/overview', async (req, res, next) => {
  try {
    const account = findAccount(req.params.id);
    const force = req.query.refresh === '1';
    const [identity, subscriptions] = await Promise.all([resolveAccountIdentity(account, force), listSubscriptions(account, force)]);
    if (!account.email && identity.email) {
      const accounts = loadAccounts();
      const saved = accounts.find((item) => item.id === account.id);
      if (saved) { saved.email = identity.email; saved.name = identity.email; saveAccounts(accounts); }
    }
    res.json({
      ...publicAccount({ ...account, email: account.email || identity.email, name: account.email || identity.email || account.name }),
      displayName: identity.displayName,
      status: 'connected',
      subscriptionCount: subscriptions.length,
      subscriptions,
    });
  } catch (error) { next(error); }
});
app.get('/api/accounts/:id/cost', async (req, res, next) => {
  try { res.json(await getAccountCost(findAccount(req.params.id))); } catch (error) { next(error); }
});
app.post('/api/accounts', async (req, res, next) => {
  try {
    const inputs = Array.isArray(req.body) ? req.body : [req.body];
    if (!inputs.length) throw new Error('没有可导入的账号');
    const accounts = loadAccounts();
    const created = [];
    for (const input of inputs) {
      if (!input.appId || !input.password || !input.tenant) throw new Error('每个账号都需要 appId、password 和 tenant');
      const candidate = { ...input, email: input.email || null, name: input.email || input.name || input.displayName || `Azure ${input.appId.slice(0, 8)}` };
      candidate.proxy = validateProxy(input.proxy);
      await getToken(candidate);
      if (!candidate.email) {
        const identity = await resolveAccountIdentity(candidate);
        candidate.email = identity.email;
        candidate.name = identity.email || candidate.name || identity.displayName;
      }
      const duplicate = accounts.find((item) => item.appId === input.appId && item.tenant === input.tenant);
      if (duplicate) {
        duplicate.password = input.password;
        duplicate.name = candidate.name;
        duplicate.email = candidate.email;
        duplicate.proxy = candidate.proxy;
        created.push(publicAccount(duplicate));
      } else {
        const account = { id: crypto.randomUUID(), appId: input.appId, password: input.password, tenant: input.tenant, name: candidate.name, email: candidate.email, proxy: candidate.proxy, createdAt: new Date().toISOString() };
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
    await getToken(candidate);
    account.proxy = proxy;
    saveAccounts(accounts);
    invalidateCache(`identity:${account.id}`);
    invalidateCache(`subscriptions:${account.id}`);
    invalidateCache(`vms:${account.id}`);
    res.json(publicAccount(account));
  } catch (error) { next(error); }
});
app.patch('/api/accounts/:id/profile', (req, res, next) => {
  try {
    const accounts = loadAccounts();
    const account = accounts.find((item) => item.id === req.params.id);
    if (!account) return res.status(404).json({ error: '账号不存在' });
    const email = req.body.email?.trim();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('请输入有效的邮箱地址');
    account.email = email;
    account.name = email;
    saveAccounts(accounts);
    invalidateCache(`identity:${account.id}`);
    res.json(publicAccount(account));
  } catch (error) { next(error); }
});
app.delete('/api/accounts/:id', (req, res, next) => {
  try {
    const accounts = loadAccounts();
    const nextAccounts = accounts.filter((item) => item.id !== req.params.id);
    if (accounts.length === nextAccounts.length) return res.status(404).json({ error: '账号不存在' });
    saveAccounts(nextAccounts);
    invalidateCache();
    res.status(204).end();
  } catch (error) { next(error); }
});
app.get('/api/accounts/:id/subscriptions', async (req, res, next) => {
  try { res.json(await listSubscriptions(findAccount(req.params.id), req.query.refresh === '1')); } catch (error) { next(error); }
});
app.get('/api/accounts/:id/subscriptions/:subscriptionId', async (req, res, next) => {
  try { res.json(await getSubscriptionOverview(findAccount(req.params.id), req.params.subscriptionId, req.query.refresh === '1')); } catch (error) { next(error); }
});
app.get('/api/accounts/:id/subscriptions/:subscriptionId/quotas', async (req, res, next) => {
  try {
    if (!req.query.location) throw new Error('请选择区域');
    res.json(await getRegionalQuotas(findAccount(req.params.id), req.params.subscriptionId, req.query.location, req.query.refresh === '1'));
  } catch (error) { next(error); }
});
app.get('/api/accounts/:id/subscriptions/:subscriptionId/cost', async (req, res, next) => {
  try { res.json(await getSubscriptionCost(findAccount(req.params.id), req.params.subscriptionId, req.query.refresh === '1')); } catch (error) { next(error); }
});
app.get('/api/vms', async (req, res) => {
  const force = req.query.refresh === '1';
  const results = await Promise.allSettled(loadAccounts().map((account) => listVms(account, force)));
  res.json({
    items: results.filter((item) => item.status === 'fulfilled').flatMap((item) => item.value),
    errors: results.map((item, index) => item.status === 'rejected' ? ({ account: loadAccounts()[index]?.name, message: item.reason.message }) : null).filter(Boolean),
  });
});
app.post('/api/vms/action', async (req, res, next) => {
  try {
    const { targets, action } = req.body;
    if (!Array.isArray(targets) || !targets.length) throw new Error('请选择虚拟机');
    const results = await Promise.allSettled(targets.map((vm) => vmAction(findAccount(vm.accountId), vm, action)));
    res.json(results.map((result, index) => ({ id: targets[index].id, ok: result.status === 'fulfilled', error: result.reason?.message })));
  } catch (error) { next(error); }
});
app.post('/api/vms/details', async (req, res, next) => {
  try { res.json(await getVmDetails(findAccount(req.body.accountId), req.body, req.query.refresh === '1')); } catch (error) { next(error); }
});
app.post('/api/vms', async (req, res, next) => {
  try { res.status(202).json(await createVm(findAccount(req.body.accountId), req.body)); } catch (error) { next(error); }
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
app.listen(port, host, () => console.log(`Azure Fleet API: http://${host}:${port}`));
