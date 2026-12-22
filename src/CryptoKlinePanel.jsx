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

async function fetchCryptoKlines(symbol, intervals = ['4h', '1h', '15m', '5m'], refresh = false, limit = 800) {
  const base = getApiBase();
  const q = new URLSearchParams({
    symbol: String(symbol || 'BTC').toUpperCase(),
    intervals: intervals.join(','),
    limit: String(limit),
  });
  if (refresh) q.set('refresh', '1');
  const res = await fetch(`${base}/api/crypto-klines?${q.toString()}`, {
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.timeframes) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

export default function CryptoKlinePanel({ active = true, theme = 'dark' }) {
  const [symbol, setSymbol] = useState('BTC');
  const [customInput, setCustomInput] = useState('');
  const [watchlist, setWatchlist] = useState(CORE_CRYPTO_WATCHLIST);
  const [timeframe, setTimeframe] = useState('1h'); // 4h | 1h | 15m | 5m
  const [dataMap, setDataMap] = useState({}); // { [sym]: { price, change24hPct, source, timeframes, fetchedAt } }
  const [loadingSym, setLoadingSym] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [error, setError] = useState('');

  // 图表叠加层开关（简洁模式）
  const [showEma, setShowEma] = useState(true);
  const [showPivots, setShowPivots] = useState(true);
  const [showStructure, setShowStructure] = useState(true);
  const [showOsc, setShowOsc] = useState(true);
  const [autoFitY, setAutoFitY] = useState(true);
  const [buffTab, setBuffTab] = useState('AUTO'); // AUTO | LONG | SHORT

  // 十字线悬浮读数
  const [hoverInfo, setHoverInfo] = useState(null);

  const chartHostRef = useRef(null);
  const chartApiRef = useRef(null);
  const candleSeriesRef = useRef(null);
  const displayCountRef = useRef(0);
  const autoFitYRef = useRef(true);
  const autoLoadedRef = useRef(false);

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

  const loadSymbol = useCallback(async (sym, refresh = false) => {
    const clean = String(sym || 'BTC').trim().toUpperCase().replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '');
    if (!clean) return;
    setSymbol(clean);
    setError('');
    setLoadingSym(clean);
    try {
      const payload = await fetchCryptoKlines(clean, ['4h', '1h', '15m', '5m'], refresh, 800);
      setDataMap((prev) => ({ ...prev, [clean]: { ...payload, _deepLoaded: true } }));
    } catch (e) {
      setError(`${clean} K 线加载失败：${e.message}`);
    } finally {
      setLoadingSym('');
    }
  }, []);

  // 首次进入自动拉取默认标的（BTC）
  useEffect(() => {
    if (!active || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    loadSymbol('BTC', false);
  }, [active, loadSymbol]);

  // 一键并发扫描全部 7 个核心标的（4H + 1H + 15m 叠 Buff 雷达；非当前主商标的用 300 根加速扫描）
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
        batch.map((s) => {
          const isCur = s === symbol;
          return fetchCryptoKlines(s, isCur ? ['4h', '1h', '15m', '5m'] : ['4h', '1h', '15m'], false, isCur ? 800 : 300);
        })
      );
      settled.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          const s = batch[idx];
          const prevTf = next[s]?.timeframes || {};
          const mergedTf = { ...prevTf };
          Object.entries(res.value.timeframes || {}).forEach(([k, arr]) => {
            if (!mergedTf[k]?.length || (arr?.length || 0) >= mergedTf[k].length) {
              mergedTf[k] = arr;
            }
          });
          next[s] = {
            ...res.value,
            timeframes: mergedTf,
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

  // 若切换到 5m 时还没拉过 5m，或从扫描列表切进来只有 300 根浅历史，自动补拉完整 800 根（确保 EMA200 长回溯贯通）
  useEffect(() => {
    if (!active || !symbol) return;
    const payload = dataMap[symbol];
    if (!payload || loadingSym) return;
    const hasTf = Boolean(payload.timeframes?.[timeframe]?.length);
    if (!hasTf || !payload._deepLoaded) {
      loadSymbol(symbol, false);
    }
  }, [active, symbol, timeframe, dataMap, loadingSym, loadSymbol]);

  const DEFAULT_VISIBLE_BARS = 170;
  const RIGHT_OFFSET = 16;
  const PIVOT_WINDOW_BARS = 70;
  const ema21Color = theme === 'light' ? '#10b981' : '#6ee7b7'; // 浅绿色
  const ema200Color = theme === 'light' ? '#dc2626' : '#f85e5e'; // 鲜明红色

  // ── 渲染 TradingView Lightweight Charts (v5 多窗格原生联动 · 极简清晰全景版) ──
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host || !active || !activeTfObj?.candles?.length) return undefined;

    const isLight = theme === 'light';
    const bgColor = isLight ? '#ffffff' : '#0b111d';
    const textColor = isLight ? '#475569' : '#94a3b8';
    const gridColor = isLight ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.06)';
    const borderColor = isLight ? '#e2e8f0' : 'rgba(148,163,184,0.16)';

    const chartHeight = showOsc ? 630 : 500;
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
        vertLine: { color: 'rgba(148,163,184,0.45)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(148,163,184,0.45)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor,
        autoScale: true,
        scaleMargins: { top: 0.11, bottom: 0.11 },
      },
      timeScale: {
        borderColor,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: RIGHT_OFFSET,
        barSpacing: 6.5,
        minBarSpacing: 2.5,
        fixLeftEdge: true,
      },
      handleScroll: {
        mouseWheel: false, // 禁用滚轮防误触，上下滑页面更顺手
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true }, // 仅支持右侧价格轴/底部时间轴按住拖动缩放
        axisDoubleClickReset: { time: true, price: true },
        mouseWheel: false, // 禁用滚轮缩放防误触
        pinch: true,
      },
    });
    chartApiRef.current = chart;

    const rawCandles = activeTfObj.candles;
    // 前 200 根仅用于预热 EMA200；当总根数充足时从 EMA200 起点开始展示，确保往前拖到底 EMA200 始终连续不断档（满 600 根历史）
    const canTrimWarmup = rawCandles.length >= 360 && activeTfObj.ema200?.length >= 160;
    const displayStartTime = canTrimWarmup ? activeTfObj.ema200[0].time : rawCandles[0].time;
    const candles = canTrimWarmup ? rawCandles.filter((c) => c.time >= displayStartTime) : rawCandles;
    const total = candles.length;
    displayCountRef.current = total;
    const latestCandle = candles[total - 1];
    const pivotWindow = candles.slice(-PIVOT_WINDOW_BARS);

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
      priceFormat: { type: 'price', precision: pf.precision, minMove: pf.minMove },
    }, 0);
    candleSeriesRef.current = candleSeries;

    candleSeries.setData(candles);

    const ema21Map = new Map(displayEma21.map((x) => [x.time, x.value]));
    const ema200Map = new Map(displayEma200.map((x) => [x.time, x.value]));
    const oscMap = new Map(displayOsc.map((x) => [x.time, x]));

    // 仅保留 EMA21（浅绿）与 EMA200（浅红）；均不参与纵轴自适应缩放（等价 TradingView「仅缩放价格图表」），彻底避免 K 线上下被挤压！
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

    // 收集所有主图标注（按时间去重合并，防止文字重叠）
    const markers = [];
    const markerByKey = new Map(); // key = `${time}:${position}`
    const upsertMarker = (m) => {
      if (!m?.time || m.time < displayStartTime) return;
      const key = `${m.time}:${m.position}`;
      const existing = markerByKey.get(key);
      if (existing) {
        if (!existing.text.includes(m.text)) {
          existing.text = `${m.text} · ${existing.text}`;
        }
        if (m.priority && (!existing.priority || m.priority > existing.priority)) {
          existing.color = m.color;
          existing.shape = m.shape;
          existing.priority = m.priority;
        }
      } else {
        const copy = { ...m };
        markerByKey.set(key, copy);
        markers.push(copy);
      }
    };

    // 1) 结构高低点（HH / HL / LH / LL）折线段 + 15m 双底/双顶 W/M 形态线段与颈线
    if (showStructure) {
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

          dedupStruct.forEach((p) => {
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
            });
          });
        }
      }

      // 15m 双底（W底①→颈线→W底②）或 双顶（M顶①→颈线→M顶②）：整张图仅保留最新 1 组活跃有效形态，杜绝多组重叠加干扰
      if (timeframe === '15m' && activeTfObj.pattern15m?.visualPatterns?.length) {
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

        const pat = activeTfObj.pattern15m.visualPatterns[0];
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
              lineWidth: 2.5,
              lineStyle: LineStyle.Solid,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            }, 0);
            patSeries.setData(pts);
          }

          // 颈线水平虚线（从中间波峰/波谷向右延伸至最新 K 线）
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
            upsertMarker({
              time: pat.l1.time,
              position: 'belowBar',
              color: '#2dd4bf',
              shape: 'arrowUp',
              text: 'W底①',
              priority: 3,
            });
            upsertMarker({
              time: pat.l2.time,
              position: 'belowBar',
              color: '#2dd4bf',
              shape: 'arrowUp',
              text: pat.aboveEma21 ? 'W底②·上21' : 'W底②',
              priority: 4,
            });
          } else {
            upsertMarker({
              time: pat.h1.time,
              position: 'aboveBar',
              color: '#fb923c',
              shape: 'arrowDown',
              text: 'M顶①',
              priority: 3,
            });
            upsertMarker({
              time: pat.h2.time,
              position: 'aboveBar',
              color: '#fb923c',
              shape: 'arrowDown',
              text: pat.belowEma21 ? 'M顶②·破21' : 'M顶②',
              priority: 4,
            });
          }
        }
      }
    }

    // 2) 仅在近期结构窗口内标注「前高」「前低」射线（从极值 K 线向右画水平虚线射线，不占用右侧价格轴）
    if (showPivots && pivotWindow.length >= 10) {
      const winStartTime = pivotWindow[0].time;
      const winHighSwings = (activeTfObj.swings?.highs || []).filter((h) => h.time >= winStartTime);
      const winLowSwings = (activeTfObj.swings?.lows || []).filter((l) => l.time >= winStartTime);

      // 当前近期结构最高前高 & 最低前低（无摆动点时回退窗口极值 K 线）
      let pivotHigh = winHighSwings.length
        ? winHighSwings.reduce((best, cur) => (cur.price > best.price ? cur : best), winHighSwings[0])
        : null;
      if (!pivotHigh) {
        const bar = pivotWindow.reduce((best, cur) => (cur.high > best.high ? cur : best), pivotWindow[0]);
        pivotHigh = { time: bar.time, price: bar.high };
      }

      let pivotLow = winLowSwings.length
        ? winLowSwings.reduce((best, cur) => (cur.price < best.price ? cur : best), winLowSwings[0])
        : null;
      if (!pivotLow) {
        const bar = pivotWindow.reduce((best, cur) => (cur.low < best.low ? cur : best), pivotWindow[0]);
        pivotLow = { time: bar.time, price: bar.low };
      }

      const drawRay = (startTime, price, color) => {
        if (!startTime || !Number.isFinite(price) || startTime >= latestCandle.time) return;
        const ray = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          autoscaleInfoProvider: () => null,
        }, 0);
        ray.setData([
          { time: startTime, value: price },
          { time: latestCandle.time, value: price },
        ]);
      };

      drawRay(pivotHigh.time, pivotHigh.price, isLight ? 'rgba(239, 68, 68, 0.42)' : 'rgba(252, 165, 165, 0.40)');
      drawRay(pivotLow.time, pivotLow.price, isLight ? 'rgba(16, 185, 129, 0.42)' : 'rgba(110, 231, 183, 0.40)');

      upsertMarker({
        time: pivotHigh.time,
        position: 'aboveBar',
        color: ema200Color,
        shape: 'arrowDown',
        text: `前高 ${formatCryptoPrice(pivotHigh.price, symbol)}`,
        priority: 2,
      });
      upsertMarker({
        time: pivotLow.time,
        position: 'belowBar',
        color: ema21Color,
        shape: 'arrowUp',
        text: `前低 ${formatCryptoPrice(pivotLow.price, symbol)}`,
        priority: 2,
      });

      // 4H / 1H 仅标最新 1 根显著长影线（距今 6 根内），保持画面清爽
      if (timeframe === '4h' || timeframe === '1h') {
        const recentWick = (activeTfObj.wicks || []).filter((w) => w.barsAgo <= 6).slice(-1)[0];
        if (recentWick && recentWick.time !== pivotHigh.time && recentWick.time !== pivotLow.time) {
          upsertMarker({
            time: recentWick.time,
            position: recentWick.side === 'BULL' ? 'belowBar' : 'aboveBar',
            color: recentWick.side === 'BULL' ? '#2dd4bf' : '#fb923c',
            shape: 'circle',
            text: recentWick.side === 'BULL' ? `下影${recentWick.wickRatio}%` : `上影${recentWick.wickRatio}%`,
            priority: 2,
          });
        }
      }
    }

    if (markers.length) {
      markers.sort((a, b) => a.time - b.time);
      createSeriesMarkers(
        candleSeries,
        markers.map(({ priority: _p, ...m }) => m)
      );
    }

    // 副图超买/超卖通道（Pane 1，与主图严格共享时间轴，主图占 80% 高度确保 K 线高低起伏清晰）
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
        panes[0].setStretchFactor?.(0.8);
        panes[1].setStretchFactor?.(0.2);
        panes[0].priceScale?.('right')?.applyOptions({ autoScale: true, scaleMargins: { top: 0.11, bottom: 0.11 } });
      }
    }

    // 每次进入/切换币种/切换周期自动定位为舒适全景视野（170 根 K 线 + 右侧留白 16 根，且强制纵轴自适应）
    const applyDefaultViewport = () => {
      try {
        candleSeries.priceScale().setAutoScale(true);
        const fromIdx = total > DEFAULT_VISIBLE_BARS ? total - DEFAULT_VISIBLE_BARS : 0;
        chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: total + RIGHT_OFFSET });
      } catch {
        chart.timeScale().fitContent();
      }
    };
    applyDefaultViewport();

    // 往前拖拽/缩放历史 K 线时自动保持纵轴贴合可见 K 线的高低点，杜绝 K 线跑到框外被裁切
    let fitRaf = 0;
    const onVisibleLogicalRangeChange = () => {
      if (!autoFitYRef.current || fitRaf) return;
      fitRaf = requestAnimationFrame(() => {
        fitRaf = 0;
        try {
          const ps = candleSeries.priceScale();
          if (!ps.options().autoScale) {
            ps.setAutoScale(true);
          }
        } catch {
          // chart may already be disposed
        }
      });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);

    // 十字线悬浮回调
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
      if (fitRaf) cancelAnimationFrame(fitRaf);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleLogicalRangeChange);
      if (ro) ro.disconnect();
      candleSeriesRef.current = null;
      chartApiRef.current = null;
      chart.remove();
    };
  }, [active, symbol, timeframe, activeTfObj, theme, showEma, showPivots, showStructure, showOsc, ema21Color, ema200Color]);

  const zoomChart = (factor) => {
    const chart = chartApiRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const maxSpan = Math.max(240, displayCountRef.current || 560);
    const nextSpan = Math.max(25, Math.min(maxSpan, span * factor));
    const right = range.to;
    if (autoFitYRef.current) {
      candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
    }
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, right - nextSpan), to: right });
  };

  const resetChartView = () => {
    const chart = chartApiRef.current;
    const total = displayCountRef.current || activeTfObj?.candles?.length || 0;
    if (!chart || !total) return;
    setAutoFitY(true);
    candleSeriesRef.current?.priceScale?.()?.setAutoScale?.(true);
    const fromIdx = total > DEFAULT_VISIBLE_BARS ? total - DEFAULT_VISIBLE_BARS : 0;
    chart.timeScale().setVisibleLogicalRange({ from: fromIdx, to: total + RIGHT_OFFSET });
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
          <p>4H 定位置与极值影线 · 1H 右侧结构看空间 · 15m 双底/双顶上 EMA21 精准入场；主图仅保留 EMA21/200 与当前窗口前高前低射线，画面清爽不压缩。</p>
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
            {chipBtn(showEma, () => setShowEma((v) => !v), 'EMA21 / 200', 'ema')}
            {chipBtn(showStructure, () => setShowStructure((v) => !v), timeframe === '15m' ? 'HH/HL · 双底双顶' : 'HH/HL 结构线', 'struct')}
            {chipBtn(showPivots, () => setShowPivots((v) => !v), '前高 / 前低射线', 'piv')}
            {chipBtn(showOsc, () => setShowOsc((v) => !v), '副图超买超卖', 'osc')}
            {chipBtn(autoFitY, () => setAutoFitY((v) => !v), '纵轴自适应', 'autofit')}
            <div className="crypto-zoom-group">
              <button type="button" onClick={() => zoomChart(0.72)} title="放大 K 线">＋</button>
              <button type="button" onClick={() => zoomChart(1.38)} title="缩小 K 线">－</button>
              <button type="button" onClick={resetChartView} title="重置视野（170根）">⟲</button>
            </div>
          </div>
        </div>

        {/* 悬浮 OHLCV + EMA21(浅绿) + EMA200(浅红) + RSI 实时图例 */}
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
                {hoverInfo.ema21 != null && <span style={{ color: ema21Color }}>EMA21 {formatCryptoPrice(hoverInfo.ema21, symbol)}</span>}
                {hoverInfo.ema200 != null && <span style={{ color: ema200Color }}>EMA200 {formatCryptoPrice(hoverInfo.ema200, symbol)}</span>}
                {hoverInfo.rsi != null && (
                  <span style={{ color: hoverInfo.rsi <= 35 ? ema21Color : hoverInfo.rsi >= 65 ? ema200Color : 'var(--dim)' }}>
                    RSI(14) {hoverInfo.rsi}
                  </span>
                )}
              </span>
            )}
          </div>
          <span style={{ fontSize: 11, color: 'var(--faint)' }}>
            {activePayload?.source ? `${activePayload.source} · 拖拽平移 · 右侧/底部坐标轴缩放（已禁滚轮）` : '拖拽平移 · 右侧/底部坐标轴缩放（已禁滚轮）'}
          </span>
        </div>

        <div className="crypto-chart-stage" style={{ minHeight: showOsc ? 630 : 500 }}>
          {!activeTfObj?.candles?.length ? (
            <div className="crypto-chart-empty" style={{ height: showOsc ? 630 : 500 }}>
              {loadingSym === symbol ? `正在拉取 ${symbol} 多周期实时 K 线（4H / 1H / 15m / 5m）…` : `点击上方币种加载 ${symbol} 交互式 K 线`}
            </div>
          ) : (
            <div ref={chartHostRef} style={{ width: '100%', height: showOsc ? 630 : 500 }} />
          )}
        </div>
      </div>

      {/* 下方：多窗口「叠 Buff」分析 + 4H/1H 关键参考位 + 交易计划 */}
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

          {/* 右卡：4H / 1H 关键参考位 + 交易计划盈亏比 */}
          <div className="crypto-right-col">
            <div className="glass-card opt-section-card">
              <div className="opt-section-head" style={{ marginBottom: 14 }}>
                <div className="opt-section-title">
                  <span className="opt-section-bar" style={{ background: '#f5b731' }} />
                  <span>4H &amp; 1H 关键参考位</span>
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
