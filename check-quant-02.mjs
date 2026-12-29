// QUANT-02 自动化回归自检（纯离线、无网络依赖）
// 验证：
// 1) 4H 关键位稳定性对照算法：因果无未来函数、未收盘排除、滞回保留/同区升级/失效/远端替换、与生产 v10 完全隔离
// 2) 历史 4H 观察点复盘：asOfLevels 严格冻结在波段起点，不受未来 K 线影响，编号与命中/近位一致
// 3) 叠 Buff 逐项条件清单：5 项齐全，缺数据 / 仅观察 / 逆势0.2% / 宽档预览绝不输出“可开单”
import assert from 'node:assert/strict';
import {
  analyzeSingleTimeframe,
  detectMajor4hLevels,
  detectStableMajor4hLevels,
  stepStable4hLevels,
  compareMajor4hLevelSets,
  detect4hWatchSignals,
  inspectClosedSetup,
  scanLiveForwardTrades,
} from './src/cryptoQuant.js';
import {
  buildBuffChecklist,
  computeKeyLevelDistances,
  formatKeyLevelExtDist,
} from './src/cryptoSnapshot.mjs';

function makeSynthetic4h(count = 260, seed = 42) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const bars = [];
  const start = 1760000000 - (1760000000 % 14400);
  let p = 50000;
  for (let i = 0; i < count; i += 1) {
    // 叠加周期波段 + 随机扰动，确保产生多个 4H 关键位与超买超卖观察点
    const wave = Math.sin(i / 6.5) * 0.016 + Math.cos(i / 17) * 0.010;
    const open = p;
    const close = Math.max(1000, open * (1 + wave + (rnd() - 0.5) * 0.018));
    const high = Math.max(open, close) * (1 + 0.004 + rnd() * 0.011);
    const low = Math.min(open, close) * (1 - 0.004 - rnd() * 0.011);
    bars.push({ time: start + i * 14400, open, high, low, close, volume: 100 });
    p = close;
  }
  return bars;
}

// ── 1. 稳定算法：确定性、无未来函数、排除未收盘 K 线 ──
{
  const bars = makeSynthetic4h(280, 101);
  const cutoffIdx = 240;
  const closeTs = bars[cutoffIdx].time + 14400;

  const base1 = detectStableMajor4hLevels(bars.slice(0, cutoffIdx + 1), closeTs, 'BTC');
  const base2 = detectStableMajor4hLevels(bars.slice(0, cutoffIdx + 1), closeTs, 'BTC');
  assert.deepEqual(base1, base2, 'QUANT-02: detectStableMajor4hLevels 应完全确定');
  assert.ok(base1.length > 0 && base1.length <= 6, 'QUANT-02: 稳定关键位数量应在 1..6 之间');

  // 篡改 cutoffIdx 之后的全部未来 K 线，结果必须与原结果一致
  const withWildFuture = bars.map((b, idx) => (idx <= cutoffIdx ? b : {
    ...b,
    open: b.open * 1.35,
    high: b.high * 1.45,
    low: b.low * 0.65,
    close: b.close * 1.32,
  }));
  const afterFuture = detectStableMajor4hLevels(withWildFuture, closeTs, 'BTC');
  assert.deepEqual(afterFuture, base1, 'QUANT-02: 稳定算法绝不能泄露未来 K 线');

  // 传入未收盘的当根 4H（closeTs = lastBar.time + 7200），必须被排除
  const midCloseTs = bars[cutoffIdx].time + 7200;
  const prevClosedTs = bars[cutoffIdx - 1].time + 14400;
  assert.deepEqual(
    detectStableMajor4hLevels(bars.slice(0, cutoffIdx + 1), midCloseTs, 'BTC'),
    detectStableMajor4hLevels(bars.slice(0, cutoffIdx), prevClosedTs, 'BTC'),
    'QUANT-02: 稳定算法必须排除未收盘 4H K 线'
  );
}

