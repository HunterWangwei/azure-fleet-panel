import axios from 'axios';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { loadSettings } from './store.js';
import { invalidateCache, remember } from './cache.js';

const management = 'https://management.azure.com';
const api = {
  subscriptions: '2022-12-01',
  resources: '2021-04-01',
  compute: '2024-07-01',
  network: '2024-05-01',
};

function azureError(body, status) {
  const message = body?.error?.message || body?.error_description || body?.message || `Azure 请求失败 (${status})`;
  const error = new Error(message);
  error.status = status;
  error.code = body?.error?.code;
  return error;
}

function proxyAgent(account) {
  const proxy = account?.proxy || loadSettings().proxy || process.env.AZURE_PANEL_PROXY;
  if (!proxy) return null;
  if (!/^socks5h?:\/\//i.test(proxy)) throw new Error('代理地址必须以 socks5:// 或 socks5h:// 开头');
  return new SocksProxyAgent(proxy);
}

async function http(account, config) {
  const agent = proxyAgent(account);
  try {
    return await axios({
      timeout: 45000,
      validateStatus: () => true,
      proxy: false,
      ...(agent ? { httpAgent: agent, httpsAgent: agent } : {}),
      ...config,
    });
  } catch (error) {
    if (error.code === 'ECONNREFUSED') throw new Error('SOCKS5 代理连接被拒绝');
    if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') throw new Error('代理或 Azure 请求超时');
    throw error;
  }
}

export async function getToken(account) {
  return getAccessToken(account, 'https://management.azure.com/.default');
}

async function getAccessToken(account, scope) {
  const body = new URLSearchParams({
    client_id: account.appId,
    client_secret: account.password,
    grant_type: 'client_credentials',
    scope,
  });
  const response = await http(account, { url: `https://login.microsoftonline.com/${account.tenant}/oauth2/v2.0/token`,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    data: body.toString(),
  });
  if (response.status < 200 || response.status >= 300) throw azureError(response.data, response.status);
  return response.data.access_token;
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
  } catch { return { email: null, displayName: account.name }; }
  }, force);
}

async function request(account, token, pathname, options = {}) {
  const url = new URL(pathname.startsWith('http') ? pathname : `${management}${pathname}`);
  if (!url.searchParams.has('api-version')) url.searchParams.set('api-version', options.apiVersion || api.compute);
  const response = await http(account, { url: url.toString(),
    timeout: options.timeout || 45000,
    method: options.method || 'GET',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    data: options.body,
  });
  if (response.status === 204) return null;
  if (response.status < 200 || response.status >= 300) throw azureError(response.data, response.status);
  return response.data;
}

async function waitForVmProvisioning(account, token, base) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const vm = await request(account, token, base, { apiVersion: api.compute });
    const state = vm.properties?.provisioningState;
    if (state === 'Succeeded') return;
    if (state === 'Failed' || state === 'Canceled') throw new Error(`虚拟机预配失败：${state}`);
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw new Error('等待虚拟机预配完成超时，尚未执行 root 配置');
}

async function allPages(account, token, pathname, apiVersion) {
  const items = [];
  let next = pathname;
  while (next) {
    const page = await request(account, token, next, { apiVersion });
    items.push(...(page.value || []));
    next = page.nextLink || null;
  }
  return items;
}

