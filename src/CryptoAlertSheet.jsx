import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import './mobileCrypto.css';

const PWD_STORAGE_KEY = 'whl-cloud-pwd';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function detectIosEnvironment() {
  if (typeof window === 'undefined') return { isIos: false, isStandalone: false, pushSupported: false };
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = Boolean(window.navigator.standalone || window.matchMedia?.('(display-mode: standalone)')?.matches);
  const pushSupported = Boolean('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  return { isIos, isStandalone, pushSupported };
}

function loadSavedPwd() {
  try {
    return localStorage.getItem(PWD_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export default function CryptoAlertSheet({ open, apiBase = '', onClose, onStatusChange }) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [status, setStatus] = useState(null); // { vapidPublicKey, hasBark, barkMasked, barkSound, barkLevel, pushCount, events }
  const [localSub, setLocalSub] = useState(null);
  const [pwd, setPwd] = useState(loadSavedPwd);
  const [barkInput, setBarkInput] = useState('');
  const [barkSound, setBarkSound] = useState('bell');
  const [barkLevel, setBarkLevel] = useState('timeSensitive');
  const [events, setEvents] = useState({ entry: true, addOn: true, exit: true });
  const [msg, setMsg] = useState(null); // { tone: 'ok' | 'err' | 'info', text }

  const env = detectIosEnvironment();

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/crypto-notify`, { signal: AbortSignal.timeout(10000) });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setStatus(data);
      setBarkSound(data.barkSound || 'bell');
      setBarkLevel(data.barkLevel || 'timeSensitive');
      setEvents({
        entry: data.events?.entry !== false,
        addOn: data.events?.addOn !== false,
        exit: data.events?.exit !== false,
      });
      onStatusChange?.(data);
    } catch (e) {
      setMsg({ tone: 'err', text: `读取提醒配置失败：${e.message}` });
    } finally {
      setLoading(false);
    }
  }, [apiBase, onStatusChange]);

  const checkLocalSubscription = useCallback(async () => {
    if (!env.pushSupported) return;
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw-crypto.js')
        || await navigator.serviceWorker.getRegistration('/');
      if (!reg) {
        setLocalSub(null);
        return;
      }
      const sub = await reg.pushManager.getSubscription();
      setLocalSub(sub || null);
    } catch {
      setLocalSub(null);
    }
  }, [env.pushSupported]);

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setPwd(loadSavedPwd());
    fetchConfig();
    checkLocalSubscription();
  }, [open, fetchConfig, checkLocalSubscription]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const ensurePwd = () => {
    const clean = pwd.trim();
    if (!clean) {
      setMsg({ tone: 'err', text: '请先输入看板访问密码，再保存或测试推送' });
      return null;
    }
    try {
      localStorage.setItem(PWD_STORAGE_KEY, clean);
    } catch {
      // ignore
    }
    return clean;
  };

  const postNotify = async (payload) => {
    const token = ensurePwd();
    if (!token) return null;
    const res = await fetch(`${apiBase}/api/crypto-notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    setStatus((prev) => ({ ...(prev || {}), ...data }));
    onStatusChange?.({ ...(status || {}), ...data });
    return data;
  };

  const handleToggleNativePush = async () => {
    if (!env.pushSupported) {
      setMsg({ tone: 'err', text: '当前浏览器不支持原生推送，请用 Safari「添加到主屏幕」后打开，或直接用下方 Bark 推送' });
      return;
    }
    const token = ensurePwd();
    if (!token) return;
    setPushBusy(true);
    setMsg(null);
    try {
      const reg = await navigator.serviceWorker.register('/sw-crypto.js', { scope: '/' });
      await navigator.serviceWorker.ready;

      if (localSub) {
        const ep = localSub.endpoint;
        await localSub.unsubscribe().catch(() => {});
        await postNotify({ action: 'unsubscribe', endpoint: ep });
        setLocalSub(null);
        setMsg({ tone: 'info', text: '已关闭本机 iPhone 原生推送' });
      } else {
        if (!status?.vapidPublicKey) {
          throw new Error('服务器尚未就绪 VAPID 公钥，请稍后重试');
        }
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          throw new Error('系统未授予通知权限，请在 iPhone「设置 → 通知 → 叠Buff K线」中开启');
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(status.vapidPublicKey),
        });
        await postNotify({
          action: 'subscribe',
          subscription: sub.toJSON(),
          ua: navigator.userAgent,
        });
        setLocalSub(sub);
        setMsg({ tone: 'ok', text: '✅ 本机 iPhone 原生锁屏推送已开启！点下方「发送测试推送」验证' });
      }
    } catch (e) {
      setMsg({ tone: 'err', text: `原生推送设置失败：${e.message}` });
    } finally {
      setPushBusy(false);
    }
  };

  const handleSaveSettings = async (clearBark = false) => {
    setSaving(true);
    setMsg(null);
    try {
      const payload = {
        action: 'save',
        barkSound,
        barkLevel,
        events,
      };
      if (clearBark) payload.barkUrl = '';
      else if (barkInput.trim()) payload.barkUrl = barkInput.trim();
      const res = await postNotify(payload);
      if (!res) return;
      if (clearBark || barkInput.trim()) setBarkInput('');
      setMsg({ tone: 'ok', text: clearBark ? '已清空 Bark 绑定，其他设置已保存' : '✅ 提醒配置已保存到云端' });
    } catch (e) {
      setMsg({ tone: 'err', text: e.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTestPush = async () => {
    const token = ensurePwd();
    if (!token) return;
    setTesting(true);
    setMsg(null);
    try {
      const res = await fetch(`${apiBase}/api/crypto-notify/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: '{}',
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      const r = data.result || {};
      const parts = [];
      if (r.webPush?.enabled) {
        parts.push(r.webPush.sent > 0 ? `原生推送 ✅ ${r.webPush.sent}台` : `原生推送 ❌ ${r.webPush.error || '失败'}`);
      }
      if (r.bark?.enabled) {
        parts.push(r.bark.ok ? 'Bark ✅ 已送达' : `Bark ❌ ${r.bark.error || '失败'}`);
      }
      setMsg({
        tone: data.ok ? 'ok' : 'err',
        text: parts.length ? parts.join(' · ') : '测试推送已触发，请查看 iPhone 锁屏通知',
      });
    } catch (e) {
      setMsg({ tone: 'err', text: `测试推送失败：${e.message}` });
    } finally {
      setTesting(false);
    }
  };

  const modal = (
    <div className="crypto-m-sheet-backdrop" role="dialog" aria-modal="true" aria-label="iPhone 信号推送设置" onClick={onClose}>
      <div className="crypto-m-sheet crypto-alert-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="crypto-m-sheet-handle" />
        <div className="crypto-alert-head">
          <div>
            <strong>🔔 iPhone 信号锁屏提醒</strong>
            <small>15 分钟收盘自动巡检 7 标的 · 开单 / 加仓 / 平仓直达锁屏</small>
          </div>
          <button type="button" className="crypto-alert-close" onClick={onClose} aria-label="关闭提醒设置">×</button>
        </div>

        <div className="crypto-alert-body">
          {msg && (
            <div className={`crypto-alert-banner tone-${msg.tone}`}>
              {msg.text}
            </div>
          )}

          {/* 访问密码（与桌面看板共用，仅改设置/测试时校验） */}
          <div className="crypto-alert-sec">
            <label className="crypto-alert-field">
              <span>看板访问密码（保存配置 / 订阅设备时校验）</span>
              <input
                type="password"
                value={pwd}
                onChange={(e) => setPwd(e.target.value)}
                placeholder="输入访问密码（自动保存在本机）"
                autoComplete="current-password"
              />
            </label>
          </div>

          {/* 通道 1：iPhone 原生 PWA 推送 */}
          <div className="crypto-alert-sec">
            <div className="crypto-alert-sec-head">
              <b>通道 1 · iPhone 原生推送（免装 App）</b>
              <span className={`crypto-alert-badge${(status?.pushCount || 0) > 0 ? ' on' : ''}`}>
                {localSub ? '本机已开启' : (status?.pushCount || 0) > 0 ? `已绑 ${status.pushCount} 台` : '未开启'}
              </span>
            </div>
            {env.isIos && !env.isStandalone ? (
              <div className="crypto-alert-ios-guide">
                <div>1. 点 Safari 底部 <b>分享按钮（方框向上箭头）</b></div>
                <div>2. 选择 <b>「添加到主屏幕」</b>，桌面将生成 <b>「叠Buff K线」</b> App</div>
                <div>3. 从主屏幕打开该 App，再回到这里一键开启锁屏推送</div>
              </div>
            ) : (
              <div className="crypto-alert-row">
                <p>通过 iOS 原生 Web Push 推送到锁屏与灵动岛，点通知直接跳对应币种与单号。</p>
                <button
                  type="button"
                  className={`crypto-alert-btn${localSub ? ' ghost' : ' primary'}`}
                  disabled={pushBusy || loading}
                  onClick={handleToggleNativePush}
                >
                  {pushBusy ? '处理中…' : localSub ? '关闭本机推送' : '开启本机原生推送'}
                </button>
              </div>
            )}
          </div>

          {/* 通道 2：Bark 推送（iOS APNs 秒达备选） */}
          <div className="crypto-alert-sec">
            <div className="crypto-alert-sec-head">
              <b>通道 2 · Bark 推送（iOS App Store 免费 · 最稳）</b>
              <span className={`crypto-alert-badge${status?.hasBark ? ' on' : ''}`}>
                {status?.hasBark ? `已绑 ${status.barkMasked}` : '未绑定'}
              </span>
            </div>
            <label className="crypto-alert-field">
              <span>Bark 推送地址或设备 Key（留空保持现有绑定）</span>
              <input
                type="text"
                value={barkInput}
                onChange={(e) => setBarkInput(e.target.value)}
                placeholder={status?.hasBark ? `当前 ${status.barkMasked}（输入新 Key 可覆盖）` : '如 https://api.day.app/你的Key 或直接填 Key'}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            <div className="crypto-alert-inline-grid">
              <label className="crypto-alert-field">
                <span>提示铃声</span>
                <select value={barkSound} onChange={(e) => setBarkSound(e.target.value)}>
                  <option value="bell">清脆铃声 (bell)</option>
                  <option value="alarm">强提醒 (alarm)</option>
                  <option value="anticipate">渐强音 (anticipate)</option>
                  <option value="minuet">柔和 (minuet)</option>
                  <option value="calypso">轻快 (calypso)</option>
                  <option value="default">系统默认</option>
                </select>
              </label>
              <label className="crypto-alert-field">
                <span>通知级别</span>
                <select value={barkLevel} onChange={(e) => setBarkLevel(e.target.value)}>
                  <option value="timeSensitive">时效性（穿透专注模式）</option>
                  <option value="active">标准弹窗</option>
                  <option value="passive">静默放入通知中心</option>
                </select>
              </label>
            </div>
          </div>

          {/* 3 类事件开关 */}
          <div className="crypto-alert-sec">
            <div className="crypto-alert-sec-head">
              <b>提醒事件范围</b>
            </div>
            <div className="crypto-alert-checks">
              <label>
                <input
                  type="checkbox"
                  checked={events.entry}
                  onChange={(e) => setEvents((prev) => ({ ...prev, entry: e.target.checked }))}
                />
                <span><b>新开单信号</b>（A 批 / AB 批首次触发）</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={events.addOn}
                  onChange={(e) => setEvents((prev) => ({ ...prev, addOn: e.target.checked }))}
                />
                <span><b>加仓信号</b>（B 批破颈线 / C 批 1H 双顶右肩破 21）</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={events.exit}
                  onChange={(e) => setEvents((prev) => ({ ...prev, exit: e.target.checked }))}
                />
                <span><b>止盈 / 止损平仓</b>（触 T1 推保本、T2 全盈、触发 SL）</span>
              </label>
            </div>
          </div>

          <div className="crypto-alert-actions">
            <button
              type="button"
              className="crypto-alert-btn primary"
              disabled={saving || loading}
              onClick={() => handleSaveSettings(false)}
            >
              {saving ? '保存中…' : '保存提醒配置'}
            </button>
            <button
              type="button"
              className="crypto-alert-btn accent"
              disabled={testing || loading}
              onClick={handleTestPush}
            >
              {testing ? '发送中…' : '发送测试推送'}
            </button>
            {status?.hasBark && (
              <button
                type="button"
                className="crypto-alert-btn ghost"
                disabled={saving}
                onClick={() => handleSaveSettings(true)}
              >
                解绑 Bark
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null;
}
