import axios from 'axios';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { loadSettings } from './store.js';
import { cacheGet, cacheSet, invalidateCache, remember } from './cache.js';
import { CANDIDATE_REGIONS, evaluateRegionSkus } from './sku-evaluator.js';

const management = 'https://management.azure.com';
const api = {
  subscriptions: '2022-12-01',
  resources: '2021-04-01',
  compute: '2024-07-01',
  disks: '2023-10-02',
  network: '2024-05-01',
  monitor: '2023-10-01',
};

const TOKEN_SAFETY_BUFFER_SEC = 120;
const tokenCache = new Map();
const inflightTokens = new Map();
const proxyAgentCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normId(id) {
  return typeof id === 'string' ? id.toLowerCase() : '';
}

function azureError(body, status) {
  const message = body?.error?.message || body?.error_description || body?.message || `Azure 请求失败 (${status})`;
  const error = new Error(message);
  error.status = status;
  error.code = body?.error?.code;
  return error;
}

function resolveEffectiveProxy(account) {
  return account?.proxy || loadSettings().proxy || process.env.AZURE_PANEL_PROXY || null;
}

function isTransientStreamError(error) {
  const msg = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toUpperCase();
  return (
    msg.includes('stream has been aborted') ||
    msg.includes('aborted') ||
    msg.includes('socket hang up') ||
    msg.includes('premature close') ||
    msg.includes('network socket disconnected') ||
    ['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(code)
  );
}

function proxyAgent(account, forceFresh = false) {
  const proxy = resolveEffectiveProxy(account);
  if (!proxy) return null;
  if (!/^socks5h?:\/\//i.test(proxy)) throw new Error('代理地址必须以 socks5:// 或 socks5h:// 开头');
  if (forceFresh) proxyAgentCache.delete(proxy);
  let cached = proxyAgentCache.get(proxy);
  if (!cached) {
    if (proxyAgentCache.size > 64) proxyAgentCache.clear();
    // keepAlive: false prevents SOCKS5 proxies (Clash/sing-box/v2ray) from reusing half-closed TLS streams ('stream has been aborted')
    cached = new SocksProxyAgent(proxy, { keepAlive: false, timeout: 60000 });
    proxyAgentCache.set(proxy, cached);
  }
  return cached;
}

async function http(account, config, { forceFreshAgent = false } = {}) {
  const agent = proxyAgent(account, forceFreshAgent);
  try {
    return await axios({
      timeout: 60000,
      validateStatus: () => true,
      proxy: false,
      ...(agent ? { httpAgent: agent, httpsAgent: agent } : {}),
      ...config,
      headers: {
        'accept-encoding': 'gzip, deflate',
        connection: 'close',
        ...(config?.headers || {}),
      },
    });
  } catch (error) {
    if (error.code === 'ECONNREFUSED') throw new Error('SOCKS5 代理连接被拒绝');
    throw error;
  }
}

function buildTokenCacheKey(account, scope) {
  const identityKey = account.id || `${account.tenant}:${account.appId}`;
  const proxyKey = resolveEffectiveProxy(account) || 'direct';
  return `${identityKey}|${account.tenant}|${scope}|${proxyKey}`;
}

export function invalidateTokens(accountId = '') {
  if (!accountId) {
    tokenCache.clear();
    return;
  }
  for (const key of tokenCache.keys()) {
    if (key.startsWith(`${accountId}|`)) tokenCache.delete(key);
  }
}

export async function getToken(account, options = {}) {
  return getAccessToken(account, 'https://management.azure.com/.default', options);
}

async function getAccessToken(account, scope, { forceRefresh = false } = {}) {
  const cacheKey = buildTokenCacheKey(account, scope);
  const canCache = Boolean(account.id || (account.appId && account.tenant));

  if (canCache && !forceRefresh) {
    const hit = tokenCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.token;
    if (inflightTokens.has(cacheKey)) return inflightTokens.get(cacheKey);
  }

  const fetchPromise = (async () => {
    const body = new URLSearchParams({
      client_id: account.appId,
      client_secret: account.password,
      grant_type: 'client_credentials',
      scope,
    });
    const response = await http(account, {
      url: `https://login.microsoftonline.com/${account.tenant}/oauth2/v2.0/token`,
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      data: body.toString(),
    });
    if (response.status < 200 || response.status >= 300) throw azureError(response.data, response.status);

    const token = response.data.access_token;
    const expiresInSec = Number(response.data.expires_in) || 3599;
    const ttlMs = Math.max(60, expiresInSec - TOKEN_SAFETY_BUFFER_SEC) * 1000;
    if (canCache) {
      tokenCache.set(cacheKey, { token, expiresAt: Date.now() + ttlMs });
    }
    return token;
  })();

  if (canCache && !forceRefresh) {
    inflightTokens.set(cacheKey, fetchPromise);
  }
  try {
    return await fetchPromise;
  } finally {
    inflightTokens.delete(cacheKey);
  }
}

export async function resolveAccountIdentity(account, force = false) {
  return remember(`identity:${account.id || account.appId}`, 7 * 24 * 60 * 60 * 1000, async () => {
    if (account.email) return { email: account.email, displayName: account.name };
    try {
      const token = await getAccessToken(account, 'https://graph.microsoft.com/.default');
      const filter = encodeURIComponent(`appId eq '${account.appId}'`);
      const response = await http(account, {
        url: `https://graph.microsoft.com/v1.0/servicePrincipals?$filter=${filter}&$select=displayName,servicePrincipalNames`,
        headers: { authorization: `Bearer ${token}` },
      });
      if (response.status < 200 || response.status >= 300) return { email: null, displayName: account.name };
      const principal = response.data?.value?.[0];
      const email = principal?.servicePrincipalNames?.find((value) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) || null;
      return { email, displayName: principal?.displayName || account.name };
    } catch {
      return { email: null, displayName: account.name };
    }
  }, force);
}

async function requestRaw(account, token, pathname, options = {}) {
  const url = new URL(pathname.startsWith('http') ? pathname : `${management}${pathname}`);
  if (!url.searchParams.has('api-version') && options.apiVersion !== false) {
    url.searchParams.set('api-version', options.apiVersion || api.compute);
  }

  let activeToken = token;
  const maxRetries = options.retries ?? 3;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let response;
    try {
      response = await http(
        account,
        {
          url: url.toString(),
          timeout: options.timeout || 60000,
          method: options.method || 'GET',
          headers: { authorization: `Bearer ${activeToken}`, 'content-type': 'application/json' },
          data: options.body,
        },
        { forceFreshAgent: attempt > 0 }
      );
    } catch (netErr) {
      if (attempt < maxRetries && isTransientStreamError(netErr)) {
        await sleep(700 * (attempt + 1));
        continue;
      }
      if (netErr.code === 'ETIMEDOUT' || netErr.code === 'ECONNABORTED') {
        throw new Error('代理或 Azure 请求超时，请稍后重试');
      }
      throw netErr;
    }

    if (response.status === 401 && attempt === 0 && account?.appId) {
      activeToken = await getToken(account, { forceRefresh: true });
      continue;
    }

    if (response.status === 429 && attempt < maxRetries) {
      const retryAfterSec = Number(response.headers?.['retry-after']);
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 15000)
        : (attempt + 1) * 2000;
      await sleep(waitMs);
      continue;
    }

    if (response.status < 200 || response.status >= 300) throw azureError(response.data, response.status);
    return response;
  }
  return null;
}

async function request(account, token, pathname, options = {}) {
  const response = await requestRaw(account, token, pathname, options);
  if (!response || response.status === 204) return null;
  return response.data;
}

async function pollLongRunningOperation(account, token, initialResponse, maxPolls = 90, intervalMs = 3000) {
  if (!initialResponse) return null;
  if (initialResponse.status === 200 || initialResponse.status === 201) {
    return initialResponse.data;
  }
  const locationUrl = initialResponse.headers?.location;
  const asyncUrl = initialResponse.headers?.['azure-asyncoperation'];
  const pollUrl = asyncUrl || locationUrl;
  if (!pollUrl) return initialResponse.data;

  for (let i = 0; i < maxPolls; i += 1) {
    await sleep(intervalMs);
    const pollRes = await requestRaw(account, token, pollUrl, { apiVersion: false, retries: 1 });
    if (!pollRes) continue;

    if (asyncUrl) {
      const st = pollRes.data?.status;
      if (st === 'Succeeded') {
        if (pollRes.data?.properties?.output) return pollRes.data.properties.output;
        if (locationUrl) {
          const finalRes = await requestRaw(account, token, locationUrl, { apiVersion: false, retries: 1 }).catch(() => null);
          if (finalRes?.data) return finalRes.data;
        }
        return pollRes.data;
      }
      if (st === 'Failed' || st === 'Canceled') {
        throw new Error(pollRes.data?.error?.message || `异步操作失败 (${st})`);
      }
    } else if (pollRes.status === 200 || pollRes.status === 201) {
      return pollRes.data;
    }
  }
  throw new Error('等待 Azure 异步任务完成超时');
}

