// QUANT-03 自动化回归自检（纯离线、无网络依赖）
// 覆盖：
// 1) 截断与未来数据注入隔离（含 firstVisibleTime 因果单调不回填）
// 2) 分段恢复（序列化 prevFormal）与冷启动逐根重放 100% 等价
// 3) 未收盘 4H K 线剧烈波动免疫
// 4) B 级观察位严禁进入正式开单路径（evaluateV2Candidate 硬防御 + 元数据完备性）
// 5) 角色死区修复（纯高在 -0.33% 绝不误标 SUP；纯高/纯低突破为 breakout_pending；双侧触碰为 confirmed_flip）
// 6) 远近配额（远端非极值 ≤2 槽、满槽全近端不误踢）与失效规则
// 7) v10 默认生产路径、同位锁、历史观察快照与无浏览器全局污染校验
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  analyzeMultiTimeframe,
  analyzeSingleTimeframe,
  buildTiered4hHistory,
  classifyTiered4hLevel,
  compareTiered4hLevels,
  detect4hWatchSignals,
  detectMajor4hLevels,
  detectTiered4hLevels,
  evaluateV2Candidate,
  extractRaw4hLevelCandidates,
  inspectClosedSetup,
  resumeTiered4hHistory,
  scanLiveForwardTrades,
  serializeTiered4hCheckpoint,
  stepTiered4hLevels,
} from './src/cryptoQuant.js';
import { resolveDisplayKeyLevels, resolveWatchView } from './src/cryptoSnapshot.mjs';
import { inspectNamedCases } from './research/quant03-backtest.mjs';

function makeSynthetic4h(count = 280, seed = 303) {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const bars = [];
  const start = 1760000000 - (1760000000 % 14400);
  let p = 50000;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 6.2) * 0.017 + Math.cos(i / 15.5) * 0.011;
    const open = p;
    const close = Math.max(1000, open * (1 + wave + (rnd() - 0.5) * 0.019));
    const high = Math.max(open, close) * (1 + 0.004 + rnd() * 0.012);
    const low = Math.min(open, close) * (1 - 0.004 - rnd() * 0.012);
    bars.push({ time: start + i * 14400, open, high, low, close, volume: 100 });
    p = close;
  }
  return bars;
}

// ── 1. 截断与未来数据注入隔离 + 双时间戳（firstCandidateTime vs firstFormalTime）因果校验 ──
{
  const bars = makeSynthetic4h(280, 303);
  const cutoffIdx = 230;
  const closeTs = bars[cutoffIdx].time + 14400;

  const base = detectTiered4hLevels(bars.slice(0, cutoffIdx + 1), closeTs, 'BTC');
  assert.ok(base.formalLevels.length > 0 && base.formalLevels.length <= 6, 'QUANT-03: 正式 S/A 关键位应为 1..6 条');
  assert.equal(base.formalLevels.length, base.sLevels.length + base.aLevels.length, 'QUANT-03: S+A 应等于 formalLevels');
  assert.ok(base.bLevels.length <= 4, 'QUANT-03: B 级观察位最多 4 条');

  for (const lv of [...base.formalLevels, ...base.bLevels]) {
    assert.ok(Number.isFinite(lv.windowCandidateTime), 'QUANT-03: 关键位必须带窗内候选确认时间 windowCandidateTime');
    assert.ok(lv.windowCandidateTime <= closeTs, `QUANT-03: windowCandidateTime(${lv.windowCandidateTime}) 不得晚于当前收盘(${closeTs})`);
    assert.ok(Number.isFinite(lv.bandLow) && Number.isFinite(lv.bandHigh), 'QUANT-03: 必须包含形成区间');
    assert.ok(lv.bandLow <= lv.price + 1e-3 && lv.bandHigh >= lv.price - 1e-3, 'QUANT-03: 中心价应位于形成区间内');
    assert.ok(['range_extreme', 'range_extreme_single', 'multi_cluster', 'single_pivot'].includes(lv.source), `QUANT-03: 非法来源 ${lv.source}`);
    assert.ok(['confirmed_flip', 'breakout_pending', 'none'].includes(lv.flipStatus), `QUANT-03: 非法 flipStatus ${lv.flipStatus}`);
    if (lv.tier === 'B') {
      assert.equal(lv.formalTimeStatus, 'observation_only', 'QUANT-03: B 级 formalTimeStatus 应为 observation_only');
      assert.equal(lv.firstFormalTime, null, 'QUANT-03: B 级 firstFormalTime 必须为 null');
      assert.ok(Number.isFinite(lv.firstCandidateTime) && lv.firstCandidateTime <= closeTs, 'QUANT-03: B 级 firstCandidateTime 必须合法且 <= closeTs');
      assert.equal(lv.firstVisibleTime, lv.firstCandidateTime, 'QUANT-03: B 级 firstVisibleTime 应等于候选确认时间');
      assert.equal(lv.observationOnly, true, 'QUANT-03: B 级必须标记 observationOnly=true');
      assert.equal(lv.canEnterFormal, false, 'QUANT-03: B 级必须标记 canEnterFormal=false');
      assert.ok(['spacing', 'slot_limit', 'confirmation'].includes(lv.dropReason), `QUANT-03: 非法 B 级落选原因 ${lv.dropReason}`);
    } else if (lv.formalTimeStatus === 'window_truncated') {
      assert.equal(lv.firstFormalTime, null, 'QUANT-03: 起点延续的 window_truncated 正式位 firstFormalTime 必须为 null');
      assert.equal(lv.firstCandidateTime, null, 'QUANT-03: 起点延续的 window_truncated 正式位 firstCandidateTime 必须为 null');
      assert.equal(lv.firstVisibleTime, null, 'QUANT-03: 起点延续的 window_truncated 正式位 firstVisibleTime 必须为 null');
      assert.equal(lv.stability.retainedBars, null, 'QUANT-03: window_truncated 正式位 retainedBars 必须为 null');
      assert.equal(lv.stability.seededAtOrigin, true, 'QUANT-03: window_truncated 正式位 seededAtOrigin 必须为 true');
      assert.equal(lv.observationOnly, false, 'QUANT-03: S/A 正式位 observationOnly 应为 false');
      assert.equal(lv.canEnterFormal, true, 'QUANT-03: S/A 正式位 canEnterFormal 应为 true');
    } else {
      assert.equal(lv.formalTimeStatus, 'exact', 'QUANT-03: 窗内新入选 S/A 正式位 formalTimeStatus 应为 exact');
      assert.ok(Number.isFinite(lv.firstCandidateTime) && lv.firstCandidateTime <= closeTs, 'QUANT-03: exact 正式位必须带合法 firstCandidateTime');
      assert.ok(Number.isFinite(lv.firstFormalTime), 'QUANT-03: exact S/A 正式位必须带 firstFormalTime');
      assert.ok(lv.firstCandidateTime <= lv.firstFormalTime && lv.firstFormalTime <= closeTs, 'QUANT-03: 正式位必须满足 firstCandidateTime <= firstFormalTime <= closeTs');
      assert.equal(lv.firstVisibleTime, lv.firstFormalTime, 'QUANT-03: 正式位 firstVisibleTime 必须等于 firstFormalTime，绝不早于正式入选');
      assert.equal(lv.observationOnly, false, 'QUANT-03: S/A 正式位 observationOnly 应为 false');
      assert.equal(lv.canEnterFormal, true, 'QUANT-03: S/A 正式位 canEnterFormal 应为 true');
    }
  }

  // 注入极端未来 K 线，截断时刻输出必须 100% 一致
  const withWildFuture = bars.map((b, idx) => (idx <= cutoffIdx ? b : {
    ...b,
    open: b.open * 1.45,
    high: b.high * 1.55,
    low: b.low * 0.55,
    close: b.close * 1.4,
  }));
  const afterFuture = detectTiered4hLevels(withWildFuture, closeTs, 'BTC');
  assert.deepEqual(afterFuture, base, 'QUANT-03: 注入未来数据绝不能影响历史时刻三级关键位');
}

