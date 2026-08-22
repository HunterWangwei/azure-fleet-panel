import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, BarChart3, Box, Check, ChevronRight, CircleAlert, Cloud, Copy, Cpu, DollarSign,
  Globe2, HardDrive, Layers3, LayoutDashboard, LoaderCircle, Mail, MapPin,
  MoreHorizontal, Network, Play, Plus, Power, RefreshCw, RotateCw, Search,
  Server, Settings, ShieldCheck, Square, Tag, Trash2, Upload, Users, X,
} from 'lucide-react';
import './styles.css';

const api = async (url, options = {}) => {
  const response = await fetch(url, { ...options, headers: { 'content-type': 'application/json', ...options.headers } });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data;
};

const stateLabel = { running: '运行中', stopped: '已停止', deallocated: '已释放', starting: '启动中', unknown: '未知' };
const regions = ['eastasia', 'southeastasia', 'japaneast', 'koreacentral', 'westus3', 'eastus', 'westeurope'];
const sizes = ['Standard_B1s', 'Standard_B1ms', 'Standard_B2s', 'Standard_D2s_v5', 'Standard_D4s_v5'];

function Toast({ toast, dismiss }) {
  if (!toast) return null;
  return <div className={`toast ${toast.type || ''}`}><span>{toast.message}</span><button onClick={dismiss}><X size={16} /></button></div>;
}

function Modal({ title, children, onClose, wide }) {
  return <div className="backdrop" onMouseDown={onClose}>
    <section className={`modal ${wide ? 'wide' : ''}`} onMouseDown={(event) => event.stopPropagation()}>
      <header><div><span className="eyebrow">AZURE FLEET</span><h2>{title}</h2></div><button className="icon-btn" onClick={onClose}><X size={19} /></button></header>
      {children}
    </section>
  </div>;
}

function ImportAccounts({ onClose, onDone }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const parsed = JSON.parse(value);
      await api('/api/accounts', { method: 'POST', body: JSON.stringify(parsed) });
      await onDone(); onClose();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal title="导入服务主体" onClose={onClose}>
    <div className="modal-body">
      <p className="muted">粘贴单个 JSON 对象或对象数组。可选填 <code>proxy</code>，支持 socks5:// 与 socks5h://。凭据只发送到本机服务，并加密保存在 <code>.data</code>。</p>
      <label className="field"><span>账号 JSON</span><textarea rows="11" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={'[\n  {\n    "email": "name@example.com",\n    "appId": "...",\n    "password": "...",\n    "tenant": "...",\n    "proxy": "socks5h://127.0.0.1:1080"\n  }\n]'} /></label>
      {error && <div className="inline-error"><CircleAlert size={16} />{error}</div>}
    </div>
    <footer className="modal-footer"><button className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" onClick={submit} disabled={!value.trim() || busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Upload size={17} />}验证并导入</button></footer>
  </Modal>;
}