async function waitForVmProvisioning(account, token, base) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const vm = await request(account, token, base, { apiVersion: api.compute });
    const state = vm?.properties?.provisioningState;
    if (state === 'Succeeded') return;
    if (state === 'Failed' || state === 'Canceled') throw new Error(`虚拟机预配失败：${state}`);
    await sleep(8000);
  }
  throw new Error('等待虚拟机预配完成超时，尚未执行 root 配置');
}

async function waitForResourceDeletion(account, token, resourceId, apiVersion, maxPolls = 45, intervalMs = 4000) {
  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    try {
      await request(account, token, resourceId, { apiVersion, retries: 1 });
      await sleep(intervalMs);
    } catch (error) {
      if (error.status === 404) return true;
      throw error;
    }
  }
  return false;
}

async function deleteResourceQuietly(account, token, resourceId, apiVersion, waitUntilGone = false) {
  if (!resourceId) return false;
  try {
    await request(account, token, resourceId, { method: 'DELETE', apiVersion });
    if (waitUntilGone) {
      await waitForResourceDeletion(account, token, resourceId, apiVersion, 25, 3000);
    }
    return true;
  } catch (error) {
    if (error.status === 404) return true;
    return false;
  }
}

async function allPages(account, token, pathname, apiVersion) {
  const items = [];
  let next = pathname;
  while (next) {
    const page = await request(account, token, next, { apiVersion });
    items.push(...(page?.value || []));
    next = page?.nextLink || null;
  }
  return items;
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function networkDetails(account, token, vm, includeSecurityRules = false) {
  const references = vm.properties?.networkProfile?.networkInterfaces || [];
  const interfaces = await Promise.all(references.map(async (reference, index) => {
    const nic = await request(account, token, reference.id, { apiVersion: api.network });
    const securityGroup = nic.properties?.networkSecurityGroup ? {
      id: nic.properties.networkSecurityGroup.id,
      name: nic.properties.networkSecurityGroup.id.split('/').at(-1),
      rules: [],
    } : null;
    if (securityGroup && includeSecurityRules) {
      try {
        const nsg = await request(account, token, securityGroup.id, { apiVersion: api.network });
        securityGroup.rules = (nsg.properties?.securityRules || [])
          .map((rule) => ({
            name: rule.name,
            priority: rule.properties?.priority,
            access: rule.properties?.access,
            direction: rule.properties?.direction,
            protocol: rule.properties?.protocol,
            source: rule.properties?.sourceAddressPrefix || rule.properties?.sourceAddressPrefixes?.join(', '),
            destinationPort: rule.properties?.destinationPortRange || rule.properties?.destinationPortRanges?.join(', '),
          }))
          .sort((a, b) => (a.priority || 9999) - (b.priority || 9999));
      } catch { /* Keep NSG reference if rules cannot be read */ }
    }
    const configurations = await Promise.all((nic.properties?.ipConfigurations || []).map(async (config) => {
      let publicIp = null;
      let publicIpResource = null;
      if (config.properties?.publicIPAddress?.id) {
        try {
          publicIpResource = await request(account, token, config.properties.publicIPAddress.id, { apiVersion: api.network });
          publicIp = publicIpResource.properties?.ipAddress || null;
        } catch { /* Public IP may be detached */ }
      }
      return {
        name: config.name,
        privateIp: config.properties?.privateIPAddress || null,
        privateAllocation: config.properties?.privateIPAllocationMethod || null,
        publicIp,
        publicIpId: config.properties?.publicIPAddress?.id || null,
        publicAllocation: publicIpResource?.properties?.publicIPAllocationMethod || null,
        subnetId: config.properties?.subnet?.id || null,
      };
    }));
    return {
      id: nic.id,
      name: nic.name,
      macAddress: nic.properties?.macAddress || null,
      acceleratedNetworking: Boolean(nic.properties?.enableAcceleratedNetworking),
      primary: reference.properties?.primary ?? index === 0,
      securityGroup,
      ipConfigurations: configurations,
    };
  }));
  return {
    interfaces,
    privateIps: interfaces.flatMap((nic) => nic.ipConfigurations.map((item) => item.privateIp)).filter(Boolean),
    publicIps: interfaces.flatMap((nic) => nic.ipConfigurations.map((item) => item.publicIp)).filter(Boolean),
  };
}

async function diskDetails(account, token, vm) {
  const source = [
    { ...vm.properties?.storageProfile?.osDisk, role: 'OS', lun: null },
    ...(vm.properties?.storageProfile?.dataDisks || []).map((disk) => ({ ...disk, role: 'Data' })),
  ].filter((disk) => disk.name);
  return Promise.all(source.map(async (disk) => {
    let managed = null;
    if (disk.managedDisk?.id) {
      try { managed = await request(account, token, disk.managedDisk.id, { apiVersion: api.disks }); } catch { /* Keep VM-level disk data */ }
    }
    return {
      id: disk.managedDisk?.id || null,
      name: disk.name,
      role: disk.role,
      lun: disk.lun,
      sizeGb: disk.diskSizeGB || managed?.properties?.diskSizeGB || null,
      storageType: disk.managedDisk?.storageAccountType || managed?.sku?.name || null,
      caching: disk.caching || null,
      state: managed?.properties?.diskState || null,
    };
  }));
}

export async function listAllSubscriptionsRaw(account) {
  const token = await getToken(account);
  return allPages(account, token, '/subscriptions', api.subscriptions);
}

export async function listAllAccountSubscriptions(account, force = false) {
  return remember(`subscriptions:all:${account.id || account.appId}`, 24 * 60 * 60 * 1000, async () => {
    const rows = await listAllSubscriptionsRaw(account);
    return rows.map((item) => ({
      id: item.subscriptionId,
      name: item.displayName,
      state: item.state || 'Unknown',
      tenantId: item.tenantId,
      authorizationSource: item.authorizationSource,
      quotaId: item.subscriptionPolicies?.quotaId || null,
      spendingLimit: item.subscriptionPolicies?.spendingLimit || null,
    }));
  }, force);
}

export async function listSubscriptions(account, force = false) {
  const all = await listAllAccountSubscriptions(account, force);
  return all.filter((item) => item.state === 'Enabled' || item.state === 'Warned');
}


export function parseCognitiveQuotaTier(props = {}) {
  const raw = String(props?.currentTierName || '').trim();
  if (!raw) return null;
  const upgradePolicy = props?.tierUpgradePolicy || null;
  const elig = props?.tierUpgradeEligibilityInfo || {};
  const nextTierName = elig?.nextTierName || props?.nextTierName || null;
  const upgradeStatus = elig?.upgradeAvailabilityStatus || props?.upgradeAvailabilityStatus || null;

  if (/free|tier[\s_-]*0\b/i.test(raw)) {
    return {
      tier: 0,
      label: 'Tier 0',
      rawName: raw,
      upgradePolicy,
      nextTierName,
      upgradeStatus,
      source: 'quotaTiers',
    };
  }
  const m = raw.match(/tier[\s_-]*(\d+)/i);
  if (m) {
    const num = Number(m[1]);
    return {
      tier: num,
      label: `Tier ${num}`,
      rawName: raw,
      upgradePolicy,
      nextTierName,
      upgradeStatus,
      source: 'quotaTiers',
    };
  }
  return {
    tier: 1,
    label: raw,
    rawName: raw,
    upgradePolicy,
    nextTierName,
    upgradeStatus,
    source: 'quotaTiers',
  };
}

export async function getSubscriptionAiTier(account, subscription, force = false) {
  const subId = subscription?.id || subscription?.subscriptionId;
  const state = subscription?.state;
  if (!subId || (state && state !== 'Enabled' && state !== 'Warned')) {
    return null;
  }

  const cacheKey = `ai-tier:${subId}`;
  if (!force) {
    const cached = cacheGet(cacheKey);
    if (cached !== undefined) return cached;
  }

  const token = await getToken(account);

  // 1) Primary official Microsoft Foundry / Cognitive Services Quota Tiers API
  for (const ver of ['2026-01-15-preview', '2025-10-01-preview']) {
    try {
      const res = await http(account, {
        url: `${management}/subscriptions/${subId}/providers/Microsoft.CognitiveServices/quotaTiers?api-version=${ver}`,
        method: 'GET',
        timeout: 18000,
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.status === 200) {
        const item = Array.isArray(res.data?.value) ? res.data.value[0] : res.data;
        const parsed = parseCognitiveQuotaTier(item?.properties);
        if (parsed) {
          cacheSet(cacheKey, parsed, 6 * 60 * 60 * 1000);
          return parsed;
        }
      }
      if (res.status !== 400) break; // Only try older api-version on 400 InvalidApiVersion
    } catch {
      break;
    }
  }

  // 2) Trigger background Microsoft.CognitiveServices provider registration if uninitialized, then inspect OpenAI TPM usages
  http(account, {
    url: `${management}/subscriptions/${subId}/providers/Microsoft.CognitiveServices/register?api-version=${api.resources}`,
    method: 'POST',
    timeout: 10000,
    headers: { authorization: `Bearer ${token}` },
  }).catch(() => {});

  try {
    const usageRes = await http(account, {
      url: `${management}/subscriptions/${subId}/providers/Microsoft.CognitiveServices/locations/eastus/usages?api-version=2024-10-01`,
      method: 'GET',
      timeout: 15000,
      headers: { authorization: `Bearer ${token}` },
    });
    if (usageRes.status === 200 && Array.isArray(usageRes.data?.value) && usageRes.data.value.length > 0) {
      const openaiItems = usageRes.data.value.filter((u) => /openai\./i.test(u?.name?.value || ''));
      const modelRouter = openaiItems.find((u) => /modelrouter/i.test(u?.name?.value || ''));
      const gpt4o = openaiItems.find((u) => /gpt-4o(?!-mini)/i.test(u?.name?.value || ''));
      const maxUnits = openaiItems.reduce((mx, u) => Math.max(mx, Number(u?.limit || 0)), 0);

      if (Number(modelRouter?.limit || 0) >= 1000 || Number(gpt4o?.limit || 0) >= 300 || maxUnits >= 1000) {
        const tier1 = { tier: 1, label: 'Tier 1', rawName: 'Tier 1 (TPM Quota)', source: 'usages' };
        cacheSet(cacheKey, tier1, 6 * 60 * 60 * 1000);
        return tier1;
      }
      if (openaiItems.length > 0) {
        const tier0 = { tier: 0, label: 'Tier 0', rawName: 'Free Tier (Starter Quota)', source: 'usages' };
        cacheSet(cacheKey, tier0, 6 * 60 * 60 * 1000);
        return tier0;
      }
    }
  } catch {
    // Fall through to offer-based baseline
  }

  // 3) Offer (quotaId) baseline while CognitiveServices RP finishes first-time registration
  const quotaId = String(subscription?.quotaId || '');
  const fallback = /enterpriseagreement/i.test(quotaId)
    ? { tier: 1, label: 'Tier 1', rawName: 'Enterprise Offer', source: 'offer' }
    : { tier: 0, label: 'Tier 0', rawName: 'Free Tier (默认初始层)', source: 'offer' };
  cacheSet(cacheKey, fallback, 5 * 60 * 1000);
  return fallback;
}

export async function enrichSubscriptionsWithAiTier(account, subscriptions, force = false) {
  if (!Array.isArray(subscriptions) || !subscriptions.length) {
    return { subscriptions: [], aiTier: null };
  }
  const enriched = await mapWithConcurrency(subscriptions, 3, async (sub) => {
    const aiTier = await getSubscriptionAiTier(account, sub, force).catch(() => null);
    return { ...sub, aiTier };
  });
  const validTiers = enriched.map((s) => s.aiTier).filter(Boolean);
  validTiers.sort((a, b) => (b.tier ?? -1) - (a.tier ?? -1));
  return {
    subscriptions: enriched,
    aiTier: validTiers[0] || null,
  };
}

export async function getSubscriptionOverview(account, subscriptionId, force = false) {
  return remember(`subscription-overview:${account.id}:${subscriptionId}`, 6 * 60 * 60 * 1000, async () => {
    const token = await getToken(account);
    const subscription = await request(account, token, `/subscriptions/${subscriptionId}`, { apiVersion: api.subscriptions });
    const canQueryResources = subscription?.state === 'Enabled' || subscription?.state === 'Warned';
    const [resourceGroups, resources] = canQueryResources
      ? await Promise.all([
          allPages(account, token, `/subscriptions/${subscriptionId}/resourcegroups`, api.resources).catch(() => []),
          allPages(account, token, `/subscriptions/${subscriptionId}/resources`, api.resources).catch(() => []),
        ])
      : [[], []];
    const counts = resources.reduce((result, resource) => {
      const type = resource.type || 'Other';
      result[type] = (result[type] || 0) + 1;
      return result;
    }, {});
    const aiTier = await getSubscriptionAiTier(account, {
      id: subscription.subscriptionId,
      state: subscription.state,
      quotaId: subscription.subscriptionPolicies?.quotaId || null,
    }, force).catch(() => null);
    return {
      id: subscription.subscriptionId,
      aiTier,
      name: subscription.displayName,
      tenantId: subscription.tenantId,
      state: subscription.state,
      authorizationSource: subscription.authorizationSource,
      quotaId: subscription.subscriptionPolicies?.quotaId || null,
      spendingLimit: subscription.subscriptionPolicies?.spendingLimit || null,
      resourceGroupCount: resourceGroups.length,
      resourceCount: resources.length,
      resourceTypes: Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([type, count]) => ({ type, count })),
    };
  }, force);
}

async function ensureProvidersRegistered(account, token, subscriptionId, namespaces = ['Microsoft.Compute', 'Microsoft.Network']) {
  const states = await Promise.all(namespaces.map(async (ns) => {
    try {
      const info = await request(account, token, `/subscriptions/${subscriptionId}/providers/${ns}`, { apiVersion: api.resources });
      return { ns, state: info?.registrationState || 'Unknown' };
    } catch {
      return { ns, state: 'Unknown' };
    }
  }));

  const needRegister = states.filter((item) => item.state === 'NotRegistered' || item.state === 'Unregistered');
  if (needRegister.length > 0) {
    await Promise.all(needRegister.map((item) =>
      request(account, token, `/subscriptions/${subscriptionId}/providers/${item.ns}/register`, {
        method: 'POST',
        apiVersion: api.resources,
      }).catch(() => null)
    ));
  }

  let pending = states.filter((item) => item.state !== 'Registered').map((item) => item.ns);
  if (!pending.length) return { allRegistered: true, pending: [] };

  // Poll up to ~24 seconds for first-time provider registration to complete
  for (let attempt = 0; attempt < 8 && pending.length > 0; attempt += 1) {
    await sleep(3000);
    const nextPending = [];
    for (const ns of pending) {
      try {
        const info = await request(account, token, `/subscriptions/${subscriptionId}/providers/${ns}`, { apiVersion: api.resources });
        if (info?.registrationState !== 'Registered') nextPending.push(ns);
      } catch {
        nextPending.push(ns);
      }
    }
    pending = nextPending;
  }
  return { allRegistered: pending.length === 0, pending };
}

async function fetchProviderUsages(account, token, subscriptionId, location) {
  let compute = [];
  let computeErr = null;
  try {
    compute = await allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/locations/${encodeURIComponent(location)}/usages`, api.compute);
  } catch (err) {
    computeErr = err;
  }

  let network = [];
  try {
    network = await allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Network/locations/${encodeURIComponent(location)}/usages`, api.network);
  } catch { /* Network usage support varies by subscription */ }

  return { compute, network, computeErr };
}

