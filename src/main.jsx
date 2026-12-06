import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowLeft, BarChart3, Bell, Check, ChevronRight, CircleAlert, Cloud,
  Copy, Cpu, Database, DollarSign, Globe2, HardDrive, KeyRound, Layers3,
  LayoutDashboard, LoaderCircle, Lock, LogOut, Mail, Menu, Monitor, Moon,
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

const regions = ['eastasia', 'southeastasia', 'japaneast', 'koreacentral', 'westus3', 'eastus', 'westeurope'];
const sizeCatalog = [
  { id: 'Standard_B1s', desc: '1 vCPU · 1 GB (x64)' },
  { id: 'Standard_B1ms', desc: '1 vCPU · 2 GB (x64)' },
  { id: 'Standard_B2s', desc: '2 vCPU · 4 GB (x64)' },
  { id: 'Standard_B2pts_v2', desc: '2 vCPU · 1 GB (ARM64 高性价比)' },
  { id: 'Standard_D2ps_v5', desc: '2 vCPU · 8 GB (ARM64 Ampere)' },
  { id: 'Standard_D2s_v5', desc: '2 vCPU · 8 GB (x64)' },
  { id: 'Standard_D4s_v5', desc: '4 vCPU · 16 GB (x64)' },
];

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
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>即将从 Azure 永久销毁以下实例：</p>
        <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', maxHeight: 140, overflowY: 'auto' }}>
          {targets.map((t) => (
            <div key={t.id} className="mono" style={{ fontSize: 12, padding: '3px 0', color: 'var(--text-primary)' }}>
              • {t.name} <span style={{ color: 'var(--text-muted)' }}>({t.publicIp || t.privateIp || t.location})</span>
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
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const parsed = JSON.parse(value);
      await api('/api/accounts', { method: 'POST', body: JSON.stringify(parsed) });
      await onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="导入 Azure 服务主体凭据" onClose={onClose}>
      <div className="modal-body stack-md">
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
          粘贴单个 JSON 对象或数组，可选填 <code>email</code> 与 <code>proxy</code>（支持 socks5:// 与 socks5h://）。凭据经 AES-256-GCM 加密保存在本机 <code>.data</code>。
        </p>
        <div>
          <label className="field-label">服务主体 JSON</label>
          <textarea
            rows="10"
            autoFocus
            className="textarea-control mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={'[\n  {\n    "email": "name@example.com",\n    "appId": "...",\n    "password": "...",\n    "tenant": "...",\n    "proxy": "socks5h://127.0.0.1:1080"\n  }\n]'}
          />
        </div>
        {error && <div className="badge badge-danger" style={{ borderRadius: 8, padding: '8px 12px' }}><CircleAlert size={15} /> {error}</div>}
      </div>
      <footer className="modal-foot">
        <button type="button" className="btn btn-secondary" onClick={onClose}>取消</button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={!value.trim() || busy}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />} 验证并导入
        </button>
      </footer>
    </Modal>
  );
}

