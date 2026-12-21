import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  createSeriesMarkers,
  ColorType,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';
import {
  CORE_CRYPTO_WATCHLIST,
  CRYPTO_TIMEFRAMES,
  analyzeMultiTimeframe,
  formatCryptoPrice,
  pricePrecision,
} from './cryptoQuant.js';

const DEFAULT_CLOUD_URL = 'https://wheel-data.vercel.app';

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

async function fetchCryptoKlines(symbol, intervals = ['4h', '1h', '15m', '5m'], refresh = false) {
  const base = getApiBase();
  const q = new URLSearchParams({
    symbol: String(symbol || 'ETH').toUpperCase(),
    intervals: intervals.join(','),
    limit: '260',
  });
  if (refresh) q.set('refresh', '1');
  const res = await fetch(`${base}/api/crypto-klines?${q.toString()}`, {
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.timeframes) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function mapLineStyle(style) {
  if (style === 'solid') return LineStyle.Solid;
  if (style === 'dotted') return LineStyle.Dotted;
  return LineStyle.Dashed;
}

export default function CryptoKlinePanel({ active = true, theme = 'dark' }) {
  const [symbol, setSymbol] = useState('ETH');
  const [customInput, setCustomInput] = useState('');
  const [watchlist, setWatchlist] = useState(CORE_CRYPTO_WATCHLIST);
  const [timeframe, setTimeframe] = useState('1h'); // 4h | 1h | 15m | 5m
  const [dataMap, setDataMap] = useState({}); // { [sym]: { price, change24hPct, source, timeframes, fetchedAt } }
  const [loadingSym, setLoadingSym] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [error, setError] = useState('');

  // 图表叠加层开关
  const [showEma, setShowEma] = useState(true);
  const [show4hLevels, setShow4hLevels] = useState(true);
  const [show1hLevels, setShow1hLevels] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [showOsc, setShowOsc] = useState(true);
  const [buffTab, setBuffTab] = useState('AUTO'); // AUTO | LONG | SHORT

  // 十字线悬浮读数
  const [hoverInfo, setHoverInfo] = useState(null);

  const chartHostRef = useRef(null);
  const chartApiRef = useRef(null);
  const autoLoadedRef = useRef(false);

  const loadSymbol = useCallback(async (sym, refresh = false) => {
    const clean = String(sym || 'ETH').trim().toUpperCase().replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    setSymbol(clean);
    setError('');
    setLoadingSym(clean);
    try {
      const payload = await fetchCryptoKlines(clean, ['4h', '1h', '15m', '5m'], refresh);
      setDataMap((prev) => ({ ...prev, [clean]: payload }));
    } catch (e) {
      setError(`${clean} K 线加载失败：${e.message}`);
    } finally {
      setLoadingSym('');
    }
  }, []);

  // 首次进入自动拉取默认标的（ETH）
  useEffect(() => {
    if (!active || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    loadSymbol('ETH', false);
  }, [active, loadSymbol]);

  // 一键并发扫描全部 7 个核心标的（4H + 1H + 15m 叠 Buff 雷达）
  const scanAllWatchlist = async () => {
    if (scanLoading) return;
    setScanLoading(true);
    setError('');
    const syms = watchlist.map((w) => w.symbol);
    const next = { ...dataMap };
    const batchSize = 4;
    for (let i = 0; i < syms.length; i += batchSize) {
      const batch = syms.slice(i, i + batchSize);
      const settled = await Promise.allSettled(
        batch.map((s) => fetchCryptoKlines(s, s === symbol ? ['4h', '1h', '15m', '5m'] : ['4h', '1h', '15m'], false))
      );
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          const s = batch[idx];
          const prevTf = next[s]?.timeframes || {};
          next[s] = {
            ...res.value,
            timeframes: { ...prevTf, ...res.value.timeframes },
          };
        }
      });
    }
    setDataMap(next);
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

  // 计算已加载币种的多周期 Buff 汇总（用于顶部标的卡片亮灯）
  const analysisMap = useMemo(() => {
    const out = {};
    Object.entries(dataMap).forEach(([sym, payload]) => {
      if (payload?.timeframes) {
        const analyzed = analyzeMultiTimeframe(payload.timeframes, sym);
        if (analyzed) out[sym] = analyzed;
      }
    });
    return out;
  }, [dataMap]);

  const activePayload = dataMap[symbol] || null;
  const activeAnalysis = analysisMap[symbol] || null;
  const activeTfObj = activeAnalysis?.tf?.[timeframe] || null;

  // 若切换到 5m 时还没拉过 5m（例如从扫描列表点进来），自动补拉
  useEffect(() => {
    if (!active || !symbol) return;
    const hasTf = Boolean(dataMap[symbol]?.timeframes?.[timeframe]?.length);
    if (!hasTf && !loadingSym && dataMap[symbol]) {
      loadSymbol(symbol, false);
    }
  }, [active, symbol, timeframe, dataMap, loadingSym, loadSymbol]);

  // ── 渲染 TradingView Lightweight Charts (v5 多窗格原生联动) ──
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || !active || !activeTfObj?.candles?.length) return undefined;

    const isLight = theme === 'light';
    const bgColor = isLight ? '#ffffff' : '#0b111d';
    const textColor = isLight ? '#475569' : '#94a3b8';
    const gridColor = isLight ? 'rgba(148,163,184,0.16)' : 'rgba(148,163,184,0.08)';
    const borderColor = isLight ? '#e2e8f0' : 'rgba(148,163,184,0.18)';

    const chartHeight = showOsc ? 520 : 410;
    const chart = createChart(host, {
      width: host.clientWidth || 760,
      height: chartHeight,
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor,
        fontFamily: "'IBM Plex Mono', ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(245,183,49,0.45)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(245,183,49,0.45)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        barSpacing: timeframe === '4h' ? 9 : timeframe === '1h' ? 8 : 7,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
    });
    chartApiRef.current = chart;

    const pf = pricePrecision(activeTfObj.spot);
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      priceFormat: { type: 'price', precision: pf.precision, minMove: pf.minMove },
    }, 0);

    candleSeries.setData(activeTfObj.candles);

    // EMA 21 / 55 / 200 曲线
    const ema21Map = new Map(activeTfObj.ema21.map((x) => [x.time, x.value]));
    const ema55Map = new Map(activeTfObj.ema55.map((x) => [x.time, x.value]));
    const ema200Map = new Map(activeTfObj.ema200.map((x) => [x.time, x.value]));
    const oscMap = new Map(activeTfObj.osc.map((x) => [x.time, x]));

    if (showEma) {
      if (activeTfObj.ema21.length) {
        const s21 = chart.addSeries(LineSeries, {
          color: '#f5b731',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
          title: 'EMA21',
        }, 0);
        s21.setData(activeTfObj.ema21);
      }
      if (activeTfObj.ema55.length) {
        const s55 = chart.addSeries(LineSeries, {
          color: '#3dd68c',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: false,
          title: 'EMA55',
        }, 0);
        s55.setData(activeTfObj.ema55);
      }
      if (activeTfObj.ema200.length) {
        const s200 = chart.addSeries(LineSeries, {
          color: '#38bdf8',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
          title: 'EMA200',
        }, 0);
        s200.setData(activeTfObj.ema200);
      }
    }

    // 4H / 1H 关键位置水平线（切 15m / 5m 也能保留 4H & 1H 防线）
    const levelsToDraw = (activeAnalysis?.overlayLevels || []).filter((lv) => {
      if (lv.tf === '4H' && !show4hLevels) return false;
      if (lv.tf === '1H' && !show1hLevels) return false;
      // 在 4H 本身看 EMA21/200 时已经画了曲线，避免重复水平线杂乱；切到 1H/15m/5m 时显示 4H EMA 投影线！
      if (timeframe === '4h' && showEma && (lv.id === '4h-ema21' || lv.id === '4h-ema200')) return false;
      if (timeframe === '1h' && showEma && lv.id === '1h-ema21') return false;
      return true;
    });

    levelsToDraw.forEach((lv) => {
      candleSeries.createPriceLine({
        price: lv.price,
        color: lv.color,
        lineWidth: lv.lineWidth,
        lineStyle: mapLineStyle(lv.style),
        axisLabelVisible: true,
        title: lv.label,
      });
    });

    // K 线信号与高低点标注
    if (showMarkers) {
      const markers = activeAnalysis?.markersByTf?.[timeframe] || [];
      if (markers.length) {
        createSeriesMarkers(candleSeries, markers);
      }
    }

    // 副图超买/超卖通道（Pane 1，与主图严格共享时间轴，支持同步缩放拖拽）
    if (showOsc && activeTfObj.osc?.length) {
      const oscHist = chart.addSeries(HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: 'price', precision: 0, minMove: 1 },
      }, 1);
      oscHist.setData(
        activeTfObj.osc.map((pt) => ({
          time: pt.time,
          value: pt.oversold || pt.overbought ? pt.value : 0,
          color: pt.oversold ? 'rgba(61, 214, 140, 0.72)' : pt.overbought ? 'rgba(239, 83, 80, 0.72)' : 'rgba(0,0,0,0)',
        }))
      );

      const oscLine = chart.addSeries(LineSeries, {
        color: isLight ? '#475569' : '#94a3b8',
        lineWidth: 1.5,
        priceLineVisible: false,
        lastValueVisible: true,
        title: '超买超卖',
      }, 1);
      oscLine.setData(activeTfObj.osc.map((pt) => ({ time: pt.time, value: pt.value })));

      oscLine.createPriceLine({ price: 35, color: 'rgba(239,83,80,0.45)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '超买' });
      oscLine.createPriceLine({ price: 0, color: 'rgba(148,163,184,0.22)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
      oscLine.createPriceLine({ price: -35, color: 'rgba(61,214,140,0.45)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '超卖' });

      const panes = chart.panes?.();
      if (panes && panes[1]?.setHeight) {
        panes[1].setHeight(125);
      }
    }

    // 默认展示最近 95 根 K 线，留右侧呼吸空间，同时用户可自由拖拽查看更多历史
    const total = activeTfObj.candles.length;
    if (total > 95) {
      chart.timeScale().setVisibleLogicalRange({ from: total - 95, to: total + 8 });
    } else {
      chart.timeScale().fitContent();
    }

    // 十字线悬浮回调
    const latestCandle = activeTfObj.candles[total - 1];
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
        ema55: ema55Map.get(t) ?? null,
        ema200: ema200Map.get(t) ?? null,
        rsi: o?.rsi ?? null,
        osc: o?.value ?? null,
      };
    };
    setHoverInfo(buildLegend(latestCandle));

    chart.subscribeCrosshairMove((param) => {
      if (!param?.time) {
        setHoverInfo(buildLegend(latestCandle));
        return;
      }
      const bar = param.seriesData?.get(candleSeries);
      if (bar && bar.close != null) {
        setHoverInfo(buildLegend({ ...bar, time: param.time }));
      }
    });

    // 自适应容器宽度
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width;
        if (w && w > 120) chart.applyOptions({ width: Math.floor(w) });
      });
      ro.observe(host);
    }

    return () => {
      if (ro) ro.disconnect();
      chartApiRef.current = null;
      chart.remove();
    };
  }, [active, symbol, timeframe, activeTfObj, activeAnalysis, theme, showEma, show4hLevels, show1hLevels, showMarkers, showOsc]);

  const zoomChart = (factor) => {
    const chart = chartApiRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const nextSpan = Math.max(18, Math.min(280, span * factor));
    const right = range.to;
    chart.timeScale().setVisibleLogicalRange({ from: right - nextSpan, to: right });
  };

  const resetChartView = () => {
    const chart = chartApiRef.current;
    const total = activeTfObj?.candles?.length || 0;
    if (!chart || !total) return;
    if (total > 95) chart.timeScale().setVisibleLogicalRange({ from: total - 95, to: total + 8 });
    else chart.timeScale().fitContent();
  };

  const displayBuffSide = buffTab === 'AUTO'
    ? (activeAnalysis?.bias === 'SHORT' ? 'SHORT' : 'LONG')
    : buffTab;
  const activeBuffList = displayBuffSide === 'SHORT'
    ? (activeAnalysis?.shortBuffs || [])
    : (activeAnalysis?.longBuffs || []);

  const toneColor = (tone) => {
    if (tone === 'profit') return '#3dd68c';
    if (tone === 'teal') return '#2dd4bf';
    if (tone === 'loss') return '#f87171';
    if (tone === 'amber') return '#f5b731';
    return 'var(--dim)';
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

  return (
    <div className="market-account-shell crypto-shell">
      {/* 顶部 Hero */}
      <div className="market-account-hero">
        <div>
          <div className="cnopt-kicker">CRYPTO · MULTI-TIMEFRAME K-LINE &amp; BUFF RADAR</div>
          <h2>虚拟币多周期 K 线看板</h2>
          <p>4H 定位置/极值/影线 · 1H 看右侧结构与空间 · 15m 双底/双顶上 EMA21 精准触发；主图自动投影 4H 与 1H 关键防线，支持自由拖拽缩放。</p>
        </div>
        <div className="market-account-hero-side">
          <div className="market-account-hero-badges">
            <span>4H · 1H · 15m · 5m</span>
            <span>EMA21 / EMA200</span>
            <span>多窗口叠 Buff</span>
          </div>
        </div>
      </div>

      {/* 顶部操作条 + 核心 7 币种雷达栏 */}
      <div className="glass-card crypto-watchlist-card">
        <div className="crypto-watchlist-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>核心 4H 尊重标的池</strong>
            <span style={{ fontSize: 11, color: 'var(--faint)' }}>点击切换 K 线 · 支持添加任意永续/现货币种</span>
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
              {scanLoading ? '扫描 7 币种中…' : '⚡ 一键扫描叠 Buff'}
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
          </div>
        </div>

        <div className="crypto-watchlist-grid">
          {watchlist.map((item) => {
            const payload = dataMap[item.symbol];
            const an = analysisMap[item.symbol];
            const isSel = symbol === item.symbol;
            const chg = payload?.change24hPct;
            const buffBadge = an
              ? (an.bias === 'LONG'
                ? { text: `多 ${an.longCount}/7${an.longCount >= 5 ? ' 🔥' : ''}`, bg: 'rgba(61,214,140,0.16)', color: '#3dd68c' }
                : an.bias === 'SHORT'
                  ? { text: `空 ${an.shortCount}/7${an.shortCount >= 5 ? ' ❄️' : ''}`, bg: 'rgba(248,113,113,0.16)', color: '#f87171' }
                  : { text: `多${an.longCount} / 空${an.shortCount}`, bg: 'rgba(148,163,184,0.12)', color: 'var(--dim)' })
              : null;
            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => (dataMap[item.symbol] ? setSymbol(item.symbol) : loadSymbol(item.symbol, false))}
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

      {error && (
        <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(248,113,113,0.12)', border: '1px solid rgba(248,113,113,0.35)', color: '#f87171', fontSize: 12 }}>
          {error}
        </div>
      )}

      {/* 主图卡片：TradingView 交互式 K 线 + 同步超买超卖副图 */}
      <div className="glass-card crypto-chart-card">
        <div className="crypto-chart-toolbar">
          <div className="crypto-tf-tabs">
            {CRYPTO_TIMEFRAMES.map((tf) => (
              <button
                key={tf.key}
                type="button"
                className={`crypto-tf-btn${timeframe === tf.key ? ' active' : ''}`}
                onClick={() => setTimeframe(tf.key)}
              >
                <strong>{tf.short}</strong>
                <span>{tf.role}</span>
              </button>
            ))}
          </div>

          <div className="crypto-overlay-toggles">
            {chipBtn(showEma, () => setShowEma((v) => !v), 'EMA 21/55/200', 'ema')}
            {chipBtn(show4hLevels, () => setShow4hLevels((v) => !v), '4H 关键位', 'lv4h')}
            {chipBtn(show1hLevels, () => setShow1hLevels((v) => !v), '1H 关键位', 'lv1h')}
            {chipBtn(showMarkers, () => setShowMarkers((v) => !v), '形态/影线标注', 'mk')}
            {chipBtn(showOsc, () => setShowOsc((v) => !v), '副图超买超卖', 'osc')}
            <div className="crypto-zoom-group">
              <button type="button" onClick={() => zoomChart(0.72)} title="放大 K 线">＋</button>
              <button type="button" onClick={() => zoomChart(1.38)} title="缩小 K 线">－</button>
              <button type="button" onClick={resetChartView} title="重置视野">⟲</button>
            </div>
          </div>
        </div>

        {/* 悬浮 OHLCV + EMA + RSI 实时图例 */}
        <div className="crypto-legend-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14, color: 'var(--ink)' }}>{symbol} / USDT</strong>
            <span className="crypto-tf-pill">{timeframe.toUpperCase()}</span>
            {hoverInfo && (
              <span className="crypto-ohlc-row">
                <span>开 <b>{formatCryptoPrice(hoverInfo.open, symbol)}</b></span>
                <span>高 <b>{formatCryptoPrice(hoverInfo.high, symbol)}</b></span>
                <span>低 <b>{formatCryptoPrice(hoverInfo.low, symbol)}</b></span>
                <span>收 <b style={{ color: hoverInfo.chg >= 0 ? '#3dd68c' : '#f87171' }}>{formatCryptoPrice(hoverInfo.close, symbol)} ({hoverInfo.chg >= 0 ? '+' : ''}{hoverInfo.chg.toFixed(2)}%)</b></span>
                {hoverInfo.ema21 != null && <span style={{ color: '#f5b731' }}>EMA21 {formatCryptoPrice(hoverInfo.ema21, symbol)}</span>}
                {hoverInfo.ema55 != null && <span style={{ color: '#3dd68c' }}>EMA55 {formatCryptoPrice(hoverInfo.ema55, symbol)}</span>}
                {hoverInfo.ema200 != null && <span style={{ color: '#38bdf8' }}>EMA200 {formatCryptoPrice(hoverInfo.ema200, symbol)}</span>}
                {hoverInfo.rsi != null && (
                  <span style={{ color: hoverInfo.rsi <= 35 ? '#3dd68c' : hoverInfo.rsi >= 65 ? '#f87171' : 'var(--dim)' }}>
                    RSI(14) {hoverInfo.rsi}
                  </span>
                )}
              </span>
            )}
          </div>
          <span style={{ fontSize: 11, color: 'var(--faint)' }}>
            {activePayload?.source ? `${activePayload.source} · 滚轮缩放 / 拖拽平移` : '拖拽平移 · 滚轮缩放'}
          </span>
        </div>

        <div className="crypto-chart-stage" style={{ minHeight: showOsc ? 520 : 410 }}>
          {!activeTfObj?.candles?.length ? (
            <div className="crypto-chart-empty">
              {loadingSym === symbol ? `正在拉取 ${symbol} 多周期实时 K 线（4H / 1H / 15m / 5m）…` : `点击上方币种加载 ${symbol} 交互式 K 线`}
            </div>
          ) : (
            <div ref={chartHostRef} style={{ width: '100%', height: showOsc ? 520 : 410 }} />
          )}
        </div>
      </div>

      {/* 下方：多窗口「叠 Buff」分析 + 4H/1H 关键位置防线 + 交易计划参考 */}
      {activeAnalysis && (
        <div className="crypto-analysis-grid">
          {/* 左卡：多周期叠 Buff 清单 */}
          <div className="glass-card opt-section-card">
            <div className="opt-section-head">
              <div>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: toneColor(activeAnalysis.tone) }} />
                  <span>{symbol} 多窗口叠 Buff 诊断</span>
                  <span className="opt-section-tag" style={{ color: toneColor(activeAnalysis.tone), borderColor: `${toneColor(activeAnalysis.tone)}44` }}>
                    {activeAnalysis.verdict}
                  </span>
                </div>
                <div className="opt-section-desc">
                  规则：4H 看超买超卖/前低前高/长影线定方向 → 1H 看右侧结构走高与高低点空间 → 15m 看双底/双顶二测不破上 EMA21 早进优化盈亏比。
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
              {chipBtn(displayBuffSide === 'LONG', () => setBuffTab('LONG'), `📈 做多 Buff (${activeAnalysis.longCount}/7)`, 'b-long')}
              {chipBtn(displayBuffSide === 'SHORT', () => setBuffTab('SHORT'), `📉 做空 Buff (${activeAnalysis.shortCount}/7)`, 'b-short')}
            </div>

            <div className="crypto-buff-list">
              {activeBuffList.map((b) => (
                <div key={b.id} className={`crypto-buff-item${b.hit ? ' hit' : ''}`}>
                  <div className="crypto-buff-left">
                    <span className={`crypto-buff-tf tf-${b.tf.toLowerCase()}`}>{b.tf}</span>
                    <div>
                      <div className="crypto-buff-title">
                        <span>{b.hit ? '✅' : '○'}</span>
                        <span>{b.title}</span>
                      </div>
                      <div className="crypto-buff-detail">{b.detail}</div>
                    </div>
                  </div>
                  <span className={`crypto-buff-status${b.hit ? ' hit' : ''}`}>
                    {b.hit ? '已叠加' : '待确认'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 右卡：4H / 1H 关键位置防线 + 交易计划盈亏比 */}
          <div className="crypto-right-col">
            <div className="glass-card opt-section-card">
              <div className="opt-section-head" style={{ marginBottom: 14 }}>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: '#f5b731' }} />
                  <span>4H &amp; 1H 关键位置（自动投影至主图）</span>
                </div>
              </div>
              <div className="crypto-levels-table">
                {activeAnalysis.overlayLevels.map((lv) => {
                  const above = lv.price >= activeAnalysis.spot;
                  return (
                    <div key={lv.id} className="crypto-level-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="crypto-level-swatch" style={{ background: lv.color }} />
                        <span className={`crypto-buff-tf tf-${lv.tf.toLowerCase()}`}>{lv.tf}</span>
                        <span style={{ fontSize: 12.5, color: 'var(--ink)', fontWeight: 500 }}>{lv.label}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: "'IBM Plex Mono', monospace" }}>
                        <strong style={{ fontSize: 13, color: 'var(--ink)' }}>{formatCryptoPrice(lv.price, symbol)}</strong>
                        <span style={{ fontSize: 11.5, minWidth: 56, textAlign: 'right', color: above ? '#f87171' : '#3dd68c' }}>
                          {lv.distPct >= 0 ? '+' : ''}{lv.distPct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="glass-card opt-section-card">
              <div className="opt-section-head" style={{ marginBottom: 12 }}>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: activeAnalysis.tradePlan.side === 'SHORT' ? '#f87171' : '#3dd68c' }} />
                  <span>右侧交易空间测算（{activeAnalysis.tradePlan.side === 'SHORT' ? '偏空视角' : '偏多视角'}）</span>
                </div>
              </div>
              <div className="opt-strat-metrics" style={{ marginBottom: 12 }}>
                <div className="opt-strat-metric">
                  <span>参考现价</span>
                  <strong>{formatCryptoPrice(activeAnalysis.tradePlan.entry, symbol)}</strong>
                </div>
                <div className="opt-strat-metric">
                  <span>结构止损位</span>
                  <strong style={{ color: '#f87171' }}>
                    {formatCryptoPrice(activeAnalysis.tradePlan.stopLoss, symbol)} (-{activeAnalysis.tradePlan.riskPct.toFixed(2)}%)
                  </strong>
                </div>
                <div className="opt-strat-metric">
                  <span>第一目标 (T1)</span>
                  <strong style={{ color: '#2dd4bf' }}>
                    {formatCryptoPrice(activeAnalysis.tradePlan.target1, symbol)} · R:R {activeAnalysis.tradePlan.rr1.toFixed(2)}
                  </strong>
                </div>
                <div className="opt-strat-metric">
                  <span>第二目标 (T2)</span>
                  <strong style={{ color: '#3dd68c' }}>
                    {formatCryptoPrice(activeAnalysis.tradePlan.target2, symbol)} · R:R {activeAnalysis.tradePlan.rr2.toFixed(2)}
                  </strong>
                </div>
              </div>
              <div className="opt-card-note">
                💡 执行纪律：优先等待 <strong>4H</strong> 触及关键支撑/压力并伴随极值或长影线，再在 <strong>1H</strong> 右侧结构确认时切 <strong>15m</strong> 寻找双底/双顶二测不破 + 站上/跌破 EMA21 入场，止损紧贴二测结构极值以放大 R:R。
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
