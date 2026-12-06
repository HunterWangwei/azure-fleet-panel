import axios from 'axios';
import crypto from 'node:crypto';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { cacheGet, cacheSet, invalidateCache, remember } from './cache.js';
import { loadSettings } from './store.js';

const DO_API_BASE = 'https://api.digitalocean.com/v2';
const proxyAgents = new Map();

const REGION_CN_LABELS = {
  nyc1: 'New York 1 · 纽约1',
  nyc2: 'New York 2 · 纽约2',
  nyc3: 'New York 3 · 纽约3',
  sfo1: 'San Francisco 1 · 旧金山1',
  sfo2: 'San Francisco 2 · 旧金山2',
  sfo3: 'San Francisco 3 · 旧金山3',
  ams2: 'Amsterdam 2 · 阿姆斯特丹2',
  ams3: 'Amsterdam 3 · 阿姆斯特丹3',
  sgp1: 'Singapore 1 · 新加坡',
  lon1: 'London 1 · 伦敦',
  fra1: 'Frankfurt 1 · 法兰克福',
  tor1: 'Toronto 1 · 多伦多',
  blr1: 'Bangalore 1 · 班加罗尔',
  syd1: 'Sydney 1 · 悉尼',
  atl1: 'Atlanta 1 · 亚特兰大',
};