// ── 2. stepStable4hLevels 规则单测：滞回保留、同区升级、失效移除、满槽远端替换 ──
{
  const mkLv = (price, role, touchCount, score, opts = {}) => ({
    price,
    bandLow: price * 0.996,
    bandHigh: price * 1.004,
    role,
    kind: opts.kind || (role === 'RES' ? '箱体上沿' : role === 'SUP' ? '箱体下沿' : '支阻互换'),
    touchCount,
    firstTime: 1760000000,
    lastTime: 1765000000,
    touches: Array.from({ length: touchCount }, (_, i) => ({ time: 1760000000 + i * 86400, price, kind: role === 'RES' ? 'H' : 'L' })),
    isRangeExtreme: Boolean(opts.isRangeExtreme),
    isSinglePivot: Boolean(opts.isSinglePivot),
    score,
  });

  // 2a) 动态 minSpacing 轻微放大（2.60%）导致新强位 48750 与旧位 50000 仅距 2.50% < minSpacing：
  // 稳定规则应保留 50000（>= retainSpacing 1.872%），并接纳 48750，同时挤掉远端 >12% 的弱位 59000
  const spot = 49100;
  const prevActive = [
    mkLv(59000, 'RES', 2, 10.2), // 远端 +20.2%，非极值，满槽时可让位
    mkLv(54500, 'RES', 3, 12.1, { isRangeExtreme: true }),
    mkLv(52000, 'FLIP', 3, 11.8),
    mkLv(50000, 'FLIP', 3, 11.4), // 目标：不可被 48750 抖动挤掉
    mkLv(45500, 'SUP', 3, 11.9),
    mkLv(42500, 'SUP', 4, 13.0, { isRangeExtreme: true }),
  ];
  const newNear = mkLv(48750, 'SUP', 3, 12.7);
  const raw = {
    spot,
    clusterTol: 0.010,
    minSpacing: 0.026, // |50000-48750|/48750 = 2.56% < 2.60%，无状态 v10 会丢弃 50000
    scored: [newNear, ...prevActive],
    singleExtras: [],
    v10Levels: [newNear, prevActive[0], prevActive[1], prevActive[2], prevActive[4], prevActive[5]],
  };
  const next = stepStable4hLevels(prevActive, raw);
  assert.equal(next.length, 6, 'QUANT-02: 满槽后仍维持最多 6 条');
  assert.ok(next.some((l) => Math.abs(l.price - 50000) < 1), 'QUANT-02: 50000 应在 minSpacing 轻微抖动下被滞回保留');
  assert.ok(next.some((l) => Math.abs(l.price - 48750) < 1), 'QUANT-02: 近现价 3 触强位 48750 应按 retainSpacing 共存入列');
  assert.ok(!next.some((l) => Math.abs(l.price - 59000) < 1), 'QUANT-02: 远端 >12% 弱位 59000 应让位而非挤掉近现价已保留位');

  // 对照工具 compareMajor4hLevelSets 应识别出 retainedOnly = [50000], droppedInStable = [59000]
  const cmp = compareMajor4hLevelSets(raw.v10Levels, next);
  assert.equal(cmp.same, false);
  assert.equal(cmp.retainedOnly.length, 1);
  assert.ok(Math.abs(cmp.retainedOnly[0].price - 50000) < 1);
  assert.equal(cmp.droppedInStable.length, 1);
  assert.ok(Math.abs(cmp.droppedInStable[0].price - 59000) < 1);

  // 2b) 同区升级：旧位是弱 2 触 49500 (score 8.0)，同区内出现更强 3 触 49700 (score 11.5)
  const prevWeak = [mkLv(49500, 'FLIP', 2, 8.0)];
  const stronger = mkLv(49700, 'FLIP', 3, 11.5);
  const upgraded = stepStable4hLevels(prevWeak, {
    spot: 49200,
    clusterTol: 0.010,
    minSpacing: 0.025,
    scored: [stronger, prevWeak[0]],
    singleExtras: [],
  });
  assert.equal(upgraded.length, 1);
  assert.ok(Math.abs(upgraded[0].price - 49700) < 1, 'QUANT-02: 同区出现更强多触点应允许平滑升级');

  // 2c) 失效移除：旧位已跌出 raw.scored/singleExtras（如 bodyCross >= 4 或超 22%），必须立即移除
  const invalidated = stepStable4hLevels([mkLv(50000, 'FLIP', 3, 11.4)], {
    spot: 49200,
    clusterTol: 0.010,
    minSpacing: 0.025,
    scored: [mkLv(45000, 'SUP', 3, 12.0)],
    singleExtras: [],
  });
  assert.ok(!invalidated.some((l) => Math.abs(l.price - 50000) < 1), 'QUANT-02: 失效关键位必须被移除');
  assert.ok(invalidated.some((l) => Math.abs(l.price - 45000) < 1), 'QUANT-02: 有效新位应补入');
}

