// QUANT-04 第一阶段自检：波段过滤器 0822 只读副图全量回归
// 覆盖：双同名 Plot、独立原始事件不猜背离、复盘强制因果锁、主副图同坐标视野切片、
// 逐周期来源/市场类型（现货 vs 永续）硬阻断、实时双时钟（已收/未收/迟到/重连）、
// CSV 版本隔离与纯 OHLC 拒收、修正冲突保留与修正前复盘不变、阈值线缺口断开及 /api/tv-events 契约
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { mergeKlines } from './src/cryptoSnapshot.mjs';
import {
  WAVE_0822_VERSION,
  buildContiguousThresholdSegments,
  buildSynthetic0822CsvForCandles,
  buildTvEventsApiUrl,
  buildTvHistoryApiUrl,
  buildWave0822SubchartModel,
  directionDisplayText,
  directionShortTag,
  fetchTvEventsReadOnly,
  fetchTvHistoryReadOnly,
  mergeWave0822Records,
  normalizeWave0822Record,
  parseChartSourceString,
  parseUtc8DateTimeStrict,
  parseWave0822Csv,
  parseWave0822JsonEvents,
  parseWave0822MultiBlockCsv,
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

// ── 11. P1 #2（二轮）：mergeKlines 来源/市场/合约切换必须丢弃旧前缀，绝不混合异源历史 ──
{
  const t0 = BASE_TS;
  const oldOkx = mergeKlines({}, {
    symbol: 'BTC',
    source: 'OKX Swap (BTC-USDT-SWAP)',
    sourceByTf: { '15m': 'OKX Swap (BTC-USDT-SWAP)' },
    timeframes: {
      '15m': [
        { time: t0, open: 50000, high: 50150, low: 49950, close: 50100, volume: 10 },
        { time: t0 + 900, open: 50100, high: 50250, low: 50050, close: 50200, volume: 12 },
      ],
    },
    fetchedAtByTf: { '15m': new Date((t0 + 1800) * 1000).toISOString() },
  }, true);
  assert.equal(oldOkx.timeframes['15m'].length, 2);

  // 接入时间连续的 Binance 15m 新柱：旧 OKX 前缀必须被丢弃，不能保留 2 根旧 OKX 柱并标成 Binance！
  const switchedToBin = mergeKlines(oldOkx, {
    symbol: 'BTC',
    source: 'Binance (BTCUSDT)',
    sourceByTf: { '15m': 'Binance (BTCUSDT)' },
    timeframes: {
      '15m': [
        { time: t0 + 1800, open: 50200, high: 50350, low: 50150, close: 50300, volume: 15 },
      ],
    },
    fetchedAtByTf: { '15m': new Date((t0 + 2700) * 1000).toISOString() },
  }, true);
  assert.equal(switchedToBin.timeframes['15m'].length, 1, '跨交易所切换（OKX -> Binance）必须丢弃旧 OKX 前缀');
  assert.equal(switchedToBin.timeframes['15m'][0].time, t0 + 1800);
  assert.equal(switchedToBin.sourceByTf['15m'], 'Binance (BTCUSDT)');

  // 同一交易所但市场类型切换（OKX Swap 永续 -> OKX Spot 现货）：也必须丢弃旧前缀
  const switchedMarket = mergeKlines(oldOkx, {
    symbol: 'BTC',
    source: 'OKX Spot (BTC-USDT)',
    sourceByTf: { '15m': 'OKX Spot (BTC-USDT)' },
    timeframes: {
      '15m': [
        { time: t0 + 1800, open: 50200, high: 50320, low: 50160, close: 50280, volume: 11 },
      ],
    },
    fetchedAtByTf: { '15m': new Date((t0 + 2700) * 1000).toISOString() },
  }, true);
  assert.equal(switchedMarket.timeframes['15m'].length, 1, '跨市场切换（Swap 永续 -> Spot 现货）必须丢弃旧前缀');
  assert.equal(switchedMarket.sourceByTf['15m'], 'OKX Spot (BTC-USDT)');

  // 同交易所 + 同市场 + 同合约（OKX Swap -> 直连 OKX Swap）：合法保留连续已收盘旧前缀
  const sameSourceDirect = mergeKlines(oldOkx, {
    symbol: 'BTC',
    source: '直连 OKX (BTC-USDT-SWAP)',
    sourceByTf: { '15m': '直连 OKX (BTC-USDT-SWAP)' },
    timeframes: {
      '15m': [
        { time: t0 + 1800, open: 50200, high: 50350, low: 50150, close: 50300, volume: 15 },
      ],
    },
    fetchedAtByTf: { '15m': new Date((t0 + 2700) * 1000).toISOString() },
  }, true);
  assert.equal(sameSourceDirect.timeframes['15m'].length, 2, '同所同合约同市场应保留连续已收盘旧柱（按窗口上限截断）');
  assert.deepEqual(
    sameSourceDirect.timeframes['15m'].map((b) => b.time),
    [t0 + 900, t0 + 1800],
    '同所同合约同市场应保留旧 OKX 收盘柱 t0+900 并拼接新柱 t0+1800'
  );
}

// ── 12. P1 #1（二轮）+ 联调边界：真实 api/data.js /api/crypto-klines（15m/1h/4h）-> mergeKlines -> 0822 端到端集成测试 ──
{
  const require = createRequire(import.meta.url);
  const apiHandler = require('./api/data.js');
  const origFetch = globalThis.fetch;
  const origCache = globalThis.__cryptoKlineCache;
  const origInflight = globalThis.__cryptoKlineInflight;

  const invokeCryptoKlines = async (queryUrl, mockFetch) => {
    globalThis.__cryptoKlineCache = new Map();
    globalThis.__cryptoKlineInflight = new Map();
    globalThis.fetch = mockFetch;
    let statusCode = 200;
    let body = null;
    const headers = {};
    const res = {
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      removeHeader(k) { delete headers[k.toLowerCase()]; },
      status(code) { statusCode = code; return this; },
      json(obj) { body = obj; return this; },
    };
    await apiHandler({ method: 'GET', url: queryUrl, headers: {} }, res);
    return { statusCode, body, headers };
  };

  const secByBar = { '4H': 14400, '1H': 3600, '15m': 900, '4h': 14400, '1h': 3600 };
  const makeOkxRows = (bar, count) => {
    const step = secByBar[bar];
    const endAligned = Math.floor((Date.now() / 1000) / step) * step - step;
    const rows = [];
    for (let i = 0; i < count; i += 1) {
      const t = endAligned - i * step;
      rows.push([String(t * 1000), '50000', '50120', '49900', '50080', '120', '0', '0', '1']);
    }
    return rows;
  };
  const makeBinanceSpotRows = (iv, count) => {
    const step = secByBar[iv];
    const endAligned = Math.floor((Date.now() / 1000) / step) * step - step;
    const rows = [];
    for (let i = count - 1; i >= 0; i -= 1) {
      const t = endAligned - i * step;
      rows.push([t * 1000, '50000', '50120', '49900', '50080', '120']);
    }
    return rows;
  };

  try {
    // 12a) 真实多周期响应（BTC + 4h/1h/15m）：服务端逐周期返回 sourceByTf，前端 mergeKlines -> 副图三周期全部验证通过
    const okxAllResp = await invokeCryptoKlines(
      '/api/crypto-klines?symbol=BTC&intervals=4h,1h,15m&limit=60&compact=1&refresh=1',
      async (url) => {
        const u = new URL(url);
        const bar = u.searchParams.get('bar');
        const lim = Number(u.searchParams.get('limit')) || 60;
        return { ok: true, status: 200, json: async () => ({ code: '0', data: makeOkxRows(bar, lim) }) };
      }
    );
    assert.equal(okxAllResp.statusCode, 200);
    assert.equal(okxAllResp.body.source, 'OKX Swap (BTC-USDT-SWAP)');
    assert.deepEqual(okxAllResp.body.sourceByTf, {
      '4h': 'OKX Swap (BTC-USDT-SWAP)',
      '1h': 'OKX Swap (BTC-USDT-SWAP)',
      '15m': 'OKX Swap (BTC-USDT-SWAP)',
    }, '/api/crypto-klines 必须逐周期返回实际 sourceByTf');

    // 解包 compact 并经前端 mergeKlines 归并
    const unpacked = {
      ...okxAllResp.body,
      timeframes: Object.fromEntries(
        Object.entries(okxAllResp.body.timeframes).map(([iv, arr]) => [
          iv,
          arr.map((r) => ({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] })),
        ])
      ),
    };
    const mergedPayload = mergeKlines({}, unpacked, true);

    for (const [tf, ivMin] of [['15m', 15], ['1h', 60], ['4h', 240]]) {
      const prov = resolveActiveChartProvenance(mergedPayload, tf, 'BTC');
      assert.equal(prov.verified, true, `真实 API 响应 ${tf} 必须通过逐周期来源核验`);
      assert.equal(prov.exchange, 'OKX');
      assert.equal(prov.marketType, 'perp');
      assert.equal(prov.contract, 'BTC-USDT-SWAP');

      const sampleBarTime = mergedPayload.timeframes[tf].at(-1).time;
      const okxEv = normalizeWave0822Record({
        exchange: 'OKX', symbol: 'BTCUSDT.P', interval: ivMin, version: '0822',
        kind: 'divergence', direction: 'unknown', barTime: sampleBarTime,
        firstSeenAt: sampleBarTime + ivMin * 60 + 5, receivedAt: sampleBarTime + ivMin * 60 + 6, value: null,
      }).record;

      const modelOkx = buildWave0822SubchartModel(
        [okxEv],
        { chartSymbol: 'BTC', exchange: 'OKX', symbol: 'BTCUSDT.P', interval: ivMin },
        { mode: 'causal_only', liveNowTs: sampleBarTime + ivMin * 60 + 60, lastClosedBarCloseTs: sampleBarTime + ivMin * 60, chartProvenance: prov }
      );
      assert.equal(modelOkx.overlayBlocked, false, `${tf} 同源 OKX 永续应正常叠加`);
      assert.equal(modelOkx.stats.visibleCount, 1);

      // 联调边界：#8 返回的 BINANCE BTCUSDT.P 事件在 OKX 主图上必须严格停止叠加
      const tv8Ev = normalizeWave0822Record({
        exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: String(ivMin), version: '0822',
        kind: 'volatility', direction: 'unknown', barTime: sampleBarTime,
        firstSeenAt: sampleBarTime + ivMin * 60 + 5, receivedAt: sampleBarTime + ivMin * 60 + 6, value: null,
      }).record;
      const modelBinOnOkx = buildWave0822SubchartModel(
        [tv8Ev],
        { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: ivMin },
        { mode: 'causal_only', liveNowTs: sampleBarTime + ivMin * 60 + 60, lastClosedBarCloseTs: sampleBarTime + ivMin * 60, chartProvenance: prov }
      );
      assert.equal(modelBinOnOkx.overlayBlocked, true, `${tf} #8 BINANCE 永续事件绝不得叠加到 OKX 主图`);
      assert.equal(modelBinOnOkx.stats.visibleCount, 0);
    }

    // 12b) 混合回退场景：4h/1h 命中 OKX Swap，15m 回退 Binance 现货 -> sourceByTf 如实分列且 15m 严禁把现货当永续
    const mixedResp = await invokeCryptoKlines(
      '/api/crypto-klines?symbol=BTC&intervals=4h,1h,15m&limit=60&refresh=1',
      async (url) => {
        const u = new URL(url);
        if (u.hostname === 'www.okx.com') {
          const bar = u.searchParams.get('bar');
          if (bar === '15m') return { ok: false, status: 500, json: async () => ({}) };
          return { ok: true, status: 200, json: async () => ({ code: '0', data: makeOkxRows(bar, 60) }) };
        }
        if (u.hostname === 'api.hyperliquid.xyz') {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        if (u.hostname === 'data-api.binance.vision') {
          const iv = u.searchParams.get('interval');
          return { ok: true, status: 200, json: async () => makeBinanceSpotRows(iv, 60) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      }
    );
    assert.equal(mixedResp.statusCode, 200);
    assert.equal(mixedResp.body.sourceByTf['4h'], 'OKX Swap (BTC-USDT-SWAP)');
    assert.equal(mixedResp.body.sourceByTf['1h'], 'OKX Swap (BTC-USDT-SWAP)');
    assert.equal(mixedResp.body.sourceByTf['15m'], 'Binance (BTCUSDT)');

    const mergedMixed = mergeKlines({}, mixedResp.body, true);
    const prov15Spot = resolveActiveChartProvenance(mergedMixed, '15m', 'BTC');
    assert.equal(prov15Spot.verified, true);
    assert.equal(prov15Spot.exchange, 'BINANCE');
    assert.equal(prov15Spot.marketType, 'spot', '15m 回退 Binance 现货必须识别为 spot');

    const binPerpEv = normalizeWave0822Record({
      exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822',
      kind: 'volatility', direction: 'unknown', barTime: mergedMixed.timeframes['15m'].at(-1).time,
      firstSeenAt: mergedMixed.timeframes['15m'].at(-1).time + 905, value: null,
    }).record;
    const spotBlocked = buildWave0822SubchartModel(
      [binPerpEv],
      { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
      { mode: 'static_history', chartProvenance: prov15Spot }
    );
    assert.equal(spotBlocked.overlayBlocked, true, '15m 回退 Binance 现货时严禁叠加 BINANCE BTCUSDT.P 永续事件');
    assert.ok(spotBlocked.blockReason.includes('市场类型不一致'));
  } finally {
    globalThis.fetch = origFetch;
    globalThis.__cryptoKlineCache = origCache;
    globalThis.__cryptoKlineInflight = origInflight;
  }
}

// ── 13. 稀疏历史 Plot（time_utc8,plot1,plot2 多周期块）+ Webhook 实时增量衔接回归（缺口不插值、不猜背离） ──
{
  // 13a) time_utc8 显式 UTC+8 解析精确，且普通 time 列无时区字符串仍严格拒收
  const tParsed = parseUtc8DateTimeStrict('2026-12-25 12:00');
  assert.equal(tParsed.ok, true);
  assert.equal(tParsed.sec, utc8('2026-12-25T12:00:00+08:00'));

  const bareTimeCsv = 'time,plot1,plot2\n2026-12-25 12:00,45.2,\n';
  const bareRes = parseWave0822Csv(bareTimeCsv, { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(bareRes.records.length, 0, '普通 time 列不带时区后缀仍必须严格拒收');
  assert.equal(bareRes.rejected.length, 1);

  // 13b) 多周期（15m/1H/4H）稀疏 Plot 合成样例解析：不猜背离/波动预警、标记 versionUnverified、缺口不插值
  const syntheticMultiBlock = [
    'BTC 15m 稀疏极值合成样例',
    '```csv',
    'time_utc8,plot1,plot2',
    '2026-12-29 12:00,43.5,',
    '2026-12-29 14:30,,-47.2',
    '2026-12-30 10:30,50,',
    '```',
    'BTC 1H 稀疏极值合成样例',
    '```csv',
    'time_utc8,plot1,plot2',
    '2026-12-29 14:00,44.1,',
    '```',
    'BTC 4H 稀疏极值合成样例',
    '```csv',
    'time_utc8,plot1,plot2',
    '2026-12-25 12:00,43.3,',
    '2026-12-25 16:00,50,',
    '```',
  ].join('\n');

  const multiParsed = parseWave0822MultiBlockCsv(syntheticMultiBlock, {
    exchange: 'BINANCE',
    symbol: 'BTCUSDT.P',
    interval: 15,
    sourceLabel: '合成多周期稀疏 Plot 历史',
  });
  assert.equal(multiParsed.ok, true);
  assert.equal(multiParsed.versionUnverified, true, '缺失 version 列时必须标记 versionUnverified=true 提醒核实');
  assert.equal(multiParsed.blocks.length, 3);
  assert.equal(multiParsed.records.filter((r) => r.interval === 15).length, 3);
  assert.equal(multiParsed.records.filter((r) => r.interval === 60).length, 1);
  assert.equal(multiParsed.records.filter((r) => r.interval === 240).length, 2);

  // 13c) 衔接 12/30 之后的实时 Webhook 事件（含带值 extreme、无值 extreme、volatility、方向未知 divergence）
  const whBar1 = utc8('2026-12-30T11:00:00+08:00'); // 距离 10:30 有 1 根 10:45 缺口，绝不能插值
  const whBar2 = utc8('2026-12-30T11:15:00+08:00');
  const whBar3 = utc8('2026-12-30T11:30:00+08:00');
  const whResp = await fetchTvEventsReadOnly({
    symbol: 'BTCUSDT.P',
    interval: 15,
    exchange: 'BINANCE',
    token: 'test-token',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        events: [
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: '15', version: '0822',
            kind: 'extreme', direction: 'unknown', barTime: whBar1,
            firstSeenAt: whBar1 + 904, receivedAt: whBar1 + 905, value: -44.6,
          },
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: '15', version: '0822',
            kind: 'extreme', direction: 'unknown', barTime: whBar2,
            firstSeenAt: whBar2 + 904, receivedAt: whBar2 + 905, value: null,
          },
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: '15', version: '0822',
            kind: 'divergence', direction: 'unknown', barTime: whBar3,
            firstSeenAt: whBar3 + 904, receivedAt: whBar3 + 905, value: null,
          },
        ],
      }),
    }),
  });
  assert.equal(whResp.ok, true);
  assert.equal(whResp.records.length, 3);

  const combined = mergeWave0822Records(multiParsed.records, whResp.records, { nowSec: whBar3 + 1000 });
  const provBinPerp15 = resolveActiveChartProvenance(
    { symbol: 'BTC', sourceByTf: { '15m': 'Binance UM (BTCUSDT.P)' }, timeframes: { '15m': [{ time: whBar1 }] } },
    '15m',
    'BTC'
  );
  assert.equal(provBinPerp15.verified, true);
  assert.equal(provBinPerp15.marketType, 'perp');

  // 历史静态视图：历史 Plot (3柱) + Webhook 实时 (3柱) 无缝衔接共 6 柱，中间缺口无插值、阈值分段为空、不从 Plot 猜背离
  const staticSeam = buildWave0822SubchartModel(
    combined.records,
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'static_history', liveNowTs: whBar3 + 1000, lastClosedBarCloseTs: whBar3 + 900, chartProvenance: provBinPerp15 }
  );
  assert.equal(staticSeam.overlayBlocked, false);
  assert.equal(staticSeam.points.length, 6, '15m 应仅含 3 历史极值柱 + 3 Webhook 柱，缺口不插值');
  assert.equal(staticSeam.seam.hasHistoryStatic, true);
  assert.equal(staticSeam.seam.historyBarCount, 3);
  assert.equal(staticSeam.seam.hasLiveWebhook, true);
  assert.equal(staticSeam.seam.liveBarCount, 3);
  assert.equal(staticSeam.seam.sparseExtremeOnly, true);
  assert.equal(staticSeam.seam.hasUnverifiedVersion, true);
  assert.equal(staticSeam.stats.volatilityCount, 0, '严禁从 Plot 推断波动预警');
  assert.equal(staticSeam.stats.divergenceCount, 1, '仅独立 Webhook divergence 计入背离，Plot 不推断背离');
  assert.equal(staticSeam.points.find((p) => p.barTime === whBar1).plot2, -44.6, '负值 Webhook extreme 应映射至下侧 plot2');
  assert.equal(staticSeam.points.find((p) => p.barTime === whBar2).plot1, null, '无数值 Webhook extreme 不得猜超买');
  assert.equal(staticSeam.points.find((p) => p.barTime === whBar2).plot2, null, '无数值 Webhook extreme 不得猜超卖');
  assert.equal(buildContiguousThresholdSegments(staticSeam.points, 'overbought').length, 0, '无阈值列不得虚构阈值线');

  // 因果视图 / 复盘锁：3 条历史静态 Plot（firstSeenAt=null）严格被踢出，仅放行具备真实 firstSeenAt 的 Webhook 实时记录
  const causalSeam = buildWave0822SubchartModel(
    combined.records,
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'causal_only', liveNowTs: whBar3 + 1000, lastClosedBarCloseTs: whBar3 + 900, chartProvenance: provBinPerp15 }
  );
  assert.equal(causalSeam.excludedUnknownFirstSeen.length, 3, '因果视图必须剔除全部未知 firstSeenAt 的历史静态 Plot');
  assert.equal(causalSeam.points.length, 3, '因果视图仅展示带真实 firstSeenAt 的 3 根 Webhook 实时柱');

  // 13d) 显式开启 allowCrossExchangePerp：允许同币种永续间跨所时间轴对照并显式标 crossExchangeRef=true，仍严格阻断现货
  const provOkxPerp15 = resolveActiveChartProvenance(
    { symbol: 'BTC', sourceByTf: { '15m': 'OKX Swap (BTC-USDT-SWAP)' }, timeframes: { '15m': [{ time: whBar1 }] } },
    '15m',
    'BTC'
  );
  const provBinSpot15 = resolveActiveChartProvenance(
    { symbol: 'BTC', sourceByTf: { '15m': 'Binance (BTCUSDT)' }, timeframes: { '15m': [{ time: whBar1 }] } },
    '15m',
    'BTC'
  );
  const crossAllowed = buildWave0822SubchartModel(
    combined.records,
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'static_history', liveNowTs: whBar3 + 1000, lastClosedBarCloseTs: whBar3 + 900, chartProvenance: provOkxPerp15, allowCrossExchangePerp: true }
  );
  assert.equal(crossAllowed.overlayBlocked, false, '显式开启跨所永续对照时允许 BINANCE 永续对齐 OKX 永续时间轴');
  assert.equal(crossAllowed.crossExchangeRef, true, '跨所对照必须显式返回 crossExchangeRef=true');
  assert.equal(crossAllowed.points.length, 6);

  const crossSpotBlocked = buildWave0822SubchartModel(
    combined.records,
    { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 },
    { mode: 'static_history', liveNowTs: whBar3 + 1000, lastClosedBarCloseTs: whBar3 + 900, chartProvenance: provBinSpot15, allowCrossExchangePerp: true }
  );
  assert.equal(crossSpotBlocked.overlayBlocked, true, '即使开启跨所永续对照，现货主图仍必须严禁叠加永续 0822');
}