// ── 2. 持续运行 vs 冷启动 vs 跨 48 根边界多断点分段恢复 vs 不同起点收敛校验 ──
{
  const bars = makeSynthetic4h(420, 777);
  const fullHist = buildTiered4hHistory(bars, Infinity, 'ETH');

  // 2a) 尾部连续 31 个收盘时点：默认 detectTiered4hLevels 必须与持续运行 fullHist 100% 位级一致（彻底消除滑动 48 根漂移）
  for (const bar of bars.slice(-31)) {
    const cts = bar.time + 14400;
    const coldAtBar = detectTiered4hLevels(bars, cts, 'ETH');
    assert.deepEqual(coldAtBar, fullHist.byCloseTs.get(cts), `QUANT-03: 时点 ${cts} 默认 detectTiered4hLevels 必须与持续运行完全一致`);
  }

  // 2b) 跨 48 根边界多断点恢复：在距末尾 260 根（bar 160）和 90 根（bar 330）处做 JSON 序列化断点恢复，均必须与冷启动 100% 一致
  for (const splitLen of [160, 330]) {
    const midCloseTs = bars[splitLen - 1].time + 14400;
    const midSnap = fullHist.byCloseTs.get(midCloseTs);
    let restoredFormal = JSON.parse(JSON.stringify(midSnap.formalLevels));
    let resumed = null;
    for (let end = splitLen + 1; end <= bars.length; end += 1) {
      const ts = bars[end - 1].time + 14400;
      resumed = detectTiered4hLevels(bars.slice(0, end), ts, 'ETH', {
        prevFormal: restoredFormal,
        originCloseTs: midSnap.meta.originCloseTs,
      });
      restoredFormal = resumed.formalLevels;
    }
    assert.deepEqual(resumed, fullHist.latest, `QUANT-03: 跨 48 根边界断点（splitLen=${splitLen}）恢复必须与持续运行 100% 一致`);
  }

  // 2c) 不同历史起点收敛测试：全量 420 根 vs 裁剪为近 350 根（均 > 220 根窗），末尾状态必须稳定收敛一致
  const shorterHist = buildTiered4hHistory(bars.slice(-350), Infinity, 'ETH');
  assert.deepEqual(
    shorterHist.latest.formalLevels.map((l) => [l.code, l.tier, l.role, l.price]),
    fullHist.latest.formalLevels.map((l) => [l.code, l.tier, l.role, l.price]),
    'QUANT-03: 超过 220 根观察窗的不同历史起点应在末尾收敛至一致的正式集合'
  );
}

// ── 3. 未收盘 4H K 线剧烈波动免疫 ──
{
  const bars = makeSynthetic4h(240, 909);
  const prevClosedTs = bars[238].time + 14400;
  const midNowSec = bars[239].time + 5400; // 第 239 根仍在盘中，未收盘

  const closedRef = detectTiered4hLevels(bars.slice(0, 239), prevClosedTs, 'SOL');
  const liveA = bars.map((b, i) => (i === 239 ? { ...b, high: b.high * 1.9, low: b.low * 0.4, close: b.close * 1.7 } : b));
  const liveB = bars.map((b, i) => (i === 239 ? { ...b, high: b.high * 1.02, low: b.low * 0.98, close: b.close * 0.99 } : b));
  assert.deepEqual(detectTiered4hLevels(liveA, midNowSec, 'SOL'), closedRef, 'QUANT-03: 未收盘剧烈拉升不得改变已收盘三级关键位');
  assert.deepEqual(detectTiered4hLevels(liveB, midNowSec, 'SOL'), closedRef, 'QUANT-03: 未收盘小幅变动不得改变已收盘三级关键位');
}

// ── 4. B 级观察位严禁进入正式开单路径（硬隔离 + stepTiered 过滤）──
{
  // 4a) stepTiered4hLevels 即使收到误传的 B 级对象，也不会将其作为正式保留位
  const spot = 50000;
  const raw = {
    spot,
    asOfCloseTs: 1765000000,
    clusterTol: 0.008,
    minSpacing: 0.024,
    scored: [],
    singleExtras: [],
    weakExtras: [
      {
        price: 50000,
        bandLow: 49900,
        bandHigh: 50100,
        bandWidthPct: 0.4,
        centerToBandLowPct: -0.2,
        centerToBandHighPct: 0.2,
        touches: [{ time: 1764000000, price: 50000, kind: 'H', confirmTime: 1764100000 }],
        touchCount: 2,
        highCount: 2,
        lowCount: 0,
        bodyCross: 4,
        role: 'RES',
        tieredRole: 'RES',
        kind: '箱体上沿',
        tieredKind: '箱体上沿',
        flipStatus: 'none',
        source: 'multi_cluster',
        firstVisibleTime: 1764100000,
        distSpot: 0,
        score: 8,
        weakReason: 'body_cross_borderline',
      },
    ],
  };
  const stepOut = stepTiered4hLevels([{ price: 50000, tier: 'B', observationOnly: true }], raw, 'BTC');
  assert.equal(stepOut.formalLevels.length, 0, 'QUANT-03: B 级弱确认候选绝不可晋升正式位');
  assert.equal(stepOut.bLevels.length, 1, 'QUANT-03: 弱确认候选应留在 B 级观察位');
  assert.equal(stepOut.bLevels[0].canEnterFormal, false, 'QUANT-03: B 级 canEnterFormal 必须为 false');

  // 4b) 正反对照：先用合成行情找到真实可触发的 15m 收盘信号，证明正常 A/S 级可触发、将同一水平位标为 B 级后被 evaluateV2Candidate 硬拦截
  const makeBars15 = (endTs, seed) => {
    let s = seed >>> 0;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
    const bars = [];
    let price = 50000;
    let drift = 0;
    for (let t = endTs - 800 * 14400; t <= endTs; t += 900) {
      if (rnd() < 0.006) drift = (rnd() - 0.5) * 0.0012;
      const open = price;
      price *= 1 + drift + (rnd() + rnd() + rnd() - 1.5) * 0.0032;
      bars.push({ time: t, open, high: Math.max(open, price) * (1 + rnd() * 0.0016), low: Math.min(open, price) * (1 - rnd() * 0.0016), close: price, volume: 1 });
    }
    return bars;
  };
  const agg = (bars, sec) => {
    const out = [];
    for (const b of bars) {
      const time = Math.floor(b.time / sec) * sec;
      const last = out[out.length - 1];
      if (last?.time === time) {
        last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close;
      } else out.push({ ...b, time });
    }
    return out.slice(-800);
  };
  let verifiedCounterfactual = false;
  const cutoffTs = 1765411200; // 2025-12-11T00:00:00Z，确保 800 根 4H 预热充分
  const endTs = cutoffTs + 5 * 86400;
  for (let seed = 1; seed <= 8 && !verifiedCounterfactual; seed += 1) {
    const b15 = makeBars15(endTs, seed);
    const tf = { '4h': agg(b15, 14400), '1h': agg(b15, 3600), '15m': b15.slice(-800) };
    const trades = scanLiveForwardTrades(tf, 'BTC', { afterTs: cutoffTs, nowSec: endTs });
    for (const t of trades) {
      const sigCloseTs = t.ts + 900;
      const setup = inspectClosedSetup(tf, 'BTC', sigCloseTs);
      if (!setup?.candidate || !setup.tf4 || !setup.tf1 || !setup.tf15) continue;
      const s4 = setup.tf4.candles;
      const s1 = setup.tf1.candles;
      const s15 = setup.tf15.candles;
      const an = analyzeMultiTimeframe({ '4h': s4, '1h': s1, '15m': s15 }, 'BTC', { skipChart: true });
      const v10Levels = detectMajor4hLevels(s4, sigCloseTs, 'BTC');
      // 剔除纯 EMA200 信号，专门验证命中 4H 水平关键位的信号在转为 B 级时必被拦截
      const candWithLevel = evaluateV2Candidate(an, s4, s1, s15, sigCloseTs, 'BTC', {
        resolveLevels: () => v10Levels,
      });
      const candWithoutLevel = evaluateV2Candidate(an, s4, s1, s15, sigCloseTs, 'BTC', {
        resolveLevels: () => [],
      });
      if (!candWithLevel || candWithoutLevel) continue;
      const candIfBTier = evaluateV2Candidate(an, s4, s1, s15, sigCloseTs, 'BTC', {
        resolveLevels: () => v10Levels.map((lv) => ({ ...lv, tier: 'B', observationOnly: true, canEnterFormal: false })),
      });
      assert.equal(candIfBTier, null, 'QUANT-03: 同一可触发水平位信号若标为 B 级，evaluateV2Candidate 必须硬拦截返回 null');
      verifiedCounterfactual = true;
      break;
    }
  }
  assert.ok(verifiedCounterfactual, 'QUANT-03: 必须成功执行 B 级正反对照硬拦截验证');
}

