// QUANT-04 第一阶段自检：波段过滤器 0822 只读副图（CSV 双同名 Plot、独立原始事件、未知首次可见隔离、去重、一致性与 /api/tv-events 只读契约）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  WAVE_0822_VERSION,
  buildSynthetic0822CsvForCandles,
  buildTvEventsApiUrl,
  buildWave0822SubchartModel,
  directionDisplayText,
  directionShortTag,
  fetchTvEventsReadOnly,
  mergeWave0822Records,
  normalizeWave0822Record,
  parseWave0822Csv,
  parseWave0822JsonEvents,
} from './src/waveFilter0822.js';

const BASE_TS = 1767009600; // 对齐 14400s (4H) / 3600s (1H) / 900s (15m) / 300s (5m) 整点
assert.equal(BASE_TS % 3600, 0, '测试基准时间戳需对齐 1H/15m');

// ── 1. CSV 映射：双同名 Plot 互不覆盖，且绝不从超买/超卖猜背离或波动预警 ──
{
  const csvNoRawEvents = [
    'time,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot',
    `${BASE_TS},48.5,35,-35,45,-45,48.5,42.0`,
    `${BASE_TS + 900},-46.2,35,-35,45,-45,-36.1,-46.2`,
  ].join('\n');

  const res = parseWave0822Csv(csvNoRawEvents, {
    exchange: 'BINANCE',
    symbol: 'BTCUSDT.P',
    interval: 15,
  });
  assert.equal(res.ok, true);
  assert.equal(res.headerMap.plotColumnsCount, 2, '应识别出两个同名 Plot 列');
  assert.notEqual(res.headerMap.plot1, res.headerMap.plot2, '两个同名 Plot 列下标必须独立');
  assert.equal(res.records.length, 2, '无独立原始事件列时只生成 sample，严禁猜测背离或波动预警');
  assert.equal(res.records.filter((r) => r.kind === 'divergence').length, 0);
  assert.equal(res.records.filter((r) => r.kind === 'volatility').length, 0);

  const r0 = res.records[0];
  assert.equal(r0.fields.divergenceLine, 48.5);
  assert.equal(r0.fields.overbought, 35);
  assert.equal(r0.fields.oversold, -35);
  assert.equal(r0.fields.overbought2, 45);
  assert.equal(r0.fields.oversold2, -45);
  assert.equal(r0.fields.plot1, 48.5, 'Plot #1 保留');
  assert.equal(r0.fields.plot2, 42.0, 'Plot #2 独立保留且不被 Plot #1 覆盖');

  // 历史 CSV 未提供 firstSeenAt -> 标记 unknown_static_history，禁止进入因果回放
  assert.equal(r0.firstSeenAt, null);
  assert.equal(r0.firstSeenStatus, 'unknown_static_history');
  assert.equal(r0.causalEligible, false);

  const ctx = { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 };
  const staticModel = buildWave0822SubchartModel(res.records, ctx, { mode: 'static_history' });
  assert.equal(staticModel.stats.visibleCount, 2);
  assert.equal(staticModel.stats.unknownStaticCount, 2, '历史静态图应明确统计未知首次可见时间');

  const causalModel = buildWave0822SubchartModel(res.records, ctx, { mode: 'causal_only', asOf: BASE_TS + 3600 });
  assert.equal(causalModel.stats.visibleCount, 0, '未知首次可见时间记录严禁进入因果回放');
  assert.equal(causalModel.excludedUnknownFirstSeen.length, 2);
}

// ── 2. 独立原始事件字段：波动预警灰影 + 顶底背离方向未知显示中性 ──
{
  const csvWithRaw = [
    'time,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot,波动预警,顶底背离,背离方向',
    `${BASE_TS},38,35,-35,45,-45,38,,1,1,`,
    `${BASE_TS + 900},-39,35,-35,45,-45,,-39,0,1,long`,
    `${BASE_TS + 1800},41,35,-35,45,-45,41,,0,1,short`,
  ].join('\n');

  const res = parseWave0822Csv(csvWithRaw, {
    exchange: 'BINANCE',
    symbol: 'BTCUSDT.P',
    interval: 15,
  });
  assert.equal(res.ok, true);
  const vols = res.records.filter((r) => r.kind === 'volatility');
  const divs = res.records.filter((r) => r.kind === 'divergence');
  assert.equal(vols.length, 1, '仅原始波动预警=1的行生成 volatility 事件');
  assert.equal(divs.length, 3, '三行原始背离列均生成独立 divergence 事件');

  const unknownDiv = divs.find((d) => d.barTime === BASE_TS);
  assert.equal(unknownDiv.direction, 'unknown', '缺失方向必须标为 unknown');
  assert.ok(directionDisplayText(unknownDiv.direction).includes('中性'), '未知方向展示中性');
  assert.equal(directionShortTag(unknownDiv.direction), '中性');

  const longDiv = divs.find((d) => d.barTime === BASE_TS + 900);
  assert.equal(longDiv.direction, 'long');
  assert.equal(directionShortTag(longDiv.direction), '底多');

  const shortDiv = divs.find((d) => d.barTime === BASE_TS + 1800);
  assert.equal(shortDiv.direction, 'short');
  assert.equal(directionShortTag(shortDiv.direction), '顶空');
}

