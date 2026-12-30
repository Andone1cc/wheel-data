import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './waveFilter0822.css';
import {
  TF_TO_INTERVAL_MIN,
  WAVE_0822_VERSION,
  buildSynthetic0822CsvForCandles,
  buildTvEventsApiUrl,
  buildWave0822SubchartModel,
  defaultTvSymbolForChart,
  directionDisplayText,
  directionShortTag,
  extractBaseSymbol,
  fetchTvEventsReadOnly,
  formatDelaySec,
  formatUtc8DateTime,
  inferExchangeFromChartSource,
  mergeWave0822Records,
  normalizeWave0822Record,
  parseWave0822Csv,
  parseWave0822JsonEvents,
  readExistingPageBearerToken,
} from './waveFilter0822.js';

const KIND_LABELS = {
  sample: '采样',
  extreme: '极值',
  volatility: '波动预警',
  divergence: '顶底背离',
};

const EXCHANGE_OPTIONS = ['BINANCE', 'OKX', 'HYPERLIQUID'];

/**
 * 波段过滤器 0822 只读副图（QUANT-04 第一阶段）
 * - 默认关闭，用户显式开启后挂载于 K 线下方，不替换既有副图
 * - 严格本机私有只读：绝不接入开单、自动决策、评分、回测或生产写入
 * - 历史导入、本地测试追加、手动启用后的同源 GET /api/tv-events 共用同一数据模型与去重
 */