function CreateVm({ accounts, onClose, onDone }) {
  const [subscriptions, setSubscriptions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ accountId: accounts[0]?.id || '', subscriptionId: '', resourceGroup: 'azure-fleet-rg', name: '', location: 'eastasia', image: 'ubuntu', size: 'Standard_B1s', username: 'azureuser', password: '', allowAllPorts: true, enableRoot: false, rootPassword: '' });
  useEffect(() => {
    if (!form.accountId) return;
    setSubscriptions([]);
    api(`/api/accounts/${form.accountId}/subscriptions`).then((rows) => {
      setSubscriptions(rows); setForm((old) => ({ ...old, subscriptionId: rows[0]?.id || '' }));
    }).catch((err) => setError(err.message));
  }, [form.accountId]);
  const update = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const updateImage = (event) => setForm({ ...form, image: event.target.value, ...(event.target.value === 'windows' ? { enableRoot: false, rootPassword: '' } : {}) });
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await api('/api/vms', { method: 'POST', body: JSON.stringify(form) }); onDone(`虚拟机 ${result.name} 已创建${result.allowAllPorts ? '，NSG 已放行全部入站端口' : ''}${result.rootEnabled ? '，root 登录已启用' : ''}`); onClose(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal title="创建虚拟机" onClose={onClose} wide>
    <form onSubmit={submit}>
      <div className="modal-body form-grid">
        <label className="field"><span>Azure 账号</span><select value={form.accountId} onChange={update('accountId')}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="field"><span>订阅</span><select required value={form.subscriptionId} onChange={update('subscriptionId')}><option value="">选择订阅</option>{subscriptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field"><span>虚拟机名称</span><input required pattern="[a-zA-Z0-9-]{1,64}" value={form.name} onChange={update('name')} placeholder="web-prod-01" /></label>
        <label className="field"><span>资源组</span><input required value={form.resourceGroup} onChange={update('resourceGroup')} /></label>
        <label className="field"><span>区域</span><select value={form.location} onChange={update('location')}>{regions.map((r) => <option key={r}>{r}</option>)}</select></label>
        <label className="field"><span>规格</span><select value={form.size} onChange={update('size')}>{sizes.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="field"><span>系统镜像</span><select value={form.image} onChange={updateImage}><option value="ubuntu">Ubuntu 24.04 LTS</option><option value="debian">Debian 12</option><option value="windows">Windows Server 2022</option></select></label>
        <div className="field info-field"><span>将自动创建</span><div>VNet · 公网 IP · 网卡 · Standard SSD</div></div>
        <label className="field"><span>管理员用户名</span><input required value={form.username} onChange={update('username')} /></label>
        <label className="field"><span>管理员密码</span><input required minLength="12" type="password" value={form.password} onChange={update('password')} placeholder="至少 12 位复杂密码" /></label>
        <div className="root-access security-access full"><label className="switch-row"><input type="checkbox" checked={form.allowAllPorts} onChange={(event) => setForm({ ...form, allowAllPorts: event.target.checked })} /><span className="switch"><i></i></span><span><strong>创建安全组并放行全部入站端口</strong><small>来源 Any · 协议 Any · 目标端口 Any，并自动绑定到虚拟机网卡</small></span></label>{form.allowAllPorts && <div className="danger-warning"><CircleAlert size={15} /><span><strong>高风险配置</strong>：该虚拟机的所有服务会直接暴露到公网，建议创建完成后尽快收紧规则。</span></div>}</div>
        <div className="root-access full"><label className="switch-row"><input type="checkbox" checked={form.enableRoot} disabled={form.image === 'windows'} onChange={(event) => setForm({ ...form, enableRoot: event.target.checked, rootPassword: event.target.checked ? form.rootPassword : '' })} /><span className="switch"><i></i></span><span><strong>创建后开启 root 密码登录</strong><small>通过 Azure Run Command 修改 sshd_config 并重启 SSH 服务</small></span></label>{form.enableRoot && <label className="field root-password"><span>root 密码</span><input required minLength="12" maxLength="72" type="password" autoComplete="new-password" value={form.rootPassword} onChange={update('rootPassword')} placeholder="输入至少 12 位复杂密码" /></label>}<div className="root-warning"><CircleAlert size={15} />直接开放 root 密码登录会增加暴力破解风险，请同时限制 NSG 来源地址。</div></div>
        {error && <div className="inline-error full"><CircleAlert size={16} />{error}</div>}
      </div>
      <footer className="modal-footer"><button type="button" className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={busy || !form.subscriptionId}>{busy ? <LoaderCircle className="spin" size={17} /> : <Plus size={17} />}开始创建</button></footer>
    </form>
  </Modal>;
}

function ProxySettings({ account, onClose, onDone }) {
  const [proxy, setProxy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api(`/api/accounts/${account.id}/proxy`, { method: 'PATCH', body: JSON.stringify({ proxy }) });
      await onDone(); onClose();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal title={`代理设置 · ${account.name}`} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body">
        <p className="muted"><code>socks5://</code> 在本机解析域名；<code>socks5h://</code> 由代理服务器解析域名。留空保存可清除账号代理。</p>
        <label className="field"><span>SOCKS5 代理地址</span><input autoFocus value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" /></label>
        {account.proxy && <div className="current-proxy">当前配置：<code>{account.proxy}</code></div>}
        {error && <div className="inline-error"><CircleAlert size={16} />{error}</div>}
      </div>
      <footer className="modal-footer"><button type="button" className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}测试并保存</button></footer>
    </form>
  </Modal>;
}

function GlobalProxySettings({ settings, onDone }) {
  const [proxy, setProxy] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const save = async (event) => {
    event.preventDefault(); setBusy(true); setMessage(null);
    try {
      const result = await api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy }) });
      setProxy(''); await onDone();
      setMessage({ type: 'success', text: result.tested ? '代理连接测试通过，配置已保存。' : '配置已保存；导入账号后可执行 Azure 连接测试。' });
    } catch (err) { setMessage({ type: 'error', text: err.message }); } finally { setBusy(false); }
  };
  return <form className="global-proxy-form" onSubmit={save}>
    <div className="proxy-summary"><span>当前全局代理</span><strong>{settings.proxy || '未配置（直连）'}</strong>{settings.source === 'environment' && <small>来自环境变量</small>}</div>
    <label className="field"><span>新代理地址</span><input value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="socks5h://user:password@127.0.0.1:1080" /></label>
    {message && <div className={`form-message ${message.type}`}>{message.type === 'error' ? <CircleAlert size={15} /> : <Check size={15} />}{message.text}</div>}
    <div className="proxy-actions">{settings.proxy && <button type="button" className="btn secondary" disabled={busy} onClick={() => { setProxy(''); api('/api/settings/proxy', { method: 'PATCH', body: JSON.stringify({ proxy: '' }) }).then(onDone).then(() => setMessage({ type: 'success', text: '全局代理已清除。' })).catch((err) => setMessage({ type: 'error', text: err.message })); }}>清除代理</button>}<button className="btn primary" disabled={busy || !proxy.trim()}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}测试并保存</button></div>
  </form>;
}

function DetailItem({ label, value, mono = false }) {
  return <div className="detail-item"><dt>{label}</dt><dd className={mono ? 'mono' : ''}>{value ?? '—'}</dd></div>;
}