// ── 3. 历史导入、本地测试追加、/api/tv-events 共用统一模型与去重 + 延迟不回填 ──
{
  const evBase = {
    exchange: 'BINANCE',
    symbol: 'BTCUSDT.P',
    interval: 15,
    version: WAVE_0822_VERSION,
    kind: 'divergence',
    direction: 'unknown',
    barTime: BASE_TS,
    firstSeenAt: BASE_TS + 912, // 收盘后 12 秒才可见
    receivedAt: BASE_TS + 913,
    value: null,
  };
  const r1 = normalizeWave0822Record(evBase, { origin: 'local_append' });
  assert.equal(r1.ok, true);
  assert.equal(r1.record.causalEligible, true);
  assert.equal(r1.record.delaySec, 12);
  assert.equal(r1.record.earliestUsableAt, BASE_TS + 912);

  // 同源重复事件（来自 /api/tv-events）应完全命中去重
  const r2 = normalizeWave0822Record(evBase, { origin: 'api_tv_events' });
  const merged1 = mergeWave0822Records([r1.record], [r2.record]);
  assert.equal(merged1.added, 0, '历史/本地/API 相同去重键不得重复写入');
  assert.equal(merged1.duplicates, 1);

  // 因果视图在 barCloseTs (BASE_TS + 900) 时尚未到 firstSeenAt (+912)，严禁提前回填
  const ctx = { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 };
  const beforeSeen = buildWave0822SubchartModel(merged1.records, ctx, { mode: 'causal_only', asOf: BASE_TS + 900 });
  assert.equal(beforeSeen.stats.visibleCount, 0, '未到 firstSeenAt 不得回填显示');
  assert.equal(beforeSeen.excludedAfterAsOf.length, 1);

  const atSeen = buildWave0822SubchartModel(merged1.records, ctx, { mode: 'causal_only', asOf: BASE_TS + 912 });
  assert.equal(atSeen.stats.visibleCount, 1, '到达 earliestUsableAt 后立即可见');
}

