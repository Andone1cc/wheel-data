// QUANT-04 第一阶段自检：波段过滤器 0822 只读副图全量回归
// 覆盖：双同名 Plot、独立原始事件不猜背离、复盘强制因果锁、主副图同坐标视野切片、
// 逐周期来源/市场类型（现货 vs 永续）硬阻断、实时双时钟（已收/未收/迟到/重连）、
// CSV 版本隔离与纯 OHLC 拒收、修正冲突保留与修正前复盘不变、阈值线缺口断开及 /api/tv-events 契约
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  WAVE_0822_VERSION,
  buildContiguousThresholdSegments,
  buildSynthetic0822CsvForCandles,
  buildTvEventsApiUrl,
  buildWave0822SubchartModel,
  directionDisplayText,
  directionShortTag,
  fetchTvEventsReadOnly,
  mergeWave0822Records,
  normalizeWave0822Record,
  parseChartSourceString,
  parseWave0822Csv,
  parseWave0822JsonEvents,
  resolveActiveChartProvenance,
  sliceCandlesForVisibleRange,
} from './src/waveFilter0822.js';

const BASE_TS = 1767009600; // 对齐 14400s (4H) / 3600s (1H) / 900s (15m) / 300s (5m)
assert.equal(BASE_TS % 14400, 0, '测试基准时间戳需对齐 4H/1H/15m');

const utc8 = (iso) => Math.floor(Date.parse(iso) / 1000);

