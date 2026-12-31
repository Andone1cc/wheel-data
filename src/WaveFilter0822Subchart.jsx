import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './waveFilter0822.css';
import {
  TF_TO_INTERVAL_MIN,
  WAVE_0822_VERSION,
  buildContiguousThresholdSegments,
  buildSynthetic0822CsvForCandles,
  buildTvEventsApiUrl,
  buildWave0822SubchartModel,
  defaultTvSymbolForChart,
  directionDisplayText,
  extractBaseSymbol,
  fetchTvEventsReadOnly,
  formatDelaySec,
  formatUtc8DateTime,
  mergeWave0822Records,
  normalizeWave0822Record,
  parseWave0822JsonEvents,
  parseWave0822MultiBlockCsv,
  readExistingPageBearerToken,
  resolveActiveChartProvenance,
  sliceCandlesForVisibleRange,
} from './waveFilter0822.js';

const KIND_LABELS = {
  sample: '采样',
  extreme: '极值',
  volatility: '波动预警',
  divergence: '顶底背离',
};

const EXCHANGE_OPTIONS = ['BINANCE', 'OKX', 'HYPERLIQUID'];
const LOCAL_RECORDS_STORAGE_KEY = 'whl-wave0822-local-records-v1';
const MAX_LOCAL_STORED_RECORDS = 4000;

function readLocalStoredRecords() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage?.getItem(LOCAL_RECORDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r === 'object' && Number.isFinite(r.barTime) && r.version === WAVE_0822_VERSION);
  } catch {
    return [];
  }
}