function CreateVm({ accounts, sshKeys, onClose, onDone }) {
  const [subscriptions, setSubscriptions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    accountId: accounts[0]?.id || '',
    subscriptionId: '',
    resourceGroup: 'azure-fleet-rg',
    name: '',
    location: 'eastasia',
    image: 'ubuntu',
    size: 'Standard_B1s',
    spot: false,
    username: 'azureuser',
    password: '',
    sshPublicKey: sshKeys[0]?.publicKey || '',
    ports: ['22', '443'],
    allowAllPorts: false,
    // 默认开启 Linux root 密码登录！
    enableRoot: true,
    rootPassword: '',
    customData: '',
  });

  useEffect(() => {
    if (!form.accountId) return;
    setSubscriptions([]);
    api(`/api/accounts/${form.accountId}/subscriptions`)
      .then((rows) => {
        setSubscriptions(rows);
        setForm((old) => ({ ...old, subscriptionId: rows[0]?.id || '' }));
      })
      .catch((err) => setError(err.message));
  }, [form.accountId]);

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });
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
      onDone(`虚拟机 ${result.name} 已创建（IP: ${result.publicIp}）${result.rootEnabled ? '，已自动开通 root 登录' : ''}${result.spot ? ' [Spot 竞价]' : ''}`);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const isWindows = form.image === 'windows';

  return (
    <Modal title="创建虚拟机实例" eyebrow="PROVISION COMPUTE" onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="modal-body form-grid">
          <div>
            <label className="field-label">Azure 账号</label>
            <select className="select-control" value={form.accountId} onChange={update('accountId')}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email || a.name}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">目标订阅</label>
            <select className="select-control" required value={form.subscriptionId} onChange={update('subscriptionId')}>
              <option value="">选择订阅</option>
              {subscriptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">虚拟机名称</label>
            <input className="input-control mono" required pattern="[a-zA-Z0-9-]{1,64}" value={form.name} onChange={update('name')} placeholder="hk-node-01" />
          </div>
          <div>
            <label className="field-label">资源组</label>
            <input className="input-control mono" required value={form.resourceGroup} onChange={update('resourceGroup')} />
          </div>
          <div>
            <label className="field-label">部署区域</label>
            <select className="select-control" value={form.location} onChange={update('location')}>
              {regions.map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">实例规格 (含 x64 与 ARM64)</label>
            <select className="select-control mono" value={form.size} onChange={update('size')}>
              {sizeCatalog.map((s) => <option key={s.id} value={s.id}>{s.id} · {s.desc}</option>)}
            </select>
          </div>
          <div>
            <label className="field-label">系统镜像</label>
            <select className="select-control" value={form.image} onChange={updateImage}>
              <option value="ubuntu">Ubuntu 24.04 LTS (自动适配 x64/ARM64)</option>
              <option value="debian">Debian 12 (自动适配 x64/ARM64)</option>
              <option value="windows">Windows Server 2022 (仅 x64)</option>
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>启用 Spot 抢占式竞价实例</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>计算单价低至 1~2 折，适合测试或无状态节点</div>
            </div>
            <button type="button" className={`switch-btn ${form.spot ? 'on' : ''}`} onClick={() => setForm({ ...form, spot: !form.spot })}><span /></button>
          </div>

          <div>
            <label className="field-label">管理员用户名</label>
            <input className="input-control mono" required value={form.username} onChange={update('username')} />
          </div>
          <div>
            <label className="field-label">管理员密码 {!isWindows && form.sshPublicKey.trim() && !form.enableRoot ? '(可选)' : '(至少 12 位)'}</label>
            <input
              className="input-control mono"
              required={isWindows || !form.sshPublicKey.trim() || (form.enableRoot && !form.rootPassword.trim())}
              minLength="12"
              type="password"
              value={form.password}
              onChange={update('password')}
              placeholder="输入至少 12 位复杂密码"
            />
          </div>

          {/* 默认开启的 Root 密码登录开关 */}
          {!isWindows && (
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
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <label className="field-label" style={{ margin: 0 }}>SSH 公钥 (可选，可从公钥簿快速填入)</label>
                {sshKeys.length > 0 && (
                  <select
                    className="select-control"
                    style={{ width: 'auto', padding: '4px 10px', fontSize: 12 }}
                    onChange={(e) => setForm({ ...form, sshPublicKey: e.target.value })}
                    value={form.sshPublicKey}
                  >
                    <option value="">-- 不使用公钥 / 手动粘贴 --</option>
                    {sshKeys.map((k) => <option key={k.id} value={k.publicKey}>{k.name}</option>)}
                  </select>
                )}
              </div>
              <input
                className="input-control mono"
                value={form.sshPublicKey}
                onChange={update('sshPublicKey')}
                placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... (留空仅用密码)"
              />
            </div>
          )}

          {/* NSG 入站端口与全端口开关 */}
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
          <button className="btn btn-primary" disabled={busy || !form.subscriptionId}>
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
  const [email, setEmail] = useState(account.email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/accounts/${account.id}/profile`, { method: 'PATCH', body: JSON.stringify({ email }) });
      await onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="设置账号邮箱备注" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body stack-md">
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>设置后将在列表与通知告警中作为该服务主体的显示名称。</p>
          <div>
            <label className="field-label">账号邮箱</label>
            <input className="input-control" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ops@example.com" />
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

function SubscriptionPage({ context, onBack }) {
  const [detail, setDetail] = useState(null);
  const [cost, setCost] = useState(null);
  const [costError, setCostError] = useState('');
  const [costLoading, setCostLoading] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [location, setLocation] = useState('eastasia');
  const [quotas, setQuotas] = useState([]);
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

  const loadQuotas = async () => {
    setQuotaLoading(true);
    setQuotaError('');
    try {
      setQuotas(await api(`${base}/quotas?location=${encodeURIComponent(location)}`));
    } catch (err) {
      setQuotaError(err.message);
      setQuotas([]);
    } finally {
      setQuotaLoading(false);
    }
  };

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
              <div className="kpi-icon sky"><Layers3 size={22} /></div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <h2 style={{ margin: 0, fontSize: 19 }}>{detail.name}</h2>
                  <span className="badge badge-running"><span className="badge-dot" />{detail.state}</span>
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
                  {regions.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
                <button type="button" className="btn btn-primary" onClick={loadQuotas} disabled={quotaLoading}>
                  {quotaLoading ? <LoaderCircle className="spin" size={15} /> : <Search size={15} />} 查询配额
                </button>
                {quotas.length > 0 && (
                  <>
                    <input className="input-control" style={{ width: 170 }} value={quotaSearch} onChange={(e) => setQuotaSearch(e.target.value)} placeholder="筛选配额名称…" />
                    <button type="button" className={`btn btn-sm ${quotaOnlyUsed ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setQuotaOnlyUsed(!quotaOnlyUsed)}>仅看已使用</button>
                  </>
                )}
              </div>
            </div>
            {quotaError && <div style={{ padding: 16, color: 'var(--danger-text)', fontSize: 13 }}>{quotaError}</div>}
            {quotas.length > 0 ? (
              <div className="table-scroll">
                <table className="fleet-table">
                  <thead><tr><th>配额名称</th><th>提供程序</th><th>已使用</th><th>上限</th><th>使用率</th></tr></thead>
                  <tbody>
                    {visibleQuotas.map((q) => {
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
            ) : !quotaLoading && (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>选择区域并点击「查询配额」获取实时水位</div>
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
  const [accounts, setAccounts] = useState([]);
  const [vms, setVms] = useState([]);
  const [sshKeys, setSshKeys] = useState([]);
  const [errors, setErrors] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [regionFilter, setRegionFilter] = useState('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [loading, setLoading] = useState(true);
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

  const [accountOverviews, setAccountOverviews] = useState({});
  const [accountCosts, setAccountCosts] = useState({});
  const [subscriptionContext, setSubscriptionContext] = useState(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try { localStorage.setItem('azure-fleet-theme', theme); } catch {}
  }, [theme]);

  useEffect(() => {
    onAuthRequiredCallback = () => setAuthState((s) => ({ ...s, enabled: true, authenticated: false }));
    return () => { onAuthRequiredCallback = null; };
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4400);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadAccounts = async (force = false) => {
    const rows = await api('/api/accounts');
    setAccounts(rows);
    const summaries = await Promise.allSettled(rows.map((acc) => api(`/api/accounts/${acc.id}/overview${force ? '?refresh=1' : ''}`)));
    const map = {};
    summaries.forEach((res, idx) => {
      map[rows[idx].id] = res.status === 'fulfilled' ? res.value : { ...rows[idx], status: 'error', error: res.reason.message, subscriptions: [] };
    });
    setAccountOverviews(map);
    setAccounts((cur) => cur.map((acc) => (map[acc.id]?.email ? { ...acc, name: map[acc.id].name, email: map[acc.id].email } : acc)));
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
    setLoading(true);
    try {
      const data = await api(`/api/vms${force ? '?refresh=1' : ''}`);
      setVms(data.items);
      setErrors(data.errors);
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

  const filtered = useMemo(() => vms.filter((vm) => {
    if (statusFilter === 'running' && vm.powerState !== 'running') return false;
    if (statusFilter === 'deallocated' && vm.powerState !== 'deallocated') return false;
    if (regionFilter !== 'all' && vm.location !== regionFilter) return false;
    if (accountFilter !== 'all' && vm.accountId !== accountFilter) return false;
    return [vm.name, vm.publicIp, vm.privateIp, vm.size, vm.accountName, vm.subscriptionName, vm.resourceGroup, vm.location]
      .join(' ')
      .toLowerCase()
      .includes(search.toLowerCase());
  }), [vms, search, statusFilter, regionFilter, accountFilter]);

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
      if (!map[vm.location]) map[vm.location] = { total: 0, running: 0 };
      map[vm.location].total += 1;
      if (vm.powerState === 'running') map[vm.location].running += 1;
    });
    return Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  })();

  const pageMeta = {
    overview: ['核心工作台 / 全局概览', '全局资源与运行概览'],
    vms: ['核心工作台 / 虚拟机实例', '跨账号虚拟机实例'],
    accounts: ['核心工作台 / 账号与订阅', 'Azure 服务主体与订阅'],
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
            <div className="brand-sub">多订阅云主机控制台</div>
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
              <span><i className="encrypt-dot" />AES-256-GCM</span>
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
                    <div><div className="kpi-label">已绑定服务主体</div><div className="kpi-value tabular">{accounts.length}</div></div>
                    <div className="kpi-icon violet"><ShieldCheck size={20} /></div>
                  </div>
                  <div className="kpi-foot">
                    <span>{sshKeys.length} 把 SSH 公钥已存</span>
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
                                <button type="button" className="text-link" style={{ color: 'var(--text-primary)', fontWeight: 600 }} onClick={() => openVmDetail(vm)}>{vm.name}</button>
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
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                            <strong style={{ color: 'var(--text-primary)' }}>{loc}</strong>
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
                  <div className="seg-group">
                    <button type="button" className={`seg-btn ${statusFilter === 'all' ? 'active' : ''}`} onClick={() => setStatusFilter('all')}>全部 ({vms.length})</button>
                    <button type="button" className={`seg-btn ${statusFilter === 'running' ? 'active' : ''}`} onClick={() => setStatusFilter('running')}>运行中 ({runningCount})</button>
                    <button type="button" className={`seg-btn ${statusFilter === 'deallocated' ? 'active' : ''}`} onClick={() => setStatusFilter('deallocated')}>已释放 ({vms.filter((v) => v.powerState === 'deallocated').length})</button>
                  </div>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => loadVms(true)}>
                    <RefreshCw size={14} className={loading ? 'spin' : ''} /> 从 Azure 刷新
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                  <input className="input-control" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索名称、公网 IP、规格或资源组…" />
                  <select className="select-control" value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)}>
                    <option value="all">全部账号</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.email || a.name}</option>)}
                  </select>
                  <select className="select-control" value={regionFilter} onChange={(e) => setRegionFilter(e.target.value)}>
                    <option value="all">全部区域</option>
                    {regions.map((r) => <option key={r} value={r}>{r}</option>)}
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
                              <div className="kpi-icon sky" style={{ width: 34, height: 34 }}>{vm.os === 'Windows' ? <Monitor size={16} /> : <Server size={16} />}</div>
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <button type="button" className="text-link" style={{ color: 'var(--text-primary)', fontWeight: 600, fontSize: 14 }} onClick={() => openVmDetail(vm)}>{vm.name}</button>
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
                          <td style={{ textAlign: 'right', position: 'relative' }} onClick={(e) => e.stopPropagation()}>
                            <button type="button" className="icon-btn-ghost" onClick={() => setMenu(menu === vm.id ? null : vm.id)}>
                              <MoreHorizontal size={18} />
                            </button>
                            {menu === vm.id && (
                              <div className="dropdown-menu">
                                <button type="button" className="dropdown-item" onClick={() => openVmDetail(vm)}><Terminal size={15} /> 详情与在线终端</button>
                                <button type="button" className="dropdown-item" onClick={() => handleRotatePublicIp(vm)}><RefreshCw size={15} /> 更换静态公网 IP</button>
                                <button type="button" className="dropdown-item" onClick={() => executeVmAction('start', [vm])}><Play size={15} /> 启动</button>
                                <button type="button" className="dropdown-item" onClick={() => executeVmAction('restart', [vm])}><RotateCw size={15} /> 重启</button>
                                <button type="button" className="dropdown-item" onClick={() => executeVmAction('deallocate', [vm])}><Square size={15} /> 停止并释放</button>
                                <button type="button" className="dropdown-item danger" onClick={() => { setMenu(null); setModal({ type: 'confirmDeleteVms', targets: [vm] }); }}><Trash2 size={15} /> 删除实例与磁盘</button>
                              </div>
                            )}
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
                      <div className="kpi-icon sky"><Server size={22} /></div>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <h2 style={{ margin: 0, fontSize: 20 }}>{vmDetail.name}</h2>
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
                        <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}><Activity size={17} /> 本月公网流量监控 (Azure Monitor)</h3>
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
                              <ShieldCheck size={17} /> 网络安全组 (NSG) 端口规则 {nsg ? `· ${nsg.name}` : '· 未绑定 (添加规则时自动创建绑定)'}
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

          {/* Accounts */}
          {activePage === 'accounts' && (
            <div className="stack-lg">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16 }}>已绑定的服务主体账号 ({accounts.length})</h2>
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>点击订阅条目可查看月度账单明细与区域 vCPU 配额</p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => loadAccounts(true)}><RefreshCw size={15} /> 刷新连接</button>
                  <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'import' })}><Plus size={16} /> 添加账号</button>
                </div>
              </div>

              <div className="two-col-grid">
                {accounts.map((account) => {
                  const overview = accountOverviews[account.id];
                  const accountVms = vms.filter((v) => v.accountId === account.id);
                  const connected = overview?.status === 'connected';
                  const accountCost = accountCosts[account.id];
                  return (
                    <article className="surface-card" key={account.id} style={{ padding: 20, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
                      <div className="stack-md">
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                          <div>
                            <h3 style={{ margin: 0, fontSize: 16 }}>{overview?.email || account.email || account.name}</h3>
                            <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                              {overview?.displayName || account.name} · AppID {account.appId.slice(0, 8)}…
                            </div>
                          </div>
                          <span className={`badge ${connected ? 'badge-running' : 'badge-warn'}`}>
                            <span className="badge-dot" />{overview ? (connected ? '连接正常' : '连接异常') : '检查中'}
                          </span>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, padding: 12, borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)' }}>
                          <div><div style={{ fontSize: 12, color: 'var(--text-muted)' }}>订阅数</div><strong style={{ fontSize: 17 }}>{overview?.subscriptionCount ?? '—'}</strong></div>
                          <div><div style={{ fontSize: 12, color: 'var(--text-muted)' }}>虚拟机</div><strong style={{ fontSize: 17 }}>{accountVms.length}</strong></div>
                          <div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>本月账单</div>
                            {accountCost && !accountCost.loading && !accountCost.error ? (
                              <strong style={{ fontSize: 14, color: 'var(--accent)' }}>
                                {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency, maximumFractionDigits: 2 }).format(accountCost.actual)}
                              </strong>
                            ) : (
                              <button type="button" className="text-link" style={{ fontSize: 12 }} onClick={() => loadAccountCost(account)}>
                                {accountCost?.loading ? '查询中…' : '点击查询'}
                              </button>
                            )}
                          </div>
                        </div>

                        {overview?.error && <div style={{ fontSize: 12, color: 'var(--danger-text)' }}><CircleAlert size={14} /> {overview.error}</div>}

                        {overview?.subscriptions?.length > 0 && (
                          <div className="stack-md" style={{ gap: 8 }}>
                            {overview.subscriptions.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => { setSubscriptionContext({ account: { ...account, ...overview }, subscription: sub }); setActivePage('subscriptionDetail'); }}
                                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, background: 'var(--bg-surface)', border: '1px solid var(--border-base)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left' }}
                              >
                                <div>
                                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{sub.name}</div>
                                  <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>{sub.quotaId || 'Subscription'}</div>
                                </div>
                                <ChevronRight size={16} style={{ color: 'var(--accent)' }} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-base)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>代理：{account.proxy || '全局默认'}</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setModal({ type: 'profile', account })}><Mail size={14} /> 邮箱</button>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => setModal({ type: 'proxy', account })}><Settings size={14} /> 代理</button>
                          <button type="button" className="icon-btn-ghost" title="复制 App ID" onClick={() => { copyToClipboard(account.appId); setToast({ type: 'success', message: '已复制 App ID' }); }}><Copy size={15} /></button>
                          <button type="button" className="icon-btn-ghost" style={{ color: 'var(--danger-text)' }} title="移除账号" onClick={() => setModal({ type: 'confirmRemoveAccount', account })}><Trash2 size={15} /></button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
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

              {/* SSH Keybook */}
              <section className="surface-card" style={{ padding: 24 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>SSH 公钥簿 ({sshKeys.length})</h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>保存常用 SSH 公钥，新建 Linux 虚拟机时可一键选填</p>
                {sshKeys.length > 0 && (
                  <div className="stack-md" style={{ marginBottom: 16 }}>
                    {sshKeys.map((k) => (
                      <div key={k.id} style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--bg-subtle)', border: '1px solid var(--border-base)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{k.name}</div>
                          <div className="mono" style={{ fontSize: 12, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.publicKey}</div>
                        </div>
                        <button
                          type="button"
                          className="icon-btn-ghost"
                          style={{ color: 'var(--danger-text)' }}
                          onClick={async () => {
                            await api(`/api/ssh-keys/${k.id}`, { method: 'DELETE' });
                            await loadSshKeys();
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <form
                  className="stack-md"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await api('/api/ssh-keys', { method: 'POST', body: JSON.stringify({ name: newKeyName, publicKey: newKeyValue }) });
                      setNewKeyName('');
                      setNewKeyValue('');
                      await loadSshKeys();
                      setToast({ type: 'success', message: 'SSH 公钥已加入密钥簿' });
                    } catch (err) {
                      setToast({ type: 'error', message: err.message });
                    }
                  }}
                >
                  <div className="form-grid">
                    <input className="input-control" required value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} placeholder="备注名称（如 MacBook Pro）" />
                    <input className="input-control mono" required value={newKeyValue} onChange={(e) => setNewKeyValue(e.target.value)} placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5..." />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button className="btn btn-primary"><Plus size={15} /> 添加公钥</button>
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

              {/* Global Proxy & Cache */}
              <section className="surface-card" style={{ padding: 24 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: 16 }}>全局 SOCKS5 / SOCKS5H 代理与本地缓存</h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--text-muted)' }}>当前全局代理：<code>{settings.proxy || '直连'}</code> · 内存有效缓存 {cacheInfo.validCount} 项</p>
                <form
                  className="stack-md"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      await api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy: globalProxyInput }) });
                      setGlobalProxyInput('');
                      await loadSettings();
                      setToast({ type: 'success', message: '全局代理已验证并保存' });
                    } catch (err) {
                      setToast({ type: 'error', message: err.message });
                    }
                  }}
                >
                  <input className="input-control mono" value={globalProxyInput} onChange={(e) => setGlobalProxyInput(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" />
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                    <button type="button" className="btn btn-danger" onClick={() => setModal({ type: 'confirmClearCache' })}>
                      <Trash2 size={15} /> 清除资源缓存
                    </button>
                    <div style={{ display: 'flex', gap: 8 }}>
                      {settings.proxy && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={async () => {
                            await api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy: '' }) });
                            await loadSettings();
                            setToast({ type: 'success', message: '全局代理已清除' });
                          }}
                        >
                          清除代理
                        </button>
                      )}
                      <button className="btn btn-primary" disabled={!globalProxyInput.trim()}>测试并保存代理</button>
                    </div>
                  </div>
                </form>
              </section>
            </div>
          )}
        </main>
      </div>

      {modal?.type === 'import' && <ImportAccounts onClose={() => setModal(null)} onDone={loadAccounts} />}
      {modal?.type === 'create' && <CreateVm accounts={accounts} sshKeys={sshKeys} onClose={() => setModal(null)} onDone={(message) => { setToast({ type: 'success', message }); setTimeout(loadVms, 2500); }} />}
      {modal?.type === 'proxy' && <ProxySettings account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
      {modal?.type === 'profile' && <AccountProfile account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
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
          title="从面板移除此服务主体？"
          description={`将从本地加密文件中移除账号 ${modal.account.email || modal.account.name}。Azure 云端资源不会被删除。`}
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

createRoot(document.getElementById('root')).render(<App />);