async function networkDetails(account, token, vm, includeSecurityRules = false) {
  const references = vm.properties?.networkProfile?.networkInterfaces || [];
  const interfaces = await Promise.all(references.map(async (reference, index) => {
    const nic = await request(account, token, reference.id, { apiVersion: api.network });
    let securityGroup = nic.properties?.networkSecurityGroup ? {
      id: nic.properties.networkSecurityGroup.id,
      name: nic.properties.networkSecurityGroup.id.split('/').at(-1),
      rules: [],
    } : null;
    if (securityGroup && includeSecurityRules) {
      try {
        const nsg = await request(account, token, securityGroup.id, { apiVersion: api.network });
        securityGroup.rules = (nsg.properties?.securityRules || []).map((rule) => ({
          name: rule.name,
          priority: rule.properties?.priority,
          access: rule.properties?.access,
          direction: rule.properties?.direction,
          protocol: rule.properties?.protocol,
          source: rule.properties?.sourceAddressPrefix || rule.properties?.sourceAddressPrefixes?.join(', '),
          destinationPort: rule.properties?.destinationPortRange || rule.properties?.destinationPortRanges?.join(', '),
        }));
      } catch { /* Keep the NSG reference if rules cannot be read. */ }
    }
    const configurations = await Promise.all((nic.properties?.ipConfigurations || []).map(async (config) => {
      let publicIp = null;
      let publicIpResource = null;
      if (config.properties?.publicIPAddress?.id) {
        try {
          publicIpResource = await request(account, token, config.properties.publicIPAddress.id, { apiVersion: api.network });
          publicIp = publicIpResource.properties?.ipAddress || null;
        } catch { /* Public IP may be detached while refreshing. */ }
      }
      return {
        name: config.name,
        privateIp: config.properties?.privateIPAddress || null,
        privateAllocation: config.properties?.privateIPAllocationMethod || null,
        publicIp,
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
      try { managed = await request(account, token, disk.managedDisk.id, { apiVersion: '2023-10-02' }); } catch { /* Keep VM-level disk data. */ }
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

export async function listSubscriptions(account, force = false) {
  return remember(`subscriptions:${account.id || account.appId}`, 24 * 60 * 60 * 1000, async () => {
  const token = await getToken(account);
  const rows = await allPages(account, token, '/subscriptions', api.subscriptions);
  return rows.filter((item) => item.state === 'Enabled').map((item) => ({
    id: item.subscriptionId,
    name: item.displayName,
    state: item.state,
    tenantId: item.tenantId,
    authorizationSource: item.authorizationSource,
    quotaId: item.subscriptionPolicies?.quotaId || null,
    spendingLimit: item.subscriptionPolicies?.spendingLimit || null,
  }));
  }, force);
}

export async function getSubscriptionOverview(account, subscriptionId, force = false) {
  return remember(`subscription-overview:${account.id}:${subscriptionId}`, 6 * 60 * 60 * 1000, async () => {
  const token = await getToken(account);
  const [subscription, resourceGroups, resources] = await Promise.all([
    request(account, token, `/subscriptions/${subscriptionId}`, { apiVersion: api.subscriptions }),
    allPages(account, token, `/subscriptions/${subscriptionId}/resourcegroups`, api.resources),
    allPages(account, token, `/subscriptions/${subscriptionId}/resources`, api.resources),
  ]);
  const counts = resources.reduce((result, resource) => {
    const type = resource.type || 'Other';
    result[type] = (result[type] || 0) + 1;
    return result;
  }, {});
  return {
    id: subscription.subscriptionId,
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

export async function getRegionalQuotas(account, subscriptionId, location, force = false) {
  return remember(`quotas:${account.id}:${subscriptionId}:${location}`, 30 * 60 * 1000, async () => {
  const token = await getToken(account);
  const compute = await allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/locations/${encodeURIComponent(location)}/usages`, '2024-07-01');
  let network = [];
  try {
    network = await allPages(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.Network/locations/${encodeURIComponent(location)}/usages`, api.network);
  } catch { /* Network usage support varies by subscription and cloud. */ }
  return [...compute.map((item) => ({ ...item, provider: 'Compute' })), ...network.map((item) => ({ ...item, provider: 'Network' }))].map((item) => ({
    name: item.name?.localizedValue || item.name?.value || 'Unknown',
    key: item.name?.value || item.name?.localizedValue,
    provider: item.provider,
    current: item.currentValue || 0,
    limit: item.limit ?? 0,
    unit: item.unit || 'Count',
  })).sort((a, b) => (b.limit ? b.current / b.limit : 0) - (a.limit ? a.current / a.limit : 0));
  }, force);
}

export async function getSubscriptionCost(account, subscriptionId, force = false) {
  return remember(`cost:${account.id}:${subscriptionId}`, 30 * 60 * 1000, async () => {
  const token = await getToken(account);
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  let data;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      data = await request(account, token, `/subscriptions/${subscriptionId}/providers/Microsoft.CostManagement/query`, {
        method: 'POST', apiVersion: '2023-11-01', body: {
          type: 'ActualCost', timeframe: 'Custom',
          timePeriod: { from: start.toISOString(), to: end.toISOString() },
          dataset: {
            granularity: 'None',
            aggregation: { totalCost: { name: 'Cost', function: 'Sum' } },
            grouping: [{ type: 'Dimension', name: 'ResourceType' }],
          },
        },
      });
      break;
    } catch (error) {
      if (error.status !== 429 || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 2000));
    }
  }
  const columns = data.properties?.columns || [];
  const rows = data.properties?.rows || [];
  const costIndex = columns.findIndex((column) => ['Cost', 'PreTaxCost'].includes(column.name));
  const currencyIndex = columns.findIndex((column) => column.name === 'Currency');
  const typeIndex = columns.findIndex((column) => column.name === 'ResourceType');
  const breakdown = rows.map((row) => ({ type: row[typeIndex] || 'Other', cost: Number(row[costIndex] || 0), currency: row[currencyIndex] || '' })).sort((a, b) => b.cost - a.cost);
  const actual = breakdown.reduce((sum, item) => sum + item.cost, 0);
  const elapsedDays = Math.max(1, now.getUTCDate());
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return {
    actual,
    estimated: actual / elapsedDays * daysInMonth,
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

export async function listVms(account, force = false) {
  return remember(`vms:${account.id}`, 5 * 60 * 1000, async () => {
  const token = await getToken(account);
  const subscriptions = await listSubscriptions(account);
  const groups = await Promise.all(subscriptions.map(async (subscription) => {
    const rows = await allPages(account, token, `/subscriptions/${subscription.id}/providers/Microsoft.Compute/virtualMachines`, api.compute);
    return Promise.all(rows.map(async (vm) => {
      const resourceGroup = vm.id.split('/')[4];
      let powerState = 'unknown';
      let network = { privateIps: [], publicIps: [] };
      let disks = [];
      try {
        const [view, networkResult, diskResult] = await Promise.all([
          request(account, token, `${vm.id}/instanceView`, { apiVersion: api.compute }),
          networkDetails(account, token, vm),
          diskDetails(account, token, vm),
        ]);
        powerState = view.statuses?.find((status) => status.code?.startsWith('PowerState/'))?.code?.split('/')[1] || 'unknown';
        network = networkResult;
        disks = diskResult;
      } catch { /* A VM can disappear while refreshing. */ }
      const image = vm.properties?.storageProfile?.imageReference || {};
      const osDisk = disks.find((disk) => disk.role === 'OS');
      return {
        id: vm.id,
        accountId: account.id,
        accountName: account.name,
        subscriptionId: subscription.id,
        subscriptionName: subscription.name,
        resourceGroup,
        name: vm.name,
        location: vm.location,
        size: vm.properties?.hardwareProfile?.vmSize,
        os: vm.properties?.storageProfile?.osDisk?.osType || 'Unknown',
        osVersion: [image.offer, image.sku].filter(Boolean).join(' / ') || '自定义镜像',
        publicIp: network.publicIps[0] || null,
        privateIp: network.privateIps[0] || null,
        osDiskGb: osDisk?.sizeGb || vm.properties?.storageProfile?.osDisk?.diskSizeGB || null,
        dataDiskGb: disks.filter((disk) => disk.role === 'Data').reduce((sum, disk) => sum + (disk.sizeGb || 0), 0),
        powerState,
      };
    }));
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
  const statuses = view.statuses || [];
  return {
    id: vm.id,
    accountId: account.id,
    accountName: account.name,
    subscriptionId: target.subscriptionId,
    subscriptionName: target.subscriptionName,
    resourceGroup: target.resourceGroup,
    name: vm.name,
    location: vm.location,
    zones: vm.zones || [],
    tags: vm.tags || {},
    size: vm.properties?.hardwareProfile?.vmSize || null,
    computerName: vm.properties?.osProfile?.computerName || null,
    adminUsername: vm.properties?.osProfile?.adminUsername || null,
    os: vm.properties?.storageProfile?.osDisk?.osType || 'Unknown',
    image: { publisher: image.publisher, offer: image.offer, sku: image.sku, version: image.version, id: image.id },
    disks,
    networkInterfaces: network.interfaces,
    publicIps: network.publicIps,
    privateIps: network.privateIps,
    powerState: statuses.find((status) => status.code?.startsWith('PowerState/'))?.code?.split('/')[1] || 'unknown',
    provisioningState: vm.properties?.provisioningState || null,
    provisioningMessage: statuses.find((status) => status.code?.startsWith('ProvisioningState/'))?.displayStatus || null,
    vmAgent: view.vmAgent?.statuses?.at(-1)?.displayStatus || null,
    securityType: vm.properties?.securityProfile?.securityType || 'Standard',
    secureBoot: vm.properties?.securityProfile?.uefiSettings?.secureBootEnabled ?? null,
    vTpm: vm.properties?.securityProfile?.uefiSettings?.vTpmEnabled ?? null,
    bootDiagnostics: Boolean(vm.properties?.diagnosticsProfile?.bootDiagnostics?.enabled),
    licenseType: vm.properties?.licenseType || null,
    timeCreated: vm.properties?.timeCreated || null,
  };
  }, force);
}

export async function vmAction(account, vm, action) {
  const token = await getToken(account);
  const base = `/subscriptions/${vm.subscriptionId}/resourceGroups/${encodeURIComponent(vm.resourceGroup)}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(vm.name)}`;
  if (action === 'delete') {
    const result = await request(account, token, base, { method: 'DELETE', apiVersion: api.compute });
    invalidateCache(`vms:${account.id}`);
    invalidateCache(`vm-detail:${account.id}:`);
    invalidateCache(`subscription-overview:${account.id}:`);
    return result;
  }
  const allowed = { start: 'start', stop: 'powerOff', restart: 'restart', deallocate: 'deallocate' };
  if (!allowed[action]) throw new Error('不支持的虚拟机操作');
  const result = await request(account, token, `${base}/${allowed[action]}`, { method: 'POST', apiVersion: api.compute });
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}:`);
  return result;
}

export async function createVm(account, input) {
  if (input.enableRoot && input.image === 'windows') throw new Error('Windows 虚拟机不支持启用 Linux root 登录');
  if (input.enableRoot && (!input.rootPassword || input.rootPassword.length < 12)) throw new Error('root 密码至少需要 12 位');
  const token = await getToken(account);
  const sub = input.subscriptionId;
  const rg = encodeURIComponent(input.resourceGroup);
  const name = encodeURIComponent(input.name);
  const location = input.location;
  const base = `/subscriptions/${sub}/resourceGroups/${rg}`;
  await request(account, token, base, { method: 'PUT', apiVersion: api.resources, body: { location } });

  const netBase = `${base}/providers/Microsoft.Network`;
  const vnetName = `${input.name}-vnet`;
  const pipName = `${input.name}-ip`;
  const nicName = `${input.name}-nic`;
  const nsgName = `${input.name}-nsg`;
  const vnet = await request(account, token, `${netBase}/virtualNetworks/${encodeURIComponent(vnetName)}`, {
    method: 'PUT', apiVersion: api.network, body: {
      location,
      properties: {
        addressSpace: { addressPrefixes: ['10.0.0.0/16'] },
        subnets: [{ name: 'default', properties: { addressPrefix: '10.0.0.0/24' } }],
      },
    },
  });
  const publicIp = await request(account, token, `${netBase}/publicIPAddresses/${encodeURIComponent(pipName)}`, {
    method: 'PUT', apiVersion: api.network, body: {
      location, sku: { name: 'Standard' },
      properties: { publicIPAllocationMethod: 'Static' },
    },
  });
  let networkSecurityGroup = null;
  if (input.allowAllPorts) {
    networkSecurityGroup = await request(account, token, `${netBase}/networkSecurityGroups/${encodeURIComponent(nsgName)}`, {
      method: 'PUT', apiVersion: api.network, body: {
        location,
        properties: {
          securityRules: [{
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
          }],
        },
      },
    });
  }
  const nic = await request(account, token, `${netBase}/networkInterfaces/${encodeURIComponent(nicName)}`, {
    method: 'PUT', apiVersion: api.network, body: {
      location,
      properties: {
        ...(networkSecurityGroup ? { networkSecurityGroup: { id: networkSecurityGroup.id } } : {}),
        ipConfigurations: [{ name: 'primary', properties: {
          privateIPAllocationMethod: 'Dynamic',
          subnet: { id: vnet.properties.subnets[0].id },
          publicIPAddress: { id: publicIp.id },
        } }],
      },
    },
  });

  const imageMap = {
    ubuntu: { publisher: 'Canonical', offer: 'ubuntu-24_04-lts', sku: 'server', version: 'latest' },
    debian: { publisher: 'Debian', offer: 'debian-12', sku: '12', version: 'latest' },
    windows: { publisher: 'MicrosoftWindowsServer', offer: 'WindowsServer', sku: '2022-datacenter-azure-edition', version: 'latest' },
  };
  const image = imageMap[input.image] || imageMap.ubuntu;
  const vm = await request(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}`, {
    method: 'PUT', apiVersion: api.compute, body: {
      location,
      properties: {
        hardwareProfile: { vmSize: input.size },
        storageProfile: { imageReference: image, osDisk: { createOption: 'FromImage', managedDisk: { storageAccountType: 'StandardSSD_LRS' } } },
        osProfile: {
          computerName: input.name,
          adminUsername: input.username,
          adminPassword: input.password,
          ...(input.image !== 'windows' ? { linuxConfiguration: { disablePasswordAuthentication: false } } : {}),
        },
        networkProfile: { networkInterfaces: [{ id: nic.id, properties: { primary: true } }] },
      },
    },
  });
  if (input.enableRoot) {
    await waitForVmProvisioning(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}`);
    const encodedPassword = Buffer.from(input.rootPassword, 'utf8').toString('base64');
    await request(account, token, `${base}/providers/Microsoft.Compute/virtualMachines/${name}/runCommand`, {
      method: 'POST', apiVersion: api.compute, timeout: 10 * 60 * 1000, body: {
        commandId: 'RunShellScript',
        script: [
          "sed -i 's/^.*PermitRootLogin.*/PermitRootLogin yes/g' /etc/ssh/sshd_config",
          "sed -i 's/^.*PasswordAuthentication.*/PasswordAuthentication yes/g' /etc/ssh/sshd_config",
          "find /etc/ssh/sshd_config.d -type f -name '*.conf' -exec sed -i 's/^[#[:space:]]*PasswordAuthentication.*/PasswordAuthentication yes/g; s/^[#[:space:]]*PermitRootLogin.*/PermitRootLogin yes/g' {} + 2>/dev/null || true",
          `printf 'root:%s\\n' \"$(printf '%s' '${encodedPassword}' | base64 -d)\" | chpasswd`,
          'systemctl restart ssh || systemctl restart sshd || service ssh restart',
        ],
      },
    });
  }
  invalidateCache(`vms:${account.id}`);
  invalidateCache(`vm-detail:${account.id}:`);
  invalidateCache(`subscription-overview:${account.id}:`);
  return { id: vm.id, name: vm.name, publicIp: publicIp.properties?.ipAddress || '正在分配', rootEnabled: Boolean(input.enableRoot), allowAllPorts: Boolean(input.allowAllPorts) };
}