// ── 5. 角色死区修复与突破待确认/已回踩确认区分 ──
{
  // 构造 2 次纯高点（~68.06），在 spot = 68.29（-0.33% 死区）与 spot = 69.0（-1.36% 突破）下的行为
  const baseBars = makeSynthetic4h(160, 111);
  // 用纯函数直接构造双高波段验证 extractRaw4hLevelCandidates 的角色判定
  const mkWaveBars = (finalClose) => {
    const start = 1760000000 - (1760000000 % 14400);
    const out = [];
    for (let i = 0; i < 120; i += 1) {
      let c = 64;
      if (i >= 15 && i <= 25) c = 64 + (i - 15) * 0.4; // 高点1 = 68.0
      else if (i > 25 && i <= 40) c = 68 - (i - 25) * 0.4; // 回落到 62
      else if (i > 40 && i <= 55) c = 62 + (i - 40) * 0.405; // 高点2 = 68.075
      else if (i > 55 && i <= 75) c = 68.075 - (i - 55) * 0.3; // 回落到 62.075
      else if (i > 75 && i < 119) c = 62.075 + ((i - 75) / 44) * (finalClose - 62.075);
      else if (i === 119) c = finalClose;
      const open = i === 0 ? c : out[i - 1].close;
      const high = Math.max(open, c) + (i === 25 || i === 55 ? 0.05 : 0.02);
      const low = Math.min(open, c) - 0.02;
      out.push({ time: start + i * 14400, open, high, low, close: c, volume: 100 });
    }
    return out;
  };

  // 5a) spot = 68.29（纯高 68.08 处于 -0.31% 死区）：必须标为 RES，绝不能误标为 SUP
  const deadZoneRaw = extractRaw4hLevelCandidates(mkWaveBars(68.29), 'HYPE');
  const dzLv = deadZoneRaw.scored.find((c) => Math.abs(c.price - 68.08) < 0.3 && c.highCount >= 2 && c.lowCount === 0);
  assert.ok(dzLv, 'QUANT-03: 应识别出 68.08 双高聚类');
  assert.equal(dzLv.tieredRole, 'RES', 'QUANT-03: 纯高在 (-0.4%, 0) 死区必须保持 RES，绝不能误标 SUP');
  assert.equal(dzLv.flipStatus, 'none', 'QUANT-03: 未站稳 >0.4% 时 flipStatus 应为 none');

  // 5b) spot = 69.20（纯高 68.08 被突破 >0.4%，尚无低点回踩）：必须标为 FLIP + breakout_pending
  const breakRaw = extractRaw4hLevelCandidates(mkWaveBars(69.20), 'HYPE');
  const brLv = breakRaw.scored.find((c) => Math.abs(c.price - 68.08) < 0.3 && c.highCount >= 2 && c.lowCount === 0);
  assert.ok(brLv, 'QUANT-03: 突破后应仍能识别出 68.08 双高聚类');
  assert.equal(brLv.tieredRole, 'FLIP', 'QUANT-03: 纯高被突破 >0.4% 应标为 FLIP');
  assert.equal(brLv.flipStatus, 'breakout_pending', 'QUANT-03: 尚无反向低点回踩时必须标为 breakout_pending');
}

// ── 6. 远近槽位配额（远端非极值 ≤2 槽）、满槽全近端保护与失效规则 ──
{
  const mkCand = (price, role, tc, score, opts = {}) => ({
    price,
    bandLow: price * 0.997,
    bandHigh: price * 1.003,
    bandWidthPct: 0.6,
    centerToBandLowPct: -0.3,
    centerToBandHighPct: 0.3,
    role,
    tieredRole: role,
    kind: role === 'RES' ? '箱体上沿' : role === 'SUP' ? '箱体下沿' : '支阻互换',
    tieredKind: role === 'RES' ? '箱体上沿' : role === 'SUP' ? '箱体下沿' : '支阻互换',
    flipStatus: role === 'FLIP' ? 'confirmed_flip' : 'none',
    source: opts.isRangeExtreme ? 'range_extreme' : 'multi_cluster',
    firstVisibleTime: 1764000000,
    touchCount: tc,
    highCount: role === 'SUP' ? 0 : tc,
    lowCount: role === 'RES' ? 0 : tc,
    hasMatureTouch: true,
    bodyCross: 0,
    isRangeExtreme: Boolean(opts.isRangeExtreme),
    isSinglePivot: Boolean(opts.isSinglePivot),
    distSpot: Math.abs(price - 50000) / 50000,
    touches: Array.from({ length: tc }, (_, i) => ({ time: 1763500000 + i * 86400, price, kind: role === 'SUP' ? 'L' : 'H', confirmTime: 1763600000 + i * 86400 })),
    score,
  });

  // 6a) 远端非极值（>12%）最多 2 槽，绝不挤占近现价（≤12%）候选
  const farHighScore = [
    mkCand(60000, 'RES', 4, 18), // +20%
    mkCand(58500, 'RES', 4, 17), // +17%
    mkCand(57000, 'RES', 4, 16), // +14%
    mkCand(41000, 'SUP', 4, 15), // -18%
  ];
  const nearCands = [
    mkCand(53000, 'RES', 3, 12), // +6%
    mkCand(51200, 'RES', 3, 11), // +2.4%
    mkCand(48800, 'SUP', 3, 11), // -2.4%
    mkCand(46500, 'SUP', 3, 10), // -7%
  ];
  const resFarCap = stepTiered4hLevels([], {
    spot: 50000,
    asOfCloseTs: 1765000000,
    clusterTol: 0.008,
    minSpacing: 0.022,
    scored: [...farHighScore, ...nearCands],
    singleExtras: [],
    weakExtras: [],
  }, 'BTC');
  assert.equal(resFarCap.formalLevels.length, 6, 'QUANT-03: 正式位最多 6 条');
  const farNonExtCount = resFarCap.formalLevels.filter((l) => !l.isRangeExtreme && Math.abs(l.price - 50000) / 50000 > 0.12).length;
  assert.ok(farNonExtCount <= 2, `QUANT-03: 远端非极值最多占 2 槽，实测 ${farNonExtCount}`);
  for (const nc of nearCands) {
    assert.ok(resFarCap.formalLevels.some((l) => Math.abs(l.price - nc.price) < 1), `QUANT-03: 近现价关键位 ${nc.price} 不应被远端老线挤掉`);
  }

  // 6b) 满 6 槽全为近现价时，新近端候选绝不误踢既有近端保留位，而是落入 B 级（slot_limit）
  const sixNear = [
    mkCand(55000, 'RES', 3, 12),
    mkCand(53200, 'RES', 3, 12),
    mkCand(51500, 'RES', 3, 12),
    mkCand(48500, 'SUP', 3, 12),
    mkCand(46800, 'SUP', 3, 12),
    mkCand(45000, 'SUP', 3, 12),
  ];
  const extraNear = mkCand(49800, 'FLIP', 3, 14);
  const resFullNear = stepTiered4hLevels(sixNear.map((c) => ({ ...c, tier: 'S', observationOnly: false })), {
    spot: 50000,
    asOfCloseTs: 1765000000,
    clusterTol: 0.008,
    minSpacing: 0.022,
    scored: [extraNear, ...sixNear],
    singleExtras: [],
    weakExtras: [],
  }, 'BTC');
  assert.equal(resFullNear.formalLevels.length, 6, 'QUANT-03: 满槽全近端维持 6 条');
  for (const sn of sixNear) {
    assert.ok(resFullNear.formalLevels.some((l) => Math.abs(l.price - sn.price) < 1), `QUANT-03: 满槽全近端时保留位 ${sn.price} 不得被误踢`);
  }
  const extraInB = resFullNear.bLevels.find((b) => Math.abs(b.price - 49800) < 1);
  assert.ok(extraInB, 'QUANT-03: 满槽落选的近端候选应进入 B 级观察位');
  assert.equal(extraInB.dropReason, 'slot_limit', 'QUANT-03: 满槽落选原因应为 slot_limit');

  // 6c) 失效规则：若原保留位从候选池消失（穿烂 / 超窗 / >22%），立即剔除
  const resInv = stepTiered4hLevels(sixNear.map((c) => ({ ...c, tier: 'S', observationOnly: false })), {
    spot: 50000,
    asOfCloseTs: 1765000000,
    clusterTol: 0.008,
    minSpacing: 0.022,
    scored: sixNear.slice(1), // 移除 55000
    singleExtras: [],
    weakExtras: [],
  }, 'BTC');
  assert.ok(!resInv.formalLevels.some((l) => Math.abs(l.price - 55000) < 1), 'QUANT-03: 失效关键位必须立即从正式位移除');
}

