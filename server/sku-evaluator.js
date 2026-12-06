export const CANDIDATE_REGIONS = [
  { id: 'eastasia', label: 'East Asia · 香港' },
  { id: 'southeastasia', label: 'Southeast Asia · 新加坡' },
  { id: 'japaneast', label: 'Japan East · 东京' },
  { id: 'japanwest', label: 'Japan West · 大阪' },
  { id: 'koreacentral', label: 'Korea Central · 首尔' },
  { id: 'australiaeast', label: 'Australia East · 悉尼' },
  { id: 'eastus', label: 'East US · 弗吉尼亚' },
  { id: 'eastus2', label: 'East US 2 · 弗吉尼亚2' },
  { id: 'westus2', label: 'West US 2 · 华盛顿' },
  { id: 'westus3', label: 'West US 3 · 凤凰城' },
  { id: 'centralus', label: 'Central US · 爱荷华' },
  { id: 'uksouth', label: 'UK South · 伦敦' },
  { id: 'westeurope', label: 'West Europe · 阿姆斯特丹' },
  { id: 'northeurope', label: 'North Europe · 都柏林' },
];

const CURATED_SKU_NAMES = [
  'Standard_B1s',
  'Standard_B1ms',
  'Standard_B2s',
  'Standard_B2ts_v2',
  'Standard_B2als_v2',
  'Standard_B2s_v2',
  'Standard_B2pts_v2',
  'Standard_B2ps_v2',
  'Standard_D2s_v5',
  'Standard_D2as_v5',
  'Standard_D2ps_v5',
  'Standard_D4s_v5',
  'Standard_D4as_v5',
  'Standard_D4ps_v5',
];

