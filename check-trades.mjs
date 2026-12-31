// 开单记录自检：npm run check
// 1) 归档 T01–T25 数值自洽；2) 实时扫描不看未来、不重绘。使用合成 K 线，不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BTC_VERIFIED_ARCHIVE_TRADES as ARCHIVE, BTC_ARCHIVE_CUTOFF_TS as CUTOFF } from './src/cryptoBacktestArchive.js';
import { BTC_REVIEW_ARCHIVE_TRADES as REVIEW_ARCHIVE } from './src/cryptoReviewArchive.js';
import { CAUSAL_ARCHIVE_BY_SYMBOL as CAUSAL_ARCHIVE, CAUSAL_ARCHIVE_CUTOFF_TS as CAUSAL_CUTOFF } from './src/cryptoCausalArchive.js';
import './check-signals.mjs';
import './check-snapshot.mjs';
import './check-quant-02.mjs';
import './check-quant-03.mjs';
import './check-wave-0822.mjs';
import './audit-v10.mjs';
import { buildSymbolTradeRecords, scanLiveForwardTrades, inspectClosedSetup } from './src/cryptoQuant.js';

// ── 1. 归档（原单 T01–T25 + 新版优化 23 笔 + 6 标的 10–12 月因果前向归档）──
for (const t of ARCHIVE) {
  const dir = t.side === 'LONG' ? 1 : -1;
  const risk = Math.abs(t.entry - t.sl);
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.02, `${t.id} ${what}: ${a} != ${b}`);
  near(((t.t1 - t.entry) * dir) / risk, t.rr1, 'rr1');
  near(((t.t2 - t.entry) * dir) / risk, t.rr2, 'rr2');
  near({ WIN_T2: 0.5 * t.rr1 + 0.5 * t.rr2, WIN_T1_BE: 0.5 * t.rr1, LOSS_SL: -1 }[t.status], t.realizedR, 'realizedR');
  assert.equal(t.bar4hTime, Math.floor(t.ts / 14400) * 14400, `${t.id} bar4hTime`);
  assert.equal(t.buffs.filter((b) => b.hit).length, t.buffScore, `${t.id} buffScore`);
  assert.ok(t.rr1 >= 1.5 || t.rr2 >= 1.6, `${t.id} 空间不足：手册要求 T1 ≥ 1.5R 或 T2 ≥ 1.6R`);
}
for (const t of REVIEW_ARCHIVE) {
  const dir = t.side === 'LONG' ? 1 : -1;
  const risk = Math.abs(t.entry - t.sl);
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.03, `新版 ${t.id} ${what}: ${a} != ${b}`);
  near(((t.t1 - t.entry) * dir) / risk, t.rr1, 'rr1');
  near(((t.t2 - t.entry) * dir) / risk, t.rr2, 'rr2');
  assert.ok(Array.isArray(t.tranches) && t.tranches.length > 0, `新版 ${t.id} 缺少 A/B/C 批次`);
  const weightedR = t.tranches.reduce((s, tr) => s + tr.w * tr.r, 0);
  near(weightedR, t.realizedR, 'realizedR(A25/B25/C50)');
  assert.equal(t.bar4hTime, Math.floor(t.ts / 14400) * 14400, `新版 ${t.id} bar4hTime`);
  for (const tf of ['4h', '1h', '15m']) {
    const rel = t.charts?.[tf];
    assert.ok(rel && fs.existsSync(`./public${rel}`), `新版 ${t.id} 缺少 ${tf} 复盘图: ${rel}`);
  }
}
for (const [sym, list] of Object.entries(CAUSAL_ARCHIVE)) {
  assert.ok(Array.isArray(list) && list.length > 0, `因果归档 ${sym} 为空`);
  for (const t of list) {
    const dir = t.side === 'LONG' ? 1 : -1;
    const risk = Math.abs(t.entry - t.sl);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.03, `因果 ${sym} ${t.id} ${what}: ${a} != ${b}`);
    near(((t.t1 - t.entry) * dir) / risk, 1.5, 'fixed rr1=1.5');
    near(((t.t2 - t.entry) * dir) / risk, 2.0, 'fixed rr2=2.0');
    assert.ok(Array.isArray(t.tranches) && t.tranches.length > 0, `因果 ${sym} ${t.id} 缺少 A/B/C 批次`);
    const weightedR = t.tranches.reduce((s, tr) => s + tr.w * tr.r, 0);
    near(weightedR, t.realizedR, 'realizedR');
    assert.equal(t.bar4hTime, Math.floor(t.ts / 14400) * 14400, `因果 ${sym} ${t.id} bar4hTime`);
    assert.ok(t.ts <= CAUSAL_CUTOFF, `因果 ${sym} ${t.id} 超出截止时间`);
  }
}