// ── 7. v10 默认路径零三级开销 + opt-in 三级历史观察快照因果 + cryptoQuant 无浏览器全局 ──
{
  const bars4 = makeSynthetic4h(260, 424);
  const nowSec = bars4[240].time + 14400;

  // 7a) 默认 v10（未显式开启 includeTiered）：必须跳过三级重放（tieredLevels4h === null 且 watchSignals4h 不做三级计算）
  const an4Default = analyzeSingleTimeframe(bars4, '4h', { nowSec });
  assert.equal(an4Default.tieredLevels4h, null, 'QUANT-03: 默认 v10 analyzeSingleTimeframe(4h) 不得产生三级重放开销');
  for (const w of an4Default.watchSignals4h || []) {
    assert.equal(w.asOfTieredLevels, null, 'QUANT-03: 默认 v10 观察点不应额外重放 asOfTieredLevels');
    assert.equal(w.tieredWatch, null, 'QUANT-03: 默认 v10 观察点不应额外重放 tieredWatch');
  }

  // 7b) opt-in includeTiered: true：单次构建 buildTiered4hHistory 并共享给 tieredLevels4h 与 watchSignals4h
  const an4Tiered = analyzeSingleTimeframe(bars4, '4h', { nowSec, includeTiered: true });
  assert.ok(an4Tiered.tieredLevels4h && Array.isArray(an4Tiered.tieredLevels4h.formalLevels), 'QUANT-03: opt-in analyzeSingleTimeframe(4h) 应附带只读 tieredLevels4h');
  const cmp = compareTiered4hLevels(an4Tiered.majorLevels4h, an4Tiered.tieredLevels4h);
  assert.equal(typeof cmp.sameFormal, 'boolean', 'QUANT-03: compareTiered4hLevels 应返回结构化差异');

  for (const w of an4Tiered.watchSignals4h || []) {
    assert.ok(Array.isArray(w.asOfTieredLevels), 'QUANT-03: 三级历史观察点应冻结因果 asOfTieredLevels');
    assert.ok(Array.isArray(w.asOfBLevels), 'QUANT-03: 三级历史观察点应冻结因果 asOfBLevels');
    assert.ok(w.tieredWatch && typeof w.tieredWatch.badge === 'string', 'QUANT-03: 三级历史观察点应独立计算 tieredWatch 共振口径');
    if (w.tieredWatch.hitLevel && w.tieredWatch.hitLevel.role !== 'EMA200') {
      assert.notEqual(w.tieredWatch.hitLevel.tier, 'B', 'QUANT-03: B 级观察位严禁触发 tieredWatch 共振命中');
    }
    for (const b of w.asOfBLevels) {
      assert.ok(b.firstVisibleTime <= w.startTime, 'QUANT-03: 历史观察点 asOfBLevels.firstVisibleTime 不得晚于波段起点');
      assert.equal(b.canEnterFormal, false, 'QUANT-03: 历史观察点 B 级不可进正式单');
    }
  }

  // 验证 src/cryptoQuant.js 不含浏览器专用全局对象（兼容 api/data.js Node 运行时）
  const quantSrc = fs.readFileSync('./src/cryptoQuant.js', 'utf8');
  for (const forbidden of ['window.', 'document.', 'localStorage.', 'navigator.']) {
    assert.ok(!quantSrc.includes(forbidden), `QUANT-03: src/cryptoQuant.js 不得引用浏览器全局 ${forbidden}`);
  }
}

// ── 8. 双时间戳生命周期语义：候选确认 vs 正式首次入选（新入选 / 保留 / 升级 / 失效后重入 / B 级）──
{
  const mkRawCand = (price, tc, score, candTs) => ({
    price,
    bandLow: price * 0.998,
    bandHigh: price * 1.002,
    bandWidthPct: 0.4,
    centerToBandLowPct: -0.2,
    centerToBandHighPct: 0.2,
    role: 'RES',
    tieredRole: 'RES',
    kind: '箱体上沿',
    tieredKind: '箱体上沿',
    flipStatus: 'none',
    source: 'multi_cluster',
    firstCandidateTime: candTs,
    firstVisibleTime: candTs,
    touchCount: tc,
    highCount: tc,
    lowCount: 0,
    hasMatureTouch: true,
    bodyCross: 0,
    isRangeExtreme: false,
    isSinglePivot: false,
    distSpot: Math.abs(price - 50000) / 50000,
    touches: [{ time: candTs - 14400, price, kind: 'H', confirmTime: candTs }],
    score,
  });

  const T0 = 1765000000;
  const T1 = T0 + 14400; // 1 根后：延迟首次入选正式
  const T2 = T1 + 14400; // 保留延续
  const T3 = T2 + 14400; // 同区升级
  const T4 = T3 + 14400; // 失效移除
  const T5 = T4 + 14400; // 失效后重入

  // 8a) 候选早在 T0 确认，直到 T1 才入选正式 -> firstCandidateTime=T0 < firstFormalTime=T1 === firstVisibleTime
  const s1 = stepTiered4hLevels([], {
    spot: 50000, asOfCloseTs: T1, clusterTol: 0.008, minSpacing: 0.022,
    scored: [mkRawCand(52000, 2, 8.0, T0)], singleExtras: [], weakExtras: [],
  }, 'BTC');
  const lv1 = s1.formalLevels[0];
  assert.equal(lv1.firstCandidateTime, T0, 'QUANT-03: 候选确认时间应为 T0');
  assert.equal(lv1.firstFormalTime, T1, 'QUANT-03: 正式首次入选时间应为实际入选收盘 T1，不得回填为 T0');
  assert.equal(lv1.firstVisibleTime, T1, 'QUANT-03: 正式线 firstVisibleTime 必须等于 firstFormalTime');

  // 8b) T2 保留延续 -> 沿用原 firstFormalTime=T1 与 firstCandidateTime=T0
  const s2 = stepTiered4hLevels(s1.formalLevels, {
    spot: 50000, asOfCloseTs: T2, clusterTol: 0.008, minSpacing: 0.022,
    scored: [mkRawCand(52010, 2, 8.1, T0)], singleExtras: [], weakExtras: [],
  }, 'BTC');
  const lv2 = s2.formalLevels[0];
  assert.equal(lv2.stability.status, 'retained');
  assert.equal(lv2.firstFormalTime, T1, 'QUANT-03: 保留延续应冻结原 firstFormalTime');
  assert.equal(lv2.firstCandidateTime, T0, 'QUANT-03: 保留延续应冻结原 firstCandidateTime');

  // 8c) T3 同区升级（52500 在 < retainSpacing 内出现 4 触高分聚类）-> 升级位 firstFormalTime=T3，原位落 B 级且 firstFormalTime=null
  const s3 = stepTiered4hLevels(s2.formalLevels, {
    spot: 50000, asOfCloseTs: T3, clusterTol: 0.008, minSpacing: 0.022,
    scored: [mkRawCand(52010, 2, 8.1, T0), mkRawCand(52500, 4, 15.0, T2)],
    singleExtras: [], weakExtras: [],
  }, 'BTC');
  const lv3 = s3.formalLevels.find((l) => Math.abs(l.price - 52500) < 1);
  assert.ok(lv3, 'QUANT-03: T3 应原地升级至 52500');
  assert.equal(lv3.stability.status, 'upgraded');
  assert.equal(lv3.firstFormalTime, T3, 'QUANT-03: 同区升级位应以升级收盘时刻 T3 记为 firstFormalTime');
  assert.equal(lv3.stability.replacedFirstFormalTime, T1, 'QUANT-03: 同区升级应留存被替代位的原 firstFormalTime');
  const displacedB = s3.bLevels.find((b) => Math.abs(b.price - 52010) < 1);
  assert.ok(displacedB, 'QUANT-03: 被升级替换的原位应落入 B 级观察');
  assert.equal(displacedB.firstFormalTime, null, 'QUANT-03: 落入 B 级后 firstFormalTime 必须为 null');

  // 8d) T4 失效移除 -> T5 失效后重入：firstFormalTime 必须重置为 T5（绝不伪装在 T4 持续存在）
  const s4 = stepTiered4hLevels(s3.formalLevels, {
    spot: 50000, asOfCloseTs: T4, clusterTol: 0.008, minSpacing: 0.022,
    scored: [], singleExtras: [], weakExtras: [],
  }, 'BTC');
  assert.equal(s4.formalLevels.length, 0, 'QUANT-03: T4 失效后正式位应清空');
  const s5 = stepTiered4hLevels(s4.formalLevels, {
    spot: 50000, asOfCloseTs: T5, clusterTol: 0.008, minSpacing: 0.022,
    scored: [mkRawCand(52500, 4, 15.0, T2)], singleExtras: [], weakExtras: [],
  }, 'BTC');
  const lv5 = s5.formalLevels[0];
  assert.equal(lv5.stability.status, 'new');
  assert.equal(lv5.firstFormalTime, T5, 'QUANT-03: 失效后重入必须将 firstFormalTime 重置为重入时刻 T5');
  assert.equal(lv5.firstCandidateTime, T2, 'QUANT-03: 失效后重入仍准确保留候选确认时间 T2');
}

