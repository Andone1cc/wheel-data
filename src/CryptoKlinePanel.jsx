import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  mergeKlines,
  snapshotTime,
  shadowFirstWeight,
  buildBuffChecklist,
  computeKeyLevelDistances,
  formatKeyLevelExtDist,
  resolveDisplayKeyLevels,
  resolveWatchView,
} from './cryptoSnapshot.mjs';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  BaselineSeries,
  createSeriesMarkers,
  ColorType,
  CrosshairMode,
  LineStyle,
  TickMarkType,
} from 'lightweight-charts';
import {
  CORE_CRYPTO_WATCHLIST,
  CRYPTO_TIMEFRAMES,
  analyzeMultiTimeframe,
  inspectClosedSetup,
  buildSymbolTradeRecords,
  computePositionSizing,
  computeTradeStats,
  formatCryptoPrice,
  is1hMTopCBatchTriggered,
  pricePrecision,
} from './cryptoQuant.js';
import CryptoTradeCard, { TRADE_COLORS, TradeRecordList, TradeStatsBar, tradeColor, tradeTone } from './CryptoTradeCard.jsx';
import CryptoAlertSheet from './CryptoAlertSheet.jsx';
import CryptoMiniOverview from './CryptoMiniOverview.jsx';
import WaveFilter0822Subchart from './WaveFilter0822Subchart.jsx';
import { BTC_REVIEW_ARCHIVE_TRADES } from './cryptoReviewArchive.js';
import { CAUSAL_ARCHIVE_BY_SYMBOL } from './cryptoCausalArchive.js';

const LEVEL_SOURCE_LABELS = {
  range_extreme: '箱体极值聚类',
  range_extreme_single: '单次箱体极值',
  multi_cluster: '多次验证聚类',
  single_pivot: '单次大前高低',
};
const FLIP_STATUS_LABELS = {
  confirmed_flip: '已回踩确认互换',
  breakout_pending: '突破待确认互换',
};
const B_DROP_REASON_LABELS = {
  spacing: '间距冲突',
  slot_limit: '6 槽名额已满',
  confirmation: '确认度不足',
};

const DEFAULT_CLOUD_URL = 'https://wheel-data.vercel.app';
const EQUITY_STORAGE_KEY = 'whl-crypto-risk-equity-u';
const LIVE_TRADES_STORAGE_KEY = 'whl-crypto-live-trades-v10';
const LIVE_TRADES_MAX = 300;
const POLL_INTERVAL_MS = 60000;
const SERVER_TRADES_POLL_MS = 5 * 60000;
const DEFAULT_VISIBLE_BARS = 130;
const RIGHT_OFFSET = 12;
const CHART_HEIGHT = 640;
const CHART_HEIGHT_NO_OSC = 540;
const MOBILE_CHART_HEIGHT = 390;
const MOBILE_CHART_HEIGHT_NO_OSC = 315;
const PIVOT_WINDOW_BARS = 70;
// 初始视野：小屏少放几根，保证每根 K 线看得清
function defaultView(total, width) {
  const w = width || 1000;
  const offset = w < 600 ? 5 : RIGHT_OFFSET;
  const bars = Math.min(total, DEFAULT_VISIBLE_BARS, Math.max(45, Math.floor(w / 8.5)));
  return { from: total - bars, to: total + offset };
}
const EMPTY_TRADES = [];
const TRADE_TF_SEC = { '4h': 14400, '1h': 3600, '15m': 900 };

function parseUtc8Datetime(dt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(String(dt || '').trim());
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) / 1000) - 8 * 3600;
}

function tradeBarTime(trade, tfSec) {
  if (!trade || !tfSec) return null;
  if (tfSec === 14400) return trade.bar4hTime;
  return Math.floor(trade.ts / tfSec) * tfSec;
}

function tradeExitBarTime(trade, tfSec) {
  if (!trade || !tfSec) return null;
  if (tfSec === 14400) return trade.exitTime || null;
  const exactSec = parseUtc8Datetime(trade.exitDt) ?? trade.exitTime;
  return exactSec ? Math.floor(exactSec / tfSec) * tfSec : null;
}

function getApiBase() {
  if (typeof window === 'undefined') return DEFAULT_CLOUD_URL;
  const host = window.location?.hostname || '';
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.vercel.app')) return '';
  try {
    return localStorage.getItem('whl-cloud-url') || DEFAULT_CLOUD_URL;
  } catch {
    return DEFAULT_CLOUD_URL;
  }
}

function loadSavedEquity() {
  if (typeof window === 'undefined') return 1000;
  try {
    const v = Number(localStorage.getItem(EQUITY_STORAGE_KEY));
    return Number.isFinite(v) && v >= 50 ? v : 1000;
  } catch {
    return 1000;
  }
}

function loadLiveTrades() {
  try {
    const list = JSON.parse(localStorage.getItem(LIVE_TRADES_STORAGE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((t) => t?.symbol && Number.isFinite(t.ts) && Array.isArray(t.buffs)) : [];
  } catch {
    return [];
  }
}

// 图表时间轴统一显示 UTC+8，与开单记录的时间口径一致
const pad2 = (n) => String(n).padStart(2, '0');
const toUtc8 = (sec) => new Date((Number(sec) + 8 * 3600) * 1000);
function formatAxisTick(time, type) {
  const d = toUtc8(time);
  if (type === TickMarkType.Year) return String(d.getUTCFullYear());
  if (type === TickMarkType.Month) return `${d.getUTCMonth() + 1}月`;
  if (type === TickMarkType.DayOfMonth) return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}
function formatCrosshairTime(time) {
  const d = toUtc8(time);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

const DEEP_KLINE_LIMITS = { '4h': 800, '1h': 420, '15m': 900, '5m': 380 };
// 为未收盘的末根预留一个位置，避免恰好缺少一根已收盘样本。
const SCAN_KLINE_LIMITS = { '4h': 601, '1h': 261, '15m': 261 };

function fetchWithTimeout(url, options = {}, timeoutMs = 14000, outerSignal = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs);
  const onOuterAbort = () => controller.abort(outerSignal?.reason || new Error('Aborted'));
  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }
  return fetch(url, { ...options, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  });
}

function unpackCompactTimeframes(rawTimeframes, isCompact) {
  if (!rawTimeframes || typeof rawTimeframes !== 'object') return {};
  const out = {};
  for (const [iv, rows] of Object.entries(rawTimeframes)) {
    if (!Array.isArray(rows)) continue;
    if (isCompact || (rows.length > 0 && Array.isArray(rows[0]))) {
      out[iv] = rows.map((r) => ({
        time: Number(r[0]),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]) || 0,
      }));
    } else {
      out[iv] = rows;
    }
  }
  return out;
}

// 备用直连拉取（当移动 5G 偶发重置 Vercel 连接导致 Load failed 时，直接通过 CORS 拉取 OKX / Hyperliquid / Binance）
async function fetchIntervalDirect(sym, iv, limit, outerSignal = null) {
  const started = Date.now();
  const okxBarMap = { '4h': '4H', '1h': '1H', '15m': '15m', '5m': '5m' };
  const msPerBar = { '4h': 4 * 3600000, '1h': 3600000, '15m': 900000, '5m': 300000 };
  const capLimit = Math.min(600, Math.max(120, Number(limit) || 300));

  const parseOkx = (rows) => {
    const byTime = new Map();
    for (const r of rows || []) {
      const time = Math.floor(Number(r[0]) / 1000);
      const close = Number(r[4]);
      if (!Number.isFinite(time) || !Number.isFinite(close) || !(close > 0)) continue;
      byTime.set(time, {
        time,
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close,
        volume: Number(r[5]) || 0,
      });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  };

  // 1. OKX Swap（支持全部 7 个永续合约含 XAU / XAG / HYPE）
  try {
    const instId = `${sym}-USDT-SWAP`;
    const firstLimit = Math.min(300, capLimit);
    const r = await fetchWithTimeout(
      `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${okxBarMap[iv]}&limit=${firstLimit}`,
      { headers: { Accept: 'application/json' }, cache: 'no-store' },
      5500,
      outerSignal
    );
    if (r.ok) {
      const j = await r.json();
      if (j?.code === '0' && Array.isArray(j.data) && j.data.length >= 20) {
        let rawRows = j.data;
        if (capLimit > 300 && j.data.length >= 280) {
          const oldestMs = Number(j.data[j.data.length - 1]?.[0]);
          if (Number.isFinite(oldestMs) && oldestMs > 0) {
            try {
              const r2 = await fetchWithTimeout(
                `https://www.okx.com/api/v5/market/history-candles?instId=${encodeURIComponent(instId)}&bar=${okxBarMap[iv]}&after=${oldestMs}&limit=${Math.min(300, capLimit - 295)}`,
                { headers: { Accept: 'application/json' }, cache: 'no-store' },
                4500,
                outerSignal
              );
              if (r2.ok) {
                const j2 = await r2.json();
                if (j2?.code === '0' && Array.isArray(j2.data)) rawRows = rawRows.concat(j2.data);
              }
            } catch {
              // 首页已有 300 根足够先出图
            }
          }
        }
        const sampleMs = j.data.reduce((ms, r) => String(r[8]) === '0'
          ? Math.min(ms, Number(r[0]) + msPerBar[iv] - 1) : ms, started);
        return { candles: parseOkx(rawRows).slice(-capLimit), source: `直连 OKX (${instId})`, sampleMs };
      }
    }
  } catch (e) {
    if (outerSignal?.aborted) throw e;
  }

  // 2. Hyperliquid Perp
  try {
    const endTime = Date.now();
    const startTime = endTime - (msPerBar[iv] || 3600000) * (capLimit + 5);
    const r = await fetchWithTimeout(
      'https://api.hyperliquid.xyz/info',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'candleSnapshot', req: { coin: sym, interval: iv, startTime, endTime } }),
      },
      5500,
      outerSignal
    );
    if (r.ok) {
      const arr = await r.json();
      if (Array.isArray(arr) && arr.length >= 20) {
        const candles = arr
          .map((c) => ({
            time: Math.floor(Number(c.t) / 1000),
            open: Number(c.o),
            high: Number(c.h),
            low: Number(c.l),
            close: Number(c.c),
            volume: Number(c.v) || 0,
          }))
          .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
          .sort((a, b) => a.time - b.time)
          .slice(-capLimit);
        return { sampleMs: started, candles, source: `直连 Hyperliquid (${sym})` };
      }
    }
  } catch (e) {
    if (outerSignal?.aborted) throw e;
  }

  // 3. Binance Vision
  try {
    const r = await fetchWithTimeout(
      `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(sym + 'USDT')}&interval=${iv}&limit=${capLimit}`,
      { headers: { Accept: 'application/json' }, cache: 'no-store' },
      5500,
      outerSignal
    );
    if (r.ok) {
      const arr = await r.json();
      if (Array.isArray(arr) && arr.length >= 20) {
        const candles = arr
          .map((k) => ({
            time: Math.floor(Number(k[0]) / 1000),
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]) || 0,
          }))
          .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
          .sort((a, b) => a.time - b.time);
        return { sampleMs: started, candles, source: `直连 Binance (${sym}USDT)` };
      }
    }
  } catch (e) {
    if (outerSignal?.aborted) throw e;
  }

  throw new Error(`${sym} ${iv} 直连拉取失败`);
}

async function fetchCryptoKlinesDirect(symbol, intervals, limitsByIv, outerSignal = null) {
  const sym = String(symbol || 'BTC').toUpperCase();
  const settled = await Promise.allSettled(
    intervals.map((iv) => fetchIntervalDirect(sym, iv, limitsByIv?.[iv] || 300, outerSignal))
  );
  const timeframes = {};
  const fetchedAtByTf = {};
  const sourceByTf = {};
  let primarySource = '';
  settled.forEach((r, idx) => {
    if (r.status === 'fulfilled' && r.value?.candles?.length) {
      timeframes[intervals[idx]] = r.value.candles;
      fetchedAtByTf[intervals[idx]] = new Date(r.value.sampleMs).toISOString();
      sourceByTf[intervals[idx]] = r.value.source;
      if (!primarySource) primarySource = r.value.source;
    }
  });
  if (!Object.keys(timeframes).length) {
    throw new Error('备用直连也未返回数据');
  }
  const refBars = timeframes['1h'] || timeframes['15m'] || timeframes['4h'] || timeframes['5m'] || [];
  const price = refBars[refBars.length - 1]?.close ?? null;
  let change24hPct = null;
  if (timeframes['1h']?.length >= 25 && price > 0) {
    const prev = timeframes['1h'][timeframes['1h'].length - 25].close;
    if (prev > 0) change24hPct = ((price - prev) / prev) * 100;
  } else if (timeframes['4h']?.length >= 7 && price > 0) {
    const prev = timeframes['4h'][timeframes['4h'].length - 7].close;
    if (prev > 0) change24hPct = ((price - prev) / prev) * 100;
  }
  return {
    symbol: sym,
    price,
    change24hPct,
    source: primarySource,
    sourceByTf,
    timeframes,
    fetchedAtByTf,
    fetchedAt: new Date(Math.min(...Object.values(fetchedAtByTf).map(s => Date.parse(s)))).toISOString(),
  };
}

// 服务器开单存档；接口不可用（或币种不在存档范围）时返回 null，页面退回本机记录
async function fetchServerTrades(symbol) {
  try {
    const res = await fetchWithTimeout(`${getApiBase()}/api/crypto-trades?symbol=${encodeURIComponent(symbol)}`, {}, 15000);
    const data = await res.json();
    return res.ok && Array.isArray(data?.trades) && data.updatedAt ? data : null;
  } catch {
    return null;
  }
}