// ── 2. 合成行情（固定随机种子）──
function makeBars15(endTs, seed) {
  let s = seed;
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
}
function aggregate(bars, sec) {
  const out = [];
  for (const b of bars) {
    const time = Math.floor(b.time / sec) * sec;
    const last = out[out.length - 1];
    if (last?.time === time) {
      last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close;
    } else out.push({ ...b, time });
  }
  return out.slice(-800);
}
const frames = (bars) => ({ '4h': aggregate(bars, 14400), '1h': aggregate(bars, 3600), '15m': bars.slice(-800) });
const key = (t) => [t.ts, t.side, t.entry, t.sl, t.t1, t.t2, t.buffScore].join('|');

let signals = 0;
let closedCount = 0;
for (let seed = 1; seed <= 4; seed += 1) {
  const end = CUTOFF + 5 * 86400;
  const all = makeBars15(end, seed);

  // 不看未来：把每个信号收盘之后的行情整体改掉，该信号必须原样还在
  const scan = (bars) => scanLiveForwardTrades(frames(bars), 'BTC', { afterTs: CUTOFF, nowSec: end }).map(key);
  scan(all).forEach((sig, i) => {
    const closeTs = Number(sig.split('|')[0]) + 900;
    const view = inspectClosedSetup(frames(all), 'BTC', closeTs);
    const c = view.candidate;
    assert.ok(c, '有开单时应能复现同一根收盘候选');
    assert.deepEqual([c.side, ...[c.entry, c.sl, c.t1, c.t2].map((x) => String(Number(x.toFixed(4))))],
      sig.split('|').slice(1, 6), '面板与开单扫描器方向和价格一致');
    console.log(`seed ${seed} · ${c.side} · v10 ${c.sizingTag} · 去重试算 ${view.comparison.grade} (${view.comparison.hits}/3)`);
    const tampered = all.map((b) => (b.time < closeTs ? b : { ...b, open: b.open * 1.2, high: b.high * 1.3, low: b.low * 0.7, close: b.close * 1.2 }));
    assert.equal(scan(tampered)[i], sig, `seed ${seed}: 信号受未来 K 线影响`);
  });

  // 不重绘：页面一直开着逐根推进 = 最后一次性扫描
  let saved = [];
  for (let t = CUTOFF; t <= end; t += 900) {
    const tf = frames(all.filter((b) => b.time <= t));
    saved = [...saved, ...buildSymbolTradeRecords(tf, 'BTC', saved, { nowSec: t }).newLiveSignals];
  }
  const cold = buildSymbolTradeRecords(frames(all), 'BTC', [], { nowSec: end }).newLiveSignals;
  assert.deepEqual(saved.map(key), cold.map(key), `seed ${seed}: 实时记录与重新扫描不一致`);

  // 服务器存档：每隔几小时存一次（只喂已收盘 K 线）= 一次性算到底；已平仓的单不再变
  let stored = [];
  const frozen = new Map();
  for (let t = CUTOFF + 3600; t <= end; t += [7, 19, 26, 5][Math.floor(t / 3600) % 4] * 900) {
    const closedOnly = Object.fromEntries(Object.entries(frames(all.filter((b) => b.time + 900 <= t)))
      .map(([iv, bars]) => [iv, bars.filter((b) => b.time + { '4h': 14400, '1h': 3600, '15m': 900 }[iv] <= t)]));
    stored = JSON.parse(JSON.stringify(buildSymbolTradeRecords(closedOnly, 'BTC', stored, { nowSec: t, archive: true }).liveTrades));
    for (const x of stored) {
      if (frozen.has(x.id)) assert.equal(JSON.stringify(x), frozen.get(x.id), `seed ${seed}: 已平仓的 ${x.id} 被改动`);
      else if (x.closed) frozen.set(x.id, JSON.stringify(x));
    }
  }
  const coldByTs = new Map(cold.map((x) => [x.ts, x]));
  for (const x of stored) {
    const c = coldByTs.get(x.ts);
    assert.ok(c, `seed ${seed}: 存档多出 ${x.id}`);
    if (x.closed) assert.deepEqual([x.status, x.realizedR, x.exitDt], [c.status, c.realizedR, c.exitDt], `seed ${seed}: ${x.id} 分段计算与一次算完不一致`);
  }
  closedCount += frozen.size;
  signals += cold.length;
}
assert.ok(signals > 0, '合成行情没有产生任何信号，测试无效');

console.log(`OK：归档 ${ARCHIVE.length} 笔自洽；4 组行情共 ${signals} 个实时信号，无未来函数、无重绘；存档 ${closedCount} 笔平仓结果稳定`);