// ── 9. 两套图表视图彻底分离（v10 默认 vs 三级 S/A 对照 + 独立 B 级开关，覆盖集合不同时的实时与历史快照）──
{
  const mockAnalysis4h = {
    majorLevels4h: [
      { price: 58010, bandLow: 57900, bandHigh: 58100, role: 'FLIP', kind: '支阻互换', touchCount: 2, firstCandidateTime: 1764000000 },
      { price: 50765.7, bandLow: 50440, bandHigh: 51126.6, role: 'RES', kind: '箱体上沿', touchCount: 4 },
      { price: 47475.3, bandLow: 47300, bandHigh: 47600, role: 'FLIP', kind: '支阻互换', touchCount: 3 },
    ],
    tieredLevels4h: {
      formalLevels: [
        { code: '压1', tier: 'S', price: 50765.7, bandLow: 50440, bandHigh: 51126.6, role: 'RES', kind: '箱体上沿', flipStatus: 'none', firstCandidateTime: 1765324800, firstFormalTime: 1765353600, observationOnly: false, canEnterFormal: true },
        { code: '压2', tier: 'A', price: 48697.17, bandLow: 48600, bandHigh: 48790, role: 'RES', kind: '箱体上沿', flipStatus: 'none', firstCandidateTime: 1765713600, firstFormalTime: 1765742400, observationOnly: false, canEnterFormal: true },
        { code: '换1', tier: 'S', price: 47475.3, bandLow: 47300, bandHigh: 47600, role: 'FLIP', kind: '支阻互换', flipStatus: 'confirmed_flip', firstCandidateTime: 1766275200, firstFormalTime: 1766304000, observationOnly: false, canEnterFormal: true },
      ],
      bLevels: [
        { code: 'B1', tier: 'B', price: 48211.5, bandLow: 48171, bandHigh: 48252, role: 'FLIP', kind: '支阻互换', flipStatus: 'confirmed_flip', dropReason: 'spacing', firstCandidateTime: 1766649600, firstFormalTime: null, observationOnly: true, canEnterFormal: false },
      ],
    },
  };
  const mockWatch = {
    id: 'W4H_1798185600_BEAR',
    startTime: 1798185600,
    asOfLevels: [
      { code: '压1', price: 50968.4, bandLow: 50800, bandHigh: 51126.6, role: 'RES', kind: '箱体上沿' },
      { code: '撑1', price: 42520, bandLow: 42520, bandHigh: 42520, role: 'SUP', kind: '大前低' },
    ],
    asOfTieredLevels: [
      { code: '压1', tier: 'S', price: 50968.4, bandLow: 50800, bandHigh: 51126.6, role: 'RES', kind: '箱体上沿', firstCandidateTime: 1797000000, firstFormalTime: 1797100000, observationOnly: false, canEnterFormal: true },
      { code: '换1', tier: 'A', price: 49822.95, bandLow: 49700, bandHigh: 49900, role: 'FLIP', kind: '支阻互换', firstCandidateTime: 1797200000, firstFormalTime: 1797300000, observationOnly: false, canEnterFormal: true },
    ],
    asOfBLevels: [
      { code: 'B1', tier: 'B', price: 48697.17, bandLow: 48600, bandHigh: 48790, role: 'RES', kind: '箱体上沿', dropReason: 'spacing', firstCandidateTime: 1797400000, firstFormalTime: null, observationOnly: true, canEnterFormal: false },
    ],
  };

  // 9a) 默认 v10 视图：绝不混入三级正式线 48697.17、绝不给 v10 线贴三级 tier/firstFormalTime、即使误传 showBLevels=true 也不混入 B 级
  const v10Live = resolveDisplayKeyLevels({ mode: 'v10', isWatchReplay: false, analysis4h: mockAnalysis4h, showBLevels: true });
  assert.deepEqual(v10Live.formalLevels.map((l) => [l.code, l.price]), [['换1', 58010], ['压1', 50765.7], ['换2', 47475.3]]);
  assert.equal(v10Live.bLevels.length, 0, 'QUANT-03: v10 视图下 B 级列表必须为空');
  for (const lv of v10Live.formalLevels) {
    assert.equal(lv.tier, undefined, 'QUANT-03: v10 正式线不得被赋予三级 tier');
    assert.equal(lv.firstFormalTime, undefined, 'QUANT-03: v10 正式线不得混入三级 firstFormalTime');
  }

  // 9b) 三级视图（关 B）：直接使用 formalLevels（含 48697.17，不含 v10 远端 58010），编号/中心/形成区间完整一致
  const tieredNoB = resolveDisplayKeyLevels({ mode: 'tiered', isWatchReplay: false, analysis4h: mockAnalysis4h, showBLevels: false });
  assert.deepEqual(tieredNoB.formalLevels.map((l) => [l.code, l.tier, l.price]), [['压1', 'S', 50765.7], ['压2', 'A', 48697.17], ['换1', 'S', 47475.3]]);
  assert.equal(tieredNoB.formalLevels[1].bandLow, 48600);
  assert.equal(tieredNoB.formalLevels[1].bandHigh, 48790);
  assert.equal(tieredNoB.bLevels.length, 0, 'QUANT-03: B 级开关关闭时 bLevels 必须为空');

  // 9c) 三级视图（开 B）：独立叠加 B1，正式集合不变
  const tieredWithB = resolveDisplayKeyLevels({ mode: 'tiered', isWatchReplay: false, analysis4h: mockAnalysis4h, showBLevels: true });
  assert.equal(tieredWithB.formalLevels.length, 3);
  assert.equal(tieredWithB.bLevels.length, 1);
  assert.equal(tieredWithB.bLevels[0].code, 'B1');
  assert.equal(tieredWithB.bLevels[0].firstFormalTime, null);
  assert.equal(tieredWithB.bLevels[0].canEnterFormal, false);

  // 9d) 历史复盘快照：v10 用 asOfLevels，三级用 asOfTieredLevels + 独立 asOfBLevels，切回实时后恢复 live 集合
  const v10Hist = resolveDisplayKeyLevels({ mode: 'v10', isWatchReplay: true, selectedWatch: mockWatch, analysis4h: mockAnalysis4h, showBLevels: true });
  assert.deepEqual(v10Hist.formalLevels.map((l) => [l.code, l.price]), [['压1', 50968.4], ['撑1', 42520]]);
  assert.equal(v10Hist.bLevels.length, 0);

  const tieredHist = resolveDisplayKeyLevels({ mode: 'tiered', isWatchReplay: true, selectedWatch: mockWatch, analysis4h: mockAnalysis4h, showBLevels: true });
  assert.deepEqual(tieredHist.formalLevels.map((l) => [l.code, l.tier, l.price]), [['压1', 'S', 50968.4], ['换1', 'A', 49822.95]]);
  assert.deepEqual(tieredHist.bLevels.map((l) => [l.code, l.price]), [['B1', 48697.17]]);
}