// ── 3. 生产 v10 隔离校验：scanLiveForwardTrades 默认与显式 'v10' 完全一致 ──
{
  const bars4h = makeSynthetic4h(260, 77);
  // 从 4H 拆分合成 1H 与 15m，用于检验 inspectClosedSetup 与 scanLiveForwardTrades 默认隔离
  const bars1h = [];
  const bars15m = [];
  for (const b of bars4h.slice(-120)) {
    for (let h = 0; h < 4; h += 1) {
      const t1 = b.time + h * 3600;
      const o = h === 0 ? b.open : b.open + ((b.close - b.open) * h) / 4;
      const c = h === 3 ? b.close : b.open + ((b.close - b.open) * (h + 1)) / 4;
      bars1h.push({ time: t1, open: o, high: Math.max(o, c, b.high * 0.999), low: Math.min(o, c, b.low * 1.001), close: c, volume: 25 });
      for (let q = 0; q < 4; q += 1) {
        const t15 = t1 + q * 900;
        const o15 = o + ((c - o) * q) / 4;
        const c15 = o + ((c - o) * (q + 1)) / 4;
        bars15m.push({ time: t15, open: o15, high: Math.max(o15, c15) * 1.001, low: Math.min(o15, c15) * 0.999, close: c15, volume: 6 });
      }
    }
  }
  const tfMap = { '4h': bars4h, '1h': bars1h, '15m': bars15m };
  const lastCloseTs = bars15m[bars15m.length - 1].time + 900;
  const prodDefault = scanLiveForwardTrades(tfMap, 'BTC', { afterTs: bars4h[200].time, nowSec: lastCloseTs });
  const prodExplicit = scanLiveForwardTrades(tfMap, 'BTC', { afterTs: bars4h[200].time, nowSec: lastCloseTs, levelMode: 'v10' });
  assert.deepEqual(prodDefault, prodExplicit, 'QUANT-02: 生产默认扫描必须与 levelMode=v10 完全一致');

  const setup = inspectClosedSetup(tfMap, 'BTC', lastCloseTs);
  assert.ok(Array.isArray(setup.levels), 'QUANT-02: inspectClosedSetup 保留生产 levels');
  assert.ok(Array.isArray(setup.stableLevels), 'QUANT-02: inspectClosedSetup 暴露隔离 stableLevels');
  assert.ok(Array.isArray(setup.stableZones), 'QUANT-02: inspectClosedSetup 暴露隔离 stableZones');
  assert.ok(setup.levelComparison && typeof setup.levelComparison.same === 'boolean', 'QUANT-02: inspectClosedSetup 暴露 levelComparison');
}