export function evaluateRegionSkus(location, rawSkus, rawUsages) {
  const locLower = String(location || '').toLowerCase();
  const usageMap = new Map();
  for (const u of rawUsages || []) {
    const key = (u.name?.value || '').toLowerCase();
    if (key) {
      usageMap.set(key, {
        current: Number(u.currentValue || 0),
        limit: Number(u.limit ?? 0),
        localizedName: u.name?.localizedValue || u.name?.value || key,
      });
    }
  }

  const totalCores = usageMap.get('cores') || null;
  const spotCores = usageMap.get('lowprioritycores') || null;

  const vmSkuMap = new Map();
  for (const item of rawSkus || []) {
    if (item.resourceType === 'virtualMachines' && item.name) {
      vmSkuMap.set(item.name, item);
    }
  }

  const orderedNames = [...CURATED_SKU_NAMES];
  for (const [skuName, item] of vmSkuMap.entries()) {
    if (orderedNames.includes(skuName) || !skuName.startsWith('Standard_')) continue;
    const caps = new Map((item.capabilities || []).map((c) => [c.name, c.value]));
    const vcpus = Number(caps.get('vCPUs') || 0);
    const mem = Number(caps.get('MemoryGB') || 0);
    if (vcpus >= 1 && vcpus <= 4 && mem >= 1 && (!item.restrictions || item.restrictions.length === 0)) {
      orderedNames.push(skuName);
      if (orderedNames.length >= CURATED_SKU_NAMES.length + 10) break;
    }
  }

  const evaluated = [];
  for (const skuName of orderedNames) {
    const sku = vmSkuMap.get(skuName);
    if (!sku) continue;

    const caps = new Map((sku.capabilities || []).map((c) => [c.name, c.value]));
    const vcpus = Number(caps.get('vCPUs') || 1);
    const memoryGb = Number(caps.get('MemoryGB') || 1);
    const rawArch = caps.get('CpuArchitectureType') || (/Standard_[A-Z]+\d+p[a-z]*_v\d+/i.test(skuName) ? 'Arm64' : 'x64');
    const arch = rawArch.toLowerCase() === 'arm64' ? 'ARM64' : 'x64';
    const hyperVGenerations = caps.get('HyperVGenerations') || 'V1,V2';
    const spotCapable = String(caps.get('LowPriorityCapable') || '').toLowerCase() === 'true';

    const locInfo = (sku.locationInfo || []).find((li) => String(li.location || '').toLowerCase() === locLower) || sku.locationInfo?.[0];
    const offeredZones = (locInfo?.zones || []).map(String);
    const restrictedZones = new Set();
    let locationRestricted = false;
    let restrictionCode = '';

    for (const r of sku.restrictions || []) {
      const rLocs = (r.restrictionInfo?.locations || r.values || []).map((l) => String(l).toLowerCase());
      if (rLocs.length && !rLocs.includes(locLower)) continue;
      if (r.type === 'Location') {
        locationRestricted = true;
        restrictionCode = r.reasonCode || 'Restricted';
      } else if (r.type === 'Zone') {
        for (const z of r.restrictionInfo?.zones || []) restrictedZones.add(String(z));
        if (!restrictionCode) restrictionCode = r.reasonCode || 'ZoneRestricted';
      }
    }

    const allZonesBlocked = offeredZones.length > 0 && offeredZones.every((z) => restrictedZones.has(z));
    const allowedZones = offeredZones.filter((z) => !restrictedZones.has(z));
    const isRestricted = locationRestricted || allZonesBlocked;
    const restrictionMsg = locationRestricted
      ? (restrictionCode === 'NotAvailableForSubscription' ? '当前订阅限制此规格' : `规格受限 (${restrictionCode})`)
      : allZonesBlocked
        ? '该区域所有可用区均受限'
        : '';

    const familyUsage = sku.family ? usageMap.get(String(sku.family).toLowerCase()) : null;
    const freeRegional = totalCores ? Math.max(0, totalCores.limit - totalCores.current) : null;
    const freeFamily = familyUsage ? Math.max(0, familyUsage.limit - familyUsage.current) : null;

    let availableRegular = true;
    let reasonRegular = '';
    if (isRestricted) {
      availableRegular = false;
      reasonRegular = restrictionMsg;
    } else if (totalCores && vcpus > freeRegional) {
      availableRegular = false;
      reasonRegular = totalCores.limit === 0 ? '区域总 vCPU 配额为 0' : `区域总配额不足 (需 ${vcpus} 核，余 ${freeRegional})`;
    } else if (familyUsage && vcpus > freeFamily) {
      availableRegular = false;
      reasonRegular = familyUsage.limit === 0 ? '该系列 vCPU 配额为 0' : `系列配额不足 (需 ${vcpus} 核，余 ${freeFamily}/${familyUsage.limit})`;
    }

    const freeSpot = spotCores ? Math.max(0, spotCores.limit - spotCores.current) : null;
    let availableSpot = true;
    let reasonSpot = '';
    if (isRestricted) {
      availableSpot = false;
      reasonSpot = restrictionMsg;
    } else if (!spotCapable) {
      availableSpot = false;
      reasonSpot = '不支持 Spot 竞价';
    } else if (spotCores && vcpus > freeSpot) {
      availableSpot = false;
      reasonSpot = spotCores.limit === 0 ? 'Spot vCPU 配额为 0' : `Spot 配额不足 (需 ${vcpus} 核，余 ${freeSpot})`;
    } else if (!spotCores && totalCores && totalCores.limit === 0) {
      availableSpot = false;
      reasonSpot = '区域 vCPU 配额为 0';
    }

    const freeRegularEffective = [freeRegional, freeFamily].filter((n) => n !== null);
    evaluated.push({
      name: skuName,
      family: sku.family || '',
      arch,
      vcpus,
      memoryGb,
      hyperVGenerations,
      curated: CURATED_SKU_NAMES.includes(skuName),
      allowedZone: restrictedZones.size > 0 && allowedZones.length > 0 ? allowedZones[0] : null,
      availableRegular,
      reasonRegular,
      freeVcpusRegular: freeRegularEffective.length ? Math.min(...freeRegularEffective) : null,
      availableSpot,
      reasonSpot,
      freeVcpusSpot: freeSpot,
    });
  }

  evaluated.sort((a, b) => {
    if (a.availableRegular !== b.availableRegular) return a.availableRegular ? -1 : 1;
    if (a.curated !== b.curated) return a.curated ? -1 : 1;
    if (a.vcpus !== b.vcpus) return a.vcpus - b.vcpus;
    return a.memoryGb - b.memoryGb;
  });

  const availRegCount = evaluated.filter((s) => s.availableRegular).length;
  const availRegX64Count = evaluated.filter((s) => s.availableRegular && s.arch === 'x64').length;
  const availSpotCount = evaluated.filter((s) => s.availableSpot).length;
  const availSpotX64Count = evaluated.filter((s) => s.availableSpot && s.arch === 'x64').length;

  const anyUnrestrictedInRegion = (rawSkus || []).some((s) => s.resourceType === 'virtualMachines' && (!s.restrictions || s.restrictions.length === 0));

  // Separate explicit unavailability reasons for Regular vs Spot modes
  let reasonRegular = '';
  if (availRegCount === 0) {
    if (!anyUnrestrictedInRegion && (rawSkus || []).length > 0) {
      reasonRegular = '订阅策略限制该区域 (NotAvailableForSubscription)';
    } else if (totalCores && totalCores.limit === 0) {
      reasonRegular = availSpotCount > 0
        ? `常规总 vCPU 配额为 0（开启 Spot 竞价可开 ${availSpotCount} 款）`
        : '该区域常规总 vCPU 配额上限为 0';
    } else if (totalCores && totalCores.limit - totalCores.current <= 0) {
      reasonRegular = `常规 vCPU 配额已用满 (${totalCores.current}/${totalCores.limit})`;
    } else if (availSpotCount > 0) {
      reasonRegular = `常规规格 0 款可开（开启 Spot 竞价可开 ${availSpotCount} 款）`;
    } else {
      reasonRegular = '0 款规格可开（各系列配额为 0 或受限）';
    }
  }

  let reasonSpot = '';
  if (availSpotCount === 0) {
    if (!anyUnrestrictedInRegion && (rawSkus || []).length > 0) {
      reasonSpot = '订阅策略限制该区域 (NotAvailableForSubscription)';
    } else if (spotCores && spotCores.limit === 0) {
      reasonSpot = '该区域 Spot 竞价 vCPU 配额为 0';
    } else if (spotCores && spotCores.limit - spotCores.current <= 0) {
      reasonSpot = `Spot 竞价配额已用满 (${spotCores.current}/${spotCores.limit})`;
    } else {
      reasonSpot = '0 款 Spot 规格可开（配额为 0 或不支持）';
    }
  }

  // Default region `available` strictly requires > 0 Regular SKUs openable!
  const regionAvailable = availRegCount > 0;

  return {
    location,
    available: regionAvailable,
    reason: reasonRegular,
    reasonRegular,
    reasonSpot,
    freeRegionalVcpus: totalCores ? Math.max(0, totalCores.limit - totalCores.current) : null,
    freeSpotVcpus: spotCores ? Math.max(0, spotCores.limit - spotCores.current) : null,
    totalRegionalLimit: totalCores ? totalCores.limit : null,
    availableRegularCount: availRegCount,
    availableRegularX64Count: availRegX64Count,
    availableSpotCount: availSpotCount,
    availableSpotX64Count: availSpotX64Count,
    skus: evaluated,
  };
}