// ── 10. 长窄箱体窗口边界一致性（box-regression）+ 滚动窗口前进 + 持久化检查点续算与降级回退 ──
{
  // 10a) 1100 / 800 / 600 根长窄箱体：持续保留的老位必须诚实标为 window_truncated，且三长度的 formalLevels 与 bLevels 完全位级一致
  const H4 = 14400;
  const start = 1760000000 - (1760000000 % H4);
  const boxBars = [];
  for (let i = 0; i < 1105; i += 1) {
    const c = 100 + 5 * Math.sin((i * Math.PI) / 9);
    boxBars.push({ time: start + i * H4, open: c, high: c + 0.3, low: c - 0.3, close: c, volume: 100 });
  }
  const b1100 = boxBars.slice(0, 1100);
  const r1100 = detectTiered4hLevels(b1100.slice(-1100), Infinity, 'BTC');
  const r800 = detectTiered4hLevels(b1100.slice(-800), Infinity, 'BTC');
  const r600 = detectTiered4hLevels(b1100.slice(-600), Infinity, 'BTC');
  assert.ok(r1100.formalLevels.length >= 2, 'QUANT-03: 长窄箱体应识别出上下沿正式位');
  assert.deepEqual(r800.formalLevels, r1100.formalLevels, 'QUANT-03: 800 根截断窗口与 1100 根长箱体的 formalLevels（含时间戳与保留状态）必须完全一致');
  assert.deepEqual(r600.formalLevels, r1100.formalLevels, 'QUANT-03: 600 根截断窗口与 1100 根长箱体的 formalLevels（含时间戳与保留状态）必须完全一致');
  assert.deepEqual(r800.bLevels, r1100.bLevels, 'QUANT-03: 800 根与 1100 根长箱体 bLevels 必须完全一致');
  assert.deepEqual(r600.bLevels, r1100.bLevels, 'QUANT-03: 600 根与 1100 根长箱体 bLevels 必须完全一致');
  for (const lv of r1100.formalLevels) {
    assert.equal(lv.formalTimeStatus, 'window_truncated', 'QUANT-03: 长箱体自窗口起点延续至今的老位应标记 window_truncated');
    assert.equal(lv.firstFormalTime, null, 'QUANT-03: window_truncated 老位 firstFormalTime 必须为 null（不伪造窗口起点）');
    assert.equal(lv.firstCandidateTime, null, 'QUANT-03: window_truncated 老位 firstCandidateTime 必须为 null');
    assert.equal(lv.firstVisibleTime, null, 'QUANT-03: window_truncated 老位 firstVisibleTime 必须为 null');
    assert.equal(lv.stability.retainedBars, null, 'QUANT-03: window_truncated 老位 retainedBars 必须为 null');
    assert.equal(lv.stability.seededAtOrigin, true, 'QUANT-03: window_truncated 老位 seededAtOrigin 必须为 true');
    assert.ok(Number.isFinite(lv.windowCandidateTime), 'QUANT-03: window_truncated 老位应保留当前 220 根窗内 windowCandidateTime');
  }

  // 10b) 滚动窗口前进 5 根（1105 根全量 vs 滚动末尾 600 根）：正式位与 B 级位仍 100% 一致
  const full1105 = detectTiered4hLevels(boxBars, Infinity, 'BTC');
  const rolling600 = detectTiered4hLevels(boxBars.slice(-600), Infinity, 'BTC');
  assert.deepEqual(rolling600.formalLevels, full1105.formalLevels, 'QUANT-03: 滚动 600 根窗口前进后必须与全量 1105 根 formalLevels 一致');
  assert.deepEqual(rolling600.bLevels, full1105.bLevels, 'QUANT-03: 滚动 600 根窗口前进后必须与全量 1105 根 bLevels 一致');

  // 10c) 持久化检查点严格校验、零新增无损还原、多步续算（1/2/10/31 根）与短窗/断档/跨标的/损坏字段降级
  const trendBars = makeSynthetic4h(460, 888);
  const fullRun = buildTiered4hHistory(trendBars, Infinity, 'BTC');
  const cpIdxFull = 340; // 检查点在 bar 340（前有 341 根历史，后有 119 根新 K 线）
  const cpCloseTs = trendBars[cpIdxFull].time + H4;
  const cpState = fullRun.byCloseTs.get(cpCloseTs);
  const serialized = JSON.parse(JSON.stringify(serializeTiered4hCheckpoint(cpState, 'BTC')));
  assert.equal(serialized.version, 1, 'QUANT-03: 检查点版本号应为 1');
  assert.equal(serialized.symbol, 'BTC');
  assert.equal(serialized.asOfCloseTs, cpCloseTs);

  // 10c-1) 零新增 K 线无损还原 + 重复序列化/恢复往返（覆盖 replaced/upgraded/new/retained 与 B 级观察位）
  {
    const sliceToCp = trendBars.slice(cpIdxFull - 219, cpIdxFull + 1); // 恰好 220 根覆盖至检查点
    const zeroOnce = resumeTiered4hHistory(sliceToCp, serialized, Infinity, 'BTC');
    assert.equal(zeroOnce.mode, 'resumed_checkpoint', 'QUANT-03: 零新增且满 220 根覆盖应走 resumed_checkpoint');
    assert.equal(zeroOnce.resumedFromCheckpoint, true);
    assert.equal(zeroOnce.barsProcessed, 0, 'QUANT-03: 零新增时 barsProcessed 必须为 0');
    assert.deepEqual(zeroOnce.latest, cpState, 'QUANT-03: 零新增恢复必须与原快照（含 formal/B/meta/stability）100% 深相等');

    // 重复往返恢复
    const reSerialized = JSON.parse(JSON.stringify(serializeTiered4hCheckpoint(zeroOnce.latest, 'BTC')));
    const zeroTwice = resumeTiered4hHistory(sliceToCp, reSerialized, Infinity, 'BTC');
    assert.equal(zeroTwice.barsProcessed, 0);
    assert.deepEqual(zeroTwice.latest, cpState, 'QUANT-03: 重复序列化并零新增恢复必须保持 100% 深相等');

    // 对尾部连续 31 根逐根做零新增检查点恢复（包含新入选/升级/替换/保留各类 stability 状态）
    for (let idx = trendBars.length - 31; idx < trendBars.length; idx += 1) {
      const ts = trendBars[idx].time + H4;
      const snap = fullRun.byCloseTs.get(ts);
      const cp = JSON.parse(JSON.stringify(serializeTiered4hCheckpoint(snap, 'BTC')));
      const res0 = resumeTiered4hHistory(trendBars.slice(idx - 219, idx + 1), cp, Infinity, 'BTC');
      assert.equal(res0.mode, 'resumed_checkpoint');
      assert.equal(res0.barsProcessed, 0);
      assert.deepEqual(res0.latest, snap, `QUANT-03: 零新增恢复 idx=${idx} 不得改写原快照 stability/B 级/meta`);
    }
  }

  // 10c-2) 正常多步续算：1 / 2 / 10 / 31 根新增 K 线，每一步的 S/A 与 B 快照均须与全量连续运行 100% 深相等
  for (const stepCount of [1, 2, 10, 31]) {
    const winSlice = trendBars.slice(cpIdxFull - 219, cpIdxFull + 1 + stepCount);
    const resumed = resumeTiered4hHistory(winSlice, serialized, Infinity, 'BTC');
    assert.equal(resumed.mode, 'resumed_checkpoint', `QUANT-03: 满 220 根前窗续算 ${stepCount} 根应成功`);
    assert.equal(resumed.resumedFromCheckpoint, true);
    assert.equal(resumed.barsProcessed, stepCount, `QUANT-03: 续算 ${stepCount} 根应报告 barsProcessed=${stepCount}`);
    const endTs = trendBars[cpIdxFull + stepCount].time + H4;
    assert.deepEqual(resumed.latest, fullRun.byCloseTs.get(endTs), `QUANT-03: 续算 ${stepCount} 根末步须与全量一致`);
    for (let k = 0; k <= stepCount; k += 1) {
      const stepTs = trendBars[cpIdxFull + k].time + H4;
      assert.deepEqual(
        resumed.byCloseTs.get(stepTs),
        fullRun.byCloseTs.get(stepTs),
        `QUANT-03: 续算 ${stepCount} 根的第 ${k} 步（含 S/A 与 B 快照）必须与全量 100% 一致`
      );
    }
  }

  // 10c-3) 短窗口（检查点前仅 40 / 100 / 219 根 + 1 根新增）：必须拒绝续算并降级 cold_fallback
  for (const preBars of [40, 100, 219]) {
    const shortSlice = trendBars.slice(cpIdxFull - preBars + 1, cpIdxFull + 2);
    const resShort = resumeTiered4hHistory(shortSlice, serialized, Infinity, 'BTC');
    assert.equal(resShort.mode, 'cold_fallback', `QUANT-03: 检查点前仅 ${preBars} 根（<220）必须降级 cold_fallback`);
    assert.equal(resShort.resumedFromCheckpoint, false);
    assert.equal(
      resShort.fallbackReason,
      shortSlice.length < 220 ? 'insufficient_history_window' : 'insufficient_pre_checkpoint_history'
    );
    assert.deepEqual(resShort.latest, buildTiered4hHistory(shortSlice, Infinity, 'BTC').latest);
  }

  // 10c-4) 历史断档（220 根前窗内缺 1 根，或检查点后新增段缺 1 根）：必须拒绝续算并降级 cold_fallback
  {
    const baseSlice = trendBars.slice(cpIdxFull - 225, cpIdxFull + 6);
    const gapBeforeCp = baseSlice.filter((_, idx) => idx !== 100);
    const rGapBefore = resumeTiered4hHistory(gapBeforeCp, serialized, Infinity, 'BTC');
    assert.equal(rGapBefore.mode, 'cold_fallback', 'QUANT-03: 检查点前 220 根窗口存在断档必须降级 cold_fallback');
    assert.equal(rGapBefore.fallbackReason, 'non_contiguous_4h_history');

    const gapAfterCp = baseSlice.filter((_, idx) => idx !== baseSlice.length - 3);
    const rGapAfter = resumeTiered4hHistory(gapAfterCp, serialized, Infinity, 'BTC');
    assert.equal(rGapAfter.mode, 'cold_fallback', 'QUANT-03: 检查点后新增段存在断档必须降级 cold_fallback');
    assert.equal(rGapAfter.fallbackReason, 'non_contiguous_4h_history');
  }

  // 10c-5) 跨标的 / 篡改 K 线校验：BTC 检查点改 symbol='ETH'、传给 'ETH'、或喂入异标的价格 K 线均必须降级 cold_fallback
  {
    const okSlice = trendBars.slice(cpIdxFull - 219, cpIdxFull + 3);
    const cpWrongSym = { ...serialized, symbol: 'ETH' };
    const rWrongSym1 = resumeTiered4hHistory(okSlice, cpWrongSym, Infinity, 'BTC');
    assert.equal(rWrongSym1.mode, 'cold_fallback', 'QUANT-03: 检查点 symbol 被改为 ETH 时必须拒绝');
    assert.equal(rWrongSym1.fallbackReason, 'symbol_mismatch');

    const rWrongSym2 = resumeTiered4hHistory(okSlice, serialized, Infinity, 'ETH');
    assert.equal(rWrongSym2.mode, 'cold_fallback', 'QUANT-03: BTC 检查点用于 ETH 时必须拒绝');
    assert.equal(rWrongSym2.fallbackReason, 'symbol_mismatch');

    const ethScaledBars = okSlice.map((b) => ({ ...b, open: b.open * 0.06, high: b.high * 0.06, low: b.low * 0.06, close: b.close * 0.06 }));
    const rSpotMismatch = resumeTiered4hHistory(ethScaledBars, serialized, Infinity, 'BTC');
    assert.equal(rSpotMismatch.mode, 'cold_fallback', 'QUANT-03: 检查点收盘价与对应 4H K 线不匹配时必须拒绝');
    assert.equal(rSpotMismatch.fallbackReason, 'checkpoint_spot_mismatch');
  }

  // 10c-6) 缺失 / 损坏 / 裁剪字段检查点必须确定性降级至冷启动 buildTiered4hHistory
  {
    const okSlice = trendBars.slice(cpIdxFull - 219, cpIdxFull + 5);
    const coldExpected = buildTiered4hHistory(okSlice, Infinity, 'BTC');
    const strippedFormal = { ...serialized, formalLevels: serialized.formalLevels.map((l) => ({ price: l.price })) };
    const badBLevels = { ...serialized, bLevels: [{ code: 'B1', price: 50000, tier: 'A', canEnterFormal: true }] };
    const badMeta = { ...serialized, meta: { asOfCloseTs: cpCloseTs } };
    const badVersion = { ...serialized, version: 99 };
    const badTs = { ...serialized, asOfCloseTs: 123456, meta: { ...serialized.meta, asOfCloseTs: 123456 } };
    for (const badCp of [null, strippedFormal, badBLevels, badMeta, badVersion, badTs]) {
      const fb = resumeTiered4hHistory(okSlice, badCp, Infinity, 'BTC');
      assert.equal(fb.mode, 'cold_fallback', 'QUANT-03: 无效/裁剪/损坏检查点必须走冷启动回退');
      assert.equal(fb.resumedFromCheckpoint, false);
      assert.deepEqual(fb.latest, coldExpected.latest, 'QUANT-03: 检查点降级回退必须与冷启动 buildTiered4hHistory 完全一致');
    }
  }

  // 10c-7) 检查点内部一致性损坏反例（中心价越界 / 重复正式位与编号 / 缺失 touches / 触点时间逆序 / confirmTime 晚于快照）
  //        每例均在「零新增」与「续算 1 根」两种模式下断言 cold_fallback + resumedFromCheckpoint=false + 明确 fallbackReason + 冷启动等价
  {
    const slice0 = trendBars.slice(cpIdxFull - 219, cpIdxFull + 1);
    const slice1 = trendBars.slice(cpIdxFull - 219, cpIdxFull + 2);
    const cold0 = buildTiered4hHistory(slice0, Infinity, 'BTC').latest;
    const cold1 = buildTiered4hHistory(slice1, Infinity, 'BTC').latest;
    const cloneCp = () => JSON.parse(JSON.stringify(serialized));

    const badCases = [];

    // 1) 正式位中心价落在 [bandLow, bandHigh] 之外（复现 BTC 48697.17 -> 4869.72）
    {
      const cp = cloneCp();
      cp.formalLevels[0].price = Number((cp.formalLevels[0].price * 0.1).toFixed(2));
      badCases.push({ name: 'formal price outside band', cp, reason: 'price_outside_band' });
    }

    // 2) B 级观察位中心价落在 [bandLow, bandHigh] 之外
    if (serialized.bLevels.length > 0) {
      const cp = cloneCp();
      cp.bLevels[0].price = Number((cp.bLevels[0].bandHigh * 1.2).toFixed(2));
      badCases.push({ name: 'B-tier price outside band', cp, reason: 'price_outside_band' });
    }

    // 3) 重复正式位（同编号同条目重复）
    {
      const cp = cloneCp();
      cp.formalLevels = [cp.formalLevels[0], { ...cp.formalLevels[0] }, ...cp.formalLevels.slice(1, 5)];
      badCases.push({ name: 'duplicate formal level code', cp, reason: 'duplicate_level_code' });
    }

    // 4) 重复正式位（改编号但同价重复）
    {
      const cp = cloneCp();
      cp.formalLevels = [cp.formalLevels[0], { ...cp.formalLevels[0], code: '压9' }, ...cp.formalLevels.slice(1, 5)];
      badCases.push({ name: 'duplicate formal level price', cp, reason: 'duplicate_formal_level' });
    }

    // 5) 缺失 touches（正式位）
    {
      const cp = cloneCp();
      delete cp.formalLevels[0].touches;
      badCases.push({ name: 'formal missing touches', cp, reason: 'missing_touches' });
    }

    // 6) 缺失 touches（B 级观察位）
    if (serialized.bLevels.length > 0) {
      const cp = cloneCp();
      cp.bLevels[0].touches = [];
      badCases.push({ name: 'B-tier missing touches', cp, reason: 'missing_touches' });
    }

    // 7) 触点 confirmTime 晚于快照 asOfCloseTs（正式位）
    {
      const cp = cloneCp();
      cp.formalLevels[0].touches[0].confirmTime = cpCloseTs + H4;
      badCases.push({ name: 'formal touch confirmTime > asOfCloseTs', cp, reason: 'touch_confirm_after_snapshot' });
    }

    // 8) 触点时间逆序（对拥有 ≥2 触点的正式位反序）
    const multiTouchIdx = serialized.formalLevels.findIndex((lv) => Array.isArray(lv.touches) && lv.touches.length >= 2);
    assert.ok(multiTouchIdx >= 0, 'QUANT-03: 测试快照应包含至少一个多触点正式位以校验触点逆序');
    {
      const cp = cloneCp();
      cp.formalLevels[multiTouchIdx].touches = [...cp.formalLevels[multiTouchIdx].touches].reverse();
      badCases.push({ name: 'formal touches out of order', cp, reason: 'touches_out_of_order' });
    }

    for (const tc of badCases) {
      const r0 = resumeTiered4hHistory(slice0, tc.cp, Infinity, 'BTC');
      assert.equal(r0.mode, 'cold_fallback', `QUANT-03 [${tc.name} @ 0-bar]: 必须降级 cold_fallback`);
      assert.equal(r0.resumedFromCheckpoint, false, `QUANT-03 [${tc.name} @ 0-bar]: resumedFromCheckpoint 必须为 false`);
      assert.equal(r0.fallbackReason, tc.reason, `QUANT-03 [${tc.name} @ 0-bar]: fallbackReason 应为 ${tc.reason}`);
      assert.deepEqual(r0.latest, cold0, `QUANT-03 [${tc.name} @ 0-bar]: 降级结果必须与同窗口冷启动一致`);

      const r1 = resumeTiered4hHistory(slice1, tc.cp, Infinity, 'BTC');
      assert.equal(r1.mode, 'cold_fallback', `QUANT-03 [${tc.name} @ +1-bar]: 必须降级 cold_fallback`);
      assert.equal(r1.resumedFromCheckpoint, false, `QUANT-03 [${tc.name} @ +1-bar]: resumedFromCheckpoint 必须为 false`);
      assert.equal(r1.fallbackReason, tc.reason, `QUANT-03 [${tc.name} @ +1-bar]: fallbackReason 应为 ${tc.reason}`);
      assert.deepEqual(r1.latest, cold1, `QUANT-03 [${tc.name} @ +1-bar]: 降级结果必须与同窗口冷启动一致`);
    }
  }
}