export async function getRegionalQuotas(account, subscriptionId, location, force = false) {
  const cacheKey = `quotas:${account.id}:${subscriptionId}:${location}`;
  if (!force) {
    const cached = cacheGet(cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached;
  }

  const token = await getToken(account);
  let { compute, network, computeErr } = await fetchProviderUsages(account, token, subscriptionId, location);

  // Brand-new subscriptions often have Microsoft.Compute / Microsoft.Network in NotRegistered state,
  // causing /usages to return [] or MissingSubscriptionRegistration. Auto-register and retry!
  if (!compute.length && !network.length) {
    const reg = await ensureProvidersRegistered(account, token, subscriptionId, ['Microsoft.Compute', 'Microsoft.Network']);
    const retried = await fetchProviderUsages(account, token, subscriptionId, location);
    compute = retried.compute;
    network = retried.network;
    computeErr = retried.computeErr;

    if (!compute.length && !network.length && !reg.allRegistered) {
      throw new Error(`检测到新订阅首次使用，已自动向 Azure 提交 ${reg.pending.join(' / ')} 资源提供程序激活申请（通常需 30~60 秒完成初始化），请稍候再点击「查询配额」`);
    }
  }

  // Fallback to Microsoft.Quota API if Compute usages endpoint still returned empty without error
  if (!compute.length) {
    try {
      const quotaItems = await allPages(
        account,
        token,
        `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/locations/${encodeURIComponent(location)}/providers/Microsoft.Quota/quotas`,
        '2023-02-01'
      );
      compute = quotaItems.map((q) => ({
        name: q.properties?.name || { value: q.name, localizedValue: q.name },
        currentValue: 0,
        limit: q.properties?.limit?.value ?? 0,
        unit: q.properties?.unit || 'Count',
      }));
    } catch { /* Ignore fallback error */ }
  }

  if (!compute.length && !network.length && computeErr) {
    throw computeErr;
  }

  const normalized = [
    ...compute.map((item) => ({ ...item, provider: 'Compute' })),
    ...network.map((item) => ({ ...item, provider: 'Network' })),
  ].map((item) => ({
    name: item.name?.localizedValue || item.name?.value || 'Unknown',
    key: item.name?.value || item.name?.localizedValue,
    provider: item.provider,
    current: item.currentValue || 0,
    limit: item.limit ?? 0,
    unit: item.unit || 'Count',
  })).sort((a, b) => (b.limit ? b.current / b.limit : 0) - (a.limit ? a.current / a.limit : 0));

  // Never cache an empty [] array so subsequent clicks always query live
  if (normalized.length > 0) {
    cacheSet(cacheKey, normalized, 30 * 60 * 1000);
  } else {
    invalidateCache(cacheKey);
  }
  return normalized;
}


const inflightSkuJobs = new Map();

export async function getRegionalVmSkus(account, subscriptionId, location, force = false) {
  const cacheKey = `vm-skus:v3:${account.id}:${subscriptionId}:${location}`;
  if (!force) {
    const hit = cacheGet(cacheKey);
    if (hit && Array.isArray(hit.skus) && hit.skus.length > 0) return hit;
    if (inflightSkuJobs.has(cacheKey)) return inflightSkuJobs.get(cacheKey);
  }

  const job = (async () => {
    const token = await getToken(account);
    await ensureProvidersRegistered(account, token, subscriptionId, ['Microsoft.Compute', 'Microsoft.Network']);

    const filter = encodeURIComponent(`location eq '${location}'`);
    const [rawSkus, rawUsages] = await Promise.all([
      allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/skus?$filter=${filter}`, '2021-07-01'),
      allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/locations/${encodeURIComponent(location)}/usages`, api.compute).catch(() => []),
    ]);

    const result = evaluateRegionSkus(location, rawSkus, rawUsages);
    if (result.skus.length > 0) {
      cacheSet(cacheKey, result, 6 * 60 * 60 * 1000);
    }
    return result;
  })();

  inflightSkuJobs.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inflightSkuJobs.delete(cacheKey);
  }
}

