import assert from 'node:assert/strict';
import {
  analyzeSingleTimeframe, compareBuffEvidence, detect4hWatchSignals,
  detectMajor4hLevels, inspectClosedSetup,
} from './src/cryptoQuant.js';

const H4 = 14400;
const candle = (time, close = 100) => ({ time, open: close, high: close + 0.1, low: close - 0.1, close, volume: 1 });
const sample = Array.from({ length: 80 }, (_, i) => candle(i * H4, 100 + 4 * Math.sin(i * Math.PI / 6)));
const levels = detectMajor4hLevels(sample);
const support = levels.find((lv) => lv.role === 'SUP');
const resistance = levels.find((lv) => lv.role === 'RES');
assert.ok(support?.touchCount > 1 && resistance?.touchCount > 1);
assert.ok(levels.length <= 6);
const t = 80 * H4;
const os = (time, value = -36) => ({ time, oversold: true, rsi: 30, value });
const neutral = (time) => ({ time, value: 0, rsi: 50 });
for (const long of [true, false]) {
  const lv = long ? support : resistance;
  const pt = long ? os(t) : { time: t, overbought: true, rsi: 70, value: 36 };
  const sign = long ? 1 : -1;
  const bar = { ...candle(t, lv.price + sign * 0.2), [long ? 'low' : 'high']: lv.price - sign * 0.5 };
  const candles = [...sample, bar, candle(t + H4), candle(t + 2 * H4)];
  const osc = [pt, neutral(t + H4), neutral(t + H4 * 2)];
  const watch = (bars, now = t + 3 * H4) => detect4hWatchSignals(bars, osc, [], [], now);
  assert.deepEqual(watch(candles, t + H4 - 1), [], '开盘中不产生观察点');
  assert.deepEqual(analyzeSingleTimeframe(candles, '4h', { nowSec: t + H4 - 1 }).majorLevels4h, levels);
  const current = watch(candles, t + H4)[0];
  assert.equal(current.confirmedAt, null);
  assert.equal(current.hitLevel?.price, lv.price);
  const finished = watch(candles)[0];
  assert.equal(finished.id, current.id);
  assert.equal(finished.confirmedAt, t + 3 * H4);
  const broken = candles.slice();
  broken[80] = { ...bar, close: lv.price - sign * 0.2 };
  assert.equal(watch(broken)[0].hasLevel, false, '刺破未收回不能判共振');
  const future = Array.from({ length: 150 }, (_, i) => candle(t + (3 + i) * H4, 150 + i));
  const later = [...candles, ...future];
  assert.deepEqual(detect4hWatchSignals(later, osc, [], detectMajor4hLevels(later), Infinity)[0], finished);
}
// 早期波段只有 25 根历史，不能利用之后才成型的线。
const early = sample.slice(0, 25);
const fake = { role: 'SUP', price: 100, touches: [{ time: 0 }] };
const event = [os(25 * H4)];
assert.equal(detect4hWatchSignals([...early, candle(25 * H4)], event, [], [fake], Infinity)[0].hasLevel, false);
const sameCluster = detect4hWatchSignals([...early, candle(25 * H4), candle(26 * H4, 98)],
  [os(25 * H4, -48), { ...os(26 * H4, -34), rsi: 32 }], [], [], Infinity)[0];
assert.deepEqual([sameCluster.price, sameCluster.rsi, sameCluster.osc], [97.9, 32, -34]);
assert.equal(compareBuffEvidence({ isTrend: true, ob4: true, ob15: true }).grade, 'B');
assert.equal(compareBuffEvidence({ isTrend: true, ob4: true, wick4: {}, hitEma21Overlap: true }).hits, 2);
assert.equal(compareBuffEvidence({ isTrend: true, rsi15Strong: true, ob4: true }).grade, 'A');
assert.equal(compareBuffEvidence({ isCounterProbe: true, ob4: true }).grade, '观察');

const end = 400 * H4 + 3 * 900;
const bars = (sec, n) => Array.from({ length: n + 1 }, (_, i) => candle(Math.floor(end / sec) * sec + (i - n) * sec, 100 + Math.sin(i)));
const frames = { '4h': bars(H4, 300), '1h': bars(3600, 120), '15m': bars(900, 300) };
const setup = inspectClosedSetup(frames, 'BTC', end);
assert.equal(setup.reason, undefined);
assert.equal(setup.tf1.candles.at(-1).time, 400 * H4 - 3600);
assert.equal(setup.tf4.candles.at(-1).close, setup.tf15.candles.at(-1).close);
const poisoned = Object.fromEntries(Object.entries(frames).map(([iv, rows]) =>
  [iv, [...rows.slice(0, -1), candle(rows.at(-1).time, 9000)]]));
assert.deepEqual(inspectClosedSetup(poisoned, 'BTC', end), setup, '未收盘数据不得改变候选');
const gap = { ...frames, '15m': frames['15m'].filter((b) => b.time !== end - 2 * 900) };
assert.match(inspectClosedSetup(gap, 'BTC', end).reason, /缺线/);
assert.match(inspectClosedSetup(frames, 'BTC', end + 1800).reason, /缺线/);
assert.match(inspectClosedSetup({ ...frames, '4h': [] }, 'BTC', end).reason, /历史不足/);
console.log('OK：4H 多空共振、收盘、波段确认、历史回放、缺线保护与去重评分');

assert.equal(compareBuffEvidence({ isCounterProbe: true, matched: { touchCount: 1 } }).excludeProbe, true);
assert.equal(compareBuffEvidence({ isCounterProbe: true, matched: { touchCount: 2 } }).excludeProbe, false);
assert.equal(compareBuffEvidence({ isCounterProbe: true, matched: { kind: 'EMA200' } }).excludeProbe, false);
assert.equal(compareBuffEvidence({ isTrend: true, matched: { touchCount: 1 } }).excludeProbe, false);
