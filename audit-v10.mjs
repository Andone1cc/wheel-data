// 只读审计，汇总已记录结果；不重算 K 线、不模拟替换某笔交易后的锁与冷却。
import assert from 'node:assert/strict';
import { CAUSAL_ARCHIVE_BY_SYMBOL } from './src/cryptoCausalArchive.js';

const trades = Object.values(CAUSAL_ARCHIVE_BY_SYMBOL).flat();
const formal = trades.filter((t) => !t.isCounterProbe);
const probes = trades.filter((t) => t.isCounterProbe);
const rows = [];
function group(label, list) {
  assert.ok(list.every((t) => Number.isFinite(t.realizedR)));
  const total = list.reduce((sum, t) => sum + t.realizedR, 0);
  rows.push({ group: label, count: list.length, positive: list.filter((t) => t.realizedR > 0).length,
    totalR: +total.toFixed(2), meanR: list.length ? +(total / list.length).toFixed(3) : null });
}
for (const [name, list] of [['正式', formal], ['观察', probes]]) {
  group(name, list);
  for (const side of ['LONG', 'SHORT']) {
    const subset = list.filter((t) => t.side === side);
    group(name + ' ' + side, subset);
    group(name + ' ' + side + ' · 有1H形态标签', subset.filter((t) => t.signals.some((x) => /^1H双[顶底]/.test(x))));
  }
}
const single = probes.filter((t) => /大前[高低]/.test(t.keyLevelLabel));
group('观察 · 大前高低标签', single);
const duplicate = formal.filter((t) => /^A级/.test(t.sizingTag) && t.signals.some((x) => /^(超买|超卖)$/.test(x))
  && !t.signals.some((x) => /^(背离|叠EMA|长上影|长下影)/.test(x)));
group('A级 · 只有极值证据', duplicate);
console.table(rows);
for (const t of [...single, ...duplicate]) console.log(t.symbol, t.id, t.dt, t.keyLevelLabel, t.realizedR + 'R');
console.log('各组有重叠。R 等权相加，不等于账户收益。归档 1H 形态标签可能含合成中间值，不能视为收盘确认。');