function writeLocalStoredRecords(list) {
  if (typeof window === 'undefined') return;
  try {
    if (!Array.isArray(list) || !list.length) {
      window.localStorage?.removeItem(LOCAL_RECORDS_STORAGE_KEY);
      return;
    }
    const capped = list.length > MAX_LOCAL_STORED_RECORDS ? list.slice(-MAX_LOCAL_STORED_RECORDS) : list;
    window.localStorage?.setItem(LOCAL_RECORDS_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // 浏览器隐私模式或空间不足时静默退回纯内存
  }
}

/**
 * 波段过滤器 0822 只读副图（QUANT-04 第一阶段）
 * - 默认关闭，用户显式开启后挂载于 K 线下方，保留既有副图
 * - 严格本机私有只读：绝不接入开单、自动决策、评分、回测或生产写入
 * - 严格核验当前周期实际交易所、完整合约、市场类型与周期，无法确认或不一致时停止叠加
 * - 支持历史稀疏 Plot（time_utc8,plot1,plot2，中间走势允许省略、缺口不插值）与 Webhook 实时增量无缝衔接
 * - 主图复盘期间强制按复盘时点因果锁定图形、计数、悬浮读数和明细；回实时自动恢复
 * - 与主图共用横坐标（缩放、平移、十字线、触屏逐根对齐，无交集留空，阈值线遇缺口断开）
 */
export default function WaveFilter0822Subchart({
  candles = [],
  timeframe = '15m',
  symbol = 'BTC',
  activePayload = null,
  theme = 'dark',
  mobileMode = false,
  visibleTimeRange = null,
  mainChartApiRef = null,
  crosshairBarTime = null,
  replayCutoffTs = null,
}) {
  const intervalMin = TF_TO_INTERVAL_MIN[timeframe] || 15;
  const tfSec = intervalMin * 60;
  const chartBase = extractBaseSymbol(symbol) || 'BTC';

  // 逐周期核验当前主图真实来源（交易所 + 完整合约 + 市场类型 + 周期）
  const chartProvenance = useMemo(
    () => resolveActiveChartProvenance(activePayload, timeframe, chartBase),
    [activePayload, timeframe, chartBase]
  );

  const [exchange, setExchange] = useState(() => (chartProvenance.verified ? chartProvenance.exchange : 'BINANCE'));
  const [tvSymbol, setTvSymbol] = useState(() => defaultTvSymbolForChart(chartBase, chartProvenance.verified ? chartProvenance.marketType : 'perp'));
  const userCustomizedContextRef = useRef(false);
  const [viewMode, setViewMode] = useState('static_history'); // static_history | causal_only（复盘期间强制因果锁定）
  const [records, setRecords] = useState(() => readLocalStoredRecords());
  const [activeToolTab, setActiveToolTab] = useState('import');
  const [toolsExpanded, setToolsExpanded] = useState(false);

  // 仅保存于用户本机浏览器 localStorage（绝不上传服务端、不进 Git、不碰生产存储）
  useEffect(() => {
    writeLocalStoredRecords(records);
  }, [records]);

  // 独立实时可见时钟（Unix 秒，与复盘截止时间彻底分离）
  const [liveNowTs, setLiveNowTs] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const tick = setInterval(() => {
      setLiveNowTs(Math.floor(Date.now() / 1000));
    }, 5000);
    return () => clearInterval(tick);
  }, []);

  // 当主图来源首次核验通过且用户未手动改选时，自动对齐当前主图交易所与市场类型
  useEffect(() => {
    if (!chartProvenance.verified || userCustomizedContextRef.current) return;
    setExchange(chartProvenance.exchange);
    setTvSymbol(defaultTvSymbolForChart(chartBase, chartProvenance.marketType));
  }, [chartProvenance.verified, chartProvenance.exchange, chartProvenance.marketType, chartBase]);

  // 切换主图币种时，自动刷新合约名（保持标的同步）
  useEffect(() => {
    setTvSymbol((prev) => {
      if (extractBaseSymbol(prev) === chartBase) return prev;
      return defaultTvSymbolForChart(chartBase, chartProvenance.verified ? chartProvenance.marketType : 'perp');
    });
  }, [chartBase, chartProvenance.verified, chartProvenance.marketType]);

  // 本地导入状态
  const [importText, setImportText] = useState('');
  const [importNotice, setImportNotice] = useState(null);
  const [lastHeaderMap, setLastHeaderMap] = useState(null);

  // 计算最新已收盘 K 线（独立于实时可见时钟 liveNowTs）
  const { latestClosedBar, lastClosedBarCloseTs } = useMemo(() => {
    if (!candles?.length) return { latestClosedBar: null, lastClosedBarCloseTs: null };
    for (let i = candles.length - 1; i >= 0; i -= 1) {
      const c = candles[i];
      if (Number.isFinite(c?.time) && c.time + tfSec <= liveNowTs) {
        return { latestClosedBar: c, lastClosedBarCloseTs: c.time + tfSec };
      }
    }
    const fallback = candles[candles.length - 1];
    return { latestClosedBar: fallback, lastClosedBarCloseTs: Number.isFinite(fallback?.time) ? fallback.time + tfSec : null };
  }, [candles, tfSec, liveNowTs]);

  // 可测试本地增量追加表单状态
  const [appendKind, setAppendKind] = useState('divergence');
  const [appendDirection, setAppendDirection] = useState('unknown');
  const [appendBarTime, setAppendBarTime] = useState('');
  const [appendFirstSeenAt, setAppendFirstSeenAt] = useState('');
  const [appendValue, setAppendValue] = useState('');
  const [appendJsonText, setAppendJsonText] = useState('');
  const [appendNotice, setAppendNotice] = useState(null);

  useEffect(() => {
    if (!latestClosedBar) return;
    const aligned = Math.floor(Number(latestClosedBar.time) / tfSec) * tfSec;
    setAppendBarTime(String(aligned));
    setAppendFirstSeenAt(String(aligned + tfSec + 5));
  }, [latestClosedBar?.time, tfSec, chartBase]);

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
    revisions: 0,
    rejected: 0,
  });
  const [apiFetching, setApiFetching] = useState(false);

  // 本地指针悬浮（可与主图 crosshairBarTime 双向联动）
  const [localHoverBarTime, setLocalHoverBarTime] = useState(null);
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [canvasW, setCanvasW] = useState(720);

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

  const [allowCrossExchangePerp, setAllowCrossExchangePerp] = useState(false);

  const isReplayLocked = Number.isFinite(replayCutoffTs);

  const subchartModel = useMemo(
    () => buildWave0822SubchartModel(records, context, {
      mode: viewMode,
      replayCutoffTs: isReplayLocked ? replayCutoffTs : null,
      liveNowTs,
      lastClosedBarCloseTs,
      chartProvenance,
      allowCrossExchangePerp,
    }),
    [records, context, viewMode, isReplayLocked, replayCutoffTs, liveNowTs, lastClosedBarCloseTs, chartProvenance, allowCrossExchangePerp]
  );

  const apiUrlPreview = useMemo(
    () => buildTvEventsApiUrl({ symbol: context.symbol, interval: context.interval, exchange: context.exchange }),
    [context.symbol, context.interval, context.exchange]
  );

  const hasBearerToken = Boolean(readExistingPageBearerToken());

  const pullTvEventsOnce = useCallback(async (abortSignal) => {
    if (subchartModel.overlayBlocked) {
      setApiStatus({
        connected: false,
        statusLabel: '未连接',
        reason: subchartModel.blockReason || '当前来源或合约不一致，已停止叠加与拉取',
        lastSyncAt: Math.floor(Date.now() / 1000),
        httpStatus: null,
        added: 0,
        duplicates: 0,
        revisions: 0,
        rejected: 0,
      });
      return;
    }
    const token = readExistingPageBearerToken();
    setApiFetching(true);
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      setLiveNowTs(nowSec);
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
          lastSyncAt: nowSec,
          httpStatus: res.httpStatus,
          added: 0,
          duplicates: 0,
          revisions: 0,
          rejected: 0,
        });
        return;
      }
      let addedCount = 0;
      let dupCount = res.duplicates || 0;
      let revCount = res.revisions || 0;
      setRecords((prev) => {
        const merged = mergeWave0822Records(prev, res.records, { nowSec });
        addedCount = merged.added;
        dupCount += merged.duplicates;
        revCount += merged.revisions;
        return merged.records;
      });
      setApiStatus({
        connected: true,
        statusLabel: res.statusLabel,
        reason: null,
        lastSyncAt: nowSec,
        httpStatus: res.httpStatus,
        added: addedCount,
        duplicates: dupCount,
        revisions: revCount,
        rejected: res.rejected?.length || 0,
      });
    } finally {
      setApiFetching(false);
    }
  }, [context.symbol, context.interval, context.exchange, subchartModel.overlayBlocked, subchartModel.blockReason]);

  // 仅在用户手动开启 apiEnabled 时才发起同源只读 GET /api/tv-events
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
        revisions: 0,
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

  // 严格按主图可见时间窗切片（读取 fromTime/toTime，无交集时留空，绝不回退到最后 120 根）
  const { renderBars, visibleStartIdx, visibleFromTs, visibleToTs, hasVisibleData } = useMemo(() => {
    const pointByTime = new Map(subchartModel.points.map((p) => [p.barTime, p]));
    const { visibleCandles, startIdx } = sliceCandlesForVisibleRange(candles, visibleTimeRange);
    const bars = visibleCandles.map((c, localIdx) => {
      const pt = pointByTime.get(c.time);
      return pt
        ? { ...pt, globalIdx: startIdx + localIdx }
        : { barTime: c.time, globalIdx: startIdx + localIdx, empty: true };
    });
    const fromTs = visibleTimeRange?.fromTime ?? visibleTimeRange?.from ?? visibleCandles[0]?.time ?? null;
    const toTs = visibleTimeRange?.toTime ?? visibleTimeRange?.to ?? visibleCandles[visibleCandles.length - 1]?.time ?? null;
    return {
      renderBars: bars,
      visibleStartIdx: startIdx,
      visibleFromTs: fromTs,
      visibleToTs: toTs,
      hasVisibleData: bars.some((b) => !b.empty),
    };
  }, [candles, visibleTimeRange, subchartModel.points]);

  // 共享主图横坐标映射器（优先用 Lightweight Charts timeScale.timeToCoordinate(barTime)，杜绝预热段裁剪下标偏移）
  const computePlotGeometry = useCallback((w) => {
    const rightAxisFromMain = Number.isFinite(visibleTimeRange?.rightAxisWidth) && visibleTimeRange.rightAxisWidth > 0
      ? visibleTimeRange.rightAxisWidth
      : (mobileMode ? 44 : 52);
    const padLeft = 0;
    const padRight = Math.max(mobileMode ? 40 : 48, rightAxisFromMain);
    const plotW = Math.max(80, w - padLeft - padRight);
    const mainHostW = Number.isFinite(visibleTimeRange?.hostWidth) && visibleTimeRange.hostWidth > 0
      ? visibleTimeRange.hostWidth
      : w;
    const mainPlotW = Math.max(80, mainHostW - rightAxisFromMain);
    const scaleX = plotW / mainPlotW;

    const ts = mainChartApiRef?.current?.timeScale?.() || null;
    const fromLog = visibleTimeRange?.fromLogical;
    const toLog = visibleTimeRange?.toLogical;
    const hasLogical = Number.isFinite(fromLog) && Number.isFinite(toLog) && toLog > fromLog;
    const displayTotal = Number.isFinite(visibleTimeRange?.displayTotal) && visibleTimeRange.displayTotal > 0
      ? visibleTimeRange.displayTotal
      : candles.length;
    const trimOffset = Math.max(0, candles.length - displayTotal);
    const fallbackCount = Math.max(1, renderBars.length);
    const fallbackStep = plotW / fallbackCount;

    const xOfBar = (bar, localIdx) => {
      if (ts && Number.isFinite(bar?.barTime)) {
        try {
          const coord = ts.timeToCoordinate(bar.barTime);
          if (Number.isFinite(coord)) return padLeft + coord * scaleX;
        } catch {
          // chart disposed
        }
      }
      const dispIdx = Number.isFinite(bar?.globalIdx) ? bar.globalIdx - trimOffset : null;
      if (ts && Number.isFinite(dispIdx) && dispIdx >= 0) {
        try {
          const coord = ts.logicalToCoordinate(dispIdx);
          if (Number.isFinite(coord)) return padLeft + coord * scaleX;
        } catch {
          // chart disposed
        }
      }
      if (hasLogical && Number.isFinite(dispIdx)) {
        return padLeft + ((dispIdx - fromLog + 0.5) / (toLog - fromLog)) * plotW;
      }
      return padLeft + (localIdx + 0.5) * fallbackStep;
    };

    let barSpacing = fallbackStep;
    if (ts) {
      try {
        const sp = ts.options()?.barSpacing;
        if (Number.isFinite(sp) && sp > 0) barSpacing = sp * scaleX;
      } catch {
        // ignore
      }
    } else if (hasLogical) {
      barSpacing = plotW / (toLog - fromLog);
    }

    const barIdxFromX = (rx) => {
      if (!renderBars.length) return -1;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < renderBars.length; i += 1) {
        const x = xOfBar(renderBars[i], i);
        const d = Math.abs(x - rx);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestDist <= Math.max(14, barSpacing * 1.1) ? bestIdx : -1;
    };

    return { padLeft, padRight, plotW, barSpacing, xOfBar, barIdxFromX };
  }, [visibleTimeRange, mobileMode, mainChartApiRef, renderBars, candles.length]);

  // 合并主图十字线与本地悬浮时间（复盘/阻断态严格过滤，绝不露出被屏蔽记录）
  const activeHoverBarTime = localHoverBarTime ?? crosshairBarTime;
  const activeHoverIdx = useMemo(() => {
    if (!Number.isFinite(activeHoverBarTime) || !renderBars.length) return -1;
    return renderBars.findIndex((b) => b.barTime === activeHoverBarTime);
  }, [activeHoverBarTime, renderBars]);

  const inspectData = useMemo(() => {
    if (subchartModel.overlayBlocked) return null;
    if (activeHoverIdx >= 0 && renderBars[activeHoverIdx] && !renderBars[activeHoverIdx].empty) {
      return renderBars[activeHoverIdx];
    }
    return null;
  }, [subchartModel.overlayBlocked, activeHoverIdx, renderBars]);

  // 绘制 Canvas（TradingView 风格 + 共享主图横坐标 + 阈值线缺口断开）
  const canvasH = mobileMode ? 136 : 152;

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
    const gridCol = isLight ? 'rgba(100, 116, 139, 0.10)' : 'rgba(148, 163, 184, 0.09)';
    const axisBorderCol = isLight ? 'rgba(148, 163, 184, 0.24)' : 'rgba(148, 163, 184, 0.16)';
    const axisText = isLight ? '#64748b' : '#7f90a8';
    const stepCol = isLight ? '#94a3b8' : '#94a3b8';
    const threshCol = isLight ? '#94a3b8' : 'rgba(148, 163, 184, 0.48)';
    const thresh2Col = isLight ? 'rgba(148, 163, 184, 0.34)' : 'rgba(148, 163, 184, 0.22)';
    const redBarCol = isLight ? '#f43f5e' : '#fb4f68';
    const redBar2Col = isLight ? '#e11d48' : '#fb7185';
    const greenBarCol = isLight ? '#10b981' : '#34d399';
    const greenBar2Col = isLight ? '#059669' : '#10b981';
    const volShadeCol = isLight ? 'rgba(100, 116, 139, 0.13)' : 'rgba(148, 163, 184, 0.13)';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const { padLeft, plotW, barSpacing, xOfBar } = computePlotGeometry(w);
    const padTop = 18;
    const padBot = 18;
    const plotH = Math.max(44, h - padTop - padBot);

    // 右侧价格轴竖分隔线（与主图右轴无缝衔接）
    ctx.save();
    ctx.strokeStyle = axisBorderCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(padLeft + plotW) + 0.5, 0);
    ctx.lineTo(Math.round(padLeft + plotW) + 0.5, h);
    ctx.stroke();
    ctx.restore();

    const drawCenteredMessage = (msg, isWarn = false) => {
      ctx.fillStyle = isWarn ? (isLight ? '#b45309' : '#fbbf24') : axisText;
      ctx.font = '500 11px "Noto Sans SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(msg, padLeft + plotW / 2, padTop + plotH / 2, Math.max(120, plotW - 16));
    };

    if (subchartModel.overlayBlocked) {
      drawCenteredMessage(`来源不一致，已停止叠加`, true);
      return;
    }

    const activeData = renderBars.filter((p) => !p.empty);
    if (!activeData.length) {
      let emptyMsg;
      if (isReplayLocked && subchartModel.stats.visibleCount === 0 && (subchartModel.excludedUnknownFirstSeen.length > 0 || subchartModel.excludedAfterAsOf.length > 0)) {
        emptyMsg = `复盘截止 ${formatUtc8DateTime(replayCutoffTs).slice(5, 16)} 前无因果记录`;
      } else if (subchartModel.mode === 'causal_only' && subchartModel.excludedUnknownFirstSeen.length > 0 && subchartModel.stats.visibleCount === 0) {
        emptyMsg = `因果模式已隔离 ${subchartModel.excludedUnknownFirstSeen.length} 条历史静态记录`;
      } else if (subchartModel.stats.visibleCount > 0) {
        emptyMsg = `当前视野无 0822 记录`;
      } else {
        emptyMsg = `点击右上「数据」导入 CSV 或启用 Webhook`;
      }
      drawCenteredMessage(emptyMsg, false);
      return;
    }

    // 纵轴范围（稀疏 Plot / Webhook 极值缺省阈值列时对称锁定至少 ±50）
    let minV = Infinity;
    let maxV = -Infinity;
    let fallbackOB = null;
    let fallbackOS = null;
    for (const p of activeData) {
      if (Number.isFinite(p.overbought)) fallbackOB = p.overbought;
      if (Number.isFinite(p.oversold)) fallbackOS = p.oversold;
      const extVals = (p.extremeEvents || []).map((e) => e.value).filter((v) => Number.isFinite(v));
      const vals = [p.divergenceLine, p.overbought, p.oversold, p.overbought2, p.oversold2, p.plot1, p.plot2, ...extVals]
        .filter((v) => Number.isFinite(v));
      for (const v of vals) {
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    const isSparseNoThreshold = fallbackOB == null && fallbackOS == null;
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
      minV = -50;
      maxV = 50;
    } else if (isSparseNoThreshold) {
      const symBound = Math.max(50, Math.abs(minV), Math.abs(maxV));
      minV = -symBound;
      maxV = symBound;
    }
    const span = Math.max(10, maxV - minV);
    minV -= span * 0.14;
    maxV += span * 0.14;
    const midFallback = (fallbackOB != null && fallbackOS != null) ? (fallbackOB + fallbackOS) / 2 : 0;

    const yOf = (v) => padTop + ((maxV - v) / (maxV - minV)) * plotH;
    const n = renderBars.length;
    const halfStep = Math.max(1, barSpacing / 2);

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, 0, plotW, h);
    ctx.clip();

    // 历史静态 → Webhook 实时分界区柔和底色与虚线
    const seamEndTs = subchartModel.seam?.historyEndBarTime;
    if (Number.isFinite(seamEndTs) && subchartModel.seam?.hasLiveWebhook) {
      let seamBarIdx = -1;
      for (let i = 0; i < n; i += 1) {
        if (renderBars[i].barTime <= seamEndTs) seamBarIdx = i;
      }
      if (seamBarIdx >= 0 && seamBarIdx < n - 1) {
        const sx = Math.round(xOfBar(renderBars[seamBarIdx], seamBarIdx) + halfStep) + 0.5;
        if (sx < padLeft + plotW) {
          ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.04)' : 'rgba(56, 189, 248, 0.045)';
          ctx.fillRect(Math.max(padLeft, sx), 0, padLeft + plotW - Math.max(padLeft, sx), h);
          ctx.save();
          ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.42)' : 'rgba(56, 189, 248, 0.42)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(sx, 2);
          ctx.lineTo(sx, h - 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 稀疏 Plot / 实时极值模式：柔和 ±50 网格 + 虚线 0 轴（不虚构阈值线、不对缺口插值）
    if (isSparseNoThreshold) {
      ctx.save();
      ctx.strokeStyle = gridCol;
      ctx.lineWidth = 1;
      for (const lv of [50, -50]) {
        const yLv = Math.round(yOf(lv)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padLeft, yLv);
        ctx.lineTo(padLeft + plotW, yLv);
        ctx.stroke();
      }
      const yZero = Math.round(yOf(0)) + 0.5;
      ctx.strokeStyle = isLight ? 'rgba(100, 116, 139, 0.24)' : 'rgba(148, 163, 184, 0.22)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yZero);
      ctx.lineTo(padLeft + plotW, yZero);
      ctx.stroke();
      ctx.restore();
    }

    // 1) 波动预警灰色阴影（独立原始 volatilityEvents）
    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      if (!p.volatilityEvents?.length) continue;
      const cx = xOfBar(p, i);
      ctx.fillStyle = volShadeCol;
      ctx.fillRect(cx - halfStep, padTop - 4, Math.max(2, barSpacing), plotH + 8);
      if (barSpacing >= 7) {
        ctx.fillStyle = isLight ? '#64748b' : '#94a3b8';
        ctx.font = '600 8px "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('波', cx, 3);
      }
    }

    // 2) 上下阈值线（严格按连续有效分段绘制，遇空值/缺根断开）
    const drawThresholdSeries = (key, color, dash, lineWidth = 1) => {
      const segments = buildContiguousThresholdSegments(renderBars, key);
      if (!segments.length) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash(dash);
      for (const seg of segments) {
        ctx.beginPath();
        let prevY = null;
        for (let k = 0; k < seg.points.length; k += 1) {
          const pt = seg.points[k];
          const bar = renderBars[pt.idx];
          const cx = xOfBar(bar, pt.idx);
          const xL = cx - halfStep;
          const xR = cx + halfStep;
          const y = Math.round(yOf(pt.value)) + 0.5;
          if (k === 0) {
            ctx.moveTo(xL, y);
            ctx.lineTo(xR, y);
          } else {
            ctx.lineTo(xL, prevY);
            ctx.lineTo(xL, y);
            ctx.lineTo(xR, y);
          }
          prevY = y;
        }
        ctx.stroke();
      }
      ctx.restore();
    };

    drawThresholdSeries('overbought2', thresh2Col, [2, 3], 0.9);
    drawThresholdSeries('oversold2', thresh2Col, [2, 3], 0.9);
    drawThresholdSeries('overbought', threshCol, [], 1.1);
    drawThresholdSeries('oversold', threshCol, [], 1.1);

    // 3) 双同名 Plot / Webhook 极值色柱（渐变柱体 + 实色圆角外端帽）
    const barW1 = Math.max(2.2, Math.min(13, barSpacing - (barSpacing >= 4 ? 1.2 : 0.35)));
    const barW2 = Math.max(1.8, barW1 * 0.68);
    const liveDotCol = isLight ? '#0284c7' : '#38bdf8';

    const drawExtremeCapBar = (cx, val, obRef, osRef, isSecondary, isLiveWebhookBar) => {
      const hasExplicitRef = obRef != null || osRef != null;
      let anchor;
      let isUpper;
      if (obRef != null && val >= obRef) {
        anchor = obRef;
        isUpper = true;
      } else if (osRef != null && val <= osRef) {
        anchor = osRef;
        isUpper = false;
      } else {
        isUpper = val >= midFallback;
        anchor = isUpper ? (obRef ?? midFallback) : (osRef ?? midFallback);
      }
      const yAnchor = yOf(anchor);
      const yVal = yOf(val);
      const bw = isSecondary ? barW2 : barW1;
      const topY = Math.min(yAnchor, yVal);
      const barH = Math.max(2, Math.abs(yVal - yAnchor));
      const mainCol = isUpper
        ? (isSecondary ? redBar2Col : redBarCol)
        : (isSecondary ? greenBar2Col : greenBarCol);

      if (hasExplicitRef) {
        ctx.fillStyle = mainCol;
        ctx.fillRect(cx - bw / 2, topY, bw, barH);
      } else {
        // 渐变柱体从 0 轴向外渐变增强 + 顶部/底部实色极值帽
        const grad = ctx.createLinearGradient(0, yAnchor, 0, yVal);
        if (isUpper) {
          grad.addColorStop(0, isLight ? 'rgba(244, 63, 94, 0.10)' : 'rgba(251, 79, 104, 0.12)');
          grad.addColorStop(1, isLight ? 'rgba(244, 63, 94, 0.42)' : 'rgba(251, 79, 104, 0.46)');
        } else {
          grad.addColorStop(0, isLight ? 'rgba(16, 185, 129, 0.10)' : 'rgba(52, 211, 153, 0.12)');
          grad.addColorStop(1, isLight ? 'rgba(16, 185, 129, 0.42)' : 'rgba(52, 211, 153, 0.46)');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(cx - bw / 2, topY, bw, barH);

        const capH = Math.min(barH, Math.max(4.5, barH * 0.24));
        const capTop = isUpper ? topY : (topY + barH - capH);
        ctx.fillStyle = mainCol;
        if (ctx.roundRect && bw >= 3) {
          ctx.beginPath();
          ctx.roundRect(cx - bw / 2, capTop, bw, capH, isUpper ? [1.8, 1.8, 0, 0] : [0, 0, 1.8, 1.8]);
          ctx.fill();
        } else {
          ctx.fillRect(cx - bw / 2, capTop, bw, capH);
        }
      }

      if (isLiveWebhookBar) {
        const tipY = isUpper ? Math.max(5, yVal - 4) : Math.min(h - 5, yVal + 4);
        ctx.save();
        ctx.fillStyle = liveDotCol;
        ctx.beginPath();
        ctx.arc(cx, tipY, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      if (p.empty) continue;
      const cx = xOfBar(p, i);
      const obRef = Number.isFinite(p.overbought) ? p.overbought : fallbackOB;
      const osRef = Number.isFinite(p.oversold) ? p.oversold : fallbackOS;
      const hasP1 = Number.isFinite(p.plot1);
      const hasP2 = Number.isFinite(p.plot2);
      const isLiveBar = Boolean(p.hasWebhookLive);
      if (hasP1) drawExtremeCapBar(cx, p.plot1, obRef, osRef, false, isLiveBar);
      if (hasP2) {
        const sameSide = hasP1 && ((p.plot1 >= midFallback) === (p.plot2 >= midFallback));
        drawExtremeCapBar(cx, p.plot2, obRef, osRef, sameSide, isLiveBar && !hasP1);
      }
      if (p.extremeEvents?.length && !hasP1 && !hasP2) {
        const yMark = yOf(midFallback);
        const r = 4;
        ctx.save();
        ctx.fillStyle = isLight ? '#d97706' : '#fbbf24';
        ctx.strokeStyle = isLiveBar ? liveDotCol : (isLight ? '#92400e' : '#fef3c7');
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(cx, yMark - r);
        ctx.lineTo(cx + r, yMark);
        ctx.lineTo(cx, yMark + r);
        ctx.lineTo(cx - r, yMark);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (barSpacing >= 8) {
          ctx.fillStyle = isLight ? '#92400e' : '#fde68a';
          ctx.font = '600 8px "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText('极', cx, yMark - r - 2);
        }
        ctx.restore();
      }
    }

    // 4) 背离线阶梯线（遇空值/缺根严格断开）
    ctx.save();
    ctx.strokeStyle = stepCol;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    let stepStarted = false;
    let prevStepY = null;
    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      const v = p.empty ? null : p.divergenceLine;
      if (!Number.isFinite(v)) {
        stepStarted = false;
        prevStepY = null;
        continue;
      }
      const cx = xOfBar(p, i);
      const xLeft = cx - halfStep;
      const xRight = cx + halfStep;
      const y = Math.round(yOf(v)) + 0.5;
      if (!stepStarted) {
        ctx.moveTo(xLeft, y);
        ctx.lineTo(xRight, y);
        stepStarted = true;
      } else {
        ctx.lineTo(xLeft, prevStepY);
        ctx.lineTo(xLeft, y);
        ctx.lineTo(xRight, y);
      }
      prevStepY = y;
    }
    ctx.stroke();
    ctx.restore();

    // 5) TV 风格深灰圆角尖角气泡（独立原始顶底背离事件，方向未知一律中性）
    const drawTvCallout = (cx, tipY, label, pointDir, isNeutral) => {
      ctx.save();
      ctx.font = '600 10px "Noto Sans SC", system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const boxW = Math.max(22, Math.ceil(tw + 11));
      const boxH = 18;
      const tailH = 4.5;
      const r = 3.5;

      const bx = Math.max(padLeft + 1, Math.min(padLeft + plotW - boxW - 1, cx - boxW / 2));
      const tailX = Math.max(bx + 5, Math.min(bx + boxW - 5, cx));
      const by = pointDir === 'down'
        ? Math.max(2, tipY - tailH - boxH)
        : Math.min(h - boxH - 2, tipY + tailH);

      const fill = isNeutral
        ? (isLight ? '#5a6270' : '#475569')
        : (isLight ? '#3f4450' : '#2d3544');
      const stroke = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(148, 163, 184, 0.32)';

      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.8;

      ctx.beginPath();
      ctx.moveTo(bx + r, by);
      ctx.lineTo(bx + boxW - r, by);
      ctx.quadraticCurveTo(bx + boxW, by, bx + boxW, by + r);
      ctx.lineTo(bx + boxW, by + boxH - r);
      ctx.quadraticCurveTo(bx + boxW, by + boxH, bx + boxW - r, by + boxH);
      if (pointDir === 'down') {
        ctx.lineTo(tailX + 4, by + boxH);
        ctx.lineTo(tailX, by + boxH + tailH);
        ctx.lineTo(tailX - 4, by + boxH);
      }
      ctx.lineTo(bx + r, by + boxH);
      ctx.quadraticCurveTo(bx, by + boxH, bx, by + boxH - r);
      ctx.lineTo(bx, by + r);
      ctx.quadraticCurveTo(bx, by, bx + r, by);
      if (pointDir === 'up') {
        ctx.lineTo(tailX - 4, by);
        ctx.lineTo(tailX, by - tailH);
        ctx.lineTo(tailX + 4, by);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + boxW / 2, by + boxH / 2 + 0.5);
      ctx.restore();
    };

    const GENERIC_RAW_TOKENS = new Set(['1', 'true', 'yes', 'on', 'long', 'short', 'bull', 'bear', 'bullish', 'bearish', 'buy', 'sell', 'up', 'down', 'unknown', 'neutral', 'none']);
    for (let i = 0; i < n; i += 1) {
      const p = renderBars[i];
      if (!p.divergenceEvents?.length) continue;
      const cx = xOfBar(p, i);
      if (cx < padLeft - barSpacing || cx > padLeft + plotW + barSpacing) continue;
      p.divergenceEvents.forEach((ev, eIdx) => {
        const rawTxt = String(ev.rawLabel || '').trim();
        const useRaw = rawTxt && !GENERIC_RAW_TOKENS.has(rawTxt.toLowerCase()) && rawTxt.length <= 6;
        const label = useRaw
          ? rawTxt
          : (ev.direction === 'short' ? '空' : ev.direction === 'long' ? '多' : '中性');
        const isTop = ev.direction === 'short';
        const isBot = ev.direction === 'long';
        const isNeutral = !isTop && !isBot;

        const topAnchorVal = Math.max(
          ...[p.divergenceLine, p.plot1, p.plot2].filter((v) => Number.isFinite(v)),
          fallbackOB ?? midFallback
        );
        const botAnchorVal = Math.min(
          ...[p.divergenceLine, p.plot1, p.plot2].filter((v) => Number.isFinite(v)),
          fallbackOS ?? midFallback
        );
        const anchorVal = isTop
          ? (Number.isFinite(p.divergenceLine) ? Math.max(p.divergenceLine, Number.isFinite(p.plot1) ? p.plot1 : -Infinity) : topAnchorVal)
          : isBot
            ? (Number.isFinite(p.divergenceLine) ? Math.min(p.divergenceLine, Number.isFinite(p.plot2) ? p.plot2 : Infinity) : botAnchorVal)
            : (Number.isFinite(p.divergenceLine) ? p.divergenceLine : midFallback);

        const tipY = yOf(anchorVal) + (isBot ? eIdx * 22 : -eIdx * 22);
        drawTvCallout(cx, tipY, label, isBot ? 'up' : 'down', isNeutral);
      });
    }

    // 6) 悬浮/主图同步十字线
    if (activeHoverIdx >= 0 && activeHoverIdx < n) {
      const hb = renderBars[activeHoverIdx];
      const hx = Math.round(xOfBar(hb, activeHoverIdx)) + 0.5;
      ctx.save();
      ctx.strokeStyle = isLight ? 'rgba(71, 85, 105, 0.48)' : 'rgba(148, 163, 184, 0.48)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, 4);
      ctx.lineTo(hx, h - 4);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // 结束 plotW 裁剪

    // 7) 右侧刻度与末柱彩色胶囊值（对齐 Lightweight Charts 价格轴样式）
    if (isSparseNoThreshold) {
      ctx.save();
      ctx.font = '500 9.5px "IBM Plex Mono", ui-monospace, monospace';
      ctx.fillStyle = axisText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('+50', padLeft + plotW + 5, yOf(50));
      ctx.fillText('0', padLeft + plotW + 5, yOf(0));
      ctx.fillText('-50', padLeft + plotW + 5, yOf(-50));
      ctx.restore();
    }
    let latestPoint = null;
    for (let i = n - 1; i >= 0; i -= 1) {
      const p = renderBars[i];
      if (p.empty) continue;
      const v = Number.isFinite(p.divergenceLine) ? p.divergenceLine : (Number.isFinite(p.plot1) ? p.plot1 : p.plot2);
      if (Number.isFinite(v)) {
        latestPoint = { val: v, y: yOf(v) };
        break;
      }
    }
    if (latestPoint) {
      ctx.save();
      const valTxt = Number.isInteger(latestPoint.val) ? String(latestPoint.val) : latestPoint.val.toFixed(1).replace(/\.0$/, '');
      const pillCol = latestPoint.val > 0 ? redBarCol : latestPoint.val < 0 ? greenBarCol : (isLight ? '#475569' : '#64748b');
      const ly = Math.max(10, Math.min(h - 10, latestPoint.y));
      const px = padLeft + plotW + 3;
      ctx.font = '600 10px "IBM Plex Mono", ui-monospace, monospace';
      const tw = ctx.measureText(valTxt).width;
      const pillW = Math.max(26, Math.min(w - px - 2, tw + 8));
      const pillH = 16;
      ctx.fillStyle = pillCol;
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(px, ly - pillH / 2, pillW, pillH, 3);
        ctx.fill();
      } else {
        ctx.fillRect(px, ly - pillH / 2, pillW, pillH);
      }
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(valTxt, px + pillW / 2, ly + 0.5);
      ctx.restore();
    }
  }, [renderBars, canvasW, canvasH, theme, mobileMode, subchartModel, context, isReplayLocked, replayCutoffTs, visibleFromTs, visibleToTs, activeHoverIdx, computePlotGeometry]);

  const handlePointerAtClientX = (clientX) => {
    const canvas = canvasRef.current;
    if (!canvas || !renderBars.length) return;
    const rect = canvas.getBoundingClientRect();
    const rx = clientX - rect.left;
    const { padLeft, plotW, barIdxFromX } = computePlotGeometry(rect.width);
    if (rx < padLeft || rx > padLeft + plotW) {
      setLocalHoverBarTime(null);
      return;
    }
    const idx = barIdxFromX(rx);
    setLocalHoverBarTime(idx >= 0 ? renderBars[idx].barTime : null);
  };

  // 执行本地 CSV / JSON 历史导入（支持单周期 CSV、time_utc8,plot1,plot2 稀疏极值表及多周期 15m/1H/4H Markdown CSV 块）
  const runLocalImport = (rawStr, sourceLabel = '本地历史导入') => {
    const trimmed = String(rawStr || '').trim();
    if (!trimmed) {
      setImportNotice({ ok: false, text: '请先选择本地文件或粘贴 CSV / JSON 数据。' });
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    setLiveNowTs(nowSec);

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      const res = parseWave0822JsonEvents(trimmed, {
        exchange: context.exchange,
        symbol: context.symbol,
        interval: context.interval,
        origin: 'local_csv',
        sourceLabel,
        receivedAt: nowSec,
      });
      if (!res.ok) {
        setImportNotice({ ok: false, text: res.error });
        return;
      }
      setLastHeaderMap(null);
      setRecords((prev) => {
        const merged = mergeWave0822Records(prev, res.records, { nowSec });
        const revTxt = (merged.revisions + res.revisions) > 0
          ? `，修正冲突 ${merged.revisions + res.revisions} 条（已保留旧值与修正可见时间）`
          : '';
        const rejTxt = res.rejected.length
          ? `，拒收 ${res.rejected.length} 条（${res.rejected.slice(0, 3).map((x) => `#${x.rowNo}:${x.missingFields?.join('/') || x.reason}`).join('；')}）`
          : '';
        setImportNotice({
          ok: res.records.length > 0 || res.rejected.length === 0,
          text: `JSON 导入完成：新增 ${merged.added} 条，重复 ${merged.duplicates + res.duplicates} 条${revTxt}${rejTxt}。`,
        });
        return merged.records;
      });
      return;
    }

    const res = parseWave0822MultiBlockCsv(trimmed, {
      exchange: context.exchange,
      symbol: context.symbol,
      interval: context.interval,
      sourceLabel,
      receivedAt: nowSec,
    });
    if (!res.ok) {
      setImportNotice({ ok: false, text: res.error });
      return;
    }
    setLastHeaderMap(res.headerMap);
    setRecords((prev) => {
      const merged = mergeWave0822Records(prev, res.records, { nowSec });
      const totalRevs = merged.revisions + res.revisions;
      const blockNote = res.blocks?.length > 1
        ? `（多周期识别：${res.blocks.map((b) => `${b.interval}m:${b.count}条`).join(' / ')}）`
        : '';
      const verNote = res.versionUnverified
        ? '；原文件未带 version 列，请核实为 0822（不从 Plot 推断背离/预警）'
        : '';
      const staticNote = res.unknownFirstSeenCount > 0
        ? `；其中 ${res.unknownFirstSeenCount} 条首次可见时间未知（仅历史静态展示，不进因果回放）`
        : '';
      const revNote = totalRevs > 0
        ? `；修正冲突 ${totalRevs} 条（已保留旧值与修正可见时间，修正前复盘不变）`
        : '';
      const rejNote = res.rejected.length > 0
        ? `；拒收 ${res.rejected.length} 行（${res.rejected.slice(0, 3).map((x) => x.detail || `第 ${x.rowNo} 行:${x.reason}`).join('；')}）`
        : '';
      setImportNotice({
        ok: res.records.length > 0 || res.rejected.length === 0,
        text: `CSV 导入完成${blockNote}：新增 ${merged.added} 条，重复 ${merged.duplicates + res.duplicates} 条${revNote}${rejNote}${verNote}${staticNote}。`,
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
    const csv = buildSynthetic0822CsvForCandles(candles, { interval: context.interval });
    if (!csv) {
      setImportNotice({ ok: false, text: '当前 K 线尚未加载完成，无法对齐合成测试样例。' });
      return;
    }
    runLocalImport(csv, '合成测试样例（非真实/非私有数据）');
  };

  const handleAppendSingle = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    setLiveNowTs(nowSec);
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
      const merged = mergeWave0822Records(prev, [norm.record], { nowSec });
      if (merged.revisions > 0) {
        const rev = merged.revisionEvents[0];
        setAppendNotice({
          ok: true,
          text: `检测到同槽位内容修正（${rev.previousValue ?? 'null'} → ${rev.newValue ?? 'null'}）：已保留旧值并记录修正可见时间，修正前复盘不变。`,
        });
      } else if (merged.added > 0) {
        setAppendNotice({
          ok: true,
          text: `已追加 1 条 ${KIND_LABELS[norm.record.kind]}（方向：${directionDisplayText(norm.record.direction)}，延迟 ${formatDelaySec(norm.record.delaySec)}）。`,
        });
      } else {
        setAppendNotice({
          ok: true,
          text: '完全重复去重生效：同槽位、同首次可见时间且内容一致，未重复写入。',
        });
      }
      return merged.records;
    });
  };

  const handleAppendJson = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    setLiveNowTs(nowSec);
    const parsed = parseWave0822JsonEvents(appendJsonText, {
      origin: 'local_append',
      sourceLabel: '本地 JSON 增量追加',
      receivedAt: nowSec,
    });
    if (!parsed.ok) {
      setAppendNotice({ ok: false, text: parsed.error });
      return;
    }
    setRecords((prev) => {
      const merged = mergeWave0822Records(prev, parsed.records, { nowSec });
      const revTxt = (merged.revisions + parsed.revisions) > 0
        ? `，修正 ${merged.revisions + parsed.revisions} 条（保留旧值）`
        : '';
      setAppendNotice({
        ok: true,
        text: `JSON 增量合并完成：新增 ${merged.added} 条，重复 ${merged.duplicates + parsed.duplicates} 条${revTxt}，拒收 ${parsed.rejected.length} 条。`,
      });
      return merged.records;
    });
  };

  const alignToChartProvenance = () => {
    if (!chartProvenance.verified) return;
    userCustomizedContextRef.current = false;
    setExchange(chartProvenance.exchange);
    setTvSymbol(defaultTvSymbolForChart(chartBase, chartProvenance.marketType));
  };

  const recentEvents = useMemo(
    () => (subchartModel.overlayBlocked ? [] : [...subchartModel.visibleRecords].reverse().slice(0, 10)),
    [subchartModel.overlayBlocked, subchartModel.visibleRecords]
  );

  return (
    <section
      className={`wf0822-panel is-attached${mobileMode ? ' is-mobile' : ''}`}
      data-theme={theme}
      aria-label="波段过滤器 0822 只读副图"
    >
      {/* 极简单行顶栏：0822 标识 + 悬浮/摘要读数 + 静态/因果切 + 数据抽屉开关 */}
      <div className="wf0822-head">
        <div className="wf0822-title-row">
          <span className="wf0822-title">
            <i className={`wf0822-live-dot${apiStatus.connected ? ' is-on' : ''}`} title={`Webhook：${apiStatus.statusLabel}`} />
            0822
          </span>
          <div className="wf0822-inline-readout">
            {inspectData ? (
              <>
                <span className="is-ts">{formatUtc8DateTime(inspectData.barTime).slice(5, 16)}</span>
                {inspectData.divergenceLine != null && <span>线 <b>{inspectData.divergenceLine}</b></span>}
                {inspectData.plot1 != null && <span className="is-up">P1 <b>{Number(inspectData.plot1).toFixed(2)}</b></span>}
                {inspectData.plot2 != null && <span className="is-dn">P2 <b>{Number(inspectData.plot2).toFixed(2)}</b></span>}
                {inspectData.extremeEvents?.some((e) => e.value == null) && <span className="is-warn">极值(中性)</span>}
                {inspectData.volatilityEvents.length > 0 && <span>波动</span>}
                {inspectData.divergenceEvents.length > 0 && (
                  <span>背离 <b>{inspectData.divergenceEvents.map((e) => directionDisplayText(e.direction)).join('/')}</b></span>
                )}
                <span className="is-src">
                  {inspectData.hasWebhookLive ? 'Webhook' : '静态'}
                </span>
              </>
            ) : (
              <>
                {subchartModel.seam?.hasHistoryStatic && (
                  <span>历史 <b>{subchartModel.seam.historyBarCount}</b></span>
                )}
                {subchartModel.seam?.hasLiveWebhook && (
                  <span className="is-live">Webhook <b>+{subchartModel.seam.liveBarCount}</b></span>
                )}
                {!subchartModel.seam?.hasHistoryStatic && !subchartModel.seam?.hasLiveWebhook && (
                  <span className="is-muted">{context.exchange} · {timeframe}</span>
                )}
              </>
            )}
          </div>
          {isReplayLocked && !subchartModel.overlayBlocked && (
            <span className="wf0822-micro-tag is-warn" title={`复盘因果锁定，截止 ${formatUtc8DateTime(replayCutoffTs).slice(5, 16)}，未知首见与未来记录已自动隔离`}>
              复盘因果
            </span>
          )}
          {!isReplayLocked && !subchartModel.overlayBlocked && subchartModel.stats.unknownStaticCount > 0 && viewMode === 'static_history' && (
            <span className="wf0822-micro-tag" title="含未知首次可见时间的历史静态记录，不进因果复盘">
              静态历史
            </span>
          )}
          {!isReplayLocked && !subchartModel.overlayBlocked && subchartModel.crossExchangeRef && (
            <span className="wf0822-micro-tag is-warn" title={`跨所时间轴只读对照：主图 ${chartProvenance.exchange} 永续 ↔ 0822 ${context.exchange} 永续（非同源价格）`}>
              跨所 {context.exchange}↔{chartProvenance.exchange}
            </span>
          )}
          {!isReplayLocked && !subchartModel.overlayBlocked && subchartModel.seam?.hasUnverifiedVersion && viewMode === 'static_history' && (
            <span className="wf0822-micro-tag is-warn" title="原 CSV 未含 version 列，请确认导出自 0822（不从 Plot 推断背离/预警）">
              待核0822
            </span>
          )}
        </div>

        <div className="wf0822-head-actions">
          <div className="wf0822-seg" role="group" aria-label="视图口径切换">
            <button
              type="button"
              disabled={isReplayLocked}
              className={!isReplayLocked && viewMode === 'static_history' ? 'active' : ''}
              onClick={() => { if (!isReplayLocked) setViewMode('static_history'); }}
              title={isReplayLocked ? '复盘期间已锁定因果' : '历史静态 + Webhook 实时'}
            >
              静态
            </button>
            <button
              type="button"
              className={isReplayLocked || viewMode === 'causal_only' ? 'active' : ''}
              onClick={() => setViewMode('causal_only')}
              title="仅展示具备真实首次可见时间的因果记录"
            >
              {isReplayLocked ? '复盘' : '因果'}
            </button>
          </div>
          <button
            type="button"
            className={`wf0822-toggle-btn${toolsExpanded ? ' active' : ''}`}
            onClick={() => setToolsExpanded((v) => !v)}
            title="展开本地 CSV 导入、来源设置与 Webhook 接口"
          >
            {toolsExpanded ? '收起' : '数据'}
          </button>
        </div>
      </div>

      {/* 仅在来源不一致阻断叠加时显示单行紧凑提示与一键对齐 */}
      {subchartModel.overlayBlocked && (
        <div className="wf0822-block-strip" role="alert">
          <span className="wf0822-block-msg">{subchartModel.blockReason}</span>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {chartProvenance.verified && chartProvenance.marketType === 'perp' && context.exchange !== chartProvenance.exchange && (
              <button
                type="button"
                className="wf0822-align-btn"
                onClick={() => setAllowCrossExchangePerp(true)}
                title="仅同币种永续间按时间轴只读对照，显式标注跨所来源"
              >
                跨所时间轴对照
              </button>
            )}
            {chartProvenance.verified && (
              <button
                type="button"
                className="wf0822-align-btn"
                onClick={() => {
                  setAllowCrossExchangePerp(false);
                  alignToChartProvenance();
                }}
              >
                对齐主图（{chartProvenance.exchange}）
              </button>
            )}
          </div>
        </div>
      )}

      {/* 副图 Canvas（与主图严格共享横坐标与右价格轴，无缝衔接） */}
      <div className="wf0822-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          onPointerMove={(e) => handlePointerAtClientX(e.clientX)}
          onPointerDown={(e) => handlePointerAtClientX(e.clientX)}
          onPointerLeave={() => setLocalHoverBarTime(null)}
        />
      </div>

      {/* 可展开的数据 / 来源 / Webhook 抽屉（收起时主界面零冗余文字） */}
      {toolsExpanded && (
        <div className="wf0822-tools">
          <div className="wf0822-ctx-bar">
            <span className="wf0822-ctx-chip" title="当前周期主图实际来源">
              主图 <b>{chartProvenance.label}</b>
            </span>
            <label className="wf0822-ctx-field">
              <span>0822</span>
              <select
                value={exchange}
                onChange={(e) => {
                  userCustomizedContextRef.current = true;
                  setExchange(e.target.value);
                }}
                aria-label="0822 交易所来源"
              >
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
                onChange={(e) => {
                  userCustomizedContextRef.current = true;
                  setTvSymbol(e.target.value.toUpperCase());
                }}
                placeholder={`${chartBase}USDT.P`}
                aria-label="0822 合约代码"
              />
            </label>
            <span className="wf0822-ctx-chip">
              匹配 <b>{subchartModel.stats.visibleCount}</b> / {subchartModel.stats.barCount} 柱
            </span>
            {Number.isFinite(visibleFromTs) && Number.isFinite(visibleToTs) && (
              <span className="wf0822-ctx-chip" data-testid="wf0822-visible-range">
                {formatUtc8DateTime(visibleFromTs).slice(5, 16)} – {formatUtc8DateTime(visibleToTs).slice(5, 16)}
              </span>
            )}
            {subchartModel.stats.mismatchedCount > 0 && !subchartModel.overlayBlocked && (
              <span className="wf0822-warn-chip">隔离 {subchartModel.stats.mismatchedCount}</span>
            )}
            {subchartModel.stats.revisionCount > 0 && (
              <span className="wf0822-ctx-chip">修正 <b>{subchartModel.stats.revisionCount}</b></span>
            )}
          </div>

          <div className="wf0822-tool-tabs" role="tablist">
            {[
              ['import', 'CSV / JSON 导入'],
              ['webhook', `Webhook (${apiStatus.connected ? '已连' : '未连'})`],
              ['append', '增量测试'],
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
                仅用于导入用户合法授权、自有或获许可的本机导出数据（仅存用户本机浏览器 <code>localStorage</code>，不上传服务器、不进 Git、不写生产、不声称复刻私有算法）。支持 <code>time_utc8,plot1,plot2</code> 历史稀疏极值表（单周期或多周期 <code>15m/1H/4H</code> 批量粘贴，缺口不插值），也支持完整 TradingView CSV（含 <code>version</code> 校验、纯 OHLC 拒收、双同名 <code>Plot</code> 与独立事件列）；后续新数据可无缝通过 Webhook 实时增量衔接。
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
                    writeLocalStoredRecords([]);
                    setImportNotice({ ok: true, text: '已清空本机副图本地缓存与内存数据。' });
                  }}
                >
                  清空本机数据
                </button>
              </div>
              <textarea
                className="wf0822-textarea"
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="粘贴 time_utc8,plot1,plot2 稀疏历史极值 CSV（支持直接粘贴含 15m/1H/4H 的多段 csv 代码块）、完整 0822 CSV 或统一事件 JSON…"
              />
              {importNotice && (
                <div className={`wf0822-notice ${importNotice.ok ? 'is-ok' : 'is-err'}`}>{importNotice.text}</div>
              )}
              {lastHeaderMap && (
                <div className="wf0822-map-info">
                  列映射：time=#{lastHeaderMap.time}{lastHeaderMap.isUtc8TimeCol ? '(UTC+8)' : ''} · version={lastHeaderMap.version >= 0 ? `#${lastHeaderMap.version}` : '未提供(待核实0822)'} · 背离线=#{lastHeaderMap.divergenceLine} · 超买=#{lastHeaderMap.overbought} · 超卖=#{lastHeaderMap.oversold} · Plot1=#{lastHeaderMap.plot1} · Plot2=#{lastHeaderMap.plot2}（共 {lastHeaderMap.plotColumnsCount} 个 Plot 列） · 独立波动预警列={lastHeaderMap.volatilityEvent >= 0 ? `#${lastHeaderMap.volatilityEvent}` : '无（不猜）'} · 独立背离列={lastHeaderMap.divergenceEvent >= 0 ? `#${lastHeaderMap.divergenceEvent}` : '无（不猜）'}
                </div>
              )}
            </div>
          )}

          {activeToolTab === 'append' && (
            <div className="wf0822-tool-body">
              <div className="wf0822-legal">
                可测试本地增量追加入口：与历史导入、<code>/api/tv-events</code> 共用同一数据模型、去重与修正保留逻辑（完全相同去重；同槽位改值保留旧值并记录修正可见时间）。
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
                placeholder='或粘贴同格式 JSON：{"events":[{"exchange":"OKX","symbol":"BTCUSDT.P","interval":15,"version":"0822","kind":"volatility","direction":"unknown","barTime":1767009600,"firstSeenAt":1767010505,"receivedAt":1767010506,"value":null}]}'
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
                同源只读增量入口（对接 #8 服务端 <code>/api/tv-events</code>，不接入交易或回测）。默认关闭，需手动启用后才会携带现有页面私密认证 Bearer 发起请求，与本机导入的历史 Plot 无缝合并去重（缺口不插值）。
              </div>
              <div className="wf0822-static-warn">
                <b>联调来源边界：</b>#8 服务端仅接收 <b>BINANCE 永续（BTCUSDT.P · 5/15/60/240m）</b>；当前主图由 <code>/api/crypto-klines</code> 提供 <b>{chartProvenance.label}</b>。默认严守同源隔离；若主图为同币种永续（如 OKX 永续），可手动启用「跨所时间轴对照」并显式标注 <code>跨所</code> 查看实时 Webhook（绝不混配现货）。
                {chartBase === 'BTC' && chartProvenance.verified && chartProvenance.marketType === 'perp' && (context.exchange !== 'BINANCE' || !allowCrossExchangePerp) && chartProvenance.exchange !== 'BINANCE' && (
                  <button
                    type="button"
                    className="wf0822-align-btn"
                    style={{ marginLeft: 8 }}
                    onClick={() => {
                      userCustomizedContextRef.current = true;
                      setExchange('BINANCE');
                      setTvSymbol('BTCUSDT.P');
                      setAllowCrossExchangePerp(true);
                    }}
                  >
                    一键对接 #8（BINANCE BTCUSDT.P 跨所对照）
                  </button>
                )}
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
                  {apiStatus.connected ? ` · 新增 ${apiStatus.added} / 重复 ${apiStatus.duplicates} / 修正 ${apiStatus.revisions} / 拒收 ${apiStatus.rejected}` : ''}
                </div>
              </div>
            </div>
          )}

          {/* 最近事件台账（受复盘时点与来源核验严格约束，绝不泄漏未来或跨源记录） */}
          {recentEvents.length > 0 && (
            <div className="wf0822-ledger">
              <div className="wf0822-ledger-title">
                最近匹配事件明细（最多展示 10 条{isReplayLocked ? ` · 复盘截止 ${formatUtc8DateTime(replayCutoffTs).slice(5, 16)}` : ''}）
              </div>
              <div className="wf0822-table-scroll">
                <table className="wf0822-table">
                  <thead>
                    <tr>
                      <th>标注时间(UTC+8)</th>
                      <th>类型</th>
                      <th>方向</th>
                      <th>数值 / Plot / 修正</th>
                      <th>来源</th>
                      <th>首次可见 / 延迟</th>
                      <th>因果资格</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentEvents.map((ev) => {
                      const valParts = [];
                      if (ev.value != null) valParts.push(String(ev.value));
                      if (ev.fields?.plot1 != null) valParts.push(`Plot1:${Number(ev.fields.plot1).toFixed(2)}`);
                      if (ev.fields?.plot2 != null) valParts.push(`Plot2:${Number(ev.fields.plot2).toFixed(2)}`);
                      const valText = valParts.length ? valParts.join(' / ') : 'null';
                      return (
                        <tr key={ev.storageKey || ev.dedupKey}>
                          <td>{formatUtc8DateTime(ev.barTime).slice(5, 16)}</td>
                          <td>{KIND_LABELS[ev.kind] || ev.kind}</td>
                          <td>{ev.kind === 'divergence' ? directionDisplayText(ev.direction) : (ev.direction === 'unknown' ? '中性/未知' : ev.direction)}</td>
                          <td>
                            {valText}
                            {ev.isRevision ? ` (修正自 ${ev.previousValue ?? 'null'})` : ''}
                          </td>
                          <td>{ev.sourceLabel}</td>
                          <td>
                            {ev.firstSeenAt
                              ? `${formatUtc8DateTime(ev.firstSeenAt).slice(5)} (${formatDelaySec(ev.delaySec)})`
                              : '未知'}
                          </td>
                          <td>{ev.causalEligible ? '可因果' : '仅历史静态'}</td>
                        </tr>
                      );
                    })}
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
