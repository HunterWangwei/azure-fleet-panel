import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowLeft, BarChart3, Bell, Check, ChevronRight, CircleAlert, Cloud,
  Copy, Cpu, Database, DollarSign, Download, Globe2, HardDrive, KeyRound, Layers3,
  LayoutDashboard, LayoutGrid, List, LoaderCircle, Lock, LogOut, Mail, Menu, Monitor, Moon,
  MoreHorizontal, Network, Play, Plus, RefreshCw, RotateCw, Search, Server,
  Settings, ShieldCheck, Square, Sun, Tag, Terminal, Trash2, Upload, Users, X, Zap,
} from 'lucide-react';
import './styles.css';

let onAuthRequiredCallback = null;

const api = async (url, options = {}) => {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (response.status === 401 && data?.code === 'AUTH_REQUIRED') {
    if (onAuthRequiredCallback) onAuthRequiredCallback();
  }
  if (!response.ok) throw new Error(data?.error || `请求失败 (${response.status})`);
  return data;
};

const stateMeta = {
  running: { label: '运行中', cls: 'badge-running' },
  stopped: { label: '已停止 (仍计费)', cls: 'badge-warn' },
  deallocated: { label: '已释放', cls: 'badge-stopped' },
  starting: { label: '启动中…', cls: 'badge-info' },
  unknown: { label: '未知', cls: 'badge-stopped' },
};

const regions = ['eastasia', 'southeastasia', 'japaneast', 'japanwest', 'koreacentral', 'australiaeast', 'eastus', 'eastus2', 'westus2', 'westus3', 'centralus', 'uksouth', 'westeurope', 'northeurope'];
const doRegions = ['sgp1', 'sfo3', 'nyc3', 'nyc1', 'ams3', 'fra1', 'lon1', 'tor1', 'blr1', 'syd1', 'atl1', 'sfo2', 'nyc2', 'ams2'];
const sizeCatalog = [
  { id: 'Standard_B1s', desc: '1 vCPU · 1 GB (x64)' },
  { id: 'Standard_B1ms', desc: '1 vCPU · 2 GB (x64)' },
  { id: 'Standard_B2s', desc: '2 vCPU · 4 GB (x64)' },
  { id: 'Standard_B2pts_v2', desc: '2 vCPU · 1 GB (ARM64 高性价比)' },
  { id: 'Standard_D2ps_v5', desc: '2 vCPU · 8 GB (ARM64 Ampere)' },
  { id: 'Standard_D2s_v5', desc: '2 vCPU · 8 GB (x64)' },
  { id: 'Standard_D4s_v5', desc: '4 vCPU · 16 GB (x64)' },
];

const doSizeCatalog = [
  { id: 's-1vcpu-512mb-10gb', desc: '1 vCPU · 0.5 GB · 10G SSD · $4/月' },
  { id: 's-1vcpu-1gb', desc: '1 vCPU · 1 GB · 25G SSD · $6/月' },
  { id: 's-1vcpu-2gb', desc: '1 vCPU · 2 GB · 50G SSD · $12/月' },
  { id: 's-2vcpu-2gb', desc: '2 vCPU · 2 GB · 60G SSD · $18/月' },
  { id: 's-2vcpu-4gb', desc: '2 vCPU · 4 GB · 80G SSD · $24/月' },
];

const doImages = [
  { id: 'ubuntu-24-04-x64', label: 'Ubuntu 24.04 LTS (x64)' },
  { id: 'ubuntu-22-04-x64', label: 'Ubuntu 22.04 LTS (x64)' },
  { id: 'debian-12-x64', label: 'Debian 12 Bookworm (x64)' },
  { id: 'rockylinux-9-x64', label: 'Rocky Linux 9 (x64)' },
  { id: 'almalinux-9-x64', label: 'AlmaLinux 9 (x64)' },
];

function ProviderIcon({ provider, size = 15, className = '' }) {
  const isDo = provider === 'digitalocean';
  return (
    <img
      src={isDo ? '/icons/digitalocean.ico' : '/icons/azure.ico'}
      width={size}
      height={size}
      alt={isDo ? 'DigitalOcean' : 'Microsoft Azure'}
      className={`provider-ico ${className}`.trim()}
      draggable="false"
    />
  );
}

function ProviderBadge({ provider, showLabel = false, size = 15 }) {
  const isDo = provider === 'digitalocean';
  const label = isDo ? 'DigitalOcean' : 'Azure';
  return (
    <span
      className={`provider-chip ${isDo ? 'provider-do' : 'provider-azure'} ${showLabel ? 'with-label' : ''}`.trim()}
      title={isDo ? 'DigitalOcean' : 'Microsoft Azure'}
    >
      <ProviderIcon provider={provider} size={size} />
      {showLabel && <span>{label}</span>}
    </span>
  );
}

function AiTierBadge({ aiTier }) {
  if (!aiTier || !aiTier.label) return null;
  const isHigh = Number(aiTier.tier) >= 1;
  const sourceLabel = aiTier.source === 'quotaTiers'
    ? '官方 QuotaTiers 接口'
    : aiTier.source === 'usages'
      ? 'OpenAI TPM 配额推算'
      : '订阅类型默认初始层';
  const extra = [
    aiTier.rawName ? `原始层级: ${aiTier.rawName}` : '',
    `来源: ${sourceLabel}`,
    aiTier.upgradeStatus === 'Available' && aiTier.nextTierName ? `可升级至 ${aiTier.nextTierName}` : '',
    aiTier.upgradePolicy ? `升级策略: ${aiTier.upgradePolicy}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <span
      className={`ai-tier-badge mono ${isHigh ? 'tier-high' : 'tier-0'}`}
      title={`Azure AI 等级: ${aiTier.label}${extra ? ` (${extra})` : ''}`}
    >
      {aiTier.label}
    </span>
  );
}

const cloudInitPresets = {
  bbr: '#!/bin/bash\nsysctl -w net.core.default_qdisc=fq\nsysctl -w net.ipv4.tcp_congestion_control=bbr\necho "net.core.default_qdisc=fq" >> /etc/sysctl.conf\necho "net.ipv4.tcp_congestion_control=bbr" >> /etc/sysctl.conf\n',
  docker: '#!/bin/bash\nexport DEBIAN_FRONTEND=noninteractive\ncurl -fsSL https://get.docker.com | sh\nsystemctl enable --now docker\n',
  swap2g: '#!/bin/bash\nfallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile\necho "/swapfile none swap sw 0 0" >> /etc/fstab\n',
};

async function copyToClipboard(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeFileStem(name) {
  return String(name || 'ssh-key').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ssh-key';
}

function GenerateSshKeyModal({ onClose, onCreated }) {
  const [name, setName] = useState('');
  const [type, setType] = useState('ed25519');
  const [comment, setComment] = useState('');
  const [savePrivateKey, setSavePrivateKey] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [copiedPub, setCopiedPub] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const generated = await api('/api/ssh-keys/generate', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          type,
          comment: comment.trim() || name.trim(),
          savePrivateKey,
        }),
      });
      setResult(generated);
      if (onCreated) await onCreated(generated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={result ? `密钥对已生成 · ${result.entry.name}` : '生成通用 OpenSSH 密钥对'} eyebrow="SSH KEYPAIR GENERATOR" onClose={onClose}>
      {result ? (
        <>
          <div className="modal-body stack-md">
            <div style={{ padding: 14, borderRadius: 10, background: 'var(--success-bg)', border: '1px solid var(--success-border)', fontSize: 13, color: 'var(--success-text)' }}>
              <strong>✓ 已写入本地 SQLite 密钥簿</strong>（{result.entry.algorithm} · <span className="mono">{result.entry.fingerprint}</span>）
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => downloadTextFile(`${result.filenameBase}.pem`, result.privateKey)}
              >
                <Download size={15} /> 下载私钥 (.pem)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => downloadTextFile(`${result.filenameBase}.pub`, `${result.publicKey}
`)}
              >
                <Download size={15} /> 下载公钥 (.pub)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  copyToClipboard(result.publicKey);
                  setCopiedPub(true);
                  setTimeout(() => setCopiedPub(false), 2000);
                }}
              >
                {copiedPub ? <Check size={15} /> : <Copy size={15} />} {copiedPub ? '已复制公钥' : '复制公钥'}
              </button>
            </div>

            <div>
              <label className="field-label">OpenSSH 公钥（全云厂商通用：阿里云 / 腾讯云 / AWS / GCP / Oracle / 任意 Linux）</label>
              <textarea rows="3" readOnly className="textarea-control mono" value={result.publicKey} />
            </div>

            <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              <div><strong style={{ color: 'var(--text-primary)' }}>跨平台使用说明：</strong></div>
              <div>1. 公钥可直接在新建 Azure 实例时选填，也可粘贴到阿里云、腾讯云、AWS 等任意云厂商的「SSH 密钥对」或写入服务器 <code>~/.ssh/authorized_keys</code>。</div>
              <div>2. 本地终端登录命令：<code>chmod 600 {result.filenameBase}.pem && ssh -i {result.filenameBase}.pem root@服务器IP</code>（亦支持直接导入 Termius / FinalShell / Xshell）。</div>
            </div>
          </div>
          <footer className="modal-foot">
            <button type="button" className="btn btn-primary" onClick={onClose}>完成</button>
          </footer>
        </>
      ) : (
        <form onSubmit={submit}>
          <div className="modal-body stack-md">
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              生成标准 OpenSSH 密钥对，不仅可用于当前 Azure 开机面板，导出的公钥与私钥同样适用于阿里云、腾讯云、AWS、GCP 及所有 Linux 服务器。
            </p>
            <div className="form-grid">
              <div>
                <label className="field-label">密钥名称</label>
                <input className="input-control" required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="如 hk-prod-ed25519" />
              </div>
              <div>
                <label className="field-label">密钥算法</label>
                <select className="select-control" value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="ed25519">Ed25519 (推荐 · 更短更快更安全)</option>
                  <option value="rsa4096">RSA 4096 (兼容老旧系统与旧终端)</option>
                </select>
              </div>
              <div className="col-full">
                <label className="field-label">公钥尾部注释 (可选，留空默认使用密钥名称)</label>
                <input className="input-control mono" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="ops@workstation" />
              </div>
            </div>

            <label style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--accent-subtle)', border: '1px solid var(--accent-soft)', display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
              <input type="checkbox" checked={savePrivateKey} onChange={(e) => setSavePrivateKey(e.target.checked)} style={{ marginTop: 3 }} />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>同步在本地 SQLite 中加密托管私钥 (AES-256-GCM)</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>开启后日后可随时在「SSH 公钥簿」重新导出 .pem 私钥；若取消勾选则私钥仅在本次生成时提供下载。</div>
              </div>
            </label>

            {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
          </div>
          <footer className="modal-foot">
            <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
            <button className="btn btn-primary" disabled={busy || !name.trim()}>
              {busy ? <LoaderCircle className="spin" size={16} /> : <KeyRound size={16} />} 立即生成密钥对
            </button>
          </footer>
        </form>
      )}
    </Modal>
  );
}

function Modal({ title, eyebrow = 'AZURE FLEET', children, onClose, wide = false }) {
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <section className={`modal-panel ${wide ? 'wide' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>{eyebrow}</div>
            <h2 style={{ margin: '2px 0 0', fontSize: 17 }}>{title}</h2>
          </div>
          <button type="button" className="icon-btn-ghost" onClick={onClose}><X size={18} /></button>
        </header>
        {children}
      </section>
    </div>
  );
}

function ConfirmModal({ title, description, confirmLabel = '确认执行', onConfirm, onClose }) {
  return (
    <Modal title={title} eyebrow="SECURITY CONFIRMATION" onClose={onClose}>
      <div className="modal-body">
        <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.6 }}>{description}</p>
      </div>
      <footer className="modal-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className="btn btn-danger" onClick={onConfirm}>{confirmLabel}</button>
      </footer>
    </Modal>
  );
}

function DeleteVmModal({ targets, onClose, onConfirm }) {
  const [cleanupResources, setCleanupResources] = useState(true);
  return (
    <Modal title={`确认删除 ${targets.length} 台虚拟机实例？`} eyebrow="DESTRUCTIVE ACTION" onClose={onClose}>
      <div className="modal-body stack-md">
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>即将从对应云平台永久销毁以下实例：</p>
        <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', maxHeight: 140, overflowY: 'auto' }}>
          {targets.map((t) => (
            <div key={t.id} className="mono" style={{ fontSize: 12, padding: '4px 0', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 7 }}>
              <ProviderIcon provider={t.provider} size={14} />
              <span>{t.name}</span>
              <span style={{ color: 'var(--text-muted)' }}>({t.publicIp || t.privateIp || t.location})</span>
            </div>
          ))}
        </div>
        <label style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--accent-subtle)', border: '1px solid var(--accent-soft)', display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={cleanupResources} onChange={(e) => setCleanupResources(e.target.checked)} style={{ marginTop: 3 }} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>同步清理关联的静态公网 IP、网卡 (NIC) 与托管磁盘</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>防止删机后孤儿磁盘与公网 IP 继续按月产生费用。</div>
          </div>
        </label>
      </div>
      <footer className="modal-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className="btn btn-danger" onClick={() => onConfirm(cleanupResources)}>
          <Trash2 size={15} /> 确认彻底删除
        </button>
      </footer>
    </Modal>
  );
}

function AddNsgRuleModal({ vm, nsgId, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rule, setRule] = useState({ name: 'Allow-Port-443', protocol: 'Tcp', access: 'Allow', source: '*', port: '443', priority: '' });

  const applyPreset = (name, port, protocol = 'Tcp') => setRule((r) => ({ ...r, name, port, protocol }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/vms/nsg-rules', {
        method: 'POST',
        body: JSON.stringify({ target: vm, rule: { ...rule, nsgId } }),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`添加入站防火墙规则 · ${vm.name}`} eyebrow="NSG FIREWALL" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body stack-md">
          <div>
            <div className="field-label">快捷端口预设</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => applyPreset('Allow-SSH-22', '22')}>SSH 22</button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => applyPreset('Allow-HTTP-80', '80')}>HTTP 80</button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => applyPreset('Allow-HTTPS-443', '443')}>HTTPS 443</button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => applyPreset('Allow-RDP-3389', '3389')}>RDP 3389</button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => applyPreset('Allow-App-8080', '8080')}>8080</button>
            </div>
          </div>
          <div className="form-grid">
            <div>
              <label className="field-label">规则名称</label>
              <input className="input-control mono" required value={rule.name} onChange={(e) => setRule({ ...rule, name: e.target.value })} />
            </div>
            <div>
              <label className="field-label">目标端口 (单端口或范围如 8000-8010)</label>
              <input className="input-control mono" required value={rule.port} onChange={(e) => setRule({ ...rule, port: e.target.value })} placeholder="443" />
            </div>
            <div>
              <label className="field-label">协议</label>
              <select className="select-control" value={rule.protocol} onChange={(e) => setRule({ ...rule, protocol: e.target.value })}>
                <option value="Tcp">TCP</option>
                <option value="Udp">UDP</option>
                <option value="*">Any (*)</option>
              </select>
            </div>
            <div>
              <label className="field-label">策略动作</label>
              <select className="select-control" value={rule.access} onChange={(e) => setRule({ ...rule, access: e.target.value })}>
                <option value="Allow">允许 (Allow)</option>
                <option value="Deny">拒绝 (Deny)</option>
              </select>
            </div>
            <div>
              <label className="field-label">允许源地址 CIDR (* 为不限来源)</label>
              <input className="input-control mono" required value={rule.source} onChange={(e) => setRule({ ...rule, source: e.target.value })} placeholder="* 或 203.0.113.5/32" />
            </div>
            <div>
              <label className="field-label">优先级 (100-4096，留空自动分配)</label>
              <input className="input-control mono" type="number" min="100" max="4096" value={rule.priority} onChange={(e) => setRule({ ...rule, priority: e.target.value })} placeholder="自动分配" />
            </div>
          </div>
          {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />} 保存规则
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ImportAccounts({ onClose, onDone }) {
  const [providerTab, setProviderTab] = useState('azure'); // 'azure' | 'digitalocean'
  const [value, setValue] = useState('');
  const [doProxy, setDoProxy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      let payload;
      if (providerTab === 'digitalocean') {
        const trimmed = value.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          const rawParsed = JSON.parse(trimmed);
          const arr = Array.isArray(rawParsed) ? rawParsed : [rawParsed];
          payload = arr.map((item) => ({
            provider: 'digitalocean',
            token: item.token || item.apiToken || item.password,
            name: item.name || item.email || '',
            email: item.email || '',
            proxy: item.proxy || doProxy.trim() || null,
          }));
        } else {
          // Support fast line-by-line paste: either `TOKEN` or `备注名,TOKEN` per line
          const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          payload = lines.map((line) => {
            const commaIdx = line.indexOf(',');
            if (commaIdx > 0) {
              return {
                provider: 'digitalocean',
                name: line.slice(0, commaIdx).trim(),
                token: line.slice(commaIdx + 1).trim(),
                proxy: doProxy.trim() || null,
              };
            }
            return {
              provider: 'digitalocean',
              token: line,
              proxy: doProxy.trim() || null,
            };
          });
        }
      } else {
        payload = JSON.parse(value);
      }
      await api('/api/accounts', { method: 'POST', body: JSON.stringify(payload) });
      await onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="导入云平台 API 凭据" eyebrow="MULTI-CLOUD CREDENTIALS" onClose={onClose}>
      <div className="modal-body stack-md">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div className="seg-group">
            <button type="button" className={`seg-btn ${providerTab === 'azure' ? 'active' : ''}`} onClick={() => { setProviderTab('azure'); setError(''); }}>
              <ProviderIcon provider="azure" size={14} /> Azure 服务主体
            </button>
            <button type="button" className={`seg-btn ${providerTab === 'digitalocean' ? 'active' : ''}`} onClick={() => { setProviderTab('digitalocean'); setError(''); }}>
              <ProviderIcon provider="digitalocean" size={14} /> DigitalOcean API Token
            </button>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>SQLite + AES-256 加密存储</span>
        </div>

        {providerTab === 'azure' ? (
          <>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              粘贴 <code>az ad sp create-for-rbac</code> 输出的单个 JSON 对象或数组，可选填 <code>email</code> 与 <code>proxy</code>（支持 socks5:// 与 socks5h://）。
            </p>
            <div>
              <label className="field-label">Azure 服务主体 JSON</label>
              <textarea
                rows="9"
                autoFocus
                className="textarea-control mono"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={'[\n  {\n    "email": "name@example.com",\n    "appId": "...",\n    "password": "...",\n    "tenant": "...",\n    "proxy": "socks5h://127.0.0.1:1080"\n  }\n]'}
              />
            </div>
          </>
        ) : (
          <>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              支持每行粘贴一个 DigitalOcean Personal Access Token（需具备读写权限），或使用 <code>备注名,Token</code> 格式批量导入，导入时将自动读取账号邮箱与配额上限。
            </p>
            <div>
              <label className="field-label">DigitalOcean API Token（支持多行批量粘贴或 JSON）</label>
              <textarea
                rows="6"
                autoFocus
                className="textarea-control mono"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={'每行一个 Token，或 备注名,Token：\nsgp-prod,粘贴你的_DO_Personal_Access_Token\nus-node,粘贴第二个账号的_Token'}
              />
            </div>
            <div>
              <label className="field-label">账号专属 SOCKS5 代理 (可选，留空继承全局代理)</label>
              <input
                className="input-control mono"
                value={doProxy}
                onChange={(e) => setDoProxy(e.target.value)}
                placeholder="socks5h://user:password@127.0.0.1:1080"
              />
            </div>
          </>
        )}

        {error && <div className="badge badge-danger" style={{ borderRadius: 8, padding: '8px 12px' }}><CircleAlert size={15} /> {error}</div>}
      </div>
      <footer className="modal-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={!value.trim() || busy}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />} 验证并加密保存
        </button>
      </footer>
    </Modal>
  );
}