// ── 4. 历史 4H 观察点复盘：asOfLevels 严格冻结在波段起点且不受未来 K 线影响 ──
{
  const bars = makeSynthetic4h(280, 303);
  const cutoff = 235;
  const earlySlice = bars.slice(0, cutoff);
  const earlyNowSec = earlySlice[earlySlice.length - 1].time + 14400;
  const earlyTf = analyzeSingleTimeframe(earlySlice, '4h', { nowSec: earlyNowSec });
  const earlySignals = detect4hWatchSignals(earlySlice, earlyTf.osc, earlyTf.ema200, null, earlyNowSec);
  const confirmedEarly = earlySignals.filter((s) => s.confirmedAt != null);
  assert.ok(confirmedEarly.length > 0, 'QUANT-02: 合成 4H 行情应产生已确认的历史观察信号');

  // 在未来追加 45 根剧烈单边拉升 K 线，改变最新 4H 关键位集合
  const extended = earlySlice.concat(
    bars.slice(cutoff).map((b, idx) => {
      const mul = 1 + (idx + 1) * 0.008;
      return { ...b, open: b.open * mul, high: b.high * mul, low: b.low * mul, close: b.close * mul };
    })
  );
  const laterNowSec = extended[extended.length - 1].time + 14400;
  const laterTf = analyzeSingleTimeframe(extended, '4h', { nowSec: laterNowSec });
  const laterSignals = detect4hWatchSignals(extended, laterTf.osc, laterTf.ema200, null, laterNowSec);
  const laterByStart = new Map(laterSignals.map((s) => [s.startTime, s]));

  for (const sig of confirmedEarly) {
    assert.ok(Array.isArray(sig.asOfLevels), `QUANT-02: 历史观察 ${sig.id} 必须携带 asOfLevels`);
    // 复盘关键位必须等于 startTime 当时可见的 detectMajor4hLevels，而不是最新关键位
    const expectedAtStart = detectMajor4hLevels(earlySlice, sig.startTime, 'BTC');
    assert.equal(sig.asOfLevels.length, expectedAtStart.length, `QUANT-02: ${sig.id} asOfLevels 数量应与波段起点一致`);
    for (let i = 0; i < expectedAtStart.length; i += 1) {
      assert.equal(sig.asOfLevels[i].price, expectedAtStart[i].price, `QUANT-02: ${sig.id} asOfLevels[${i}] 价格应冻结在波段起点`);
      assert.ok(sig.asOfLevels[i].code, `QUANT-02: ${sig.id} asOfLevels[${i}] 应携带固定编号`);
    }
    if (sig.hitLevel && sig.hitLevel.code !== '200') {
      assert.ok(
        sig.asOfLevels.some((lv) => lv.code === sig.hitLevel.code && Math.abs(lv.price - sig.hitLevel.price) < 1e-6),
        `QUANT-02: ${sig.id} hitLevel 必须与 asOfLevels 编号与价格完全一致`
      );
    }
    if (sig.nearestLevel && sig.nearestLevel.code !== '200') {
      assert.ok(
        sig.asOfLevels.some((lv) => lv.code === sig.nearestLevel.code && Math.abs(lv.price - sig.nearestLevel.price) < 1e-6),
        `QUANT-02: ${sig.id} nearestLevel 必须与 asOfLevels 编号与价格完全一致`
      );
    }
    const later = laterByStart.get(sig.startTime);
    if (later) {
      assert.deepEqual(later.asOfLevels, sig.asOfLevels, `QUANT-02: 追加未来 K 线后，${sig.id} 的 asOfLevels 必须保持不变`);
      assert.deepEqual(later.hitLevel, sig.hitLevel, `QUANT-02: 追加未来 K 线后，${sig.id} 的 hitLevel 必须保持不变`);
      assert.deepEqual(later.nearestLevel, sig.nearestLevel, `QUANT-02: 追加未来 K 线后，${sig.id} 的 nearestLevel 必须保持不变`);
    }
  }
}

// ── 5. 叠 Buff 逐项条件清单：缺数据 / 仅观察 / 逆势观察轨 / 宽档预览绝不显示“可开单” ──
{
  const expectedKeys = ['pos4h', 'trend4h', 'struct1h', 'pat15m', 'orderState'];
  const baseTf = {
    tf4: { aboveEma200: true, lastEma21: 51000, lastEma200: 49000, osc: [{ value: -32, rsi: 34 }] },
    tf1: { spot: 50200, lastEma21: 50000, pattern1h: { doubleBottom: null, doubleTop: null } },
    tf15: { spot: 50150, lastEma21: 50050, pattern15m: { doubleBottom: null, doubleTop: null } },
    levels: [{ price: 49800, role: 'SUP', kind: '箱体下沿', touchCount: 3 }],
    zones: [],
    stableZones: [],
    candidate: null,
    comparison: { hits: 0, grade: 'C', excludeProbe: false },
  };

  // 5a) 缺数据
  const missing = buildBuffChecklist({ reason: '15m 行情未完成更新', closeTs: 0 }, 'LONG');
  assert.deepEqual(missing.items.map((i) => i.key), expectedKeys);
  assert.equal(missing.canOpen, false);
  assert.equal(missing.statusCode, 'DATA_MISSING');
  assert.ok(!missing.statusText.includes('可开单'), '缺数据时绝不能出现“可开单”');

  // 5b) 仅观察区（v10 WATCH）
  const watchOnly = buildBuffChecklist({
    ...baseTf,
    zones: [{ side: 'LONG', kind: '箱体下沿', level: 49800, price: 50020, gap: 0.0044, zone: 'WATCH' }],
  }, 'LONG');
  assert.equal(watchOnly.canOpen, false);
  assert.equal(watchOnly.statusCode, 'WATCH_ONLY');
  assert.ok(!watchOnly.statusText.includes('可开单'), '仅观察区时绝不能出现“可开单”');

  // 5c) 稳定对照观察区（生产未命中）
  const shadowWatch = buildBuffChecklist({
    ...baseTf,
    stableZones: [{ side: 'LONG', kind: '支阻互换', level: 48697.2, price: 48676.5, gap: -0.00042, zone: 'TEST' }],
  }, 'LONG');
  assert.equal(shadowWatch.canOpen, false);
  assert.equal(shadowWatch.statusCode, 'WATCH_ONLY');
  assert.ok(!shadowWatch.statusText.includes('可开单'), '仅稳定对照命中时绝不能出现“可开单”');

  // 5d) 逆势 0.2% 观察轨
  const probeOnly = buildBuffChecklist({
    ...baseTf,
    candidate: {
      side: 'LONG',
      isCounterProbe: true,
      missingReason: '缺15m强背离',
      matched: { label: '4H 支阻互换 48697.2' },
      sizingTag: '逆势试探 0.2%',
      bAlready: false,
      cAlready: false,
      rsi15Strong: false,
    },
  }, 'LONG');
  assert.equal(probeOnly.canOpen, false);
  assert.equal(probeOnly.statusCode, 'PROBE_ONLY');
  assert.ok(!probeOnly.statusText.includes('可开单'), '逆势 0.2% 观察轨绝不能出现“可开单”');

  // 5e) 宽档仅预览
  const formalCand = {
    side: 'LONG',
    isCounterProbe: false,
    matched: { label: '4H 箱体下沿 49800' },
    sizingTag: '顺势A级 1.0%',
    bAlready: true,
    cAlready: false,
    rsi15Strong: true,
  };
  const widePreview = buildBuffChecklist({ ...baseTf, candidate: formalCand }, 'LONG', { stopTier: 'WIDE' });
  assert.equal(widePreview.canOpen, false);
  assert.equal(widePreview.statusCode, 'WIDE_PREVIEW');
  assert.ok(!widePreview.statusText.includes('可开单'), '宽档仅预览绝不能出现“可开单”');

  // 5f) 正式主档候选
  const formalOk = buildBuffChecklist({ ...baseTf, candidate: formalCand }, 'LONG', { stopTier: 'PRIMARY' });
  assert.equal(formalOk.canOpen, true);
  assert.equal(formalOk.statusCode, 'CANDIDATE');
  assert.equal(formalOk.items.length, 5);
}