// ── 14. 私有 /api/tv-history 鉴权、读写隔离与客户端 fetchTvHistoryReadOnly 无缝合并 ──
{
  const require = createRequire(import.meta.url);
  const apiHandler = require('./api/data.js');
  const origPwd = process.env.ACCESS_PASSWORD;
  const origRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const origRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const origStore = globalThis.__tvHistoryMemStore;

  const invokeTvHistory = async ({ method = 'GET', url = '/api/tv-history?symbol=BTCUSDT.P&exchange=BINANCE', token = '', body = undefined }) => {
    let statusCode = 200;
    let payload = null;
    const headers = {};
    const res = {
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
      removeHeader(k) { delete headers[k.toLowerCase()]; },
      status(code) { statusCode = code; return this; },
      json(obj) { payload = obj; return this; },
      end() { return this; },
    };
    const reqHeaders = token ? { authorization: `Bearer ${token}` } : {};
    await apiHandler({ method, url, headers: reqHeaders, body, socket: { remoteAddress: '127.0.0.1' } }, res);
    return { statusCode, payload, headers };
  };

  try {
    process.env.ACCESS_PASSWORD = 'test-secret-0822-pwd';
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    globalThis.__tvHistoryMemStore = new Map();

    assert.equal(buildTvHistoryApiUrl({ symbol: 'BTCUSDT.P', exchange: 'BINANCE' }).url, '/api/tv-history?symbol=BTCUSDT.P&exchange=BINANCE');

    // 14a) 未携带凭证必须返回 401，且禁用公开缓存与跨域头
    const unauth = await invokeTvHistory({ method: 'GET' });
    assert.equal(unauth.statusCode, 401, '/api/tv-history 未登录必须返回 401');
    assert.equal(unauth.headers['cache-control'], 'private, no-store');
    assert.equal(unauth.headers['access-control-allow-origin'], undefined);

    // 14b) 携带正确 Bearer POST 合成历史稀疏 Plot，再 GET 全周期与按周期过滤
    const bar15 = BASE_TS;
    const bar60 = BASE_TS + 3600;
    const postRes = await invokeTvHistory({
      method: 'POST',
      url: '/api/tv-history',
      token: 'test-secret-0822-pwd',
      body: {
        exchange: 'BINANCE',
        symbol: 'BTCUSDT.P',
        mode: 'replace',
        records: [
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822',
            kind: 'sample', direction: 'unknown', barTime: bar15, firstSeenAt: null,
            value: null, fields: { plot1: 37.5, plot2: null }, versionUnverified: true,
          },
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 60, version: '0822',
            kind: 'sample', direction: 'unknown', barTime: bar60, firstSeenAt: null,
            value: null, fields: { plot1: null, plot2: -38.2 }, versionUnverified: true,
          },
          // 非法版本应被拒收
          {
            exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '9999',
            kind: 'sample', direction: 'unknown', barTime: bar15 + 900, firstSeenAt: null,
          },
        ],
      },
    });
    assert.equal(postRes.statusCode, 200);
    assert.equal(postRes.payload.accepted, 2);
    assert.equal(postRes.payload.rejected, 1);
    assert.equal(postRes.payload.count, 2);

    const getAll = await invokeTvHistory({ method: 'GET', token: 'test-secret-0822-pwd' });
    assert.equal(getAll.statusCode, 200);
    assert.equal(getAll.payload.count, 2);

    const get60 = await invokeTvHistory({
      method: 'GET',
      url: '/api/tv-history?symbol=BTCUSDT.P&exchange=BINANCE&interval=60',
      token: 'test-secret-0822-pwd',
    });
    assert.equal(get60.statusCode, 200);
    assert.equal(get60.payload.count, 1);
    assert.equal(get60.payload.records[0].fields.plot2, -38.2);

    // 14c) 前端 fetchTvHistoryReadOnly 读取后保留静态属性并可与实时 Webhook 无缝合并
    const clientHist = await fetchTvHistoryReadOnly({
      symbol: 'BTCUSDT.P',
      exchange: 'BINANCE',
      token: 'test-secret-0822-pwd',
      fetchImpl: async (u, init) => {
        const tok = String(init?.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
        const r = await invokeTvHistory({ method: 'GET', url: u, token: tok });
        return {
          ok: r.statusCode >= 200 && r.statusCode < 300,
          status: r.statusCode,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => r.payload,
        };
      },
    });
    assert.equal(clientHist.ok, true);
    assert.equal(clientHist.records.length, 2);
    assert.equal(clientHist.records.every((r) => r.causalEligible === false), true, '私有历史未带 firstSeenAt 时仍应标为静态历史');

    // 14d) DELETE 清空后返回 0 条
    const delRes = await invokeTvHistory({ method: 'DELETE', token: 'test-secret-0822-pwd' });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.payload.count, 0);
  } finally {
    if (origPwd === undefined) delete process.env.ACCESS_PASSWORD;
    else process.env.ACCESS_PASSWORD = origPwd;
    if (origRedisUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = origRedisUrl;
    if (origRedisToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = origRedisToken;
    globalThis.__tvHistoryMemStore = origStore;
  }
}

console.log('✓ QUANT-04 (Stage 1 / 0822): 复盘因果锁、主副图同坐标视野、逐周期 API sourceByTf 集成(15m/1h/4h)、mergeKlines 跨源丢弃前缀、稀疏 Plot(time_utc8) 与 Webhook 实时衔接、私有 /api/tv-history 鉴权与自动同步、跨所永续对照守卫、实时双时钟、CSV版本与纯OHLC拒收、修正冲突保留、阈值缺口断开与/api/tv-events契约全部通过');
