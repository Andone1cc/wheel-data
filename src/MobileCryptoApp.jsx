import React, { useEffect, useState } from 'react';
import CryptoKlinePanel from './CryptoKlinePanel.jsx';

const THEME_STORAGE_KEY = 'whl-theme';

function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'dark';
}

function parseInitialParams() {
  if (typeof window === 'undefined') return { symbol: 'BTC', tradeId: null, tf: '4h' };
  try {
    const sp = new URLSearchParams(window.location.search);
    const sym = String(sp.get('symbol') || 'BTC').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'BTC';
    const tradeId = sp.get('trade') ? String(sp.get('trade')).trim().toUpperCase() : null;
    const rawTf = String(sp.get('tf') || '4h').trim().toLowerCase();
    const tf = ['4h', '1h', '15m', '5m'].includes(rawTf) ? rawTf : '4h';
    return { symbol: sym, tradeId, tf };
  } catch {
    return { symbol: 'BTC', tradeId: null, tf: '4h' };
  }
}

export default function MobileCryptoApp() {
  const [theme, setTheme] = useState(loadTheme);
  const [initParams] = useState(parseInitialParams);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#f5f7fb' : '#0b0f14');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // 静默注册推送 Service Worker（确保点击推送通知能直接唤醒到对应币种与单号）
  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw-crypto.js', { scope: '/' }).catch(() => {});
    }
  }, []);

  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  return (
    <div className="crypto-m-app" data-theme={theme}>
      <CryptoKlinePanel
        active
        theme={theme}
        mobileMode
        onToggleTheme={toggleTheme}
        initialSymbol={initParams.symbol}
        initialTradeId={initParams.tradeId}
        initialTf={initParams.tf}
      />
    </div>
  );
}