// ── 6. 满 6 槽边界单测：全近端（≤12%）绝不替换；仅当存在 >12% 远端非极值时才替换 ──
{
  const mkLv = (price, role, touchCount, score, opts = {}) => ({
    price,
    bandLow: price * 0.996,
    bandHigh: price * 1.004,
    role,
    kind: role === 'RES' ? '箱体上沿' : role === 'SUP' ? '箱体下沿' : '支阻互换',
    touchCount,
    firstTime: 1760000000,
    lastTime: 1765000000,
    touches: Array.from({ length: touchCount }, (_, i) => ({ time: 1760000000 + i * 86400, price, kind: role === 'RES' ? 'H' : 'L' })),
    isRangeExtreme: Boolean(opts.isRangeExtreme),
    isSinglePivot: Boolean(opts.isSinglePivot),
    score,
  });

  // 6a) 6 槽全部在 ≤12% 近端内：即使新候选分数远高（30.0 vs 8.0），也严禁替换任何近端已保留位
  const spot = 50000;
  const sixNear = [
    mkLv(55500, 'RES', 2, 8.0),  // +11.0% (≤12%)
    mkLv(53500, 'RES', 2, 8.5),  // +7.0%
    mkLv(51600, 'FLIP', 2, 9.0), // +3.2%
    mkLv(48500, 'FLIP', 2, 8.2), // -3.0%
    mkLv(46500, 'SUP', 2, 8.4),  // -7.0%
    mkLv(44500, 'SUP', 2, 8.1),  // -11.0% (≤12%)
  ];
  const superStrongNear = mkLv(50100, 'FLIP', 5, 30.0); // 距各槽 ≥2.9%，分数碾压，但 6 槽全为近端
  const resAllNear = stepStable4hLevels(sixNear, {
    spot,
    clusterTol: 0.008,
    minSpacing: 0.025,
    scored: [superStrongNear, ...sixNear],
    singleExtras: [],
  });
  assert.equal(resAllNear.length, 6);
  assert.ok(!resAllNear.some((l) => Math.abs(l.price - 50100) < 1), 'QUANT-02: 满 6 槽且全在 ≤12% 近端时绝不能挤掉近端已保留位');
  for (const prev of sixNear) {
    assert.ok(resAllNear.some((l) => Math.abs(l.price - prev.price) < 1), `QUANT-02: 近端已保留位 ${prev.price} 不应被替换`);
  }

  // 6b) 若有 >12% 远端非极值老线（57500, +15%），近端新候选（50100）应仅替换该远端非极值位
  const fiveNearOneFar = [
    mkLv(57500, 'RES', 2, 9.5),  // +15.0% (>12%, 非极值，应被替换)
    ...sixNear.slice(1),
  ];
  const resWithFar = stepStable4hLevels(fiveNearOneFar, {
    spot,
    clusterTol: 0.008,
    minSpacing: 0.025,
    scored: [superStrongNear, ...fiveNearOneFar],
    singleExtras: [],
  });
  assert.equal(resWithFar.length, 6);
  assert.ok(resWithFar.some((l) => Math.abs(l.price - 50100) < 1), 'QUANT-02: 存在 >12% 远端非极值老线时，近端强位应替换之');
  assert.ok(!resWithFar.some((l) => Math.abs(l.price - 57500) < 1), 'QUANT-02: 远端 >12% 非极值位 57500 应被替换出列');

  // 6c) 若远端 >12% 是箱体极值（isRangeExtreme: true），同样受保护不可替换
  const fiveNearOneFarExtreme = [
    mkLv(57500, 'RES', 3, 14.0, { isRangeExtreme: true }),
    ...sixNear.slice(1),
  ];
  const resFarExtreme = stepStable4hLevels(fiveNearOneFarExtreme, {
    spot,
    clusterTol: 0.008,
    minSpacing: 0.025,
    scored: [superStrongNear, ...fiveNearOneFarExtreme],
    singleExtras: [],
  });
  assert.ok(resFarExtreme.some((l) => Math.abs(l.price - 57500) < 1), 'QUANT-02: 远端箱体极值位不可被替换');
  assert.ok(!resFarExtreme.some((l) => Math.abs(l.price - 50100) < 1), 'QUANT-02: 无可替换的非极值远端时不应挤掉任何已保留位');
}