export const DO_IMAGES = {
  'ubuntu-24-04-x64': { slug: 'ubuntu-24-04-x64', label: 'Ubuntu 24.04 LTS (x64)', os: 'Linux' },
  'ubuntu-22-04-x64': { slug: 'ubuntu-22-04-x64', label: 'Ubuntu 22.04 LTS (x64)', os: 'Linux' },
  'debian-12-x64': { slug: 'debian-12-x64', label: 'Debian 12 Bookworm (x64)', os: 'Linux' },
  'rockylinux-9-x64': { slug: 'rockylinux-9-x64', label: 'Rocky Linux 9 (x64)', os: 'Linux' },
  'almalinux-9-x64': { slug: 'almalinux-9-x64', label: 'AlmaLinux 9 (x64)', os: 'Linux' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function effectiveProxy(account) {
  return account?.proxy || loadSettings().proxy || process.env.AZURE_PANEL_PROXY || null;
}

function isDoTransientStreamError(error) {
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

function getAgent(proxyUrl, forceFresh = false) {
  if (!proxyUrl) return null;
  if (forceFresh) proxyAgents.delete(proxyUrl);
  if (!proxyAgents.has(proxyUrl)) {
    proxyAgents.set(proxyUrl, new SocksProxyAgent(proxyUrl, { keepAlive: false, timeout: 60000 }));
  }
  return proxyAgents.get(proxyUrl);
}

async function doRequest(account, endpoint, { method = 'GET', body, params, retries = 3 } = {}) {
  const token = account?.token || account?.password;
  if (!token) throw new Error('DigitalOcean 账号缺少 API Token');
  const proxy = effectiveProxy(account);
  const url = endpoint.startsWith('http') ? endpoint : `${DO_API_BASE}${endpoint}`;

  let attempt = 0;
  while (true) {
    const agent = getAgent(proxy, attempt > 0);
    let response;
    try {
      response = await axios({
        url,
        method,
        params,
        data: body,
        timeout: 55000,
        proxy: false,
        validateStatus: () => true,
        ...(agent ? { httpAgent: agent, httpsAgent: agent } : {}),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          Connection: 'close',
        },
      });
    } catch (netErr) {
      if (attempt < retries && isDoTransientStreamError(netErr)) {
        attempt += 1;
        await sleep(700 * attempt);
        continue;
      }
      if (netErr.code === 'ECONNREFUSED') throw new Error('SOCKS5 代理连接被拒绝');
      throw netErr;
    }

    if (response.status === 429 && attempt < retries) {
      const resetEpoch = Number(response.headers?.['ratelimit-reset'] || 0);
      const waitMs = resetEpoch > 0
        ? Math.min(10000, Math.max(1200, resetEpoch * 1000 - Date.now()))
        : 1500 * (attempt + 1);
      attempt += 1;
      await sleep(waitMs);
      continue;
    }

    if (response.status >= 200 && response.status < 300) {
      return response.status === 204 ? null : response.data;
    }

    const msg = response.data?.message || response.data?.error || `DigitalOcean API 错误 (${response.status})`;
    const error = new Error(msg);
    error.status = response.status === 401 ? 401 : (response.status >= 400 && response.status < 500 ? 400 : 502);
    error.code = response.data?.id || `DO_${response.status}`;
    throw error;
  }
}

async function doAllPages(account, endpoint, arrayKey, extraParams = {}) {
  const items = [];
  let page = 1;
  while (page <= 20) {
    const data = await doRequest(account, endpoint, {
      params: { per_page: 200, page, ...extraParams },
    });
    const batch = Array.isArray(data?.[arrayKey]) ? data[arrayKey] : [];
    items.push(...batch);
    if (!data?.links?.pages?.next || batch.length < 200) break;
    page += 1;
  }
  return items;
}

/**
 * Computes OpenSSH MD5 colon-separated fingerprint (`xx:xx:xx:...`) used by DigitalOcean SSH Key APIs.
 */
export function computeDoSshMd5Fingerprint(publicKey) {
  const parts = String(publicKey || '').trim().split(/\s+/);
  if (parts.length < 2) throw new Error('SSH 公钥格式不正确');
  const raw = Buffer.from(parts[1], 'base64');
  const hex = crypto.createHash('md5').update(raw).digest('hex');
  return hex.match(/.{2}/g).join(':');
}

async function ensureDoSshKeyId(account, publicKey, keyLabel = 'azure-fleet-key') {
  const fingerprint = computeDoSshMd5Fingerprint(publicKey);
  try {
    const found = await doRequest(account, `/account/keys/${encodeURIComponent(fingerprint)}`);
    if (found?.ssh_key?.id) return found.ssh_key.id;
  } catch (err) {
    if (err.status !== 400 && !String(err.message).toLowerCase().includes('not be found') && !String(err.code).includes('not_found')) {
      // Fall through to try POST anyway if 404 mapped to 400
    }
  }
  const created = await doRequest(account, '/account/keys', {
    method: 'POST',
    body: {
      name: `${keyLabel}-${fingerprint.slice(0, 8).replace(/:/g, '')}`,
      public_key: String(publicKey).trim(),
    },
  });
  return created?.ssh_key?.id || fingerprint;
}

export async function verifyDoAccount(candidate) {
  const data = await doRequest(candidate, '/account');
  const acc = data?.account;
  if (!acc?.uuid) throw new Error('未能读取 DigitalOcean 账户 UUID，请检查 Personal Access Token 是否有效');
  return {
    uuid: acc.uuid,
    email: acc.email || null,
    name: acc.name || acc.email || `DO ${acc.uuid.slice(0, 8)}`,
    status: acc.status || 'active',
    statusMessage: acc.status_message || '',
    dropletLimit: Number(acc.droplet_limit ?? 0),
    floatingIpLimit: Number(acc.floating_ip_limit ?? acc.reserved_ip_limit ?? 0),
    emailVerified: Boolean(acc.email_verified),
  };
}

export async function getDoAccountOverview(account, force = false) {
  return remember(`do:overview:${account.id}`, 6 * 60 * 60 * 1000, async () => {
    const [info, droplets, balanceRes] = await Promise.all([
      verifyDoAccount(account),
      doAllPages(account, '/droplets', 'droplets').catch(() => []),
      doRequest(account, '/customers/my/balance').catch(() => null),
    ]);
    const isHealthy = info.status === 'active';
    return {
      id: account.id,
      provider: 'digitalocean',
      email: account.email || info.email,
      name: account.email || info.email || account.name,
      displayName: info.name || info.email || 'DigitalOcean Account',
      status: isHealthy ? 'connected' : 'warning',
      accountStatus: info.status,
      statusMessage: info.statusMessage,
      dropletCount: droplets.length,
      dropletLimit: info.dropletLimit,
      floatingIpLimit: info.floatingIpLimit,
      emailVerified: info.emailVerified,
      monthToDateUsage: balanceRes ? Number(balanceRes.month_to_date_usage || 0) : null,
      accountBalance: balanceRes ? Number(balanceRes.account_balance || 0) : null,
      subscriptionCount: 1,
      subscriptions: [
        {
          id: 'do-default',
          name: `DigitalOcean Team/Account (配额 ${droplets.length}/${info.dropletLimit} 台)`,
          state: info.status,
          quotaId: `Droplet Limit: ${info.dropletLimit}`,
        },
      ],
    };
  }, force);
}

export async function getDoAccountCost(account, force = false) {
  return remember(`do:cost:${account.id}`, 15 * 60 * 1000, async () => {
    const bal = await doRequest(account, '/customers/my/balance');
    const actual = Number(bal?.month_to_date_usage || 0);
    const accountBalance = Number(bal?.account_balance || 0);
    const monthToDateBalance = Number(bal?.month_to_date_balance || 0);
    const now = new Date();
    const daysElapsed = Math.max(1, now.getUTCDate());
    const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const estimated = Number(((actual / daysElapsed) * daysInMonth).toFixed(2));
    return {
      provider: 'digitalocean',
      currency: 'USD',
      actual,
      estimated,
      accountBalance,
      monthToDateBalance,
      breakdown: [
        { type: 'Month-to-Date Usage (本月已用)', cost: actual },
        { type: 'Account Balance (账户账单/赠金余额)', cost: accountBalance },
      ],
    };
  }, force);
}

export async function getDoSubscriptionOverview(account, force = false) {
  const [overview, droplets, reservedIps] = await Promise.all([
    getDoAccountOverview(account, force),
    doAllPages(account, '/droplets', 'droplets').catch(() => []),
    doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []),
  ]);
  return {
    id: 'do-default',
    provider: 'digitalocean',
    name: overview.displayName || overview.email || account.name,
    state: overview.accountStatus || 'active',
    quotaId: `Droplet 上限 ${overview.dropletLimit} 台`,
    spendingLimit: overview.accountBalance !== null ? `余额 $${overview.accountBalance.toFixed(2)}` : '按量计费',
    resourceCount: droplets.length + reservedIps.length,
    resourceGroupCount: 1,
    resourceTypes: [
      { type: 'DigitalOcean.Droplets', count: droplets.length },
      { type: 'DigitalOcean.ReservedIPs', count: reservedIps.length },
    ],
  };
}

export async function getDoRegionalQuotas(account, location, force = false) {
  const [info, droplets, reservedIps] = await Promise.all([
    verifyDoAccount(account),
    doAllPages(account, '/droplets', 'droplets'),
    doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []),
  ]);
  const inRegion = droplets.filter((d) => d.region?.slug === location).length;
  return [
    {
      name: '账户全局 Droplet 实例总配额 (Global Droplet Limit)',
      key: 'droplet_limit',
      provider: 'DigitalOcean',
      current: droplets.length,
      limit: info.dropletLimit,
      unit: 'Count',
    },
    {
      name: `当前机房 (${location}) 运行实例数`,
      key: `region_${location}_droplets`,
      provider: 'DigitalOcean',
      current: inRegion,
      limit: info.dropletLimit,
      unit: 'Count',
    },
    {
      name: '保留静态公网 IP 配额 (Reserved IPs)',
      key: 'reserved_ip_limit',
      provider: 'DigitalOcean',
      current: reservedIps.length,
      limit: info.floatingIpLimit || 10,
      unit: 'Count',
    },
  ];
}