function AccountProfile({ account, onClose, onDone }) {
  const [email, setEmail] = useState(account.email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await api(`/api/accounts/${account.id}/profile`, { method: 'PATCH', body: JSON.stringify({ email }) }); await onDone(); onClose(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return <Modal title="设置账号邮箱" onClose={onClose}><form onSubmit={submit}><div className="modal-body"><p className="muted">Contributor 服务主体通常无权读取 Entra 用户邮箱。这里设置的邮箱将作为面板中的账号名称。</p><label className="field"><span>账号邮箱</span><input type="email" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" /></label>{error && <div className="inline-error"><CircleAlert size={16} />{error}</div>}</div><footer className="modal-footer"><button type="button" className="btn secondary" onClick={onClose}>取消</button><button className="btn primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}保存</button></footer></form></Modal>;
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
    setQuotaLoading(true); setQuotaError('');
    try { setQuotas(await api(`${base}/quotas?location=${encodeURIComponent(location)}`)); }
    catch (err) { setQuotaError(err.message); setQuotas([]); } finally { setQuotaLoading(false); }
  };
  const money = (value) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: cost?.currency || 'USD', maximumFractionDigits: 2 }).format(value || 0);
  const visibleQuotas = useMemo(() => quotas.filter((quota) => (!quotaOnlyUsed || quota.current > 0) && quota.name.toLowerCase().includes(quotaSearch.toLowerCase())), [quotas, quotaOnlyUsed, quotaSearch]);
  return <section className="detail-page subscription-page">
    <button className="back-link" onClick={onBack}><ArrowLeft size={17} />返回账号列表</button>
    {loading && !detail ? <div className="detail-loading"><LoaderCircle className="spin" />正在读取订阅与费用信息…</div> : error ? <div className="warning"><CircleAlert size={18} />{error}</div> : detail && <>
      <div className="detail-hero"><div className="detail-identity"><span className="detail-server-icon"><Layers3 size={25} /></span><div><div className="detail-title-line"><h2>{detail.name}</h2><span className="connection"><i></i>{detail.state}</span></div><p>{context.account.email || context.account.name} · {detail.id}</p></div></div></div>
      <div className="detail-summary subscription-summary"><div><Layers3 /><span>资源总数</span><strong>{detail.resourceCount}</strong></div><div><Box /><span>资源组</span><strong>{detail.resourceGroupCount}</strong></div><div><ShieldCheck /><span>额度类型</span><strong>{detail.quotaId || '未返回'}</strong></div><div><DollarSign /><span>消费限制</span><strong>{detail.spendingLimit || '未设置'}</strong></div></div>
      <div className="detail-grid">
        <section className="detail-card"><header><DollarSign size={18} /><h3>本月费用预估</h3></header>{costLoading ? <div className="permission-note"><LoaderCircle className="spin" size={18} /><div><strong>正在读取费用</strong><span>费用接口可能需要稍长时间。</span></div></div> : cost ? <><div className="cost-figures"><div><span>本月累计</span><strong>{money(cost.actual)}</strong></div><div><span>月底预估</span><strong>{money(cost.estimated)}</strong></div></div><p className="cost-note">按本月截至当前日期的日均费用推算，最终账单可能因折扣、退款和延迟入账而变化。</p><div className="cost-breakdown">{cost.breakdown.slice(0, 6).map((item) => <div key={item.type}><span>{item.type}</span><strong>{money(item.cost)}</strong></div>)}</div></> : <div className="permission-note"><CircleAlert size={17} /><div><strong>无法读取费用</strong><span>{costError || '需要 Cost Management Reader 权限。'}</span></div></div>}</section>
        <section className="detail-card"><header><BarChart3 size={18} /><h3>资源类型分布</h3></header><div className="type-list">{detail.resourceTypes.length ? detail.resourceTypes.slice(0, 10).map((item) => <div key={item.type}><span>{item.type.replace('Microsoft.', '')}</span><strong>{item.count}</strong></div>) : <div className="no-data">当前订阅没有资源</div>}</div></section>
        <section className="detail-card wide-card quota-card"><header><Cpu size={18} /><h3>区域订阅配额</h3></header><div className="quota-toolbar"><label className="field"><span>查询区域</span><select value={location} onChange={(event) => setLocation(event.target.value)}>{regions.map((region) => <option key={region}>{region}</option>)}</select></label><button className="btn primary" onClick={loadQuotas} disabled={quotaLoading}>{quotaLoading ? <LoaderCircle className="spin" size={16} /> : <Search size={16} />}查询配额</button>{quotas.length > 0 && <><div className="quota-search"><Search size={15} /><input value={quotaSearch} onChange={(event) => setQuotaSearch(event.target.value)} placeholder="筛选配额名称" /></div><label className="quota-toggle"><input type="checkbox" checked={quotaOnlyUsed} onChange={(event) => setQuotaOnlyUsed(event.target.checked)} />仅显示已使用</label></>}</div>{quotaError && <div className="inline-error"><CircleAlert size={16} />{quotaError}</div>}{quotas.length > 0 && <><div className="quota-count">显示 {visibleQuotas.length} / {quotas.length} 项</div><div className="quota-table"><div className="quota-row quota-head"><span>配额名称</span><span>提供程序</span><span>已使用</span><span>上限</span><span>使用率</span></div>{visibleQuotas.map((quota) => { const percent = quota.limit ? Math.min(100, quota.current / quota.limit * 100) : 0; return <div className="quota-row" key={`${quota.provider}-${quota.key}`}><strong>{quota.name}</strong><span>{quota.provider}</span><span>{quota.current}</span><span>{quota.limit}</span><div className="quota-meter"><i style={{ width: `${percent}%` }}></i><small>{percent.toFixed(1)}%</small></div></div>; })}</div></>}{!quotas.length && !quotaLoading && !quotaError && <div className="quota-empty">选择区域后查询 vCPU、虚拟机系列和网络资源配额。</div>}</section>
        <section className="detail-card wide-card"><header><Tag size={18} /><h3>订阅信息</h3></header><dl className="resource-info"><DetailItem label="订阅 ID" value={detail.id} mono /><DetailItem label="租户 ID" value={detail.tenantId} mono /><DetailItem label="授权来源" value={detail.authorizationSource} /><DetailItem label="状态" value={detail.state} /></dl></section>
      </div>
    </>}
  </section>;
}