// ── 7. 历史复盘 asOfEma200 严格取 startTime 前最后已收 4H（time+14400<=startTime），缺历史绝不回退实时 ──
{
  const bars = makeSynthetic4h(280, 303);
  const nowSec = bars[bars.length - 1].time + 14400;
  const tf4 = analyzeSingleTimeframe(bars, '4h', { nowSec });
  const signals = detect4hWatchSignals(bars, tf4.osc, tf4.ema200, null, nowSec);
  assert.ok(signals.length > 0, 'QUANT-02: 合成 4H 应产生观察信号');
  for (const sig of signals) {
    if (sig.asOfEma200 != null) {
      assert.ok(
        sig.asOfEma200Time != null && sig.asOfEma200Time + 14400 <= sig.startTime,
        `QUANT-02: ${sig.id} asOfEma200 必须来自 startTime 前已收 4H（time+14400<=startTime），不得取 peakBar.time`
      );
      const exactPt = tf4.ema200.find((p) => p.time === sig.asOfEma200Time);
      assert.equal(sig.asOfEma200, exactPt?.value, `QUANT-02: ${sig.id} asOfEma200 值应与对应历史 4H 收盘值一致`);
    }
  }

  // 7b) 构造缺少 startTime 之前 EMA200 历史的数据（仅提供最后一个观察点之后/当根的 EMA200），
  // 验证 asOfEma200 必须返回 null，绝不回退到极值柱或实时 EMA200；同时极值柱共振仍保留原信号并标注 ema200At
  const target = signals[signals.length - 1];
  const peakOnlyEma200 = [
    { time: target.time, value: target.price }, // 放在 peakBar.time 处触发原 EMA200 共振
    { time: bars[bars.length - 1].time, value: 99999 }, // 实时末根 EMA200，绝不能被回退采用
  ];
  const resNoHist = detect4hWatchSignals(bars, tf4.osc, peakOnlyEma200, null, nowSec);
  const found = resNoHist.find((s) => s.startTime === target.startTime && s.side === target.side);
  assert.ok(found, 'QUANT-02: 应复现目标观察信号');
  assert.equal(found.asOfEma200, null, 'QUANT-02: 缺少 startTime 前已收 4H EMA200 时必须返回 null，严禁回退实时或极值柱值');
  assert.equal(found.asOfEma200Time, null);
  if (found.hitLevel?.role === 'EMA200') {
    assert.equal(found.hitLevel.ema200At, found.time, 'QUANT-02: 极值柱 EMA200 共振应显式标注极值时间');
  }
}