/**
 * Evaluates all DigitalOcean regions and Droplet sizes with live stock & Droplet quota checks.
 * Strictly enforces `openableCount > 0` for available regions!
 */
export async function getDoCapabilities(account, force = false) {
  return remember(`do:caps:v2:${account.id}`, 6 * 60 * 60 * 1000, async () => {
    const [info, rawRegions, rawSizes, droplets] = await Promise.all([
    verifyDoAccount(account),
    doAllPages(account, '/regions', 'regions'),
    doAllPages(account, '/sizes', 'sizes'),
    doAllPages(account, '/droplets', 'droplets').catch(() => []),
  ]);

  const remainingDroplets = Math.max(0, info.dropletLimit - droplets.length);
  const accountBlockedReason = info.status === 'locked'
    ? `账户处于锁定状态 (${info.statusMessage || 'locked'})`
    : remainingDroplets <= 0
      ? `账号 Droplet 数量已达上限 (${droplets.length}/${info.dropletLimit})`
      : '';

  // Filter out GPU / huge enterprise sizes > 16 vCPU unless needed, keeping affordable VPS sizes sorted by monthly price
  const candidateSizes = rawSizes
    .filter((s) => s.slug && !s.slug.startsWith('gpu-') && Number(s.vcpus || 0) <= 16)
    .sort((a, b) => (Number(a.price_monthly || 0) - Number(b.price_monthly || 0)) || (Number(a.vcpus || 0) - Number(b.vcpus || 0)));

  const regions = rawRegions.map((reg) => {
    const slug = reg.slug;
    const label = REGION_CN_LABELS[slug] || `${reg.name || slug} (${slug})`;
    const regionSizes = candidateSizes.filter((s) => s.available && Array.isArray(s.regions) && s.regions.includes(slug));
    const openableCount = (!reg.available || accountBlockedReason) ? 0 : regionSizes.length;
    const isAvailable = openableCount > 0;

    let reason = '';
    if (!isAvailable) {
      if (accountBlockedReason) reason = accountBlockedReason;
      else if (!reg.available) reason = '机房当前暂停新开实例';
      else reason = '0 款常规规格有库存';
    }

    return {
      id: slug,
      label,
      available: isAvailable,
      reason,
      reasonRegular: reason,
      reasonSpot: 'DigitalOcean 无 Spot 竞价模式',
      freeRegionalVcpus: remainingDroplets,
      availableRegularCount: openableCount,
      availableRegularX64Count: openableCount,
      availableSpotCount: 0,
      availableSpotX64Count: 0,
      remainingDroplets,
      dropletLimit: info.dropletLimit,
    };
  }).sort((a, b) => (a.available === b.available ? a.id.localeCompare(b.id) : a.available ? -1 : 1));

  const payload = {
    accountStatus: info.status,
    dropletCount: droplets.length,
    dropletLimit: info.dropletLimit,
    remainingDroplets,
    regions,
    sizes: candidateSizes.map((s) => ({
      slug: s.slug,
      description: s.description || 'Basic',
      vcpus: Number(s.vcpus || 1),
      memoryMb: Number(s.memory || 1024),
      memoryGb: Number((Number(s.memory || 1024) / 1024).toFixed(1)),
      diskGb: Number(s.disk || 25),
      transferTb: Number(s.transfer || 1),
      priceMonthly: Number(s.price_monthly || 0),
      priceHourly: Number(s.price_hourly || 0),
      available: Boolean(s.available),
      regions: Array.isArray(s.regions) ? s.regions : [],
    })),
  };

    return payload;
  }, force);
}