// ── 11. 三级历史观察共振口径隔离（resolveWatchView + 禁止沿用 v10 编号 + B 级严禁触发共振）──
{
  // 11a) 复现 BTC 12/24 20:00 分歧场景：v10 命中 换2(49822.95)，三级视图中 换1=49822.95 而 换2=46270.47（差 7.13%）
  const divergentWatch = {
    id: 'W4H_1798113600_BEAR',
    side: 'BEAR',
    confirmedAt: 1798142400,
    hasLevel: true,
    hitLevel: { code: '换2', kind: '支阻互换', role: 'FLIP', price: 49822.95, distPct: 0.15, shortfallPct: -0.15 },
    nearestLevel: null,
    badge: '★换2+超买',
    tieredWatch: {
      hasLevel: true,
      hitLevel: { code: '换1', kind: '支阻互换', role: 'FLIP', tier: 'A', price: 49822.95, distPct: 0.15, shortfallPct: -0.15 },
      nearestLevel: null,
      badge: '★换1+超买',
    },
  };
  const v10W = resolveWatchView(divergentWatch, 'v10');
  assert.equal(v10W.badge, '★换2+超买');
  assert.equal(v10W.hitLevel.code, '换2');

  const tieredW = resolveWatchView(divergentWatch, 'tiered');
  assert.equal(tieredW.badge, '★换1+超买', 'QUANT-03: 三级视图观察徽章必须显示三级编号 换1，严禁沿用 v10 的 换2');
  assert.equal(tieredW.hitLevel.code, '换1');
  assert.equal(tieredW.hitLevel.tier, 'A');

  // 11b) 若某观察点缺失 tieredWatch，三级视图绝不回退读取 v10 的 hitLevel/badge
  const noTieredWatch = { ...divergentWatch, tieredWatch: null };
  const safeFallback = resolveWatchView(noTieredWatch, 'tiered');
  assert.equal(safeFallback.hasLevel, false, 'QUANT-03: 缺失 tieredWatch 时三级视图严禁回退 v10 命中');
  assert.equal(safeFallback.hitLevel, null);
  assert.equal(safeFallback.badge, '超买');

  // 11c) detect4hWatchSignals(includeTiered: true) 中即使传入含 B 级的快照，B 级也绝不可触发 tieredWatch.hitLevel
  const bars = makeSynthetic4h(260, 515);
  const nowSec = bars[250].time + 14400;
  const an4 = analyzeSingleTimeframe(bars, '4h', { nowSec, includeTiered: true });
  for (const w of an4.watchSignals4h || []) {
    if (w.tieredWatch?.hitLevel && w.tieredWatch.hitLevel.role !== 'EMA200') {
      assert.ok(w.tieredWatch.hitLevel.tier === 'S' || w.tieredWatch.hitLevel.tier === 'A', 'QUANT-03: tieredWatch.hitLevel 只能来自 S/A 正式位');
      const matchedInFormal = (w.asOfTieredLevels || []).some(
        (lv) => lv.code === w.tieredWatch.hitLevel.code && Math.abs(lv.price - w.tieredWatch.hitLevel.price) < 1e-6
      );
      assert.ok(matchedInFormal, 'QUANT-03: tieredWatch.hitLevel 编号与价格必须严格匹配 asOfTieredLevels');
    }
  }
}