export async function getSubscriptionRegionCapabilities(account, subscriptionId, force = false) {
  const cacheKey = `region-caps:v3:${account.id}:${subscriptionId}`;
  if (!force) {
    const hit = cacheGet(cacheKey);
    if (Array.isArray(hit) && hit.length > 0) return hit;
    if (inflightSkuJobs.has(cacheKey)) return inflightSkuJobs.get(cacheKey);
  }

  const job = (async () => {
    const token = await getToken(account);
    await ensureProvidersRegistered(account, token, subscriptionId, ['Microsoft.Compute', 'Microsoft.Network']);

    const subLocs = await allPages(account, token, `/subscriptions/${subscriptionId}/locations`, api.subscriptions).catch(() => []);
    const enabledSet = new Set(subLocs.map((l) => String(l.name || '').toLowerCase()));
    let hadTransientError = false;

    // Concurrency = 3 prevents overloading local SOCKS5 proxies with 12+ simultaneous multi-MB SKU streams
    const rows = await mapWithConcurrency(CANDIDATE_REGIONS, 3, async (reg) => {
    if (enabledSet.size > 0 && !enabledSet.has(reg.id.toLowerCase())) {
      return {
        id: reg.id,
        label: reg.label,
        available: false,
        reason: '订阅未启用该地理区域',
        reasonRegular: '订阅未启用该地理区域',
        reasonSpot: '订阅未启用该地理区域',
        freeRegionalVcpus: 0,
        freeSpotVcpus: 0,
        availableRegularCount: 0,
        availableRegularX64Count: 0,
        availableSpotCount: 0,
        availableSpotX64Count: 0,
      };
    }
    try {
      const evaluated = await getRegionalVmSkus(account, subscriptionId, reg.id, force);
      return {
        id: reg.id,
        label: reg.label,
        available: evaluated.available,
        reason: evaluated.reason,
        reasonRegular: evaluated.reasonRegular,
        reasonSpot: evaluated.reasonSpot,
        freeRegionalVcpus: evaluated.freeRegionalVcpus,
        freeSpotVcpus: evaluated.freeSpotVcpus,
        totalRegionalLimit: evaluated.totalRegionalLimit,
        availableRegularCount: evaluated.availableRegularCount,
        availableRegularX64Count: evaluated.availableRegularX64Count,
        availableSpotCount: evaluated.availableSpotCount,
        availableSpotX64Count: evaluated.availableSpotX64Count,
      };
    } catch (err) {
      hadTransientError = true;
      const msg = isTransientStreamError(err) ? '网络流被中断，点击右上角「重新检测」重试' : (err.message || '检测失败');
      return {
        id: reg.id,
        label: reg.label,
        available: false,
        reason: msg,
        reasonRegular: msg,
        reasonSpot: msg,
        freeRegionalVcpus: null,
        freeSpotVcpus: null,
        availableRegularCount: 0,
        availableRegularX64Count: 0,
        availableSpotCount: 0,
        availableSpotX64Count: 0,
      };
    }
  });

    rows.sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      return (b.availableRegularCount - a.availableRegularCount) || (b.availableSpotCount - a.availableSpotCount);
    });
    if (!hadTransientError && rows.some((r) => r.availableRegularCount > 0 || r.availableSpotCount > 0)) {
      cacheSet(cacheKey, rows, 6 * 60 * 60 * 1000);
    }
    return rows;
  })();

  inflightSkuJobs.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inflightSkuJobs.delete(cacheKey);
  }
}