export default function WaveFilter0822Subchart({
  candles = [],
  timeframe = '15m',
  symbol = 'BTC',
  chartSource = '',
  theme = 'dark',
  mobileMode = false,
  visibleTimeRange = null,
  asOfReplayTs = null,
}) {
  const intervalMin = TF_TO_INTERVAL_MIN[timeframe] || 15;
  const chartBase = extractBaseSymbol(symbol) || 'BTC';
  const inferredChartExchange = inferExchangeFromChartSource(chartSource);

  const [exchange, setExchange] = useState(() => inferredChartExchange || 'BINANCE');
  const [tvSymbol, setTvSymbol] = useState(() => defaultTvSymbolForChart(chartBase, inferredChartExchange || 'BINANCE'));
  const [viewMode, setViewMode] = useState('static_history'); // static_history | causal_only
  const [records, setRecords] = useState([]);
  const [activeToolTab, setActiveToolTab] = useState('import'); // none | import | append | webhook
  const [toolsExpanded, setToolsExpanded] = useState(false);

  // 本地导入状态
  const [importText, setImportText] = useState('');
  const [importNotice, setImportNotice] = useState(null);
  const [lastHeaderMap, setLastHeaderMap] = useState(null);

  // 可测试本地增量追加表单状态
  const latestClosedBar = useMemo(() => {
    if (!candles?.length) return null;
    return candles.length >= 2 ? candles[candles.length - 2] : candles[candles.length - 1];
  }, [candles]);
  const [appendKind, setAppendKind] = useState('divergence');
  const [appendDirection, setAppendDirection] = useState('unknown');
  const [appendBarTime, setAppendBarTime] = useState('');
  const [appendFirstSeenAt, setAppendFirstSeenAt] = useState('');
  const [appendValue, setAppendValue] = useState('');
  const [appendJsonText, setAppendJsonText] = useState('');
  const [appendNotice, setAppendNotice] = useState(null);

  // 同源只读 GET /api/tv-events（默认关闭，仅用户手动启用后发起）
  const [apiEnabled, setApiEnabled] = useState(false);
  const [apiStatus, setApiStatus] = useState({
    connected: false,
    statusLabel: '未启用',
    reason: '默认关闭；手动启用后按当前标的/来源/周期发起同源只读 GET /api/tv-events',
    lastSyncAt: null,
    httpStatus: null,
    added: 0,
    duplicates: 0,
    rejected: 0,
  });
  const [apiFetching, setApiFetching] = useState(false);

  // 鼠标/触控十字线检查状态
  const [hoverPoint, setHoverPoint] = useState(null);
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [canvasW, setCanvasW] = useState(720);

  // 切换主图币种时，同步默认合约名（保持标的严格一致）
  useEffect(() => {
    setTvSymbol((prev) => {
      if (extractBaseSymbol(prev) === chartBase) return prev;
      return defaultTvSymbolForChart(chartBase, exchange);
    });
  }, [chartBase, exchange]);

  // 当标的/周期或最新 K 线变化时，同步默认对齐的 barTime / firstSeenAt 方便测试追加
  useEffect(() => {
    if (!latestClosedBar) return;
    const tfSec = intervalMin * 60;
    const aligned = Math.floor(Number(latestClosedBar.time) / tfSec) * tfSec;
    setAppendBarTime(String(aligned));
    setAppendFirstSeenAt(String(aligned + tfSec + 5));
  }, [latestClosedBar?.time, intervalMin, chartBase]);

  // 响应式宽度监听
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const update = () => {
      const w = Math.floor(el.clientWidth || 0);
      if (w > 120) setCanvasW(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const context = useMemo(() => ({
    chartSymbol: chartBase,
    exchange: String(exchange || '').trim().toUpperCase(),
    symbol: String(tvSymbol || '').trim().toUpperCase(),
    interval: intervalMin,
  }), [chartBase, exchange, tvSymbol, intervalMin]);

  const effectiveAsOf = useMemo(() => {
    if (Number.isFinite(asOfReplayTs)) return asOfReplayTs;
    const last = candles?.[candles.length - 1];
    if (!last) return Infinity;
    return last.time + intervalMin * 60;
  }, [asOfReplayTs, candles, intervalMin]);

  const subchartModel = useMemo(
    () => buildWave0822SubchartModel(records, context, { mode: viewMode, asOf: effectiveAsOf }),
    [records, context, viewMode, effectiveAsOf]
  );

  const apiUrlPreview = useMemo(
    () => buildTvEventsApiUrl({ symbol: context.symbol, interval: context.interval, exchange: context.exchange }),
    [context.symbol, context.interval, context.exchange]
  );

  const hasBearerToken = Boolean(readExistingPageBearerToken());
  const crossSourceWarning = Boolean(
    inferredChartExchange && context.exchange && inferredChartExchange !== context.exchange
  );
  const symbolBaseMismatch = Boolean(context.symbol && extractBaseSymbol(context.symbol) !== chartBase);

  const pullTvEventsOnce = useCallback(async (abortSignal) => {
    if (symbolBaseMismatch) {
      setApiStatus({
        connected: false,
        statusLabel: '未连接',
        reason: `合约标的 ${context.symbol} 与当前主图 ${chartBase} 不一致，已阻止跨标的拉取`,
        lastSyncAt: Math.floor(Date.now() / 1000),
        httpStatus: null,
        added: 0,
        duplicates: 0,
        rejected: 0,
      });
      return;
    }
    const token = readExistingPageBearerToken();
    setApiFetching(true);
    try {
      const res = await fetchTvEventsReadOnly({
        symbol: context.symbol,
        interval: context.interval,
        exchange: context.exchange,
        token,
        signal: abortSignal,
      });
      if (!res.ok) {
        setApiStatus({
          connected: false,
          statusLabel: res.statusLabel || '未连接',
          reason: res.reason || '接口未连接',
          lastSyncAt: Math.floor(Date.now() / 1000),
          httpStatus: res.httpStatus,
          added: 0,
          duplicates: 0,
          rejected: 0,
        });
        return;
      }
      let addedCount = 0;
      let dupCount = res.duplicates || 0;
      setRecords((prev) => {
        const merged = mergeWave0822Records(prev, res.records);
        addedCount = merged.added;
        dupCount += merged.duplicates;
        return merged.records;
      });
      setApiStatus({
        connected: true,
        statusLabel: res.statusLabel,
        reason: null,
        lastSyncAt: Math.floor(Date.now() / 1000),
        httpStatus: res.httpStatus,
        added: addedCount,
        duplicates: dupCount,
        rejected: res.rejected?.length || 0,
      });
    } finally {
      setApiFetching(false);
    }
  }, [context.symbol, context.interval, context.exchange, symbolBaseMismatch, chartBase]);

  // 仅在用户手动开启 apiEnabled 时才发起同源只读 GET /api/tv-events（带防抖，避免输入合约名时抖动请求）
  useEffect(() => {
    if (!apiEnabled) {
      setApiStatus((prev) => (prev.statusLabel === '未启用' ? prev : {
        connected: false,
        statusLabel: '未启用',
        reason: '默认关闭；手动启用后按当前标的/来源/周期发起同源只读 GET /api/tv-events',
        lastSyncAt: prev.lastSyncAt,
        httpStatus: null,
        added: 0,
        duplicates: 0,
        rejected: 0,
      }));
      return undefined;
    }
    const controller = new AbortController();
    let pollTimer = null;
    const debounceTimer = setTimeout(() => {
      pullTvEventsOnce(controller.signal);
      pollTimer = setInterval(() => {
        pullTvEventsOnce(controller.signal);
      }, 30000);
    }, 300);
    return () => {
      clearTimeout(debounceTimer);
      if (pollTimer) clearInterval(pollTimer);
      controller.abort();
    };
  }, [apiEnabled, pullTvEventsOnce]);

  // 可见时间窗过滤（对齐主图当前视口，若主图范围为空则取近 120 根 K 线范围）
  const renderBars = useMemo(() => {
    const srcCandles = Array.isArray(candles) ? candles : [];
    const pointByTime = new Map(subchartModel.points.map((p) => [p.barTime, p]));
    if (srcCandles.length) {
      let fromTs = visibleTimeRange?.from;
      let toTs = visibleTimeRange?.to;
      if (!Number.isFinite(fromTs) || !Number.isFinite(toTs)) {
        const tail = srcCandles.slice(-120);
        fromTs = tail[0].time;
        toTs = tail[tail.length - 1].time;
      }
      const inRange = srcCandles.filter((c) => c.time >= fromTs && c.time <= toTs);
      const list = inRange.length ? inRange : srcCandles.slice(-120);
      return list.map((c) => pointByTime.get(c.time) || { barTime: c.time, empty: true });
    }
    return subchartModel.points.slice(-120);
  }, [candles, visibleTimeRange, subchartModel.points]);

  // 绘制 Canvas：阶梯线 + 上下一/二级阈值 + 双 Plot 极值色柱 + 波动预警灰影 + 顶底背离多空/中性文字
  const canvasH = mobileMode ? 124 : 142;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const w = Math.max(240, canvasW);
    const h = canvasH;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isLight = theme === 'light';
    const bg = isLight ? '#ffffff' : '#0d131c';
    const gridCol = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.12)';
    const zeroCol = isLight ? 'rgba(15, 23, 42, 0.22)' : 'rgba(148, 163, 184, 0.28)';
    const axisText = isLight ? '#475569' : '#94a3b8';
    const stepCol = isLight ? '#0284c7' : '#38bdf8';
    const obCol = isLight ? 'rgba(220, 38, 38, 0.72)' : 'rgba(248, 113, 113, 0.76)';
    const osCol = isLight ? 'rgba(5, 150, 105, 0.72)' : 'rgba(52, 211, 153, 0.76)';
    const ob2Col = isLight ? 'rgba(185, 28, 28, 0.45)' : 'rgba(251, 113, 133, 0.45)';
    const os2Col = isLight ? 'rgba(4, 120, 87, 0.45)' : 'rgba(16, 185, 129, 0.45)';
    const volShadeCol = isLight ? 'rgba(100, 116, 139, 0.20)' : 'rgba(148, 163, 184, 0.18)';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const padLeft = 8;
    const padRight = mobileMode ? 44 : 54;
    const padTop = 16;
    const padBot = 14;
    const plotW = Math.max(80, w - padLeft - padRight);
    const plotH = Math.max(40, h - padTop - padBot);

    const activeData = renderBars.filter((p) => !p.empty);
    if (!activeData.length) {
      ctx.strokeStyle = gridCol;
      ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);
      ctx.fillStyle = axisText;
      ctx.font = '500 11px "Noto Sans SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const emptyMsg = viewMode === 'causal_only' && subchartModel.excludedUnknownFirstSeen.length > 0
        ? `因果视图已隔离 ${subchartModel.excludedUnknownFirstSeen.length} 条未知首次可见时间记录（仅历史静态图可看）`
        : `暂无匹配 ${context.exchange} · ${context.symbol} · ${context.interval}m 的 0822 本机只读数据`;
      ctx.fillText(emptyMsg, padLeft + plotW / 2, padTop + plotH / 2);
      return;
    }

    // 计算纵轴范围（覆盖背离线、阈值、两个 Plot 色柱）
    let minV = -50;
    let maxV = 50;
    let hasCustomBounds = false;
    for (const p of activeData) {
      const vals = [p.divergenceLine, p.overbought, p.oversold, p.overbought2, p.oversold2, p.plot1, p.plot2]
        .filter((v) => Number.isFinite(v));
      for (const v of vals) {
        if (!hasCustomBounds) {
          minV = Math.min(-10, v);
          maxV = Math.max(10, v);
          hasCustomBounds = true;
        } else {
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }
    const span = Math.max(10, maxV - minV);
    minV -= span * 0.14;
    maxV += span * 0.14;

    const yOf = (v) => padTop + ((maxV - v) / (maxV - minV)) * plotH;
    const n = renderBars.length;
    const stepX = plotW / Math.max(1, n);
    const xOf = (idx) => padLeft + (idx + 0.5) * stepX;

    // 1) 波动预警灰色阴影（严格来自独立原始 volatilityEvents，绝不猜）
    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      if (!p.volatilityEvents?.length) continue;
      const x0 = padLeft + i * stepX;
      ctx.fillStyle = volShadeCol;
      ctx.fillRect(x0, padTop, Math.max(2, stepX), plotH);
      if (stepX >= 7) {
        ctx.fillStyle = isLight ? '#475569' : '#cbd5e1';
        ctx.font = '600 8px "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('波', xOf(i), padTop + 1);
      }
    }

    // 2) 零轴
    const yZero = yOf(0);
    if (yZero >= padTop && yZero <= padTop + plotH) {
      ctx.strokeStyle = zeroCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, Math.round(yZero) + 0.5);
      ctx.lineTo(padLeft + plotW, Math.round(yZero) + 0.5);
      ctx.stroke();
    }

    // 3) 上下阈值线（超买区域 / 超卖区域 / 二级超买 / 二级超卖，按逐柱阶梯画法兼容动态或常量阈值）
    const drawThresholdSeries = (key, color, dash, tag) => {
      let lastVal = null;
      let started = false;
      let prevY = null;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.setLineDash(dash);
      ctx.beginPath();
      for (let i = 0; i < n; i += 1) {
        const v = renderBars[i][key];
        if (!Number.isFinite(v)) continue;
        const x = xOf(i);
        const y = Math.round(yOf(v)) + 0.5;
        if (!started) {
          ctx.moveTo(padLeft + i * stepX, y);
          ctx.lineTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, prevY);
          ctx.lineTo(x, y);
        }
        prevY = y;
        lastVal = v;
      }
      if (started && prevY != null) {
        ctx.lineTo(padLeft + plotW, prevY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '500 8.5px "IBM Plex Mono", "Noto Sans SC", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${tag}${Number(lastVal.toFixed(0))}`, padLeft + plotW + 3, prevY);
      }
      ctx.restore();
    };

    drawThresholdSeries('overbought2', ob2Col, [2, 3], '二买');
    drawThresholdSeries('oversold2', os2Col, [2, 3], '二卖');
    drawThresholdSeries('overbought', obCol, [4, 3], '买');
    drawThresholdSeries('oversold', osCol, [4, 3], '卖');

    // 4) 两个同名 Plot 极值色柱（Plot #1 与 Plot #2 分别渲染，不互相覆盖）
    const barW1 = Math.max(2, Math.min(10, stepX * 0.62));
    const barW2 = Math.max(1.5, Math.min(7, stepX * 0.42));
    const baseY = Math.max(padTop, Math.min(padTop + plotH, yZero));

    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      const cx = xOf(i);
      if (Number.isFinite(p.plot1)) {
        const y1 = yOf(p.plot1);
        ctx.fillStyle = p.plot1 >= 0
          ? (isLight ? 'rgba(239, 68, 68, 0.58)' : 'rgba(248, 113, 113, 0.62)')
          : (isLight ? 'rgba(16, 185, 129, 0.58)' : 'rgba(52, 211, 153, 0.62)');
        ctx.fillRect(cx - barW1 / 2, Math.min(baseY, y1), barW1, Math.max(1.5, Math.abs(y1 - baseY)));
      }
      if (Number.isFinite(p.plot2)) {
        const y2 = yOf(p.plot2);
        ctx.fillStyle = p.plot2 <= 0
          ? (isLight ? 'rgba(5, 150, 105, 0.80)' : 'rgba(16, 185, 129, 0.82)')
          : (isLight ? 'rgba(217, 119, 6, 0.78)' : 'rgba(251, 191, 36, 0.80)');
        ctx.fillRect(cx - barW2 / 2, Math.min(baseY, y2), barW2, Math.max(1.5, Math.abs(y2 - baseY)));
      }
      if (p.extremeEvents?.length && !Number.isFinite(p.plot1) && !Number.isFinite(p.plot2)) {
        ctx.fillStyle = isLight ? '#d97706' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(cx, baseY, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5) 背离线阶梯线（Step Line）
    ctx.save();
    ctx.strokeStyle = stepCol;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let stepStarted = false;
    let prevStepY = null;
    for (let i = 0; i < n; i += 1) {
      const v = renderBars[i].divergenceLine;
      if (!Number.isFinite(v)) {
        stepStarted = false;
        prevStepY = null;
        continue;
      }
      const x = xOf(i);
      const y = yOf(v);
      if (!stepStarted) {
        ctx.moveTo(x, y);
        stepStarted = true;
      } else {
        ctx.lineTo(x, prevStepY);
        ctx.lineTo(x, y);
      }
      prevStepY = y;
    }
    ctx.stroke();
    ctx.restore();

    // 6) 顶底背离多空 / 中性文字（严格来自独立原始 divergenceEvents；方向未知一律中性）
    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      if (!p.divergenceEvents?.length) continue;
      const cx = xOf(i);
      p.divergenceEvents.forEach((ev, eIdx) => {
        const tag = directionShortTag(ev.direction);
        const anchorVal = Number.isFinite(p.divergenceLine)
          ? p.divergenceLine
          : (ev.direction === 'short' ? maxV * 0.7 : ev.direction === 'long' ? minV * 0.7 : 0);
        const baseAnchorY = yOf(anchorVal);
        const isTop = ev.direction === 'short';
        const isBot = ev.direction === 'long';
        const ly = isTop
          ? Math.max(padTop + 7, baseAnchorY - 11 - eIdx * 12)
          : isBot
            ? Math.min(padTop + plotH - 7, baseAnchorY + 11 + eIdx * 12)
            : Math.max(padTop + 8, Math.min(padTop + plotH - 8, baseAnchorY - 10 - eIdx * 12));

        const pillFill = isTop
          ? (isLight ? 'rgba(220, 38, 38, 0.14)' : 'rgba(248, 113, 113, 0.22)')
          : isBot
            ? (isLight ? 'rgba(5, 150, 105, 0.14)' : 'rgba(52, 211, 153, 0.22)')
            : (isLight ? 'rgba(100, 116, 139, 0.16)' : 'rgba(148, 163, 184, 0.24)');
        const txtColor = isTop
          ? (isLight ? '#b91c1c' : '#fca5a5')
          : isBot
            ? (isLight ? '#047857' : '#6ee7b7')
            : (isLight ? '#475569' : '#cbd5e1');

        ctx.save();
        ctx.font = '600 9px "Noto Sans SC", sans-serif';
        const tw = ctx.measureText(tag).width;
        const bx = Math.max(padLeft + 1, Math.min(padLeft + plotW - tw - 7, cx - (tw + 6) / 2));
        ctx.fillStyle = pillFill;
        ctx.fillRect(bx, ly - 6, tw + 6, 12);
        ctx.fillStyle = txtColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, bx + (tw + 6) / 2, ly + 0.5);
        ctx.restore();
      });
    }

    // 7) 悬浮竖线与右轴边框
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft + plotW + 0.5, padTop);
    ctx.lineTo(padLeft + plotW + 0.5, padTop + plotH);
    ctx.stroke();

    if (hoverPoint && Number.isInteger(hoverPoint.idx) && hoverPoint.idx >= 0 && hoverPoint.idx < n) {
      const hx = Math.round(xOf(hoverPoint.idx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.45)' : 'rgba(56, 189, 248, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, padTop);
      ctx.lineTo(hx, padTop + plotH);
      ctx.stroke();
      ctx.restore();
    }
  }, [renderBars, canvasW, canvasH, theme, mobileMode, viewMode, subchartModel.excludedUnknownFirstSeen.length, context, hoverPoint]);

  const handlePointerMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas || !renderBars.length) return;
    const rect = canvas.getBoundingClientRect();
    const padLeft = 8;
    const padRight = mobileMode ? 44 : 54;
    const plotW = Math.max(80, rect.width - padLeft - padRight);
    const rx = e.clientX - rect.left - padLeft;
    if (rx < 0 || rx > plotW) {
      setHoverPoint(null);
      return;
    }
    const idx = Math.min(renderBars.length - 1, Math.max(0, Math.floor((rx / plotW) * renderBars.length)));
    setHoverPoint({ idx, data: renderBars[idx] });
  };

  // 执行本地 CSV / JSON 历史导入
  const runLocalImport = (rawStr, sourceLabel = '本地历史导入') => {
    const trimmed = String(rawStr || '').trim();
    if (!trimmed) {
      setImportNotice({ ok: false, text: '请先选择本地文件或粘贴 CSV / JSON 数据。' });
      return;
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const res = parseWave0822JsonEvents(trimmed, {
        exchange: context.exchange,
        symbol: context.symbol,
        interval: context.interval,
        origin: 'local_csv',
        sourceLabel,
      });
      if (!res.ok) {
        setImportNotice({ ok: false, text: res.error });
        return;
      }
      setLastHeaderMap(null);
      setRecords((prev) => {
        const merged = mergeWave0822Records(prev, res.records);
        setImportNotice({
          ok: true,
          text: `JSON 导入完成：新增 ${merged.added} 条，去重 ${merged.duplicates + res.duplicates} 条，拒收 ${res.rejected.length} 条。`,
        });
        return merged.records;
      });
      return;
    }

    const res = parseWave0822Csv(trimmed, {
      exchange: context.exchange,
      symbol: context.symbol,
      interval: context.interval,
      sourceLabel,
    });
    if (!res.ok) {
      setImportNotice({ ok: false, text: res.error });
      return;
    }
    setLastHeaderMap(res.headerMap);
    setRecords((prev) => {
      const merged = mergeWave0822Records(prev, res.records);
      const staticNote = res.unknownFirstSeenCount > 0
        ? `（其中 ${res.unknownFirstSeenCount} 条首次可见时间未知，仅限历史静态展示、不进因果回放）`
        : '';
      setImportNotice({
        ok: true,
        text: `CSV 导入完成：新增 ${merged.added} 条，去重 ${merged.duplicates + res.duplicates} 条，拒收 ${res.rejected.length} 条${staticNote}。`,
      });
      return merged.records;
    });
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setImportText(text.slice(0, 12000));
      runLocalImport(text, `本地文件 ${file.name}`);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleLoadSyntheticSample = () => {
    const csv = buildSynthetic0822CsvForCandles(candles, {
      exchange: context.exchange,
      symbol: context.symbol,
      interval: context.interval,
    });
    if (!csv) {
      setImportNotice({ ok: false, text: '当前 K 线尚未加载完成，无法对齐合成测试样例。' });
      return;
    }
    runLocalImport(csv, '合成测试样例（非真实/非私有数据）');
  };

  // 执行可测试本地增量追加（单条表单）
  const handleAppendSingle = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const norm = normalizeWave0822Record({
      exchange: context.exchange,
      symbol: context.symbol,
      interval: context.interval,
      version: WAVE_0822_VERSION,
      kind: appendKind,
      direction: appendDirection,
      barTime: appendBarTime ? Number(appendBarTime) : null,
      firstSeenAt: appendFirstSeenAt ? Number(appendFirstSeenAt) : null,
      receivedAt: nowSec,
      value: appendValue === '' ? null : Number(appendValue),
      origin: 'local_append',
      sourceLabel: '本地增量测试追加',
    });
    if (!norm.ok) {
      setAppendNotice({ ok: false, text: `追加拒收：${norm.reason} (${norm.missingFields.join(', ')})` });
      return;
    }
    setRecords((prev) => {
      const merged = mergeWave0822Records(prev, [norm.record]);
      setAppendNotice({
        ok: true,
        text: merged.added
          ? `已追加 1 条 ${KIND_LABELS[norm.record.kind]}（方向：${directionDisplayText(norm.record.direction)}，延迟 ${formatDelaySec(norm.record.delaySec)}）。`
          : '去重生效：完全相同的（交易所+合约+周期+类型+标注时间+首次可见时间）已存在，未重复写入。',
      });
      return merged.records;
    });
  };

  // 执行可测试本地增量追加（批量 JSON，与 GET /api/tv-events 同格式）
  const handleAppendJson = () => {
    const parsed = parseWave0822JsonEvents(appendJsonText, {
      origin: 'local_append',
      sourceLabel: '本地 JSON 增量追加',
    });
    if (!parsed.ok) {
      setAppendNotice({ ok: false, text: parsed.error });
      return;
    }
    setRecords((prev) => {
      const merged = mergeWave0822Records(prev, parsed.records);
      setAppendNotice({
        ok: true,
        text: `JSON 增量合并完成：新增 ${merged.added} 条，去重 ${merged.duplicates + parsed.duplicates} 条，拒收 ${parsed.rejected.length} 条。`,
      });
      return merged.records;
    });
  };

  const recentEvents = useMemo(
    () => [...subchartModel.visibleRecords].reverse().slice(0, 10),
    [subchartModel.visibleRecords]
  );

  const inspectData = hoverPoint?.data && !hoverPoint.data.empty ? hoverPoint.data : null;

  return (
    <section
      className={`wf0822-panel${mobileMode ? ' is-mobile' : ''}`}
      data-theme={theme}
      aria-label="波段过滤器 0822 只读副图"
    >
      <div className="wf0822-head">
        <div className="wf0822-title-row">
          <span className="wf0822-title">波段过滤器 0822（只读副图）</span>
          <span className="wf0822-badge is-scope">本机私有只读 · 不接入交易/回测</span>
          <span className={`wf0822-badge ${apiStatus.connected ? 'is-ok' : 'is-muted'}`}>
            增量接口：{apiStatus.statusLabel}
          </span>
        </div>
        <div className="wf0822-head-actions">
          <div className="wf0822-seg" role="group" aria-label="视图口径切换">
            <button
              type="button"
              className={viewMode === 'static_history' ? 'active' : ''}
              onClick={() => setViewMode('static_history')}
              title="展示所有匹配当前上下文的静态历史与增量记录（未知首次可见时间会显式标注）"
            >
              历史静态图
            </button>
            <button
              type="button"
              className={viewMode === 'causal_only' ? 'active' : ''}
              onClick={() => setViewMode('causal_only')}
              title="严格因果视图：禁止未知首次可见时间记录进入，仅展示 earliestUsableAt <= asOf"
            >
              仅因果可见
            </button>
          </div>
          <button
            type="button"
            className={`wf0822-toggle-btn${toolsExpanded ? ' active' : ''}`}
            onClick={() => setToolsExpanded((v) => !v)}
          >
            {toolsExpanded ? '收起数据/接口面板' : '导入 / 增量 / Webhook'}
          </button>
        </div>
      </div>

      {/* 标的 / 来源 / 周期一致性上下文条 */}
      <div className="wf0822-ctx-bar">
        <label className="wf0822-ctx-field">
          <span>来源</span>
          <select value={exchange} onChange={(e) => setExchange(e.target.value)} aria-label="0822 交易所来源">
            {EXCHANGE_OPTIONS.map((ex) => (
              <option key={ex} value={ex}>{ex}</option>
            ))}
          </select>
        </label>
        <label className="wf0822-ctx-field">
          <span>合约</span>
          <input
            type="text"
            value={tvSymbol}
            onChange={(e) => setTvSymbol(e.target.value.toUpperCase())}
            placeholder={`${chartBase}USDT.P`}
            aria-label="0822 合约代码"
          />
        </label>
        <span className="wf0822-ctx-chip" title="锁定跟随当前主图周期，接口传分钟数字">
          周期 <b>{timeframe}</b> (interval={intervalMin})
        </span>
        <span className="wf0822-ctx-chip">
          匹配 <b>{subchartModel.stats.visibleCount}</b> 条 / {subchartModel.stats.barCount} 柱
        </span>
        {subchartModel.stats.mismatchedCount > 0 && (
          <span className="wf0822-warn-chip" title="标的、来源或周期不一致的数据已严格隔离，不会混画">
            已隔离不一致 {subchartModel.stats.mismatchedCount} 条
          </span>
        )}
        {symbolBaseMismatch && (
          <span className="wf0822-warn-chip">
            合约标的与当前主图 {chartBase} 不一致（将拒绝混画）
          </span>
        )}
        {crossSourceWarning && (
          <span className="wf0822-warn-chip">
            主图来源为 {inferredChartExchange}，0822 设为 {context.exchange}（跨所提示）{' '}
            <button
              type="button"
              style={{ marginLeft: 4, padding: '0 5px', fontSize: 10, borderRadius: 4, border: '1px solid currentColor', background: 'transparent', color: 'inherit', cursor: 'pointer' }}
              onClick={() => setExchange(inferredChartExchange)}
            >
              对齐主图
            </button>
          </span>
        )}
      </div>

      {/* 未知首次可见时间显式标注条 */}
      {subchartModel.stats.unknownStaticCount > 0 && viewMode === 'static_history' && (
        <div className="wf0822-static-warn">
          含 <b>{subchartModel.stats.unknownStaticCount}</b> 条<b>未知首次可见时间</b>记录：仅展示在历史静态图，严禁进入因果回放（切至「仅因果可见」将自动剔除）。
        </div>
      )}

      {/* 实时悬浮读数条 */}
      <div className="wf0822-readout">
        {inspectData ? (
          <>
            <span><b>{formatUtc8DateTime(inspectData.barTime).slice(5, 16)}</b></span>
            <span>背离线: <b>{inspectData.divergenceLine ?? '—'}</b></span>
            <span>Plot1: <b>{inspectData.plot1 ?? '—'}</b></span>
            <span>Plot2: <b>{inspectData.plot2 ?? '—'}</b></span>
            <span>波动预警: <b>{inspectData.volatilityEvents.length ? '原始事件触发' : '无'}</b></span>
            <span>
              顶底背离:{' '}
              <b>
                {inspectData.divergenceEvents.length
                  ? inspectData.divergenceEvents.map((e) => directionDisplayText(e.direction)).join(' / ')
                  : '无'}
              </b>
            </span>
            <span>
              首次可见:{' '}
              <b>{inspectData.latestFirstSeenAt ? formatUtc8DateTime(inspectData.latestFirstSeenAt).slice(5) : '未知（仅历史静态）'}</b>
            </span>
          </>
        ) : (
          <span className="wf0822-readout-hint">
            图例：蓝阶梯=背离线 · 红/绿虚线=一/二级超买超卖 · 色柱=双同名 Plot · 灰影=原始波动预警事件 · 文字=原始顶底背离（方向未知显示中性，绝不用超买超卖猜测）
          </span>
        )}
      </div>

      {/* 副图 Canvas */}
      <div className="wf0822-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverPoint(null)}
        />
      </div>

      {/* 可展开的数据导入 / 本地增量追加 / 同源只读 Webhook 面板 */}
      {toolsExpanded && (
        <div className="wf0822-tools">
          <div className="wf0822-tool-tabs" role="tablist">
            {[
              ['import', '本地 CSV/JSON 导入'],
              ['append', '本地增量测试追加'],
              ['webhook', '只读增量接口 (/api/tv-events)'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeToolTab === id}
                className={activeToolTab === id ? 'active' : ''}
                onClick={() => setActiveToolTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {activeToolTab === 'import' && (
            <div className="wf0822-tool-body">
              <div className="wf0822-legal">
                仅用于导入用户合法授权、自有或获许可的本机导出数据（仅存内存，不上传、不写生产、不公布原始数据，亦不声称复刻私有指标算法）。CSV 自动映射 <code>time</code>、<code>背离线</code>、<code>超买区域</code>、<code>超卖区域</code>、<code>二级超买</code>、<code>二级超卖</code>、两个同名 <code>Plot</code> 及独立原始 <code>波动预警</code>/<code>顶底背离</code> 列。
              </div>
              <div className="wf0822-btn-row">
                <label className="wf0822-file-btn">
                  选择本地 CSV / JSON 文件
                  <input type="file" accept=".csv,.json,.txt" onChange={handleFileUpload} />
                </label>
                <button type="button" onClick={() => runLocalImport(importText, '粘贴文本导入')}>
                  解析并合并去重
                </button>
                <button type="button" onClick={handleLoadSyntheticSample}>
                  加载合成测试样例
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecords([]);
                    setLastHeaderMap(null);
                    setImportNotice({ ok: true, text: '已清空本机副图内存数据。' });
                  }}
                >
                  清空数据
                </button>
              </div>
              <textarea
                className="wf0822-textarea"
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="粘贴 TradingView 导出的 0822 CSV（支持两个同名 Plot 列）或统一事件 JSON…"
              />
              {importNotice && (
                <div className={`wf0822-notice ${importNotice.ok ? 'is-ok' : 'is-err'}`}>{importNotice.text}</div>
              )}
              {lastHeaderMap && (
                <div className="wf0822-map-info">
                  列映射：time=#{lastHeaderMap.time} · 背离线=#{lastHeaderMap.divergenceLine} · 超买=#{lastHeaderMap.overbought} · 超卖=#{lastHeaderMap.oversold} · 二级超买=#{lastHeaderMap.overbought2} · 二级超卖=#{lastHeaderMap.oversold2} · Plot1=#{lastHeaderMap.plot1} · Plot2=#{lastHeaderMap.plot2}（共 {lastHeaderMap.plotColumnsCount} 个 Plot 列） · 独立波动预警列={lastHeaderMap.volatilityEvent >= 0 ? `#${lastHeaderMap.volatilityEvent}` : '无（不猜）'} · 独立背离列={lastHeaderMap.divergenceEvent >= 0 ? `#${lastHeaderMap.divergenceEvent}` : '无（不猜）'}
                </div>
              )}
            </div>
          )}

          {activeToolTab === 'append' && (
            <div className="wf0822-tool-body">
              <div className="wf0822-legal">
                可测试本地增量追加入口：与历史导入、<code>/api/tv-events</code> 共用同一数据模型与去重键（交易所+合约+周期+版本+类型+标注时间+首次可见时间）。
              </div>
              <div className="wf0822-append-grid">
                <label>
                  <span>类型 kind</span>
                  <select value={appendKind} onChange={(e) => setAppendKind(e.target.value)}>
                    <option value="sample">sample（背离线采样）</option>
                    <option value="extreme">extreme（极值）</option>
                    <option value="volatility">volatility（波动预警灰影）</option>
                    <option value="divergence">divergence（顶底背离文字）</option>
                  </select>
                </label>
                <label>
                  <span>方向 direction</span>
                  <select value={appendDirection} onChange={(e) => setAppendDirection(e.target.value)}>
                    <option value="unknown">unknown（显示中性）</option>
                    <option value="long">long（底多）</option>
                    <option value="short">short（顶空）</option>
                    <option value="neutral">neutral（中性）</option>
                  </select>
                </label>
                <label>
                  <span>barTime (Unix 秒)</span>
                  <input type="text" value={appendBarTime} onChange={(e) => setAppendBarTime(e.target.value)} />
                </label>
                <label>
                  <span>firstSeenAt (Unix 秒)</span>
                  <input type="text" value={appendFirstSeenAt} onChange={(e) => setAppendFirstSeenAt(e.target.value)} />
                </label>
                <label>
                  <span>value (数值或留空)</span>
                  <input type="text" value={appendValue} onChange={(e) => setAppendValue(e.target.value)} placeholder="null" />
                </label>
                <div className="wf0822-append-act">
                  <button type="button" onClick={handleAppendSingle}>追加单条事件</button>
                </div>
              </div>
              <textarea
                className="wf0822-textarea"
                rows={3}
                value={appendJsonText}
                onChange={(e) => setAppendJsonText(e.target.value)}
                placeholder='或粘贴同格式 JSON：{"events":[{"exchange":"BINANCE","symbol":"BTCUSDT.P","interval":15,"version":"0822","kind":"volatility","direction":"unknown","barTime":1767009600,"firstSeenAt":1767010505,"receivedAt":1767010506,"value":null}]}'
              />
              <div className="wf0822-btn-row">
                <button type="button" onClick={handleAppendJson}>追加 JSON 批量事件</button>
              </div>
              {appendNotice && (
                <div className={`wf0822-notice ${appendNotice.ok ? 'is-ok' : 'is-err'}`}>{appendNotice.text}</div>
              )}
            </div>
          )}

          {activeToolTab === 'webhook' && (
            <div className="wf0822-tool-body">
              <div className="wf0822-legal">
                同源只读增量入口（后端接收端由 Codex 独立实现，本前端不写后端、不改 <code>vercel.json</code>、不接入交易或回测）。默认关闭，需手动启用后才会携带现有页面私密认证 Bearer 发起请求。
              </div>
              <div className="wf0822-webhook-row">
                <label className="wf0822-switch">
                  <input
                    type="checkbox"
                    checked={apiEnabled}
                    onChange={(e) => setApiEnabled(e.target.checked)}
                  />
                  <span>手动启用同源只读 <code>GET /api/tv-events</code>（每 30 秒只读刷新）</span>
                </label>
                <button
                  type="button"
                  disabled={!apiEnabled || apiFetching}
                  onClick={() => pullTvEventsOnce()}
                >
                  {apiFetching ? '拉取中…' : '立即拉取一次'}
                </button>
              </div>
              <div className="wf0822-map-info">
                <div>请求路径：<code>{apiUrlPreview.ok ? apiUrlPreview.url : apiUrlPreview.reason}</code></div>
                <div>
                  页面认证凭证：<b>{hasBearerToken ? '已检测到现有页面登录 Bearer（不展示明文）' : '未检测到页面登录凭证（将显示未连接）'}</b>
                </div>
                <div>
                  连接状态：<b>{apiStatus.statusLabel}</b>
                  {apiStatus.reason ? ` · ${apiStatus.reason}` : ''}
                  {apiStatus.lastSyncAt ? ` · 最近检查 ${formatUtc8DateTime(apiStatus.lastSyncAt).slice(11)}` : ''}
                  {apiStatus.connected ? ` · 新增 ${apiStatus.added} / 去重 ${apiStatus.duplicates} / 拒收 ${apiStatus.rejected}` : ''}
                </div>
              </div>
            </div>
          )}

          {/* 最近事件台账（显示来源、首次可见、延迟与因果资格） */}
          {recentEvents.length > 0 && (
            <div className="wf0822-ledger">
              <div className="wf0822-ledger-title">最近匹配事件明细（最多展示 10 条 · 严格分栏来源与可见延迟）</div>
              <div className="wf0822-table-scroll">
                <table className="wf0822-table">
                  <thead>
                    <tr>
                      <th>标注时间(UTC+8)</th>
                      <th>类型</th>
                      <th>方向</th>
                      <th>数值</th>
                      <th>来源</th>
                      <th>首次可见 / 延迟</th>
                      <th>因果资格</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentEvents.map((ev) => (
                      <tr key={ev.dedupKey}>
                        <td>{formatUtc8DateTime(ev.barTime).slice(5, 16)}</td>
                        <td>{KIND_LABELS[ev.kind] || ev.kind}</td>
                        <td>{ev.kind === 'divergence' ? directionDisplayText(ev.direction) : (ev.direction === 'unknown' ? '中性/未知' : ev.direction)}</td>
                        <td>{ev.value != null ? ev.value : 'null'}</td>
                        <td>{ev.sourceLabel}</td>
                        <td>
                          {ev.firstSeenAt
                            ? `${formatUtc8DateTime(ev.firstSeenAt).slice(5)} (${formatDelaySec(ev.delaySec)})`
                            : '未知'}
                        </td>
                        <td>{ev.causalEligible ? '可因果' : '仅历史静态'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