export async function getDoRegionSkus(account, location, force = false) {
  const caps = await getDoCapabilities(account, force);
  const loc = String(location || '').toLowerCase();
  const accountFull = caps.remainingDroplets <= 0;

  const skus = caps.sizes.map((s) => {
    const inRegion = s.regions.includes(loc);
    const avail = Boolean(s.available) && inRegion && !accountFull && caps.accountStatus !== 'locked';
    let reason = '';
    if (!avail) {
      if (caps.accountStatus === 'locked') reason = '账户已锁定';
      else if (accountFull) reason = `已达实例上限 (${caps.dropletCount}/${caps.dropletLimit})`;
      else if (!inRegion || !s.available) reason = '该机房当前无此规格库存';
    }
    return {
      name: s.slug,
      family: s.description,
      arch: 'x64',
      vcpus: s.vcpus,
      memoryGb: s.memoryGb,
      diskGb: s.diskGb,
      transferTb: s.transferTb,
      priceMonthly: s.priceMonthly,
      specsLabel: `${s.vcpus} vCPU · ${s.memoryGb} GB · ${s.diskGb}G SSD · $${s.priceMonthly}/月`,
      hyperVGenerations: 'V2',
      allowedZone: null,
      availableRegular: avail,
      reasonRegular: reason,
      freeVcpusRegular: caps.remainingDroplets,
      availableSpot: false,
      reasonSpot: '不支持 Spot',
      freeVcpusSpot: 0,
    };
  }).sort((a, b) => {
    if (a.availableRegular !== b.availableRegular) return a.availableRegular ? -1 : 1;
    return a.priceMonthly - b.priceMonthly;
  });

  return {
    location: loc,
    provider: 'digitalocean',
    available: skus.some((s) => s.availableRegular),
    remainingDroplets: caps.remainingDroplets,
    dropletLimit: caps.dropletLimit,
    skus,
  };
}

function normalizeDroplet(account, d, reservedIpByDroplet = new Map()) {
  const v4List = Array.isArray(d.networks?.v4) ? d.networks.v4 : [];
  const v6List = Array.isArray(d.networks?.v6) ? d.networks.v6 : [];
  const pubV4 = reservedIpByDroplet.get(d.id) || v4List.find((n) => n.type === 'public')?.ip_address || null;
  const privV4 = v4List.find((n) => n.type === 'private')?.ip_address || null;
  const pubV6 = v6List.find((n) => n.type === 'public')?.ip_address || null;
  const powerState = d.status === 'active'
    ? 'running'
    : d.status === 'off'
      ? 'stopped'
      : d.status === 'new'
        ? 'starting'
        : 'unknown';

  return {
    id: `do:${account.id}:${d.id}`,
    provider: 'digitalocean',
    dropletId: d.id,
    accountId: account.id,
    accountName: account.email || account.name,
    subscriptionId: 'do-default',
    subscriptionName: 'DigitalOcean',
    resourceGroup: d.region?.name || 'DigitalOcean',
    name: d.name,
    location: d.region?.slug || 'unknown',
    size: d.size_slug || `${d.vcpus}c-${d.memory}m`,
    priority: 'Regular',
    os: 'Linux',
    osVersion: `${d.image?.distribution || 'Linux'} ${d.image?.name || ''}`.trim(),
    osDiskGb: d.disk || null,
    dataDiskGb: Array.isArray(d.volume_ids) && d.volume_ids.length ? d.volume_ids.length * 10 : 0,
    powerState,
    publicIp: pubV4,
    privateIp: privV4,
    ipv6: pubV6,
    createdAt: d.created_at,
  };
}

export async function listDoDroplets(account, force = false) {
  return remember(`vms:${account.id}`, 12 * 60 * 60 * 1000, async () => {
    const [droplets, reservedIps] = await Promise.all([
      doAllPages(account, '/droplets', 'droplets'),
      doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []),
    ]);
    const reservedMap = new Map();
    for (const rip of reservedIps) {
      if (rip.droplet?.id && rip.ip) reservedMap.set(rip.droplet.id, rip.ip);
    }
    return droplets.map((d) => normalizeDroplet(account, d, reservedMap));
  }, force);
}