export async function getSubscriptionCost(account, subscriptionId, force = false) {
  return remember(`cost:${account.id}:${subscriptionId}`, 30 * 60 * 1000, async () => {
    const token = await getToken(account);
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    const data = await request(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.CostManagement/query`, {
      method: 'POST',
      apiVersion: '2023-11-01',
      retries: 3,
      body: {
        type: 'ActualCost',
        timeframe: 'Custom',
        timePeriod: { from: start.toISOString(), to: end.toISOString() },
        dataset: {
          granularity: 'None',
          aggregation: { totalCost: { name: 'Cost', function: 'Sum' } },
          grouping: [{ type: 'Dimension', name: 'ResourceType' }],
        },
      },
    });
    const columns = data?.properties?.columns || [];
    const rows = data?.properties?.rows || [];
    const costIndex = columns.findIndex((column) => ['Cost', 'PreTaxCost'].includes(column.name));
    const currencyIndex = columns.findIndex((column) => column.name === 'Currency');
    const typeIndex = columns.findIndex((column) => column.name === 'ResourceType');
    const breakdown = rows.map((row) => ({
      type: row[typeIndex] || 'Other',
      cost: Number(row[costIndex] || 0),
      currency: row[currencyIndex] || '',
    })).sort((a, b) => b.cost - a.cost);
    const actual = breakdown.reduce((sum, item) => sum + item.cost, 0);
    const elapsedDays = Math.max(1, now.getUTCDate());
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    return {
      actual,
      estimated: (actual / elapsedDays) * daysInMonth,
      currency: breakdown.find((item) => item.currency)?.currency || 'USD',
      breakdown,
      from: start.toISOString(),
      to: end.toISOString(),
      methodology: 'current-month-daily-run-rate',
    };
  }, force);
}

export async function getAccountCost(account) {
  const subscriptions = await listSubscriptions(account);
  const results = await Promise.allSettled(subscriptions.map((subscription) => getSubscriptionCost(account, subscription.id)));
  const available = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  if (!available.length) throw results.find((result) => result.status === 'rejected')?.reason || new Error('没有可查询费用的订阅');
  return {
    actual: available.reduce((sum, item) => sum + item.actual, 0),
    estimated: available.reduce((sum, item) => sum + item.estimated, 0),
    currency: available[0].currency,
    subscriptionCount: subscriptions.length,
    availableCount: available.length,
    errors: results.filter((result) => result.status === 'rejected').map((result) => result.reason.message),
  };
}

function extractPowerState(statuses) {
  return (statuses || []).find((s) => s.code?.startsWith('PowerState/'))?.code?.split('/')[1] || null;
}

export async function listVms(account, force = false) {
  return remember(`vms:${account.id}`, 12 * 60 * 60 * 1000, async () => {
    const token = await getToken(account);
    const subscriptions = await listSubscriptions(account, force);

    const groups = await Promise.all(subscriptions.map(async (subscription) => {
      const subBase = `/subscriptions/${subscription.id}`;
      const vmRows = await allPages(account, token, `${subBase}/providers/Microsoft.Compute/virtualMachines`, api.compute);
      if (!vmRows.length) return [];

      const [statusRows, nicRows, pipRows, diskRows] = await Promise.all([
        allPages(account, token, `${subBase}/providers/Microsoft.Compute/virtualMachines?statusOnly=true`, api.compute).catch(() => []),
        allPages(account, token, `${subBase}/providers/Microsoft.Network/networkInterfaces`, api.network).catch(() => []),
        allPages(account, token, `${subBase}/providers/Microsoft.Network/publicIPAddresses`, api.network).catch(() => []),
        allPages(account, token, `${subBase}/providers/Microsoft.Compute/disks`, api.disks).catch(() => []),
      ]);

      const powerMap = new Map();
      for (const item of statusRows) {
        const state = extractPowerState(item.properties?.instanceView?.statuses);
        if (state) powerMap.set(normId(item.id), state);
      }

      const pipMap = new Map();
      for (const pip of pipRows) {
        pipMap.set(normId(pip.id), pip.properties?.ipAddress || null);
      }

      const nicMap = new Map();
      for (const nic of nicRows) {
        const ipConfigs = nic.properties?.ipConfigurations || [];
        const privateIps = [];
        const publicIps = [];
        for (const cfg of ipConfigs) {
          if (cfg.properties?.privateIPAddress) privateIps.push(cfg.properties.privateIPAddress);
          const pipId = cfg.properties?.publicIPAddress?.id;
          const resolvedPip = pipId ? pipMap.get(normId(pipId)) : null;
          if (resolvedPip) publicIps.push(resolvedPip);
        }
        nicMap.set(normId(nic.id), { privateIps, publicIps });
      }

      const diskMap = new Map();
      for (const disk of diskRows) {
        diskMap.set(normId(disk.id), disk.properties?.diskSizeGB || null);
      }

      return mapWithConcurrency(vmRows, 5, async (vm) => {
        const resourceGroup = vm.id.split('/')[4] || '';
        let powerState = powerMap.get(normId(vm.id)) || extractPowerState(vm.properties?.instanceView?.statuses);

        if (!powerState) {
          try {
            const view = await request(account, token, `${vm.id}/instanceView`, { apiVersion: api.compute });
            powerState = extractPowerState(view?.statuses) || 'unknown';
          } catch {
            powerState = 'unknown';
          }
        }

        const nicRefs = vm.properties?.networkProfile?.networkInterfaces || [];
        const privateIps = [];
        const publicIps = [];
        for (const ref of nicRefs) {
          const joined = nicMap.get(normId(ref.id));
          if (joined) {
            privateIps.push(...joined.privateIps);
            publicIps.push(...joined.publicIps);
          }
        }

        const osDiskProfile = vm.properties?.storageProfile?.osDisk || {};
        const osDiskGb = osDiskProfile.diskSizeGB
          || (osDiskProfile.managedDisk?.id ? diskMap.get(normId(osDiskProfile.managedDisk.id)) : null)
          || null;

        const dataDiskGb = (vm.properties?.storageProfile?.dataDisks || []).reduce((sum, d) => {
          const size = d.diskSizeGB || (d.managedDisk?.id ? diskMap.get(normId(d.managedDisk.id)) : 0) || 0;
          return sum + size;
        }, 0);

        const image = vm.properties?.storageProfile?.imageReference || {};
        return {
          id: vm.id,
          accountId: account.id,
          accountName: account.email || account.name,
          subscriptionId: subscription.id,
          subscriptionName: subscription.name,
          resourceGroup,
          name: vm.name,
          location: vm.location,
          size: vm.properties?.hardwareProfile?.vmSize,
          priority: vm.properties?.priority || 'Regular',
          os: osDiskProfile.osType || 'Unknown',
          osVersion: [image.offer, image.sku].filter(Boolean).join(' / ') || '自定义镜像',
          publicIp: publicIps[0] || null,
          privateIp: privateIps[0] || null,
          osDiskGb,
          dataDiskGb,
          powerState,
        };
      });
    }));

    return groups.flat();
  }, force);
}

export async function getVmDetails(account, target, force = false) {
  return remember(`vm-detail:${account.id}:${target.id || `${target.subscriptionId}:${target.resourceGroup}:${target.name}`}`, 30 * 60 * 1000, async () => {
    const token = await getToken(account);
    const base = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(target.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(target.name)}`;
    const vm = await request(account, token, base, { apiVersion: api.compute });
    const [view, network, disks] = await Promise.all([
      request(account, token, `${base}/instanceView`, { apiVersion: api.compute }),
      networkDetails(account, token, vm, true),
      diskDetails(account, token, vm),
    ]);
    const image = vm.properties?.storageProfile?.imageReference || {};
    const statuses = view?.statuses || [];
    return {
      id: vm.id,
      accountId: account.id,
      accountName: account.email || account.name,
      subscriptionId: target.subscriptionId,
      subscriptionName: target.subscriptionName,
      resourceGroup: target.resourceGroup,
      name: vm.name,
      location: vm.location,
      zones: vm.zones || [],
      tags: vm.tags || {},
      size: vm.properties?.hardwareProfile?.vmSize || null,
      priority: vm.properties?.priority || 'Regular',
      computerName: vm.properties?.osProfile?.computerName || null,
      adminUsername: vm.properties?.osProfile?.adminUsername || null,
      os: vm.properties?.storageProfile?.osDisk?.osType || 'Unknown',
      image: { publisher: image.publisher, offer: image.offer, sku: image.sku, version: image.version, id: image.id },
      disks,
      networkInterfaces: network.interfaces,
      publicIps: network.publicIps,
      privateIps: network.privateIps,
      powerState: extractPowerState(statuses) || 'unknown',
      provisioningState: vm.properties?.provisioningState || null,
      provisioningMessage: statuses.find((status) => status.code?.startsWith('ProvisioningState/'))?.displayStatus || null,
      vmAgent: view?.vmAgent?.statuses?.at(-1)?.displayStatus || null,
      securityType: vm.properties?.securityProfile?.securityType || 'Standard',
      secureBoot: vm.properties?.securityProfile?.uefiSettings?.secureBootEnabled ?? null,
      vTpm: vm.properties?.securityProfile?.uefiSettings?.vTpmEnabled ?? null,
      bootDiagnostics: Boolean(vm.properties?.diagnosticsProfile?.bootDiagnostics?.enabled),
      licenseType: vm.properties?.licenseType || null,
      timeCreated: vm.properties?.timeCreated || null,
    };
  }, force);
}

/**
 * 1. Zero-downtime Static Public IP rotation
 */
export async function rotateVmPublicIp(account, target) {
  const token = await getToken(account);
  const vmBase = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(target.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(target.name)}`;
  const vm = await request(account, token, vmBase, { apiVersion: api.compute });
  const nicRef = vm?.properties?.networkProfile?.networkInterfaces?.find((n) => n.properties?.primary)
    || vm?.properties?.networkProfile?.networkInterfaces?.[0];
  if (!nicRef?.id) throw new Error('该虚拟机未绑定网络接口 (NIC)');

  const nic = await request(account, token, nicRef.id, { apiVersion: api.network });
  const nicRg = nic.id.split('/')[4] || target.resourceGroup;
  const location = nic.location || vm.location;
  const ipConfigs = nic.properties?.ipConfigurations || [];
  if (!ipConfigs.length) throw new Error('网卡缺少 IP 配置');

  const primaryIdx = Math.max(0, ipConfigs.findIndex((c) => c.properties?.primary));
  const oldPipId = ipConfigs[primaryIdx]?.properties?.publicIPAddress?.id || null;

  // Step 1: Allocate brand-new Standard Static Public IP
  const newPipName = `${target.name}-ip-${Date.now().toString(36)}`;
  const pipPath = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(nicRg)}/providers/Microsoft.Network/publicIPAddresses/${encodeURIComponent(newPipName)}`;
  const createdPipRes = await requestRaw(account, token, pipPath, {
    method: 'PUT',
    apiVersion: api.network,
    body: {
      location,
      sku: { name: 'Standard' },
      properties: { publicIPAllocationMethod: 'Static' },
    },
  });
  await pollLongRunningOperation(account, token, createdPipRes, 30, 2000);
  const freshPip = await request(account, token, pipPath, { apiVersion: api.network });

  // Step 2: Rebind NIC primary ipConfiguration to the new Public IP
  ipConfigs[primaryIdx].properties.publicIPAddress = {
    id: freshPip.id,
    properties: { deleteOption: 'Delete' },
  };
  const updateNicRes = await requestRaw(account, token, nic.id, {
    method: 'PUT',
    apiVersion: api.network,
    body: {
      location,
      properties: {
        ...nic.properties,
        ipConfigurations: ipConfigs,
      },
    },
  });
  await pollLongRunningOperation(account, token, updateNicRes, 40, 2500);

  // Step 3: Clean up detached old Public IP so it stops billing
  if (oldPipId && normId(oldPipId) !== normId(freshPip.id)) {
    deleteResourceQuietly(account, token, oldPipId, api.network, false);
  }

  const finalPip = await request(account, token, pipPath, { apiVersion: api.network }).catch(() => freshPip);
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}:`);
  return {
    name: target.name,
    publicIp: finalPip?.properties?.ipAddress || freshPip?.properties?.ipAddress || null,
    publicIpName: newPipName,
  };
}

/**
 * 2. Online NSG Inbound Rule Add/Update & Delete (auto-creates & binds NSG if missing)
 */
async function ensureVmPrimaryNsg(account, token, target) {
  const vmBase = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(target.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(target.name)}`;
  const vm = await request(account, token, vmBase, { apiVersion: api.compute });
  const nicRef = vm?.properties?.networkProfile?.networkInterfaces?.find((n) => n.properties?.primary)
    || vm?.properties?.networkProfile?.networkInterfaces?.[0];
  if (!nicRef?.id) throw new Error('未找到虚拟机主网卡');

  const nic = await request(account, token, nicRef.id, { apiVersion: api.network });
  if (nic.properties?.networkSecurityGroup?.id) {
    return nic.properties.networkSecurityGroup.id;
  }

  const nicRg = nic.id.split('/')[4] || target.resourceGroup;
  const nsgName = `${target.name}-nsg`;
  const nsgPath = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(nicRg)}/providers/Microsoft.Network/networkSecurityGroups/${encodeURIComponent(nsgName)}`;
  const createNsgRes = await requestRaw(account, token, nsgPath, {
    method: 'PUT',
    apiVersion: api.network,
    body: { location: nic.location || vm.location, properties: { securityRules: [] } },
  });
  await pollLongRunningOperation(account, token, createNsgRes, 25, 2000);
  const nsg = await request(account, token, nsgPath, { apiVersion: api.network });

  const bindRes = await requestRaw(account, token, nic.id, {
    method: 'PUT',
    apiVersion: api.network,
    body: {
      location: nic.location || vm.location,
      properties: {
        ...nic.properties,
        networkSecurityGroup: { id: nsg.id },
      },
    },
  });
  await pollLongRunningOperation(account, token, bindRes, 30, 2000);
  return nsg.id;
}

export async function upsertVmNsgRule(account, target, ruleInput) {
  const token = await getToken(account);
  const nsgId = ruleInput.nsgId || await ensureVmPrimaryNsg(account, token, target);
  const nsg = await request(account, token, nsgId, { apiVersion: api.network });
  const existingRules = nsg?.properties?.securityRules || [];

  const cleanName = String(ruleInput.name || `Rule-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 64);
  let priority = Number(ruleInput.priority);
  if (!Number.isFinite(priority) || priority < 100 || priority > 4096) {
    const used = new Set(existingRules.filter((r) => r.name !== cleanName).map((r) => r.properties?.priority));
    priority = 100;
    while (used.has(priority) && priority < 4090) priority += 10;
  }

  const portRange = String(ruleInput.port || '*').trim();
  const sourcePrefix = String(ruleInput.source || '*').trim();
  const protocol = ['Tcp', 'Udp', '*'].includes(ruleInput.protocol) ? ruleInput.protocol : 'Tcp';
  const access = ruleInput.access === 'Deny' ? 'Deny' : 'Allow';

  const putRes = await requestRaw(account, token, `${nsgId}/securityRules/${encodeURIComponent(cleanName)}`, {
    method: 'PUT',
    apiVersion: api.network,
    body: {
      properties: {
        priority,
        protocol,
        access,
        direction: 'Inbound',
        sourcePortRange: '*',
        destinationPortRange: portRange,
        sourceAddressPrefix: sourcePrefix,
        destinationAddressPrefix: '*',
      },
    },
  });
  await pollLongRunningOperation(account, token, putRes, 30, 2000);
  invalidateCache(`vm-detail:${account.id}:`);
  return { name: cleanName, priority, protocol, access, source: sourcePrefix, destinationPort: portRange };
}

