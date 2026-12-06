import axios from 'axios';
import crypto from 'node:crypto';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { getAccountCost, listAllSubscriptionsRaw } from './azure.js';
import { getDoAccountCost, verifyDoAccount } from './digitalocean.js';
import { loadAccounts, loadSettings, maskedWebhook, saveSettings } from './store.js';

const DEDUP_WINDOW_MS = 6 * 60 * 60 * 1000;
const sentAlertFingerprints = new Map();
let schedulerTimer = null;

function buildWebhookPayload(webhookUrl, title, lines) {
  const textBody = lines.join('\n');
  const fullText = `【${title}】\n${textBody}`;
  const lower = webhookUrl.toLowerCase();

  if (lower.includes('api.telegram.org/bot')) {
    const parsed = new URL(webhookUrl);
    const chatId = parsed.searchParams.get('chat_id');
    return {
      url: `${parsed.origin}${parsed.pathname}`,
      body: { ...(chatId ? { chat_id: chatId } : {}), text: fullText },
    };
  }
  if (lower.includes('api.day.app') || lower.includes('/bark/')) {
    return {
      url: webhookUrl,
      body: { title, body: textBody, group: 'AzureFleet' },
    };
  }
  if (lower.includes('open.feishu.cn') || lower.includes('open.larksuite.com')) {
    return {
      url: webhookUrl,
      body: { msg_type: 'text', content: { text: fullText } },
    };
  }
  if (lower.includes('qyapi.weixin.qq.com')) {
    return {
      url: webhookUrl,
      body: { msgtype: 'text', text: { content: fullText } },
    };
  }
  if (lower.includes('discord.com/api/webhooks')) {
    return {
      url: webhookUrl,
      body: { content: `**${title}**\n${textBody}` },
    };
  }
  return {
    url: webhookUrl,
    body: { text: fullText, title, messages: lines, timestamp: new Date().toISOString() },
  };
}

export async function sendWebhookNotification(webhookUrl, title, lines) {
  if (!webhookUrl) throw new Error('尚未配置 Webhook 地址');
  const parsedCheck = new URL(webhookUrl);
  if (!['http:', 'https:'].includes(parsedCheck.protocol)) {
    throw new Error('Webhook 地址必须以 https:// 或 http:// 开头');
  }

  const proxy = loadSettings().proxy || process.env.AZURE_PANEL_PROXY || null;
  const agent = proxy && /^socks5h?:\/\//i.test(proxy) ? new SocksProxyAgent(proxy) : null;
  const { url, body } = buildWebhookPayload(webhookUrl, title, lines);

  const response = await axios({
    url,
    method: 'POST',
    timeout: 20000,
    proxy: false,
    validateStatus: () => true,
    ...(agent ? { httpAgent: agent, httpsAgent: agent } : {}),
    headers: { 'content-type': 'application/json' },
    data: body,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Webhook 推送返回 HTTP ${response.status}`);
  }
  return true;
}

export function getPublicAlertSettings() {
  const alerts = loadSettings().alerts || {};
  return {
    enabled: Boolean(alerts.enabled),
    webhookConfigured: Boolean(alerts.webhookUrl),
    maskedWebhook: maskedWebhook(alerts.webhookUrl),
    budgetThresholdUsd: Number(alerts.budgetThresholdUsd || 0),
    intervalMinutes: Number(alerts.intervalMinutes || 60),
    lastRunAt: alerts.lastRunAt || null,
    lastSummary: alerts.lastSummary || null,
  };
}

export async function runFleetHealthCheck({ manual = false } = {}) {
  const settings = loadSettings();
  const alertsCfg = settings.alerts || {};
  const accounts = loadAccounts();
  const findings = [];
  const threshold = Number(alertsCfg.budgetThresholdUsd || 0);

  for (const account of accounts) {
    const isDo = account.provider === 'digitalocean';
    const label = `[${isDo ? 'DO' : 'Azure'}] ${account.email || account.name}`;

    if (isDo) {
      try {
        const info = await verifyDoAccount(account);
        if (info.status !== 'active') {
          findings.push(`${label} 账户状态异常: ${info.status}${info.statusMessage ? ` (${info.statusMessage})` : ''}`);
        }
      } catch (err) {
        findings.push(`${label} Token 或连接异常: ${err.message}`);
        continue;
      }

      if (threshold > 0) {
        try {
          const cost = await getDoAccountCost(account);
          if (cost.actual >= threshold) {
            findings.push(`${label} 本月已用账单 ($${cost.actual.toFixed(2)}) 已超过阈值 $${threshold}`);
          } else if (cost.estimated >= threshold) {
            findings.push(`${label} 月底预测账单 ($${cost.estimated.toFixed(2)}) 预计超过阈值 $${threshold}`);
          }
        } catch { /* ignore billing read error */ }
      }
      continue;
    }

    try {
      const subs = await listAllSubscriptionsRaw(account);
      if (!subs.length) {
        findings.push(`${label}: 未发现任何关联订阅`);
      }
      for (const sub of subs) {
        if (sub.state !== 'Enabled') {
          findings.push(`${label} · 订阅「${sub.displayName}」状态异常: ${sub.state}`);
        }
      }
    } catch (err) {
      findings.push(`${label} 凭据或连接异常: ${err.message}`);
      continue;
    }

    if (threshold > 0) {
      try {
        const cost = await getAccountCost(account);
        if (cost.actual >= threshold) {
          findings.push(`${label} 本月累计账单 (${cost.actual.toFixed(2)} ${cost.currency}) 已超过阈值 ${threshold}`);
        } else if (cost.estimated >= threshold) {
          findings.push(`${label} 月底预测账单 (${cost.estimated.toFixed(2)} ${cost.currency}) 预计超过阈值 ${threshold}`);
        }
      } catch {
        /* Skip cost check when Cost Management Reader role is absent */
      }
    }
  }

  let notified = false;
  if (findings.length > 0 && alertsCfg.webhookUrl && (alertsCfg.enabled || manual)) {
    const fp = crypto.createHash('sha256').update(findings.join('|')).digest('hex');
    const prevTime = sentAlertFingerprints.get(fp) || 0;
    if (manual || Date.now() - prevTime > DEDUP_WINDOW_MS) {
      await sendWebhookNotification(alertsCfg.webhookUrl, 'Cloud Fleet 巡检告警', findings);
      sentAlertFingerprints.set(fp, Date.now());
      notified = true;
    }
  }

  const nextSettings = loadSettings();
  nextSettings.alerts = {
    ...(nextSettings.alerts || {}),
    lastRunAt: new Date().toISOString(),
    lastSummary: findings.length ? `发现 ${findings.length} 项异常${notified ? ' (已推送)' : ''}` : `全部 ${accounts.length} 个云账号正常`,
  };
  saveSettings(nextSettings);

  return {
    checkedAccounts: accounts.length,
    findings,
    notified,
    checkedAt: nextSettings.alerts.lastRunAt,
  };
}

export function restartMonitorScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  const alerts = loadSettings().alerts || {};
  if (!alerts.enabled || !alerts.webhookUrl) return;
  const intervalMin = Math.max(5, Number(alerts.intervalMinutes || 60));
  schedulerTimer = setInterval(() => {
    runFleetHealthCheck({ manual: false }).catch((err) => {
      console.error('[monitor] 自动巡检异常:', err.message);
    });
  }, intervalMin * 60 * 1000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
}