// ── 8. 距离栏与详情弹窗共用三口径距离计算（W底 / M顶 / 过期回退 / 缺数据）──
{
  const tNow = 1798500000;

  // 8a) Codex 指定 W 底复现样例：中心 48697.1667，W 低 48676.5 / 48800（近 6 根内），末根低 49000、收 49050，现价 49060
  const ctxW = {
    liveSpot: 49060,
    lastClosed15: { time: tNow, high: 49120, low: 49000, close: 49050 },
    pattern15m: {
      doubleBottom: {
        l1: { time: tNow - 10 * 900, price: 48676.5 },
        l2: { time: tNow - 2 * 900, price: 48800 },
      },
      doubleTop: null,
    },
  };
  const barW = computeKeyLevelDistances(48697.1667, { ...ctxW, isAbove: false }); // 距离栏显式传下方
  const popW = computeKeyLevelDistances(48697.1667, ctxW); // 弹窗自动判定下方
  assert.deepEqual(barW, popW, 'QUANT-02: 距离栏与详情弹窗必须输出完全一致的三口径结果');
  assert.equal(barW.extInfo.source, 'pattern');
  assert.equal(barW.extInfo.price, 48676.5);
  assert.equal(formatKeyLevelExtDist(barW.extDistPct), '刺破0.0424%');
  assert.equal(formatKeyLevelExtDist(popW.extDistPct), '刺破0.0424%');

  // 8b) M 顶样例：上方中心 50765.7，M 顶双高 50720 / 50810（近 6 根内），末根高 50400、收 50300，现价 50310
  const ctxM = {
    liveSpot: 50310,
    lastClosed15: { time: tNow, high: 50400, low: 50250, close: 50300 },
    pattern15m: {
      doubleTop: {
        h1: { time: tNow - 9 * 900, price: 50720 },
        h2: { time: tNow - 3 * 900, price: 50810 },
      },
      doubleBottom: null,
    },
  };
  const barM = computeKeyLevelDistances(50765.7, { ...ctxM, isAbove: true });
  const popM = computeKeyLevelDistances(50765.7, ctxM);
  assert.deepEqual(barM, popM, 'QUANT-02: M 顶距离栏与弹窗必须完全一致');
  assert.equal(barM.extInfo.source, 'pattern');
  assert.equal(barM.extInfo.price, 50810);
  assert.equal(formatKeyLevelExtDist(barM.extDistPct), '刺破0.0873%');

  // 8c) 形态过期（p2 距末根已收 15m 超过 6 根 = 7 根）→ 必须回退末根已收 15m 低 49000（距 0.622%）
  const ctxExpired = {
    ...ctxW,
    pattern15m: {
      doubleBottom: {
        l1: { time: tNow - 14 * 900, price: 48676.5 },
        l2: { time: tNow - 7 * 900, price: 48800 },
      },
      doubleTop: null,
    },
  };
  const expRes = computeKeyLevelDistances(48697.1667, ctxExpired);
  assert.equal(expRes.extInfo.source, 'bar');
  assert.equal(expRes.extInfo.price, 49000);
  assert.equal(formatKeyLevelExtDist(expRes.extDistPct), '距0.622%');

  // 8d) 缺数据（无现价、无已收 15m / 仅缺现价）→ 优雅返回 null 与 '—'，绝无 NaN
  const allMissing = computeKeyLevelDistances(48697.1667, { liveSpot: null, lastClosed15: null, pattern15m: null });
  assert.equal(allMissing.liveDistPct, null);
  assert.equal(allMissing.extDistPct, null);
  assert.equal(allMissing.closeDistPct, null);
  assert.equal(formatKeyLevelExtDist(allMissing.extDistPct), '—');

  const noLive = computeKeyLevelDistances(48697.1667, { ...ctxW, liveSpot: null });
  assert.equal(noLive.liveDistPct, null);
  assert.equal(formatKeyLevelExtDist(noLive.extDistPct), '刺破0.0424%');
  assert.ok(Number.isFinite(noLive.closeDistPct));
}

console.log('OK：QUANT-02 4H 关键位稳定性对照、历史观察复盘冻结、统一三口径距离与叠 Buff 条件核对回归全部通过');