function App() {
  const [activePage, setActivePage] = useState('overview');
  const [accounts, setAccounts] = useState([]);
  const [vms, setVms] = useState([]);
  const [errors, setErrors] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState(null);
  const [menu, setMenu] = useState(null);
  const [settings, setSettings] = useState({ proxy: null, source: null });
  const [cacheInfo, setCacheInfo] = useState({ validCount: 0, totalCount: 0 });
  const [vmDetail, setVmDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [accountOverviews, setAccountOverviews] = useState({});
  const [accountCosts, setAccountCosts] = useState({});
  const [subscriptionContext, setSubscriptionContext] = useState(null);
  const loadAccounts = async (force = false) => {
    const rows = await api('/api/accounts');
    setAccounts(rows);
    const summaries = await Promise.allSettled(rows.map((account) => api(`/api/accounts/${account.id}/overview${force ? '?refresh=1' : ''}`)));
    const map = {};
    summaries.forEach((result, index) => {
      map[rows[index].id] = result.status === 'fulfilled' ? result.value : { ...rows[index], status: 'error', error: result.reason.message, subscriptions: [] };
    });
    setAccountOverviews(map);
    setAccounts((current) => current.map((account) => map[account.id]?.email ? { ...account, name: map[account.id].name, email: map[account.id].email } : account));
  };
  const loadAccountCost = async (account) => {
    setAccountCosts((current) => ({ ...current, [account.id]: { loading: true } }));
    try {
      const value = await api(`/api/accounts/${account.id}/cost`);
      setAccountCosts((current) => ({ ...current, [account.id]: value }));
    } catch (error) {
      setAccountCosts((current) => ({ ...current, [account.id]: { error: error.message } }));
    }
  };
  const loadSettings = () => api('/api/settings').then(setSettings);
  const loadCacheInfo = () => api('/api/cache').then(setCacheInfo);
  const loadVms = async (force = false) => {
    setLoading(true);
    try { const data = await api(`/api/vms${force ? '?refresh=1' : ''}`); setVms(data.items); setErrors(data.errors); }
    catch (err) { setToast({ type: 'error', message: err.message }); } finally { setLoading(false); }
  };
  useEffect(() => { Promise.all([loadAccounts(), loadVms(), loadSettings()]).finally(loadCacheInfo); }, []);
  const filtered = useMemo(() => vms.filter((vm) => [vm.name, vm.accountName, vm.subscriptionName, vm.resourceGroup, vm.location].join(' ').toLowerCase().includes(search.toLowerCase())), [vms, search]);
  const selectedVms = vms.filter((vm) => selected.has(vm.id));
  const toggleAll = () => setSelected(selected.size === filtered.length ? new Set() : new Set(filtered.map((vm) => vm.id)));
  const runAction = async (action, targets = selectedVms) => {
    if (!targets.length) return;
    if (action === 'delete' && !confirm(`确定删除 ${targets.length} 台虚拟机？此操作不可撤销。`)) return;
    setToast({ message: `正在对 ${targets.length} 台虚拟机执行操作…` }); setMenu(null);
    try {
      const results = await api('/api/vms/action', { method: 'POST', body: JSON.stringify({ action, targets }) });
      const failed = results.filter((item) => !item.ok);
      setToast({ type: failed.length ? 'error' : 'success', message: failed.length ? `${results.length - failed.length} 项成功，${failed.length} 项失败：${failed[0].error}` : '操作已提交到 Azure' });
      setSelected(new Set()); setTimeout(loadVms, 2500);
    } catch (err) { setToast({ type: 'error', message: err.message }); }
  };
  const removeAccount = async (id) => {
    if (!confirm('从面板移除此账号？Azure 中的资源不会被删除。')) return;
    await api(`/api/accounts/${id}`, { method: 'DELETE' }); await loadAccounts(); await loadVms();
  };
  const running = vms.filter((vm) => vm.powerState === 'running').length;
  const openVmDetail = async (vm) => {
    setActivePage('vmDetail'); setVmDetail(null); setDetailError(''); setDetailLoading(true);
    try { setVmDetail(await api('/api/vms/details', { method: 'POST', body: JSON.stringify(vm) })); }
    catch (err) { setDetailError(err.message); } finally { setDetailLoading(false); }
  };
  const pageMeta = {
    overview: ['基础设施', '资源概览'],
    vms: ['计算资源', '虚拟机'],
    accounts: ['身份与访问', 'Azure 账号'],
    settings: ['系统', '设置'],
    vmDetail: ['虚拟机', vmDetail?.name || '实例详情'],
    subscriptionDetail: ['Azure 账号', subscriptionContext?.subscription?.name || '订阅详情'],
  }[activePage];
  const selectPage = (page) => { setActivePage(page); setSelected(new Set()); setMenu(null); };
  const vmTable = <section className="panel">
    <div className="panel-head"><div><h2>所有虚拟机</h2><p>跨账号查看和管理 Azure Compute 实例</p></div><button className="icon-btn" title="从 Azure 强制刷新" onClick={() => loadVms(true)}><RefreshCw className={loading ? 'spin' : ''} size={18} /></button></div>
    <div className="toolbar"><div className="search"><Search size={17} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索名称、账号、订阅或区域" /></div>{selected.size > 0 && <div className="bulk"><span>已选 {selected.size} 项</span><button onClick={() => runAction('start')}><Play size={15} />启动</button><button onClick={() => runAction('deallocate')}><Square size={15} />释放</button><button onClick={() => runAction('restart')}><RotateCw size={15} />重启</button><button className="danger-text" onClick={() => runAction('delete')}><Trash2 size={15} />删除</button></div>}</div>
    <div className="table-wrap"><table className="vm-table"><thead><tr><th className="check"><button onClick={toggleAll} className={`checkbox ${selected.size && selected.size === filtered.length ? 'checked' : ''}`}>{selected.size > 0 && selected.size === filtered.length && <Check size={13} />}</button></th><th>实例</th><th>状态</th><th>IP 地址</th><th>系统版本</th><th>磁盘</th><th>账号 / 订阅</th><th>区域</th><th>规格</th><th>资源组</th><th></th></tr></thead>
      <tbody>{loading && !vms.length ? <tr><td colSpan="11" className="empty"><LoaderCircle className="spin" />正在读取 Azure 资源…</td></tr> : filtered.length ? filtered.map((vm) => <tr key={vm.id}>
        <td className="check"><button onClick={() => setSelected((old) => { const next = new Set(old); next.has(vm.id) ? next.delete(vm.id) : next.add(vm.id); return next; })} className={`checkbox ${selected.has(vm.id) ? 'checked' : ''}`}>{selected.has(vm.id) && <Check size={13} />}</button></td>
        <td><button className="vm-name vm-link" onClick={() => openVmDetail(vm)}><span><Server size={17} /></span><div><strong>{vm.name}</strong><small>查看详情</small></div></button></td><td><span className={`status ${vm.powerState}`}><i></i>{stateLabel[vm.powerState] || vm.powerState}</span></td>
        <td><div className="stack ip-stack"><span>{vm.publicIp || '无公网 IP'}</span><small>{vm.privateIp || '无私网 IP'}</small></div></td><td><div className="stack"><span>{vm.os}</span><small>{vm.osVersion}</small></div></td><td><div className="stack"><span>{vm.osDiskGb ? `${vm.osDiskGb} GB 系统盘` : '系统盘未知'}</span><small>{vm.dataDiskGb ? `${vm.dataDiskGb} GB 数据盘` : '无数据盘'}</small></div></td>
        <td><div className="stack"><span>{vm.accountName}</span><small title={vm.subscriptionId}>{vm.subscriptionName}</small></div></td><td>{vm.location}</td><td><code>{vm.size}</code></td><td>{vm.resourceGroup}</td>
        <td className="row-menu"><button className="icon-btn" onClick={() => setMenu(menu === vm.id ? null : vm.id)}><MoreHorizontal size={18} /></button>{menu === vm.id && <div className="menu"><button onClick={() => runAction('start', [vm])}><Play size={15} />启动</button><button onClick={() => runAction('restart', [vm])}><RotateCw size={15} />重启</button><button onClick={() => runAction('deallocate', [vm])}><Square size={15} />停止并释放</button><button className="danger-text" onClick={() => runAction('delete', [vm])}><Trash2 size={15} />删除</button></div>}</td>
      </tr>) : <tr><td colSpan="11" className="empty"><Server />{accounts.length ? '没有找到虚拟机' : '请先导入 Azure 服务主体账号'}<button className="btn secondary" onClick={() => setModal('import')}>导入账号</button></td></tr>}</tbody></table></div>
  </section>;
  const accountCards = <div className="account-grid">{accounts.map((account) => { const overview = accountOverviews[account.id]; const accountVms = vms.filter((vm) => vm.accountId === account.id); const connected = overview?.status === 'connected'; const accountCost = accountCosts[account.id]; return <article className="account-card" key={account.id}>
    <div className="account-card-head"><span className="azure-logo">A</span><span className={`connection ${connected ? '' : 'disconnected'}`}><i></i>{overview ? connected ? '连接正常' : '连接异常' : '检查中'}</span></div>
    <h3>{overview?.email || account.email || account.name}</h3>{!overview?.email && !account.email && <button className="email-missing" onClick={() => setModal({ type: 'profile', account })}><Mail size={13} />未能自动获取邮箱，点击设置</button>}<dl><div><dt>服务主体</dt><dd>{overview?.displayName || account.name}</dd></div><div><dt>应用 ID</dt><dd>{account.appId}</dd></div><div><dt>租户 ID</dt><dd>{account.tenant}</dd></div></dl>
    <div className="account-stats"><div><strong>{overview?.subscriptionCount ?? '—'}</strong><span>订阅</span></div><div><strong>{accountVms.length}</strong><span>虚拟机</span></div><div><strong>{overview?.subscriptions?.filter((sub) => sub.state === 'Enabled').length ?? '—'}</strong><span>可用订阅</span></div></div>
    {overview?.error && <div className="account-error" title={overview.error}><CircleAlert size={13} />{overview.error}</div>}
    {overview?.subscriptions?.length > 0 && <div className="subscription-links">{overview.subscriptions.map((subscription) => <button key={subscription.id} onClick={() => { setSubscriptionContext({ account: { ...account, ...overview }, subscription }); setActivePage('subscriptionDetail'); }}><span><strong>{subscription.name}</strong><small>{subscription.quotaId || '订阅'}</small></span><ChevronRight size={15} /></button>)}</div>}
    <div className={`account-cost ${accountCost?.error ? 'cost-error' : ''}`}>{accountCost?.loading ? <><LoaderCircle className="spin" size={15} />正在查询费用…</> : accountCost?.error ? <><CircleAlert size={15} /><span title={accountCost.error}>费用不可用：{accountCost.error}</span></> : accountCost ? <><DollarSign size={16} /><span>本月 {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency, maximumFractionDigits: 2 }).format(accountCost.actual)} · 预估 {new Intl.NumberFormat('zh-CN', { style: 'currency', currency: accountCost.currency, maximumFractionDigits: 2 }).format(accountCost.estimated)}</span></> : <button onClick={() => loadAccountCost(account)}><DollarSign size={15} />查询账号预估费用</button>}</div>
    <div className="proxy-state"><span>网络代理</span><strong>{account.proxy || '直连 / 全局默认'}</strong></div>
    <div className="account-card-actions"><button className="btn secondary" onClick={() => setModal({ type: 'profile', account })}><Mail size={15} />邮箱</button><button className="btn secondary" onClick={() => setModal({ type: 'proxy', account })}><Settings size={15} />代理</button><button className="icon-btn" title="复制应用 ID" onClick={() => navigator.clipboard.writeText(account.appId)}><Copy size={15} /></button><button className="icon-btn danger-text" title="移除账号" onClick={() => removeAccount(account.id)}><Trash2 size={16} /></button></div>
  </article>; })}<button className="account-card add-card" onClick={() => setModal('import')}><Plus size={24} /><strong>添加 Azure 账号</strong><span>导入服务主体 JSON</span></button></div>;
  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Cloud size={21} /></span><span>Azure Fleet</span></div>
      <nav><button className={activePage === 'overview' ? 'active' : ''} onClick={() => selectPage('overview')}><LayoutDashboard size={18} />概览</button><button className={activePage === 'vms' || activePage === 'vmDetail' ? 'active' : ''} onClick={() => selectPage('vms')}><Server size={18} />虚拟机<span>{vms.length}</span></button><button className={activePage === 'accounts' || activePage === 'subscriptionDetail' ? 'active' : ''} onClick={() => selectPage('accounts')}><Users size={18} />账号<span>{accounts.length}</span></button></nav>
      <div className="sidebar-bottom"><button className={activePage === 'settings' ? 'active' : ''} onClick={() => selectPage('settings')}><Settings size={18} />设置</button><div className="local-badge"><span></span>本机加密存储</div></div>
    </aside>
    <main>
      <header className="topbar"><div><span className="crumb">{pageMeta[0]} /</span><h1>{pageMeta[1]}</h1></div><div className="top-actions">{!['settings', 'vmDetail', 'subscriptionDetail'].includes(activePage) && <button className="btn secondary" onClick={() => setModal('import')}><Upload size={17} />导入账号</button>}{(activePage === 'overview' || activePage === 'vms') && <button className="btn primary" onClick={() => accounts.length ? setModal('create') : setModal('import')}><Plus size={17} />创建虚拟机</button>}</div></header>
      <section className="content">
        {activePage === 'overview' && <><div className="metrics">
          <div className="metric"><span className="metric-icon cyan"><Box /></span><div><span>虚拟机总数</span><strong>{vms.length}</strong><small>跨 {accounts.length} 个账号</small></div></div>
          <div className="metric"><span className="metric-icon green"><Play /></span><div><span>运行中</span><strong>{running}</strong><small>{vms.length ? Math.round(running / vms.length * 100) : 0}% 在线</small></div></div>
          <div className="metric"><span className="metric-icon amber"><Power /></span><div><span>已停止 / 释放</span><strong>{vms.length - running}</strong><small>可批量启动</small></div></div>
          <div className="metric"><span className="metric-icon violet"><Users /></span><div><span>Azure 账号</span><strong>{accounts.length}</strong><small>{errors.length ? `${errors.length} 个异常` : '连接正常'}</small></div></div>
        </div>
        {errors.length > 0 && <div className="warning"><CircleAlert size={18} /><span>{errors.map((e) => `${e.account}: ${e.message}`).join(' · ')}</span></div>}
        {vmTable}
        <section className="accounts-strip"><div><h2>已连接账号</h2><p>服务主体凭据已加密保存在本机</p></div><div className="account-list">{accounts.map((account) => <div className="account-chip" key={account.id}><span className="azure-logo">A</span><div><strong>{account.name}</strong><small>{account.appId.slice(0, 8)}…{account.appId.slice(-4)}</small></div><button title="移除账号" onClick={() => removeAccount(account.id)}><X size={15} /></button></div>)}<button className="add-account" onClick={() => setModal('import')}><Plus size={17} />添加账号</button></div></section>
        </>}
        {activePage === 'vms' && <>{errors.length > 0 && <div className="warning"><CircleAlert size={18} /><span>{errors.map((e) => `${e.account}: ${e.message}`).join(' · ')}</span></div>}{vmTable}</>}
        {activePage === 'vmDetail' && <section className="detail-page">
          <button className="back-link" onClick={() => selectPage('vms')}><ArrowLeft size={17} />返回虚拟机列表</button>
          {detailLoading ? <div className="detail-loading"><LoaderCircle className="spin" />正在读取虚拟机详细信息…</div> : detailError ? <div className="warning"><CircleAlert size={18} /><span>{detailError}</span></div> : vmDetail && <>
            <div className="detail-hero"><div className="detail-identity"><span className="detail-server-icon"><Server size={25} /></span><div><div className="detail-title-line"><h2>{vmDetail.name}</h2><span className={`status ${vmDetail.powerState}`}><i></i>{stateLabel[vmDetail.powerState] || vmDetail.powerState}</span></div><p>{vmDetail.accountName} · {vmDetail.subscriptionName} · {vmDetail.resourceGroup}</p></div></div><div className="detail-actions"><button className="btn secondary" onClick={() => runAction('start', [vmDetail])}><Play size={16} />启动</button><button className="btn secondary" onClick={() => runAction('restart', [vmDetail])}><RotateCw size={16} />重启</button><button className="btn secondary" onClick={() => runAction('deallocate', [vmDetail])}><Square size={16} />停止并释放</button><button className="btn danger-button" onClick={() => runAction('delete', [vmDetail])}><Trash2 size={16} />删除</button></div></div>
            <div className="detail-summary"><div><Cpu /><span>实例规格</span><strong>{vmDetail.size}</strong></div><div><Globe2 /><span>公网 IP</span><strong>{vmDetail.publicIps?.join(', ') || '未分配'}</strong></div><div><Network /><span>私网 IP</span><strong>{vmDetail.privateIps?.join(', ') || '未分配'}</strong></div><div><MapPin /><span>区域 / 可用区</span><strong>{vmDetail.location}{vmDetail.zones?.length ? ` / ${vmDetail.zones.join(', ')}` : ''}</strong></div></div>
            <div className="detail-grid">
              <section className="detail-card"><header><Server size={18} /><h3>计算与系统</h3></header><dl><DetailItem label="计算机名称" value={vmDetail.computerName} /><DetailItem label="管理员用户" value={vmDetail.adminUsername} /><DetailItem label="操作系统" value={vmDetail.os} /><DetailItem label="镜像发布者" value={vmDetail.image?.publisher} /><DetailItem label="镜像 Offer / SKU" value={[vmDetail.image?.offer, vmDetail.image?.sku].filter(Boolean).join(' / ')} /><DetailItem label="镜像版本" value={vmDetail.image?.version} /><DetailItem label="预配状态" value={vmDetail.provisioningState} /><DetailItem label="VM Agent" value={vmDetail.vmAgent} /></dl></section>
              <section className="detail-card"><header><ShieldCheck size={18} /><h3>安全与诊断</h3></header><dl><DetailItem label="安全类型" value={vmDetail.securityType} /><DetailItem label="安全启动" value={vmDetail.secureBoot == null ? '未配置' : vmDetail.secureBoot ? '已启用' : '未启用'} /><DetailItem label="虚拟 TPM" value={vmDetail.vTpm == null ? '未配置' : vmDetail.vTpm ? '已启用' : '未启用'} /><DetailItem label="启动诊断" value={vmDetail.bootDiagnostics ? '已启用' : '未启用'} /><DetailItem label="许可证类型" value={vmDetail.licenseType} /><DetailItem label="创建时间" value={vmDetail.timeCreated ? new Date(vmDetail.timeCreated).toLocaleString('zh-CN') : null} /></dl></section>
              <section className="detail-card wide-card"><header><HardDrive size={18} /><h3>磁盘</h3></header><div className="resource-table"><div className="resource-row resource-head"><span>名称</span><span>用途</span><span>容量</span><span>类型</span><span>缓存</span></div>{vmDetail.disks?.map((disk) => <div className="resource-row" key={disk.id || disk.name}><strong>{disk.name}</strong><span>{disk.role === 'OS' ? '系统盘' : `数据盘 · LUN ${disk.lun}`}</span><span>{disk.sizeGb ? `${disk.sizeGb} GB` : '—'}</span><span>{disk.storageType || '—'}</span><span>{disk.caching || '—'}</span></div>)}</div></section>
              <section className="detail-card wide-card"><header><Network size={18} /><h3>网络接口</h3></header>{vmDetail.networkInterfaces?.map((nic) => <div className="nic-block" key={nic.id}><div className="nic-title"><strong>{nic.name}</strong><span>{nic.primary ? '主接口' : '辅助接口'} · MAC {nic.macAddress || '—'} · 加速网络 {nic.acceleratedNetworking ? '已启用' : '未启用'}</span></div>{nic.ipConfigurations.map((ip) => <dl className="network-grid" key={ip.name}><DetailItem label="IP 配置" value={ip.name} /><DetailItem label="公网 IP" value={ip.publicIp} mono /><DetailItem label="私网 IP" value={ip.privateIp} mono /><DetailItem label="私网分配" value={ip.privateAllocation} /><DetailItem label="子网资源 ID" value={ip.subnetId} mono /></dl>)}{nic.securityGroup && <div className="nsg-block"><div><ShieldCheck size={15} /><strong>网络安全组：{nic.securityGroup.name}</strong></div>{nic.securityGroup.rules?.map((rule) => <span key={rule.name}>{rule.name} · {rule.direction} · {rule.access} · {rule.protocol} · {rule.source} → {rule.destinationPort}</span>)}</div>}</div>)}</section>
              <section className="detail-card wide-card"><header><Tag size={18} /><h3>资源信息</h3></header><dl className="resource-info"><DetailItem label="订阅 ID" value={vmDetail.subscriptionId} mono /><DetailItem label="资源组" value={vmDetail.resourceGroup} /><DetailItem label="资源 ID" value={vmDetail.id} mono /></dl><div className="tags">{Object.entries(vmDetail.tags || {}).length ? Object.entries(vmDetail.tags).map(([key, value]) => <span key={key}>{key}: {value}</span>) : <span className="no-tags">没有资源标签</span>}</div></section>
            </div>
          </>}
        </section>}
        {activePage === 'accounts' && <section className="page-section"><div className="section-intro"><div><h2>服务主体账号</h2><p>管理用于访问 Azure 订阅的应用凭据</p></div><div className="section-actions"><button className="btn secondary" onClick={() => loadAccounts(true)}><RefreshCw size={16} />从 Azure 刷新</button><button className="btn primary" onClick={() => setModal('import')}><Plus size={17} />添加账号</button></div></div>{accountCards}</section>}
        {activePage === 'subscriptionDetail' && subscriptionContext && <SubscriptionPage context={subscriptionContext} onBack={() => selectPage('accounts')} />}
        {activePage === 'settings' && <section className="settings-layout"><div className="settings-block"><div className="setting-icon"><Settings size={20} /></div><div><h2>运行与本地缓存</h2><p>固定资源信息会持久化到本机，减少 Azure API 请求和页面等待时间。</p><dl className="settings-list"><div><dt>监听地址</dt><dd><code>127.0.0.1:8787</code></dd></div><div><dt>数据目录</dt><dd><code>.data/</code></dd></div><div><dt>有效缓存</dt><dd>{cacheInfo.validCount} 项</dd></div><div><dt>凭据加密</dt><dd><span className="connection"><i></i>AES-256-GCM 已启用</span></dd></div></dl><button className="btn secondary setting-action" onClick={async () => { if (!confirm('清除本地资源缓存？账号凭据不会被删除。')) return; await api('/api/cache', { method: 'DELETE' }); await loadCacheInfo(); setToast({ type: 'success', message: '本地资源缓存已清除' }); }}><Trash2 size={16} />清除资源缓存</button></div></div><div className="settings-block"><div className="setting-icon"><Cloud size={20} /></div><div><h2>全局 SOCKS5 代理</h2><p>所有未单独配置代理的账号都会使用这里的设置。账号级代理优先级更高。</p><GlobalProxySettings settings={settings} onDone={loadSettings} /><button className="btn secondary setting-action" onClick={() => loadVms(true)}><RefreshCw size={16} />重新检查全部连接</button></div></div></section>}
      </section>
    </main>
    {modal === 'import' && <ImportAccounts onClose={() => setModal(null)} onDone={loadAccounts} />}
    {modal === 'create' && <CreateVm accounts={accounts} onClose={() => setModal(null)} onDone={(message) => { setToast({ type: 'success', message }); setTimeout(loadVms, 3000); }} />}
    {modal?.type === 'proxy' && <ProxySettings account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
    {modal?.type === 'profile' && <AccountProfile account={modal.account} onClose={() => setModal(null)} onDone={loadAccounts} />}
    <Toast toast={toast} dismiss={() => setToast(null)} />
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