function CreateVm({ accounts, sshKeys, onOpenGenerateKey, onClose, onDone }) {
  const firstAcc = accounts[0];
  const initialIsDo = firstAcc?.provider === 'digitalocean';
  const [subscriptions, setSubscriptions] = useState([]);
  const [regionCaps, setRegionCaps] = useState([]);
  const [regionCapsLoading, setRegionCapsLoading] = useState(false);
  const [skuList, setSkuList] = useState([]);
  const [skuLoading, setSkuLoading] = useState(false);
  const [skuArchFilter, setSkuArchFilter] = useState('all'); // 'all' | 'available' | 'x64' | 'ARM64'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    accountId: firstAcc?.id || '',
    subscriptionId: initialIsDo ? 'do-default' : '',
    resourceGroup: 'azure-fleet-rg',
    name: '',
    location: initialIsDo ? 'sgp1' : 'eastasia',
    image: initialIsDo ? 'ubuntu-24-04-x64' : 'ubuntu',
    size: initialIsDo ? 's-1vcpu-1gb' : 'Standard_B1s',
    hyperVGenerations: 'V1,V2',
    allowedZone: null,
    spot: false,
    ipv6: true,
    username: initialIsDo ? 'root' : 'azureuser',
    password: '',
    sshPublicKey: sshKeys[0]?.publicKey || '',
    ports: ['22', '443'],
    allowAllPorts: false,
    enableDoFirewall: false,
    enableRoot: true,
    rootPassword: '',
    customData: '',
  });

  const selectedAccount = accounts.find((a) => a.id === form.accountId) || firstAcc;
  const isDo = selectedAccount?.provider === 'digitalocean';
  const regionReqSeqRef = useRef(0);
  const skuReqSeqRef = useRef(0);

  useEffect(() => {
    if (!form.accountId) return;
    let cancelled = false;
    const reqAccountId = form.accountId;
    const targetAcc = accounts.find((a) => a.id === reqAccountId);
    const targetIsDo = targetAcc?.provider === 'digitalocean';
    setError('');
    setSubscriptions([]);
    api(`/api/accounts/${reqAccountId}/subscriptions`)
      .then((rows) => {
        if (cancelled) return;
        setSubscriptions(rows);
        const usable = targetIsDo
          ? rows.filter((s) => !s.state || s.state === 'active' || s.state === 'warning')
          : rows.filter((s) => !s.state || s.state === 'Enabled' || s.state === 'Warned');
        const nextSubId = usable[0]?.id || (targetIsDo && rows.length === 0 ? 'do-default' : '');
        setForm((old) => (
          old.accountId !== reqAccountId
            ? old
            : { ...old, subscriptionId: nextSubId }
        ));
        if (targetIsDo && rows.length > 0 && usable.length === 0) {
          setError(`当前 DigitalOcean 账号状态异常（${rows.map((s) => `${s.name} [${s.state}]`).join('、')}），无法创建实例，请切换其他可用账号`);
        } else if (!targetIsDo && rows.length > 0 && usable.length === 0) {
          setError(`当前账号下的订阅（${rows.map((s) => `${s.name} [${s.state}]`).join('、')}）均处于已禁用状态，无法开机，请切换其他可用账号`);
        } else if (!targetIsDo && rows.length === 0) {
          setError('当前服务主体名下没有任何可见的 Azure 订阅（未授予订阅 Contributor 权限或账号无订阅）');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [form.accountId]);

  const loadRegionCapabilities = async (force = false) => {
    if (!form.accountId || !form.subscriptionId) return;
    const reqId = ++regionReqSeqRef.current;
    const reqAccountId = form.accountId;
    setRegionCapsLoading(true);
    try {
      const caps = await api(`/api/accounts/${reqAccountId}/subscriptions/${form.subscriptionId}/region-capabilities${force ? '?refresh=1' : ''}`);
      if (reqId !== regionReqSeqRef.current) return;
      setRegionCaps(caps);
      setForm((old) => {
        if (old.accountId !== reqAccountId) return old;
        const cur = caps.find((r) => r.id === old.location);
        if (!cur || !cur.available) {
          const firstOk = caps.find((r) => r.available);
          if (firstOk) return { ...old, location: firstOk.id };
        }
        return old;
      });
    } catch {
      if (reqId === regionReqSeqRef.current) setRegionCaps([]);
    } finally {
      if (reqId === regionReqSeqRef.current) setRegionCapsLoading(false);
    }
  };

  useEffect(() => {
    loadRegionCapabilities(false);
  }, [form.accountId, form.subscriptionId]);

  const loadRegionSkus = async (force = false) => {
    if (!form.accountId || !form.subscriptionId || !form.location) return;
    const reqId = ++skuReqSeqRef.current;
    setSkuLoading(true);
    try {
      const res = await api(`/api/accounts/${form.accountId}/subscriptions/${form.subscriptionId}/vm-skus?location=${encodeURIComponent(form.location)}${force ? '&refresh=1' : ''}`);
      if (reqId !== skuReqSeqRef.current) return;
      setSkuList(res.skus || []);
    } catch {
      if (reqId === skuReqSeqRef.current) setSkuList([]);
    } finally {
      if (reqId === skuReqSeqRef.current) setSkuLoading(false);
    }
  };

  useEffect(() => {
    loadRegionSkus(false);
  }, [form.accountId, form.subscriptionId, form.location]);

  const isWindows = !isDo && form.image === 'windows';

  // Compute effective availability per SKU for Azure (Regular/Spot + x64/ARM64) or DigitalOcean (Live Stock + Price)
  const decoratedSkus = useMemo(() => {
    if (!skuList.length) {
      const fallback = isDo ? doSizeCatalog : sizeCatalog;
      return fallback.map((s) => {
        const arch = s.desc.includes('ARM64') ? 'ARM64' : 'x64';
        const winBlocked = isWindows && arch === 'ARM64';
        return {
          name: s.id,
          arch,
          specsLabel: s.desc,
          available: !winBlocked,
          reason: winBlocked ? 'Windows 仅支持 x64' : '',
          freeVcpus: null,
          hyperVGenerations: 'V1,V2',
          allowedZone: null,
        };
      });
    }
    return skuList.map((s) => {
      const winBlocked = isWindows && s.arch === 'ARM64';
      const baseAvail = (!isDo && form.spot) ? s.availableSpot : s.availableRegular;
      const baseReason = (!isDo && form.spot) ? s.reasonSpot : s.reasonRegular;
      const freeVcpus = (!isDo && form.spot) ? s.freeVcpusSpot : s.freeVcpusRegular;
      return {
        ...s,
        specsLabel: s.specsLabel || `${s.vcpus} vCPU · ${s.memoryGb} GB`,
        available: !winBlocked && baseAvail,
        reason: winBlocked ? 'Windows 仅支持 x64' : baseReason,
        freeVcpus,
      };
    });
  }, [skuList, form.spot, isWindows, isDo]);

  // Auto-select first available SKU whenever current selection becomes unavailable
  useEffect(() => {
    if (!decoratedSkus.length) return;
    const currentObj = decoratedSkus.find((s) => s.name === form.size);
    if (!currentObj || !currentObj.available) {
      const firstAvail = decoratedSkus.find((s) => s.available);
      if (firstAvail) {
        setForm((old) => ({
          ...old,
          size: firstAvail.name,
          hyperVGenerations: firstAvail.hyperVGenerations || 'V1,V2',
          allowedZone: firstAvail.allowedZone || null,
        }));
      }
    } else if (currentObj.hyperVGenerations !== form.hyperVGenerations || currentObj.allowedZone !== form.allowedZone) {
      setForm((old) => ({
        ...old,
        hyperVGenerations: currentObj.hyperVGenerations || 'V1,V2',
        allowedZone: currentObj.allowedZone || null,
      }));
    }
  }, [decoratedSkus]);

  const visibleSkus = useMemo(() => decoratedSkus.filter((s) => {
    if (skuArchFilter === 'available') return s.available;
    if (skuArchFilter === 'x64') return s.arch === 'x64';
    if (skuArchFilter === 'ARM64') return s.arch === 'ARM64';
    return true;
  }), [decoratedSkus, skuArchFilter]);

  // Dynamically classify regions by actual openable SKU count (> 0) for current Spot + OS mode
  const decoratedRegions = useMemo(() => regionCaps.map((r) => {
    const regTotal = Number(r.availableRegularCount ?? 0);
    const spotTotal = Number(r.availableSpotCount ?? 0);
    const regX64 = Number(r.availableRegularX64Count ?? regTotal);
    const spotX64 = Number(r.availableSpotX64Count ?? spotTotal);
    const openableCount = form.spot
      ? (isWindows ? spotX64 : spotTotal)
      : (isWindows ? regX64 : regTotal);
    const isRegionAvailable = openableCount > 0;
    let modeReason = '';
    if (!isRegionAvailable) {
      if (form.spot) {
        if (isWindows && spotTotal > 0 && spotX64 === 0) {
          modeReason = '仅余 ARM64 Spot 规格（Windows 仅支持 x64）';
        } else {
          modeReason = r.reasonSpot || r.reason || '0 款 Spot 规格可开（配额为 0 或受限）';
        }
      } else if (isWindows && regTotal > 0 && regX64 === 0) {
        modeReason = '仅余 ARM64 规格（Windows 仅支持 x64）';
      } else if (spotTotal > 0) {
        modeReason = r.reasonRegular || `常规规格 0 款可开（开启 Spot 竞价可开 ${spotTotal} 款）`;
      } else {
        modeReason = r.reasonRegular || r.reason || '0 款规格可开（配额为 0 或受限）';
      }
    }
    const freeVcpusDisplay = form.spot ? (r.freeSpotVcpus ?? r.freeRegionalVcpus) : r.freeRegionalVcpus;
    return {
      ...r,
      openableCount,
      isRegionAvailable,
      modeReason,
      freeVcpusDisplay,
    };
  }), [regionCaps, form.spot, isWindows]);

  useEffect(() => {
    if (!decoratedRegions.length) return;
    const cur = decoratedRegions.find((r) => r.id === form.location);
    if (!cur || !cur.isRegionAvailable) {
      const firstAvail = decoratedRegions.find((r) => r.isRegionAvailable);
      if (firstAvail) {
        setForm((old) => ({ ...old, location: firstAvail.id }));
      }
    }
  }, [decoratedRegions, form.location]);

  const availableRegions = decoratedRegions.filter((r) => r.isRegionAvailable);
  const unavailableRegions = decoratedRegions.filter((r) => !r.isRegionAvailable);
  const availableSkuCount = decoratedSkus.filter((s) => s.available).length;

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const handleAccountChange = (e) => {
    const nextId = e.target.value;
    const nextAcc = accounts.find((a) => a.id === nextId);
    const nextIsDo = nextAcc?.provider === 'digitalocean';
    regionReqSeqRef.current += 1;
    skuReqSeqRef.current += 1;
    setRegionCapsLoading(false);
    setSkuLoading(false);
    setError('');
    setRegionCaps([]);
    setSkuList([]);
    setSkuArchFilter('all');
    setForm((old) => ({
      ...old,
      accountId: nextId,
      subscriptionId: nextIsDo ? 'do-default' : '',
      location: nextIsDo ? 'sgp1' : 'eastasia',
      image: nextIsDo ? 'ubuntu-24-04-x64' : 'ubuntu',
      size: nextIsDo ? 's-1vcpu-1gb' : 'Standard_B1s',
      spot: false,
      username: nextIsDo ? 'root' : 'azureuser',
      enableRoot: true,
      enableDoFirewall: false,
      ports: ['22', '443'],
    }));
  };

  const updateImage = (e) => {
    const nextImg = e.target.value;
    setForm((old) => ({
      ...old,
      image: nextImg,
      enableRoot: nextImg !== 'windows',
      rootPassword: nextImg === 'windows' ? '' : old.rootPassword,
      ports: nextImg === 'windows' ? ['3389'] : ['22', '443'],
    }));
  };

  const togglePort = (port) => {
    setForm((old) => {
      const exists = old.ports.includes(port);
      return { ...old, ports: exists ? old.ports.filter((p) => p !== port) : [...old.ports, port] };
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/vms', { method: 'POST', body: JSON.stringify(form) });
      onDone(`${isDo ? 'DigitalOcean Droplet' : 'Azure 虚拟机'} ${result.name} 已创建（IP: ${result.publicIp}）${result.rootEnabled ? '，已自动配置 root 密码登录' : ''}${result.spot ? ' [Spot 竞价]' : ''}`);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={(
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <ProviderIcon provider={isDo ? 'digitalocean' : 'azure'} size={18} />
          <span>{isDo ? '创建 DigitalOcean Droplet 实例' : '创建 Azure 虚拟机实例'}</span>
        </span>
      )}
      eyebrow={isDo ? 'DIGITALOCEAN DROPLET' : 'AZURE COMPUTE'}
      onClose={onClose}
      wide
    >
      <form onSubmit={submit}>
        <div className="modal-body form-grid">
          <div>
            <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ProviderIcon provider={isDo ? 'digitalocean' : 'azure'} size={14} />
              <span>目标云账号 (支持 Azure 与 DigitalOcean)</span>
            </label>
            <select className="select-control" value={form.accountId} onChange={handleAccountChange}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  [{a.provider === 'digitalocean' ? 'DO' : 'Azure'}] {a.email || a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">{isDo ? '账户配额状态' : '目标订阅'}</label>
            <select className="select-control" required value={form.subscriptionId} onChange={update('subscriptionId')} disabled={isDo}>
              {(!isDo || (subscriptions.length > 0 && !form.subscriptionId)) && <option value="">{isDo ? '账号状态受限' : '选择订阅'}</option>}
              {subscriptions.map((s) => {
                const disabledSub = isDo
                  ? (Boolean(s.state) && s.state !== 'active' && s.state !== 'warning')
                  : (Boolean(s.state) && s.state !== 'Enabled' && s.state !== 'Warned');
                return (
                  <option key={s.id} value={s.id} disabled={disabledSub}>
                    {disabledSub ? `[已禁用 · ${s.state}] ${s.name}` : s.name}
                  </option>
                );
              })}
              {isDo && !subscriptions.length && <option value="do-default">正在读取 DigitalOcean 配额…</option>}
            </select>
          </div>
          <div className={isDo ? 'col-full' : ''}>
            <label className="field-label">{isDo ? 'Droplet 主机名 (支持字母、数字、点或连字符)' : '虚拟机名称'}</label>
            <input className="input-control mono" required pattern={isDo ? '[a-zA-Z0-9.\\-]{1,64}' : '[a-zA-Z0-9\\-]{1,64}'} value={form.name} onChange={update('name')} placeholder={isDo ? 'sgp-node-01' : 'hk-node-01'} />
          </div>
          {!isDo && (
            <div>
              <label className="field-label">资源组</label>
              <input className="input-control mono" required value={form.resourceGroup} onChange={update('resourceGroup')} />
            </div>
          )}

          {/* 智能区分可用与不可用的部署区域选择器 */}
          <div className="col-full">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <label className="field-label" style={{ margin: 0 }}>
                部署区域 {regionCapsLoading ? '· 正在实时预检各区域可用性与配额…' : regionCaps.length > 0 ? `· ${availableRegions.length} 个可用 / ${unavailableRegions.length} 个受限` : ''}
              </label>
              <button
                type="button"
                className="text-link"
                style={{ fontSize: 12 }}
                disabled={regionCapsLoading}
                onClick={() => { loadRegionCapabilities(true); loadRegionSkus(true); }}
              >
                {regionCapsLoading ? '检测中…' : '重新检测区域与配额'}
              </button>
            </div>
            <select className="select-control" value={form.location} onChange={update('location')}>
              {regionCaps.length > 0 ? (
                <>
                  {availableRegions.length > 0 && (
                    <optgroup label={`✓ 可用区域 (${availableRegions.length})`}>
                      {availableRegions.map((r) => (
                        <option key={r.id} value={r.id}>
                          ✓ {r.label} — {isDo ? `可再开 ${r.freeVcpusDisplay ?? "?"} 台` : `余 ${r.freeVcpusDisplay ?? "?"} vCPU`} · {r.openableCount} 款规格可开
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {unavailableRegions.length > 0 && (
                    <optgroup label={`✕ 不可用 / 受限区域 (${unavailableRegions.length})`}>
                      {unavailableRegions.map((r) => (
                        <option key={r.id} value={r.id} disabled>
                          ✕ {r.label} — {r.modeReason || '0 款规格可开'}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </>
              ) : (
                (isDo ? doRegions : regions).map((r) => <option key={r} value={r}>{r}</option>)
              )}
            </select>
          </div>

          {/* 可视化实例规格选择器（明确标注可用/不可用与原因） */}
          <div className="col-full">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
              <label className="field-label" style={{ margin: 0 }}>
                实例规格 {skuLoading ? '· 正在核查区域配额与限制…' : `· 当前可用 ${availableSkuCount} / ${decoratedSkus.length} 款`}
              </label>
              <div className="seg-group">
                <button type="button" className={`seg-btn ${skuArchFilter === 'all' ? 'active' : ''}`} onClick={() => setSkuArchFilter('all')}>全部</button>
                <button type="button" className={`seg-btn ${skuArchFilter === 'available' ? 'active' : ''}`} onClick={() => setSkuArchFilter('available')}>仅看可用 ({availableSkuCount})</button>
                <button type="button" className={`seg-btn ${skuArchFilter === 'x64' ? 'active' : ''}`} onClick={() => setSkuArchFilter('x64')}>x64</button>
                <button type="button" className={`seg-btn ${skuArchFilter === 'ARM64' ? 'active' : ''}`} onClick={() => setSkuArchFilter('ARM64')}>ARM64</button>
              </div>
            </div>

            {skuLoading && !skuList.length ? (
              <div className="surface-card" style={{ padding: 22, textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                <LoaderCircle className="spin" size={16} /> 正在同步订阅在 {form.location} 的可用规格与剩余 vCPU 配额…
              </div>
            ) : (
              <div className="sku-picker-grid">
                {visibleSkus.map((s) => {
                  const isSelected = form.size === s.name;
                  return (
                    <button
                      key={s.name}
                      type="button"
                      disabled={!s.available}
                      className={`sku-option ${isSelected ? 'selected' : ''}`}
                      onClick={() => setForm({
                        ...form,
                        size: s.name,
                        hyperVGenerations: s.hyperVGenerations || 'V1,V2',
                        allowedZone: s.allowedZone || null,
                      })}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%' }}>
                        <span className="mono" style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{s.name}</span>
                        <span className={`badge ${s.arch === 'ARM64' ? 'badge-info' : 'badge-stopped'}`} style={{ padding: '1px 7px', fontSize: 11 }}>{s.arch}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%', fontSize: 12 }}>
                        <span style={{ color: 'var(--text-muted)' }}>{s.specsLabel}</span>
                        {s.available ? (
                          <span style={{ color: 'var(--success-text)', fontWeight: 600 }}>
                            ✓ {isDo ? '有库存' : `可用${s.freeVcpus != null ? ` (余 ${s.freeVcpus} 核)` : ''}`}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--danger-text)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={s.reason}>
                            ✕ {s.reason || '不可用'}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <label className="field-label">系统镜像</label>
            {isDo ? (
              <select className="select-control" value={form.image} onChange={update('image')}>
                {doImages.map((img) => <option key={img.id} value={img.id}>{img.label}</option>)}
              </select>
            ) : (
              <select className="select-control" value={form.image} onChange={updateImage}>
                <option value="ubuntu">Ubuntu 24.04 LTS (自动适配 x64/ARM64)</option>
                <option value="debian">Debian 12 (自动适配 x64/ARM64)</option>
                <option value="windows">Windows Server 2022 (仅 x64)</option>
              </select>
            )}
          </div>

          {isDo ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>免费开启公网 IPv6 双栈网络</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>同时分配公网 IPv4 与原生 IPv6 地址，自动开启监控 Agent</div>
              </div>
              <button type="button" className={`switch-btn ${form.ipv6 ? 'on' : ''}`} onClick={() => setForm({ ...form, ipv6: !form.ipv6 })}><span /></button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>启用 Spot 抢占式竞价实例</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>计算单价低至 1~2 折，适合测试或无状态节点</div>
              </div>
              <button type="button" className={`switch-btn ${form.spot ? 'on' : ''}`} onClick={() => setForm({ ...form, spot: !form.spot })}><span /></button>
            </div>
          )}

          <div>
            <label className="field-label">{isDo ? '默认登录用户 (DO 原生即为 root)' : '管理员用户名'}</label>
            <input className="input-control mono" required value={isDo ? 'root' : form.username} disabled={isDo} onChange={update('username')} />
          </div>
          <div>
            <label className="field-label">
              {isDo
                ? `root 登录密码 ${form.sshPublicKey.trim() ? '(已填公钥可留空，填写则同时开启密码登录)' : '(至少 8 位)'}`
                : `管理员密码 ${!isWindows && form.sshPublicKey.trim() && !form.enableRoot ? '(可选)' : '(至少 12 位)'}`}
            </label>
            <input
              className="input-control mono"
              required={isDo ? !form.sshPublicKey.trim() : (isWindows || !form.sshPublicKey.trim() || (form.enableRoot && !form.rootPassword.trim()))}
              minLength={isDo ? '8' : '12'}
              type="password"
              value={form.password}
              onChange={update('password')}
              placeholder={isDo ? '设置 root 密码（若仅用 SSH 公钥可留空）' : '输入至少 12 位复杂密码'}
            />
          </div>

          {/* 仅 Azure Linux 需要开通 root 密码登录开关（DO 原生默认就是 root） */}
          {!isDo && !isWindows && (
            <div className="col-full surface-card" style={{ padding: 14, background: 'var(--accent-subtle)', borderColor: 'var(--accent-soft)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>创建后默认开通 root 密码登录 (SSH PermitRootLogin)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>已默认开启：预配完成后自动修改 sshd_config 并重启 SSH 服务</div>
                </div>
                <button
                  type="button"
                  className={`switch-btn ${form.enableRoot ? 'on' : ''}`}
                  onClick={() => setForm({ ...form, enableRoot: !form.enableRoot })}
                >
                  <span />
                </button>
              </div>
              {form.enableRoot && (
                <div style={{ marginTop: 10 }}>
                  <label className="field-label">独立 root 密码（留空则默认直接复用上方管理员密码）</label>
                  <input
                    className="input-control mono"
                    minLength="12"
                    maxLength="72"
                    type="password"
                    value={form.rootPassword}
                    onChange={update('rootPassword')}
                    placeholder="留空即与管理员密码一致；也可单独指定至少 12 位 root 密码"
                  />
                </div>
              )}
            </div>
          )}

          {/* SSH 公钥簿选择 */}
          {!isWindows && (
            <div className="col-full">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <label className="field-label" style={{ margin: 0 }}>SSH 公钥 (可选，可从公钥簿选填或现场生成)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {sshKeys.length > 0 && (
                    <select
                      className="select-control"
                      style={{ width: 'auto', padding: '4px 10px', fontSize: 12 }}
                      onChange={(e) => setForm({ ...form, sshPublicKey: e.target.value })}
                      value={form.sshPublicKey}
                    >
                      <option value="">-- 不使用公钥 / 手动粘贴 --</option>
                      {sshKeys.map((k) => <option key={k.id} value={k.publicKey}>{k.name} ({k.algorithm || 'SSH'})</option>)}
                    </select>
                  )}
                  {onOpenGenerateKey && (
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => onOpenGenerateKey((generated) => setForm((old) => ({ ...old, sshPublicKey: generated.publicKey })))}
                    >
                      <KeyRound size={13} /> 生成新密钥对
                    </button>
                  )}
                </div>
              </div>
              <input
                className="input-control mono"
                value={form.sshPublicKey}
                onChange={update('sshPublicKey')}
                placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... (留空仅用密码)"
              />
            </div>
          )}

          {/* 防火墙策略：DO 原生默认全端口放通（无需挂防火墙），Azure 默认 NSG 按需放行 */}
          {isDo ? (
            <div className="col-full surface-card" style={{ padding: 14, background: 'var(--bg-subtle)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>附加 DigitalOcean 云防火墙限制入站端口 (可选)</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {form.enableDoFirewall
                      ? '已开启：将自动创建 Cloud Firewall 并仅放行下方勾选端口'
                      : '当前关闭：保持 DigitalOcean 原生默认行为（不挂载防火墙，全部端口默认畅通）'}
                  </div>
                </div>
                <button
                  type="button"
                  className={`switch-btn ${form.enableDoFirewall ? 'on' : ''}`}
                  onClick={() => setForm({ ...form, enableDoFirewall: !form.enableDoFirewall })}
                >
                  <span />
                </button>
              </div>
              {form.enableDoFirewall && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-base)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['22', '80', '443', '8080'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`btn btn-sm ${form.ports.includes(p) ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => togglePort(p)}
                    >
                      {form.ports.includes(p) ? '✓ ' : '+ '}{p}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="col-full surface-card" style={{ padding: 14, background: 'var(--bg-subtle)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>网络安全组 (NSG) 放行端口</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>创建后也可随时在实例详情页动态增删端口</div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['22', '80', '443', '3389', '8080'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={form.allowAllPorts}
                      className={`btn btn-sm ${form.ports.includes(p) && !form.allowAllPorts ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => togglePort(p)}
                    >
                      {form.ports.includes(p) && !form.allowAllPorts ? '✓ ' : '+ '}{p}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-base)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ fontSize: 12, color: form.allowAllPorts ? 'var(--danger-text)' : 'var(--text-muted)' }}>
                  放行全部入站端口 (Any / Any / *) {form.allowAllPorts ? '— 已开启全端口暴露' : ''}
                </div>
                <button type="button" className={`switch-btn ${form.allowAllPorts ? 'on' : ''}`} onClick={() => setForm({ ...form, allowAllPorts: !form.allowAllPorts })}><span /></button>
              </div>
            </div>
          )}

          {/* Cloud-init 开机脚本模板 */}
          {!isWindows && (
            <div className="col-full">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <label className="field-label" style={{ margin: 0 }}>Cloud-init 开机初始化脚本 (可选)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm({ ...form, customData: cloudInitPresets.bbr })}>填入 BBR 加速</button>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm({ ...form, customData: cloudInitPresets.docker })}>安装 Docker</button>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm({ ...form, customData: cloudInitPresets.swap2g })}>2GB Swap</button>
                  {form.customData && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm({ ...form, customData: '' })}>清空</button>}
                </div>
              </div>
              <textarea
                rows="4"
                className="textarea-control mono"
                value={form.customData}
                onChange={update('customData')}
                placeholder="#!/bin/bash 或 #cloud-config，实例首次启动时自动以 root 权限执行"
              />
            </div>
          )}

          {error && <div className="col-full badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy || !form.subscriptionId || (skuList.length > 0 && availableSkuCount === 0)}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <Plus size={16} />}
            {busy ? '正在编排并配置实例…' : '开始创建'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ProxySettings({ account, onClose, onDone }) {
  const [proxy, setProxy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/accounts/${account.id}/proxy`, { method: 'PATCH', body: JSON.stringify({ proxy }) });
      await onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`账号代理设置 · ${account.email || account.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body stack-md">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            <code>socks5h://</code> 由代理端解析域名；留空保存将清除独立代理并继承全局设置。
          </p>
          <div>
            <label className="field-label">SOCKS5 代理地址</label>
            <input className="input-control mono" autoFocus value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" />
          </div>
          {account.proxy && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>当前配置：<code>{account.proxy}</code></div>}
          {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} 测试并保存
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function AccountProfile({ account, onClose, onDone }) {
  const [name, setName] = useState(account.name || '');
  const [email, setEmail] = useState(account.email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/accounts/${account.id}/profile`, { method: 'PATCH', body: JSON.stringify({ name, email }) });
      await onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="编辑账号备注与邮箱" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body stack-md">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>支持自定义简短备注名（如「韩国学生号-01」「新加坡主力」）便于多账号检索区分。</p>
          <div>
            <label className="field-label">显示备注名称</label>
            <input className="input-control" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="如：主力学生号-01 或直接填邮箱" />
          </div>
          <div>
            <label className="field-label">关联邮箱 (可选)</label>
            <input className="input-control" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ops@example.com" />
          </div>
          {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} 保存</button>
        </footer>
      </form>
    </Modal>
  );
}

function BatchAccountProxyModal({ targets, onClose, onDone }) {
  const [proxy, setProxy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/accounts/batch-proxy', {
        method: 'POST',
        body: JSON.stringify({ ids: targets.map((a) => a.id), proxy }),
      });
      await onDone(proxy ? `已为 ${targets.length} 个账号配置独立代理` : `已将 ${targets.length} 个账号恢复为全局默认代理`);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`批量设置代理 · 已选 ${targets.length} 个账号`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body stack-md">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            输入 <code>socks5://</code> 或 <code>socks5h://</code> 代理地址统一绑定到所选账号；留空直接保存则批量清除独立代理并恢复继承全局设置。
          </p>
          <div>
            <label className="field-label">SOCKS5 代理地址（留空则恢复全局默认）</label>
            <input className="input-control mono" autoFocus value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" />
          </div>
          {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
        </div>
        <footer className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} {proxy.trim() ? '测试连通性并批量应用' : '批量恢复全局默认'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function SubscriptionPage({ context, onBack }) {
  const isDoSub = context.account?.provider === 'digitalocean';
  const [detail, setDetail] = useState(null);
  const [cost, setCost] = useState(null);
  const [costError, setCostError] = useState('');
  const [costLoading, setCostLoading] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [location, setLocation] = useState(isDoSub ? 'sgp1' : 'eastasia');
  const [quotas, setQuotas] = useState([]);
  const [quotaQueried, setQuotaQueried] = useState(false);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState('');
  const [quotaSearch, setQuotaSearch] = useState('');
  const [quotaOnlyUsed, setQuotaOnlyUsed] = useState(false);

  const base = `/api/accounts/${context.account.id}/subscriptions/${context.subscription.id}`;
  useEffect(() => {
    setLoading(true);
    setCostLoading(true);
    api(base).then(setDetail).catch((err) => setError(err.message)).finally(() => setLoading(false));
    api(`${base}/cost`).then(setCost).catch((err) => setCostError(err.message)).finally(() => setCostLoading(false));
  }, [base]);

  const loadQuotas = async (forceRefresh = false, targetLocation = location) => {
    setQuotaLoading(true);
    setQuotaError('');
    try {
      const rows = await api(`${base}/quotas?location=${encodeURIComponent(targetLocation)}${forceRefresh ? '&refresh=1' : ''}`);
      setQuotas(Array.isArray(rows) ? rows : []);
      setQuotaQueried(true);
    } catch (err) {
      setQuotaError(err.message);
      setQuotas([]);
      setQuotaQueried(true);
    } finally {
      setQuotaLoading(false);
    }
  };

  useEffect(() => {
    loadQuotas(false, location);
  }, [base, location]);

  const money = (v) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: cost?.currency || 'USD', maximumFractionDigits: 2 }).format(v || 0);
  const visibleQuotas = useMemo(
    () => quotas.filter((q) => (!quotaOnlyUsed || q.current > 0) && q.name.toLowerCase().includes(quotaSearch.toLowerCase())),
    [quotas, quotaOnlyUsed, quotaSearch]
  );

  return (
    <div className="stack-lg">
      <div><button type="button" className="btn btn-sm btn-secondary" onClick={onBack}><ArrowLeft size={15} />返回账号与订阅</button></div>
      {loading && !detail ? (
        <div className="surface-card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}><LoaderCircle className="spin" /> 正在读取订阅详情…</div>
      ) : error ? (
        <div className="badge badge-danger" style={{ padding: 14, borderRadius: 10 }}><CircleAlert size={17} /> {error}</div>
      ) : detail && (
        <>
          <div className="surface-card" style={{ padding: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div className="provider-hero-tile"><ProviderIcon provider={context.account?.provider} size={24} /></div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <h2 style={{ margin: 0, fontSize: 19 }}>{detail.name}</h2>
                  {detail.aiTier && <AiTierBadge aiTier={detail.aiTier} />}
                  <span className={`badge ${detail.state === 'Enabled' || detail.state === 'active' ? 'badge-running' : (detail.state === 'Warned' || detail.state === 'warning' ? 'badge-warn' : 'badge-danger')}`}><span className="badge-dot" />{detail.state === 'Disabled' ? '已禁用 (Disabled)' : detail.state}</span>
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{context.account.email || context.account.name} · {detail.id}</div>
              </div>
            </div>
          </div>

          <div className="kpi-grid">
            <div className="surface-card kpi-card"><div className="kpi-label">资源总数</div><div className="kpi-value tabular">{detail.resourceCount}</div></div>
            <div className="surface-card kpi-card"><div className="kpi-label">资源组数</div><div className="kpi-value tabular">{detail.resourceGroupCount}</div></div>
            <div className="surface-card kpi-card"><div className="kpi-label">额度类型</div><div style={{ fontWeight: 600, fontSize: 15, marginTop: 8 }}>{detail.quotaId || '未返回'}</div></div>
            <div className="surface-card kpi-card"><div className="kpi-label">消费限制</div><div style={{ fontWeight: 600, fontSize: 15, marginTop: 8 }}>{detail.spendingLimit || '未设置'}</div></div>
          </div>

          <div className="two-col-grid">
            <section className="surface-card" style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><DollarSign size={17} /> 本月费用与预测</h3>
              {costLoading ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}><LoaderCircle className="spin" size={16} /> 正在查询 Cost Management…</div>
              ) : cost ? (
                <div className="stack-md">
                  <div className="two-col-grid">
                    <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>本月累计</div>
                      <div className="tabular" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{money(cost.actual)}</div>
                    </div>
                    <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>月底预估</div>
                      <div className="tabular" style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: 'var(--accent)' }}>{money(cost.estimated)}</div>
                    </div>
                  </div>
                  <div className="stack-md">
                    {cost.breakdown.slice(0, 6).map((item) => (
                      <div key={item.type} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.type}</span>
                        <strong className="tabular">{money(item.cost)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ color: 'var(--warn-text)', fontSize: 13 }}>{costError || '需要授予 Cost Management Reader 权限'}</div>
              )}
            </section>

            <section className="surface-card" style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 16px', fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><BarChart3 size={17} /> 资源类型分布</h3>
              <div className="stack-md">
                {detail.resourceTypes.length ? detail.resourceTypes.slice(0, 8).map((item) => (
                  <div key={item.type} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 13 }}>
                    <span className="mono" style={{ fontSize: 12 }}>{item.type.replace('Microsoft.', '')}</span>
                    <strong className="tabular">{item.count}</strong>
                  </div>
                )) : <div style={{ color: 'var(--text-muted)' }}>当前订阅暂无资源</div>}
              </div>
            </section>
          </div>

          <section className="surface-card" style={{ overflow: 'hidden' }}>
            <div style={{ padding: 20, borderBottom: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 15 }}>区域 Compute 与 Network 配额查询</h3>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>按区域实时查询 vCPU 系列上限与当前占用</div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <select className="select-control" style={{ width: 160 }} value={location} onChange={(e) => setLocation(e.target.value)}>
                  {(isDoSub ? doRegions : regions).map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <button type="button" className="btn btn-primary" onClick={() => loadQuotas(true, location)} disabled={quotaLoading}>
                  {quotaLoading ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />} {quotaLoading ? '正在查询激活…' : '强制刷新配额'}
                </button>
                {quotas.length > 0 && (
                  <>
                    <input className="input-control" style={{ width: 170 }} value={quotaSearch} onChange={(e) => setQuotaSearch(e.target.value)} placeholder="筛选配额名称…" />
                    <button type="button" className={`btn btn-sm ${quotaOnlyUsed ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setQuotaOnlyUsed(!quotaOnlyUsed)}>仅看已使用</button>
                  </>
                )}
              </div>
            </div>
            {quotaLoading && !quotas.length ? (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                <LoaderCircle className="spin" size={16} /> 正在向 Azure 查询 {location} 区域配额（新订阅首次查询会自动激活计算与网络提供程序，约需 10~30 秒）…
              </div>
            ) : quotaError ? (
              <div style={{ padding: 20, color: 'var(--warn-text)', background: 'var(--warn-bg)', fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span><CircleAlert size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />{quotaError}</span>
                <button type="button" className="btn btn-sm btn-secondary" onClick={() => loadQuotas(true, location)}>重试查询</button>
              </div>
            ) : quotas.length > 0 ? (
              <div className="table-scroll">
                <table className="fleet-table">
                  <thead><tr><th>配额名称</th><th>提供程序</th><th>已使用</th><th>上限</th><th>使用率</th></tr></thead>
                  <tbody>
                    {visibleQuotas.length === 0 ? (
                      <tr><td colSpan="5" style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>当前筛选条件下无匹配项（共读取到 {quotas.length} 项配额）</td></tr>
                    ) : visibleQuotas.map((q) => {
                      const pct = q.limit ? Math.min(100, (q.current / q.limit) * 100) : 0;
                      return (
                        <tr key={`${q.provider}-${q.key}`}>
                          <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{q.name}</td>
                          <td><span className="badge badge-stopped">{q.provider}</span></td>
                          <td className="mono">{q.current}</td>
                          <td className="mono">{q.limit}</td>
                          <td style={{ minWidth: 180 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <div className="meter-track" style={{ flex: 1 }}>
                                <div className="meter-fill" style={{ width: `${pct}%`, background: pct > 80 ? '#ef4444' : 'var(--accent)' }} />
                              </div>
                              <span className="mono" style={{ fontSize: 12 }}>{pct.toFixed(0)}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : quotaQueried ? (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                Azure 在区域 <code>{location}</code> 返回了 0 项配额数据（常见于学生/免费试用订阅未开放该区域，或资源提供程序刚完成注册）。请尝试切换至 <code>japaneast</code>、<code>southeastasia</code> 或 <code>eastus</code> 后点击「强制刷新配额」。
              </div>
            ) : (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>选择区域以读取实时配额水位</div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function LoginGate({ onSuccess }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lock-screen">
      <div className="surface-card lock-card stack-md">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="brand-logo"><Lock size={19} /></div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>Azure Fleet 访问锁定</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>请输入面板保护密码以解锁控制台</div>
          </div>
        </div>
        <form onSubmit={submit} className="stack-md">
          <div>
            <label className="field-label">面板密码</label>
            <input type="password" required autoFocus className="input-control mono" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入面板登录密码" />
          </div>
          {error && <div className="badge badge-danger" style={{ padding: '8px 12px', borderRadius: 8 }}><CircleAlert size={15} /> {error}</div>}
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={16} /> : <ShieldCheck size={16} />} 解锁进入
          </button>
        </form>
      </div>
    </div>
  );
}

function App() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('azure-fleet-theme') || 'light'; } catch { return 'light'; }
  });
  const [authState, setAuthState] = useState({ checking: true, enabled: false, authenticated: true, source: null });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activePage, setActivePage] = useState('overview');
  const [accounts, setAccounts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('azure-fleet-accounts-snap') || '[]'); } catch { return []; }
  });
  const [vms, setVms] = useState(() => {
    try { return JSON.parse(localStorage.getItem('azure-fleet-vms-snap') || '[]'); } catch { return []; }
  });
  const [sshKeys, setSshKeys] = useState([]);
  const [errors, setErrors] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [regionFilter, setRegionFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [loading, setLoading] = useState(() => {
    try { return !JSON.parse(localStorage.getItem('azure-fleet-vms-snap') || '[]').length; } catch { return true; }
  });
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState(null);
  const [menu, setMenu] = useState(null);
  const [settings, setSettings] = useState({ proxy: null, source: null, alerts: {} });
  const [globalProxyInput, setGlobalProxyInput] = useState('');
  const [panelPwdInput, setPanelPwdInput] = useState('');
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyValue, setNewKeyValue] = useState('');
  const [alertForm, setAlertForm] = useState({ enabled: false, webhookUrl: '', budgetThresholdUsd: 50, intervalMinutes: 60 });
  const [cacheInfo, setCacheInfo] = useState({ validCount: 0, totalCount: 0 });

  // VM Detail & Ops state
  const [vmDetail, setVmDetail] = useState(null);
  const [vmMetrics, setVmMetrics] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [rotatingIpId, setRotatingIpId] = useState(null);
  const [opsTab, setOpsTab] = useState('command');
  const [cmdScript, setCmdScript] = useState('uname -a && uptime && df -h /');
  const [cmdBusy, setCmdBusy] = useState(false);
  const [cmdOutput, setCmdOutput] = useState('');
  const [rescueUser, setRescueUser] = useState('root');
  const [rescuePwd, setRescuePwd] = useState('');

  const [accountOverviews, setAccountOverviews] = useState(() => {
    try { return JSON.parse(localStorage.getItem('azure-fleet-overviews-snap') || '{}'); } catch { return {}; }
  });
  const [accountCosts, setAccountCosts] = useState({});
  const [accountsRefreshing, setAccountsRefreshing] = useState(false);
  const [costBatchBusy, setCostBatchBusy] = useState(false);
  const [accountViewMode, setAccountViewMode] = useState(() => {
    try { return localStorage.getItem('azure-fleet-accounts-view') || 'list'; } catch { return 'list'; }
  });
  const [accountSearch, setAccountSearch] = useState('');
  const [accountProviderFilter, setAccountProviderFilter] = useState('all');
  const [accountHealthFilter, setAccountHealthFilter] = useState('all');
  const [accountQuotaFilter, setAccountQuotaFilter] = useState('all');
  const [accountProxyFilter, setAccountProxyFilter] = useState('all');
  const [accountSort, setAccountSort] = useState('default');
  const [selectedAccounts, setSelectedAccounts] = useState(new Set());
  const [subscriptionContext, setSubscriptionContext] = useState(null);

  useEffect(() => {
    try { localStorage.setItem('azure-fleet-accounts-view', accountViewMode); } catch {}
  }, [accountViewMode]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('azure-fleet-theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    onAuthRequiredCallback = () => setAuthState((s) => ({ ...s, enabled: true, authenticated: false }));
    return () => { onAuthRequiredCallback = null; };
  }, []);

  const [keyGenCallback, setKeyGenCallback] = useState(null);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4400);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!menu) return undefined;
    const closeMenu = () => setMenu(null);
    const onKeyDown = (e) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  const toggleVmRowMenu = (e, vm) => {
    e.stopPropagation();
    if (menu?.vm?.id === vm.id) {
      setMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const estimatedHeight = 240;
    const openUpward = window.innerHeight - rect.bottom < estimatedHeight && rect.top > estimatedHeight;
    setMenu({
      vm,
      right: Math.max(12, window.innerWidth - rect.right),
      ...(openUpward
        ? { bottom: window.innerHeight - rect.top + 6, top: 'auto' }
        : { top: rect.bottom + 6, bottom: 'auto' }),
    });
  };

  const loadAccounts = async (force = false) => {
    setAccountsRefreshing(true);
    try {
      const rows = await api('/api/accounts');
      setAccounts(rows);
      try { localStorage.setItem('azure-fleet-accounts-snap', JSON.stringify(rows)); } catch {}
      setSelectedAccounts((prev) => new Set([...prev].filter((id) => rows.some((r) => r.id === id))));

      const collected = {};
      let cursor = 0;
      const concurrency = 5;
      const workers = Array.from({ length: Math.min(concurrency, rows.length) }, async () => {
        while (cursor < rows.length) {
          const idx = cursor;
          cursor += 1;
          const acc = rows[idx];
          try {
            const val = await api(`/api/accounts/${acc.id}/overview${force ? '?refresh=1' : ''}`);
            collected[acc.id] = val;
          } catch (err) {
            collected[acc.id] = { ...acc, status: 'error', accountStatus: '连接异常', error: err.message, subscriptions: [] };
          }
          setAccountOverviews((prev) => ({ ...prev, [acc.id]: collected[acc.id] }));
        }
      });
      await Promise.all(workers);

      setAccountOverviews((prev) => {
        const clean = {};
        rows.forEach((r) => { if (collected[r.id] || prev[r.id]) clean[r.id] = collected[r.id] || prev[r.id]; });
        try { localStorage.setItem('azure-fleet-overviews-snap', JSON.stringify(clean)); } catch {}
        return clean;
      });
      setAccounts((cur) => {
        const next = cur.map((acc) => (collected[acc.id]?.email ? { ...acc, name: collected[acc.id].name || acc.name, email: collected[acc.id].email } : acc));
        try { localStorage.setItem('azure-fleet-accounts-snap', JSON.stringify(next)); } catch {}
        return next;
      });
      if (force) setToast({ type: 'success', message: `已刷新全部 ${rows.length} 个云账号状态` });
    } finally {
      setAccountsRefreshing(false);
    }
  };

  const loadAccountCost = async (account) => {
    setAccountCosts((cur) => ({ ...cur, [account.id]: { loading: true } }));
    try {
      const value = await api(`/api/accounts/${account.id}/cost`);
      setAccountCosts((cur) => ({ ...cur, [account.id]: value }));
    } catch (err) {
      setAccountCosts((cur) => ({ ...cur, [account.id]: { error: err.message } }));
    }
  };

  const batchLoadAccountCosts = async (targetList) => {
    const candidates = targetList.filter((a) => {
      if (a.provider === 'digitalocean') return false;
      const ov = accountOverviews[a.id];
      return !ov || ov.status === 'connected' || ov.status === 'warning';
    });
    if (!candidates.length) {
      setToast({ message: '当前列表没有需要单独查询账单的可用 Azure 账号（DO 账单已自动实时加载）' });
      return;
    }
    setCostBatchBusy(true);
    try {
      let cursor = 0;
      const workers = Array.from({ length: Math.min(4, candidates.length) }, async () => {
        while (cursor < candidates.length) {
          const acc = candidates[cursor++];
          await loadAccountCost(acc);
        }
      });
      await Promise.all(workers);
      setToast({ type: 'success', message: `已完成 ${candidates.length} 个 Azure 账号的账单查询` });
    } finally {
      setCostBatchBusy(false);
    }
  };

  const loadSettings = async () => {
    const data = await api('/api/settings');
    setSettings(data);
    if (data.alerts) {
      setAlertForm((old) => ({
        ...old,
        enabled: Boolean(data.alerts.enabled),
        budgetThresholdUsd: data.alerts.budgetThresholdUsd || 50,
        intervalMinutes: data.alerts.intervalMinutes || 60,
      }));
    }
  };

  const loadSshKeys = () => api('/api/ssh-keys').then(setSshKeys).catch(() => {});
  const loadCacheInfo = () => api('/api/cache').then(setCacheInfo).catch(() => {});
  const loadVms = async (force = false) => {
    if (force || !vms.length) setLoading(true);
    try {
      const data = await api(`/api/vms${force ? '?refresh=1' : ''}`);
      setVms(data.items);
      setErrors(data.errors);
      try { localStorage.setItem('azure-fleet-vms-snap', JSON.stringify(data.items)); } catch {}
      loadCacheInfo();
      if (force) setToast({ type: 'success', message: `已从云端同步最新实例状态（共 ${data.items.length} 台）` });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  };

  const bootstrapData = () => {
    Promise.all([loadAccounts(), loadVms(), loadSettings(), loadSshKeys()]).finally(loadCacheInfo);
  };

  useEffect(() => {
    api('/api/auth/status')
      .then((st) => {
        setAuthState({ checking: false, ...st });
        if (st.authenticated) bootstrapData();
      })
      .catch(() => {
        setAuthState({ checking: false, enabled: false, authenticated: true, source: null });
        bootstrapData();
      });
  }, []);

  const allKnownRegions = useMemo(() => {
    const set = new Set(regions);
    vms.forEach((vm) => { if (vm.location) set.add(vm.location); });
    return Array.from(set);
  }, [vms]);

  const filtered = useMemo(() => vms.filter((vm) => {
    const vmProv = vm.provider || 'azure';
    if (providerFilter !== 'all' && vmProv !== providerFilter) return false;
    if (statusFilter === 'running' && vm.powerState !== 'running') return false;
    if (statusFilter === 'deallocated' && vm.powerState !== 'deallocated' && vm.powerState !== 'stopped') return false;
    if (regionFilter !== 'all' && vm.location !== regionFilter) return false;
    if (accountFilter !== 'all' && vm.accountId !== accountFilter) return false;
    return [vm.name, vm.publicIp, vm.privateIp, vm.size, vm.accountName, vm.subscriptionName, vm.resourceGroup, vm.location, vmProv]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase());
  }), [vms, search, providerFilter, statusFilter, regionFilter, accountFilter]);

  const vmCountsByAccount = useMemo(() => {
    const map = {};
    vms.forEach((vm) => {
      if (!map[vm.accountId]) map[vm.accountId] = { total: 0, running: 0 };
      map[vm.accountId].total += 1;
      if (vm.powerState === 'running') map[vm.accountId].running += 1;
    });
    return map;
  }, [vms]);

  const enrichedAccounts = useMemo(() => accounts.map((acc, index) => {
    const ov = accountOverviews[acc.id];
    const isDoAcc = acc.provider === 'digitalocean';
    const vmStat = vmCountsByAccount[acc.id] || { total: 0, running: 0 };
    const subs = ov?.subscriptions || [];
    const st = ov?.status || 'checking';
    const healthBucket = st === 'connected'
      ? 'healthy'
      : (st === 'disabled' || st === 'error' || st === 'locked')
        ? 'dead'
        : st === 'warning'
          ? 'warn'
          : 'checking';

    const quotaTags = subs.map((s) => String(s.quotaId || '').toLowerCase()).join(' ');
    const costObj = accountCosts[acc.id];
    const numericCost = isDoAcc
      ? (ov?.monthToDateUsage != null ? Number(ov.monthToDateUsage) : -1)
      : (costObj && !costObj.loading && !costObj.error ? Number(costObj.actual || 0) : -1);

    return {
      account: acc,
      overview: ov,
      isDoAcc,
      vmStat,
      subs,
      healthBucket,
      quotaTags,
      numericCost,
      index,
    };
  }), [accounts, accountOverviews, vmCountsByAccount, accountCosts]);

  const accountHealthCounts = useMemo(() => {
    const c = { healthy: 0, dead: 0, warn: 0 };
    enrichedAccounts.forEach((item) => {
      if (item.healthBucket === 'healthy') c.healthy += 1;
      else if (item.healthBucket === 'dead') c.dead += 1;
      else if (item.healthBucket === 'warn') c.warn += 1;
    });
    return c;
  }, [enrichedAccounts]);

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    const list = enrichedAccounts.filter((item) => {
      const { account: acc, overview: ov, isDoAcc, subs, healthBucket, quotaTags } = item;
      const prov = isDoAcc ? 'digitalocean' : 'azure';
      if (accountProviderFilter !== 'all' && prov !== accountProviderFilter) return false;
      if (accountHealthFilter !== 'all' && healthBucket !== accountHealthFilter) return false;
      if (accountProxyFilter === 'custom' && !acc.proxy) return false;
      if (accountProxyFilter === 'global' && acc.proxy) return false;
      if (accountQuotaFilter !== 'all') {
        if (accountQuotaFilter === 'do' && !isDoAcc) return false;
        if (accountQuotaFilter === 'tier1' && (isDoAcc || !(Number(ov?.aiTier?.tier) >= 1))) return false;
        if (accountQuotaFilter === 'tier0' && (isDoAcc || ov?.aiTier?.tier !== 0)) return false;
        if (accountQuotaFilter === 'students' && !quotaTags.includes('student')) return false;
        if (accountQuotaFilter === 'freetrial' && !quotaTags.includes('freetrial')) return false;
        if (accountQuotaFilter === 'payg' && !quotaTags.includes('payasyougo') && !quotaTags.includes('msdn')) return false;
      }
      if (!q) return true;
      const subText = subs.map((s) => `${s.name} ${s.id} ${s.quotaId || ''} ${s.state || ''}`).join(' ');
      const haystack = [
        acc.name,
        acc.email,
        ov?.email,
        ov?.displayName,
        ov?.accountStatus,
        ov?.aiTier?.label,
        ov?.aiTier?.rawName,
        ov?.error,
        acc.appId,
        acc.tenant,
        acc.proxy || '全局默认',
        prov,
        subText,
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...list];
    const healthRank = { dead: 0, warn: 1, checking: 2, healthy: 3 };
    if (accountSort === 'health') {
      sorted.sort((a, b) => (healthRank[a.healthBucket] ?? 9) - (healthRank[b.healthBucket] ?? 9) || a.index - b.index);
    } else if (accountSort === 'vms') {
      sorted.sort((a, b) => b.vmStat.total - a.vmStat.total || b.vmStat.running - a.vmStat.running || a.index - b.index);
    } else if (accountSort === 'cost') {
      sorted.sort((a, b) => b.numericCost - a.numericCost || a.index - b.index);
    } else if (accountSort === 'name') {
      sorted.sort((a, b) => String(a.account.name || a.account.email || '').localeCompare(String(b.account.name || b.account.email || ''), 'zh-CN'));
    }
    return sorted;
  }, [enrichedAccounts, accountSearch, accountProviderFilter, accountHealthFilter, accountQuotaFilter, accountProxyFilter, accountSort]);

  const selectedAccountObjects = useMemo(
    () => accounts.filter((a) => selectedAccounts.has(a.id)),
    [accounts, selectedAccounts]
  );

  const toggleSelectAllAccounts = () => {
    const visibleIds = filteredAccounts.map((item) => item.account.id);
    const allChecked = visibleIds.length > 0 && visibleIds.every((id) => selectedAccounts.has(id));
    setSelectedAccounts((prev) => {
      const next = new Set(prev);
      if (allChecked) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  };

  const selectedVms = vms.filter((vm) => selected.has(vm.id));
  const toggleAll = () => setSelected(selected.size === filtered.length && filtered.length > 0 ? new Set() : new Set(filtered.map((vm) => vm.id)));

  const executeVmAction = async (action, targets = selectedVms, extraOptions = {}) => {
    if (!targets.length) return;
    setToast({ message: action === 'delete' && extraOptions.cleanupResources ? `正在销毁 ${targets.length} 台实例并级联清理公网 IP / 磁盘…` : `正在向 Azure 提交 ${targets.length} 台实例指令…` });
    setMenu(null);
    try {
      const results = await api('/api/vms/action', {
        method: 'POST',
        body: JSON.stringify({ action, targets, ...extraOptions }),
      });
      const failed = results.filter((item) => !item.ok);
      const cleanedCount = results.reduce((sum, item) => sum + (item.cleaned ? (item.cleaned.publicIps + item.cleaned.disks) : 0), 0);
      setToast({
        type: failed.length ? 'error' : 'success',
        message: failed.length
          ? `${results.length - failed.length} 成功，${failed.length} 失败：${failed[0].error}`
          : action === 'delete' && cleanedCount > 0
            ? `实例已删除，并同步清理 ${cleanedCount} 项关联公网 IP / 磁盘`
            : '指令已提交至 Azure',
      });
      setSelected(new Set());
      setTimeout(loadVms, 2200);
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  };

  const handleRotatePublicIp = async (vm) => {
    setMenu(null);
    setRotatingIpId(vm.id);
    setToast({ message: `正在为「${vm.name}」分配并切换新静态公网 IP…` });
    try {
      const res = await api('/api/vms/rotate-ip', { method: 'POST', body: JSON.stringify(vm) });
      setToast({ type: 'success', message: `「${vm.name}」已切换至新公网 IP：${res.publicIp}` });
      await loadVms(true);
      if (activePage === 'vmDetail' && vmDetail?.id === vm.id) {
        const refreshed = await api('/api/vms/details?refresh=1', { method: 'POST', body: JSON.stringify(vm) });
        setVmDetail(refreshed);
      }
    } catch (err) {
      setToast({ type: 'error', message: `更换 IP 失败：${err.message}` });
    } finally {
      setRotatingIpId(null);
    }
  };

  const openVmDetail = async (vm) => {
    setActivePage('vmDetail');
    setVmDetail(null);
    setVmMetrics(null);
    setCmdOutput('');
    setRescueUser(vm.os === 'Windows' ? 'Administrator' : 'root');
    setDetailError('');
    setDetailLoading(true);
    try {
      const [detail, metrics] = await Promise.all([
        api('/api/vms/details', { method: 'POST', body: JSON.stringify(vm) }),
        api('/api/vms/metrics', { method: 'POST', body: JSON.stringify(vm) }).catch(() => null),
      ]);
      setVmDetail(detail);
      setVmMetrics(metrics);
    } catch (err) {
      setDetailError(err.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshCurrentVmDetail = async () => {
    if (!vmDetail) return;
    const updated = await api('/api/vms/details?refresh=1', { method: 'POST', body: JSON.stringify(vmDetail) });
    setVmDetail(updated);
  };

  const handleDeleteNsgRule = async (nsgId, ruleName) => {
    if (!vmDetail) return;
    setToast({ message: `正在删除安全组规则 ${ruleName}…` });
    try {
      await api('/api/vms/nsg-rules', {
        method: 'DELETE',
        body: JSON.stringify({ target: vmDetail, nsgId, ruleName }),
      });
      await refreshCurrentVmDetail();
      setToast({ type: 'success', message: `已移除规则 ${ruleName}` });
    } catch (err) {
      setToast({ type: 'error', message: err.message });
    }
  };

  const handleRunCommand = async (e) => {
    e.preventDefault();
    if (!vmDetail || !cmdScript.trim()) return;
    setCmdBusy(true);
    setCmdOutput('正在通过 Azure VM Agent 下发指令并等待回显…');
    try {
      const res = await api('/api/vms/run-command', {
        method: 'POST',
        body: JSON.stringify({ target: vmDetail, script: cmdScript }),
      });
      setCmdOutput(res.output);
      setToast({ type: 'success', message: '远程命令执行完毕' });
    } catch (err) {
      setCmdOutput(`执行失败：${err.message}`);
      setToast({ type: 'error', message: err.message });
    } finally {
      setCmdBusy(false);
    }
  };

  const handleResetAccess = async (e) => {
    e.preventDefault();
    if (!vmDetail) return;
    setCmdBusy(true);
    setCmdOutput('正在通过 Azure Agent 重置密码并修复 SSH 登录配置…');
    try {
      const res = await api('/api/vms/reset-access', {
        method: 'POST',
        body: JSON.stringify({ target: vmDetail, username: rescueUser, password: rescuePwd }),
      });
      setCmdOutput(res.output);
      setRescuePwd('');
      setToast({ type: 'success', message: `用户 ${rescueUser} 密码与 SSH 配置已重置` });
    } catch (err) {
      setCmdOutput(`重置失败：${err.message}`);
      setToast({ type: 'error', message: err.message });
    } finally {
      setCmdBusy(false);
    }
  };

  const selectPage = (page) => {
    setActivePage(page);
    setSelected(new Set());
    setMenu(null);
    setMobileOpen(false);
  };

  if (authState.checking) {
    return <div className="lock-screen"><LoaderCircle className="spin" /></div>;
  }
  if (authState.enabled && !authState.authenticated) {
    return (
      <LoginGate
        onSuccess={() => {
          setAuthState((s) => ({ ...s, authenticated: true }));
          bootstrapData();
        }}
      />
    );
  }

  const runningCount = vms.filter((vm) => vm.powerState === 'running').length;
  const onlinePct = vms.length ? Math.round((runningCount / vms.length) * 100) : 0;

  const regionDistribution = (() => {
    const map = {};
    vms.forEach((vm) => {
      const prov = vm.provider || 'azure';
      if (!map[vm.location]) map[vm.location] = { total: 0, running: 0, provider: prov };
      map[vm.location].total += 1;
      if (vm.powerState === 'running') map[vm.location].running += 1;
    });
    return Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  })();

  const azureAccountCount = accounts.filter((a) => (a.provider || 'azure') !== 'digitalocean').length;
  const doAccountCount = accounts.filter((a) => a.provider === 'digitalocean').length;


  const pageMeta = {
    overview: ['核心工作台 / 全局概览', '全局资源与运行概览'],
    vms: ['核心工作台 / 虚拟机实例', '跨账号虚拟机实例'],
    accounts: ['核心工作台 / 云账号管理', 'Azure 与 DigitalOcean 账号'],
    settings: ['系统与安全 / 设置', '安全认证、SSH 公钥簿、告警与代理'],
    vmDetail: ['虚拟机实例 / 详情', vmDetail?.name || '实例详情与运维终端'],
    subscriptionDetail: ['账号与订阅 / 详情', subscriptionContext?.subscription?.name || '订阅配额与费用'],
  }[activePage] || ['核心工作台', 'Azure Fleet'];

  return (
    <div className="app-shell" onClick={() => menu && setMenu(null)}>
      <div className={`mobile-overlay ${mobileOpen ? 'open' : ''}`} onClick={() => setMobileOpen(false)} />

      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="brand-row">
          <div className="brand-logo"><Cloud size={20} /></div>
          <div>
            <div className="brand-title">Azure Fleet</div>
            <div className="brand-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <ProviderIcon provider="azure" size={12} />
              <span>·</span>
              <ProviderIcon provider="digitalocean" size={12} />
              <span>双云开机面板</span>
            </div>
          </div>
        </div>

        <div className="nav-label">核心工作台</div>
        <nav className="nav-list">
          <button type="button" className={`nav-item ${activePage === 'overview' ? 'active' : ''}`} onClick={() => selectPage('overview')}>
            <LayoutDashboard size={18} /> <span>全局概览</span>
          </button>
          <button type="button" className={`nav-item ${activePage === 'vms' || activePage === 'vmDetail' ? 'active' : ''}`} onClick={() => selectPage('vms')}>
            <Server size={18} /> <span>虚拟机实例</span> <span className="nav-count">{vms.length}</span>
          </button>
          <button type="button" className={`nav-item ${activePage === 'accounts' || activePage === 'subscriptionDetail' ? 'active' : ''}`} onClick={() => selectPage('accounts')}>
            <Users size={18} /> <span>账号与订阅</span> <span className="nav-count">{accounts.length}</span>
          </button>
        </nav>

        <div className="nav-label" style={{ marginTop: 14 }}>系统与安全</div>
        <nav className="nav-list">
          <button type="button" className={`nav-item ${activePage === 'settings' ? 'active' : ''}`} onClick={() => selectPage('settings')}>
            <Settings size={18} /> <span>密钥、告警与设置</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="encrypt-card">
            <div className="encrypt-status" style={{ whiteSpace: 'nowrap' }}>
              <span><i className="encrypt-dot" />SQLite · AES-256</span>
              <span className="mono" style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: 11 }}>{authState.enabled ? '已加锁' : '本机直入'}</span>
            </div>
            <div className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {settings.proxy ? `代理: ${settings.proxy}` : '网络: 本机直连'}
            </div>
          </div>
        </div>
      </aside>

      <div className="workspace-main">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="icon-btn mobile-menu-btn" onClick={() => setMobileOpen(true)}><Menu size={18} /></button>
            <div>
              <div className="crumb">{pageMeta[0]}</div>
              <h1>{pageMeta[1]}</h1>
            </div>
          </div>
          <div className="top-actions">
            <button type="button" className="icon-btn" title="切换浅色 / 深色主题" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            {authState.enabled && (
              <button
                type="button"
                className="icon-btn"
                title="锁定面板"
                onClick={async () => {
                  await api('/api/auth/logout', { method: 'POST' });
                  setAuthState((s) => ({ ...s, authenticated: false }));
                }}
              >
                <LogOut size={17} />
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: 'import' })}>
              <Upload size={16} /> 导入凭据
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setModal({ type: accounts.length ? 'create' : 'import' })}>
              <Plus size={16} /> 创建虚拟机
            </button>
          </div>
        </header>

        <main className="content-wrap">
          {errors.length > 0 && (
            <div className="badge badge-warn" style={{ width: '100%', padding: '10px 14px', borderRadius: 10, marginBottom: 18 }}>
              <CircleAlert size={16} />
              <span>{errors.map((e) => `${e.account}: ${e.message}`).join(' · ')}</span>
            </div>
          )}

          {/* Overview */}
          {activePage === 'overview' && (
            <div className="stack-lg">
              <div className="kpi-grid">
                <div className="surface-card kpi-card">
                  <div className="kpi-top">
                    <div><div className="kpi-label">虚拟机总数</div><div className="kpi-value tabular">{vms.length}</div></div>
                    <div className="kpi-icon sky"><Server size={20} /></div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6, whiteSpace: 'nowrap' }}>
                      <span style={{ color: 'var(--success-text)', fontWeight: 600 }}>{runningCount} 运行中 ({onlinePct}%)</span>
                      <span style={{ color: 'var(--text-muted)' }}>{vms.length - runningCount} 停止/释放</span>
                    </div>
                    <div className="meter-track"><div className="meter-fill" style={{ width: `${onlinePct}%`, background: 'var(--success-dot)' }} /></div>
                  </div>
                </div>

                <div className="surface-card kpi-card">
                  <div className="kpi-top">
                    <div><div className="kpi-label">已绑定云账号</div><div className="kpi-value tabular">{accounts.length}</div></div>
                    <div className="dual-cloud-stack" title="Microsoft Azure & DigitalOcean">
                      <span className="stack-circle"><ProviderIcon provider="azure" size={16} /></span>
                      <span className="stack-circle"><ProviderIcon provider="digitalocean" size={16} /></span>
                    </div>
                  </div>
                  <div className="kpi-foot">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><ProviderIcon provider="azure" size={13} />{azureAccountCount}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><ProviderIcon provider="digitalocean" size={13} />{doAccountCount}</span>
                      <span>· {sshKeys.length} 把密钥</span>
                    </span>
                    <button type="button" className="text-link" onClick={() => selectPage('accounts')}>管理账号 →</button>
                  </div>
                </div>

                <div className="surface-card kpi-card">
                  <div className="kpi-top">
                    <div><div className="kpi-label">异常与账单巡检</div><div className="kpi-value" style={{ fontSize: 20, marginTop: 8 }}>{settings.alerts?.enabled ? '定时巡检中' : '未启用推送'}</div></div>
                    <div className="kpi-icon emerald"><Bell size={20} /></div>
                  </div>
                  <div className="kpi-foot">
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{settings.alerts?.lastSummary || '支持 TG/Bark/企微/飞书'}</span>
                    <button type="button" className="text-link" onClick={() => selectPage('settings')}>配置 →</button>
                  </div>
                </div>

                <div className="surface-card kpi-card">
                  <div className="kpi-top">
                    <div><div className="kpi-label">本地内存缓存</div><div className="kpi-value tabular">{cacheInfo.validCount}</div></div>
                    <div className="kpi-icon amber"><Database size={20} /></div>
                  </div>
                  <div className="kpi-foot">
                    <span>OAuth 令牌自动复用</span>
                    <button type="button" className="text-link" onClick={() => loadVms(true)}>强制同步</button>
                  </div>
                </div>
              </div>

              <div className="split-grid">
                <section className="surface-card" style={{ overflow: 'hidden' }}>
                  <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-base)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 15 }}>重点实例快捷运维</h2>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>一键换 IP、复制 SSH 或进入在线命令终端</div>
                    </div>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => selectPage('vms')}>查看全部 ({vms.length})</button>
                  </div>
                  {vms.length === 0 ? (
                    <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                      {loading ? '正在加载实例…' : '暂无虚拟机实例，请先导入服务主体或创建新实例'}
                    </div>
                  ) : (
                    <div>
                      {vms.slice(0, 5).map((vm) => {
                        const st = stateMeta[vm.powerState] || stateMeta.unknown;
                        return (
                          <div key={vm.id} style={{ padding: '13px 20px', borderBottom: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <ProviderBadge provider={vm.provider} /><button type="button" className="text-link" style={{ color: 'var(--text-primary)', fontWeight: 600 }} onClick={() => openVmDetail(vm)}>{vm.name}</button>
                                <span className={`badge ${st.cls}`}><span className="badge-dot" />{st.label}</span>
                                {vm.priority === 'Spot' && <span className="badge badge-info">Spot</span>}
                              </div>
                              <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                                {vm.publicIp || vm.privateIp || '无 IP'} · {vm.size} · {vm.location}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 8 }}>
                              {vm.publicIp && vm.os !== 'Windows' && (
                                <button type="button" className="btn btn-sm btn-secondary" onClick={() => { copyToClipboard(`ssh root@${vm.publicIp}`); setToast({ type: 'success', message: '已复制 root SSH 登录命令' }); }}>
                                  <Terminal size={13} /> SSH
                                </button>
                              )}
                              <button type="button" className="btn btn-sm btn-secondary" disabled={rotatingIpId === vm.id} onClick={() => handleRotatePublicIp(vm)}>
                                <RefreshCw size={13} className={rotatingIpId === vm.id ? 'spin' : ''} /> 换 IP
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                <section className="surface-card" style={{ padding: 20 }}>
                  <h2 style={{ margin: '0 0 4px', fontSize: 15 }}>区域实例分布</h2>
                  <p style={{ margin: '0 0 16px', fontSize: 12, color: 'var(--text-muted)' }}>点击区域直接筛选对应虚拟机</p>
                  <div className="stack-md">
                    {regionDistribution.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>暂无区域分布数据</div>
                    ) : regionDistribution.map(([loc, info]) => {
                      const pct = vms.length ? Math.round((info.total / vms.length) * 100) : 0;
                      return (
                        <button
                          key={loc}
                          type="button"
                          onClick={() => { setRegionFilter(loc); selectPage('vms'); }}
                          style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', textAlign: 'left' }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
                            <strong style={{ color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                              <ProviderIcon provider={info.provider} size={14} />
                              <span>{loc}</span>
                            </strong>
                            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{info.running} 运行中 / 共 {info.total} 台</span>
                          </div>
                          <div className="meter-track"><div className="meter-fill" style={{ width: `${Math.max(6, pct)}%`, background: 'var(--accent)' }} /></div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* VM Table */}
          {activePage === 'vms' && (
            <section className="surface-card">
              <div style={{ padding: 18, borderBottom: '1px solid var(--border-base)' }} className="stack-md">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <div className="seg-group">
                      <button type="button" className={`seg-btn ${providerFilter === 'all' ? 'active' : ''}`} onClick={() => setProviderFilter('all')}>全部云 ({vms.length})</button>
                      <button type="button" className={`seg-btn ${providerFilter === 'azure' ? 'active' : ''}`} onClick={() => setProviderFilter('azure')}>
                        <ProviderIcon provider="azure" size={14} /> Azure ({vms.filter((v) => (v.provider || 'azure') === 'azure').length})
                      </button>
                      <button type="button" className={`seg-btn ${providerFilter === 'digitalocean' ? 'active' : ''}`} onClick={() => setProviderFilter('digitalocean')}>
                        <ProviderIcon provider="digitalocean" size={14} /> DigitalOcean ({vms.filter((v) => v.provider === 'digitalocean').length})
                      </button>
                    </div>
                    <div className="seg-group">
                      <button type="button" className={`seg-btn ${statusFilter === 'all' ? 'active' : ''}`} onClick={() => setStatusFilter('all')}>全部状态</button>
                      <button type="button" className={`seg-btn ${statusFilter === 'running' ? 'active' : ''}`} onClick={() => setStatusFilter('running')}>运行中 ({runningCount})</button>
                      <button type="button" className={`seg-btn ${statusFilter === 'deallocated' ? 'active' : ''}`} onClick={() => setStatusFilter('deallocated')}>停止/释放 ({vms.length - runningCount})</button>
                    </div>
                  </div>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => loadVms(true)}>
                    <RefreshCw size={14} className={loading ? 'spin' : ''} /> 同步最新实例
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <input className="input-control" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索名称、公网 IP、规格或机房…" />
                  <select className="select-control" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
                    <option value="all">全部账号</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>[{a.provider === 'digitalocean' ? 'DO' : 'Azure'}] {a.email || a.name}</option>)}
                  </select>
                  <select className="select-control" value={regionFilter} onChange={(e) => setRegionFilter(e.target.value)}>
                    <option value="all">全部区域 / 机房</option>
                    {allKnownRegions.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>

                {selected.size > 0 && (
                  <div style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--accent-subtle)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <strong style={{ fontSize: 13, color: 'var(--accent)' }}>已选 {selected.size} 台虚拟机</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => executeVmAction('start')}><Play size={14} /> 启动</button>
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => executeVmAction('restart')}><RotateCw size={14} /> 重启</button>
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => executeVmAction('deallocate')}><Square size={14} /> 停止释放</button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setModal({ type: 'confirmDeleteVms', targets: selectedVms })}><Trash2 size={14} /> 删除</button>
                    </div>
                  </div>
                )}
              </div>

              <div className="table-scroll">
                <table className="fleet-table">
                  <thead>
                    <tr>
                      <th style={{ width: 44 }}>
                        <button type="button" className={`custom-check ${selected.size && selected.size === filtered.length ? 'checked' : ''}`} onClick={toggleAll}>
                          {selected.size > 0 && selected.size === filtered.length ? '✓' : ''}
                        </button>
                      </th>
                      <th>实例与规格</th>
                      <th>状态</th>
                      <th>网络地址 (IP / SSH)</th>
                      <th>系统与存储</th>
                      <th>归属账号 / 区域</th>
                      <th style={{ textAlign: 'right' }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && !vms.length ? (
                      <tr><td colSpan="7" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}><LoaderCircle className="spin" /> 正在读取 Azure 计算资源…</td></tr>
                    ) : filtered.length === 0 ? (
                      <tr><td colSpan="7" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>没有找到符合条件的虚拟机</td></tr>
                    ) : filtered.map((vm) => {
                      const st = stateMeta[vm.powerState] || stateMeta.unknown;
                      return (
                        <tr key={vm.id}>
                          <td>
                            <button
                              type="button"
                              className={`custom-check ${selected.has(vm.id) ? 'checked' : ''}`}
                              onClick={() => setSelected((old) => {
                                const next = new Set(old);
                                next.has(vm.id) ? next.delete(vm.id) : next.add(vm.id);
                                return next;
                              })}
                            >
                              {selected.has(vm.id) ? '✓' : ''}
                            </button>
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <div className="kpi-icon" style={{ width: 34, height: 34, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', color: 'var(--text-secondary)' }} title={vm.os === 'Windows' ? 'Windows 实例' : 'Linux 实例'}>
                                {vm.os === 'Windows' ? <Monitor size={16} /> : <Terminal size={16} />}
                              </div>
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                                  <ProviderBadge provider={vm.provider} /><button type="button" className="text-link" style={{ color: 'var(--text-primary)', fontWeight: 600, fontSize: 14 }} onClick={() => openVmDetail(vm)}>{vm.name}</button>
                                  {vm.priority === 'Spot' && <span className="badge badge-info">Spot</span>}
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}><code>{vm.size}</code> · {vm.resourceGroup}</div>
                              </div>
                            </div>
                          </td>
                          <td><span className={`badge ${st.cls}`}><span className="badge-dot" />{st.label}</span></td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span className="mono" style={{ color: vm.publicIp ? 'var(--text-primary)' : 'var(--text-muted)', fontWeight: 500 }}>{vm.publicIp || '无公网 IP'}</span>
                              {vm.publicIp && (
                                <>
                                  <button type="button" className="icon-btn-ghost" title="复制公网 IP" onClick={() => { copyToClipboard(vm.publicIp); setToast({ type: 'success', message: `已复制 ${vm.publicIp}` }); }}>
                                    <Copy size={14} />
                                  </button>
                                  {vm.os !== 'Windows' && (
                                    <button type="button" className="icon-btn-ghost" title="复制 root SSH 命令" onClick={() => { copyToClipboard(`ssh root@${vm.publicIp}`); setToast({ type: 'success', message: '已复制 SSH 命令' }); }}>
                                      <Terminal size={14} />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                            <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>内网 {vm.privateIp || '—'}</div>
                          </td>
                          <td>
                            <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{vm.os} · {vm.osVersion}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{vm.osDiskGb ? `${vm.osDiskGb} GB 系统盘` : '系统盘'}{vm.dataDiskGb ? ` + ${vm.dataDiskGb} GB 数据盘` : ''}</div>
                          </td>
                          <td>
                            <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{vm.accountName}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{vm.location} · {vm.subscriptionName}</div>
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}>
                              {vm.powerState === 'running' ? (
                                <button type="button" className="btn btn-sm btn-secondary" onClick={() => executeVmAction('deallocate', [vm])}>{vm.provider === 'digitalocean' ? '关机' : '释放'}</button>
                              ) : (
                                <button type="button" className="btn btn-sm btn-secondary" onClick={() => executeVmAction('start', [vm])}>启动</button>
                              )}
                              <button
                                type="button"
                                className="icon-btn-ghost"
                                aria-label="更多操作"
                                onClick={(e) => toggleVmRowMenu(e, vm)}
                              >
                                <MoreHorizontal size={18} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* VM Detail Page with Metrics, Live NSG Editor, and RunCommand / Rescue */}
          {activePage === 'vmDetail' && (
            <div className="stack-lg">
              <div><button type="button" className="btn btn-sm btn-secondary" onClick={() => selectPage('vms')}><ArrowLeft size={15} /> 返回实例列表</button></div>
              {detailLoading ? (
                <div className="surface-card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}><LoaderCircle className="spin" /> 正在读取虚拟机详情与监控指标…</div>
              ) : detailError ? (
                <div className="badge badge-danger" style={{ padding: 14, borderRadius: 10 }}><CircleAlert size={17} /> {detailError}</div>
              ) : vmDetail && (
                <>
                  <div className="surface-card" style={{ padding: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                      <div className="provider-hero-tile"><ProviderIcon provider={vmDetail.provider} size={24} /></div>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <ProviderBadge provider={vmDetail.provider} showLabel /><h2 style={{ margin: 0, fontSize: 20 }}>{vmDetail.name}</h2>
                          <span className={`badge ${(stateMeta[vmDetail.powerState] || stateMeta.unknown).cls}`}>
                            <span className="badge-dot" />{(stateMeta[vmDetail.powerState] || stateMeta.unknown).label}
                          </span>
                          {vmDetail.priority === 'Spot' && <span className="badge badge-info">Spot 竞价实例</span>}
                        </div>
                        <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                          {vmDetail.accountName} · {vmDetail.subscriptionName} · {vmDetail.resourceGroup}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button type="button" className="btn btn-secondary" disabled={rotatingIpId === vmDetail.id} onClick={() => handleRotatePublicIp(vmDetail)}>
                        <RefreshCw size={15} className={rotatingIpId === vmDetail.id ? 'spin' : ''} /> 更换公网 IP
                      </button>
                      <button type="button" className="btn btn-secondary" onClick={() => executeVmAction('start', [vmDetail])}><Play size={15} /> 启动</button>
                      <button type="button" className="btn btn-secondary" onClick={() => executeVmAction('restart', [vmDetail])}><RotateCw size={15} /> 重启</button>
                      <button type="button" className="btn btn-secondary" onClick={() => executeVmAction('deallocate', [vmDetail])}><Square size={15} /> 停止释放</button>
                      <button type="button" className="btn btn-danger" onClick={() => setModal({ type: 'confirmDeleteVms', targets: [vmDetail] })}><Trash2 size={15} /> 删除</button>
                    </div>
                  </div>

                  <div className="kpi-grid">
                    <div className="surface-card kpi-card"><div className="kpi-label">实例规格</div><div className="mono" style={{ fontSize: 16, fontWeight: 600 }}>{vmDetail.size}</div></div>
                    <div className="surface-card kpi-card">
                      <div className="kpi-label">公网 IP</div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className="mono" style={{ fontSize: 16, fontWeight: 600 }}>{vmDetail.publicIps?.join(', ') || '未分配'}</span>
                        {vmDetail.publicIps?.[0] && (
                          <button type="button" className="icon-btn-ghost" onClick={() => { copyToClipboard(vmDetail.publicIps[0]); setToast({ type: 'success', message: '已复制公网 IP' }); }}><Copy size={15} /></button>
                        )}
                      </div>
                    </div>
                    <div className="surface-card kpi-card"><div className="kpi-label">私网 IP</div><div className="mono" style={{ fontSize: 16, fontWeight: 600 }}>{vmDetail.privateIps?.join(', ') || '未分配'}</div></div>
                    <div className="surface-card kpi-card"><div className="kpi-label">部署区域</div><div style={{ fontSize: 16, fontWeight: 600 }}>{vmDetail.location}</div></div>
                  </div>

                  {/* Azure Monitor Outbound Bandwidth & 24h CPU */}
                  <div className="two-col-grid">
                    <section className="surface-card" style={{ padding: 20 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><Activity size={17} /> {vmDetail.provider === 'digitalocean' ? '本月公网流量监控 (DO Monitoring)' : '本月公网流量监控 (Azure Monitor)'}</h3>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>入站 {vmMetrics?.inboundGb ?? 0} GB</span>
                      </div>
                      {vmMetrics ? (
                        <div className="stack-md">
                          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                            <div>
                              <span className="tabular" style={{ fontSize: 26, fontWeight: 700 }}>{vmMetrics.outboundGb} GB</span>
                              <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>本月累计出站</span>
                            </div>
                            <span style={{ fontSize: 12, color: vmMetrics.outboundGb > 85 ? 'var(--danger-text)' : 'var(--text-muted)' }}>
                              对照 100 GB 免费参考线 ({Math.min(100, Math.round(vmMetrics.outboundGb))}%)
                            </span>
                          </div>
                          <div className="meter-track">
                            <div
                              className="meter-fill"
                              style={{
                                width: `${Math.min(100, vmMetrics.outboundGb)}%`,
                                background: vmMetrics.outboundGb > 85 ? '#ef4444' : vmMetrics.outboundGb > 60 ? '#f59e0b' : 'var(--accent)',
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>监控指标暂不可用</div>
                      )}
                    </section>

                    <section className="surface-card" style={{ padding: 20 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><Cpu size={17} /> 近 24 小时 CPU 负载趋势</h3>
                        <span className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--accent)' }}>当前 {vmMetrics?.latestCpuPct ?? 0}%</span>
                      </div>
                      {vmMetrics?.cpuSeries?.length ? (
                        <div className="cpu-bars">
                          {vmMetrics.cpuSeries.map((pt, idx) => (
                            <div key={pt.timestamp || idx} className="cpu-bar-col" title={`${new Date(pt.timestamp).toLocaleTimeString('zh-CN')} · 平均 ${pt.average}%`}>
                              <div className="cpu-bar-fill" style={{ height: `${Math.min(100, Math.max(4, pt.average))}%` }} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div style={{ paddingTop: 20, color: 'var(--text-muted)', fontSize: 13 }}>实例休眠中或暂无近 24 小时采样点</div>
                      )}
                    </section>
                  </div>

                  {/* Online Run Command & Password/SSH Rescue Terminal */}
                  <section className="surface-card" style={{ padding: 20 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
                      <div>
                        <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><Terminal size={17} /> 免 SSH 在线命令与救砖中心 (Azure Run Command)</h3>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>即使端口未放行或忘记密码，也可直接通过宿主机 VM Agent 执行脚本或重置 root 密码</div>
                      </div>
                      <div className="seg-group">
                        <button type="button" className={`seg-btn ${opsTab === 'command' ? 'active' : ''}`} onClick={() => setOpsTab('command')}>在线执行命令</button>
                        <button type="button" className={`seg-btn ${opsTab === 'rescue' ? 'active' : ''}`} onClick={() => setOpsTab('rescue')}>重置密码与修复 SSH</button>
                      </div>
                    </div>

                    {opsTab === 'command' ? (
                      <form onSubmit={handleRunCommand} className="stack-md">
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setCmdScript('uname -a && uptime && free -h && df -h /')}>系统负载与磁盘</button>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setCmdScript('ss -tulpn || netstat -tulpn')}>查看监听端口</button>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setCmdScript('docker ps -a')}>查看 Docker 容器</button>
                        </div>
                        <textarea rows="3" className="textarea-control mono" value={cmdScript} onChange={(e) => setCmdScript(e.target.value)} placeholder="输入要执行的 Shell 或 PowerShell 脚本…" />
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button className="btn btn-primary" disabled={cmdBusy}>
                            {cmdBusy ? <LoaderCircle className="spin" size={15} /> : <Zap size={15} />} 执行远程命令
                          </button>
                        </div>
                      </form>
                    ) : (
                      <form onSubmit={handleResetAccess} className="form-grid">
                        <div>
                          <label className="field-label">目标用户名 (Linux 推荐直接填 root)</label>
                          <input className="input-control mono" required value={rescueUser} onChange={(e) => setRescueUser(e.target.value)} />
                        </div>
                        <div>
                          <label className="field-label">新登录密码 (至少 12 位)</label>
                          <input className="input-control mono" type="password" required minLength="12" value={rescuePwd} onChange={(e) => setRescuePwd(e.target.value)} placeholder="输入新密码" />
                        </div>
                        <div className="col-full" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Linux 下将同步写入 PermitRootLogin yes 与 PasswordAuthentication yes 并重启 sshd</span>
                          <button className="btn btn-danger" disabled={cmdBusy}>
                            {cmdBusy ? <LoaderCircle className="spin" size={15} /> : <KeyRound size={15} />} 强制重置密码并修复 SSH
                          </button>
                        </div>
                      </form>
                    )}

                    {cmdOutput && (
                      <div style={{ marginTop: 14 }}>
                        <div className="field-label">终端回显输出</div>
                        <pre className="terminal-output mono">{cmdOutput}</pre>
                      </div>
                    )}
                  </section>

                  {/* Online NSG Firewall Rules Management */}
                  {(() => {
                    const primaryNic = vmDetail.networkInterfaces?.[0];
                    const nsg = primaryNic?.securityGroup;
                    return (
                      <section className="surface-card" style={{ overflow: 'hidden' }}>
                        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                          <div>
                            <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                              <ShieldCheck size={17} /> {vmDetail.provider === 'digitalocean' ? '云防火墙 (Cloud Firewall) 端口规则' : '网络安全组 (NSG) 端口规则'} {nsg ? `· ${nsg.name}` : '· 未绑定 (添加规则时自动创建绑定)'}
                            </h3>
                          </div>
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => setModal({ type: 'addNsgRule', vm: vmDetail, nsgId: nsg?.id })}>
                            <Plus size={14} /> 添加入站规则
                          </button>
                        </div>
                        {nsg?.rules?.length ? (
                          <div className="table-scroll">
                            <table className="fleet-table">
                              <thead><tr><th>优先级</th><th>规则名称</th><th>方向</th><th>动作</th><th>协议</th><th>源地址</th><th>目标端口</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
                              <tbody>
                                {nsg.rules.map((r) => (
                                  <tr key={r.name}>
                                    <td className="mono">{r.priority}</td>
                                    <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{r.name}</td>
                                    <td>{r.direction}</td>
                                    <td><span className={`badge ${r.access === 'Allow' ? 'badge-running' : 'badge-danger'}`}>{r.access}</span></td>
                                    <td className="mono">{r.protocol}</td>
                                    <td className="mono">{r.source}</td>
                                    <td className="mono" style={{ fontWeight: 600 }}>{r.destinationPort}</td>
                                    <td style={{ textAlign: 'right' }}>
                                      <button type="button" className="icon-btn-ghost" style={{ color: 'var(--danger-text)' }} title="删除此规则" onClick={() => handleDeleteNsgRule(nsg.id, r.name)}>
                                        <Trash2 size={15} />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>当前尚未配置自定义入站规则，点击右上角「添加入站规则」即可在线放行端口</div>
                        )}
                      </section>
                    );
                  })()}

                  {/* Disks & Resource ID */}
                  <section className="surface-card" style={{ overflow: 'hidden' }}>
                    <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-base)' }}>
                      <h3 style={{ margin: 0, fontSize: 15 }}><HardDrive size={16} /> 托管磁盘</h3>
                    </div>
                    <div className="table-scroll">
                      <table className="fleet-table">
                        <thead><tr><th>磁盘名称</th><th>角色</th><th>容量</th><th>存储类型</th><th>缓存策略</th></tr></thead>
                        <tbody>
                          {vmDetail.disks?.map((d) => (
                            <tr key={d.id || d.name}>
                              <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{d.name}</td>
                              <td>{d.role === 'OS' ? '系统盘' : `数据盘 LUN ${d.lun}`}</td>
                              <td className="mono">{d.sizeGb ? `${d.sizeGb} GB` : '—'}</td>
                              <td className="mono">{d.storageType || '—'}</td>
                              <td>{d.caching || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="surface-card" style={{ padding: 20, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}><Tag size={13} /> 资源 ID</div>
                      <div className="mono" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>{vmDetail.id}</div>
                    </div>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => { copyToClipboard(vmDetail.id); setToast({ type: 'success', message: '已复制资源 ID' }); }}>
                      <Copy size={14} /> 复制 ID
                    </button>
                  </section>
                </>
              )}
            </div>
          )}

          {/* Accounts: High-Density Multi-Cloud Table + Compact Card Switcher */}
          {activePage === 'accounts' && (
            <section className="surface-card">
              <div style={{ padding: 18, borderBottom: '1px solid var(--border-base)' }} className="stack-md">
                {/* Row 1: Cloud & Health Segmented Filters + Global Actions */}
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <div className="seg-group">
                      <button type="button" className={`seg-btn ${accountProviderFilter === 'all' ? 'active' : ''}`} onClick={() => setAccountProviderFilter('all')}>
                        全部云 ({accounts.length})
                      </button>
                      <button type="button" className={`seg-btn ${accountProviderFilter === 'azure' ? 'active' : ''}`} onClick={() => setAccountProviderFilter('azure')}>
                        <ProviderIcon provider="azure" size={14} /> Azure ({azureAccountCount})
                      </button>
                      <button type="button" className={`seg-btn ${accountProviderFilter === 'digitalocean' ? 'active' : ''}`} onClick={() => setAccountProviderFilter('digitalocean')}>
                        <ProviderIcon provider="digitalocean" size={14} /> DO ({doAccountCount})
                      </button>
                    </div>

                    <div className="seg-group">
                      <button type="button" className={`seg-btn ${accountHealthFilter === 'all' ? 'active' : ''}`} onClick={() => setAccountHealthFilter('all')}>
                        全部状态
                      </button>
                      <button type="button" className={`seg-btn ${accountHealthFilter === 'healthy' ? 'active' : ''}`} onClick={() => setAccountHealthFilter('healthy')}>
                        正常 ({accountHealthCounts.healthy})
                      </button>
                      <button type="button" className={`seg-btn ${accountHealthFilter === 'dead' ? 'active' : ''}`} onClick={() => setAccountHealthFilter('dead')}>
                        已禁用/异常 ({accountHealthCounts.dead})
                      </button>
                      {accountHealthCounts.warn > 0 && (
                        <button type="button" className={`seg-btn ${accountHealthFilter === 'warn' ? 'active' : ''}`} onClick={() => setAccountHealthFilter('warn')}>
                          告警/无订阅 ({accountHealthCounts.warn})
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <div className="seg-group" title="切换列表或卡片展示模式">
                      <button type="button" className={`seg-btn ${accountViewMode === 'list' ? 'active' : ''}`} onClick={() => setAccountViewMode('list')}>
                        <List size={14} /> 列表
                      </button>
                      <button type="button" className={`seg-btn ${accountViewMode === 'cards' ? 'active' : ''}`} onClick={() => setAccountViewMode('cards')}>
                        <LayoutGrid size={14} /> 卡片
                      </button>
                    </div>

                    {accountHealthCounts.dead > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          const deadIds = enrichedAccounts.filter((i) => i.healthBucket === 'dead').map((i) => i.account.id);
                          setSelectedAccounts(new Set(deadIds));
                          setAccountHealthFilter('dead');
                        }}
                      >
                        <CircleAlert size={14} /> 一键选异常号 ({accountHealthCounts.dead})
                      </button>
                    )}

                    {azureAccountCount > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={costBatchBusy}
                        onClick={() => batchLoadAccountCosts(filteredAccounts.map((i) => i.account))}
                      >
                        {costBatchBusy ? <LoaderCircle size={14} className="spin" /> : <DollarSign size={14} />} 批量查账单
                      </button>
                    )}

                    <button type="button" className="btn btn-sm btn-secondary" disabled={accountsRefreshing} onClick={() => loadAccounts(true)}>
                      <RefreshCw size={14} className={accountsRefreshing ? 'spin' : ''} /> 刷新状态
                    </button>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => setModal({ type: 'import' })}>
                      <Plus size={15} /> 添加账号
                    </button>
                  </div>
                </div>

                {/* Row 2: Search + Quota Type + Proxy Mode + Sort */}
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(240px, 2fr) repeat(3, minmax(150px, 1fr))', gap: 10 }}>
                  <div className="search-box-wrap">
                    <Search size={15} />
                    <input
                      className="input-control"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                      placeholder="搜索邮箱、备注名、订阅名称、FreeTrial/Students、AppID 或代理…"
                    />
                  </div>
                  <select className="select-control" value={accountQuotaFilter} onChange={(e) => setAccountQuotaFilter(e.target.value)}>
                    <option value="all">全部订阅 / AI 等级</option>
                    <option value="tier1">Azure AI · Tier 1 及以上</option>
                    <option value="tier0">Azure AI · Tier 0 (免费层)</option>
                    <option value="students">Azure 学生订阅 (Students)</option>
                    <option value="freetrial">Azure 免费试用 (FreeTrial)</option>
                    <option value="payg">Azure 即用即付 (PayAsYouGo)</option>
                    <option value="do">DigitalOcean 账户</option>
                  </select>
                  <select className="select-control" value={accountProxyFilter} onChange={(e) => setAccountProxyFilter(e.target.value)}>
                    <option value="all">全部代理通道</option>
                    <option value="custom">仅看独立代理账号</option>
                    <option value="global">仅看全局默认代理</option>
                  </select>
                  <select className="select-control" value={accountSort} onChange={(e) => setAccountSort(e.target.value)}>
                    <option value="default">排序：按添加顺序</option>
                    <option value="health">排序：异常 / 禁用优先</option>
                    <option value="vms">排序：实例数量 (多→少)</option>
                    <option value="cost">排序：本月消费 (高→低)</option>
                    <option value="name">排序：账号名称 (A→Z)</option>
                  </select>
                </div>

                {/* Row 3: Batch Selection Toolbar */}
                {selectedAccounts.size > 0 && (
                  <div style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--accent-subtle)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <strong style={{ fontSize: 13, color: 'var(--accent)' }}>已选 {selectedAccounts.size} 个云账号</strong>
                      <button type="button" className="text-link" style={{ fontSize: 12 }} onClick={() => setSelectedAccounts(new Set())}>取消选择</button>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        disabled={costBatchBusy}
                        onClick={() => batchLoadAccountCosts(selectedAccountObjects)}
                      >
                        <DollarSign size={14} /> 查选中消费
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setModal({ type: 'batchAccountProxy', targets: selectedAccountObjects })}
                      >
                        <Globe2 size={14} /> 批量设代理
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setModal({ type: 'confirmBatchRemoveAccounts', targets: selectedAccountObjects })}
                      >
                        <Trash2 size={14} /> 批量移除 ({selectedAccounts.size})
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Empty State */}
              {accounts.length === 0 ? (
                <div style={{ padding: 52, textAlign: 'center', color: 'var(--text-muted)' }}>
                  <p style={{ margin: '0 0 14px', fontSize: 14 }}>暂未绑定任何云平台账号，支持批量导入多个 Azure 服务主体或 DigitalOcean Token</p>
                  <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'import' })}><Plus size={16} /> 立即导入账号</button>
                </div>
              ) : filteredAccounts.length === 0 ? (
                <div style={{ padding: 48, textAlign: 'center', color: 'var(--text-muted)' }}>
                  没有符合当前筛选条件的账号（共绑定 {accounts.length} 个账号）
                </div>
              ) : accountViewMode === 'list' ? (
                /* Primary Mode: High-Density Table View */
                <div className="table-scroll">
                  <table className="fleet-table">
                    <thead>
                      <tr>
                        <th style={{ width: 42 }}>
                          <button
                            type="button"
                            className={`custom-check ${filteredAccounts.length > 0 && filteredAccounts.every((i) => selectedAccounts.has(i.account.id)) ? 'checked' : ''}`}
                            onClick={toggleSelectAllAccounts}
                          >
                            {filteredAccounts.length > 0 && filteredAccounts.every((i) => selectedAccounts.has(i.account.id)) ? '✓' : ''}
                          </button>
                        </th>
                        <th>账号 / 备注与标识</th>
                        <th>状态</th>
                        <th>订阅与配额明细 (点击查配额/账单)</th>
                        <th>实例数</th>
                        <th>本月消费</th>
                        <th>代理通道</th>
                        <th style={{ textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredAccounts.map(({ account, overview, isDoAcc, vmStat, subs }) => {
                        const connected = overview?.status === 'connected';
                        const isDangerAcc = overview?.status === 'disabled' || overview?.status === 'error' || overview?.status === 'locked';
                        const accountCost = accountCosts[account.id];
                        const primaryTitle = account.name || overview?.email || account.email;
                        const secondaryEmail = (overview?.email || account.email) && (overview?.email || account.email) !== primaryTitle
                          ? (overview?.email || account.email)
                          : null;
                        const shortQuotaLabel = (q) => {
                          if (!q) return '';
                          const low = q.toLowerCase();
                          if (low.includes('student')) return 'Students';
                          if (low.includes('freetrial')) return 'FreeTrial';
                          if (low.includes('payasyougo')) return 'PayAsYouGo';
                          return q.split('_')[0];
                        };
                        const shortProxy = account.proxy
                          ? account.proxy.replace(/^socks5h?:\/\/([^@]*@)?/i, '')
                          : '全局默认';

                        return (
                          <tr key={account.id}>
                            <td>
                              <button
                                type="button"
                                className={`custom-check ${selectedAccounts.has(account.id) ? 'checked' : ''}`}
                                onClick={() => setSelectedAccounts((old) => {
                                  const next = new Set(old);
                                  next.has(account.id) ? next.delete(account.id) : next.add(account.id);
                                  return next;
                                })}
                              >
                                {selectedAccounts.has(account.id) ? '✓' : ''}
                              </button>
                            </td>

                            <td style={{ minWidth: 210 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                                <ProviderBadge provider={account.provider} />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                    <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 210 }} title={primaryTitle}>
                                      {primaryTitle}
                                    </span>
                                    {!isDoAcc && <AiTierBadge aiTier={overview?.aiTier} />}
                                  </div>
                                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                                    {secondaryEmail && <span>{secondaryEmail} ·</span>}
                                    <span>{isDoAcc ? `UUID ${account.appId.slice(0, 8)}…` : `AppID ${account.appId.slice(0, 8)}…`}</span>
                                    <button
                                      type="button"
                                      className="icon-btn-ghost"
                                      style={{ width: 20, height: 20 }}
                                      title={isDoAcc ? '复制 UUID' : '复制 App ID'}
                                      onClick={() => { copyToClipboard(account.appId); setToast({ type: 'success', message: `已复制 ${account.appId}` }); }}
                                    >
                                      <Copy size={12} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td style={{ whiteSpace: 'nowrap' }}>
                              <span className={`badge ${!overview ? 'badge-stopped' : (connected ? 'badge-running' : (isDangerAcc ? 'badge-danger' : 'badge-warn'))}`}>
                                <span className="badge-dot" />
                                {overview ? (overview.accountStatus || (connected ? '状态正常' : '状态异常')) : '检查中…'}
                              </span>
                              {overview?.error && (
                                <div style={{ fontSize: 11, color: 'var(--danger-text)', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 3 }} title={overview.error}>
                                  {overview.error}
                                </div>
                              )}
                            </td>

                            <td style={{ minWidth: 240 }}>
                              {subs.length > 0 ? (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                  {subs.map((sub) => {
                                    const subEnabled = !sub.state || sub.state === 'Enabled' || sub.state === 'active';
                                    const subStateLabel = sub.state === 'Disabled'
                                      ? '已禁用'
                                      : sub.state === 'PastDue'
                                        ? '欠费'
                                        : sub.state === 'Warned'
                                          ? '告警'
                                          : '';
                                    const qTag = !isDoAcc ? shortQuotaLabel(sub.quotaId) : '';
                                    return (
                                      <button
                                        key={sub.id}
                                        type="button"
                                        className={`sub-pill ${!subEnabled ? 'sub-disabled' : ''}`}
                                        title={`点击查看「${sub.name}」配额水位与账单详情`}
                                        onClick={() => { setSubscriptionContext({ account: { ...account, ...overview }, subscription: sub }); setActivePage('subscriptionDetail'); }}
                                      >
                                        <span className="sub-pill-name">
                                          {isDoAcc ? `Droplet 配额 ${overview?.dropletCount ?? vmStat.total}/${overview?.dropletLimit ?? '—'} 台` : sub.name}
                                        </span>
                                        {qTag && <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>· {qTag}</span>}
                                        {subStateLabel && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--danger-text)' }}>[{subStateLabel}]</span>}
                                        <ChevronRight size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : overview && !overview.error && !isDoAcc ? (
                                <span style={{ fontSize: 12, color: 'var(--warn-text)' }}>未分配任何订阅权限</span>
                              ) : (
                                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>—</span>
                              )}
                            </td>

                            <td style={{ whiteSpace: 'nowrap' }}>
                              {vmStat.total > 0 ? (
                                <button
                                  type="button"
                                  className="vm-jump-pill tabular"
                                  title="点击跳转查看该账号名下的虚拟机实例"
                                  onClick={() => {
                                    setAccountFilter(account.id);
                                    setProviderFilter('all');
                                    setStatusFilter('all');
                                    setRegionFilter('all');
                                    selectPage('vms');
                                  }}
                                >
                                  <span>{vmStat.running}/{vmStat.total} 台</span>
                                  <ChevronRight size={13} />
                                </button>
                              ) : (
                                <span className="tabular" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>0 台</span>
                              )}
                            </td>

                            <td style={{ whiteSpace: 'nowrap' }}>
                              {isDoAcc && overview?.monthToDateUsage != null ? (
                                <div>
                                  <strong className="tabular" style={{ fontSize: 13.5, color: 'var(--accent)' }}>${Number(overview.monthToDateUsage).toFixed(2)}</strong>
                                  {overview.accountBalance != null && (
                                    <div className="tabular" style={{ fontSize: 11, color: 'var(--text-muted)' }}>余额 ${Number(overview.accountBalance).toFixed(2)}</div>
                                  )}
                                </div>
                              ) : accountCost && !accountCost.loading && !accountCost.error ? (
                                <div>
                                  <strong className="tabular" style={{ fontSize: 13.5, color: 'var(--accent)' }}>
                                    {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency || 'USD', maximumFractionDigits: 2 }).format(accountCost.actual)}
                                  </strong>
                                  {accountCost.estimated > 0 && (
                                    <div className="tabular" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                      预估 {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency || 'USD', maximumFractionDigits: 0 }).format(accountCost.estimated)}
                                    </div>
                                  )}
                                </div>
                              ) : isDangerAcc ? (
                                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>—</span>
                              ) : (
                                <button type="button" className="text-link" style={{ fontSize: 12 }} onClick={() => loadAccountCost(account)}>
                                  {accountCost?.loading ? '查询中…' : '查账单'}
                                </button>
                              )}
                            </td>

                            <td style={{ whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                className={`proxy-pill mono ${account.proxy ? 'custom' : ''}`}
                                title={account.proxy ? `独立代理: ${account.proxy} (点击修改)` : '当前使用全局默认代理 (点击单独指定)'}
                                onClick={() => setModal({ type: 'proxy', account })}
                              >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shortProxy}</span>
                              </button>
                            </td>

                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                                {subs[0] && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-secondary"
                                    onClick={() => { setSubscriptionContext({ account: { ...account, ...overview }, subscription: subs[0] }); setActivePage('subscriptionDetail'); }}
                                  >
                                    配额
                                  </button>
                                )}
                                <button type="button" className="icon-btn-ghost" title="编辑备注与邮箱" onClick={() => setModal({ type: 'profile', account })}><Mail size={15} /></button>
                                <button type="button" className="icon-btn-ghost" title="配置账号独立代理" onClick={() => setModal({ type: 'proxy', account })}><Settings size={15} /></button>
                                <button type="button" className="icon-btn-ghost" style={{ color: 'var(--danger-text)' }} title="移除账号" onClick={() => setModal({ type: 'confirmRemoveAccount', account })}><Trash2 size={15} /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                /* Secondary Mode: Compact 3-Column Card Grid */
                <div style={{ padding: 18 }} className="accounts-card-grid">
                  {filteredAccounts.map(({ account, overview, isDoAcc, vmStat, subs }) => {
                    const connected = overview?.status === 'connected';
                    const isDangerAcc = overview?.status === 'disabled' || overview?.status === 'error' || overview?.status === 'locked';
                    const accountCost = accountCosts[account.id];
                    const checked = selectedAccounts.has(account.id);
                    return (
                      <article
                        className="surface-card"
                        key={account.id}
                        style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12, borderColor: checked ? 'var(--accent)' : 'var(--border-base)' }}
                      >
                        <div className="stack-md" style={{ gap: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                              <button
                                type="button"
                                className={`custom-check ${checked ? 'checked' : ''}`}
                                onClick={() => setSelectedAccounts((old) => {
                                  const next = new Set(old);
                                  next.has(account.id) ? next.delete(account.id) : next.add(account.id);
                                  return next;
                                })}
                              >
                                {checked ? '✓' : ''}
                              </button>
                              <ProviderBadge provider={account.provider} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                  <h3 style={{ margin: 0, fontSize: 14.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={account.name || overview?.email || account.email}>
                                    {account.name || overview?.email || account.email}
                                  </h3>
                                  {!isDoAcc && <AiTierBadge aiTier={overview?.aiTier} />}
                                </div>
                                <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                  {isDoAcc ? `UUID ${account.appId.slice(0, 8)}…` : `AppID ${account.appId.slice(0, 8)}…`}
                                </div>
                              </div>
                            </div>
                            <span className={`badge ${!overview ? 'badge-stopped' : (connected ? 'badge-running' : (isDangerAcc ? 'badge-danger' : 'badge-warn'))}`}>
                              <span className="badge-dot" />{overview ? (overview.accountStatus || (connected ? '状态正常' : '状态异常')) : '检查中'}
                            </span>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, padding: '9px 11px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
                            <div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{isDoAcc ? 'Droplet 限额' : '订阅数'}</div>
                              <strong className="tabular" style={{ fontSize: 15 }}>{isDoAcc ? `${overview?.dropletCount ?? vmStat.total}/${overview?.dropletLimit ?? '—'}` : (overview?.subscriptionCount ?? '—')}</strong>
                            </div>
                            <div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>运行 / 总数</div>
                              <strong className="tabular" style={{ fontSize: 15 }}>{vmStat.running}/{vmStat.total}</strong>
                            </div>
                            <div>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>本月消费</div>
                              {isDoAcc && overview?.monthToDateUsage != null ? (
                                <strong className="tabular" style={{ fontSize: 13.5, color: 'var(--accent)' }}>${Number(overview.monthToDateUsage).toFixed(2)}</strong>
                              ) : accountCost && !accountCost.loading && !accountCost.error ? (
                                <strong className="tabular" style={{ fontSize: 13.5, color: 'var(--accent)' }}>
                                  {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency || 'USD', maximumFractionDigits: 2 }).format(accountCost.actual)}
                                </strong>
                              ) : (
                                <button type="button" className="text-link" style={{ fontSize: 12 }} onClick={() => loadAccountCost(account)}>
                                  {accountCost?.loading ? '查询中…' : '点击查询'}
                                </button>
                              )}
                            </div>
                          </div>

                          {subs.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {subs.map((sub) => {
                                const subEnabled = !sub.state || sub.state === 'Enabled' || sub.state === 'active';
                                return (
                                  <button
                                    key={sub.id}
                                    type="button"
                                    className={`sub-pill ${!subEnabled ? 'sub-disabled' : ''}`}
                                    style={{ width: '100%', justifyContent: 'space-between' }}
                                    onClick={() => { setSubscriptionContext({ account: { ...account, ...overview }, subscription: sub }); setActivePage('subscriptionDetail'); }}
                                  >
                                    <span className="sub-pill-name">{sub.name}</span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                      {!isDoAcc && sub.state === 'Disabled' && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--danger-text)' }}>已禁用</span>}
                                      <ChevronRight size={13} style={{ color: 'var(--accent)' }} />
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <div style={{ paddingTop: 10, borderTop: '1px solid var(--border-base)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            代理：{account.proxy ? account.proxy.replace(/^socks5h?:\/\/([^@]*@)?/i, '') : '全局默认'}
                          </span>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setModal({ type: 'profile', account })}>备注</button>
                            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setModal({ type: 'proxy', account })}>代理</button>
                            <button type="button" className="icon-btn-ghost" style={{ color: 'var(--danger-text)' }} onClick={() => setModal({ type: 'confirmRemoveAccount', account })}><Trash2 size={15} /></button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {activePage === 'subscriptionDetail' && subscriptionContext && (
            <SubscriptionPage context={subscriptionContext} onBack={() => selectPage('accounts')} />
          )}

          {/* Settings: Theme + Panel Password + SSH Keybook + Webhook Alerts + Proxy + Cache */}
          {activePage === 'settings' && (
            <div className="stack-lg" style={{ maxWidth: 880 }}>
              <section className="surface-card" style={{ padding: 24 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>界面外观主题</h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>自动记忆浅色或深色控制台偏好</p>
                <div className="two-col-grid">
                  <button type="button" className="surface-card" style={{ padding: 16, textAlign: 'left', borderColor: theme === 'light' ? 'var(--accent)' : 'var(--border-base)' }} onClick={() => setTheme('light')}>
                    <div style={{ fontWeight: 600 }}>浅色云控制台 (Light)</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>通透高对比度白底卡片，适合日间高频管理</div>
                  </button>
                  <button type="button" className="surface-card" style={{ padding: 16, textAlign: 'left', borderColor: theme === 'dark' ? 'var(--accent)' : 'var(--border-base)' }} onClick={() => setTheme('dark')}>
                    <div style={{ fontWeight: 600 }}>深色极客运维 (Dark)</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>深色低眩光石板蓝界面，适合夜间长时值守</div>
                  </button>
                </div>
              </section>

              {/* SSH Keybook with Generate & Multi-Cloud Export */}
              <section className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
                  <div>
                    <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>SSH 密钥簿 · 生成与跨云导出 ({sshKeys.length})</h2>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                      采用标准 OpenSSH 格式存储在本地 SQLite 数据库，生成的公钥与私钥可通用部署于 Azure、阿里云、腾讯云、AWS、GCP 及任意 Linux 服务器
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {sshKeys.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={async () => {
                          try {
                            const res = await api('/api/ssh-keys/export/authorized-keys');
                            downloadTextFile('authorized_keys', res.content);
                            setToast({ type: 'success', message: `已导出全部 ${res.count} 把公钥为 authorized_keys 文件` });
                          } catch (err) {
                            setToast({ type: 'error', message: err.message });
                          }
                        }}
                      >
                        <Download size={14} /> 导出 authorized_keys 合集
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setKeyGenCallback(() => async () => { await loadSshKeys(); })}
                    >
                      <KeyRound size={14} /> 一键生成密钥对
                    </button>
                  </div>
                </div>

                {sshKeys.length > 0 && (
                  <div className="stack-md" style={{ marginBottom: 16 }}>
                    {sshKeys.map((k) => (
                      <div key={k.id} style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{k.name}</span>
                            <span className="badge badge-info" style={{ padding: '1px 8px', fontSize: 11 }}>{k.algorithm || 'SSH'}</span>
                            {k.hasPrivateKey && <span className="badge badge-running" style={{ padding: '1px 8px', fontSize: 11 }}>含加密私钥</span>}
                            {k.fingerprint && k.fingerprint !== '—' && (
                              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{k.fingerprint}</span>
                            )}
                          </div>
                          <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 4 }}>{k.publicKey}</div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => { copyToClipboard(k.publicKey); setToast({ type: 'success', message: `已复制「${k.name}」公钥` }); }}
                          >
                            <Copy size={13} /> 复制公钥
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => { downloadTextFile(`${safeFileStem(k.name)}.pub`, `${k.publicKey}
`); setToast({ type: 'success', message: `已导出 ${safeFileStem(k.name)}.pub` }); }}
                          >
                            <Download size={13} /> .pub
                          </button>
                          {k.hasPrivateKey && (
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={async () => {
                                try {
                                  const res = await api(`/api/ssh-keys/${k.id}/private-key`);
                                  downloadTextFile(`${res.filenameBase}.pem`, res.privateKey);
                                  setToast({ type: 'success', message: `已导出私钥 ${res.filenameBase}.pem，请妥善保管` });
                                } catch (err) {
                                  setToast({ type: 'error', message: err.message });
                                }
                              }}
                            >
                              <KeyRound size={13} /> 导出私钥 (.pem)
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-btn-ghost"
                            style={{ color: 'var(--danger-text)' }}
                            title="删除此密钥"
                            onClick={async () => {
                              await api(`/api/ssh-keys/${k.id}`, { method: 'DELETE' });
                              await loadSshKeys();
                              setToast({ type: 'success', message: `已从密钥簿移除「${k.name}」` });
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  className="stack-md"
                  style={{ paddingTop: sshKeys.length ? 14 : 0, borderTop: sshKeys.length ? '1px solid var(--border-base)' : 'none' }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await api('/api/ssh-keys', { method: 'POST', body: JSON.stringify({ name: newKeyName, publicKey: newKeyValue }) });
                      setNewKeyName('');
                      setNewKeyValue('');
                      await loadSshKeys();
                      setToast({ type: 'success', message: '外部 SSH 公钥已导入密钥簿' });
                    } catch (err) {
                      setToast({ type: 'error', message: err.message });
                    }
                  }}
                >
                  <div className="field-label" style={{ marginBottom: -4 }}>或手动导入已有公钥</div>
                  <div className="form-grid">
                    <input className="input-control" required value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="备注名称（如 MacBook Pro）" />
                    <input className="input-control mono" required value={newKeyValue} onChange={(e) => setNewKeyValue(e.target.value)} placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5..." />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button className="btn btn-secondary"><Plus size={15} /> 导入已有公钥</button>
                  </div>
                </form>
              </section>

              {/* Webhook Alerts & Health Check */}
              <section className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 16 }}>订阅异常巡检与账单超额 Webhook 通知</h2>
                    <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
                      自动识别 Telegram Bot、Bark、飞书、企业微信、Discord 与通用 JSON Webhook。当前状态：<code>{settings.alerts?.maskedWebhook || '未绑定'}</code>
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`switch-btn ${alertForm.enabled ? 'on' : ''}`}
                    onClick={() => setAlertForm({ ...alertForm, enabled: !alertForm.enabled })}
                  >
                    <span />
                  </button>
                </div>

                <form
                  className="stack-md"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const payload = {
                        enabled: alertForm.enabled,
                        budgetThresholdUsd: Number(alertForm.budgetThresholdUsd),
                        intervalMinutes: Number(alertForm.intervalMinutes),
                        ...(alertForm.webhookUrl.trim() ? { webhookUrl: alertForm.webhookUrl.trim() } : {}),
                      };
                      await api('/api/settings/alerts', { method: 'PATCH', body: JSON.stringify(payload) });
                      setAlertForm((f) => ({ ...f, webhookUrl: '' }));
                      await loadSettings();
                      setToast({ type: 'success', message: '巡检与告警配置已保存' });
                    } catch (err) {
                      setToast({ type: 'error', message: err.message });
                    }
                  }}
                >
                  <div className="form-grid">
                    <div className="col-full">
                      <label className="field-label">Webhook 推送地址 (留空则保持已保存地址不变)</label>
                      <input className="input-control mono" value={alertForm.webhookUrl} onChange={(e) => setAlertForm({ ...alertForm, webhookUrl: e.target.value })} placeholder="https://api.day.app/your-key 或企微/飞书/TG 机器人地址" />
                    </div>
                    <div>
                      <label className="field-label">单账号月度账单告警阈值 (USD，0 为不检查)</label>
                      <input className="input-control mono" type="number" min="0" value={alertForm.budgetThresholdUsd} onChange={(e) => setAlertForm({ ...alertForm, budgetThresholdUsd: e.target.value })} />
                    </div>
                    <div>
                      <label className="field-label">后台自动巡检间隔 (分钟)</label>
                      <input className="input-control mono" type="number" min="5" value={alertForm.intervalMinutes} onChange={(e) => setAlertForm({ ...alertForm, intervalMinutes: e.target.value })} />
                    </div>
                  </div>
                  {settings.alerts?.lastSummary && (
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      上次巡检结果：{settings.alerts.lastSummary} ({settings.alerts.lastRunAt ? new Date(settings.alerts.lastRunAt).toLocaleString('zh-CN') : ''})
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={async () => {
                        try {
                          await api('/api/settings/alerts/test', { method: 'POST', body: JSON.stringify({ webhookUrl: alertForm.webhookUrl }) });
                          setToast({ type: 'success', message: '测试通知已发送，请检查接收端' });
                        } catch (err) {
                          setToast({ type: 'error', message: err.message });
                        }
                      }}
                    >
                      发送测试通知
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={async () => {
                        try {
                          const res = await api('/api/settings/alerts/check', { method: 'POST' });
                          await loadSettings();
                          setToast({ type: res.findings.length ? 'error' : 'success', message: res.findings.length ? `巡检发现 ${res.findings.length} 项异常` : `全部 ${res.checkedAccounts} 个账号状态正常` });
                        } catch (err) {
                          setToast({ type: 'error', message: err.message });
                        }
                      }}
                    >
                      立即执行巡检
                    </button>
                    <button className="btn btn-primary">保存告警设置</button>
                  </div>
                </form>
              </section>

              {/* Optional Panel Password Protection */}
              <section className="surface-card" style={{ padding: 24 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>面板访问密码保护 (自托管安全锁)</h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>
                  当前状态：<code>{authState.enabled ? (authState.source === 'environment' ? '已由环境变量 AZURE_PANEL_PASSWORD 托管' : '已启用密码保护') : '未设置（本机免密访问）'}</code>
                </p>
                {authState.source !== 'environment' && (
                  <form
                    className="stack-md"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const st = await api('/api/settings/password', { method: 'PATCH', body: JSON.stringify({ password: panelPwdInput }) });
                        setPanelPwdInput('');
                        setAuthState((old) => ({ ...old, ...st }));
                        setToast({ type: 'success', message: st.enabled ? '面板访问密码已启用' : '面板密码已清除' });
                      } catch (err) {
                        setToast({ type: 'error', message: err.message });
                      }
                    }}
                  >
                    <input className="input-control mono" type="password" minLength="6" value={panelPwdInput} onChange={(e) => setPanelPwdInput(e.target.value)} placeholder="输入至少 6 位新密码启用锁定保护" />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      {authState.enabled && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={async () => {
                            const st = await api('/api/settings/password', { method: 'PATCH', body: JSON.stringify({ password: '' }) });
                            setAuthState((old) => ({ ...old, ...st }));
                            setToast({ type: 'success', message: '已关闭面板访问密码' });
                          }}
                        >
                          关闭密码保护
                        </button>
                      )}
                      <button className="btn btn-primary" disabled={!panelPwdInput.trim()}>保存面板密码</button>
                    </div>
                  </form>
                )}
              </section>

              {/* Card A: Global SOCKS5 / SOCKS5H Proxy */}
              <section className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                  <div className="kpi-icon amber"><Globe2 size={20} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>全局 SOCKS5 / SOCKS5H 网络代理</h2>
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--text-muted)' }}>
                      所有未单独指定代理的 Azure 与 DigitalOcean 账号默认走此通道请求官方 API（账号级独立代理优先级更高）。
                    </p>
                    <div style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 14 }}>
                      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>当前生效全局代理</span>
                      <span className="mono" style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{settings.proxy || '未配置 (本机直连)'}</span>
                    </div>
                    <form
                      className="stack-md"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          await api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy: globalProxyInput }) });
                          setGlobalProxyInput('');
                          await loadSettings();
                          setToast({ type: 'success', message: '全局代理已验证连通性并保存' });
                        } catch (err) {
                          setToast({ type: 'error', message: err.message });
                        }
                      }}
                    >
                      <div>
                        <label className="field-label">更新 SOCKS5 代理地址</label>
                        <input className="input-control mono" value={globalProxyInput} onChange={(e) => setGlobalProxyInput(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" />
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                        {settings.proxy && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={async () => {
                              await api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy: '' }) });
                              await loadSettings();
                              setToast({ type: 'success', message: '已切换为本机直连' });
                            }}
                          >
                            切换为直连
                          </button>
                        )}
                        <button className="btn btn-primary" disabled={!globalProxyInput.trim()}>
                          <Check size={15} /> 测试连通性并保存
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </section>

              {/* Card B: SQLite Local Encrypted Database & Cache Management */}
              <section className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                  <div className="kpi-icon emerald"><Database size={20} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>SQLite 本地加密数据库与缓存管理</h2>
                    <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>
                      所有云账号凭据、代理认证信息与托管私钥均通过 <code>AES-256-GCM</code> 字段级加密保存在本机 <code>{settings.storage?.fileName || '.data/azure-fleet.db'}</code>（SQLite WAL 模式）。实例列表默认持久化缓存 12 小时，刷新页面秒开无需重复请求云端。
                    </p>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginBottom: 16 }}>
                      <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>持久化数据库引擎</div>
                        <div className="mono" style={{ fontWeight: 600, fontSize: 13, marginTop: 4, color: 'var(--text-primary)' }}>
                          SQLite (WAL){settings.storage?.sizeBytes ? ` · ${(settings.storage.sizeBytes / 1024).toFixed(1)} KB` : ''}
                        </div>
                      </div>
                      <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>有效资源缓存</div>
                        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4, color: 'var(--text-primary)' }}>
                          {cacheInfo.validCount} / {cacheInfo.totalCount} 项命中
                        </div>
                      </div>
                      <div style={{ padding: 14, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>凭据加密状态</div>
                        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4, color: 'var(--success-text)' }}>
                          AES-256-GCM 启用中
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          const snapshot = {
                            exportedAt: new Date().toISOString(),
                            accountsCount: accounts.length,
                            vmsCount: vms.length,
                            accounts,
                            vms,
                            sshPublicKeys: sshKeys.map(({ id, name, algorithm, fingerprint, publicKey, createdAt }) => ({ id, name, algorithm, fingerprint, publicKey, createdAt })),
                          };
                          downloadTextFile(`azure-fleet-snapshot-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(snapshot, null, 2));
                          setToast({ type: 'success', message: '已导出脱敏资产快照 JSON（不含任何密钥或密码）' });
                        }}
                      >
                        <Download size={15} /> 导出脱敏资产快照 (JSON)
                      </button>
                      <button type="button" className="btn btn-danger" onClick={() => setModal({ type: 'confirmClearCache' })}>
                        <Trash2 size={15} /> 清空本地资源缓存
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      {menu?.vm && (
        <div
          className="dropdown-menu-floating"
          style={{ top: menu.top, bottom: menu.bottom, right: menu.right }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" className="dropdown-item" onClick={() => { const v = menu.vm; setMenu(null); openVmDetail(v); }}><Terminal size={15} /> 详情与在线终端</button>
          <button type="button" className="dropdown-item" onClick={() => handleRotatePublicIp(menu.vm)}><RefreshCw size={15} /> 更换静态公网 IP</button>
          <button type="button" className="dropdown-item" onClick={() => executeVmAction('start', [menu.vm])}><Play size={15} /> 启动实例</button>
          <button type="button" className="dropdown-item" onClick={() => executeVmAction('restart', [menu.vm])}><RotateCw size={15} /> 重启实例</button>
          <button type="button" className="dropdown-item" onClick={() => executeVmAction('deallocate', [menu.vm])}><Square size={15} /> 停止并释放</button>
          <button type="button" className="dropdown-item danger" onClick={() => { const v = menu.vm; setMenu(null); setModal({ type: 'confirmDeleteVms', targets: [v] }); }}><Trash2 size={15} /> 删除实例与磁盘</button>
        </div>
      )}

      {modal?.type === 'import' && <ImportAccounts onClose={() => setModal(null)} onDone={loadAccounts} />}
      {modal?.type === 'create' && (
        <CreateVm
          accounts={accounts}
          sshKeys={sshKeys}
          onOpenGenerateKey={(afterCreate) => setKeyGenCallback(() => async (gen) => {
            await loadSshKeys();
            if (afterCreate) afterCreate(gen);
          })}
          onClose={() => setModal(null)}
          onDone={(message) => { setToast({ type: 'success', message }); setTimeout(loadVms, 2500); }}
        />
      )}
      {keyGenCallback && (
        <GenerateSshKeyModal
          onClose={() => setKeyGenCallback(null)}
          onCreated={async (generated) => {
            await keyGenCallback(generated);
          }}
        />
      )}
      {modal?.type === 'proxy' && <ProxySettings account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
      {modal?.type === 'profile' && <AccountProfile account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
      {modal?.type === 'batchAccountProxy' && (
        <BatchAccountProxyModal
          targets={modal.targets}
          onClose={() => setModal(null)}
          onDone={async (msg) => {
            await loadAccounts(true);
            setToast({ type: 'success', message: msg });
          }}
        />
      )}
      {modal?.type === 'confirmBatchRemoveAccounts' && (
        <ConfirmModal
          title={`确认批量移除 ${modal.targets.length} 个云平台账号？`}
          description={`将从本地 SQLite 加密数据库中一次性移除所选的 ${modal.targets.length} 个账号（如：${modal.targets.slice(0, 3).map((a) => a.name || a.email).join('、')}${modal.targets.length > 3 ? ' 等' : ''}）。云端已有服务器资源不会被销毁。`}
          confirmLabel={`确认移除 (${modal.targets.length})`}
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const ids = modal.targets.map((a) => a.id);
            setModal(null);
            const res = await api('/api/accounts/batch-delete', { method: 'POST', body: JSON.stringify({ ids }) });
            setSelectedAccounts(new Set());
            await loadAccounts();
            await loadVms();
            setToast({ type: 'success', message: `已批量移除 ${res.removed} 个云账号` });
          }}
        />
      )}
      {modal?.type === 'addNsgRule' && <AddNsgRuleModal vm={modal.vm} nsgId={modal.nsgId} onClose={() => setModal(null)} onSaved={async () => { await refreshCurrentVmDetail(); setToast({ type: 'success', message: 'NSG 端口规则已生效' }); }} />}
      {modal?.type === 'confirmDeleteVms' && (
        <DeleteVmModal
          targets={modal.targets}
          onClose={() => setModal(null)}
          onConfirm={async (cleanupResources) => {
            const targets = modal.targets;
            setModal(null);
            await executeVmAction('delete', targets, { cleanupResources });
            if (activePage === 'vmDetail') selectPage('vms');
          }}
        />
      )}
      {modal?.type === 'confirmRemoveAccount' && (
        <ConfirmModal
          title={modal.account.provider === 'digitalocean' ? '从面板移除此 DigitalOcean 账号？' : '从面板移除此 Azure 服务主体？'}
          description={`将从本地 SQLite 加密数据库中移除账号 ${modal.account.email || modal.account.name}。云端已有实例资源不会被删除。`}
          confirmLabel="确认移除"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            const id = modal.account.id;
            setModal(null);
            await api(`/api/accounts/${id}`, { method: 'DELETE' });
            await loadAccounts();
            await loadVms();
          }}
        />
      )}
      {modal?.type === 'confirmClearCache' && (
        <ConfirmModal
          title="清除本地资源缓存？"
          description="清除后下次访问将重新从 Azure API 拉取最新数据，已加密保存的账号凭据不会丢失。"
          confirmLabel="清除缓存"
          onClose={() => setModal(null)}
          onConfirm={async () => {
            setModal(null);
            await api('/api/cache', { method: 'DELETE' });
            try { localStorage.removeItem('azure-fleet-vms-snap'); localStorage.removeItem('azure-fleet-accounts-snap'); localStorage.removeItem('azure-fleet-overviews-snap'); } catch {}
            await loadCacheInfo();
            setToast({ type: 'success', message: '本地资源缓存已清空' });
          }}
        />
      )}

      {toast && (
        <div className="surface-card toast-box" style={{ borderLeft: `4px solid ${toast.type === 'error' ? '#ef4444' : 'var(--accent)'}` }}>
          <span>{toast.message}</span>
          <button type="button" className="icon-btn-ghost" onClick={() => setToast(null)}><X size={15} /></button>
        </div>
      )}
    </div>
  );
}

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="lock-screen">
          <div className="surface-card lock-card stack-md">
            <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--danger-text)' }}>界面渲染出现异常</div>
            <pre className="mono" style={{ margin: 0, padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {String(this.state.error?.message || this.state.error)}
            </pre>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                try {
                  localStorage.removeItem('azure-fleet-vms-snap');
                  localStorage.removeItem('azure-fleet-accounts-snap');
                  localStorage.removeItem('azure-fleet-overviews-snap');
                } catch {}
                window.location.reload();
              }}
            >
              清理前端缓存快照并重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>
);