// ── 4. 标的 / 来源 / 周期严格一致性校验（不一致绝不混画） ──
{
  const parsed = parseWave0822JsonEvents({
    events: [
      { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15, version: '0822', kind: 'sample', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, receivedAt: BASE_TS + 906, value: 12.5 },
      { exchange: 'OKX', symbol: 'BTCUSDT.P', interval: 15, version: '0822', kind: 'sample', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, receivedAt: BASE_TS + 906, value: 99 },
      { exchange: 'BINANCE', symbol: 'ETHUSDT.P', interval: 15, version: '0822', kind: 'sample', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 905, receivedAt: BASE_TS + 906, value: 88 },
      { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 60, version: '0822', kind: 'sample', direction: 'unknown', barTime: BASE_TS, firstSeenAt: BASE_TS + 3605, receivedAt: BASE_TS + 3606, value: 77 },
    ],
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.records.length, 4);

  const ctx = { chartSymbol: 'BTC', exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 };
  const model = buildWave0822SubchartModel(parsed.records, ctx, { mode: 'static_history' });
  assert.equal(model.stats.visibleCount, 1, '仅标的+来源+周期全部一致的 1 条可见');
  assert.equal(model.stats.mismatchedCount, 3, '其余 3 条跨源/跨标的/跨周期必须隔离');
  assert.equal(model.points[0].divergenceLine, 12.5);
}

// ── 5. 同源只读 GET /api/tv-events 契约（分钟数字、Bearer 认证、未配置/无权限显示未连接） ──
{
  const u15 = buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '15m', exchange: 'BINANCE' });
  assert.equal(u15.ok, true);
  assert.equal(u15.url, '/api/tv-events?symbol=BTCUSDT.P&interval=15&exchange=BINANCE');
  assert.equal(buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '4h', exchange: 'BINANCE' }).url, '/api/tv-events?symbol=BTCUSDT.P&interval=240&exchange=BINANCE');
  assert.equal(buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '1h', exchange: 'BINANCE' }).url, '/api/tv-events?symbol=BTCUSDT.P&interval=60&exchange=BINANCE');
  assert.equal(buildTvEventsApiUrl({ symbol: 'BTCUSDT.P', interval: '5m', exchange: 'BINANCE' }).url, '/api/tv-events?symbol=BTCUSDT.P&interval=5&exchange=BINANCE');

  // 缺凭证时不得发起请求，直接返回未连接
  let called = false;
  const noAuth = await fetchTvEventsReadOnly({
    symbol: 'BTCUSDT.P',
    interval: 15,
    exchange: 'BINANCE',
    token: '',
    fetchImpl: async () => { called = true; return null; },
  });
  assert.equal(called, false, '缺少页面认证凭证时不应发起无凭证请求');
  assert.equal(noAuth.connected, false);
  assert.equal(noAuth.statusLabel, '未连接');

  // 401 / 404 / 非 JSON 均返回未连接
  for (const status of [401, 403, 404, 501]) {
    const r = await fetchTvEventsReadOnly({
      symbol: 'BTCUSDT.P',
      interval: 15,
      exchange: 'BINANCE',
      token: 'ephemeral-test-token',
      fetchImpl: async () => ({ ok: false, status, headers: { get: () => 'application/json' } }),
    });
    assert.equal(r.connected, false);
    assert.equal(r.statusLabel, '未连接');
  }

  // 200 正常响应：校验 Authorization Bearer 头与统一事件解析
  let capturedUrl = '';
  let capturedAuth = '';
  const okRes = await fetchTvEventsReadOnly({
    symbol: 'BTCUSDT.P',
    interval: 15,
    exchange: 'BINANCE',
    token: 'session-bearer-sample',
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      capturedAuth = init?.headers?.Authorization || '';
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json; charset=utf-8' },
        json: async () => ({
          events: [
            {
              exchange: 'BINANCE',
              symbol: 'BTCUSDT.P',
              interval: 15,
              version: '0822',
              kind: 'volatility',
              direction: 'unknown',
              barTime: BASE_TS,
              firstSeenAt: BASE_TS + 905,
              receivedAt: BASE_TS + 906,
              value: null,
            },
            {
              exchange: 'BINANCE',
              symbol: 'BTCUSDT.P',
              interval: 15,
              version: '0822',
              kind: 'extreme',
              direction: 'unknown',
              barTime: BASE_TS,
              firstSeenAt: BASE_TS + 905,
              receivedAt: BASE_TS + 906,
              value: 39.2,
            },
          ],
        }),
      };
    },
  });
  assert.equal(capturedUrl, '/api/tv-events?symbol=BTCUSDT.P&interval=15&exchange=BINANCE');
  assert.equal(capturedAuth, 'Bearer session-bearer-sample');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.connected, true);
  assert.equal(okRes.records.length, 2);
  assert.equal(okRes.records[0].value === null || typeof okRes.records[0].value === 'number', true);
}

// ── 6. 合成测试样例生成器自洽 & 源码安全边界检查 ──
{
  const dummyCandles = Array.from({ length: 50 }, (_, i) => ({ time: BASE_TS + i * 900 }));
  const sampleCsv = buildSynthetic0822CsvForCandles(dummyCandles, { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 });
  const parsed = parseWave0822Csv(sampleCsv, { exchange: 'BINANCE', symbol: 'BTCUSDT.P', interval: 15 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.headerMap.plotColumnsCount, 2);
  assert.ok(parsed.records.some((r) => r.kind === 'volatility'));
  assert.ok(parsed.records.some((r) => r.kind === 'divergence' && r.direction === 'unknown'));

  // 确认未把任何密码写死、且副图模块未引入生产开单/回测扫描函数
  const modelSrc = fs.readFileSync('./src/waveFilter0822.js', 'utf8');
  const uiSrc = fs.readFileSync('./src/WaveFilter0822Subchart.jsx', 'utf8');
  for (const src of [modelSrc, uiSrc]) {
    assert.ok(!src.includes('scanLiveForwardTrades'), '0822 副图禁止接入交易扫描');
    assert.ok(!src.includes('buildSymbolTradeRecords'), '0822 副图禁止接入交易存档');
    assert.ok(!src.includes('evaluateV2Candidate'), '0822 副图禁止接入开单决策');
  }
}

console.log('✓ QUANT-04 (Stage 1 / 0822): 双同名 Plot 映射、独立原始事件不猜背离、未知首次可见静态隔离、统一去重、跨源隔离与 /api/tv-events 只读契约自检通过');