// ── 1. CSV 映射：双同名 Plot 互不覆盖，且绝不从超买/超卖猜背离或波动预警 ──
{
  const csvNoRawEvents = [
    'time,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot',
    `${BASE_TS},48.5,35,-35,45,-45,48.5,42.0`,
    `${BASE_TS + 900},-46.2,35,-35,45,-45,-36.1,-46.2`,
  ].join('\n');

  const res = parseWave0822Csv(csvNoRawEvents, { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(res.ok, true);
  assert.equal(res.headerMap.plotColumnsCount, 2);
  assert.notEqual(res.headerMap.plot1, res.headerMap.plot2);
  assert.equal(res.records.length, 2);
  assert.equal(res.records.filter((r) => r.kind === 'divergence').length, 0);
  assert.equal(res.records.filter((r) => r.kind === 'volatility').length, 0);
  assert.equal(res.records[0].fields.plot1, 48.5);
  assert.equal(res.records[0].fields.plot2, 42.0);
  assert.equal(res.records[0].firstSeenStatus, 'unknown_static_history');
  assert.equal(res.records[0].causalEligible, false);
}

// ── 2. 独立原始事件字段：波动预警灰影 + 顶底背离方向未知显示中性 ──
{
  const csvWithRaw = [
    'time,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot,波动预警,顶底背离,背离方向',
    `${BASE_TS},38,35,-35,45,-45,38,,1,1,`,
    `${BASE_TS + 900},-39,35,-35,45,-45,,-39,0,1,long`,
    `${BASE_TS + 1800},41,35,-35,45,-45,41,,0,1,short`,
  ].join('\n');

  const res = parseWave0822Csv(csvWithRaw, { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(res.ok, true);
  const vols = res.records.filter((r) => r.kind === 'volatility');
  const divs = res.records.filter((r) => r.kind === 'divergence');
  assert.equal(vols.length, 1);
  assert.equal(divs.length, 3);
  const unknownDiv = divs.find((d) => d.barTime === BASE_TS);
  assert.equal(unknownDiv.direction, 'unknown');
  assert.ok(directionDisplayText(unknownDiv.direction).includes('中性'));
  assert.equal(directionShortTag(unknownDiv.direction), '中性');
}

// ── 3. P1 #1：主图复盘期间强制按复盘时点过滤（即使用户停在历史静态模式，未来/未知首次可见均归零） ──
{
  const t1225_12 = utc8('2026-12-25T12:00:00+08:00');
  const t1225_16 = utc8('2026-12-25T16:00:00+08:00');
  const t1226_00 = utc8('2026-12-26T00:00:00+08:00');

  const lateDiv = normalizeWave0822Record({
    exchange: 'OKX',
    symbol: 'BTCUSDT.P',
    interval: 240,
    version: '0822',
    kind: 'divergence',
    direction: 'long',
    barTime: t1225_12,
    firstSeenAt: t1226_00, // 12/26 00:00 才首次可见
    receivedAt: t1226_00,
    value: null,
  });
  const staticUnknown = normalizeWave0822Record({
    exchange: 'OKX',
    symbol: 'BTCUSDT.P',
    interval: 240,
    version: '0822',
    kind: 'sample',
    direction: 'unknown',
    barTime: t1225_12,
    firstSeenAt: null, // 未知首次可见时间
    value: -38,
  });
  assert.equal(lateDiv.ok, true);
  assert.equal(staticUnknown.ok, true);

  const recs = [lateDiv.record, staticUnknown.record];
  const ctx = { chartSymbol: 'BTC', exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240 };
  const okxProv = resolveActiveChartProvenance(
    { symbol: 'BTC', source: 'OKX Swap (BTC-USDT-SWAP)', sourceByTf: { '4h': 'OKX Swap (BTC-USDT-SWAP)' }, timeframes: { '4h': [{ time: t1225_12 }] } },
    '4h',
    'BTC'
  );

  // 点主图 12/25 16:00 复盘，即使 mode='static_history' 也必须强制进入因果锁且归零！
  const replayView = buildWave0822SubchartModel(recs, ctx, {
    mode: 'static_history',
    replayCutoffTs: t1225_16,
    liveNowTs: utc8('2026-12-29T18:45:00+08:00'),
    chartProvenance: okxProv,
  });
  assert.equal(replayView.isReplayLocked, true);
  assert.equal(replayView.mode, 'causal_only');
  assert.equal(replayView.stats.visibleCount, 0, '复盘 12/25 16:00 时不得提前展示 12/26 00:00 可见或未知首次可见记录');
  assert.equal(replayView.points.length, 0);
  assert.equal(replayView.visibleRecords.length, 0);

  // 回到实时后（replayCutoffTs = null），恢复实时静态口径
  const liveRestored = buildWave0822SubchartModel(recs, ctx, {
    mode: 'static_history',
    replayCutoffTs: null,
    liveNowTs: utc8('2026-12-29T18:45:00+08:00'),
    lastClosedBarCloseTs: utc8('2026-12-29T16:00:00+08:00'),
    chartProvenance: okxProv,
  });
  assert.equal(liveRestored.isReplayLocked, false);
  assert.equal(liveRestored.stats.visibleCount, 2, '回到实时后恢复实时视图口径');
}

// ── 4. P1 #2：主副图视野统一读取 fromTime/toTime，缩放/平移同步，无交集留空绝不回退 120 根 ──
{
  const start4h = utc8('2026-08-20T00:00:00+08:00');
  const bars800 = Array.from({ length: 800 }, (_, i) => ({ time: start4h + i * 14400 }));
  const t1216 = bars800[500].time;
  const t1225 = bars800[560].time;

  const sliced = sliceCandlesForVisibleRange(bars800, { fromTime: t1216, toTime: t1225 });
  assert.equal(sliced.visibleCandles.length, 61);
  assert.equal(sliced.visibleCandles[0].time, t1216);
  assert.equal(sliced.visibleCandles[sliced.visibleCandles.length - 1].time, t1225);
  assert.equal(sliced.startIdx, 500);

  // 无交集视野必须返回空，绝不回退到最后 120 根
  const noOverlap = sliceCandlesForVisibleRange(bars800, { fromTime: start4h - 100 * 14400, toTime: start4h - 10 * 14400 });
  assert.equal(noOverlap.visibleCandles.length, 0, '无交集时必须留空，不得回退至最后 120 根');
}

// ── 5. P1 #3：逐周期来源/市场类型严格核验（OKX vs BINANCE 阻断；Binance 现货回退绝不当永续；缺 sourceByTf 阻断） ──
{
  // 5a) Binance 现货回退识别为 spot，绝不匹配永续 BTCUSDT.P
  const binSpot = parseChartSourceString('Binance (BTCUSDT)');
  assert.equal(binSpot.parsed, true);
  assert.equal(binSpot.exchange, 'BINANCE');
  assert.equal(binSpot.marketType, 'spot', 'Binance (BTCUSDT) 来自现货 API，必须判为 spot 而非 perp');

  const binSpotProv = resolveActiveChartProvenance(
    { symbol: 'BTC', source: 'Binance (BTCUSDT)', sourceByTf: { '15m': 'Binance (BTCUSDT)' }, timeframes: { '15m': [{ time: BASE_TS }] } },
    '15m',
    'BTC'
  );
  assert.equal(binSpotProv.verified, true);
  assert.equal(binSpotProv.marketType, 'spot');

  const perpEvent = normalizeWave0822Record({
    exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822',
    kind: 'sample', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, value: 30,
  }).record;

  const spotVsPerp = buildWave0822SubchartModel(
    [perpEvent],
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'static_history', chartProvenance: binSpotProv }
  );
  assert.equal(spotVsPerp.overlayBlocked, true, 'Binance 现货主图不得叠加 BTCUSDT.P 永续事件');
  assert.equal(spotVsPerp.stats.visibleCount, 0);
  assert.ok(spotVsPerp.blockReason.includes('市场类型不一致'));

  // 5b) 主图 OKX Swap，副图改 BINANCE BTCUSDT.P -> 必须停止叠加（0 匹配）
  const okxProv = resolveActiveChartProvenance(
    { symbol: 'BTC', source: 'OKX Swap (BTC-USDT-SWAP)', sourceByTf: { '4h': 'OKX Swap (BTC-USDT-SWAP)' }, timeframes: { '4h': [{ time: BASE_TS }] } },
    '4h',
    'BTC'
  );
  const okxVsBin = buildWave0822SubchartModel(
    [perpEvent],
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 240 },
    { mode: 'static_history', chartProvenance: okxProv }
  );
  assert.equal(okxVsBin.overlayBlocked, true, '主图 OKX 与副图 BINANCE 不一致时必须停止叠加');
  assert.equal(okxVsBin.stats.visibleCount, 0);
  assert.equal(okxVsBin.points.length, 0);

  // 5c) 多周期载荷仅有汇总 source、缺少 sourceByTf -> 来源无法确认，停止叠加
  const multiSummaryOnly = resolveActiveChartProvenance(
    { symbol: 'BTC', source: 'OKX Swap (BTC-USDT-SWAP)', timeframes: { '4h': [{ time: BASE_TS }], '15m': [{ time: BASE_TS }] } },
    '15m',
    'BTC'
  );
  assert.equal(multiSummaryOnly.verified, false, '多周期仅含汇总 source 且无 sourceByTf 时不能猜测单周期来源');
  const blockedSummary = buildWave0822SubchartModel(
    [perpEvent],
    { chartSymbol: 'BTC', exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'static_history', chartProvenance: multiSummaryOnly }
  );
  assert.equal(blockedSummary.overlayBlocked, true);
  assert.equal(blockedSummary.stats.visibleCount, 0);
}

// ── 6. P1 #4：实时因果模式双时钟（仅已收 K / 含未收 K / 迟到 / 重连） ──
{
  const barOpen12 = utc8('2026-12-29T12:00:00+08:00');
  const barClose16 = utc8('2026-12-29T16:00:00+08:00'); // 末根已收盘 4H 收盘于 16:00
  const seen160010 = utc8('2026-12-29T16:00:10+08:00'); // 16:00:10 收到
  const now1845 = utc8('2026-12-29T18:45:00+08:00');    // 18:45 查看
  const late1850 = utc8('2026-12-29T18:50:00+08:00');
  const reconnect1855 = utc8('2026-12-29T18:55:00+08:00');

  const okxProv4h = resolveActiveChartProvenance(
    { symbol: 'BTC', sourceByTf: { '4h': 'OKX Swap (BTC-USDT-SWAP)' }, timeframes: { '4h': [{ time: barOpen12 }] } },
    '4h',
    'BTC'
  );
  const ctx4h = { chartSymbol: 'BTC', exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240 };

  const fourConfirmed = ['sample', 'extreme', 'volatility', 'divergence'].map((kind) =>
    normalizeWave0822Record({
      exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
      kind, direction: 'unknown', barTime: barOpen12, firstSeenAt: seen160010, receivedAt: seen160010,
      value: kind === 'sample' ? 40 : kind === 'extreme' ? 40 : null,
    }).record
  );

  // 6a) 仅有已收 K（收盘 16:00），16:00:10 收到，18:45 实时因果查看 -> 必须全部可见（4 条）
  const liveCausal = buildWave0822SubchartModel(fourConfirmed, ctx4h, {
    mode: 'causal_only',
    replayCutoffTs: null,
    liveNowTs: now1845,
    lastClosedBarCloseTs: barClose16,
    chartProvenance: okxProv4h,
  });
  assert.equal(liveCausal.stats.visibleCount, 4, '实时因果模式在 18:45 应展示 16:00 收盘、16:00:10 收到的 4 条已确认事件');

  // 6b) 含未收盘 K（16:00..20:00 在 18:45 尚未收盘）：即便 firstSeenAt=18:10 也不得进入因果模式
  const unclosedBarEvent = normalizeWave0822Record({
    exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
    kind: 'volatility', direction: 'unknown', barTime: barClose16,
    firstSeenAt: utc8('2026-12-29T18:10:00+08:00'), receivedAt: utc8('2026-12-29T18:10:01+08:00'), value: null,
  }).record;
  const withUnclosed = buildWave0822SubchartModel([...fourConfirmed, unclosedBarEvent], ctx4h, {
    mode: 'causal_only',
    replayCutoffTs: null,
    liveNowTs: now1845,
    lastClosedBarCloseTs: barClose16,
    chartProvenance: okxProv4h,
  });
  assert.equal(withUnclosed.stats.visibleCount, 4);
  assert.equal(withUnclosed.excludedUnclosed.length, 1, '未收盘 K 线的事件不得进入实时因果模式');

  // 6c) 迟到事件（firstSeenAt = 18:50）：18:45 不可见，18:55 重连后可见，但复盘 16:00 仍不可见
  const lateEvent = normalizeWave0822Record({
    exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
    kind: 'extreme', direction: 'unknown', barTime: barOpen12,
    firstSeenAt: late1850, receivedAt: reconnect1855, value: 44,
  }).record;
  const at1845 = buildWave0822SubchartModel([lateEvent], ctx4h, {
    mode: 'causal_only', replayCutoffTs: null, liveNowTs: now1845, lastClosedBarCloseTs: barClose16, chartProvenance: okxProv4h,
  });
  assert.equal(at1845.stats.visibleCount, 0, '迟到事件在 firstSeenAt 之前不可见');

  const at1855 = buildWave0822SubchartModel([lateEvent], ctx4h, {
    mode: 'causal_only', replayCutoffTs: null, liveNowTs: reconnect1855, lastClosedBarCloseTs: barClose16, chartProvenance: okxProv4h,
  });
  assert.equal(at1855.stats.visibleCount, 1, '重连后到达 liveNowTs >= firstSeenAt 立即可见');

  const replay1600 = buildWave0822SubchartModel([lateEvent], ctx4h, {
    mode: 'static_history', replayCutoffTs: barClose16, liveNowTs: reconnect1855, lastClosedBarCloseTs: barClose16, chartProvenance: okxProv4h,
  });
  assert.equal(replay1600.stats.visibleCount, 0, '重连补收的迟到事件在 16:00 复盘中仍不可见');
}

// ── 7. P1 #5：CSV 版本隔离（非 0822 整行拒收并注明行号）+ 纯 OHLC 文件拦截 ──
{
  const wrongVersionCsv = [
    'time,version,背离线,Plot,Plot,波动预警,顶底背离',
    '2026-12-25T12:00:00+08:00,0112,42,42,-42,1,多',
  ].join('\n');
  const resBadVer = parseWave0822Csv(wrongVersionCsv, { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240 });
  assert.equal(resBadVer.ok, true);
  assert.equal(resBadVer.records.length, 0, 'version=0112 整行（含 sample/volatility/divergence）必须全部拒收');
  assert.equal(resBadVer.rejected.length, 1);
  assert.equal(resBadVer.rejected[0].rowNo, 2, '拒收记录应注明具体行号');
  assert.equal(resBadVer.rejected[0].reason, 'version_mismatch');

  const pureOhlcCsv = [
    'time,open,high,low,close,volume',
    `${BASE_TS},50000,50500,49800,50200,123.4`,
  ].join('\n');
  const resOhlc = parseWave0822Csv(pureOhlcCsv, { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(resOhlc.ok, false, '纯 OHLC 文件不得生成有效 0822 指标样本');
  assert.equal(resOhlc.records.length, 0);
}

// ── 8. P2 #6：区分完全重复与内容修正冲突，保留旧值与修正可见时间，修正前复盘不变 ──
{
  const tBar = utc8('2026-12-25T12:00:00+08:00');
  const tSeen1 = utc8('2026-12-25T16:00:05+08:00');
  const tRevised = utc8('2026-12-25T20:00:00+08:00');

  const v42 = normalizeWave0822Record({
    exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
    kind: 'sample', direction: 'unknown', barTime: tBar, firstSeenAt: tSeen1, receivedAt: tSeen1, value: 42,
  }).record;
  const v42Dup = normalizeWave0822Record({
    exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
    kind: 'sample', direction: 'unknown', barTime: tBar, firstSeenAt: tSeen1, receivedAt: tSeen1, value: 42,
  }).record;
  const v35Rev = normalizeWave0822Record({
    exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240, version: '0822',
    kind: 'sample', direction: 'unknown', barTime: tBar, firstSeenAt: tSeen1, receivedAt: tRevised, value: 35,
  }).record;

  const m1 = mergeWave0822Records([], [v42], { nowSec: tSeen1 });
  assert.equal(m1.added, 1);

  const mDup = mergeWave0822Records(m1.records, [v42Dup], { nowSec: tSeen1 + 10 });
  assert.equal(mDup.duplicates, 1, '同槽位、同首次可见且同内容应判为完全重复');
  assert.equal(mDup.revisions, 0);

  const mRev = mergeWave0822Records(mDup.records, [v35Rev], { nowSec: tRevised });
  assert.equal(mRev.revisions, 1, '同槽位不同数值（42->35）不得静默去重，应记为修正');
  assert.equal(mRev.records.length, 2, '旧值 42 与修正 35 均需保留');
  assert.equal(mRev.records[1].isRevision, true);
  assert.equal(mRev.records[1].previousValue, 42);
  assert.equal(mRev.records[1].revisionSeenAt, tRevised);

  const ctx = { chartSymbol: 'BTC', exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 240 };
  // 修正前（18:00）复盘仍必须看到旧值 42！
  const beforeRev = buildWave0822SubchartModel(mRev.records, ctx, {
    mode: 'causal_only',
    replayCutoffTs: utc8('2026-12-25T18:00:00+08:00'),
  });
  assert.equal(beforeRev.points.length, 1);
  assert.equal(beforeRev.points[0].divergenceLine, 42, '修正前复盘必须保持旧值 42 不变');

  // 修正后（20:00 及之后）看到新值 35 且携带修正审计链
  const afterRev = buildWave0822SubchartModel(mRev.records, ctx, {
    mode: 'causal_only',
    replayCutoffTs: tRevised,
  });
  assert.equal(afterRev.points.length, 1);
  assert.equal(afterRev.points[0].divergenceLine, 35, '修正后应呈现新值 35');
  assert.equal(afterRev.visibleRecords[0].revisionHistory.length, 2);
}

// ── 9. P2 #7：阈值线按缺口断开，禁止补齐首尾无数据区间 ──
{
  const barsWithGap = [
    { barTime: BASE_TS, empty: true },
    { barTime: BASE_TS + 900, overbought: 35 },
    { barTime: BASE_TS + 1800, overbought: 35 },
    { barTime: BASE_TS + 2700, empty: true }, // 中间缺根
    { barTime: BASE_TS + 3600, overbought: 35 },
    { barTime: BASE_TS + 4500, empty: true },
  ];
  const segs = buildContiguousThresholdSegments(barsWithGap, 'overbought');
  assert.equal(segs.length, 2, '有值-缺根-有值必须拆成 2 条独立线段，禁止跨缺口连接');
  assert.deepEqual([segs[0].startIdx, segs[0].endIdx], [1, 2], '禁止向首端无数据区延伸');
  assert.deepEqual([segs[1].startIdx, segs[1].endIdx], [4, 4], '禁止向尾端无数据区延伸');
}

// ── 10. 同源只读 GET /api/tv-events 契约与源码边界检查 ──
{
  assert.equal(buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '15m', exchange: 'BINANCE' }).url, '/api/tv-events?symbol=BTCUSDT.P&interval=15&exchange=BINANCE');
  assert.equal(buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '4h', exchange: 'OKX' }).url, '/api/tv-events?symbol=BTCUSDT.P&interval=240&exchange=OKX');

  let called = false;
  const noAuth = await fetchTvEventsReadOnly({
    symbol: 'BTCUSDT.P', interval: 15, exchange: 'BINANCE', token: '',
    fetchImpl: async () => { called = true; return null; },
  });
  assert.equal(called, false);
  assert.equal(noAuth.statusLabel, '未连接');

  for (const status of [401, 403, 404, 501]) {
    const r = await fetchTvEventsReadOnly({
      symbol: 'BTCUSDT.P', interval: 15, exchange: 'BINANCE', token: 'ephemeral-test-token',
      fetchImpl: async () => ({ ok: false, status, headers: { get: () => 'application/json' } }),
    });
    assert.equal(r.connected, false);
    assert.equal(r.statusLabel, '未连接');
  }

  let capturedAuth = '';
  const okRes = await fetchTvEventsReadOnly({
    symbol: 'BTCUSDT.P', interval: 15, exchange: 'BINANCE', token: 'session-bearer-sample',
    fetchImpl: async (_url, init) => {
      capturedAuth = init?.headers?.Authorization || '';
      return {
        ok: true, status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          events: [
            { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822', kind: 'volatility', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, receivedAt: BASE_TS + 906, value: null },
            { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822', kind: 'extreme', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, receivedAt: BASE_TS + 906, value: 39.2 },
          ],
        }),
      };
    },
  });
  assert.equal(capturedAuth, 'Bearer session-bearer-sample');
  assert.equal(okRes.connected, true);
  assert.equal(okRes.records.length, 2);

  // 合成测试样例自洽 & 边界检查
  const dummyCandles = Array.from({ length: 50 }, (_, i) => ({ time: BASE_TS + i * 900 }));
  const sampleCsv = buildSynthetic0822CsvForCandles(dummyCandles, { interval: 15 });
  const parsedSample = parseWave0822Csv(sampleCsv, { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(parsedSample.ok, true);
  assert.equal(parsedSample.headerMap.plotColumnsCount, 2);

  const modelSrc = fs.readFileSync('./src/waveFilter0822.js', 'utf8');
  const uiSrc = fs.readFileSync('./src/WaveFilter0822Subchart.jsx', 'utf8');
  for (const src of [modelSrc, uiSrc]) {
    assert.ok(!src.includes('scanLiveForwardTrades'));
    assert.ok(!src.includes('buildSymbolTradeRecords'));
    assert.ok(!src.includes('evaluateV2Candidate'));
  }
}

console.log('✓ QUANT-04 (Stage 1 / 0822): 复盘因果锁、主副图同坐标视野、逐周期来源与现货/永续阻断、实时双时钟、CSV版本与纯OHLC拒收、修正冲突保留、阈值缺口断开与/api/tv-events契约全部通过');