export async function deleteVmNsgRule(account, target, { nsgId, ruleName }) {
  if (!ruleName) throw new Error('缺少要删除的规则名称');
  const token = await getToken(account);
  const resolvedNsgId = nsgId || await ensureVmPrimaryNsg(account, token, target);
  const delRes = await requestRaw(account, token, `${resolvedNsgId}/securityRules/${encodeURIComponent(ruleName)}`, {
    method: 'DELETE',
    apiVersion: api.network,
  });
  await pollLongRunningOperation(account, token, delRes, 30, 2000);
  invalidateCache(`vm-detail:${account.id}:`);
  return { deleted: ruleName };
}

/**
 * 3. Online Run Command & Emergency Password / SSH Rescue
 */
export async function runVmCommand(account, target, { script, os = 'Linux' }) {
  if (!script?.trim()) throw new Error('请输入要执行的脚本内容');
  const token = await getToken(account);
  const base = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(target.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(target.name)}`;
  const commandId = os === 'Windows' ? 'RunPowerShellScript' : 'RunShellScript';
  const lines = String(script).split(/\r?\n/);

  const res = await requestRaw(account, token, `${base}/runCommand`, {
    method: 'POST',
    apiVersion: api.compute,
    timeout: 120000,
    body: { commandId, script: lines },
  });
  const outputData = await pollLongRunningOperation(account, token, res, 90, 3000);
  const items = outputData?.value || outputData?.properties?.output?.value || [];
  const combined = items.map((item) => item.message).filter(Boolean).join('\n\n');
  return {
    output: combined || '命令已执行完成（无标准输出）',
    statuses: items,
  };
}

export async function resetVmAccess(account, target, { username = 'root', password, os = 'Linux' }) {
  if (!password || password.length < 12) throw new Error('新密码至少需要 12 位字符');
  if (os === 'Windows') {
    const escapedUser = String(username || 'Administrator').replace(/'/g, "''");
    const b64 = Buffer.from(password, 'utf8').toString('base64');
    const ps = [
      `$plain = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))`,
      `net user '${escapedUser}' $plain`,
      `Write-Output "Windows 用户 ${escapedUser} 密码已重置"`,
    ].join('\n');
    return runVmCommand(account, target, { script: ps, os: 'Windows' });
  }

  const safeUser = String(username || 'root').replace(/[^a-zA-Z0-9_-]/g, '') || 'root';
  const encodedPassword = Buffer.from(password, 'utf8').toString('base64');
  const shell = [
    `id -u ${safeUser} >/dev/null 2>&1 || useradd -m -s /bin/bash ${safeUser}`,
    `printf '${safeUser}:%s\\n' "$(printf '%s' '${encodedPassword}' | base64 -d)" | chpasswd`,
    "sed -i 's/^.*PermitRootLogin.*/PermitRootLogin yes/g' /etc/ssh/sshd_config",
    "sed -i 's/^.*PasswordAuthentication.*/PasswordAuthentication yes/g' /etc/ssh/sshd_config",
    "find /etc/ssh/sshd_config.d -type f -name '*.conf' -exec sed -i 's/^[#[:space:]]*PasswordAuthentication.*/PasswordAuthentication yes/g; s/^[#[:space:]]*PermitRootLogin.*/PermitRootLogin yes/g' {} + 2>/dev/null || true",
    'systemctl restart ssh || systemctl restart sshd || service ssh restart',
    `echo "已重置用户 ${safeUser} 密码并恢复 SSH 密码/Root 登录权限"`,
  ].join('\n');
  return runVmCommand(account, target, { script: shell, os: 'Linux' });
}

/**
 * 4. Azure Monitor Metrics: Monthly Outbound Bandwidth (GB) & 24h Hourly CPU (%)
 */
export async function getVmMetrics(account, target, force = false) {
  const key = `vm-metrics:${account.id}:${target.subscriptionId}:${target.resourceGroup}:${target.name}`;
  return remember(key, 5 * 60 * 1000, async () => {
    const token = await getToken(account);
    const vmId = `/subscriptions/${target.subscriptionId}/resourceGroups/${encodeURIComponent(target.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(target.name)}`;
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const netSpan = `${monthStart.toISOString()}/${now.toISOString()}`;
    const cpuSpan = `${dayAgo.toISOString()}/${now.toISOString()}`;

    const [netRes, cpuRes] = await Promise.all([
      request(account, token, `${vmId}/providers/Microsoft.Insights/metrics?timespan=${encodeURIComponent(netSpan)}&interval=P1D&metricnames=${encodeURIComponent('Network Out Total,Network In Total')}&aggregation=Total`, {
        apiVersion: api.monitor,
      }).catch(() => null),
      request(account, token, `${vmId}/providers/Microsoft.Insights/metrics?timespan=${encodeURIComponent(cpuSpan)}&interval=PT1H&metricnames=${encodeURIComponent('Percentage CPU')}&aggregation=Average,Maximum`, {
        apiVersion: api.monitor,
      }).catch(() => null),
    ]);

    const netOutSeries = netRes?.value?.find((m) => m.name?.value === 'Network Out Total')?.timeseries?.[0]?.data || [];
    const netInSeries = netRes?.value?.find((m) => m.name?.value === 'Network In Total')?.timeseries?.[0]?.data || [];
    const totalOutBytes = netOutSeries.reduce((sum, pt) => sum + Number(pt.total || 0), 0);
    const totalInBytes = netInSeries.reduce((sum, pt) => sum + Number(pt.total || 0), 0);

    const cpuData = cpuRes?.value?.[0]?.timeseries?.[0]?.data || [];
    const cpuPoints = cpuData.map((pt) => ({
      timestamp: pt.timeStamp,
      average: pt.average != null ? Number(pt.average.toFixed(1)) : 0,
      maximum: pt.maximum != null ? Number(pt.maximum.toFixed(1)) : 0,
    }));
    const validCpu = cpuPoints.filter((p) => p.average > 0);
    const latestCpu = validCpu.at(-1)?.average ?? 0;

    return {
      outboundGb: Number((totalOutBytes / (1024 ** 3)).toFixed(2)),
      inboundGb: Number((totalInBytes / (1024 ** 3)).toFixed(2)),
      freeTierQuotaGb: 100,
      latestCpuPct: latestCpu,
      cpuSeries: cpuPoints.slice(-24),
      updatedAt: now.toISOString(),
    };
  }, force);
}

async function collectAssociatedResources(account, token, vmBase, vmName) {
  const attached = {
    nicIds: [],
    diskIds: [],
    publicIpIds: [],
    dedicatedNsgIds: [],
    dedicatedVnetIds: [],
  };
  try {
    const vm = await request(account, token, vmBase, { apiVersion: api.compute });
    const osDiskId = vm?.properties?.storageProfile?.osDisk?.managedDisk?.id;
    if (osDiskId) attached.diskIds.push(osDiskId);
    for (const dataDisk of vm?.properties?.storageProfile?.dataDisks || []) {
      if (dataDisk.managedDisk?.id) attached.diskIds.push(dataDisk.managedDisk.id);
    }

    const nicRefs = vm?.properties?.networkProfile?.networkInterfaces || [];
    for (const ref of nicRefs) {
      if (ref.id) attached.nicIds.push(ref.id);
    }

    const nics = await Promise.all(
      attached.nicIds.map((nicId) => request(account, token, nicId, { apiVersion: api.network }).catch(() => null))
    );
    for (const nic of nics.filter(Boolean)) {
      const nsgId = nic.properties?.networkSecurityGroup?.id;
      if (nsgId && nsgId.split('/').at(-1)?.toLowerCase() === `${vmName}-nsg`.toLowerCase()) {
        attached.dedicatedNsgIds.push(nsgId);
      }
      for (const ipCfg of nic.properties?.ipConfigurations || []) {
        const pipId = ipCfg.properties?.publicIPAddress?.id;
        if (pipId) attached.publicIpIds.push(pipId);
        const subnetId = ipCfg.properties?.subnet?.id;
        if (subnetId) {
          const vnetId = subnetId.split('/subnets/')[0];
          if (vnetId && vnetId.split('/').at(-1)?.toLowerCase() === `${vmName}-vnet`.toLowerCase()) {
            attached.dedicatedVnetIds.push(vnetId);
          }
        }
      }
    }
  } catch {
    /* Proceed with VM deletion even if pre-inspection partially fails */
  }
  return {
    nicIds: [...new Set(attached.nicIds)],
    diskIds: [...new Set(attached.diskIds)],
    publicIpIds: [...new Set(attached.publicIpIds)],
    dedicatedNsgIds: [...new Set(attached.dedicatedNsgIds)],
    dedicatedVnetIds: [...new Set(attached.dedicatedVnetIds)],
  };
}

export async function vmAction(account, vm, action, options = {}) {
  const token = await getToken(account);
  const base = `/subscriptions/${vm.subscriptionId}/resourceGroups/${encodeURIComponent(vm.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(vm.name)}`;

  if (action === 'delete') {
    const cleanupResources = options.cleanupResources !== false;
    const resources = cleanupResources
      ? await collectAssociatedResources(account, token, base, vm.name)
      : null;

    await request(account, token, base, { method: 'DELETE', apiVersion: api.compute });

    let cleanedSummary = null;
    if (cleanupResources && resources) {
      await waitForResourceDeletion(account, token, base, api.compute, 45, 4000);
      await Promise.all(
        resources.nicIds.map((nicId) => deleteResourceQuietly(account, token, nicId, api.network, true))
      );
      const [pipDeleted, diskDeleted] = await Promise.all([
        Promise.all(resources.publicIpIds.map((id) => deleteResourceQuietly(account, token, id, api.network, false))),
        Promise.all(resources.diskIds.map((id) => deleteResourceQuietly(account, token, id, api.disks, false))),
      ]);
      await Promise.all([
        ...resources.dedicatedNsgIds.map((id) => deleteResourceQuietly(account, token, id, api.network, false)),
        ...resources.dedicatedVnetIds.map((id) => deleteResourceQuietly(account, token, id, api.network, false)),
      ]);
      cleanedSummary = {
        nics: resources.nicIds.length,
        publicIps: pipDeleted.filter(Boolean).length,
        disks: diskDeleted.filter(Boolean).length,
      };
    }

    invalidateCache(`vms:${account.id}`);
    invalidateCache(`vm-detail:${account.id}:`);
    invalidateCache(`subscription-overview:${account.id}:`);
    return { deleted: true, cleaned: cleanedSummary };
  }

  const allowed = { start: 'start', stop: 'powerOff', restart: 'restart', deallocate: 'deallocate' };
  if (!allowed[action]) throw new Error('不支持的虚拟机操作');
  const result = await request(account, token, `${base}/${allowed[action]}`, { method: 'POST', apiVersion: api.compute });
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}:`);
  return result;
}