async function fetchCryptoKlines(
  symbol,
  intervals = ['4h', '1h', '15m'],
  refresh = false,
  limitOrMap = DEEP_KLINE_LIMITS,
  outerSignal = null
) {
  const base = getApiBase();
  const sym = String(symbol || 'BTC').toUpperCase();
  const isMap = typeof limitOrMap === 'object' && limitOrMap !== null;
  const limitsMap = isMap
    ? limitOrMap
    : Object.fromEntries(intervals.map((iv) => [iv, Number(limitOrMap) || 600]));

  const buildUrl = (retryTag = 0) => {
    const q = new URLSearchParams({
      snapshot: '3', // 避免复用无逐周期 fetchedAtByTf / sourceByTf 的旧 CDN 响应
      symbol: sym,
      intervals: intervals.join(','),
      compact: '1',
    });
    if (isMap) {
      q.set('limits', intervals.map((iv) => `${iv}:${limitsMap[iv] || 400}`).join(','));
    } else {
      q.set('limit', String(Number(limitOrMap) || 600));
    }
    if (refresh) q.set('refresh', '1');
    if (retryTag > 0) q.set('_r', String(retryTag));
    return `${base}/api/crypto-klines?${q.toString()}`;
  };

  let lastErr = null;
  // 最多尝试 2 次站内接口（第 2 次用 no-store + _r 绕开 iOS Safari 5G 失效 HTTP/2 复用连接）
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (outerSignal?.aborted) throw outerSignal.reason || new DOMException('Aborted', 'AbortError');
    try {
      const res = await fetchWithTimeout(
        buildUrl(attempt),
        attempt > 0 ? { cache: 'no-store' } : {},
        attempt === 0 ? 12000 : 14000,
        outerSignal
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.timeframes && data.fetchedAtByTf && Object.keys(data.timeframes).length) {
        const unpacked = unpackCompactTimeframes(data.timeframes, Boolean(data.compact));
        const tfKeys = Object.keys(unpacked).filter((k) => Array.isArray(unpacked[k]) && unpacked[k].length > 0);
        const resolvedSourceByTf = data.sourceByTf && typeof data.sourceByTf === 'object'
          ? data.sourceByTf
          : (tfKeys.length === 1 && data.source ? { [tfKeys[0]]: data.source } : undefined);
        return {
          ...data,
          sourceByTf: resolvedSourceByTf,
          timeframes: unpacked,
        };
      }
      lastErr = new Error(data?.error || `HTTP ${res.status}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        break;
      }
    } catch (e) {
      if (outerSignal?.aborted) throw e;
      lastErr = e;
    }
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }

  // 若移动网络偶发重置到 Vercel 的连接（iOS Safari "Load failed"），自动降级直连交易所 CORS 兜底
  if (!outerSignal?.aborted) {
    try {
      return await fetchCryptoKlinesDirect(sym, intervals, limitsMap, outerSignal);
    } catch {
      // 直连也失败则抛出主接口错误
    }
  }
  throw lastErr || new Error('网络异常，请点击重试');
}

// 服务器全 7 标的信号动态与在途持仓汇总
async function fetchCryptoAlerts() {
  try {
    const res = await fetchWithTimeout(`${getApiBase()}/api/crypto-alerts`, {}, 12000);
    const data = await res.json();
    return res.ok && data ? data : null;
  } catch {
    return null;
  }
}

async function fetchNotifySummary() {
  try {
    const res = await fetchWithTimeout(`${getApiBase()}/api/crypto-notify`, {}, 8000);
    const data = await res.json();
    return res.ok && data ? data : null;
  } catch {
    return null;
  }
}

function formatQty(qty) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  return n.toFixed(4);
}

export default function CryptoKlinePanel({
  active = true,
  theme = 'dark',
  mobileMode = false,
  onToggleTheme = null,
  initialSymbol = 'BTC',
  initialTradeId = null,
  initialTf = '4h',
}) {
  const [symbol, setSymbol] = useState(initialSymbol || 'BTC');
  const [customInput, setCustomInput] = useState('');
  const [watchlist, setWatchlist] = useState(CORE_CRYPTO_WATCHLIST);
  const [timeframe, setTimeframe] = useState(initialTf || '4h'); // 4h | 1h | 15m | 5m
  const [dataMap, setDataMap] = useState({}); // { [sym]: { price, change24hPct, source, timeframes, fetchedAt } }
  const [loadingSym, setLoadingSym] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [error, setError] = useState('');

  // 手机版专属状态 & 双通道推送提醒中心
  const [mobileTab, setMobileTab] = useState('plan'); // plan (三周期&仓位) | records (全部开单) | feed (全7币信号动态)
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const [alertSheetOpen, setAlertSheetOpen] = useState(false);
  const [notifyStatus, setNotifyStatus] = useState(null);
  const [alertFeed, setAlertFeed] = useState({ alerts: [], openTrades: [], bySymbol: {} });
  const pendingDeepTradeRef = useRef(initialTradeId ? { symbol: initialSymbol || 'BTC', id: initialTradeId } : null);

  // 图表叠加层开关（关键位置 + 关键信号 + 计划止盈止损线）
  const [showEma, setShowEma] = useState(true);
  const [showKeyLevels, setShowKeyLevels] = useState(true); // 默认标注 4H 关键位（从最早形成点向右画线并标注形成点，可一键显隐）
  const [showKeyLevelLabels, setShowKeyLevelLabels] = useState(false); // 关键位主图文字/价格标注（默认关闭保持主图干净，可在「图层」按需打开）
  const [levelViewMode, setLevelViewMode] = useState('tiered'); // 默认开启「三级 S/A 视图（隔离对照）」画线展示；取消勾选可切回 'v10'（生产开单/推送/存档始终保持 v10）
  const [showBLevels, setShowBLevels] = useState(false); // 独立 B 级观察位开关（仅三级对照视图可用，默认关闭，严禁进正式单）
  const [showWatchSignals, setShowWatchSignals] = useState(true); // 默认标注 4H 观察点（关键位+超买/超卖共振 & 纯超买/超卖，点击切 1H/15m）
  // 信号默认全部打开；各周期可在「图层」里单独关
  const [signalsByTf, setSignalsByTf] = useState({});
  const showSignals = signalsByTf[timeframe] ?? true;
  const [showPlanLines, setShowPlanLines] = useState(false); // 默认关：价位在下方卡片，图上按需打开
  const showWave0822 = symbol === 'BTC'; // 仅 BTC 直接替换为波段过滤器 0822 副图；其余标的沿用原内置超买超卖副图
  const showOsc = !showWave0822;
  const [showOverview, setShowOverview] = useState(true); // 副图：近 135 根 K 线走势缩略概览
  const [visibleTimeRange, setVisibleTimeRange] = useState(null);
  const [showTrades, setShowTrades] = useState(true);
  const [liveTrades, setLiveTrades] = useState(loadLiveTrades);
  const [serverTrades, setServerTrades] = useState({}); // { [sym]: 存档 | null(不可用) }，未返回前为 undefined
  const [selectedTradeId, setSelectedTradeId] = useState(null);
  const [selectedWatchId, setSelectedWatchId] = useState(null);
  const [selectedLevelKey, setSelectedLevelKey] = useState(null);
  const [showRecords, setShowRecords] = useState(false);
  const [btcArchiveMode, setBtcArchiveMode] = useState('CAUSAL'); // CAUSAL (严格因果) | REVIEW (复盘案例23笔+75图)
  const [tradeFilter, setTradeFilter] = useState('FORMAL');
  const [layersOpen, setLayersOpen] = useState(false);
  const [cardDock, setCardDock] = useState('right');
  const [viewMoved, setViewMoved] = useState(false); // 视野离开默认位置时显示「回到最新」
  const [autoFitY, setAutoFitY] = useState(true);

  // AI 建议视角 & 实盘资金控仓参数
  const [buffTab, setBuffTab] = useState('AUTO'); // AUTO | LONG | SHORT
  const [stopTier, setStopTier] = useState('PRIMARY'); // PRIMARY (主档结构SL) | WIDE (宽档防扫SL)
  const [accountEquity, setAccountEquity] = useState(loadSavedEquity);

  // 十字线悬浮读数
  const [hoverInfo, setHoverInfo] = useState(null);
  const [crosshairBarTime, setCrosshairBarTime] = useState(null);

  const chartHostRef = useRef(null);
  const chartApiRef = useRef(null);
  const candleSeriesRef = useRef(null);
  const displayCountRef = useRef(0);
  const autoFitYRef = useRef(true);
  const autoLoadedRef = useRef(false);
  const contextLinesRef = useRef([]); // 关键位 / 计划线：选中某笔开单时临时隐藏
  const watchHitBoxesRef = useRef([]); // 4H 观察点徽章像素命中框，用于点击/悬浮检测
  const hitWatchRef = useRef(null);
  const hitTradeRef = useRef(null);
  const levelHitBoxesRef = useRef([]); // 4H 关键位像素命中框（点击查看形成区间与触碰详情）
  const hitLevelRef = useRef(null);
  const selectedLevelKeyRef = useRef(null);
  const keyLevelUpdateRef = useRef(null);
  const viewportRef = useRef(null); // 重建图表时保留用户当前视野
  const resetViewportFlagRef = useRef(false); // 回到实时/回到最新时强制重置为最新视野
  const pointerDownRef = useRef(false);
  const layersRef = useRef(null);
  const pendingJumpRef = useRef(null);
  const loadReqIdRef = useRef(0);
  const loadAbortRef = useRef(null);
  const timeframeRef = useRef(timeframe);
  const failedTfRef = useRef(new Set());

  useEffect(() => {
    timeframeRef.current = timeframe;
  }, [timeframe]);

  const updateEquity = (val) => {
    const n = Math.max(0, Number(val) || 0);
    setAccountEquity(n);
    try {
      if (n >= 50) localStorage.setItem(EQUITY_STORAGE_KEY, String(n));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    autoFitYRef.current = autoFitY;
    if (autoFitY) {
      try {
        candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
      } catch {
        // ignore
      }
    }
  }, [autoFitY]);

  const refreshAlertsFeed = useCallback(async () => {
    const [feed, notify] = await Promise.all([fetchCryptoAlerts(), fetchNotifySummary()]);
    if (feed) setAlertFeed(feed);
    if (notify) setNotifyStatus(notify);
  }, []);

  const loadSymbol = useCallback(async (sym, refresh = false, onlyIntervals = null) => {
    const clean = String(sym || 'BTC').trim().toUpperCase().replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    if (loadAbortRef.current) {
      try { loadAbortRef.current.abort(); } catch { /* ignore */ }
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const reqId = ++loadReqIdRef.current;

    if (refresh || !onlyIntervals) {
      failedTfRef.current.delete(`${clean}:5m`);
    }

    const intervals = Array.isArray(onlyIntervals) && onlyIntervals.length
      ? onlyIntervals
      : (timeframeRef.current === '5m' ? ['4h', '1h', '15m', '5m'] : ['4h', '1h', '15m']);

    setSymbol(clean);
    setError('');
    setLoadingSym(clean);
    try {
      const [payload, serverData] = await Promise.all([
        fetchCryptoKlines(clean, intervals, refresh, DEEP_KLINE_LIMITS, controller.signal),
        refresh && !onlyIntervals ? fetchServerTrades(clean) : Promise.resolve(undefined),
      ]);
      if (reqId !== loadReqIdRef.current || controller.signal.aborted) return;
      setDataMap(prev => ({ ...prev, [clean]: mergeKlines(prev[clean], payload, !onlyIntervals) }));
      if (refresh && serverData) {
        setServerTrades((prev) => ({ ...prev, [clean]: serverData }));
      }
      if (refresh && !onlyIntervals) refreshAlertsFeed();
    } catch (e) {
      if (reqId !== loadReqIdRef.current || controller.signal.aborted || e?.name === 'AbortError') return;
      if (onlyIntervals?.length === 1) {
        failedTfRef.current.add(`${clean}:${onlyIntervals[0]}`);
      }
      setError(`${clean} K 线加载失败：${e?.message || '网络异常'}`);
    } finally {
      if (reqId === loadReqIdRef.current) {
        setLoadingSym('');
      }
    }
  }, [refreshAlertsFeed]);

  // 切换币种时立即清理旧报错并中止未完成的前序请求，避免旧币失败覆盖新币界面
  const selectSymbol = useCallback((sym) => {
    const clean = String(sym || 'BTC').trim().toUpperCase().replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    if (dataMap[clean]?._deepLoaded) {
      if (loadAbortRef.current) {
        try { loadAbortRef.current.abort(); } catch { /* ignore */ }
      }
      loadReqIdRef.current += 1;
      setLoadingSym('');
      setError('');
      setSymbol(clean);
    } else {
      loadSymbol(clean, false);
    }
  }, [dataMap, loadSymbol]);

  // 首次进入自动拉取默认标的（支持推送通知深链 ?symbol=ETH&trade=N02）
  useEffect(() => {
    if (!active || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    const initSym = String(initialSymbol || 'BTC').trim().toUpperCase() || 'BTC';
    if (!CORE_CRYPTO_WATCHLIST.some((x) => x.symbol === initSym)) {
      setWatchlist((prev) => (prev.some((x) => x.symbol === initSym) ? prev : [...prev, { symbol: initSym, name: '自选永续', color: '#94a3b8' }]));
    }
    loadSymbol(initSym, false);
    refreshAlertsFeed();
  }, [active, initialSymbol, loadSymbol, refreshAlertsFeed]);

  // 定时刷新全 7 标的持仓与信号动态流（手机版每 60 秒）
  useEffect(() => {
    if (!active || !mobileMode) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) refreshAlertsFeed();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, mobileMode, refreshAlertsFeed]);

  // 静默轮询：新 K 线生成后自动续标开单点（页面隐藏或正在拖拽时跳过；非 5m 视图不额外拉 5m 省流量）
  const hasDeepData = Boolean(dataMap[symbol]?._deepLoaded);
  useEffect(() => {
    if (!active || !hasDeepData) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (document.hidden || pointerDownRef.current) return;
      try {
        const pollIvs = timeframeRef.current === '5m' ? ['4h', '1h', '15m', '5m'] : ['4h', '1h', '15m'];
        const payload = await fetchCryptoKlines(symbol, pollIvs, false, DEEP_KLINE_LIMITS);
        if (cancelled || pointerDownRef.current) return;
        setDataMap(prev => ({ ...prev, [symbol]: mergeKlines(prev[symbol], payload, true) }));
      } catch {
        // 单次失败忽略，下一轮再试
      }
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, symbol, hasDeepData]);

  // 开单存档以服务器为准：换设备一致，不开网页也不漏
  useEffect(() => {
    if (!active || !hasDeepData) return undefined;
    let cancelled = false;
    const load = async () => {
      const data = await fetchServerTrades(symbol);
      if (cancelled) return;
      // 已拿到过存档时，偶发失败保留旧的，不切回本机记录
      setServerTrades((prev) => ({ ...prev, [symbol]: data || prev[symbol] || null }));
    };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, SERVER_TRADES_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, symbol, hasDeepData]);

  useEffect(() => {
    if (!layersOpen) return undefined;
    const close = (e) => { if (!layersRef.current?.contains(e.target)) setLayersOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setLayersOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [layersOpen]);

  useEffect(() => {
    const down = () => { pointerDownRef.current = true; };
    const up = () => { pointerDownRef.current = false; };
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  // 一键并发扫描全部 7 个核心标的（4H + 1H + 15m 叠 Buff 与 AI 决策雷达；分批限流避免挤爆移动网络/OKX）
  const scanAllWatchlist = async () => {
    if (scanLoading) return;
    setScanLoading(true);
    setError('');
    const syms = watchlist.map((w) => w.symbol);
    const updates = {};
    const batchSize = 2;
    let okCount = 0;
    for (let i = 0; i < syms.length; i += batchSize) {
      const batch = syms.slice(i, i + batchSize);
      const settled = await Promise.allSettled(
        batch.map((s) => {
          const isCur = s === symbol;
          return fetchCryptoKlines(
            s,
            isCur && timeframeRef.current === '5m' ? ['4h', '1h', '15m', '5m'] : ['4h', '1h', '15m'],
            false,
            isCur ? DEEP_KLINE_LIMITS : SCAN_KLINE_LIMITS
          );
        })
      );
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          okCount += 1;
          const s = batch[idx];
          updates[s] = res.value;
        }
      });
    }
    setDataMap(prev => {
      const next = { ...prev };
      for (const [s, data] of Object.entries(updates)) next[s] = mergeKlines(prev[s], data, s === symbol);
      return next;
    });
    if (okCount === 0) setError('全币种扫描失败，请检查网络后重试');
    setScanLoading(false);
  };

  const handleAddCustom = () => {
    const clean = customInput.trim().toUpperCase().replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    if (!watchlist.some((w) => w.symbol === clean)) {
      setWatchlist((prev) => [...prev, { symbol: clean, name: clean, pair: `${clean}USDT`, tag: '自定义', color: '#a78bfa' }]);
    }
    setCustomInput('');
    loadSymbol(clean, false);
  };


  const isTieredView = levelViewMode === 'tiered';

  // 计算已加载币种的多周期 Buff + AI 风控诊断汇总（默认 v10 零三级开销；仅切到三级对照视图时对当前查看标的执行单次重放）
  const analysisMap = useMemo(() => {
    const out = {};
    Object.entries(dataMap).forEach(([sym, payload]) => {
      if (payload?.timeframes) {
        const analyzed = analyzeMultiTimeframe(payload.timeframes, sym, {
          nowSec: snapshotTime(payload),
          includeTiered: isTieredView && sym === symbol,
        });
        if (analyzed) out[sym] = analyzed;
      }
    });
    return out;
  }, [dataMap, isTieredView, symbol]);

  const activePayload = dataMap[symbol] || null;
  const activeAnalysis = analysisMap[symbol] || null;
  const activeTfObj = activeAnalysis?.tf?.[timeframe] || null;

  // 4H / 1H / 15m 开单记录 = 历史归档（BTC 默认严格因果 56 笔，可一键切「复盘案例 23 笔」看 75 张图）+ 服务器存档实时单
  const serverRecord = serverTrades[symbol];
  const tradeRecords = useMemo(() => {
    if (!activePayload?._deepLoaded || !activePayload.timeframes) return null;
    const nowSec = snapshotTime(activePayload);
    if (!nowSec) return null;
    const useLocal = serverRecord === null && !['4h','1h','15m'].some(iv => activePayload.errors?.[iv]);
    const btcArchive = btcArchiveMode === 'REVIEW'
      ? BTC_REVIEW_ARCHIVE_TRADES
      : (CAUSAL_ARCHIVE_BY_SYMBOL.BTC || BTC_REVIEW_ARCHIVE_TRADES);
    return buildSymbolTradeRecords(
      activePayload.timeframes,
      symbol,
      useLocal ? liveTrades : (serverRecord?.trades || []),
      { nowSec, scan: useLocal, ...(symbol === 'BTC' ? { archiveTrades: btcArchive } : {}) }
    );
  }, [activePayload, symbol, liveTrades, serverRecord, btcArchiveMode]);

  useEffect(() => {
    const fresh = tradeRecords?.newLiveSignals;
    if (!fresh?.length) return;
    setLiveTrades((prev) => {
      const known = new Set(prev.map((t) => t.dedupKey));
      const added = fresh.filter((t) => !known.has(t.dedupKey));
      if (!added.length) return prev;
      const next = [...prev, ...added].sort((a, b) => a.ts - b.ts).slice(-LIVE_TRADES_MAX);
      try {
        localStorage.setItem(LIVE_TRADES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 存储不可用时仅保留在内存
      }
      return next;
    });
  }, [tradeRecords]);

  const allSymbolTrades = tradeRecords?.trades || EMPTY_TRADES;
  const formalTradeCount = useMemo(() => allSymbolTrades.filter((t) => !t.isCounterProbe).length, [allSymbolTrades]);
  const probeTradeCount = useMemo(() => allSymbolTrades.filter((t) => t.isCounterProbe).length, [allSymbolTrades]);
  const visibleFilter = probeTradeCount ? tradeFilter : 'FORMAL';
  const filteredTrades = useMemo(() => {
    if (visibleFilter === 'FORMAL') return allSymbolTrades.filter((t) => !t.isCounterProbe);
    if (visibleFilter === 'PROBE') return allSymbolTrades.filter((t) => t.isCounterProbe);
    return allSymbolTrades;
  }, [allSymbolTrades, visibleFilter]);
  const filteredStats = useMemo(() => computeTradeStats(filteredTrades), [filteredTrades]);

  const tradeTfSec = TRADE_TF_SEC[timeframe] || 0;
  const tradesOn = showTrades && tradeTfSec > 0;
  const chartTrades = tradesOn && tradeRecords ? filteredTrades : EMPTY_TRADES;
  const selectedTrade = chartTrades.find((t) => t.id === selectedTradeId) || null;

  const tf15 = activeAnalysis?.tf?.['15m'];
  const tf15Candles = tf15?.candles || [];
  const tf15Start = tf15Candles.length >= 360 && tf15?.ema200?.length >= 160
    ? tf15.ema200[0].time
    : (tf15Candles[0]?.time ?? Infinity);
  const tf15End = tf15Candles[tf15Candles.length - 1]?.time ?? -Infinity;
  const canInspect15m = Boolean(
    selectedTrade && tf15Candles.length && selectedTrade.ts >= tf15Start && selectedTrade.ts <= tf15End
  );

  // 4H 交互式观察点（关键位+4H超买/超卖共振 & 纯4H超买/超卖），以及该时段在 1H/15m 可见窗口内是否可直接跳转
  const watchSignals4h = useMemo(
    () => (Array.isArray(activeAnalysis?.tf?.['4h']?.watchSignals4h) ? activeAnalysis.tf['4h'].watchSignals4h : []),
    [activeAnalysis]
  );
  const selectedWatch = useMemo(
    () => (selectedWatchId ? watchSignals4h.find((w) => w.id === selectedWatchId) || null : null),
    [watchSignals4h, selectedWatchId]
  );
  const tfDisplayBounds = (tfObj) => {
    const raw = tfObj?.candles || [];
    if (!raw.length) return { start: Infinity, end: -Infinity };
    const trim = raw.length >= 360 && (tfObj?.ema200?.length || 0) >= 160;
    const start = trim ? tfObj.ema200[0].time : raw[0].time;
    const end = raw[raw.length - 1].time;
    return { start, end };
  };
  const tf1hBounds = tfDisplayBounds(activeAnalysis?.tf?.['1h']);
  const tf15Bounds = tfDisplayBounds(activeAnalysis?.tf?.['15m']);
  const canWatchInBounds = (wp, bounds) => Boolean(
    wp && Number.isFinite(bounds.start) && (wp.endTime + 14400) > bounds.start && wp.startTime <= bounds.end
  );
  const canWatch1h = canWatchInBounds(selectedWatch, tf1hBounds);
  const canWatch15m = canWatchInBounds(selectedWatch, tf15Bounds);

  useEffect(() => {
    setSelectedTradeId(null);
    setSelectedWatchId(null);
    setSelectedLevelKey(null);
    pendingJumpRef.current = null;
    setTradeFilter('FORMAL');
  }, [symbol]);

  useEffect(() => {
    if (pendingJumpRef.current?.tf === timeframe) return;
    setSelectedTradeId(null);
  }, [timeframe]);

  useEffect(() => {
    selectedLevelKeyRef.current = selectedLevelKey;
    keyLevelUpdateRef.current?.();
  }, [selectedLevelKey]);

  // 当前查看的方向（默认跟随 AI 综合推荐，也可手动切换审视做多 / 做空预案）
  const setups = useMemo(() => Object.fromEntries(Object.entries(dataMap).map(([sym, data]) => {
    const now = snapshotTime(data);
    const error = ['4h','1h','15m'].find(iv => data?.errors?.[iv]);
    if (!now || error || Math.floor(now / 900) < Math.floor(Date.now() / 900000)) {
      return [sym, { closeTs: now ? Math.floor(now / 900) * 900 : 0,
        reason: error ? error + ' 行情未完成更新' : '等待最新收盘数据', candidate: null }];
    }
    return [sym, inspectClosedSetup(data.timeframes, sym, now, { includeTiered: isTieredView && sym === symbol })];
  })), [dataMap, isTieredView, symbol]);
  const setup = setups[symbol] || { reason: '等待行情', closeTs: 0 };

  // 历史观察复盘态：选中历史 4H 观察点时，主图/缩略图/跨周期统一还原波段起点当时可见的关键位、价格与编号
  // 严格分离两套视图：默认 v10 视图 100% 仅用 majorLevels4h / asOfLevels；三级对照视图仅用 tieredLevels4h.formalLevels / asOfTieredLevels，B 级独立开关
  const isWatchReplay = Boolean(selectedWatch);
  const selectedWatchView = useMemo(
    () => resolveWatchView(selectedWatch, levelViewMode),
    [selectedWatch, levelViewMode]
  );
  const displayKeyLevelBundle = useMemo(() => resolveDisplayKeyLevels({
    mode: levelViewMode,
    isWatchReplay,
    selectedWatch,
    analysis4h: activeAnalysis?.tf?.['4h'] || null,
    showBLevels: isTieredView && showBLevels,
  }), [levelViewMode, isWatchReplay, selectedWatch, activeAnalysis, isTieredView, showBLevels]);
  const codedDisplayMajor4h = displayKeyLevelBundle.formalLevels;
  const codedDisplayB4h = displayKeyLevelBundle.bLevels;

  // 历史复盘严禁回退实时 EMA200；缺历史值时返回 null
  const displayEma200_4h = isWatchReplay
    ? (Number.isFinite(selectedWatch?.asOfEma200) ? selectedWatch.asOfEma200 : null)
    : activeAnalysis?.tf?.['4h']?.lastEma200;

  const selectedLevelObj = useMemo(() => {
    if (!selectedLevelKey) return null;
    return codedDisplayMajor4h.find((lv) => lv.key === selectedLevelKey)
      || codedDisplayB4h.find((lv) => lv.key === selectedLevelKey)
      || null;
  }, [selectedLevelKey, codedDisplayMajor4h, codedDisplayB4h]);

  // 上下方最近关键位与三口径距离（与点按详情浮层共用 computeKeyLevelDistances，保证口径 100% 一致）
  const nearestLevelSummary = useMemo(() => {
    const liveSpot = activePayload?.price ?? activeAnalysis?.spot ?? null;
    const closed15Bars = setup.tf15?.candles || [];
    const lastClosed15 = closed15Bars.length ? closed15Bars[closed15Bars.length - 1] : null;
    const pattern15m = setup.tf15?.pattern15m || null;
    const distCtx = { liveSpot, lastClosed15, pattern15m };
    const refP = isWatchReplay ? selectedWatch.price : (liveSpot ?? lastClosed15?.close ?? null);
    if (!(refP > 0) || !codedDisplayMajor4h.length) {
      return { refPrice: refP, liveSpot, lastClosed15, distCtx, above: null, below: null };
    }
    const enrich = (lv, isAbove) => {
      if (!lv) return null;
      const metrics = computeKeyLevelDistances(lv.price, { ...distCtx, isAbove });
      return { ...lv, ...metrics };
    };
    const aboveRaw = codedDisplayMajor4h
      .filter((lv) => lv.price >= refP)
      .sort((a, b) => a.price - b.price)[0] || null;
    const belowRaw = codedDisplayMajor4h
      .filter((lv) => lv.price < refP)
      .sort((a, b) => b.price - a.price)[0] || null;
    return {
      refPrice: refP,
      liveSpot,
      lastClosed15,
      distCtx,
      above: enrich(aboveRaw, true),
      below: enrich(belowRaw, false),
    };
  }, [activePayload, activeAnalysis, setup, isWatchReplay, selectedWatch, codedDisplayMajor4h]);

  const activeSide = buffTab === 'AUTO'
    ? (setup.candidate?.side || activeAnalysis?.aiAdvice?.side || 'LONG')
    : buffTab;
  const activeEval = activeAnalysis?.evalBySide?.[activeSide] || activeAnalysis?.aiAdvice || null;
  const candidate = setup.candidate?.side === activeSide ? setup.candidate : null;
  const preview = activeEval?.plan || activeAnalysis?.tradePlan || null;
  // 主档直接使用 v10 截面。宽档仅预览价格，不能在扩大止损后继续沿用原风险档位。
  const activePlan = useMemo(() => {
    if (!preview) return null;
    const entry = candidate?.entry ?? preview.entry;
    const sl = candidate?.sl ?? preview.stopLoss;
    const wide = preview.side === 'LONG' ? Math.min(sl, preview.wideStopLoss) : Math.max(sl, preview.wideStopLoss);
    const stop = stopTier === 'WIDE' ? wide : sl;
    const unit = Math.abs(entry - stop) * (preview.side === 'LONG' ? 1 : -1);
    return { ...preview, entry, stopLoss: sl, wideStopLoss: wide, target1: entry + 1.5 * unit, target2: entry + 2 * unit };
  }, [preview, candidate, stopTier]);
  const activeStopPrice = activePlan ? (stopTier === 'WIDE' ? activePlan.wideStopLoss : activePlan.stopLoss) : 0;
  const effectiveRiskPct = candidate && stopTier === 'PRIMARY' && !candidate.isCounterProbe ? candidate.riskAcctPct : 0;
  const sizing = useMemo(() => {
    if (!activePlan) return null;
    return computePositionSizing(
      accountEquity,
      effectiveRiskPct,
      activePlan.entry,
      activeStopPrice,
      activePlan.target1,
      activePlan.target2,
      activePlan.side
    );
  }, [accountEquity, effectiveRiskPct, activePlan, activeStopPrice]);

  // 若切换到 5m 时还没拉过 5m（按需懒加载），或从扫描列表切进来只有浅历史，自动补拉
  useEffect(() => {
    if (!active || !symbol) return;
    const payload = dataMap[symbol];
    if (!payload || loadingSym) return;
    const hasTf = Boolean(payload.timeframes?.[timeframe]?.length);
    if (!payload._deepLoaded) {
      loadSymbol(symbol, false);
    } else if (!hasTf && !failedTfRef.current.has(`${symbol}:${timeframe}`)) {
      loadSymbol(symbol, false, [timeframe]);
    }
  }, [active, symbol, timeframe, dataMap, loadingSym, loadSymbol]);

  const ema21Color = theme === 'light' ? '#10b981' : '#6ee7b7'; // 浅绿色
  const ema200Color = theme === 'light' ? '#dc2626' : '#f85e5e'; // 鲜明红色

  const resolvedChartHeight = mobileMode
    ? (showOsc ? MOBILE_CHART_HEIGHT : MOBILE_CHART_HEIGHT_NO_OSC)
    : (showOsc ? CHART_HEIGHT : CHART_HEIGHT_NO_OSC);

  const chartDeps = [
    active,
    mobileMode,
    symbol,
    timeframe,
    activeTfObj,
    setup,
    activeAnalysis,
    activePlan,
    activeEval,
    stopTier,
    theme,
    showEma,
    showKeyLevels,
    showKeyLevelLabels,
    levelViewMode,
    showBLevels,
    codedDisplayMajor4h,
    codedDisplayB4h,
    showSignals,
    showPlanLines,
    showOsc,
    ema21Color,
    ema200Color,
    chartTrades,
    selectedWatch?.id || null,
  ];

  // ── 渲染 TradingView Lightweight Charts（多窗格联动 + 跨周期关键位置 + 关键信号 + 计划 SL/T1/T2 线）──
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || !active || !activeTfObj?.candles?.length) return undefined;

    const isLight = theme === 'light';
    const bgColor = isLight ? '#ffffff' : '#0b111d';
    const textColor = isLight ? '#475569' : '#94a3b8';
    const gridColor = isLight ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.06)';
    const borderColor = isLight ? '#e2e8f0' : 'rgba(148,163,184,0.16)';

    const chartHeight = resolvedChartHeight;
    const chart = createChart(host, {
      width: host.clientWidth || (mobileMode ? 390 : 760),
      height: chartHeight,
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor,
        fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
        fontSize: 11,
        panes: { separatorColor: borderColor, separatorHoverColor: borderColor },
      },
      localization: { timeFormatter: formatCrosshairTime },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(148,163,184,0.45)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(148,163,184,0.45)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor,
        autoScale: true,
        scaleMargins: { top: 0.13, bottom: 0.08 },
      },
      timeScale: {
        borderColor,
        tickMarkFormatter: formatAxisTick,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: RIGHT_OFFSET,
        barSpacing: 6.5,
        minBarSpacing: 3, // 再小就看不清 K 线；看更早的历史靠左右滑动
        fixLeftEdge: true,
      },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: false,
        pinch: true,
      },
    });
    chartApiRef.current = chart;
    contextLinesRef.current = [];

    const rawCandles = activeTfObj.candles;
    const canTrimWarmup = rawCandles.length >= 360 && activeTfObj.ema200?.length >= 160;
    const displayStartTime = canTrimWarmup ? activeTfObj.ema200[0].time : rawCandles[0].time;
    const candles = canTrimWarmup ? rawCandles.filter((c) => c.time >= displayStartTime) : rawCandles;
    const total = candles.length;
    displayCountRef.current = total;
    const latestCandle = candles[total - 1];
    const pivotWindow = candles.slice(-PIVOT_WINDOW_BARS);

    // 计算当前默认视野的高低范围，防止远距参考线挤压主图 K 线纵轴
    const visSlice = candles.slice(-DEFAULT_VISIBLE_BARS);
    const visHigh = Math.max(...visSlice.map((c) => c.high));
    const visLow = Math.min(...visSlice.map((c) => c.low));
    const visSpan = Math.max(visHigh - visLow, latestCandle.close * 0.03);
    const isNearVisible = (price, padFactor = 0.28) =>
      Number.isFinite(price) && price >= visLow - visSpan * padFactor && price <= visHigh + visSpan * padFactor;

    const displayEma21 = canTrimWarmup ? activeTfObj.ema21.filter((x) => x.time >= displayStartTime) : activeTfObj.ema21;
    const displayEma200 = canTrimWarmup ? activeTfObj.ema200.filter((x) => x.time >= displayStartTime) : activeTfObj.ema200;
    const displayOsc = canTrimWarmup ? (activeTfObj.osc || []).filter((x) => x.time >= displayStartTime) : (activeTfObj.osc || []);

    const pf = pricePrecision(activeTfObj.spot);
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      priceLineVisible: false, // 关闭贯穿历史 K 线的整条默认虚线，只保留下方从最新 K 线向右延伸的短虚线
      lastValueVisible: true,
      priceFormat: { type: 'price', precision: pf.precision, minMove: pf.minMove },
    }, 0);
    candleSeriesRef.current = candleSeries;
    candleSeries.setData(candles);

    // 当前价短虚线：仅从最新一根 K 线向右连至价格轴，不覆盖左侧历史 K 线
    if (latestCandle && typeof candleSeries.attachPrimitive === 'function') {
      const rayColor = latestCandle.close >= latestCandle.open ? '#26a69a' : '#ef5350';
      const rayRenderer = {
        draw(target) {
          const y = candleSeries.priceToCoordinate(latestCandle.close);
          const x = chart.timeScale().timeToCoordinate(latestCandle.time);
          if (y == null || x == null) return;
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            if (x >= mediaSize.width) return;
            const startX = Math.max(0, x);
            const py = Math.round(y) + 0.5;
            context.save();
            context.strokeStyle = rayColor;
            context.lineWidth = 1;
            context.setLineDash([3, 3]);
            context.beginPath();
            context.moveTo(startX, py);
            context.lineTo(mediaSize.width, py);
            context.stroke();
            context.restore();
          });
        },
      };
      const rayView = { zOrder: () => 'normal', renderer: () => rayRenderer };
      candleSeries.attachPrimitive({ paneViews: () => [rayView] });
    }

    const ema21Map = new Map(displayEma21.map((x) => [x.time, x.value]));
    const ema200Map = new Map(displayEma200.map((x) => [x.time, x.value]));
    const oscMap = new Map(displayOsc.map((x) => [x.time, x]));

    // 1) EMA21（浅绿）与 EMA200（鲜红）
    if (showEma) {
      if (displayEma21.length) {
        const s21 = chart.addSeries(LineSeries, {
          color: ema21Color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          autoscaleInfoProvider: () => null,
        }, 0);
        s21.setData(displayEma21);
      }
      if (displayEma200.length) {
        const s200 = chart.addSeries(LineSeries, {
          color: ema200Color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          autoscaleInfoProvider: () => null,
        }, 0);
        s200.setData(displayEma200);
      }
    }

    // 收集所有主图标注（按时间去重合并，防文字重叠）
    const markers = [];
    const markerByKey = new Map();
    // 开单点优先：同侧临近 K 线已有开单标注时，不再叠信号文字（15m 仅避让 2 根，保留附近 M/W 形态标注）
    const nearTradeSpan = (timeframe === '15m' ? 2 : 6) * tradeTfSec;
    const nearTrade = (m) => tradeTfSec > 0 && chartTrades.some((t) => {
      const bt = tradeBarTime(t, tradeTfSec);
      const tPos = t.side === 'SHORT' ? 'aboveBar' : 'belowBar';
      if (bt != null && tPos === m.position && Math.abs(bt - m.time) <= nearTradeSpan) return true;
      if (timeframe === '15m' && t.pattern15m) {
        const { p1, mid, p2 } = t.pattern15m;
        if (tPos === m.position && ((p1 && Math.abs(p1.time - m.time) <= 900) || (p2 && Math.abs(p2.time - m.time) <= 900))) return true;
        if (tPos !== m.position && mid && Math.abs(mid.time - m.time) <= 900) return true;
      }
      return false;
    });
    const upsertMarker = (m) => {
      if (!m?.time || m.time < displayStartTime) return;
      const key = `${m.time}:${m.position}`;
      if (nearTrade(m)) return;
      const existing = markerByKey.get(key);
      if (existing) {
        const higher = Boolean(m.priority && (!existing.priority || m.priority > existing.priority));
        if (higher && existing.replaceOnHigher) {
          existing.text = m.text;
          existing.replaceOnHigher = Boolean(m.replaceOnHigher);
        } else if (m.text && !existing.text.includes(m.text)) {
          existing.text = existing.text ? `${m.text} · ${existing.text}` : m.text;
        }
        if (higher) {
          existing.color = m.color;
          existing.shape = m.shape;
          existing.size = m.size ?? existing.size;
          existing.priority = m.priority;
        }
      } else {
        const copy = { ...m };
        markerByKey.set(key, copy);
        markers.push(copy);
      }
    };

    // 2) 关键信号叠加：HH/HL/LH/LL 结构折线 + 15m 双底双顶/次低次高/破立21触发 + 4H 极值超买超卖 + 长影线
    if (showSignals) {
      const structPts = (activeTfObj.structurePivots || []).filter((p) => p.time >= displayStartTime);
      if (structPts.length >= 2) {
        const dedupStruct = [];
        for (const p of structPts) {
          if (!dedupStruct.length || p.time > dedupStruct[dedupStruct.length - 1].time) {
            dedupStruct.push(p);
          }
        }
        if (dedupStruct.length >= 2) {
          const structLine = chart.addSeries(LineSeries, {
            color: isLight ? 'rgba(100, 116, 139, 0.28)' : 'rgba(148, 163, 184, 0.20)',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          }, 0);
          structLine.setData(
            dedupStruct.map((p, idx) => {
              const prev = idx > 0 ? dedupStruct[idx - 1] : null;
              const rising = prev ? p.price >= prev.price : p.bullBias !== false;
              return {
                time: p.time,
                value: p.price,
                color: rising
                  ? (isLight ? 'rgba(16, 185, 129, 0.28)' : 'rgba(52, 211, 153, 0.22)')
                  : (isLight ? 'rgba(239, 68, 68, 0.28)' : 'rgba(248, 113, 113, 0.22)'),
              };
            })
          );

          // 有开单标注时，结构折线保留，HH/HL 文字只标最近 4 个，避免糊图
          (tradesOn ? dedupStruct.slice(-4) : dedupStruct).forEach((p) => {
            if (p.tag !== 'HH' && p.tag !== 'LH' && p.tag !== 'HL' && p.tag !== 'LL') return;
            const isHigh = p.type === 'H';
            const isBull = p.tag === 'HH' || p.tag === 'HL';
            upsertMarker({
              time: p.time,
              position: isHigh ? 'aboveBar' : 'belowBar',
              color: isBull
                ? (isLight ? 'rgba(5, 150, 105, 0.72)' : 'rgba(110, 231, 183, 0.65)')
                : (isLight ? 'rgba(220, 38, 38, 0.72)' : 'rgba(252, 165, 165, 0.65)'),
              shape: 'circle',
              text: p.tag,
              priority: 1,
              replaceOnHigher: true,
            });
          });
        }
      }

      // 4H 超买 / 超卖与关键位共振观察点由下方独立的 4H Watch 交互层绘制（支持点击切换 1H / 15m）

      // 4H / 1H 近期显著长影线信号标注（近 8 根内最新 2 根）
      if (timeframe === '4h' || timeframe === '1h') {
        (activeTfObj.wicks || []).filter((w) => w.barsAgo <= 8).slice(tradesOn ? -1 : -2).forEach((w) => {
          upsertMarker({
            time: w.time,
            position: w.side === 'BULL' ? 'belowBar' : 'aboveBar',
            color: w.side === 'BULL' ? '#2dd4bf' : '#fb923c',
            shape: 'circle',
            text: w.side === 'BULL' ? `下影${w.wickRatio}%` : `上影${w.wickRatio}%`,
            priority: 3,
          });
        });
      }

      // 15m（含 A 破21 / B 破颈线 / C 1H过21）与 1H（保留双顶/双底）活跃形态折线与标注
      const activePatObj = timeframe === '15m' ? setup.tf15?.pattern15m : (timeframe === '1h' ? setup.tf1?.pattern1h : null);
      if (activePatObj) {
        const pObj = activePatObj;
        const is1h = timeframe === '1h';
        const toStrictSeriesPoints = (rawPts) => {
          const out = [];
          for (const pt of rawPts) {
            if (!pt || !Number.isFinite(pt.time) || !Number.isFinite(pt.price) || pt.time < displayStartTime) continue;
            if (!out.length || pt.time > out[out.length - 1].time) {
              out.push({ time: pt.time, value: pt.price });
            }
          }
          return out;
        };

        const pat = pObj.visualPatterns?.[0] || null;
        if (pat) {
          const isBottom = pat.type === 'DOUBLE_BOTTOM';
          const mainColor = isBottom ? '#2dd4bf' : '#fb923c';
          const neckColor = isBottom ? 'rgba(45, 212, 191, 0.65)' : 'rgba(251, 146, 60, 0.65)';
          const rightTail = isBottom
            ? (latestCandle.time > pat.l2.time && latestCandle.close > pat.l2.price ? { time: latestCandle.time, price: latestCandle.close } : null)
            : (latestCandle.time > pat.h2.time && latestCandle.close < pat.h2.price ? { time: latestCandle.time, price: latestCandle.close } : null);

          const pts = isBottom
            ? toStrictSeriesPoints([pat.l1, pat.peak, pat.l2, rightTail])
            : toStrictSeriesPoints([pat.h1, pat.trough, pat.h2, rightTail]);

          if (pts.length >= 3) {
            const patSeries = chart.addSeries(LineSeries, {
              color: mainColor,
              lineWidth: is1h ? 2 : 2.5,
              lineStyle: LineStyle.Solid,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            }, 0);
            patSeries.setData(pts);
          }

          const midPt = isBottom ? pat.peak : pat.trough;
          if (midPt && midPt.time >= displayStartTime && latestCandle.time > midPt.time) {
            const neckSeries = chart.addSeries(LineSeries, {
              color: neckColor,
              lineWidth: 1,
              lineStyle: LineStyle.Dotted,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            }, 0);
            neckSeries.setData([
              { time: midPt.time, value: midPt.price },
              { time: latestCandle.time, value: midPt.price },
            ]);
          }

          if (isBottom) {
            upsertMarker({ time: pat.l1.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: is1h ? '1H双底①' : 'W底①', priority: 4 });
            upsertMarker({ time: pat.l2.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: is1h ? '1H双底②' : 'W底②', priority: 5 });
          } else {
            upsertMarker({ time: pat.h1.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: is1h ? '1H双顶①' : 'M顶①', priority: 4 });
            upsertMarker({ time: pat.h2.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: is1h ? '1H双顶②' : 'M顶②', priority: 5 });
          }
        } else if (!is1h && pObj.bullRetest) {
          upsertMarker({ time: pObj.bullRetest.l1.time, position: 'belowBar', color: '#3dd68c', shape: 'circle', text: '前低', priority: 3 });
          upsertMarker({ time: pObj.bullRetest.l2.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: '次低HL', priority: 4 });
        } else if (!is1h && pObj.bearRetest) {
          upsertMarker({ time: pObj.bearRetest.h1.time, position: 'aboveBar', color: '#f87171', shape: 'circle', text: '前高', priority: 3 });
          upsertMarker({ time: pObj.bearRetest.h2.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: '次高LH', priority: 4 });
        }

        // 仅画已收盘的形态提示，正式批次以交易记录为准。
        if (!is1h) {
          const closedPattern = setup.tf15?.pattern15m;
          const aCross = closedPattern?.emaCross;
          const bBreak = closedPattern?.necklineBreak;
          const sameAB = Boolean(aCross && bBreak && aCross.time === bBreak.time && aCross.side === bBreak.side);
          if (sameAB) {
            upsertMarker({
              time: aCross.time,
              position: aCross.side === 'LONG' ? 'belowBar' : 'aboveBar',
              color: aCross.side === 'LONG' ? '#3dd68c' : '#f87171',
              shape: aCross.side === 'LONG' ? 'arrowUp' : 'arrowDown',
                text: '破21+颈线',
              priority: 6,
            });
          } else {
            if (aCross) {
              upsertMarker({
                time: aCross.time,
                position: aCross.side === 'LONG' ? 'belowBar' : 'aboveBar',
                color: aCross.side === 'LONG' ? '#3dd68c' : '#f87171',
                shape: aCross.side === 'LONG' ? 'arrowUp' : 'arrowDown',
                text: aCross.side === 'LONG' ? '上21' : '破21',
                priority: 5,
              });
            }
            if (bBreak) {
              upsertMarker({
                time: bBreak.time,
                position: bBreak.side === 'LONG' ? 'belowBar' : 'aboveBar',
                color: bBreak.side === 'LONG' ? '#2dd4bf' : '#fb923c',
                shape: bBreak.side === 'LONG' ? 'arrowUp' : 'arrowDown',
                text: '破颈',
                priority: 5,
              });
            }
          }

          // C 批（v5）：A 触发后 48h 内，1H M顶/W底右肩首次收盘穿过 1H EMA21
          const tf1h = setup.tf1;
          if (aCross && tf1h?.candles?.length) {
            const cBar1h = tf1h.candles.find((b) => {
              const closeTs = b.time + 3600;
              if (closeTs < aCross.time + 900 || closeTs > aCross.time + 48 * 3600) return false;
              return is1hMTopCBatchTriggered(tf1h.candles, closeTs, aCross.side === 'LONG', aCross.time);
            });
            if (cBar1h) {
              const c15Time = cBar1h.time + 2700; // 1H 收盘对应的最后一根 15m 开盘时间
              if (c15Time >= displayStartTime && c15Time <= latestCandle.time) {
                upsertMarker({
                  time: c15Time,
                  position: aCross.side === 'LONG' ? 'belowBar' : 'aboveBar',
                  color: '#f5b731',
                  shape: 'circle',
                  text: '1H二破21',
                  priority: 5,
                });
              }
            }
          }
        }
      }
    }

    const addContextLine = (options) => {
      contextLinesRef.current.push({ type: 'priceLine', line: candleSeries.createPriceLine(options), label: options.axisLabelVisible });
    };

    // 3) 4H 大级别真关键位叠加（默认开启；淡色形成区间仅供参考 + 中心触发线；弱化远端与形成点；支持点按查详情；历史观察复盘态还原波段起点可见关键位）
    levelHitBoxesRef.current = [];
    hitLevelRef.current = null;
    keyLevelUpdateRef.current = null;
    if (showKeyLevels && candles.length >= 2) {
      const rawMajor4h = displayKeyLevelBundle.allDisplayLevels;
      const roleBandColors = {
        RES: isLight ? 'rgba(220, 38, 38, 0.065)' : 'rgba(248, 113, 113, 0.075)',
        SUP: isLight ? 'rgba(5, 150, 105, 0.065)' : 'rgba(52, 211, 153, 0.075)',
        FLIP: isLight ? 'rgba(180, 83, 9, 0.065)' : 'rgba(245, 183, 49, 0.075)',
      };
      const roleColors = {
        RES: isLight ? 'rgba(220, 38, 38, 0.56)' : 'rgba(248, 113, 113, 0.62)',
        SUP: isLight ? 'rgba(5, 150, 105, 0.56)' : 'rgba(52, 211, 153, 0.62)',
        FLIP: isLight ? 'rgba(180, 83, 9, 0.58)' : 'rgba(245, 183, 49, 0.64)',
      };
      const roleDotColors = {
        RES: isLight ? '#dc2626' : '#f87171',
        SUP: isLight ? '#059669' : '#34d399',
        FLIP: isLight ? '#b45309' : '#f5b731',
      };
      const roleTextColors = {
        RES: isLight ? '#b91c1c' : '#fca5a5',
        SUP: isLight ? '#047857' : '#6ee7b7',
        FLIP: isLight ? '#a16207' : '#fcd34d',
      };
      const bTierColors = {
        line: isLight ? 'rgba(100, 116, 139, 0.62)' : 'rgba(148, 163, 184, 0.58)',
        band: isLight ? 'rgba(100, 116, 139, 0.05)' : 'rgba(148, 163, 184, 0.06)',
        dot: isLight ? '#64748b' : '#94a3b8',
        text: isLight ? '#475569' : '#cbd5e1',
      };
      const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'];
      const firstCandleTime = candles[0].time;
      const lastCandleTime = candles[candles.length - 1].time;
      const tfSecCur = TRADE_TF_SEC[timeframe] || (timeframe === '5m' ? 300 : 14400);
      const refPrice = isWatchReplay ? selectedWatch.price : (latestCandle?.close || 0);
      const replayFocusPrice = isWatchReplay
        ? (selectedWatchView?.hitLevel?.price ?? selectedWatchView?.nearestLevel?.price ?? null)
        : null;
      const nearestAboveKey = nearestLevelSummary.above?.key || null;
      const nearestBelowKey = nearestLevelSummary.below?.key || null;

      // 将 4H 触碰点映射到当前周期的最精确 K 线索引（4H 直接对齐，1H/15m/5m 定位该 4H 区间内的最高/最低极值柱）
      const mapTouchToBarIdx = (pt) => {
        if (!Number.isFinite(pt?.time) || pt.time > lastCandleTime) return -1;
        if (pt.time + 14400 <= firstCandleTime) return -1;
        if (tfSecCur >= 14400) {
          let exact = candles.findIndex((c) => c.time === pt.time);
          if (exact < 0 && pt.time >= firstCandleTime) {
            exact = candles.findIndex((c) => c.time >= pt.time);
          }
          return exact;
        }
        let bestIdx = -1;
        let bestVal = pt.kind === 'H' ? -Infinity : Infinity;
        const winEnd = pt.time + 14400;
        for (let i = 0; i < candles.length; i += 1) {
          const c = candles[i];
          if (c.time < pt.time) continue;
          if (c.time >= winEnd) break;
          const v = pt.kind === 'H' ? c.high : c.low;
          if (pt.kind === 'H' ? v > bestVal : v < bestVal) {
            bestVal = v;
            bestIdx = i;
          }
        }
        return bestIdx;
      };

      const preparedLevels = [];
      rawMajor4h.forEach((lv) => {
        if (!Number.isFinite(lv?.price)) return;
        const isBTier = Boolean(lv.observationOnly || lv.tier === 'B');
        const role = lv.role;
        const code = lv.code;
        const color = isBTier ? bTierColors.line : roleColors[role];
        const bandColor = isBTier ? bTierColors.band : roleBandColors[role];
        const dotColor = isBTier ? bTierColors.dot : roleDotColors[role];
        const textColor = isBTier ? bTierColors.text : roleTextColors[role];

        const sortedTouches = Array.isArray(lv.touches)
          ? [...lv.touches].filter((pt) => Number.isFinite(pt?.time)).sort((a, b) => a.time - b.time)
          : [];
        const originTouchTime = sortedTouches.length ? sortedTouches[0].time : firstCandleTime;
        if (originTouchTime > lastCandleTime) return;

        const mappedTouches = [];
        sortedTouches.forEach((pt, ti) => {
          const barIdx = mapTouchToBarIdx(pt);
          if (barIdx < 0) return;
          const num = CIRCLED[ti] || String(ti + 1);
          const bar = candles[barIdx];
          mappedTouches.push({
            barIdx,
            time: bar.time,
            price: pt.kind === 'H' ? Math.max(bar.high, pt.price || bar.high) : Math.min(bar.low, pt.price || bar.low),
            rawPrice: pt.price,
            kind: pt.kind,
            num,
            isOrigin: ti === 0,
          });
        });

        let startsBeforeData = false;
        let startIdx = 0;
        if (originTouchTime < firstCandleTime) {
          startsBeforeData = true;
          startIdx = 0;
        } else if (mappedTouches.length && mappedTouches[0].isOrigin) {
          startIdx = mappedTouches[0].barIdx;
        } else {
          const idx = candles.findIndex((c) => c.time >= originTouchTime);
          if (idx < 0) return;
          startIdx = idx;
        }

        const distPct = refPrice > 0 ? Math.abs(lv.price - refPrice) / refPrice : 0;
        const isNearest = !isBTier && (lv.key === nearestAboveKey || lv.key === nearestBelowKey);
        const isReplayFocus = !isBTier && Number.isFinite(replayFocusPrice) && Math.abs(lv.price - replayFocusPrice) / Math.max(lv.price, 1e-9) < 0.0005;
        const isFar = !isNearest && !isReplayFocus && distPct > 0.05;
        const priceShort = formatCryptoPrice(lv.price, symbol).replace(/\.0+$/, '');
        preparedLevels.push({
          key: lv.key,
          isBTier,
          price: lv.price,
          bandLow: Number.isFinite(lv.bandLow) ? lv.bandLow : lv.price,
          bandHigh: Number.isFinite(lv.bandHigh) ? lv.bandHigh : lv.price,
          score: lv.score || 0,
          distPct,
          isNearest,
          isReplayFocus,
          isFar,
          role,
          code,
          label: `${code} ${priceShort}`,
          color,
          bandColor,
          dotColor,
          textColor,
          startsBeforeData,
          startIdx,
          mappedTouches,
        });
      });

      if (preparedLevels.length && typeof candleSeries.attachPrimitive === 'function') {
        const keyLevelsState = { visible: true, requestUpdate: null };
        const pillBg = isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(11, 17, 29, 0.88)';
        const ringStroke = isLight ? '#ffffff' : '#0b111d';
        const keyLevelsRenderer = {
          draw(target) {
            if (!keyLevelsState.visible) {
              levelHitBoxesRef.current = [];
              return;
            }
            const timeScale = chart.timeScale();
            const curPriceY = latestCandle ? candleSeries.priceToCoordinate(latestCandle.close) : null;
            const selKey = selectedLevelKeyRef.current;
            const hitBoxes = [];
            target.useMediaCoordinateSpace(({ context, mediaSize }) => {
              const W = mediaSize.width;
              const H = mediaSize.height;
              const drawnLabels = [];

              context.save();
              for (const lv of preparedLevels) {
                const y = candleSeries.priceToCoordinate(lv.price);
                if (y == null || y < 6 || y > H - 6) continue;
                const rawStartX = lv.startsBeforeData ? 0 : timeScale.logicalToCoordinate(lv.startIdx);
                if (rawStartX == null || rawStartX >= W) continue;
                const x0 = Math.max(0, rawStartX);
                const py = Math.round(y) + 0.5;
                const isSelected = selKey === lv.key;
                const emphasized = isSelected || lv.isReplayFocus || lv.isNearest;
                const lineAlpha = lv.isBTier
                  ? (isSelected ? 0.95 : 0.48)
                  : (isSelected ? 1 : (lv.isReplayFocus ? 0.96 : (lv.isNearest ? 0.90 : (lv.isFar ? 0.28 : 0.52))));

                // 0) 淡色形成区间（bandLow ~ bandHigh，仅供参考，不替代中心触发线）
                if (lv.bandHigh > lv.bandLow) {
                  const yHigh = candleSeries.priceToCoordinate(lv.bandHigh);
                  const yLow = candleSeries.priceToCoordinate(lv.bandLow);
                  if (yHigh != null && yLow != null) {
                    const topY = Math.max(2, Math.min(yHigh, yLow));
                    const botY = Math.min(H - 2, Math.max(yHigh, yLow));
                    if (botY - topY >= 1.5) {
                      context.save();
                      context.globalAlpha = lv.isBTier ? (isSelected ? 1 : 0.5) : (isSelected ? 1.5 : (lv.isFar ? 0.35 : 0.85));
                      context.fillStyle = lv.bandColor;
                      context.fillRect(x0, topY, W - x0, botY - topY);
                      context.restore();
                    }
                  }
                }

                // 1) 中心触发线：从最早形成点向右延伸至价格轴（远端自动弱化，B 级用细点线隔离显示）
                context.save();
                context.globalAlpha = lineAlpha;
                context.strokeStyle = lv.color;
                context.lineWidth = isSelected ? 1.65 : (lv.isReplayFocus ? 1.45 : 1);
                context.setLineDash(lv.isBTier ? [2, 3] : (lv.role === 'FLIP' ? [] : [4, 4]));
                context.beginPath();
                context.moveTo(x0, py);
                context.lineTo(W, py);
                context.stroke();

                // 2) 起点小竖刻，标明生效起点
                if (!lv.startsBeforeData && rawStartX >= 0 && rawStartX <= W) {
                  context.setLineDash([]);
                  context.strokeStyle = lv.dotColor;
                  context.lineWidth = isSelected ? 1.5 : 1.1;
                  context.beginPath();
                  context.moveTo(Math.round(rawStartX) + 0.5, py - 3.5);
                  context.lineTo(Math.round(rawStartX) + 0.5, py + 3.5);
                  context.stroke();
                }
                context.restore();

                // 3) 形成点默认弱化为小淡点（不挡 K 线），仅点按选中该关键位时完整展开锚点、短虚线与序号
                for (const pt of lv.mappedTouches) {
                  const tx = timeScale.logicalToCoordinate(pt.barIdx);
                  if (tx == null || tx < -6 || tx > W + 6) continue;
                  const tyRaw = candleSeries.priceToCoordinate(pt.rawPrice ?? pt.price);
                  const ty = tyRaw != null ? Math.max(4, Math.min(H - 4, tyRaw)) : py;
                  context.save();
                  if (isSelected) {
                    if (Math.abs(ty - py) > 3) {
                      context.strokeStyle = lv.color;
                      context.lineWidth = 1;
                      context.setLineDash([2, 2]);
                      context.beginPath();
                      context.moveTo(Math.round(tx) + 0.5, ty);
                      context.lineTo(Math.round(tx) + 0.5, py);
                      context.stroke();
                    }
                    context.setLineDash([]);
                    context.fillStyle = lv.dotColor;
                    context.strokeStyle = ringStroke;
                    context.lineWidth = 1.4;
                    context.beginPath();
                    context.arc(tx, ty, 3.6, 0, Math.PI * 2);
                    context.fill();
                    context.stroke();
                    context.font = '600 8px "IBM Plex Mono", "Noto Sans SC", sans-serif';
                    context.textAlign = 'center';
                    context.textBaseline = 'middle';
                    context.fillStyle = lv.textColor;
                    const ny = pt.kind === 'H' ? Math.max(8, ty - 8) : Math.min(H - 8, ty + 8);
                    context.fillText(`${lv.code}${pt.num}`, tx, ny);
                  } else {
                    context.globalAlpha = lv.isBTier ? 0.24 : (lv.isFar ? 0.22 : (emphasized ? 0.52 : 0.34));
                    context.fillStyle = lv.dotColor;
                    context.beginPath();
                    context.arc(tx, ty, emphasized ? 2.2 : 1.7, 0, Math.PI * 2);
                    context.fill();
                  }
                  context.restore();
                }

                hitBoxes.push({ type: 'line', key: lv.key, x0, x1: W, y0: py - 6, y1: py + 6, py });
                drawnLabels.push({ lv, py, isSelected, emphasized });
              }

              // 4) 右端紧凑防叠字价格标签：默认关闭保持主图干净，可在「图层 → 关键位文字标注」按需开启（更小字号防遮挡）
              if (showKeyLevelLabels) {
                const usedYs = curPriceY != null ? [curPriceY] : [];
                context.font = '500 8.5px "IBM Plex Mono", "Noto Sans SC", sans-serif';
                context.textAlign = 'right';
                context.textBaseline = 'middle';
                const prioOf = (d) => (d.isSelected ? 1000 : 0)
                  + (d.lv.isReplayFocus ? 900 : 0)
                  + (d.lv.isNearest ? 800 : 0)
                  - (d.lv.isBTier ? 250 : 0)
                  - (d.lv.distPct * 100)
                  + d.lv.score * 0.2;
                const byPrio = [...drawnLabels].sort((a, b) => prioOf(b) - prioOf(a));
                for (const { lv, py, isSelected, emphasized } of byPrio) {
                  let ly = lv.role === 'SUP' ? py + 6.5 : py - 6.5;
                  if (ly < 8) ly = py + 6.5;
                  if (ly > H - 8) ly = py - 6.5;
                  if (usedYs.some((uy) => Math.abs(uy - ly) < 12)) {
                    const alt = ly < py ? py + 6.5 : py - 6.5;
                    if (alt >= 8 && alt <= H - 8 && !usedYs.some((uy) => Math.abs(uy - alt) < 12)) {
                      ly = alt;
                    } else if (emphasized) {
                      const nudged = Math.max(8, Math.min(H - 8, py < (curPriceY ?? H / 2) ? py - 13 : py + 13));
                      if (!usedYs.some((uy) => Math.abs(uy - nudged) < 11)) ly = nudged;
                      else continue;
                    } else {
                      continue;
                    }
                  }
                  usedYs.push(ly);
                  const tw = context.measureText(lv.label).width;
                  const rx = W - 4;
                  const bx = rx - tw - 6;
                  const by = Math.round(ly) - 5.5;
                  context.save();
                  context.globalAlpha = isSelected ? 1 : (emphasized ? 0.94 : (lv.isFar ? 0.42 : 0.68));
                  context.fillStyle = pillBg;
                  context.fillRect(bx, by, tw + 6, 11);
                  if (isSelected || lv.isReplayFocus) {
                    context.strokeStyle = lv.dotColor;
                    context.lineWidth = 1;
                    context.strokeRect(bx + 0.5, by + 0.5, tw + 5, 10);
                  }
                  context.fillStyle = lv.textColor;
                  context.fillText(lv.label, rx - 3, Math.round(ly) + 0.5);
                  context.restore();
                  hitBoxes.push({ type: 'pill', key: lv.key, x0: bx - 3, x1: rx + 2, y0: by - 3, y1: by + 14, py });
                }
              }
              context.restore();
            });
            levelHitBoxesRef.current = hitBoxes;
          },
        };
        const keyLevelsView = { zOrder: () => 'normal', renderer: () => keyLevelsRenderer };
        candleSeries.attachPrimitive({
          attached({ requestUpdate }) {
            keyLevelsState.requestUpdate = requestUpdate;
            keyLevelUpdateRef.current = requestUpdate;
          },
          detached() {
            const prev = keyLevelsState.requestUpdate;
            keyLevelsState.requestUpdate = null;
            if (keyLevelUpdateRef.current === prev) keyLevelUpdateRef.current = null;
          },
          paneViews: () => [keyLevelsView],
        });
        hitLevelRef.current = (point) => {
          if (!point || !keyLevelsState.visible) return null;
          // 优先命中右侧价格胶囊，其次命中水平射线本身
          for (let i = levelHitBoxesRef.current.length - 1; i >= 0; i -= 1) {
            const b = levelHitBoxesRef.current[i];
            if (b.type === 'pill' && point.x >= b.x0 && point.x <= b.x1 && point.y >= b.y0 && point.y <= b.y1) return b;
          }
          for (let i = levelHitBoxesRef.current.length - 1; i >= 0; i -= 1) {
            const b = levelHitBoxesRef.current[i];
            if (b.type === 'line' && point.x >= b.x0 && point.x <= b.x1 && point.y >= b.y0 && point.y <= b.y1) return b;
          }
          return null;
        };
        contextLinesRef.current.push({
          type: 'primitive',
          setVisible: (vis) => {
            keyLevelsState.visible = vis;
            keyLevelsState.requestUpdate?.();
          },
        });
      }

      // 非 4H 周期叠加 4H EMA200 水平参考线（历史复盘仅用起点前已收 4H EMA200，缺历史时不绘制）
      const ema200_4h = displayEma200_4h;
      if (timeframe !== '4h' && Number.isFinite(ema200_4h) && isNearVisible(ema200_4h, 0.35)) {
        addContextLine({
          price: ema200_4h,
          color: ema200Color,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: false,
          title: `${isWatchReplay ? '复盘起点 ' : ''}4H EMA200 ${formatCryptoPrice(ema200_4h, symbol)}`,
        });
      }
    }

    // 4) AI 交易计划风控线（主/宽档 SL + T1 + T2；历史复盘态严格隔离，不叠加实时计划线）
    if (showPlanLines && activePlan && !isWatchReplay) {
      const stopLinePrice = stopTier === 'WIDE' ? activePlan.wideStopLoss : activePlan.stopLoss;
      const isBlocked = !effectiveRiskPct;
      const planLines = [
        {
          price: stopLinePrice,
          color: isBlocked ? 'rgba(248, 113, 113, 0.5)' : '#f87171',
          lineWidth: isBlocked ? 1 : 2,
          lineStyle: LineStyle.Dashed,
          title: 'SL',
          pad: 0.45,
        },
        {
          price: activePlan.target1,
          color: isBlocked ? 'rgba(45, 212, 191, 0.5)' : '#2dd4bf',
          lineWidth: isBlocked ? 1 : 2,
          lineStyle: LineStyle.Dashed,
          title: 'T1',
          pad: 0.55,
        },
        {
          price: activePlan.target2,
          color: isBlocked ? 'rgba(61, 214, 140, 0.45)' : '#3dd68c',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          title: 'T2',
          pad: 0.75,
        },
      ];

      planLines.forEach((pl) => {
        if (!isNearVisible(pl.price, pl.pad)) return;
        addContextLine({
          price: pl.price,
          color: pl.color,
          lineWidth: pl.lineWidth,
          lineStyle: pl.lineStyle,
          axisLabelVisible: true,
          title: pl.title,
        });
      });
    }

    if (markers.length) {
      markers.sort((a, b) => a.time - b.time);
      createSeriesMarkers(
        candleSeries,
        markers.map(({ priority: _p, replaceOnHigher: _r, ...m }) => m)
      );
    }

    // 副图超买/超卖通道
    if (showOsc && displayOsc.length) {
      const oscHist = chart.addSeries(HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: 'price', precision: 0, minMove: 1 },
      }, 1);
      oscHist.setData(
        displayOsc.map((pt) => ({
          time: pt.time,
          value: pt.oversold || pt.overbought ? pt.value : 0,
          color: pt.oversold ? 'rgba(110, 231, 183, 0.72)' : pt.overbought ? 'rgba(252, 165, 165, 0.72)' : 'rgba(0,0,0,0)',
        }))
      );

      const oscLine = chart.addSeries(LineSeries, {
        color: isLight ? '#475569' : '#94a3b8',
        lineWidth: 1.5,
        priceLineVisible: false,
        lastValueVisible: true,
      }, 1);
      oscLine.setData(displayOsc.map((pt) => ({ time: pt.time, value: pt.value })));

      oscLine.createPriceLine({ price: 35, color: 'rgba(252,165,165,0.4)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });
      oscLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.18)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
      oscLine.createPriceLine({ price: -35, color: 'rgba(110,231,183,0.4)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' });

      const panes = chart.panes?.();
      if (panes && panes[0] && panes[1]) {
        panes[0].setStretchFactor?.(0.84);
        panes[1].setStretchFactor?.(0.16);
        panes[0].priceScale?.('right')?.applyOptions({ autoScale: true, scaleMargins: { top: 0.13, bottom: 0.08 } });
      }
    }

    const applyDefaultViewport = () => {
      try {
        candleSeries.priceScale().setAutoScale(true);
        chart.timeScale().setVisibleLogicalRange(defaultView(total, host.clientWidth));
      } catch {
        chart.timeScale().fitContent();
      }
    };
    const viewKey = `${symbol}:${timeframe}`;
    const pendingJump = pendingJumpRef.current?.tf === timeframe ? pendingJumpRef.current : null;
    let jumpIdx = -1;
    let jumpSpanOverride = null;
    if (pendingJump?.watchTime != null) {
      const idx = candles.findIndex((b) => b.time >= pendingJump.watchTime);
      if (idx >= 0) {
        jumpIdx = idx;
        jumpSpanOverride = timeframe === '15m' ? 96 : (timeframe === '1h' ? 76 : null);
      } else if (pendingJump.watchEndTime != null) {
        const idx2 = candles.findIndex((b) => b.time >= pendingJump.watchEndTime);
        if (idx2 >= 0) {
          jumpIdx = idx2;
          jumpSpanOverride = timeframe === '15m' ? 96 : (timeframe === '1h' ? 76 : null);
        }
      }
    } else if (pendingJump?.tradeId) {
      const jumpTrade = chartTrades.find((t) => t.id === pendingJump.tradeId) || null;
      const jumpBt = jumpTrade && tradeTfSec ? tradeBarTime(jumpTrade, tradeTfSec) : null;
      jumpIdx = jumpBt != null ? candles.findIndex((b) => b.time === jumpBt) : -1;
    }
    const forceDefault = resetViewportFlagRef.current;
    if (forceDefault) resetViewportFlagRef.current = false;
    const savedView = !forceDefault && !pendingJump && viewportRef.current?.key === viewKey ? viewportRef.current : null;
    if (jumpIdx >= 0 && !forceDefault) {
      pendingJumpRef.current = null;
      const baseSpan = Math.max(45, Math.min(DEFAULT_VISIBLE_BARS, (host.clientWidth || 1000) / 8.5));
      const span = jumpSpanOverride ? Math.min(jumpSpanOverride, Math.max(45, baseSpan)) : baseSpan;
      const from = Math.max(0, jumpIdx - span * 0.34);
      candleSeries.priceScale().setAutoScale(true);
      chart.timeScale().setVisibleLogicalRange({ from, to: from + span });
      setCardDock(jumpIdx - from > span / 2 ? 'left' : 'right');
    } else if (savedView) {
      // 数据刷新 / 切换图层时保持原视野，不跳回最新
      const to = total - savedView.fromEnd;
      chart.timeScale().setVisibleLogicalRange({ from: to - savedView.span, to });
      if (savedView.priceRange) candleSeries.priceScale().setVisibleRange(savedView.priceRange);
    } else {
      if (pendingJump) pendingJumpRef.current = null;
      applyDefaultViewport();
    }

    // 触控板 / Shift+滚轮左右滑动看历史；上下滚动仍交给页面，不会误缩放
    const onWheel = (e) => {
      if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range) return;
      e.preventDefault();
      const pxPerUnit = e.deltaMode === 1 ? 16 : 1;
      const shift = (e.deltaX * pxPerUnit) / chart.timeScale().options().barSpacing;
      const span = range.to - range.from;
      const from = Math.min(Math.max(0, range.from + shift), Math.max(0, total + RIGHT_OFFSET - span));
      chart.timeScale().setVisibleLogicalRange({ from, to: from + span });
    };
    host.addEventListener('wheel', onWheel, { passive: false });

    let lastVisKey = '';
    const checkViewMoved = (range) => {
      if (!range) return;
      const home = defaultView(total, host.clientWidth);
      const homeSpan = home.to - home.from;
      setViewMoved(home.to - range.to > 6 || Math.abs(range.to - range.from - homeSpan) > homeSpan * 0.12);
      const i0 = Math.max(0, Math.min(total - 1, Math.floor(range.from)));
      const i1 = Math.max(0, Math.min(total - 1, Math.ceil(range.to)));
      const fromTime = candles[i0]?.time;
      const toTime = candles[i1]?.time;
      let rightAxisWidth = 0;
      try {
        rightAxisWidth = Math.round(chart.priceScale('right')?.width?.() || 0);
      } catch {
        rightAxisWidth = 0;
      }
      const hostWidth = Math.round(host.clientWidth || 0);
      const visKey = `${fromTime}:${toTime}:${range.from.toFixed(3)}:${range.to.toFixed(3)}:${rightAxisWidth}:${hostWidth}`;
      if (fromTime != null && toTime != null && visKey !== lastVisKey) {
        lastVisKey = visKey;
        setVisibleTimeRange({
          fromTime,
          toTime,
          fromLogical: range.from,
          toLogical: range.to,
          displayTotal: total,
          rightAxisWidth,
          hostWidth,
        });
      }
    };
    checkViewMoved(chart.timeScale().getVisibleLogicalRange());
    let fitRaf = 0;
    const onVisibleLogicalRangeChange = (range) => {
      checkViewMoved(range);
      if (!autoFitYRef.current || fitRaf) return;
      fitRaf = requestAnimationFrame(() => {
        fitRaf = 0;
        try {
          const ps = candleSeries.priceScale();
          if (!ps.options().autoScale) ps.setAutoScale(true);
        } catch {
          // chart may already be disposed
        }
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);

    const buildLegend = (bar) => {
      if (!bar) return null;
      const t = bar.time;
      const o = oscMap.get(t);
      const chg = bar.open > 0 ? ((bar.close - bar.open) / bar.open) * 100 : 0;
      return {
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        chg,
        ema21: ema21Map.get(t) ?? null,
        ema200: ema200Map.get(t) ?? null,
        rsi: o?.rsi ?? null,
        osc: o?.value ?? null,
      };
    };
    setHoverInfo(buildLegend(latestCandle));
    setCrosshairBarTime(null);

    const onCrosshairMove = (param) => {
      host.style.cursor = (
        hitWatchRef.current?.(param?.point)
        || hitTradeRef.current?.(param?.point)
        || hitLevelRef.current?.(param?.point)
      ) ? 'pointer' : '';
      if (!param?.time) {
        setHoverInfo(buildLegend(latestCandle));
        setCrosshairBarTime(null);
        return;
      }
      const bar = param.seriesData?.get(candleSeries);
      if (bar && bar.close != null) {
        setHoverInfo(buildLegend({ ...bar, time: param.time }));
        setCrosshairBarTime(Number(param.time));
      }
    };
    const onChartClick = (param) => {
      const watchHit = hitWatchRef.current?.(param?.point);
      if (watchHit) {
        setSelectedTradeId(null);
        setSelectedLevelKey(null);
        setCardDock(watchHit.cx > host.clientWidth / 2 ? 'left' : 'right');
        setSelectedWatchId((prev) => (prev === watchHit.wp.id ? null : watchHit.wp.id));
        return;
      }
      const tradeHit = hitTradeRef.current?.(param?.point);
      if (tradeHit) {
        setSelectedWatchId(null);
        setSelectedLevelKey(null);
        setCardDock(tradeHit.x > host.clientWidth / 2 ? 'left' : 'right');
        setSelectedTradeId(tradeHit.t.id);
        return;
      }
      setSelectedTradeId(null);
      const lvHit = hitLevelRef.current?.(param?.point);
      if (lvHit) {
        setCardDock((param?.point?.x || 0) > host.clientWidth / 2 ? 'left' : 'right');
        setSelectedLevelKey((prev) => (prev === lvHit.key ? null : lvHit.key));
        return;
      }
      setSelectedLevelKey(null);
      if (timeframe === '4h') setSelectedWatchId(null);
    };
    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.subscribeClick(onChartClick);

    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width;
        if (w && w > 120) {
          chart.applyOptions({ width: Math.floor(w) });
          try {
            checkViewMoved(chart.timeScale().getVisibleLogicalRange());
          } catch {
            // chart may already be disposed
          }
        }
      });
      ro.observe(host);
    }

    return () => {
      if (fitRaf) cancelAnimationFrame(fitRaf);
      host.style.cursor = '';
      const range = chart.timeScale().getVisibleLogicalRange();
      viewportRef.current = range
        ? {
            key: viewKey,
            span: range.to - range.from,
            fromEnd: total - range.to,
            priceRange: autoFitYRef.current ? null : candleSeries.priceScale().getVisibleRange(),
          }
        : null;
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      chart.unsubscribeClick(onChartClick);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);
      if (ro) ro.disconnect();
      host.removeEventListener('wheel', onWheel);
      candleSeriesRef.current = null;
      chartApiRef.current = null;
      chart.remove();
    };
  }, chartDeps);

  // ── 4H / 1H / 15m 开单标注层：独立于主图重建，点选开单时视野不跳动 ──
  useEffect(() => {
    const chart = chartApiRef.current;
    const candleSeries = candleSeriesRef.current;
    const host = chartHostRef.current;
    if (!chart || !candleSeries || !host || !chartTrades.length || !tradeTfSec) return undefined;

    const bars = candleSeries.data();
    if (!bars.length) return undefined;
    const barByTime = new Map(bars.map((b) => [b.time, b]));
    const trades = chartTrades
      .map((t) => ({ trade: t, barTime: tradeBarTime(t, tradeTfSec) }))
      .filter((x) => x.barTime != null && barByTime.has(x.barTime));
    const latestTime = bars[bars.length - 1].time;

    // 图上只标编号，盈亏看颜色、明细看卡片；15m 上同步标出各笔的 A / B / C 分批点
    const LABEL_WIDTH = 28;
    const buildMarkers = () => {
      const spacing = chart.timeScale().options().barSpacing;
      const lastLabelAt = {};
      const list = [];
      trades.forEach(({ trade: t, barTime }) => {
        const isSel = t.id === selectedTrade?.id;
        const gap = ((barTime - (lastLabelAt[t.side] ?? -Infinity)) / tradeTfSec) * spacing;
        const showId = isSel || gap >= LABEL_WIDTH;
        if (showId) lastLabelAt[t.side] = barTime;
        const pos = t.side === 'SHORT' ? 'aboveBar' : 'belowBar';
        const shp = t.side === 'SHORT' ? 'arrowDown' : 'arrowUp';
        const col = tradeColor(t);
        const isProbe = Boolean(t.isCounterProbe);

        if (timeframe === '15m' && Array.isArray(t.tranches) && t.tranches.length > 0) {
          const byBar = new Map();
          t.tranches.forEach((tr) => {
            const trBt = Math.floor(tr.ts / 900) * 900;
            if (!barByTime.has(trBt)) return;
            const prev = byBar.get(trBt);
            byBar.set(trBt, prev ? `${prev}+${tr.tag}` : tr.tag);
          });
          let first = true;
          byBar.forEach((tags, trBt) => {
            list.push({
              time: trBt,
              position: pos,
              shape: first ? shp : 'circle',
              color: tags.includes('C') && !tags.includes('A') ? '#f5b731' : col,
              size: isSel ? 1.8 : (isProbe ? 0.95 : 1.1),
              text: first ? `${t.id}·${tags}` : tags,
            });
            first = false;
          });
          // 在 15m 上同步标注每笔开单（含逆势 0.2%）对应的 W底①/② 或 M顶①/② 与颈线
          const pat15 = t.pattern15m;
          if (pat15?.p1 && pat15?.mid && pat15?.p2 && barByTime.has(pat15.p1.time) && barByTime.has(pat15.p2.time)) {
            const isW = t.side === 'LONG';
            const patCol = isProbe ? '#c4b5fd' : (isW ? '#2dd4bf' : '#fb923c');
            const prefix = isW ? 'W' : 'M';
            list.push({
              time: pat15.p1.time,
              position: isW ? 'belowBar' : 'aboveBar',
              shape: 'circle',
              color: patCol,
              size: isSel ? 1.0 : 0.75,
              text: `${prefix}①`,
            });
            list.push({
              time: pat15.p2.time,
              position: isW ? 'belowBar' : 'aboveBar',
              shape: 'circle',
              color: patCol,
              size: isSel ? 1.0 : 0.75,
              text: `${prefix}②`,
            });
            if (barByTime.has(pat15.mid.time)) {
              list.push({
                time: pat15.mid.time,
                position: isW ? 'aboveBar' : 'belowBar',
                shape: 'circle',
                color: patCol,
                size: isSel ? 0.85 : 0.6,
                text: isSel ? `${prefix}颈线` : '颈线',
              });
            }
          }
        } else {
          list.push({
            time: barTime,
            position: pos,
            shape: shp,
            color: col,
            size: isSel ? 2 : (isProbe ? 0.95 : 1.2),
            text: showId ? t.id : '',
          });
          if (timeframe === '1h' && (isSel || t.source === 'LIVE') && Array.isArray(t.tranches)) {
            const cTr = t.tranches.find((tr) => tr.tag === 'C');
            const cBt = cTr ? Math.floor(cTr.ts / 3600) * 3600 : null;
            if (cBt && cBt !== barTime && barByTime.has(cBt)) {
              list.push({
                time: cBt,
                position: pos,
                shape: 'circle',
                color: '#f5b731',
                size: isSel ? 1.25 : 0.95,
                text: isSel ? 'C·1H二破21' : `${t.id}·C`,
              });
            }
          }
        }
      });
      const selExitBt = selectedTrade ? tradeExitBarTime(selectedTrade, tradeTfSec) : null;
      if (selExitBt && barByTime.has(selExitBt)) {
        list.push({
          time: selExitBt,
          position: selectedTrade.side === 'SHORT' ? 'belowBar' : 'aboveBar',
          shape: 'square',
          color: tradeColor(selectedTrade),
          size: 0.7,
          text: '离场',
        });
      }
      return list.sort((a, b) => a.time - b.time);
    };

    let labelSpacing = chart.timeScale().options().barSpacing;
    const markerApi = createSeriesMarkers(candleSeries, buildMarkers());
    const onRange = () => {
      const spacing = chart.timeScale().options().barSpacing;
      if (Math.abs(spacing - labelSpacing) < 0.05) return;
      labelSpacing = spacing;
      markerApi.setMarkers(buildMarkers());
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    // 15m 形态折线层（为每笔在窗口内的开单画出 W底/M顶 ①→颈线→②→入场 折线与颈线虚线）+ 选中单盈利/亏损区
    const overlay = [];
    if (timeframe === '15m') {
      trades.forEach(({ trade: t, barTime }) => {
        const pat15 = t.pattern15m;
        if (!pat15?.p1 || !pat15?.mid || !pat15?.p2) return;
        if (!barByTime.has(pat15.p1.time) || !barByTime.has(pat15.mid.time) || !barByTime.has(pat15.p2.time)) return;
        const isSel = t.id === selectedTrade?.id;
        const isW = t.side === 'LONG';
        const isProbe = Boolean(t.isCounterProbe);
        const lineColor = isProbe
          ? (isSel ? '#c4b5fd' : 'rgba(167, 139, 250, 0.82)')
          : isW
            ? (isSel ? '#2dd4bf' : 'rgba(45, 212, 191, 0.82)')
            : (isSel ? '#fb923c' : 'rgba(251, 146, 60, 0.82)');
        const neckColor = isProbe
          ? 'rgba(167, 139, 250, 0.45)'
          : (isW ? 'rgba(45, 212, 191, 0.48)' : 'rgba(251, 146, 60, 0.48)');

        const rawPts = [
          { time: pat15.p1.time, value: pat15.p1.price },
          { time: pat15.mid.time, value: pat15.mid.price },
          { time: pat15.p2.time, value: pat15.p2.price },
          ...(barTime > pat15.p2.time && Number.isFinite(t.entry) ? [{ time: barTime, value: t.entry }] : []),
        ];
        const pts = [];
        for (const pt of rawPts) {
          if (!Number.isFinite(pt.time) || !Number.isFinite(pt.value)) continue;
          if (!pts.length || pt.time > pts[pts.length - 1].time) pts.push(pt);
        }
        if (pts.length >= 3) {
          const s = chart.addSeries(LineSeries, {
            color: lineColor,
            lineWidth: isSel ? 2.5 : 1.75,
            lineStyle: isProbe && !isSel ? LineStyle.Dashed : LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          }, 0);
          s.setData(pts);
          overlay.push(s);
        }

        const neckEnd = Math.min(latestTime, Math.max(barTime, pat15.p2.time + 6 * 900));
        if (neckEnd > pat15.mid.time) {
          const ns = chart.addSeries(LineSeries, {
            color: neckColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          }, 0);
          ns.setData([
            { time: pat15.mid.time, value: pat15.mid.price },
            { time: neckEnd, value: pat15.mid.price },
          ]);
          overlay.push(ns);
        }
      });
    }

    const setContextVisible = (vis) => {
      contextLinesRef.current.forEach((item) => {
        if (item.type === 'primitive') {
          item.setVisible?.(vis);
        } else if (item.type === 'series') {
          item.series?.applyOptions({ visible: vis });
          item.markerApi?.setMarkers(vis ? item.markers : []);
        } else if (item.line) {
          item.line.applyOptions({ lineVisible: vis, axisLabelVisible: vis ? item.label : false });
        }
      });
    };

    const selEntryBt = selectedTrade ? tradeBarTime(selectedTrade, tradeTfSec) : null;
    if (selectedTrade && selEntryBt != null && barByTime.has(selEntryBt)) {
      const t = selectedTrade;
      const selExitBt = tradeExitBarTime(t, tradeTfSec);
      setContextVisible(false);
      const entryIdx = bars.findIndex((b) => b.time === selEntryBt);
      const minEnd = bars[Math.min(bars.length - 1, entryIdx + 8)].time;
      const end = Math.min(latestTime, Math.max(selExitBt || latestTime, minEnd));
      const start = end > selEntryBt ? selEntryBt : bars[Math.max(0, entryIdx - 8)].time;
      const common = { priceLineVisible: false, crosshairMarkerVisible: false };
      if (end > start) {
        const zone = (price, rgb) => {
          const fill = `rgba(${rgb}, 0.13)`;
          const s = chart.addSeries(BaselineSeries, {
            ...common,
            baseValue: { type: 'price', price: t.entry },
            topLineColor: 'transparent',
            bottomLineColor: 'transparent',
            topFillColor1: fill,
            topFillColor2: fill,
            bottomFillColor1: fill,
            bottomFillColor2: fill,
            lastValueVisible: false,
          }, 0);
          s.setData([{ time: start, value: price }, { time: end, value: price }]);
          overlay.push(s);
        };
        zone(t.t2, '45, 212, 191');
        zone(t.sl, '248, 113, 113');

        // 价位数字看详情卡，这里只画线，不在价格轴堆标签
        const line = (price, color, lineStyle, from = start) => {
          const s = chart.addSeries(LineSeries, {
            ...common,
            color,
            lineWidth: 1,
            lineStyle,
            lastValueVisible: false,
          }, 0);
          s.setData([{ time: from, value: price }, { time: end, value: price }]);
          overlay.push(s);
        };
        line(t.keyLevelPrice, '#f5b731', LineStyle.Dotted, bars[Math.max(0, entryIdx - 24)].time);
        line(t.entry, '#94a3b8', LineStyle.Solid);
        line(t.sl, '#f87171', LineStyle.Dashed);
        line(t.t1, '#2dd4bf', LineStyle.Dashed);
        line(t.t2, '#3dd68c', LineStyle.Dashed);
      }
    }

    // 命中判定：横向取最近的开单 K 线，纵向要求落在标注一侧附近（手机上也好点）
    const hitTest = (point) => {
      if (!point) return null;
      const reach = Math.max(14, chart.timeScale().options().barSpacing * 1.5);
      let best = null;
      for (const { trade: t, barTime } of trades) {
        const x = chart.timeScale().timeToCoordinate(barTime);
        if (x == null) continue;
        const dx = Math.abs(x - point.x);
        const bar = barByTime.get(barTime);
        const isShort = t.side === 'SHORT';
        const y = candleSeries.priceToCoordinate(isShort ? bar.high : bar.low);
        const dy = isShort ? y - point.y : point.y - y;
        if (dx <= reach && dy >= -12 && dy <= 52 && (!best || dx < best.dx)) best = { t, dx, x };
      }
      return best;
    };
    hitTradeRef.current = hitTest;

    return () => {
      if (hitTradeRef.current === hitTest) hitTradeRef.current = null;
      if (chartApiRef.current !== chart) return; // 主图已销毁，图层随之释放
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      overlay.forEach((s) => chart.removeSeries(s));
      markerApi.detach();
      setContextVisible(true);
    };
  }, [...chartDeps, selectedTrade]);

  // ── 4H 交互式观察点层（关键位+4H超买/超卖共振 & 纯4H超买/超卖；点击切 1H / 15m 并在小周期高亮对应 4H 时段）──
  useEffect(() => {
    const chart = chartApiRef.current;
    const candleSeries = candleSeriesRef.current;
    const host = chartHostRef.current;
    watchHitBoxesRef.current = [];
    hitWatchRef.current = null;
    if (!chart || !candleSeries || !host || typeof candleSeries.attachPrimitive !== 'function') return undefined;

    const bars = candleSeries.data();
    if (!bars.length) return undefined;
    const isLight = theme === 'light';

    const drawRoundRect = (ctx, x, y, w, h, r) => {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
      ctx.lineTo(x + rr, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
      ctx.lineTo(x, y + rr);
      ctx.quadraticCurveTo(x, y, x + rr, y);
      ctx.closePath();
    };

    // 模式 A：4H 主图绘制全部观察点徽章（共振点实框高亮 / 纯超买超卖虚框提示，避让开单箭头且可点击）
    if (timeframe === '4h' && showWatchSignals && watchSignals4h.length) {
      const barIdxByTime = new Map(bars.map((b, idx) => [b.time, idx]));
      const tradeBarIndices = [];
      if (tradesOn && chartTrades.length) {
        chartTrades.forEach((t) => {
          const bt = tradeBarTime(t, 14400);
          const idx = bt != null ? barIdxByTime.get(bt) : undefined;
          if (idx != null) tradeBarIndices.push({ idx, side: t.side === 'SHORT' ? 'BEAR' : 'BULL' });
        });
      }
      const hasNearTradeOnSide = (idx, side) => tradeBarIndices.some(
        (tb) => tb.side === side && Math.abs(tb.idx - idx) <= 2
      );

      const prepared = watchSignals4h
        .map((wp) => {
          const barIdx = barIdxByTime.get(wp.time);
          if (barIdx == null) return null;
          return {
            wp,
            wv: resolveWatchView(wp, levelViewMode),
            barIdx,
            bar: bars[barIdx],
            nearTrade: hasNearTradeOnSide(barIdx, wp.side),
          };
        })
        .filter(Boolean);

      if (!prepared.length) return undefined;

      const watchRenderer = {
        draw(target) {
          const timeScale = chart.timeScale();
          const boxes = [];
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const W = mediaSize.width;
            const H = mediaSize.height;
            const placedBySide = { BULL: [], BEAR: [] };

            context.save();
            context.font = '600 10px "IBM Plex Mono", "Noto Sans SC", sans-serif';
            context.textAlign = 'center';
            context.textBaseline = 'middle';

            for (const item of prepared) {
              const { wp, wv, barIdx, bar, nearTrade } = item;
              const cx = timeScale.logicalToCoordinate(barIdx);
              if (cx == null || cx < -24 || cx > W + 24) continue;
              const isBull = wp.side === 'BULL';
              const anchorPrice = isBull ? bar.low : bar.high;
              const anchorY = candleSeries.priceToCoordinate(anchorPrice);
              if (anchorY == null || anchorY < -10 || anchorY > H + 10) continue;

              const isSel = selectedWatch?.id === wp.id;
              const hasLv = Boolean(wv?.hasLevel);
              const txt = wv?.badge || wp.badge;
              const tw = context.measureText(txt).width;
              const bw = Math.ceil(tw + 10);
              const bh = 16;

              // 避让同侧开单箭头 + 防相邻观察点横向重叠
              const baseOffset = nearTrade ? 38 : 18;
              let cy = isBull ? anchorY + baseOffset : anchorY - baseOffset;
              const x0Raw = cx - bw / 2;
              const x0 = Math.max(4, Math.min(W - bw - 4, x0Raw));
              const x1 = x0 + bw;
              const sameSide = placedBySide[wp.side];
              for (let tries = 0; tries < 3; tries += 1) {
                const collide = sameSide.some(
                  (b) => !(x1 + 3 < b.x0 || x0 - 3 > b.x1) && Math.abs(cy - b.cy) < bh + 2
                );
                if (!collide) break;
                cy += isBull ? (bh + 3) : -(bh + 3);
              }
              cy = Math.max(bh / 2 + 4, Math.min(H - bh / 2 - 4, cy));
              const y0 = Math.round(cy - bh / 2) + 0.5;
              const y1 = y0 + bh;
              sameSide.push({ x0, x1, cy });

              // 选中时画淡垂直参考线
              if (isSel) {
                context.save();
                context.strokeStyle = isBull ? 'rgba(52, 211, 153, 0.36)' : 'rgba(251, 113, 133, 0.36)';
                context.lineWidth = 1;
                context.setLineDash([3, 3]);
                context.beginPath();
                context.moveTo(Math.round(cx) + 0.5, 0);
                context.lineTo(Math.round(cx) + 0.5, H);
                context.stroke();
                context.restore();
              }

              // 连接 K 线高低点与徽章的细短引导线
              const stemFromY = isBull ? Math.min(y0, anchorY + 2) : Math.max(y1, anchorY - 2);
              const stemToY = isBull ? y0 : y1;
              if (Math.abs(stemToY - stemFromY) > 2) {
                context.save();
                context.strokeStyle = hasLv
                  ? (isBull ? 'rgba(52, 211, 153, 0.55)' : 'rgba(251, 113, 133, 0.55)')
                  : (isBull ? 'rgba(45, 212, 191, 0.35)' : 'rgba(248, 113, 113, 0.35)');
                context.lineWidth = 1;
                context.setLineDash([2, 2]);
                context.beginPath();
                context.moveTo(Math.round(cx) + 0.5, stemFromY);
                context.lineTo(Math.round(cx) + 0.5, stemToY);
                context.stroke();
                context.restore();
              }

              // 徽章配色：关键位+4H超买超卖共振用高对比实框，纯4H超买超卖用柔和虚框
              let bg;
              let border;
              let fg;
              if (hasLv) {
                bg = isBull
                  ? (isLight ? 'rgba(5, 150, 105, 0.14)' : 'rgba(16, 185, 129, 0.22)')
                  : (isLight ? 'rgba(225, 29, 72, 0.14)' : 'rgba(244, 63, 94, 0.22)');
                border = isSel
                  ? '#f5b731'
                  : (isBull ? (isLight ? '#059669' : '#34d399') : (isLight ? '#e11d48' : '#fb7185'));
                fg = isBull ? (isLight ? '#047857' : '#a7f3d0') : (isLight ? '#be123c' : '#fecdd3');
              } else {
                bg = isBull
                  ? (isLight ? 'rgba(13, 148, 136, 0.08)' : 'rgba(15, 23, 42, 0.80)')
                  : (isLight ? 'rgba(220, 38, 38, 0.08)' : 'rgba(15, 23, 42, 0.80)');
                border = isSel
                  ? '#f5b731'
                  : (isBull ? (isLight ? 'rgba(5, 150, 105, 0.60)' : 'rgba(110, 231, 183, 0.55)') : (isLight ? 'rgba(220, 38, 38, 0.60)' : 'rgba(252, 165, 165, 0.55)'));
                fg = isBull ? (isLight ? '#0f766e' : '#6ee7b7') : (isLight ? '#b91c1c' : '#fca5a5');
              }

              context.save();
              drawRoundRect(context, Math.round(x0) + 0.5, y0, bw, bh, 4);
              context.fillStyle = bg;
              context.fill();
              context.strokeStyle = border;
              context.lineWidth = isSel ? 1.8 : (hasLv ? 1.2 : 1);
              context.setLineDash(hasLv || isSel ? [] : [2.5, 2]);
              context.stroke();
              context.setLineDash([]);
              context.fillStyle = fg;
              context.fillText(txt, x0 + bw / 2, y0 + bh / 2 + 0.5);
              context.restore();

              boxes.push({ x0, y0, x1, y1, cx, wp });
            }
            context.restore();
          });
          watchHitBoxesRef.current = boxes;
        },
      };

      const watchView = { zOrder: () => 'top', renderer: () => watchRenderer };
      const primitive = { paneViews: () => [watchView] };
      candleSeries.attachPrimitive(primitive);

      const hitWatch = (point) => {
        if (!point) return null;
        for (let i = watchHitBoxesRef.current.length - 1; i >= 0; i -= 1) {
          const b = watchHitBoxesRef.current[i];
          if (point.x >= b.x0 - 5 && point.x <= b.x1 + 5 && point.y >= b.y0 - 5 && point.y <= b.y1 + 5) {
            return b;
          }
        }
        return null;
      };
      hitWatchRef.current = hitWatch;

      return () => {
        if (hitWatchRef.current === hitWatch) hitWatchRef.current = null;
        watchHitBoxesRef.current = [];
        if (chartApiRef.current !== chart) return;
        try {
          candleSeries.detachPrimitive?.(primitive);
        } catch {
          // chart may already be disposed
        }
      };
    }

    // 模式 B：已切到 1H / 15m / 5m 观察某个 4H 观察点时，在主图上高亮标出该 4H 信号对应的精确时段
    if (timeframe !== '4h' && selectedWatch) {
      const winStart = selectedWatch.startTime;
      const winEnd = selectedWatch.endTime + 14400;
      let i0 = bars.findIndex((b) => b.time >= winStart);
      if (i0 < 0) return undefined;
      let i1 = i0;
      for (let k = i0; k < bars.length; k += 1) {
        if (bars[k].time < winEnd) i1 = k;
        else break;
      }
      const isBull = selectedWatch.side === 'BULL';
      const bandFill = isBull
        ? (isLight ? 'rgba(16, 185, 129, 0.11)' : 'rgba(52, 211, 153, 0.10)')
        : (isLight ? 'rgba(244, 63, 94, 0.11)' : 'rgba(251, 113, 133, 0.10)');
      const bandEdge = isBull
        ? (isLight ? 'rgba(5, 150, 105, 0.42)' : 'rgba(52, 211, 153, 0.40)')
        : (isLight ? 'rgba(225, 29, 72, 0.42)' : 'rgba(251, 113, 133, 0.40)');
      const bandFg = isBull ? (isLight ? '#047857' : '#a7f3d0') : (isLight ? '#be123c' : '#fecdd3');
      const bandLabel = `4H ${selectedWatchView?.badge || selectedWatch.badge} 时段`;

      const bandRenderer = {
        draw(target) {
          const timeScale = chart.timeScale();
          const halfStep = Math.max(2, (timeScale.options().barSpacing || 6.5) * 0.5);
          target.useMediaCoordinateSpace(({ context, mediaSize }) => {
            const xCenterL = timeScale.logicalToCoordinate(i0);
            const xCenterR = timeScale.logicalToCoordinate(i1);
            if (xCenterL == null && xCenterR == null) return;
            const W = mediaSize.width;
            const H = mediaSize.height;
            const xL = Math.max(0, (xCenterL != null ? xCenterL - halfStep : 0));
            const xR = Math.min(W, (xCenterR != null ? xCenterR + halfStep : W));
            if (xR <= xL) return;

            context.save();
            context.fillStyle = bandFill;
            context.fillRect(xL, 0, Math.max(4, xR - xL), H);
            context.strokeStyle = bandEdge;
            context.lineWidth = 1;
            context.setLineDash([3, 3]);
            context.beginPath();
            context.moveTo(Math.round(xL) + 0.5, 0);
            context.lineTo(Math.round(xL) + 0.5, H);
            context.moveTo(Math.round(xR) + 0.5, 0);
            context.lineTo(Math.round(xR) + 0.5, H);
            context.stroke();

            context.setLineDash([]);
            context.font = '600 10px "IBM Plex Mono", "Noto Sans SC", sans-serif';
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            const tw = context.measureText(bandLabel).width + 12;
            const lx = Math.max(tw / 2 + 6, Math.min(W - tw / 2 - 6, (xL + xR) / 2));
            const topY = 10;
            drawRoundRect(context, lx - tw / 2, topY, tw, 18, 4);
            context.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(11,17,29,0.88)';
            context.fill();
            context.strokeStyle = bandEdge;
            context.stroke();
            context.fillStyle = bandFg;
            context.fillText(bandLabel, lx, topY + 9.5);
            context.restore();
          });
        },
      };
      const bandView = { zOrder: () => 'normal', renderer: () => bandRenderer };
      const bandPrimitive = {
        attached({ requestUpdate }) {
          requestUpdate();
        },
        paneViews: () => [bandView],
      };
      candleSeries.attachPrimitive(bandPrimitive);
      return () => {
        if (chartApiRef.current !== chart) return;
        try {
          candleSeries.detachPrimitive?.(bandPrimitive);
        } catch {
          // chart may already be disposed
        }
      };
    }

    return undefined;
  }, [...chartDeps, showWatchSignals, selectedWatch, selectedWatchView]);

  const jumpToWatch = (wp) => {
    if (!wp) return;
    setSelectedTradeId(null);
    setSelectedWatchId(wp.id);
    if (timeframe !== '4h') {
      pendingJumpRef.current = { watchId: wp.id, watchTime: wp.time, watchEndTime: wp.endTime, tf: '4h' };
      setTimeframe('4h');
      return;
    }
    const chart = chartApiRef.current;
    const bars = candleSeriesRef.current?.data?.() || [];
    if (!chart || !bars.length) return;
    const barIdx = bars.findIndex((b) => b.time === wp.time);
    if (barIdx < 0) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    const maxSpan = Math.max(45, Math.min(DEFAULT_VISIBLE_BARS, (chartHostRef.current?.clientWidth || 1000) / 8.5));
    const span = Math.min(range ? range.to - range.from : maxSpan, maxSpan);
    const from = Math.max(0, barIdx - span * 0.34);
    chart.timeScale().setVisibleLogicalRange({ from, to: from + span });
    setCardDock(barIdx - from > span / 2 ? 'left' : 'right');
  };

  const switchWatchTimeframe = (wp, targetTf) => {
    if (!wp || !targetTf) return;
    setSelectedTradeId(null);
    setSelectedWatchId(wp.id);
    if (targetTf === timeframe) {
      if (targetTf === '4h') jumpToWatch(wp);
      return;
    }
    pendingJumpRef.current = { watchId: wp.id, watchTime: wp.time, watchEndTime: wp.endTime, tf: targetTf };
    setTimeframe(targetTf);
  };

  const switchTradeTimeframe = (trade, targetTf) => {
    if (!trade || !targetTf || targetTf === timeframe) return;
    pendingJumpRef.current = { tradeId: trade.id, tf: targetTf };
    setSelectedWatchId(null);
    setSelectedTradeId(trade.id);
    setTimeframe(targetTf);
  };

  // 选中某单并移到视野内；若当前小周期不含该单则自动切回 4H 定位
  const jumpToTrade = (trade) => {
    const chart = chartApiRef.current;
    const bars = candleSeriesRef.current?.data?.() || [];
    if (!chart || !trade) return;
    const bt = tradeBarTime(trade, tradeTfSec);
    const barIdx = bt != null ? bars.findIndex((b) => b.time === bt) : -1;
    if (barIdx < 0 && timeframe !== '4h') {
      switchTradeTimeframe(trade, '4h');
      return;
    }
    setSelectedWatchId(null);
    setSelectedTradeId(trade.id);
    if (barIdx < 0) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    const maxSpan = Math.max(45, Math.min(DEFAULT_VISIBLE_BARS, (chartHostRef.current?.clientWidth || 1000) / 8.5)); // 小屏少放几根，看得清
    const span = Math.min(range ? range.to - range.from : maxSpan, maxSpan);
    // 该单放在左侧约 1/3 处，详情卡停靠右侧，不遮挡进场到离场的走势
    const from = Math.max(0, barIdx - span * 0.32);
    chart.timeScale().setVisibleLogicalRange({ from, to: from + span });
    setCardDock(barIdx - from > span / 2 ? 'left' : 'right');
  };

  const stepTrade = (dir) => {
    if (!chartTrades.length) return;
    const bars = candleSeriesRef.current?.data?.() || [];
    const barTimes = new Set(bars.map((b) => b.time));
    const inTf = timeframe === '4h'
      ? chartTrades
      : chartTrades.filter((t) => barTimes.has(tradeBarTime(t, tradeTfSec)));
    const pool = inTf.length ? inTf : chartTrades;
    const cur = pool.findIndex((t) => t.id === selectedTradeId);
    const next = cur < 0 ? pool.length - 1 : Math.max(0, Math.min(pool.length - 1, cur + dir));
    jumpToTrade(pool[next]);
  };

  const zoomChart = (factor) => {
    const chart = chartApiRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const maxSpan = (chartHostRef.current?.clientWidth || 1000) / 3; // 与 minBarSpacing 对应
    const nextSpan = Math.max(25, Math.min(maxSpan, span * factor));
    const right = range.to;
    if (autoFitYRef.current) {
      candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
    }
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, right - nextSpan), to: right });
  };

  const returnToLive = () => {
    pendingJumpRef.current = null;
    viewportRef.current = null;
    resetViewportFlagRef.current = true;
    setSelectedWatchId(null);
    setSelectedLevelKey(null);
    setSelectedTradeId(null);
    const chart = chartApiRef.current;
    const total = displayCountRef.current || activeTfObj?.candles?.length || 0;
    if (chart && total) {
      setAutoFitY(true);
      candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
      chart.timeScale().setVisibleLogicalRange(defaultView(total, chartHostRef.current?.clientWidth));
    }
  };

  // 「回到最新」与「回到实时」统一清空复盘选择与待跳转，同步主图、缩略图与距离栏
  const resetChartView = returnToLive;

  const panChartToDisplayIndex = (targetIdx) => {
    const chart = chartApiRef.current;
    const total = displayCountRef.current || activeTfObj?.candles?.length || 0;
    if (!chart || !total) return;
    const cur = chart.timeScale().getVisibleLogicalRange();
    const span = cur ? Math.max(25, cur.to - cur.from) : Math.max(45, (chartHostRef.current?.clientWidth || 400) / 8.5);
    const maxTo = total + (mobileMode ? 5 : RIGHT_OFFSET);
    let from = targetIdx - span * 0.5;
    let to = from + span;
    if (to > maxTo) {
      to = maxTo;
      from = Math.max(0, to - span);
    }
    if (from < 0) {
      from = 0;
      to = Math.min(maxTo, span);
    }
    if (autoFitYRef.current) {
      candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
    }
    chart.timeScale().setVisibleLogicalRange({ from, to });
  };


  const chipBtn = (isActive, onClick, label, key) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className={`crypto-chip${isActive ? ' active' : ''}`}
    >
      {label}
    </button>
  );

  const getCoinRadarBadge = (snapshot) => {
    const c = snapshot?.candidate;
    if (!c && !snapshot?.reason && snapshot?.zones?.length) return {
      text: snapshot.zones[0].zone === 'WATCH' ? '关键位观察' : '到位待确认',
      bg: 'rgba(245,183,49,0.14)', color: 'var(--dim)',
    };
    if (!c) return { text: snapshot?.reason ? '待补数据' : '等待条件', bg: 'rgba(148,163,184,0.12)', color: 'var(--dim)' };
    if (c.isCounterProbe) return {
      text: snapshot.comparison.excludeProbe ? '单触点·仅复核' : '仅观察',
      bg: 'rgba(167,139,250,0.16)', color: '#c4b5fd',
    };
    return {
      text: c.side === 'SHORT' ? '空头候选' : '多头候选',
      bg: c.side === 'SHORT' ? 'rgba(248,113,113,0.18)' : 'rgba(61,214,140,0.18)',
      color: c.side === 'SHORT' ? '#f87171' : '#3dd68c',
    };
  };
  const viewBadge = getCoinRadarBadge({ ...setup, candidate, zones: setup.zones?.filter(z => z.side === activeSide) });
  // 推送通知深链（/m?symbol=BTC&trade=N01）数据加载后自动定位并展开该单详情卡
  useEffect(() => {
    const pending = pendingDeepTradeRef.current;
    if (!pending || pending.symbol !== symbol || !tradeRecords?.trades?.length) return;
    const hit = tradeRecords.trades.find((t) => String(t.id).toUpperCase() === pending.id);
    if (hit) {
      pendingDeepTradeRef.current = null;
      setTradeFilter(hit.isCounterProbe ? 'PROBE' : 'FORMAL');
      setSelectedTradeId(hit.id);
    }
  }, [symbol, tradeRecords]);

  const activeChg = activePayload?.change24hPct;
  const pushReady = Boolean(notifyStatus?.hasBark || (notifyStatus?.pushCount || 0) > 0);
  const openCountAll = alertFeed?.openTrades?.length || 0;

  const jumpToFeedTrade = (sym, tradeId) => {
    const clean = String(sym || 'BTC').toUpperCase();
    if (tradeId) pendingDeepTradeRef.current = { symbol: clean, id: String(tradeId).toUpperCase() };
    if (clean === symbol) {
      if (tradeId && tradeRecords?.trades?.length) {
        const hit = tradeRecords.trades.find((t) => String(t.id).toUpperCase() === String(tradeId).toUpperCase());
        if (hit) {
          pendingDeepTradeRef.current = null;
          setTradeFilter(hit.isCounterProbe ? 'PROBE' : 'FORMAL');
          jumpToTrade(hit);
          return;
        }
      }
      if (mobileMode) setMobileTab('plan');
      return;
    }
    if (mobileMode) setMobileTab('plan');
    selectSymbol(clean);
  };

  const hasLowerDeck = Boolean(
    (showWatchSignals && watchSignals4h.length > 0)
    || (showOverview && activeTfObj?.candles?.length >= 20)
    || (tradesOn && allSymbolTrades.length > 0)
    || (!mobileMode && tradesOn && showRecords && tradeRecords)
  );
  const lowerDeckNode = hasLowerDeck ? (
    <>
      {showWatchSignals && watchSignals4h.length > 0 && (
        <div className="crypto-watch-strip" aria-label="4H 观察信号快捷栏">
          <span className="cw-strip-label" title="实框★ = 4H关键位+超买超卖共振；近撑/近压 = 距关键位 0.35%–0.65%，仅观察；点击可还原当时关键位并切 1H / 15m 观察">
            4H 观察{isTieredView ? '（三级）' : ''}
          </span>
          <div className="cw-strip-list">
            {[...watchSignals4h].reverse().slice(0, 12).map((wp) => {
              const isSel = selectedWatch?.id === wp.id;
              const wv = resolveWatchView(wp, levelViewMode);
              const dtShort = formatCrosshairTime(wp.time).slice(5, 16);
              const hasSmallTf = canWatchInBounds(wp, tf1hBounds) || canWatchInBounds(wp, tf15Bounds);
              return (
                <button
                  key={wp.id}
                  type="button"
                  className={`cw-pill ${wp.side === 'BULL' ? 'is-bull' : 'is-bear'}${wv.hasLevel ? ' has-lv' : ' is-pure'}${isSel ? ' active' : ''}`}
                  onClick={() => jumpToWatch(wp)}
                  title={`${dtShort} · ${wv.badge} (RSI ${wp.rsi})${hasSmallTf ? ' · 点击复盘并可切 1H/15m' : ' · 点击复盘 4H'}`}
                >
                  <span className="cw-pill-badge">{wv.badge}</span>
                  <span className="cw-pill-dt">{dtShort.slice(0, 5)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showOverview && activeTfObj?.candles?.length >= 20 && (
        <CryptoMiniOverview
          candles={activeTfObj.candles}
          ema21={activeTfObj.ema21}
          ema200={activeTfObj.ema200}
          timeframe={timeframe}
          symbol={symbol}
          theme={theme}
          mobileMode={mobileMode}
          showEma={showEma}
          showKeyLevels={showKeyLevels}
          majorLevels4h={codedDisplayMajor4h}
          replayInfo={isWatchReplay ? {
            startTime: selectedWatch.startTime,
            time: selectedWatch.time,
            label: formatCrosshairTime(selectedWatch.startTime).slice(5, 16),
          } : null}
          highlightLevelPrice={selectedLevelObj?.price ?? selectedWatchView?.hitLevel?.price ?? selectedWatchView?.nearestLevel?.price ?? null}
          refPrice={nearestLevelSummary.refPrice}
          trades={tradesOn ? chartTrades : EMPTY_TRADES}
          tradeTfSec={tradeTfSec}
          visibleTimeRange={visibleTimeRange}
          fullDisplayCount={displayCountRef.current || activeTfObj.candles.length}
          onSelectBarIndex={panChartToDisplayIndex}
        />
      )}

      {tradesOn && allSymbolTrades.length > 0 && (
        <TradeStatsBar
          stats={filteredStats}
          selectedId={selectedTrade?.id}
          onStep={stepTrade}
          saved={serverRecord === undefined ? '' : serverRecord ? `已存档 ${formatCrosshairTime(Date.parse(serverRecord.updatedAt) / 1000).slice(5)}` : '仅存本机'}
          savedTitle={serverRecord?.error || (serverRecord ? '新单与止盈止损结果由服务器记录，换设备也一致' : '服务器存档暂不可用')}
          recordsOpen={mobileMode ? mobileTab === 'records' : showRecords}
          onToggleRecords={() => (mobileMode ? setMobileTab((t) => (t === 'records' ? 'plan' : 'records')) : setShowRecords((v) => !v))}
          probeFilter={probeTradeCount > 0 ? {
            value: visibleFilter,
            onChange: (mode) => { setTradeFilter(mode); setSelectedTradeId(null); },
            options: [
              { key: 'ALL', label: `全部 ${allSymbolTrades.length}`, title: '同时展示正式单（1.0%/0.5%）与独立记录的逆势 0.2% 试探单' },
              { key: 'FORMAL', label: `正式 ${formalTradeCount}`, title: '仅展示顺势 A/B 级与逆势双满足 0.5% 正式单' },
              { key: 'PROBE', label: `观察 ${probeTradeCount}`, title: '逆势试探仅记录模拟结果，不计入正式持仓或推送' },
            ],
          } : null}
          archiveSwitch={symbol === 'BTC' ? {
            value: btcArchiveMode,
            onChange: (mode) => { setBtcArchiveMode(mode); setTradeFilter('FORMAL'); setSelectedTradeId(null); },
            options: [
              { key: 'CAUSAL', label: `严格因果 ${CAUSAL_ARCHIVE_BY_SYMBOL.BTC?.length || 25}`, title: '2026-10-01 至 12-20 逐根 15m 盲扫（含独立逆势 0.2% 试探单，与其余 6 标的同口径）' },
              { key: 'REVIEW', label: `复盘案例 ${BTC_REVIEW_ARCHIVE_TRADES.length}`, title: '精选 23 笔标准形态复盘案例（含 75 张 4H/1H/15m 复盘图）' },
            ],
          } : null}
        />
      )}
      {!mobileMode && tradesOn && showRecords && tradeRecords && (
        <TradeRecordList trades={filteredTrades} symbol={symbol} selectedId={selectedTrade?.id} onPick={jumpToTrade} />
      )}
    </>
  ) : null;

  return (
    <div className={`market-account-shell crypto-shell${mobileMode ? ' is-mobile' : ''}`}>
      {mobileMode ? (
        /* ── iPhone 17 Pro 专版：粘性双行头部（价格 + 提醒/主题/完整版 + 横滑 7 币种条） ── */
        <div className="crypto-m-topbar">
          <div className="crypto-m-head-row">
            <div className="crypto-m-price-group">
              <span className="crypto-m-sym">{symbol}</span>
              <span className="crypto-m-price">
                {activePayload?.price != null ? formatCryptoPrice(activePayload.price, symbol) : (loadingSym === symbol ? '加载中…' : '—')}
              </span>
              {activeChg != null && (
                <span
                  className="crypto-m-chg"
                  style={{
                    background: activeChg >= 0 ? 'rgba(61,214,140,0.14)' : 'rgba(248,113,113,0.14)',
                    color: activeChg >= 0 ? '#3dd68c' : '#f87171',
                  }}
                >
                  {activeChg >= 0 ? '+' : ''}{activeChg.toFixed(2)}%
                </span>
              )}
            </div>
            <div className="crypto-m-head-actions">
              <button
                type="button"
                className={`crypto-m-icon-btn${pushReady ? ' is-active' : ''}`}
                onClick={() => setAlertSheetOpen(true)}
                aria-label="信号推送提醒设置"
                title={pushReady ? 'iPhone 锁屏提醒已开启' : '点击配置 iPhone 锁屏提醒'}
              >
                <span>🔔</span>
                <span>提醒</span>
                {(pushReady || openCountAll > 0) && (
                  <span className={`crypto-m-dot${!pushReady && openCountAll > 0 ? ' has-open' : ''}`} />
                )}
              </button>
              {onToggleTheme && (
                <button
                  type="button"
                  className="crypto-m-icon-btn"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? '切换浅色' : '切换深色'}
                >
                  {theme === 'dark' ? '☀' : '🌙'}
                </button>
              )}
              <a
                href="/"
                className="crypto-m-icon-btn"
                title="切换到完整电脑版看板"
                aria-label="完整看板"
              >
                💻
              </a>
            </div>
          </div>

          <div className="crypto-m-coins" role="tablist" aria-label="核心标的切换">
            {watchlist.map((item) => {
              const payload = dataMap[item.symbol];
              const isSel = symbol === item.symbol;
              const chg = payload?.change24hPct;
              const hasOpen = (alertFeed?.bySymbol?.[item.symbol]?.open || 0) > 0;
              return (
                <button
                  key={item.symbol}
                  type="button"
                  role="tab"
                  aria-selected={isSel}
                  onClick={() => selectSymbol(item.symbol)}
                  className={`crypto-m-coin-pill${isSel ? ' active' : ''}`}
                >
                  <span className="coin-dot" style={{ background: item.color }} />
                  <span>{item.symbol}</span>
                  {chg != null && (
                    <span className="chg-mini" style={{ color: chg >= 0 ? '#3dd68c' : '#f87171' }}>
                      {chg >= 0 ? '+' : ''}{chg.toFixed(1)}%
                    </span>
                  )}
                  {hasOpen && <span className="open-pip" title="有在途持仓" />}
                </button>
              );
            })}
            <button
              type="button"
              className="crypto-m-coin-pill"
              onClick={scanAllWatchlist}
              disabled={scanLoading}
              title="一键扫描全部 7 标的实时行情与 AI 信号"
            >
              {scanLoading ? '扫描中…' : '⚡扫7币'}
            </button>
            <button
              type="button"
              className="crypto-m-coin-pill add-btn"
              onClick={() => setMobileAddOpen((v) => !v)}
              aria-label="添加自选币种"
            >
              ＋自选
            </button>
          </div>

          {mobileAddOpen && (
            <div className="crypto-m-custom-bar">
              <input
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleAddCustom();
                    setMobileAddOpen(false);
                  }
                }}
                placeholder="输入永续合约币种，如 SUI / DOGE"
                autoCapitalize="characters"
              />
              <button
                type="button"
                onClick={() => {
                  handleAddCustom();
                  setMobileAddOpen(false);
                }}
              >
                添加
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* 顶部 Hero */}
          <div className="market-account-hero">
            <div>
              <div className="cnopt-kicker">CRYPTO · MULTI-TIMEFRAME BUFF &amp; AI RISK CONTROL</div>
              <h2>虚拟币多周期叠 Buff &amp; AI 风控看板</h2>
              <p>4H 定趋势与关键位 · 1H 验结构与空间 · 15m 双底/次低破立 EMA21 触发；AI 按「顺势 1% / 震荡逆势 0.5% / 红线 0%」自动控制止盈止损与以损定仓。</p>
            </div>
            <div className="market-account-hero-side">
              <div className="market-account-hero-badges">
                <span>顺势 1% · 逆势/震荡 0.5%</span>
                <span>四道硬门禁</span>
                <span>关键位 + 信号联动</span>
              </div>
            </div>
          </div>

          {/* 顶部操作条 + 核心 7 币种 AI 雷达栏 */}
          <div className="glass-card crypto-watchlist-card">
            <div className="crypto-watchlist-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>核心 4H 尊重标的池</strong>
                <span style={{ fontSize: 11, color: 'var(--faint)' }}>自动标出 AI 下单状态（1% 顺势 / 0.5% 轻仓 / 等 15m / 观望）</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', gap: 5 }}>
                  <input
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value.toUpperCase())}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddCustom()}
                    placeholder="＋ 币种如 SUI"
                    className="crypto-search-input"
                  />
                  <button type="button" className="btn btn-ghost" onClick={handleAddCustom} style={{ fontSize: 11.5, padding: '5px 10px' }}>添加</button>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={scanAllWatchlist}
                  disabled={scanLoading}
                  style={{
                    background: scanLoading ? 'var(--line)' : '#2dd4bf',
                    color: scanLoading ? 'var(--dim)' : '#090d16',
                    fontWeight: 700,
                    fontSize: 12,
                    padding: '6px 13px',
                  }}
                >
                  {scanLoading ? '扫描 7 币种中…' : '⚡ 一键扫描 AI 信号'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => loadSymbol(symbol, true)}
                  disabled={Boolean(loadingSym)}
                  style={{ fontSize: 12, padding: '6px 12px' }}
                >
                  {loadingSym === symbol ? '刷新中…' : `↻ 刷新 ${symbol}`}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setAlertSheetOpen(true)}
                  style={{
                    fontSize: 12,
                    padding: '6px 12px',
                    borderColor: pushReady ? 'rgba(61,214,140,0.45)' : undefined,
                    color: pushReady ? '#3dd68c' : undefined,
                  }}
                  title="配置 iPhone 锁屏信号推送（PWA 原生推送 + Bark）"
                >
                  {pushReady ? '🔔 提醒已开' : '🔔 手机提醒'}
                </button>
                <a
                  href={`/m?symbol=${encodeURIComponent(symbol)}`}
                  className="btn btn-ghost"
                  style={{ fontSize: 12, padding: '6px 12px', textDecoration: 'none' }}
                  title="打开 iPhone 17 Pro 专属手机版 K 线页面（可添加到主屏幕）"
                >
                  📱 手机版
                </a>
              </div>
            </div>

            <div className="crypto-watchlist-grid">
              {watchlist.map((item) => {
                const payload = dataMap[item.symbol];
                const isSel = symbol === item.symbol;
                const chg = payload?.change24hPct;
                const buffBadge = getCoinRadarBadge(setups[item.symbol]);
                return (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => selectSymbol(item.symbol)}
                    className={`crypto-coin-card${isSel ? ' active' : ''}`}
                  >
                    <div className="crypto-coin-top">
                      <span className="crypto-coin-dot" style={{ background: item.color }} />
                      <strong>{item.symbol}</strong>
                      <span className="crypto-coin-name">{item.name}</span>
                      {buffBadge && (
                        <span className="crypto-coin-buff" style={{ background: buffBadge.bg, color: buffBadge.color }}>
                          {buffBadge.text}
                        </span>
                      )}
                    </div>
                    <div className="crypto-coin-bottom">
                      <span className="crypto-coin-price">
                        {payload?.price != null ? formatCryptoPrice(payload.price, item.symbol) : (loadingSym === item.symbol ? '加载中…' : '点击加载')}
                      </span>
                      {chg != null && (
                        <span style={{ fontSize: 11, fontWeight: 600, color: chg >= 0 ? '#3dd68c' : '#f87171' }}>
                          {chg >= 0 ? '+' : ''}{chg.toFixed(2)}%
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {error && (
        <div
          style={{
            margin: mobileMode ? '0 10px' : 0,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(248,113,113,0.12)',
            border: '1px solid rgba(248,113,113,0.35)',
            color: '#f87171',
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadSymbol(symbol, true)}
            style={{
              flexShrink: 0,
              padding: '4px 10px',
              borderRadius: 7,
              border: '1px solid rgba(248,113,113,0.5)',
              background: 'rgba(248,113,113,0.16)',
              color: '#fecaca',
              fontSize: 11.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            ↻ 重试
          </button>
        </div>
      )}

      {/* 宽屏桌面左右分栏容器（≥1440px 左主图右叠Buff+分批模拟；手机端与窄屏保持原纵向流） */}
      <div className="crypto-workspace">
      <div className="crypto-workspace-main">
      {/* 主图卡片：TradingView 交互式 K 线 + 关键位置 / 关键信号 / 计划 SL&TP 标注 */}
      <div className="glass-card crypto-chart-card">
        <div className="crypto-chart-toolbar">
          <div className="crypto-chart-lead">
            {!mobileMode && <strong>{symbol}</strong>}
            <div className="crypto-tf-seg" role="tablist" aria-label="K 线周期">
              {CRYPTO_TIMEFRAMES.map((tf) => (
                <button
                  key={tf.key}
                  type="button"
                  role="tab"
                  aria-selected={timeframe === tf.key}
                  title={tf.role}
                  onClick={() => setTimeframe(tf.key)}
                >
                  {tf.short}
                </button>
              ))}
            </div>
            {!mobileMode && activeEval && (
              <span
                className="crypto-signal-verdict"
                style={{ background: viewBadge.bg, color: viewBadge.color }}
              >
                {viewBadge.text}
              </span>
            )}
          </div>

          <div className="crypto-chart-tools">
            <button
              type="button"
              className={`crypto-chart-refresh${loadingSym === symbol ? ' is-loading' : ''}`}
              onClick={() => loadSymbol(symbol, true)}
              disabled={Boolean(loadingSym)}
              title={`强制刷新 ${symbol} 实时 K 线与开单存档`}
              aria-label={`刷新 ${symbol} 图表`}
            >
              <span className="crypto-refresh-icon" aria-hidden="true">↻</span>
              <span>{loadingSym === symbol ? '刷新中' : '刷新'}</span>
            </button>
            <button
              type="button"
              className={`crypto-keylv-btn${showKeyLevels ? ' active' : ''}`}
              aria-pressed={showKeyLevels}
              onClick={() => setShowKeyLevels((v) => !v)}
              title="点击显隐 4H 大级别真关键位（前高/前低/支阻互换/箱体沿）"
            >
              4H 关键位
            </button>
            <div className="crypto-layers" ref={layersRef}>
              <button type="button" aria-expanded={layersOpen} onClick={() => setLayersOpen((v) => !v)}>图层</button>
              {layersOpen && (
                <div className="crypto-layers-menu">
                  {[
                    tradeTfSec > 0 && ['开单记录', showTrades, () => setShowTrades((v) => !v)],
                    ['EMA21 / EMA200', showEma, () => setShowEma((v) => !v)],
                    [timeframe === '15m' ? '信号：W/M 与破 21' : '信号：影线与结构', showSignals, () => setSignalsByTf((m) => ({ ...m, [timeframe]: !showSignals }))],
                    ['关键位水平线', showKeyLevels, () => setShowKeyLevels((v) => !v)],
                    ['关键位文字标注', showKeyLevels && showKeyLevelLabels, () => {
                      if (!showKeyLevels) return;
                      setShowKeyLevelLabels((v) => !v);
                    }, !showKeyLevels, '请先开启「关键位水平线」'],
                    ['三级 S/A 视图（隔离对照）', isTieredView, () => {
                      setSelectedLevelKey(null);
                      setLevelViewMode((m) => (m === 'tiered' ? 'v10' : 'tiered'));
                    }],
                    ['B 级观察位（仅对照）', isTieredView && showBLevels, () => {
                      if (!isTieredView) return;
                      setSelectedLevelKey(null);
                      setShowBLevels((v) => !v);
                    }, !isTieredView, '请先开启「三级 S/A 视图（隔离对照）」'],
                    ['4H 观察点(超买超卖)', showWatchSignals, () => setShowWatchSignals((v) => !v)],
                    ['计划线 SL / T1 / T2', showPlanLines, () => setShowPlanLines((v) => !v)],
                    ['副图走势概览(135根)', showOverview, () => setShowOverview((v) => !v)],
                    ['纵轴自适应', autoFitY, () => setAutoFitY((v) => !v)],
                  ].filter(Boolean).map(([label, on, toggle, disabled, disabledTip]) => (
                    <label key={label} className={disabled ? 'is-disabled' : undefined} title={disabled ? disabledTip : undefined}>
                      <input type="checkbox" checked={on} disabled={Boolean(disabled)} onChange={toggle} />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="crypto-zoom-group">
              <button type="button" onClick={() => zoomChart(0.72)} title="放大 K 线" aria-label="放大 K 线">＋</button>
              <button type="button" onClick={() => zoomChart(1.38)} title="缩小 K 线" aria-label="缩小 K 线">－</button>
            </div>
          </div>
        </div>

        <div className={`crypto-chart-stage${showWave0822 ? ' has-attached-0822' : ''}`} style={{ minHeight: resolvedChartHeight }}>
          {!activeTfObj?.candles?.length ? (
            <div className="crypto-chart-empty" style={{ height: resolvedChartHeight }}>
              {loadingSym === symbol ? `正在拉取 ${symbol} 多周期实时 K 线（4H / 1H / 15m / 5m）…` : `点击上方币种加载 ${symbol} 交互式 K 线`}
            </div>
          ) : (
            <div ref={chartHostRef} style={{ width: '100%', height: resolvedChartHeight }} />
          )}
          {hoverInfo && activeTfObj?.candles?.length > 0 && (
            <div className="crypto-chart-legend">
              <span className="ohl">开 {formatCryptoPrice(hoverInfo.open, symbol)}</span>
              <span className="ohl">高 {formatCryptoPrice(hoverInfo.high, symbol)}</span>
              <span className="ohl">低 {formatCryptoPrice(hoverInfo.low, symbol)}</span>
              <span>收 <b style={{ color: hoverInfo.chg >= 0 ? '#3dd68c' : '#f87171' }}>{formatCryptoPrice(hoverInfo.close, symbol)} ({hoverInfo.chg >= 0 ? '+' : ''}{hoverInfo.chg.toFixed(2)}%)</b></span>
              {showEma && hoverInfo.ema21 != null && <span style={{ color: ema21Color }}>EMA21 {formatCryptoPrice(hoverInfo.ema21, symbol)}</span>}
              {showEma && hoverInfo.ema200 != null && <span style={{ color: ema200Color }}>EMA200 {formatCryptoPrice(hoverInfo.ema200, symbol)}</span>}
              {hoverInfo.rsi != null && <span>RSI {hoverInfo.rsi}</span>}
            </div>
          )}
          {viewMoved && activeTfObj?.candles?.length > 0 && (
            <button type="button" className="crypto-back-latest" style={{ top: resolvedChartHeight - 68 }} onClick={resetChartView}>回到最新</button>
          )}
          {selectedWatch && selectedWatchView && timeframe !== '4h' && (
            <div className={`crypto-watch-banner ${selectedWatch.side === 'BULL' ? 'is-bull' : 'is-bear'}${selectedWatchView.hasLevel ? ' has-lv' : ''}`}>
              <span className="cw-b-title">
                <span className="cw-replay-tag">复盘</span>
                <span>4H {selectedWatchView.badge}</span>
                {isTieredView && <span className="cw-source-tag is-tiered">三级对照</span>}
                <small>
                  波段起 {formatCrosshairTime(selectedWatch.startTime).slice(5, 16)}
                  {selectedWatch.confirmedAt ? ` · 确认 ${formatCrosshairTime(selectedWatch.confirmedAt).slice(5, 16)}` : ' · 形成中'}
                </small>
              </span>
              <div className="cw-b-btns">
                <button
                  type="button"
                  className={timeframe === '1h' ? 'active' : ''}
                  disabled={!canWatch1h && timeframe !== '1h'}
                  onClick={() => switchWatchTimeframe(selectedWatch, '1h')}
                >
                  1H
                </button>
                <button
                  type="button"
                  className={timeframe === '15m' ? 'active' : ''}
                  disabled={!canWatch15m && timeframe !== '15m'}
                  onClick={() => switchWatchTimeframe(selectedWatch, '15m')}
                >
                  15m
                </button>
                <button type="button" onClick={() => switchWatchTimeframe(selectedWatch, '4h')}>4H</button>
                <button type="button" className="cw-live-btn" onClick={returnToLive}>回到实时</button>
              </div>
            </div>
          )}
          {selectedWatch && selectedWatchView && timeframe === '4h' && (
            <aside
              className={`crypto-watch-card ${mobileMode ? 'is-mobile-dock' : `dock-${cardDock}`} ${selectedWatch.side === 'BULL' ? 'is-bull' : 'is-bear'}${selectedWatchView.hasLevel ? ' has-lv' : ''}`}
              aria-label="4H 观察点历史复盘详情"
            >
              <header>
                <strong>
                  <span className="cw-replay-tag">历史复盘</span>
                  {selectedWatchView.hasLevel
                    ? (selectedWatch.side === 'BULL'
                      ? `★ ${selectedWatchView.hitLevel.code}${isTieredView && selectedWatchView.hitLevel.tier ? ` [${selectedWatchView.hitLevel.tier}]` : ''} + 4H 超卖`
                      : `★ ${selectedWatchView.hitLevel.code}${isTieredView && selectedWatchView.hitLevel.tier ? ` [${selectedWatchView.hitLevel.tier}]` : ''} + 4H 超买`)
                    : (selectedWatch.side === 'BULL' ? '4H 超卖 · 未确认支撑' : '4H 超买 · 未确认压力')}
                  <span className={`cw-source-tag${isTieredView ? ' is-tiered' : ''}`}>
                    {isTieredView ? '三级对照口径' : 'v10 生产口径'}
                  </span>
                </strong>
                <button type="button" aria-label="退出复盘并回到实时" onClick={returnToLive}>×</button>
              </header>
              <div className="cw-meta">
                <span>复盘起点 {formatCrosshairTime(selectedWatch.startTime)}</span>
                <span>极值 {formatCrosshairTime(selectedWatch.time)}</span>
                <span>{selectedWatch.confirmedAt ? '波段确认 ' + formatCrosshairTime(selectedWatch.confirmedAt) : '形成中 · 极值仍会移动'}</span>
                <span>4H 极值 <b>{formatCryptoPrice(selectedWatch.price, symbol)}</b></span>
                <span>RSI <b>{selectedWatch.rsi}</b> · 震荡 <b>{selectedWatch.osc}</b></span>
              </div>
              <div className="cw-level">
                {selectedWatchView.hasLevel ? (
                  <>
                    <span className="cw-tag hit">共振</span>
                    <span>
                      {selectedWatchView.hitLevel.role === 'EMA200' ? (
                        <>
                          极值时刻（{formatCrosshairTime(selectedWatchView.hitLevel.ema200At || selectedWatch.time).slice(5, 16)}）共振{' '}
                          <b>{selectedWatchView.hitLevel.code} {formatCryptoPrice(selectedWatchView.hitLevel.price, symbol)}</b>
                          （{selectedWatchView.hitLevel.shortfallPct >= 0 ? `距线 +${selectedWatchView.hitLevel.shortfallPct}%` : `刺破 ${Math.abs(selectedWatchView.hitLevel.shortfallPct)}%`}）
                          {selectedWatch.asOfEma200 != null
                            ? ` · 起点前已收 EMA200 ${formatCryptoPrice(selectedWatch.asOfEma200, symbol)}`
                            : ' · 起点前缺历史 EMA200（不回退实时）'}
                        </>
                      ) : (
                        <>
                          波段起点可见 <b>
                            {selectedWatchView.hitLevel.code}
                            {isTieredView && selectedWatchView.hitLevel.tier ? ` [${selectedWatchView.hitLevel.tier}]` : ''}{' '}
                            {selectedWatchView.hitLevel.kind} {formatCryptoPrice(selectedWatchView.hitLevel.price, symbol)}
                          </b>
                          （{selectedWatchView.hitLevel.shortfallPct >= 0 ? `距画线 +${selectedWatchView.hitLevel.shortfallPct}%` : `刺破 ${Math.abs(selectedWatchView.hitLevel.shortfallPct)}%`}）
                        </>
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="cw-tag pure">{selectedWatchView.nearestLevel ? '仅近位' : '纯极值'}</span>
                    <span>
                      未确认同向关键位共振
                      {selectedWatchView.nearestLevel
                        ? `；当时最近 ${selectedWatchView.nearestLevel.code}${isTieredView && selectedWatchView.nearestLevel.tier ? ` [${selectedWatchView.nearestLevel.tier}]` : ''} ${selectedWatchView.nearestLevel.kind} ${formatCryptoPrice(selectedWatchView.nearestLevel.price, symbol)}（差 ${selectedWatchView.nearestLevel.distPct}%，仅观察）`
                        : ''}
                    </span>
                  </>
                )}
              </div>
              <div className="cw-actions">
                <button
                  type="button"
                  className="cw-jump primary"
                  disabled={!canWatch1h}
                  title={canWatch1h ? '切到 1H 并保持当时关键位视角' : '该 4H 信号早于当前 1H 显示窗口（近 9 天）'}
                  onClick={() => switchWatchTimeframe(selectedWatch, '1h')}
                >
                  {canWatch1h ? '切到 1H 观察 →' : '1H 超近9天范围'}
                </button>
                <button
                  type="button"
                  className="cw-jump"
                  disabled={!canWatch15m}
                  title={canWatch15m ? '切到 15m 并保持当时关键位视角' : '该 4H 信号早于当前 15m 显示窗口（近 7 天）'}
                  onClick={() => switchWatchTimeframe(selectedWatch, '15m')}
                >
                  {canWatch15m ? '切到 15m 观察 →' : '15m 超近7天范围'}
                </button>
                <button type="button" className="cw-jump cw-live-btn" onClick={returnToLive}>
                  回到实时
                </button>
              </div>
            </aside>
          )}
          {selectedLevelObj && (() => {
            const tieredOriginCloseTs = isWatchReplay
              ? selectedWatch?.asOfTieredOriginCloseTs
              : activeAnalysis?.tf?.['4h']?.tieredLevels4h?.meta?.originCloseTs;
            const isWindowTruncated = !selectedLevelObj.observationOnly
              && (selectedLevelObj.formalTimeStatus === 'window_truncated' || !Number.isFinite(selectedLevelObj.firstFormalTime));
            return (
              <aside
                className={`crypto-lv-popover ${mobileMode ? 'is-mobile' : ''} role-${selectedLevelObj.role.toLowerCase()}${selectedLevelObj.observationOnly ? ' is-b-tier' : ''}`}
                aria-label="4H 关键位详情"
              >
                <header>
                  <strong>
                    <span className={`crypto-lv-code ${selectedLevelObj.observationOnly ? 'tier-b' : `role-${selectedLevelObj.role.toLowerCase()}`}`}>
                      {selectedLevelObj.code}
                    </span>
                    {selectedLevelObj.viewMode === 'tiered' && (
                      <span className={`crypto-lv-tier tier-${(selectedLevelObj.tier || 'A').toLowerCase()}`}>
                        {selectedLevelObj.observationOnly ? 'B 级·仅观察' : `${selectedLevelObj.tier || 'A'} 级`}
                      </span>
                    )}
                    <span>{selectedLevelObj.kind}</span>
                    <span className="crypto-lv-center">{formatCryptoPrice(selectedLevelObj.price, symbol)}</span>
                  </strong>
                  <button type="button" aria-label="关闭关键位详情" onClick={() => setSelectedLevelKey(null)}>×</button>
                </header>
                <div className="crypto-lv-pop-body">
                  {selectedLevelObj.viewMode === 'tiered' && (
                    <>
                      <div className="crypto-lv-pop-row">
                        <span className="k">分级与来源</span>
                        <span className="v">
                          {selectedLevelObj.observationOnly
                            ? `B 级 · 仅观察对照（禁止进正式单）· 落选：${B_DROP_REASON_LABELS[selectedLevelObj.dropReason] || '确认度不足'}`
                            : `${selectedLevelObj.tier || 'A'} 级 · 三级对照正式位`}
                          {' · '}{LEVEL_SOURCE_LABELS[selectedLevelObj.source] || '多次验证聚类'}
                          {selectedLevelObj.role === 'FLIP' && selectedLevelObj.flipStatus && selectedLevelObj.flipStatus !== 'none'
                            ? ` · ${FLIP_STATUS_LABELS[selectedLevelObj.flipStatus] || selectedLevelObj.flipStatus}`
                            : ''}
                        </span>
                      </div>
                      <div className="crypto-lv-pop-row">
                        <span className="k">正式入选</span>
                        <span className="v">
                          {selectedLevelObj.observationOnly
                            ? '未入选（仅 B 级观察，禁止进正式单）'
                            : isWindowTruncated
                              ? `早于当前历史窗口（精确首次入选未知${Number.isFinite(tieredOriginCloseTs) ? `，至少自 ${formatCrosshairTime(tieredOriginCloseTs).slice(5, 16)} 起持续保留` : ''}）`
                              : `${formatCrosshairTime(selectedLevelObj.firstFormalTime).slice(5, 16)}（本轮首次入选正式 S/A）`}
                        </span>
                      </div>
                      {Number.isFinite(selectedLevelObj.firstCandidateTime) ? (
                        <div className="crypto-lv-pop-row">
                          <span className="k">候选确认</span>
                          <span className="v">
                            {formatCrosshairTime(selectedLevelObj.firstCandidateTime).slice(5, 16)}
                            <em>
                              {!selectedLevelObj.observationOnly && Number.isFinite(selectedLevelObj.firstFormalTime) && selectedLevelObj.firstCandidateTime < selectedLevelObj.firstFormalTime
                                ? '（早前已确认候选，后因间距/槽位入选正式）'
                                : '（因果已收4H确认，不回填未来拐点）'}
                            </em>
                          </span>
                        </div>
                      ) : Number.isFinite(selectedLevelObj.windowCandidateTime) ? (
                        <div className="crypto-lv-pop-row">
                          <span className="k">窗内候选确认</span>
                          <span className="v">
                            {formatCrosshairTime(selectedLevelObj.windowCandidateTime).slice(5, 16)}
                            <em>（当前 220 根窗口内最早确认，原始形成早于窗口）</em>
                          </span>
                        </div>
                      ) : null}
                    </>
                  )}
                  <div className="crypto-lv-pop-row">
                    <span className="k">触发中心线</span>
                    <span className="v">{formatCryptoPrice(selectedLevelObj.price, symbol)}（{selectedLevelObj.touchCount || selectedLevelObj.touches?.length || 1} 触点{isWatchReplay ? ' · 历史起点视图' : ' · 已收4H'}）</span>
                  </div>
                  {Number.isFinite(selectedLevelObj.bandLow) && Number.isFinite(selectedLevelObj.bandHigh) && (
                    <div className="crypto-lv-pop-row">
                      <span className="k">形成区间</span>
                      <span className="v">
                        {formatCryptoPrice(selectedLevelObj.bandLow, symbol)} – {formatCryptoPrice(selectedLevelObj.bandHigh, symbol)}
                        {selectedLevelObj.bandHigh > selectedLevelObj.bandLow && Number.isFinite(selectedLevelObj.bandWidthPct)
                          ? `（宽 ${selectedLevelObj.bandWidthPct.toFixed(2)}%，下沿 ${selectedLevelObj.centerToBandLowPct?.toFixed(2)}% / 上沿 +${selectedLevelObj.centerToBandHighPct?.toFixed(2)}%）`
                          : ''}
                        <em>（淡色区间仅供参考，不替代中心线触发）</em>
                      </span>
                    </div>
                  )}
                  {!isWatchReplay && (() => {
                    const d = computeKeyLevelDistances(selectedLevelObj.price, nearestLevelSummary.distCtx);
                    if (d.liveDistPct == null && d.extDistPct == null && d.closeDistPct == null) return null;
                    const fmtS = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`);
                    return (
                      <div className="crypto-lv-pop-row">
                        <span className="k">三口径距离</span>
                        <span className="v">
                          现价 <b>{fmtS(d.liveDistPct)}</b>
                          {' · '}已收15m{d.extInfo?.label || '极值'} <b>{formatKeyLevelExtDist(d.extDistPct)}</b>
                          {' · '}已收15m收盘 <b>{fmtS(d.closeDistPct)}</b>
                        </span>
                      </div>
                    );
                  })()}
                  {isWatchReplay && selectedWatch && (
                    <div className="crypto-lv-pop-row">
                      <span className="k">相对复盘极值</span>
                      <span className="v">
                        波段极值 {formatCryptoPrice(selectedWatch.price, symbol)} · 差值{' '}
                        <b>{(((selectedLevelObj.price - selectedWatch.price) / selectedWatch.price) * 100).toFixed(2)}%</b>
                      </span>
                    </div>
                  )}
                  {selectedLevelObj.touches?.length > 0 && (
                    <div className="crypto-lv-touches">
                      <span className="k">形成点</span>
                      <div className="crypto-lv-touch-list">
                        {selectedLevelObj.touches.slice(-5).map((t, idx) => (
                          <span key={`${t.time}:${idx}`} className="crypto-lv-touch-chip">
                            {['①', '②', '③', '④', '⑤'][idx] || `#${idx + 1}`} {formatCrosshairTime(t.time).slice(5, 16)} · {formatCryptoPrice(t.price, symbol)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            );
          })()}
          <CryptoTradeCard
            trade={selectedTrade}
            symbol={symbol}
            dock={cardDock}
            timeframe={timeframe}
            canInspect15m={canInspect15m}
            mobileSheet={mobileMode}
            onJumpTimeframe={(tf) => switchTradeTimeframe(selectedTrade, tf)}
            onClose={() => setSelectedTradeId(null)}
          />
        </div>

        {showWave0822 && (
          <WaveFilter0822Subchart
            candles={activeTfObj?.candles || []}
            timeframe={timeframe}
            symbol={symbol}
            activePayload={activePayload}
            theme={theme}
            mobileMode={mobileMode}
            visibleTimeRange={visibleTimeRange}
            mainChartApiRef={chartApiRef}
            crosshairBarTime={crosshairBarTime}
            replayCutoffTs={isWatchReplay ? (selectedWatch?.startTime ?? selectedWatch?.time ?? null) : null}
          />
        )}

        {/* 上下方最近 4H 关键位与距离栏（实时区分现价/已收15m极值/已收15m收盘；历史观察时切为复盘清单+回到实时） */}
        {showKeyLevels && (codedDisplayMajor4h.length > 0 || codedDisplayB4h.length > 0) && (
          <div className={`crypto-nearest-bar${isWatchReplay ? ' is-replay' : ''}${isTieredView ? ' is-tiered-view' : ''}`} aria-label="4H 关键位与距离栏">
            {isTieredView && !isWatchReplay && setup.tieredZones?.length > 0 && (
              <div className="crypto-nb-tiered-obs" aria-label="三级对照位置观察（仅对照）">
                <span className="crypto-lv-tier tier-a">三级位置观察</span>
                <span>
                  {setup.tieredZones.slice(0, 2).map((z, idx) => (
                    <span key={`${z.side}:${z.level}:${idx}`} style={{ marginRight: 10 }}>
                      <b>{z.zone === 'TEST' ? '位置达标' : '观察区'} · {z.side === 'SHORT' ? '压力' : '支撑'}</b>{' '}
                      {z.kind} {formatCryptoPrice(z.level, symbol)}（15m极值 {z.gap < 0 ? '刺破收回' : '距线'} {(100 * Math.abs(z.gap)).toFixed(3)}%）
                    </span>
                  ))}
                  <em>
                    {setup.tieredCandidate
                      ? `· 三级候选：${setup.tieredCandidate.side === 'LONG' ? '多' : '空'}（仅对照，不替代 v10 生产开单）`
                      : '· 三级开单候选：无（15m/三周期条件未齐，仅位置观察）'}
                  </em>
                </span>
              </div>
            )}
            {isWatchReplay ? (
              <>
                <div className="crypto-nb-replay-head">
                  <span className="cw-replay-tag">历史复盘</span>
                  <span>
                    已还原波段起点 <b>{formatCrosshairTime(selectedWatch.startTime).slice(5, 16)}</b> 可见 4H 关键位
                    {isTieredView ? '（三级 S/A 视图）' : '（v10 生产视图）'}
                    {selectedWatch.confirmedAt ? `（确认 ${formatCrosshairTime(selectedWatch.confirmedAt).slice(5, 16)}）` : '（波段形成中）'}
                    {selectedWatch.asOfEma200 != null
                      ? ` · 起点前已收 4H EMA200 ${formatCryptoPrice(selectedWatch.asOfEma200, symbol)}`
                      : ' · 起点前无已收 4H EMA200'}
                  </span>
                  <button type="button" className="crypto-nb-live-btn" onClick={returnToLive}>回到实时</button>
                </div>
                <div className="crypto-nb-chips">
                  {codedDisplayMajor4h.map((lv) => {
                    const isHit = Boolean(selectedWatchView?.hitLevel && Math.abs(lv.price - selectedWatchView.hitLevel.price) < Math.max(1e-6, lv.price * 0.0005));
                    const isNear = Boolean(!isHit && selectedWatchView?.nearestLevel && Math.abs(lv.price - selectedWatchView.nearestLevel.price) < Math.max(1e-6, lv.price * 0.0005));
                    const isSel = selectedLevelKey === lv.key;
                    return (
                      <button
                        key={lv.key}
                        type="button"
                        className={`crypto-nb-chip role-${lv.role.toLowerCase()}${isHit ? ' is-hit' : ''}${isNear ? ' is-near' : ''}${isSel ? ' active' : ''}`}
                        onClick={() => setSelectedLevelKey((prev) => (prev === lv.key ? null : lv.key))}
                        title="点按查看该历史关键位形成区间与触点"
                      >
                        <b>{lv.code}</b>{isTieredView && lv.tier ? ` [${lv.tier}]` : ''} {lv.kind} {formatCryptoPrice(lv.price, symbol)}
                        {isHit ? ' · 命中' : isNear ? ' · 近位' : ''}
                      </button>
                    );
                  })}
                </div>
                <div className="crypto-nb-foot">
                  淡色形成区间仅供参考，触发以中心线为准 · 实时观察条、计划线与叠 Buff 已与复盘视角隔离
                </div>
              </>
            ) : (
              <>
                <div className="crypto-nb-grid">
                  {[
                    { dir: 'above', label: '上方最近关键位', item: nearestLevelSummary.above },
                    { dir: 'below', label: '下方最近关键位', item: nearestLevelSummary.below },
                  ].map(({ dir, label, item }) => {
                    const isSel = item && selectedLevelKey === item.key;
                    const fmtS = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`);
                    return (
                      <button
                        key={dir}
                        type="button"
                        disabled={!item}
                        className={`crypto-nb-slot is-${dir}${item ? ` role-${item.role.toLowerCase()}` : ' is-empty'}${isSel ? ' active' : ''}`}
                        onClick={() => item && setSelectedLevelKey((prev) => (prev === item.key ? null : item.key))}
                        title={item ? '点按查看形成区间与触点明细' : '当前方向暂无已确认 4H 关键位'}
                      >
                        <div className="crypto-nb-slot-top">
                          <span className="crypto-nb-dir">{label}</span>
                          {item ? (
                            <span className="crypto-nb-lv">
                              <b className={`crypto-lv-code role-${item.role.toLowerCase()}`}>{item.code}</b>
                              {isTieredView && item.tier && (
                                <span className={`crypto-lv-tier tier-${item.tier.toLowerCase()}`}>{item.tier}</span>
                              )}
                              <span>{item.kind}</span>
                              <strong>{formatCryptoPrice(item.price, symbol)}</strong>
                            </span>
                          ) : (
                            <span className="crypto-nb-none">暂无已确认水平位</span>
                          )}
                        </div>
                        {item && (
                          <div className="crypto-nb-metrics">
                            <span>现价 <b>{fmtS(item.liveDistPct)}</b></span>
                            <span>已收15m{item.extInfo?.label || '极值'} <b>{formatKeyLevelExtDist(item.extDistPct)}</b></span>
                            <span>已收15m收盘 <b>{fmtS(item.closeDistPct)}</b></span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {isTieredView && showBLevels && codedDisplayB4h.length > 0 && (
              <div className="crypto-nb-b-strip" aria-label="B 级观察位列表">
                <span className="crypto-nb-b-title">B 级观察位（仅对照 · 不进正式单）</span>
                <div className="crypto-nb-chips">
                  {codedDisplayB4h.map((lv) => {
                    const isSel = selectedLevelKey === lv.key;
                    return (
                      <button
                        key={lv.key}
                        type="button"
                        className={`crypto-nb-chip is-b-tier${isSel ? ' active' : ''}`}
                        onClick={() => setSelectedLevelKey((prev) => (prev === lv.key ? null : lv.key))}
                        title={`B 级观察位（落选：${B_DROP_REASON_LABELS[lv.dropReason] || '确认度不足'}），点按查看详情`}
                      >
                        <b>{lv.code}</b> {lv.kind} {formatCryptoPrice(lv.price, symbol)}
                        <span className="crypto-nb-b-reason">· {B_DROP_REASON_LABELS[lv.dropReason] || '观察'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {!isWatchReplay && showWatchSignals && setup.zones?.length > 0 && (
          <div aria-label="4H 关键位观察区" style={{ display: 'grid', gap: 5, margin: '8px 0', fontSize: 12, lineHeight: 1.55 }}>
            {setup.zones.map(z => (
              <div key={z.side + ':' + z.level} style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: '2px 10px',
                padding: '6px 10px', borderRadius: 6, borderLeft: '3px solid ' + (z.zone === 'WATCH' ? '#e5a520' : '#14b8a6'),
                background: z.zone === 'WATCH' ? 'rgba(229,165,32,.10)' : 'rgba(20,184,166,.09)' }}>
                <b>{isTieredView ? '[生产 v10] ' : ''}{z.zone === 'WATCH' ? '4H 观察区' : '4H 位置达标'} · {z.side === 'SHORT' ? '压力' : '支撑'}</b>
                <span>{z.kind} {formatCryptoPrice(z.level, symbol)}</span>
                <span>15m 极值 {formatCryptoPrice(z.price, symbol)} · {z.gap < 0 ? '刺破收回' : '距离'} {(100 * Math.abs(z.gap)).toFixed(3)}%</span>
                {z.rightGap > 0.008 && <span>右脚偏离 {(100 * z.rightGap).toFixed(2)}% &gt; 0.80%</span>}
                <span>{z.zone === 'WATCH' ? '距关键位超过 0.35%，仅观察' : '仅位置条件，需核对三周期信号'}</span>
              </div>
            ))}
          </div>
        )}

        {mobileMode && lowerDeckNode}
      </div>

      {/* 手机端 3-Tab 分栏：三周期&仓位 / 全部开单 / 全7币信号动态 */}
      {mobileMode && (
        <div className="crypto-m-tabs" role="tablist" aria-label="手机端视图切换">
          <button type="button" role="tab" aria-selected={mobileTab === 'plan'} className={mobileTab === 'plan' ? 'active' : ''} onClick={() => setMobileTab('plan')}>
            三周期 &amp; 仓位
          </button>
          <button type="button" role="tab" aria-selected={mobileTab === 'records'} className={mobileTab === 'records' ? 'active' : ''} onClick={() => setMobileTab('records')}>
            全部开单
            {filteredStats.total > 0 && <span className="tab-pill">{filteredStats.total}</span>}
          </button>
          <button type="button" role="tab" aria-selected={mobileTab === 'feed'} className={mobileTab === 'feed' ? 'active' : ''} onClick={() => { setMobileTab('feed'); refreshAlertsFeed(); }}>
            信号动态
            {openCountAll > 0 && <span className="tab-pill">{openCountAll}持仓</span>}
          </button>
        </div>
      )}

      {/* 手机端 Tab 2：全部开单记录 */}
      {mobileMode && mobileTab === 'records' && tradesOn && tradeRecords && (
        <TradeRecordList trades={filteredTrades} symbol={symbol} selectedId={selectedTrade?.id} onPick={jumpToTrade} />
      )}

      {/* 手机端 Tab 3：全 7 标的持仓与推送信号动态 */}
      {mobileMode && mobileTab === 'feed' && (
        <div className="crypto-m-feed">
          <div className="crypto-m-feed-card">
            <div className="crypto-m-feed-head">
              <strong>全 7 标的在途持仓（{openCountAll}）</strong>
              <small>点击直达对应币种与详情卡</small>
            </div>
            {openCountAll === 0 ? (
              <div className="crypto-m-empty-feed">当前 7 标的暂无在途持仓单</div>
            ) : (
              <div className="crypto-m-open-list">
                {alertFeed.openTrades.map((t) => {
                  const isShort = t.side === 'SHORT';
                  const rColor = t.realizedR > 0 ? '#3dd68c' : t.realizedR < 0 ? '#f87171' : '#f5b731';
                  return (
                    <button
                      key={`${t.symbol}-${t.id}`}
                      type="button"
                      className="crypto-m-open-item"
                      onClick={() => jumpToFeedTrade(t.symbol, t.id)}
                    >
                      <div className="crypto-m-open-top">
                        <span>
                          <b>{t.symbol}</b>{' '}
                          <span style={{ color: isShort ? '#f87171' : '#3dd68c', fontWeight: 700 }}>{t.id} {isShort ? '做空' : '做多'}</span>{' '}
                          <span style={{ color: 'var(--faint)', fontSize: 11 }}>{t.combo}</span>
                        </span>
                        <span style={{ color: rColor, fontFamily: 'IBM Plex Mono, monospace', fontWeight: 700 }}>
                          {t.realizedR > 0 ? '+' : ''}{Number(t.realizedR).toFixed(2)}R
                        </span>
                      </div>
                      <div className="crypto-m-open-sub">
                        <span>{t.keyLevelLabel}</span>
                        <span>进 {formatCryptoPrice(t.entry, t.symbol)} · {t.dt.slice(5)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="crypto-m-feed-card">
            <div className="crypto-m-feed-head">
              <strong>近期信号提醒日志（{alertFeed.alerts?.length || 0}）</strong>
              <button
                type="button"
                className="crypto-chip"
                onClick={() => setAlertSheetOpen(true)}
              >
                {pushReady ? '🔔 推送已开' : '🔔 配置推送'}
              </button>
            </div>
            {!alertFeed.alerts?.length ? (
              <div className="crypto-m-empty-feed">
                每 15 分钟自动巡检 7 标的；有新的开单 / 加仓 / 止盈止损时会自动记录并推到你的 iPhone 锁屏。
              </div>
            ) : (
              <div className="crypto-m-open-list">
                {alertFeed.alerts.slice(0, 20).map((ev) => (
                  <button
                    key={ev.key}
                    type="button"
                    className="crypto-m-open-item"
                    onClick={() => jumpToFeedTrade(ev.symbol, ev.tradeId)}
                  >
                    <div className="crypto-m-open-top">
                      <span style={{ fontWeight: 700 }}>{ev.title}</span>
                      <span style={{ color: 'var(--faint)', fontSize: 10.5, fontFamily: 'IBM Plex Mono, monospace' }}>
                        {ev.ts ? formatCrosshairTime(ev.ts).slice(5) : ''}
                      </span>
                    </div>
                    <div className="crypto-m-open-sub">
                      <span>{ev.body}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      </div>
      <div className="crypto-workspace-side">
      {/* 下方双卡（宽屏桌面移至右侧栏）：三周期叠 Buff + 分批控仓（A25 / B25 / C50） */}
      {(!mobileMode || mobileTab === 'plan') && activeAnalysis && activeEval && activePlan && sizing && (() => {
        const { tf4, tf1, tf15: tf15m } = setup;
        const isShort = activeSide === 'SHORT';
        const px = (v) => (Number.isFinite(v) ? formatCryptoPrice(v, symbol) : '—');
        const pct = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : '');

        const buffChecklist = buildBuffChecklist(setup, activeSide, { stopTier, formatPrice: px });
        const entry = tf15m?.spot;
        const nearby = (setup.levels || [])
          .filter((lv) => lv.role === 'FLIP' || lv.role === (isShort ? 'RES' : 'SUP'))
          .sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry))[0];
        const posOk = Boolean(candidate);
        const pos4h = candidate ? candidate.matched.label
          : nearby ? `最近${nearby.kind} ${px(nearby.price)} (${pct(100 * (nearby.price - entry) / entry)}) · ${nearby.touchCount}触`
            : '暂无已确认水平位';
        const isTrend = tf4 && (isShort
          ? !tf4.aboveEma200 && tf4.lastEma21 <= tf4.lastEma200
          : tf4.aboveEma200 && tf4.lastEma21 >= tf4.lastEma200);
        const sig4hList = [tf4 ? (isTrend ? '顺势' : '逆势') : '待更新'];
        const extreme = tf4?.osc.slice(-6).some((o) => isShort ? o.value >= 28 || o.rsi >= 62 : o.value <= -28 || o.rsi <= 38);
        if (extreme) sig4hList.push(isShort ? '近6根超买' : '近6根超卖');
        if (candidate?.wick4) sig4hList.push(isShort ? '长上影' : '长下影');
        if (candidate?.hitEma200Overlap) sig4hList.push('叠EMA200');
        if (candidate?.hitEma21Overlap) sig4hList.push('叠EMA21');
        const aHit = Boolean(candidate && !candidate.isCounterProbe);
        const bHit = aHit && candidate.bAlready;
        const cHit = aHit && candidate.cAlready;
        const pos1h = tf1 ? 'EMA21 ' + px(tf1.lastEma21) : '—';
        const h1Pat = isShort ? tf1?.pattern1h?.doubleTop : tf1?.pattern1h?.doubleBottom;
        const sig1hList = [h1Pat ? (isShort ? 'M顶' : 'W底') : '待结构', cHit ? '右肩收破21' : 'C批待确认'];
        const p15 = tf15m?.pattern15m;
        const pat = isShort ? p15?.doubleTop : p15?.doubleBottom;
        const pos15 = tf15m ? 'EMA21 ' + px(tf15m.lastEma21) + (pat ? ' · 颈线 ' + px(pat.neckline) : '') : '—';
        const sig15List = [pat ? (isShort ? 'M顶' : 'W底') : '等待三点形态'];
        if (candidate) sig15List.push(candidate.isCounterProbe ? '仅观察' : bHit ? 'AB 条件满足' : 'A 条件满足', candidate.rsi15Strong ? '强背离' : '无强背离');
        else if (pat) sig15List.push('未通过全部条件');
        const isCounterProbeLive = Boolean(candidate?.isCounterProbe);
        const tierLabel = setup.reason || (!candidate ? (buffChecklist.statusCode === 'WATCH_ONLY' ? '仅观察 · 未开单' : '等待收盘候选')
          : setup.comparison.excludeProbe ? '单触点 · 试算排除'
            : isCounterProbeLive ? '仅观察 · ' + candidate.missingReason
            : stopTier === 'WIDE' ? '宽档仅预览价格' : 'v10 候选 · ' + candidate.sizingTag);
        const shadow = effectiveRiskPct > 0 ? shadowFirstWeight(candidate, tf1?.lastEma21) : null;
        const batchRiskPct = effectiveRiskPct;
        const totalRiskU = sizing.riskAmountU;
        const totalNotionalU = sizing.notionalU;
        const fixedT1Price = activePlan.target1;
        const fixedT2Price = activePlan.target2;
        const batchRows = [
          { tag: 'A', w: 0.25, cond: '15m 三点形态收破 EMA21', hit: aHit },
          { tag: 'B', w: 0.25, cond: '15m 收破颈线', hit: bHit },
          { tag: 'C', w: 0.50, cond: '1H 右肩收破 EMA21', hit: cHit },
        ];

        return (
          <>
            {isWatchReplay && (
              <div className="crypto-replay-buff-guard" role="note" aria-label="历史复盘与实时叠Buff隔离提示">
                <span className="cw-replay-tag">实时隔离</span>
                <span>
                  上方图表正处于 <b>{formatCrosshairTime(selectedWatch.startTime).slice(5, 16)}</b> 历史复盘视角（已隐藏实时观察区与计划线）；
                  下方「三周期叠 Buff」与「分批模拟」为当前最新实时收盘快照（截至 {setup.closeTs > 0 ? formatCrosshairTime(setup.closeTs).slice(5, 16) : '—'}），<b>不代表该历史时刻信号</b>。
                </span>
                <button type="button" className="crypto-nb-live-btn" onClick={returnToLive}>回到实时</button>
              </div>
            )}
            <div className={`crypto-ai-grid${isWatchReplay ? ' is-live-during-replay' : ''}`}>
              {/* 左卡：合并后的三周期叠 Buff 总览（时间窗口 / 位置 / 信号 / 叠 Buff 数） */}
              {(() => {
                const byKey = Object.fromEntries((buffChecklist.items || []).map((it) => [it.key, it]));
                const posItem = byKey.pos4h || { status: 'miss', statusLabel: '未到位', detail: pos4h };
                const trendItem = byKey.trend4h || { status: 'miss', statusLabel: '待更新', detail: '' };
                const s1hItem = byKey.struct1h || { status: 'miss', statusLabel: '待结构', detail: '' };
                const p15Item = byKey.pat15m || { status: 'miss', statusLabel: '待形态', detail: '' };
                const orderItem = byKey.orderState || { status: 'miss', statusLabel: '等待条件', detail: '未满足全部收盘条件 · 暂不开单' };

                const buff4h = (posItem.status === 'pass' ? 1 : 0) + (trendItem.status === 'pass' ? 1 : 0);
                const buff1h = s1hItem.status === 'pass' ? 1 : 0;
                const buff15 = p15Item.status === 'pass' ? 1 : 0;
                const stackedBuffCount = buff4h + buff1h + buff15;
                const totalBuffSlots = 4;

                const unifiedRows = [
                  {
                    tf: '4H',
                    tfCls: 'tf-4h',
                    posText: pos4h,
                    posStatus: posItem.status,
                    posBadge: posItem.statusLabel,
                    sigText: sig4hList.join(' · '),
                    sigStatus: trendItem.status,
                    sigBadge: trendItem.statusLabel,
                    buffHits: buff4h,
                    buffMax: 2,
                    buffState: buff4h === 2 ? 'pass' : (buff4h > 0 || posItem.status === 'watch' || trendItem.status === 'watch' ? 'watch' : 'miss'),
                  },
                  {
                    tf: '1H',
                    tfCls: 'tf-1h',
                    posText: pos1h,
                    posStatus: 'neutral',
                    posBadge: null,
                    sigText: sig1hList.join(' · '),
                    sigStatus: s1hItem.status,
                    sigBadge: s1hItem.statusLabel,
                    buffHits: buff1h,
                    buffMax: 1,
                    buffState: s1hItem.status,
                  },
                  {
                    tf: '15m',
                    tfCls: 'tf-15m',
                    posText: pos15,
                    posStatus: 'neutral',
                    posBadge: null,
                    sigText: sig15List.join(' · '),
                    sigStatus: p15Item.status,
                    sigBadge: p15Item.statusLabel,
                    buffHits: buff15,
                    buffMax: 1,
                    buffState: p15Item.status,
                  },
                ];

                return (
                  <div className="glass-card opt-section-card crypto-ai-card">
                    <div className="opt-section-head" style={{ marginBottom: 10 }}>
                      <div className="opt-section-title">
                        <span className="opt-section-bar" style={{ background: viewBadge.color }} />
                        <span>{symbol} 三周期叠 Buff{isWatchReplay ? '（最新实时）' : ''}</span>
                        <span
                          className={`crypto-buff-count-pill is-${stackedBuffCount === totalBuffSlots ? 'pass' : stackedBuffCount > 0 ? 'watch' : 'miss'}`}
                          title="4 项核心条件：4H 位置、4H 顺势、1H 右肩破21、15m 形态破21"
                        >
                          已叠 {stackedBuffCount}/{totalBuffSlots}
                        </span>
                        <span
                          className="crypto-ai-pill"
                          style={{ background: viewBadge.bg, color: viewBadge.color }}
                        >
                          {tierLabel}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {chipBtn(buffTab === 'AUTO', () => setBuffTab('AUTO'), '自动', 'v-auto')}
                        {chipBtn(buffTab === 'LONG', () => setBuffTab('LONG'), '做多', 'v-long')}
                        {chipBtn(buffTab === 'SHORT', () => setBuffTab('SHORT'), '做空', 'v-short')}
                      </div>
                    </div>

                    <div className="crypto-buff-matrix" aria-label="三周期叠 Buff 合并视图">
                      <div className="cbm-head" aria-hidden="true">
                        <span>窗口</span>
                        <span>位置</span>
                        <span>信号</span>
                        <span className="cbm-col-buff">叠 Buff</span>
                      </div>
                      {unifiedRows.map((row) => (
                        <div key={row.tf} className={`cbm-row is-${row.buffState}`}>
                          <div className="cbm-tf-cell">
                            <span className={`cbm-tf-tag ${row.tfCls}`}>{row.tf}</span>
                            <span className={`cbm-buff-pill cbm-mobile-only is-${row.buffState}`}>
                              {row.buffHits}/{row.buffMax} Buff
                            </span>
                          </div>
                          <div className="cbm-cell cbm-pos">
                            <span className="cbm-k">位置</span>
                            <span className={`cbm-v${row.posStatus === 'pass' ? ' is-hit' : ''}`}>{row.posText}</span>
                            {row.posBadge && (
                              <span className={`cb-pill is-${row.posStatus}`}>{row.posBadge}</span>
                            )}
                          </div>
                          <div className="cbm-cell cbm-sig">
                            <span className="cbm-k">信号</span>
                            <span className={`cbm-v${row.sigStatus === 'pass' ? ' is-hit' : ''}`}>{row.sigText}</span>
                            {row.sigBadge && (
                              <span className={`cb-pill is-${row.sigStatus}`}>{row.sigBadge}</span>
                            )}
                          </div>
                          <div className="cbm-buff-cell">
                            <span className={`cbm-buff-pill is-${row.buffState}`}>
                              {row.buffHits}/{row.buffMax}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className={`crypto-buff-summary is-${orderItem.status}`}>
                      <span className={`cb-pill is-${orderItem.status}`}>{orderItem.statusLabel}</span>
                      <span className="cbs-text">{orderItem.detail}</span>
                      {isTieredView && (
                        <span className="cw-source-tag" title="叠 Buff 与开单状态始终按生产 v10 口径判定，不受上方三级对照视图影响">
                          v10 口径
                        </span>
                      )}
                    </div>

                    <div className="crypto-tier-inline" style={{ marginTop: 8 }}>
                      <span>截至 {setup.closeTs > 0 ? formatCrosshairTime(setup.closeTs).slice(5, 16) : '—'} · 15m 收盘快照</span>
                      {candidate && <span>空间 {candidate.structRr2.toFixed(2)}R · 右脚 {pct(candidate.matched.p2Shortfall * 100)}</span>}
                      {candidate && <span>去重 {setup.comparison.hits}/3 · {setup.comparison.grade}</span>}
                      {candidate && <span>{[setup.comparison.divergence && '背离', setup.comparison.extreme && '极值', setup.comparison.confluence && '均线或影线'].filter(Boolean).join(' · ') || '无附加证据'}</span>}
                      <span>仅核对技术条件，实际批次以存档为准。</span>
                    </div>
                  </div>
                );
              })()}

              {/* 右卡：分批进场（A25 / B25 / C50）& 固定 1.5R / 2.0R 止盈止损 */}
              <div className="glass-card opt-section-card crypto-ai-card">
                <div className="opt-section-head" style={{ marginBottom: 10 }}>
                  <div className="opt-section-title">
                    <span className="opt-section-bar" style={{ background: activePlan.side === 'SHORT' ? '#f87171' : '#3dd68c' }} />
                    <span>分批模拟（A25 / B25 / C50）{isWatchReplay ? '（最新实时）' : ''}</span>
                    <span className="crypto-ai-pill" style={{ background: 'rgba(148,163,184,0.12)', color: 'var(--dim)' }}>
                      {activePlan.side === 'SHORT' ? '空单' : '多单'}
                    </span>
                  </div>
                  <div className="crypto-sizer-controls">
                    <label className="crypto-equity-input">
                      <span>本金</span>
                      <input
                        type="number"
                        min="50"
                        step="100"
                        value={accountEquity}
                        onChange={(e) => updateEquity(e.target.value)}
                      />
                      <span>U</span>
                    </label>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      {chipBtn(stopTier === 'PRIMARY', () => setStopTier('PRIMARY'), '主档SL', 'sl-pri')}
                      {chipBtn(stopTier === 'WIDE', () => setStopTier('WIDE'), '宽档', 'sl-wide')}
                    </div>
                  </div>
                </div>
                {stopTier === 'WIDE' && <div className="crypto-tier-inline">
                  宽档仅预览止损和目标价。止损距离已改变，不沿用主档风险与仓位。
                </div>}
                <div className="crypto-tf-summary-wrap">
                  <table className="crypto-tf-summary-table">
                    <thead>
                      <tr><th>批次</th><th>触发条件</th><th>状态</th><th className="num">风险</th><th className="num">仓位</th></tr>
                    </thead>
                    <tbody>
                      {batchRows.map((b) => (
                        <tr key={b.tag}>
                          <td className="tf">{b.tag} {Math.round(b.w * 100)}%</td>
                          <td>{b.cond}</td>
                          <td className={b.hit ? 'hit' : ''}>{b.hit ? '满足' : '等待'}</td>
                          <td className="num">{batchRiskPct > 0 ? `${(totalRiskU * b.w).toFixed(1)}U` : '—'}</td>
                          <td className="num">{batchRiskPct > 0 ? `${Math.round(totalNotionalU * b.w).toLocaleString('en-US')}U` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {shadow != null && (
                  <div className="crypto-tier-inline" style={{ margin: '8px 0' }}>
                    <span>首批对照试算 · {shadow < 0.25 ? '逆势或未通过 1H EMA21' : '顺势且通过 1H EMA21'}</span>
                    <span>A 批 {shadow * 100}% · 风险 {(totalRiskU * shadow).toFixed(2)}U · 正式规则仍为 25%</span>
                  </div>
                )}
                <div className="crypto-plan-strip">
                  <div><span>SL</span><b style={{ color: '#f87171' }}>{px(activeStopPrice)}</b><small>-{sizing.riskDistPct.toFixed(2)}%</small></div>
                  <div><span>T1</span><b style={{ color: '#2dd4bf' }}>{px(fixedT1Price)}</b><small>固定 1.50R · 平半推保本</small></div>
                  <div><span>T2</span><b style={{ color: '#3dd68c' }}>{px(fixedT2Price)}</b><small>固定 2.00R · 全平</small></div>
                </div>
              </div>
            </div>
          </>
        );
      })()}
      </div>
      </div>

      {!mobileMode && lowerDeckNode && (
        <div className="glass-card crypto-lower-deck">
          {lowerDeckNode}
        </div>
      )}

      <CryptoAlertSheet
        open={alertSheetOpen}
        apiBase={getApiBase()}
        onClose={() => setAlertSheetOpen(false)}
        onStatusChange={(next) => setNotifyStatus((prev) => ({ ...(prev || {}), ...next }))}
      />
    </div>
  );
}