function buildDoCloudInitUserData({ rootPassword, enableRoot = true, customData = '' }) {
  const blocks = [];
  if (enableRoot && rootPassword) {
    const b64Pwd = Buffer.from(`root:${rootPassword}`, 'utf8').toString('base64');
    blocks.push(
      `echo '${b64Pwd}' | base64 -d | chpasswd`,
      `sed -i 's/^#*\\s*PermitRootLogin.*/PermitRootLogin yes/' /etc/ssh/sshd_config`,
      `sed -i 's/^#*\\s*PasswordAuthentication.*/PasswordAuthentication yes/' /etc/ssh/sshd_config`,
      `if [ -d /etc/ssh/sshd_config.d ]; then for f in /etc/ssh/sshd_config.d/*.conf; do [ -f "$f" ] && sed -i 's/^#*\\s*PasswordAuthentication.*/PasswordAuthentication yes/; s/^#*\\s*PermitRootLogin.*/PermitRootLogin yes/' "$f"; done; fi`,
      `systemctl restart ssh 2>/dev/null || systemctl restart sshd 2>/dev/null || service ssh restart 2>/dev/null || true`,
    );
  }
  const trimmedCustom = String(customData || '').trim();
  if (trimmedCustom) {
    const cleanBody = trimmedCustom.replace(/^#!\/bin\/(ba)?sh\s*/i, '');
    blocks.push(cleanBody);
  }
  if (!blocks.length) return undefined;
  return `#!/bin/bash\nset -e\n${blocks.join('\n')}\n`;
}

export async function createDoDroplet(account, payload) {
  const name = String(payload.name || '').trim();
  if (!/^[a-zA-Z0-9.-]{1,64}$/.test(name)) {
    throw new Error('Droplet 名称只能包含字母、数字、点或连字符（最长 64 位）');
  }
  const region = String(payload.location || 'sgp1').trim();
  const size = String(payload.size || 's-1vcpu-1gb').trim();
  const imageKey = payload.image || 'ubuntu-24-04-x64';
  const imageSlug = DO_IMAGES[imageKey]?.slug || (imageKey === 'ubuntu' ? 'ubuntu-24-04-x64' : imageKey === 'debian' ? 'debian-12-x64' : imageKey);

  // DigitalOcean Linux Droplets natively use `root`! Require at least one of password or SSH key.
  const effectiveRootPwd = (payload.password || payload.rootPassword || '').trim();
  if (!effectiveRootPwd && !payload.sshPublicKey?.trim()) {
    throw new Error('请填写 root 登录密码（至少 8 位）或选择一把 SSH 公钥');
  }

  const sshKeyIds = [];
  if (payload.sshPublicKey?.trim()) {
    const keyId = await ensureDoSshKeyId(account, payload.sshPublicKey.trim(), name);
    if (keyId) sshKeyIds.push(keyId);
  }

  // Only inject root password via Cloud-init when user typed a password; otherwise pure native SSH key login
  const userData = buildDoCloudInitUserData({
    rootPassword: effectiveRootPwd,
    enableRoot: Boolean(effectiveRootPwd),
    customData: payload.customData || '',
  });

  const createBody = {
    name,
    region,
    size,
    image: imageSlug,
    monitoring: true,
    ipv6: Boolean(payload.ipv6 !== false),
    backups: false,
    tags: ['azure-fleet'],
    ...(sshKeyIds.length ? { ssh_keys: sshKeyIds } : {}),
    ...(userData ? { user_data: userData } : {}),
  };

  const created = await doRequest(account, '/droplets', { method: 'POST', body: createBody });
  let droplet = created?.droplet;
  if (!droplet?.id) throw new Error('DigitalOcean 未返回新创建的 Droplet ID');

  // DigitalOcean natively leaves all ports open when no Cloud Firewall is attached!
  // Only create a Cloud Firewall if the user explicitly enabled `enableDoFirewall: true`.
  if (payload.enableDoFirewall === true && Array.isArray(payload.ports) && payload.ports.length > 0) {
    try {
      const inboundRules = payload.ports.map((p) => ({
        protocol: 'tcp',
        ports: String(p),
        sources: { addresses: ['0.0.0.0/0', '::/0'] },
      }));
      inboundRules.push({ protocol: 'icmp', ports: '0', sources: { addresses: ['0.0.0.0/0', '::/0'] } });
      await doRequest(account, '/firewalls', {
        method: 'POST',
        body: {
          name: `fleet-fw-${name}-${Date.now().toString(36).slice(-4)}`,
          droplet_ids: [droplet.id],
          inbound_rules: inboundRules,
          outbound_rules: [
            { protocol: 'tcp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
            { protocol: 'udp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
            { protocol: 'icmp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
          ],
        },
      });
    } catch { /* non-fatal if account firewall quota reached */ }
  }

  // Poll briefly so user immediately gets the allocated IPv4 address
  for (let i = 0; i < 8; i += 1) {
    const v4 = droplet?.networks?.v4?.find((n) => n.type === 'public')?.ip_address;
    if (v4) break;
    await sleep(2500);
    try {
      const latest = await doRequest(account, `/droplets/${droplet.id}`);
      if (latest?.droplet) droplet = latest.droplet;
    } catch { break; }
  }

  invalidateCache(`vms:${account.id}`);
  invalidateCache(`do:overview:${account.id}`);
  invalidateCache(`do:caps:v2:${account.id}`);

  const publicIp = droplet?.networks?.v4?.find((n) => n.type === 'public')?.ip_address || '分配中…';
  return {
    id: `do:${account.id}:${droplet.id}`,
    provider: 'digitalocean',
    dropletId: droplet.id,
    name: droplet.name,
    publicIp,
    rootEnabled: Boolean(effectiveRootPwd),
    spot: false,
  };
}

function extractDropletId(vm) {
  if (vm?.dropletId) return Number(vm.dropletId);
  const m = String(vm?.id || '').match(/^do:[^:]+:(\d+)$/);
  if (m) return Number(m[1]);
  throw new Error('无效的 DigitalOcean Droplet ID');
}

export async function doDropletAction(account, vm, action, { cleanupResources = true } = {}) {
  const dropletId = extractDropletId(vm);

  if (action === 'delete') {
    let cleanedIps = 0;
    let cleanedFirewalls = 0;
    if (cleanupResources) {
      const [reservedIps, firewalls] = await Promise.all([
        doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []),
        doAllPages(account, '/firewalls', 'firewalls').catch(() => []),
      ]);
      for (const rip of reservedIps) {
        if (rip.droplet?.id === dropletId && rip.ip) {
          try {
            await doRequest(account, `/reserved_ips/${rip.ip}/actions`, { method: 'POST', body: { type: 'unassign' } }).catch(() => {});
            await sleep(1200);
            await doRequest(account, `/reserved_ips/${rip.ip}`, { method: 'DELETE' });
            cleanedIps += 1;
          } catch { /* ignore */ }
        }
      }
      for (const fw of firewalls) {
        if (Array.isArray(fw.droplet_ids) && fw.droplet_ids.length === 1 && fw.droplet_ids[0] === dropletId && String(fw.name || '').startsWith('fleet-fw-')) {
          try {
            await doRequest(account, `/firewalls/${fw.id}`, { method: 'DELETE' });
            cleanedFirewalls += 1;
          } catch { /* ignore */ }
        }
      }
    }
    await doRequest(account, `/droplets/${dropletId}`, { method: 'DELETE' });
    invalidateCache(`vms:${account.id}`);
    invalidateCache(`do:overview:${account.id}`);
    invalidateCache(`do:caps:v2:${account.id}`);
    invalidateCache(`vm-detail:${account.id}`);
    return { cleaned: { publicIps: cleanedIps, disks: cleanedFirewalls } };
  }

  const actionMap = {
    start: 'power_on',
    restart: 'reboot',
    stop: 'power_off',
    deallocate: 'power_off',
  };
  const doType = actionMap[action];
  if (!doType) throw new Error(`不支持的 Droplet 操作: ${action}`);

  await doRequest(account, `/droplets/${dropletId}/actions`, {
    method: 'POST',
    body: { type: doType },
  });
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}`);
  return { cleaned: null };
}

export async function rotateDoDropletIp(account, vm) {
  const dropletId = extractDropletId(vm);
  const reservedIps = await doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []);
  const existing = reservedIps.filter((r) => r.droplet?.id === dropletId && r.ip);

  // Allocate & assign new Reserved IPv4 to this Droplet
  const created = await doRequest(account, '/reserved_ips', {
    method: 'POST',
    body: { droplet_id: dropletId },
  });
  const newIp = created?.reserved_ip?.ip;
  if (!newIp) throw new Error('未能为该 Droplet 分配新的保留静态 IP (请检查账号 Reserved IP 配额)');

  // Release old Reserved IP so unassigned IPs never incur $5/mo idle charges!
  for (const old of existing) {
    if (old.ip && old.ip !== newIp) {
      try {
        await doRequest(account, `/reserved_ips/${old.ip}/actions`, { method: 'POST', body: { type: 'unassign' } }).catch(() => {});
        await sleep(1500);
        await doRequest(account, `/reserved_ips/${old.ip}`, { method: 'DELETE' });
      } catch { /* ignore */ }
    }
  }

  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}`);
  return { publicIp: newIp };
}

export async function getDoDropletDetails(account, vm, force = false) {
  const dropletId = extractDropletId(vm);
  return remember(`vm-detail:${account.id}:do:${dropletId}`, 10 * 60 * 1000, async () => {
    const [dRes, reservedIps, firewalls] = await Promise.all([
      doRequest(account, `/droplets/${dropletId}`),
      doAllPages(account, '/reserved_ips', 'reserved_ips').catch(() => []),
      doAllPages(account, '/firewalls', 'firewalls').catch(() => []),
    ]);
    const d = dRes?.droplet;
    if (!d) throw new Error('未找到该 Droplet');

    const v4Pub = d.networks?.v4?.filter((n) => n.type === 'public').map((n) => n.ip_address) || [];
    const v4Priv = d.networks?.v4?.filter((n) => n.type === 'private').map((n) => n.ip_address) || [];
    for (const rip of reservedIps) {
      if (rip.droplet?.id === dropletId && rip.ip && !v4Pub.includes(rip.ip)) {
        v4Pub.unshift(rip.ip);
      }
    }

    const attachedFw = firewalls.find((fw) => Array.isArray(fw.droplet_ids) && fw.droplet_ids.includes(dropletId)) || null;
    const rules = (attachedFw?.inbound_rules || []).map((r, idx) => ({
      priority: 100 + idx * 10,
      name: `${String(r.protocol || 'tcp').toUpperCase()}-${r.ports === '0' ? 'ALL' : r.ports}`,
      direction: 'Inbound',
      access: 'Allow',
      protocol: String(r.protocol || 'tcp').toUpperCase(),
      source: (r.sources?.addresses || ['*']).join(', '),
      destinationPort: r.ports === '0' ? '*' : String(r.ports),
    }));

    return {
      id: `do:${account.id}:${d.id}`,
      provider: 'digitalocean',
      dropletId: d.id,
      accountId: account.id,
      accountName: account.email || account.name,
      subscriptionId: 'do-default',
      subscriptionName: 'DigitalOcean',
      resourceGroup: d.region?.name || 'DigitalOcean',
      name: d.name,
      location: d.region?.slug || 'unknown',
      size: d.size_slug,
      priority: 'Regular',
      os: 'Linux',
      powerState: d.status === 'active' ? 'running' : d.status === 'off' ? 'stopped' : 'starting',
      publicIps: v4Pub,
      privateIps: v4Priv,
      networkInterfaces: [
        {
          id: `do-nic-${d.id}`,
          name: 'eth0 (Public VPC)',
          securityGroup: attachedFw ? { id: attachedFw.id, name: attachedFw.name, rules } : null,
        },
      ],
      disks: [
        {
          id: `do-disk-${d.id}`,
          name: `${d.name}-nvme-boot`,
          role: 'OS',
          sizeGb: d.disk,
          storageType: 'Local SSD / NVMe',
          caching: `月含 ${d.size?.transfer || 1} TB 流量`,
        },
      ],
    };
  }, force);
}

export async function getDoDropletMetrics(account, vm, force = false) {
  const dropletId = extractDropletId(vm);
  return remember(`vm-metrics:${account.id}:do:${dropletId}`, 5 * 60 * 1000, async () => {
    const endSec = Math.floor(Date.now() / 1000);
    const start24h = endSec - 24 * 3600;
    const [cpuData, outBw, inBw] = await Promise.all([
      doRequest(account, '/monitoring/metrics/droplet/cpu', { params: { host_id: String(dropletId), start: start24h, end: endSec } }).catch(() => null),
      doRequest(account, '/monitoring/metrics/droplet/bandwidth', { params: { host_id: String(dropletId), interface: 'public', direction: 'outbound', start: start24h, end: endSec } }).catch(() => null),
      doRequest(account, '/monitoring/metrics/droplet/bandwidth', { params: { host_id: String(dropletId), interface: 'public', direction: 'inbound', start: start24h, end: endSec } }).catch(() => null),
    ]);

    // Parse Prometheus-style matrix from DO Monitoring API
    let cpuSeries = [];
    const cpuResult = cpuData?.data?.result || [];
    if (cpuResult.length > 0) {
      const idleMetric = cpuResult.find((m) => m.metric?.mode === 'idle');
      const totalByTs = new Map();
      const idleByTs = new Map();
      for (const m of cpuResult) {
        for (const [ts, val] of m.values || []) {
          totalByTs.set(ts, (totalByTs.get(ts) || 0) + Number(val || 0));
          if (m === idleMetric) idleByTs.set(ts, Number(val || 0));
        }
      }
      const timestamps = Array.from(totalByTs.keys()).sort((a, b) => a - b);
      const step = Math.max(1, Math.floor(timestamps.length / 24));
      for (let i = step; i < timestamps.length; i += step) {
        const tPrev = timestamps[i - step];
        const tCur = timestamps[i];
        const dTotal = (totalByTs.get(tCur) || 0) - (totalByTs.get(tPrev) || 0);
        const dIdle = (idleByTs.get(tCur) || 0) - (idleByTs.get(tPrev) || 0);
        const busyPct = dTotal > 0 ? Math.max(0, Math.min(100, ((dTotal - dIdle) / dTotal) * 100)) : 0;
        cpuSeries.push({ timestamp: new Date(tCur * 1000).toISOString(), average: Number(busyPct.toFixed(1)) });
      }
    }

    // Bandwidth values in DO monitoring are Mbps sampled over intervals -> approximate GB over 24h
    const integrateMbpsToGb = (bwRes) => {
      const values = bwRes?.data?.result?.[0]?.values || [];
      if (values.length < 2) return 0;
      let megabitsSecSum = 0;
      for (let i = 1; i < values.length; i += 1) {
        const dt = Math.max(0, Number(values[i][0]) - Number(values[i - 1][0]));
        megabitsSecSum += Number(values[i][1] || 0) * dt;
      }
      return Number((megabitsSecSum / 8 / 1024).toFixed(2));
    };

    const outboundGb = integrateMbpsToGb(outBw);
    const inboundGb = integrateMbpsToGb(inBw);
    const latestCpuPct = cpuSeries.length ? cpuSeries[cpuSeries.length - 1].average : 0;
    return { outboundGb, inboundGb, latestCpuPct, cpuSeries };
  }, force);
}

export async function upsertDoFirewallRule(account, vm, rule) {
  const dropletId = extractDropletId(vm);
  const proto = rule.protocol === '*' ? 'tcp' : String(rule.protocol || 'tcp').toLowerCase();
  const ports = rule.port === '*' ? '0' : String(rule.port || '443').trim();
  const sources = rule.source && rule.source !== '*' ? [rule.source.trim()] : ['0.0.0.0/0', '::/0'];
  const newInbound = { protocol: proto, ports, sources: { addresses: sources } };

  const firewalls = await doAllPages(account, '/firewalls', 'firewalls').catch(() => []);
  const existingFw = (rule.nsgId && firewalls.find((f) => f.id === rule.nsgId))
    || firewalls.find((f) => Array.isArray(f.droplet_ids) && f.droplet_ids.includes(dropletId));

  if (!existingFw) {
    await doRequest(account, '/firewalls', {
      method: 'POST',
      body: {
        name: `fleet-fw-${vm.name || dropletId}`,
        droplet_ids: [dropletId],
        inbound_rules: [
          { protocol: 'tcp', ports: '22', sources: { addresses: ['0.0.0.0/0', '::/0'] } },
          newInbound,
        ],
        outbound_rules: [
          { protocol: 'tcp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
          { protocol: 'udp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
          { protocol: 'icmp', ports: '0', destinations: { addresses: ['0.0.0.0/0', '::/0'] } },
        ],
      },
    });
  } else {
    const inbound = [...(existingFw.inbound_rules || []), newInbound];
    await doRequest(account, `/firewalls/${existingFw.id}`, {
      method: 'PUT',
      body: {
        name: existingFw.name,
        droplet_ids: existingFw.droplet_ids,
        tags: existingFw.tags || [],
        inbound_rules: inbound,
        outbound_rules: existingFw.outbound_rules || [],
      },
    });
  }
  invalidateCache(`vm-detail:${account.id}`);
  return { ok: true };
}

export async function deleteDoFirewallRule(account, vm, { nsgId, ruleName }) {
  const dropletId = extractDropletId(vm);
  const firewalls = await doAllPages(account, '/firewalls', 'firewalls');
  const fw = firewalls.find((f) => f.id === nsgId) || firewalls.find((f) => (f.droplet_ids || []).includes(dropletId));
  if (!fw) throw new Error('未找到关联的 DigitalOcean Cloud Firewall');

  const nextInbound = (fw.inbound_rules || []).filter((r) => {
    const label = `${String(r.protocol || 'tcp').toUpperCase()}-${r.ports === '0' ? 'ALL' : r.ports}`;
    return label !== ruleName;
  });

  if (nextInbound.length === 0) {
    await doRequest(account, `/firewalls/${fw.id}`, { method: 'DELETE' });
  } else {
    await doRequest(account, `/firewalls/${fw.id}`, {
      method: 'PUT',
      body: {
        name: fw.name,
        droplet_ids: fw.droplet_ids,
        tags: fw.tags || [],
        inbound_rules: nextInbound,
        outbound_rules: fw.outbound_rules || [],
      },
    });
  }
  invalidateCache(`vm-detail:${account.id}`);
  return { ok: true };
}

export async function resetDoDropletAccess(account, vm) {
  const dropletId = extractDropletId(vm);
  await doRequest(account, `/droplets/${dropletId}/actions`, {
    method: 'POST',
    body: { type: 'password_reset' },
  });
  return {
    output: '已向 DigitalOcean 提交官方 root 密码重置请求（新随机 root 密码将发送至该 DO 账号注册邮箱；创建新机器时建议直接在面板指定 root 密码）。',
  };
}