/**
 * 5. Enhanced Create VM:
 * - Linux defaults to enableRoot = true (reusing admin password when rootPassword is left empty!)
 * - Supports SSH Public Key, Cloud-init customData, ARM64 SKUs, Spot VMs, and Preset NSG Ports
 */
export async function createVm(account, input) {
  const isWindows = input.image === 'windows';
  const isArm64 = /Standard_[A-Z]+\d+p[a-z]*_v\d+/i.test(String(input.size || ''));
  if (isWindows && isArm64) {
    throw new Error('Windows Server 镜像暂不支持 ARM64 架构规格，请改选 Ubuntu / Debian 或切换 x64 规格');
  }

  const hasPassword = Boolean(input.password && input.password.length >= 12);
  const hasSshKey = Boolean(!isWindows && input.sshPublicKey?.trim());
  if (!hasPassword && !hasSshKey) {
    throw new Error(isWindows ? '管理员密码至少需要 12 位' : '请至少配置 12 位管理员密码或填写 SSH 公钥');
  }

  // Default enableRoot to true on Linux unless explicitly turned off
  const enableRoot = !isWindows ? (input.enableRoot !== false) : false;
  const effectiveRootPassword = (input.rootPassword?.trim() || input.password?.trim() || '');
  if (enableRoot && effectiveRootPassword.length < 12) {
    throw new Error('已开启 root 密码登录，请填写至少 12 位的管理员密码或独立 root 密码');
  }

  const token = await getToken(account);
  const sub = input.subscriptionId;
  const rg = encodeURIComponent(input.resourceGroup);
  const name = encodeURIComponent(input.name);
  const location = input.location;
  await ensureProvidersRegistered(account, token, sub, ['Microsoft.Compute', 'Microsoft.Network']);
  const base = `/subscriptions/${sub}/resourceGroups/${rg}`;
  await request(account, token, base, { method: 'PUT', apiVersion: api.resources, body: { location } });

  const netBase = `${base}/providers/Microsoft.Network`;
  const vnetName = `${input.name}-vnet`;
  const pipName = `${input.name}-ip`;
  const nicName = `${input.name}-nic`;
  const nsgName = `${input.name}-nsg`;

  let securityRules = [];
  if (input.allowAllPorts) {
    securityRules = [{
      name: 'AllowAllInbound',
      properties: {
        priority: 100,
        protocol: '*',
        access: 'Allow',
        direction: 'Inbound',
        sourcePortRange: '*',
        destinationPortRange: '*',
        sourceAddressPrefix: '*',
        destinationAddressPrefix: '*',
        description: 'Created by Azure Fleet: allow all inbound traffic',
      },
    }];
  } else if (Array.isArray(input.ports) && input.ports.length > 0) {
    securityRules = input.ports.map((port, idx) => ({
      name: `Allow-Port-${String(port).replace(/[^0-9]/g, '') || idx}`,
      properties: {
        priority: 100 + idx * 10,
        protocol: 'Tcp',
        access: 'Allow',
        direction: 'Inbound',
        sourcePortRange: '*',
        destinationPortRange: String(port).trim(),
        sourceAddressPrefix: '*',
        destinationAddressPrefix: '*',
      },
    }));
  }

  const [vnetRes, pipRes, nsgRes] = await Promise.all([
    requestRaw(account, token, `${netBase}/virtualNetworks/${encodeURIComponent(vnetName)}`, {
      method: 'PUT',
      apiVersion: api.network,
      body: {
        location,
        properties: {
          addressSpace: { addressPrefixes: ['10.0.0.0/16'] },
          subnets: [{ name: 'default', properties: { addressPrefix: '10.0.0.0/24' } }],
        },
      },
    }),
    requestRaw(account, token, `${netBase}/publicIPAddresses/${encodeURIComponent(pipName)}`, {
      method: 'PUT',
      apiVersion: api.network,
      body: {
        location,
        ...(input.allowedZone ? { zones: [String(input.allowedZone)] } : {}),
        sku: { name: 'Standard' },
        properties: { publicIPAllocationMethod: 'Static' },
      },
    }),
    securityRules.length > 0
      ? requestRaw(account, token, `${netBase}/networkSecurityGroups/${encodeURIComponent(nsgName)}`, {
          method: 'PUT',
          apiVersion: api.network,
          body: { location, properties: { securityRules } },
        })
      : Promise.resolve(null),
  ]);

  await Promise.all([
    pollLongRunningOperation(account, token, vnetRes, 25, 2000),
    pollLongRunningOperation(account, token, pipRes, 25, 2000),
    nsgRes ? pollLongRunningOperation(account, token, nsgRes, 25, 2000) : Promise.resolve(null),
  ]);

  const vnet = await request(account, token, `${netBase}/virtualNetworks/${encodeURIComponent(vnetName)}`, { apiVersion: api.network });
  const publicIp = await request(account, token, `${netBase}/publicIPAddresses/${encodeURIComponent(pipName)}`, { apiVersion: api.network });
  const networkSecurityGroup = securityRules.length > 0
    ? await request(account, token, `${netBase}/networkSecurityGroups/${encodeURIComponent(nsgName)}`, { apiVersion: api.network })
    : null;

  const nicRes = await requestRaw(account, token, `${netBase}/networkInterfaces/${encodeURIComponent(nicName)}`, {
    method: 'PUT',
    apiVersion: api.network,
    body: {
      location,
      properties: {
        ...(networkSecurityGroup ? { networkSecurityGroup: { id: networkSecurityGroup.id } } : {}),
        ipConfigurations: [{
          name: 'primary',
          properties: {
            privateIPAllocationMethod: 'Dynamic',
            subnet: { id: vnet.properties.subnets[0].id },
            publicIPAddress: { id: publicIp.id, properties: { deleteOption: 'Delete' } },
          },
        }],
      },
    },
  });
  await pollLongRunningOperation(account, token, nicRes, 25, 2000);
  const nic = await request(account, token, `${netBase}/networkInterfaces/${encodeURIComponent(nicName)}`, { apiVersion: api.network });

  const supportsV2 = !input.hyperVGenerations || String(input.hyperVGenerations).includes('V2');
  const imageMap = {
    ubuntu: {
      publisher: 'Canonical',
      offer: 'ubuntu-24_04-lts',
      sku: isArm64 ? 'server-arm64' : (supportsV2 ? 'server' : 'server-gen1'),
      version: 'latest',
    },
    debian: {
      publisher: 'Debian',
      offer: 'debian-12',
      sku: isArm64 ? '12-arm64' : (supportsV2 ? '12-gen2' : '12'),
      version: 'latest',
    },
    windows: {
      publisher: 'MicrosoftWindowsServer',
      offer: 'WindowsServer',
      sku: '2022-datacenter-azure-edition',
      version: 'latest',
    },
  };
  const image = imageMap[input.image] || imageMap.ubuntu;

  const osProfile = {
    computerName: input.name,
    adminUsername: input.username,
    ...(hasPassword ? { adminPassword: input.password } : {}),
    ...(input.customData?.trim() ? { customData: Buffer.from(input.customData.trim(), 'utf8').toString('base64') } : {}),
    ...(!isWindows ? {
      linuxConfiguration: {
        disablePasswordAuthentication: !hasPassword,
        ...(hasSshKey ? {
          ssh: {
            publicKeys: [{
              path: `/home/${input.username}/.ssh/authorized_keys`,
              keyData: input.sshPublicKey.trim(),
            }],
          },
        } : {}),
      },
    } : {}),
  };

  const vmPutRes = await requestRaw(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}`, {
    method: 'PUT',
    apiVersion: api.compute,
    body: {
      location,
      ...(input.allowedZone ? { zones: [String(input.allowedZone)] } : {}),
      properties: {
        hardwareProfile: { vmSize: input.size },
        ...(input.spot ? {
          priority: 'Spot',
          evictionPolicy: 'Deallocate',
          billingProfile: { maxPrice: -1 },
        } : {}),
        storageProfile: {
          imageReference: image,
          osDisk: {
            createOption: 'FromImage',
            deleteOption: 'Delete',
            managedDisk: { storageAccountType: 'StandardSSD_LRS' },
          },
        },
        osProfile,
        networkProfile: {
          networkInterfaces: [{
            id: nic.id,
            properties: { primary: true, deleteOption: 'Delete' },
          }],
        },
      },
    },
  });
  const vm = (await pollLongRunningOperation(account, token, vmPutRes, 60, 4000))
    || await request(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}`, { apiVersion: api.compute });

  if (enableRoot) {
    await waitForVmProvisioning(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}`);
    const encodedPassword = Buffer.from(effectiveRootPassword, 'utf8').toString('base64');
    const rootRes = await requestRaw(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}/runCommand`, {
      method: 'POST',
      apiVersion: api.compute,
      timeout: 10 * 60 * 1000,
      body: {
        commandId: 'RunShellScript',
        script: [
          "sed -i 's/^.*PermitRootLogin.*/PermitRootLogin yes/g' /etc/ssh/sshd_config",
          "sed -i 's/^.*PasswordAuthentication.*/PasswordAuthentication yes/g' /etc/ssh/sshd_config",
          "find /etc/ssh/sshd_config.d -type f -name '*.conf' -exec sed -i 's/^[#[:space:]]*PasswordAuthentication.*/PasswordAuthentication yes/g; s/^[#[:space:]]*PermitRootLogin.*/PermitRootLogin yes/g' {} + 2>/dev/null || true",
          `printf 'root:%s\\n' "$(printf '%s' '${encodedPassword}' | base64 -d)" | chpasswd`,
          'systemctl restart ssh || systemctl restart sshd || service ssh restart',
        ],
      },
    });
    await pollLongRunningOperation(account, token, rootRes, 60, 3000);
  }

  const latestPip = await request(account, token, `${netBase}/publicIPAddresses/${encodeURIComponent(pipName)}`, { apiVersion: api.network }).catch(() => publicIp);
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}:`);
  invalidateCache(`subscription-overview:${account.id}:`);
  return {
    id: vm.id,
    name: vm.name || input.name,
    publicIp: latestPip?.properties?.ipAddress || '正在分配',
    rootEnabled: Boolean(enableRoot),
    spot: Boolean(input.spot),
    allowAllPorts: Boolean(input.allowAllPorts),
  };
}