// ── 12. research/quant03-backtest.mjs inspectNamedCases 严格收盘截断与未收盘 4H 突变免疫（SOL / XAU / XAG）──
{
  const H4 = 14400;
  const close1600 = Math.floor(Date.parse('2026-12-29T16:00:00+08:00') / 1000);
  const endCap1845 = Math.floor(Date.parse('2026-12-29T18:45:00+08:00') / 1000);
  const buildSeriesEndingAt1600 = (basePrice, amp, count = 240) => {
    const firstOpen = close1600 - count * H4;
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const mid = basePrice + amp * Math.sin(i / 5.5) + amp * 0.4 * Math.cos(i / 13.0);
      out.push({
        time: firstOpen + i * H4,
        open: mid * 0.999,
        high: mid * 1.008,
        low: mid * 0.992,
        close: mid,
        volume: 100,
      });
    }
    return out;
  };
  const cleanDatasets = {
    SOL: { '4h': buildSeriesEndingAt1600(60.365, 2.2) },
    XAU: { '4h': buildSeriesEndingAt1600(3586.27, 45) },
    XAG: { '4h': buildSeriesEndingAt1600(43.0817, 1.4) },
  };
  const baseCases = inspectNamedCases(cleanDatasets, endCap1845);
  assert.equal(baseCases.sol60365.verifiable, true);
  assert.equal(baseCases.xau3586.verifiable, true);
  assert.equal(baseCases.xag4308.verifiable, true);
  assert.equal(baseCases.sol60365.lastClosed4hCloseUtc8, '2026-12-29 16:00');
  assert.equal(baseCases.xau3586.lastClosed4hCloseUtc8, '2026-12-29 16:00');
  assert.equal(baseCases.xag4308.lastClosed4hCloseUtc8, '2026-12-29 16:00');

  // 追加一根 16:00 开盘（20:00 才收盘）的未收盘 4H K 线并剧烈突变，再加 2 根未来 K 线
  const mutateWithUnclosedAndFuture = (bars, mult) => {
    const last = bars[bars.length - 1];
    return [
      ...bars,
      { time: close1600, open: last.close, high: last.close * mult * 1.06, low: last.close * mult * 0.94, close: last.close * mult, volume: 999 },
      { time: close1600 + H4, open: last.close * mult, high: last.close * mult * 1.1, low: last.close * mult * 0.9, close: last.close * mult * 1.04, volume: 999 },
    ];
  };
  const mutatedDatasets = {
    SOL: { '4h': mutateWithUnclosedAndFuture(cleanDatasets.SOL['4h'], 1.05) },
    XAU: { '4h': mutateWithUnclosedAndFuture(cleanDatasets.XAU['4h'], 0.95) },
    XAG: { '4h': mutateWithUnclosedAndFuture(cleanDatasets.XAG['4h'], 1.08) },
  };
  const mutatedCases = inspectNamedCases(mutatedDatasets, endCap1845);
  assert.deepEqual(mutatedCases, baseCases, 'QUANT-03: inspectNamedCases 必须严格忽略未收盘 16:00->20:00 4H 突变与未来 K 线');

  // 历史不足时显式标记 verifiable: false，不静默产出伪结果
  const shortDatasets = {
    SOL: { '4h': cleanDatasets.SOL['4h'].slice(-20) },
    XAU: { '4h': cleanDatasets.XAU['4h'].slice(-20) },
    XAG: { '4h': cleanDatasets.XAG['4h'].slice(-20) },
  };
  const shortCases = inspectNamedCases(shortDatasets, endCap1845);
  assert.equal(shortCases.sol60365.verifiable, false, 'QUANT-03: 已收盘 4H 不足 40 根时 SOL 样例必须标记 verifiable=false');
  assert.equal(shortCases.xau3586.verifiable, false, 'QUANT-03: 已收盘 4H 不足 40 根时 XAU 样例必须标记 verifiable=false');
  assert.equal(shortCases.xag4308.verifiable, false, 'QUANT-03: 已收盘 4H 不足 40 根时 XAG 样例必须标记 verifiable=false');
}

console.log('✓ QUANT-03: 固定起点持续/冷启动/跨48根分段等价、长箱体窗口一致性、检查点续算、双时间戳、三级观察共振隔离、收盘截断与双视图分离自检通过');

