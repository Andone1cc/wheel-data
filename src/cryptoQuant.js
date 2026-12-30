/* ═══════════════════════════════════════════════════════
 * 虚拟币 & 贵金属多周期技术分析与「叠 Buff」交易引擎
 * 核心方法论：4H 定位置/极值/影线 · 1H 右侧结构/空间 · 15m 双底/双顶上21优化盈亏比
 * ═══════════════════════════════════════════════════════ */

import { BTC_ARCHIVE_CUTOFF_TS, BTC_VERIFIED_ARCHIVE_TRADES } from './cryptoBacktestArchive.js';
import { CAUSAL_ARCHIVE_BY_SYMBOL, CAUSAL_ARCHIVE_CUTOFF_TS } from './cryptoCausalArchive.js';

export const CORE_CRYPTO_WATCHLIST = [
  { symbol: 'BTC', name: '比特币', pair: 'BTCUSDT', tag: '4H强尊重', color: '#f7931a' },
  { symbol: 'ETH', name: '以太坊', pair: 'ETHUSDT', tag: '4H强尊重', color: '#627eea' },
  { symbol: 'SOL', name: 'Solana', pair: 'SOLUSDT', tag: '高弹性', color: '#14f195' },
  { symbol: 'HYPE', name: 'Hyperliquid', pair: 'HYPEUSDT', tag: '强趋势', color: '#2dd4bf' },
  { symbol: 'BNB', name: '币安币', pair: 'BNBUSDT', tag: '结构稳', color: '#f3ba2f' },
  { symbol: 'XAU', name: '现货黄金', pair: 'XAUUSD', tag: '贵金属', color: '#f5b731' },
  { symbol: 'XAG', name: '现货白银', pair: 'XAGUSD', tag: '贵金属', color: '#94a3b8' },
];

export const CRYPTO_TIMEFRAMES = [
  { key: '4h', label: '4小时', short: '4H', role: '定位置 · 定方向' },
  { key: '1h', label: '1小时', short: '1H', role: '右侧结构 · 空间' },
  { key: '15m', label: '15分钟', short: '15m', role: '双底/双顶 · 早进' },
  { key: '5m', label: '5分钟', short: '5m', role: '精准微调入场' },
];

const CRYPTO_PRICE_FMT_1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const CRYPTO_PRICE_FMT_2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CRYPTO_PRICE_FMT_3 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const CRYPTO_PRICE_FMT_4_5 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });

export function formatCryptoPrice(price, symbol = '') {
  const n = Number(price);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (symbol === 'BTC' || abs >= 10000) return CRYPTO_PRICE_FMT_1.format(n);
  if (abs >= 100) return CRYPTO_PRICE_FMT_2.format(n);
  if (abs >= 1) return CRYPTO_PRICE_FMT_3.format(n);
  return CRYPTO_PRICE_FMT_4_5.format(n);
}

export function pricePrecision(price) {
  const abs = Math.abs(Number(price) || 0);
  if (abs >= 10000) return { precision: 1, minMove: 0.1 };
  if (abs >= 100) return { precision: 2, minMove: 0.01 };
  if (abs >= 1) return { precision: 3, minMove: 0.001 };
  return { precision: 4, minMove: 0.0001 };
}

export function calcEMA(candles, period) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i].close;
  let ema = sum / period;
  const out = [{ time: candles[period - 1].time, value: ema }];
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: ema });
  }
  return out;
}

export function calcRSI(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return [];
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  const toRsi = (g, l) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
  const out = [{ time: candles[period].time, value: toRsi(avgGain, avgLoss) }];
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push({ time: candles[i].time, value: toRsi(avgGain, avgLoss) });
  }
  return out;
}

/**
 * 副图超买/超卖震荡指标（映射到 [-50, +50]）：
 * 融合 Wilder RSI(14) 与 14 根 K 线区间位置，<= -35 亮绿（超卖），>= +35 亮红（超买），
 * 还原 TradingView 底部超买超卖通道视觉。
 */
export function calcOscillator(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period + 2) return [];
  const rsiSeries = calcRSI(candles, period);
  const rsiByTime = new Map(rsiSeries.map((r) => [r.time, r.value]));
  const out = [];
  for (let i = period; i < candles.length; i++) {
    const c = candles[i];
    const rsi = rsiByTime.get(c.time);
    if (rsi == null) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    const stoch = hi > lo ? ((c.close - lo) / (hi - lo)) * 100 : 50;
    const composite = rsi * 0.65 + stoch * 0.35; // 0..100
    const osc = Math.max(-50, Math.min(50, (composite - 50) * 1.15));
    out.push({
      time: c.time,
      value: Number(osc.toFixed(2)),
      rsi: Number(rsi.toFixed(1)),
      oversold: osc <= -32 || rsi <= 33,
      overbought: osc >= 32 || rsi >= 67,
    });
  }
  return out;
}

export function detectSwings(candles, left = 3, right = 3) {
  if (!Array.isArray(candles) || candles.length < left + right + 3) {
    return { highs: [], lows: [] };
  }
  const highs = [];
  const lows = [];
  const lastIdx = candles.length - right - 1;
  for (let i = left; i <= lastIdx; i++) {
    const cur = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= cur.high) isHigh = false;
      if (candles[j].low <= cur.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ index: i, time: cur.time, price: cur.high });
    if (isLow) lows.push({ index: i, time: cur.time, price: cur.low });
  }
  return { highs, lows };
}

/**
 * 识别近期关键支撑/压力位（对摆动高低点做邻近聚类，取触碰次数多且距离现价最近的防线）
 */
export function findKeySRZones(candles, swings, spot) {
  if (!spot || !candles?.length) return { prevHigh: null, prevLow: null, support: null, resistance: null };
  const recentHighs = swings.highs.slice(-14);
  const recentLows = swings.lows.slice(-14);

  const prevHigh = recentHighs.length ? recentHighs[recentHighs.length - 1] : null;
  const prevLow = recentLows.length ? recentLows[recentLows.length - 1] : null;

  const clusterLevels = (points, tolPct = 0.008) => {
    const clusters = [];
    for (const pt of points) {
      const match = clusters.find((cl) => Math.abs(cl.price - pt.price) / pt.price <= tolPct);
      if (match) {
        match.count += 1;
        match.price = (match.price * (match.count - 1) + pt.price) / match.count;
        match.lastTime = Math.max(match.lastTime, pt.time);
      } else {
        clusters.push({ price: pt.price, count: 1, lastTime: pt.time });
      }
    }
    return clusters;
  };

  const lowClusters = clusterLevels(recentLows);
  const highClusters = clusterLevels(recentHighs);

  const supportsBelow = lowClusters
    .filter((c) => c.price <= spot * 1.003)
    .sort((a, b) => {
      const distA = (spot - a.price) / spot;
      const distB = (spot - b.price) / spot;
      return (distA - a.count * 0.012) - (distB - b.count * 0.012);
    });

  const resistancesAbove = highClusters
    .filter((c) => c.price >= spot * 0.997)
    .sort((a, b) => {
      const distA = (a.price - spot) / spot;
      const distB = (b.price - spot) / spot;
      return (distA - a.count * 0.012) - (distB - b.count * 0.012);
    });

  // Fallback to window min/max if spot broke out of all pivots
  const recentWindow = candles.slice(-48);
  const winLow = Math.min(...recentWindow.map((c) => c.low));
  const winHigh = Math.max(...recentWindow.map((c) => c.high));

  return {
    prevHigh: prevHigh ? prevHigh.price : winHigh,
    prevLow: prevLow ? prevLow.price : winLow,
    prevHighTime: prevHigh?.time || null,
    prevLowTime: prevLow?.time || null,
    support: supportsBelow[0]?.price ?? (prevLow?.price <= spot ? prevLow.price : winLow),
    supportTouches: supportsBelow[0]?.count ?? 1,
    resistance: resistancesAbove[0]?.price ?? (prevHigh?.price >= spot ? prevHigh.price : winHigh),
    resistanceTouches: resistancesAbove[0]?.count ?? 1,
  };
}

/**
 * 识别长影线反转 K 线（Pin Bar / 锤子线 / 流星线）
 */
export function detectRejectionWicks(candles, lookback = 24) {
  if (!Array.isArray(candles) || candles.length < 5) return [];
  const start = Math.max(2, candles.length - lookback);
  const out = [];
  for (let i = start; i < candles.length; i++) {
    const c = candles[i];
    const range = c.high - c.low;
    if (!(range > 0)) continue;
    const body = Math.abs(c.close - c.open);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const closePos = (c.close - c.low) / range; // 0=低位收盘, 1=高位收盘

    const avgRange = candles.slice(Math.max(0, i - 10), i).reduce((s, x) => s + (x.high - x.low), 0) / Math.min(10, i);
    const meaningfulSize = range >= avgRange * 0.65;
    if (!meaningfulSize) continue;

    if (lowerWick / range >= 0.43 && lowerWick >= Math.max(body * 1.35, range * 0.43) && closePos >= 0.52) {
      out.push({
        index: i,
        time: c.time,
        side: 'BULL',
        low: c.low,
        high: c.high,
        wickRatio: Number(((lowerWick / range) * 100).toFixed(0)),
        barsAgo: candles.length - 1 - i,
      });
    } else if (upperWick / range >= 0.43 && upperWick >= Math.max(body * 1.35, range * 0.43) && closePos <= 0.48) {
      out.push({
        index: i,
        time: c.time,
        side: 'BEAR',
        low: c.low,
        high: c.high,
        wickRatio: Number(((upperWick / range) * 100).toFixed(0)),
        barsAgo: candles.length - 1 - i,
      });
    }
  }
  return out;
}

/**
 * 识别严格高低交替的市场结构转折点（HH / HL / LH / LL），用于绘制结构折线段与高低点抬高/降低标注
 */
export function detectMarketStructure(candles, tfKey = '1h') {
  if (!Array.isArray(candles) || candles.length < 30) return [];
  const radius = tfKey === '4h' ? 5 : 6;
  const raw = detectSwings(candles, radius, radius);
  const combined = [
    ...raw.highs.map((h) => ({ ...h, type: 'H' })),
    ...raw.lows.map((l) => ({ ...l, type: 'L' })),
  ].sort((a, b) => a.index - b.index || (a.type === 'H' ? -1 : 1));

  if (!combined.length) return [];

  // 自适应最小波动幅度（仅保留主波段高低点，过滤中间小碎波，画面更清爽）
  const sample = candles.slice(-160);
  const avgRangePct = sample.reduce((s, c) => s + (c.close > 0 ? (c.high - c.low) / c.close : 0), 0) / Math.max(1, sample.length);
  const minSwingPct = Math.max(0.0042, avgRangePct * 2.5);
  const minBarGap = tfKey === '4h' ? 6 : 8;

  const zigzag = [];
  for (const pt of combined) {
    if (!zigzag.length) {
      zigzag.push(pt);
      continue;
    }
    const last = zigzag[zigzag.length - 1];
    if (pt.type === last.type) {
      if (pt.type === 'H' && pt.price > last.price) zigzag[zigzag.length - 1] = pt;
      if (pt.type === 'L' && pt.price < last.price) zigzag[zigzag.length - 1] = pt;
      continue;
    }
    const movePct = last.price > 0 ? Math.abs(pt.price - last.price) / last.price : 0;
    if (movePct < minSwingPct) continue;
    if (pt.index - last.index < minBarGap) continue;
    zigzag.push(pt);
  }

  let prevHigh = null;
  let prevLow = null;
  return zigzag.map((pt) => {
    let tag = pt.type;
    let bullBias = null;
    if (pt.type === 'H') {
      if (prevHigh) {
        tag = pt.price > prevHigh.price ? 'HH' : 'LH';
        bullBias = tag === 'HH';
      }
      prevHigh = pt;
    } else {
      if (prevLow) {
        tag = pt.price > prevLow.price ? 'HL' : 'LL';
        bullBias = tag === 'HL';
      }
      prevLow = pt;
    }
    return { ...pt, tag, bullBias };
  });
}

/**
 * 15m 双底/双顶 + 次低(HL)/次高(LH)二测 + EMA21 右侧触发识别
 * 严格过滤震荡噪点，仅输出最新 1 组最清晰的活跃形态（供主图绘制 W底①→颈线→W底② 或 M顶①→颈线→M顶②）
 */
export function detect15mPattern(candles, ema21Series, oscSeries) {
  const empty = {
    doubleBottom: null,
    doubleTop: null,
    bullRetest: null,
    bearRetest: null,
    emaCross: null,
    bullDivergence: false,
    bearDivergence: false,
    visualPatterns: [],
  };
  if (!Array.isArray(candles) || candles.length < 48) return empty;
  // 用 left=3, right=3 过滤掉 1-2 根微小毛刺，抓真正的波段高低点
  const swings = detectSwings(candles, 3, 3);
  const oscByTime = new Map((oscSeries || []).map((o) => [o.time, o.value]));
  const emaByTime = new Map((ema21Series || []).map((e) => [e.time, e.value]));
  const latest = candles[candles.length - 1];
  const lastEma21 = ema21Series?.length ? ema21Series[ema21Series.length - 1].value : null;
  const recentStart = candles.length - 72;

  // 近 64 根 K 线区间高低点，用于校验「双底必须在偏底部区域 / 双顶必须在偏顶部区域」
  const rangeBars = candles.slice(-64);
  const rangeLow = Math.min(...rangeBars.map((c) => c.low));
  const rangeHigh = Math.max(...rangeBars.map((c) => c.high));
  const rangeSpan = Math.max(1e-9, rangeHigh - rangeLow);
  const avgRangePct = rangeBars.reduce((s, c) => s + (c.close > 0 ? (c.high - c.low) / c.close : 0), 0) / Math.max(1, rangeBars.length);
  const minBouncePct = Math.max(0.006, avgRangePct * 1.6);

  const findMidExtreme = (startIdx, endIdx, findHigh) => {
    let bestIdx = startIdx + 1;
    let bestVal = findHigh ? -Infinity : Infinity;
    for (let k = startIdx + 1; k < endIdx; k++) {
      const v = findHigh ? candles[k].high : candles[k].low;
      if (findHigh ? v > bestVal : v < bestVal) {
        bestVal = v;
        bestIdx = k;
      }
    }
    if (!Number.isFinite(bestVal) || !candles[bestIdx]) return null;
    return { index: bestIdx, time: candles[bestIdx].time, price: bestVal };
  };

  // 确认该点不是紧邻更深极值旁边的小毛刺（前后 6 根内必须是最深/最高点）
  const isTrueLocalExtreme = (idx, isLow) => {
    const from = Math.max(0, idx - 6);
    const to = Math.min(candles.length - 1, idx + 6);
    const val = isLow ? candles[idx].low : candles[idx].high;
    for (let k = from; k <= to; k++) {
      if (k === idx) continue;
      if (isLow && candles[k].low < val) return false;
      if (!isLow && candles[k].high > val) return false;
    }
    return true;
  };

  // 1) 当前活跃双底（W底① → 颈线高点 → W底②）：必须位于近 64 根下半区（≤45%），
  //    中段须有明显反弹颈线（≥minBouncePct）、右脚须从颈线明显回踩（≥max(0.55%, 0.65×minBouncePct)），
  //    且中段实体高点到右脚实体低点须有真实实体回落（≥max(0.35%, 0.4×minBouncePct)），杜绝横盘单针毛刺误判
  let doubleBottom = null;
  let bullDivergence = false;
  const minRightLegPct = Math.max(0.0055, minBouncePct * 0.65);
  const minBodyLegPct = Math.max(0.0035, minBouncePct * 0.4);
  const fastSwingsEarly = detectSwings(candles, 2, 2);
  const isLocalLow = (idx, radius) => {
    const from = Math.max(0, idx - radius);
    const to = Math.min(candles.length - 1, idx + radius);
    const val = candles[idx].low;
    for (let k = from; k <= to; k++) {
      if (k !== idx && candles[k].low < val) return false;
    }
    return true;
  };
  const isLocalHigh = (idx, radius) => {
    const from = Math.max(0, idx - radius);
    const to = Math.min(candles.length - 1, idx + radius);
    const val = candles[idx].high;
    for (let k = from; k <= to; k++) {
      if (k !== idx && candles[k].high > val) return false;
    }
    return true;
  };

  const candLowsMap = new Map();
  for (const l of [...swings.lows, ...fastSwingsEarly.lows]) {
    if (l.index >= recentStart) candLowsMap.set(l.index, l);
  }
  const lows = [...candLowsMap.values()].sort((a, b) => a.index - b.index);
  for (let b = lows.length - 1; b >= 1; b--) {
    const l2 = lows[b];
    if (candles.length - 1 - l2.index > 20) break;
    if (!isLocalLow(l2.index, 3)) continue;
    for (let a = b - 1; a >= 0; a--) {
      const l1 = lows[a];
      if (!isLocalLow(l1.index, 4)) continue;
      const gap = l2.index - l1.index;
      if (gap < 4 || gap > 30) continue;
      if ((l1.price - rangeLow) / rangeSpan > 0.45) continue;
      const diffPct = (l2.price - l1.price) / l1.price;
      if (diffPct < -0.002 || diffPct > 0.018) continue;
      if (candles[l2.index].close < l1.price) continue;
      const peak = findMidExtreme(l1.index, l2.index, true);
      if (!peak || peak.index <= l1.index || peak.index >= l2.index) continue;
      if (peak.price <= Math.max(candles[l1.index].high, candles[l2.index].high)) continue;
      const bouncePct = (peak.price - l1.price) / l1.price;
      const rightLegPct = (peak.price - l2.price) / peak.price;
      if (bouncePct < minBouncePct || rightLegPct < minRightLegPct) continue;
      // 校验实体结构：避免单根长上影刺出造成的“横盘假颈线”
      let midMaxBody = -Infinity;
      for (let k = l1.index + 1; k < l2.index; k++) {
        midMaxBody = Math.max(midMaxBody, Math.max(candles[k].open, candles[k].close));
      }
      const l2MinBody = Math.min(candles[l2.index].open, candles[l2.index].close);
      if (!(midMaxBody > l2MinBody && (midMaxBody - l2MinBody) / midMaxBody >= minBodyLegPct)) continue;
      let broken = false;
      for (let k = l1.index + 1; k < candles.length; k++) {
        if (candles[k].close < l1.price * 0.9985) { broken = true; break; }
      }
      if (broken) continue;
      const aboveEma21 = lastEma21 != null && latest.close >= lastEma21;
      const o1 = oscByTime.get(l1.time);
      const o2 = oscByTime.get(l2.time);
      if (o1 != null && o2 != null && o2 > o1 + 4) bullDivergence = true;
      doubleBottom = {
        type: 'DOUBLE_BOTTOM',
        active: true,
        l1,
        peak,
        l2,
        neckline: peak.price,
        aboveEma21,
        higherSecondLow: l2.price >= l1.price,
        bullDivergence,
      };
      break;
    }
    if (doubleBottom) break;
  }

  // 2) 当前活跃双顶（M顶① → 颈线低点 → M顶②）：严格镜像逻辑
  let doubleTop = null;
  let bearDivergence = false;
  const candHighsMap = new Map();
  for (const h of [...swings.highs, ...fastSwingsEarly.highs]) {
    if (h.index >= recentStart) candHighsMap.set(h.index, h);
  }
  const highs = [...candHighsMap.values()].sort((a, b) => a.index - b.index);
  for (let b = highs.length - 1; b >= 1; b--) {
    const h2 = highs[b];
    if (candles.length - 1 - h2.index > 20) break;
    if (!isLocalHigh(h2.index, 3)) continue;
    for (let a = b - 1; a >= 0; a--) {
      const h1 = highs[a];
      if (!isLocalHigh(h1.index, 4)) continue;
      const gap = h2.index - h1.index;
      if (gap < 4 || gap > 30) continue;
      if ((h1.price - rangeLow) / rangeSpan < 0.55) continue;
      const diffPct = (h2.price - h1.price) / h1.price;
      if (diffPct > 0.002 || diffPct < -0.018) continue;
      if (candles[h2.index].close > h1.price) continue;
      const trough = findMidExtreme(h1.index, h2.index, false);
      if (!trough || trough.index <= h1.index || trough.index >= h2.index) continue;
      if (trough.price >= Math.min(candles[h1.index].low, candles[h2.index].low)) continue;
      const dropPct = (h1.price - trough.price) / h1.price;
      const rightLegPct = (h2.price - trough.price) / trough.price;
      if (dropPct < minBouncePct || rightLegPct < minRightLegPct) continue;
      let midMinBody = Infinity;
      for (let k = h1.index + 1; k < h2.index; k++) {
        midMinBody = Math.min(midMinBody, Math.min(candles[k].open, candles[k].close));
      }
      const h2MaxBody = Math.max(candles[h2.index].open, candles[h2.index].close);
      if (!(h2MaxBody > midMinBody && (h2MaxBody - midMinBody) / midMinBody >= minBodyLegPct)) continue;
      let broken = false;
      for (let k = h1.index + 1; k < candles.length; k++) {
        if (candles[k].close > h1.price * 1.0015) { broken = true; break; }
      }
      if (broken) continue;
      const belowEma21 = lastEma21 != null && latest.close <= lastEma21;
      const o1 = oscByTime.get(h1.time);
      const o2 = oscByTime.get(h2.time);
      if (o1 != null && o2 != null && o2 < o1 - 4) bearDivergence = true;
      doubleTop = {
        type: 'DOUBLE_TOP',
        active: true,
        h1,
        trough,
        h2,
        neckline: trough.price,
        belowEma21,
        lowerSecondHigh: h2.price <= h1.price,
        bearDivergence,
      };
      break;
    }
    if (doubleTop) break;
  }

  // 3) 15m 次低(HL) / 次高(LH) 二测结构（仅作辅助参考，不替代真正 W底/M顶）
  const fastSwings = fastSwingsEarly;
  const fastLows = fastSwings.lows.filter((l) => l.index >= recentStart);
  const fastHighs = fastSwings.highs.filter((h) => h.index >= recentStart);

  let bullRetest = null;
  if (!doubleBottom && fastLows.length >= 2) {
    const l2 = fastLows[fastLows.length - 1];
    // 找 l2 之前 3~40 根内的最低有效前低
    const prevCandidates = fastLows.filter((l) => l.index <= l2.index - 3 && l2.index - l.index <= 42);
    const l1 = prevCandidates.length
      ? prevCandidates.reduce((best, cur) => (cur.price < best.price ? cur : best), prevCandidates[0])
      : null;
    if (l1) {
      const diffPct = (l2.price - l1.price) / l1.price;
      if (
        candles.length - 1 - l2.index <= 18 &&
        (l1.price - rangeLow) / rangeSpan <= 0.5 &&
        diffPct >= -0.001 && diffPct <= 0.028
      ) {
        let broken = false;
        for (let k = l1.index + 1; k < candles.length; k++) {
          if (candles[k].close < l1.price * 0.9985) { broken = true; break; }
        }
        if (!broken) {
          const o1 = oscByTime.get(l1.time);
          const o2 = oscByTime.get(l2.time);
          bullRetest = {
            type: 'HL_RETEST',
            l1,
            l2,
            aboveEma21: lastEma21 != null && latest.close >= lastEma21,
            bullDivergence: o1 != null && o2 != null && o2 > o1 + 4,
          };
        }
      }
    }
  }

  let bearRetest = null;
  if (!doubleTop && fastHighs.length >= 2) {
    const h2 = fastHighs[fastHighs.length - 1];
    const prevCandidates = fastHighs.filter((h) => h.index <= h2.index - 3 && h2.index - h.index <= 42);
    const h1 = prevCandidates.length
      ? prevCandidates.reduce((best, cur) => (cur.price > best.price ? cur : best), prevCandidates[0])
      : null;
    if (h1) {
      const diffPct = (h2.price - h1.price) / h1.price;
      if (
        candles.length - 1 - h2.index <= 18 &&
        (h1.price - rangeLow) / rangeSpan >= 0.5 &&
        diffPct <= 0.001 && diffPct >= -0.028
      ) {
        let broken = false;
        for (let k = h1.index + 1; k < candles.length; k++) {
          if (candles[k].close > h1.price * 1.0015) { broken = true; break; }
        }
        if (!broken) {
          const o1 = oscByTime.get(h1.time);
          const o2 = oscByTime.get(h2.time);
          bearRetest = {
            type: 'LH_RETEST',
            h1,
            h2,
            belowEma21: lastEma21 != null && latest.close <= lastEma21,
            bearDivergence: o1 != null && o2 != null && o2 < o1 - 4,
          };
        }
      }
    }
  }

  // 4) 最近 8 根 15m K 线内站上 / 跌破 EMA21 触发点（用于精准标注触发 K 线）
  let emaCross = null;
  for (let i = candles.length - 1; i >= Math.max(2, candles.length - 8); i--) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const eCur = emaByTime.get(cur.time);
    const ePrev = emaByTime.get(prev.time);
    if (eCur == null || ePrev == null) continue;
    if (prev.close < ePrev && cur.close >= eCur) {
      emaCross = { side: 'LONG', index: i, time: cur.time, price: cur.close, barsAgo: candles.length - 1 - i };
      break;
    }
    if (prev.close > ePrev && cur.close <= eCur) {
      emaCross = { side: 'SHORT', index: i, time: cur.time, price: cur.close, barsAgo: candles.length - 1 - i };
      break;
    }
  }

  // 若同时检测到旧的双底与更新的双顶，仅保留最新且最有效的一侧，整张图最多展示 1 组活跃 W/M 形态
  if (doubleBottom && doubleTop) {
    if (doubleBottom.l2.index > doubleTop.h2.index && doubleBottom.aboveEma21) {
      doubleTop = null;
    } else if (doubleTop.h2.index > doubleBottom.l2.index && doubleTop.belowEma21) {
      doubleBottom = null;
    } else if (doubleBottom.l2.index >= doubleTop.h2.index) {
      doubleTop = null;
    } else {
      doubleBottom = null;
    }
  }

  const visualPatterns = [];
  if (doubleBottom) visualPatterns.push(doubleBottom);
  else if (doubleTop) visualPatterns.push(doubleTop);

  // B 批触发：15m 形态右极点之后首次收盘有效突破/跌破颈线
  let necklineBreak = null;
  const activePat = visualPatterns[0] || null;
  if (activePat && Number.isFinite(activePat.neckline)) {
    const isBottom = activePat.type === 'DOUBLE_BOTTOM';
    const startIdx = (isBottom ? activePat.l2?.index : activePat.h2?.index) ?? -1;
    if (startIdx >= 0) {
      for (let i = startIdx; i < candles.length; i += 1) {
        const cur = candles[i];
        if (isBottom ? cur.close > activePat.neckline : cur.close < activePat.neckline) {
          necklineBreak = {
            side: isBottom ? 'LONG' : 'SHORT',
            index: i,
            time: cur.time,
            price: cur.close,
            neckline: activePat.neckline,
            barsAgo: candles.length - 1 - i,
          };
          break;
        }
      }
    }
  }

  return {
    doubleBottom,
    doubleTop,
    bullRetest,
    bearRetest,
    emaCross,
    necklineBreak,
    bullDivergence,
    bearDivergence,
    visualPatterns,
  };
}

export function analyzeSingleTimeframe(candles, tfKey, { nowSec = Math.floor(Date.now() / 1000), skipChart = false, includeTiered = false } = {}) {
  if (!Array.isArray(candles) || candles.length < 30) return null;
  const ema21 = calcEMA(candles, 21);
  const ema55 = calcEMA(candles, 55);
  const ema200 = calcEMA(candles, 200);
  const osc = calcOscillator(candles, 14);
  const leftRight = tfKey === '4h' ? 3 : tfKey === '1h' ? 3 : 2;
  const swings = detectSwings(candles, leftRight, leftRight);
  const structurePivots = detectMarketStructure(candles, tfKey);
  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const spot = latest.close;
  const sr = findKeySRZones(candles, swings, spot);
  const wicks = detectRejectionWicks(candles, tfKey === '4h' ? 18 : 24);
  const lastEma21 = ema21.length ? ema21[ema21.length - 1].value : null;
  const lastEma55 = ema55.length ? ema55[ema55.length - 1].value : null;
  const lastEma200 = ema200.length ? ema200[ema200.length - 1].value : null;
  const lastOsc = osc.length ? osc[osc.length - 1] : null;
  const minOscRecent = osc.slice(-6).reduce((m, x) => Math.min(m, x.value), Infinity);
  const maxOscRecent = osc.slice(-6).reduce((m, x) => Math.max(m, x.value), -Infinity);

  // 近期 60 根内的极值超买/超卖信号 K 线（用于主图关键信号标注，聚簇去重仅保留每轮极值点）
  const extremePoints = [];
  if (osc.length >= 10) {
    const candleByTime = new Map(candles.map((c) => [c.time, c]));
    const recentOsc = osc.slice(-60);
    let idx = 0;
    while (idx < recentOsc.length) {
      const pt = recentOsc[idx];
      if (!pt.oversold && !pt.overbought) {
        idx += 1;
        continue;
      }
      const isOS = pt.oversold;
      let best = pt;
      let j = idx + 1;
      while (j < recentOsc.length && (isOS ? recentOsc[j].oversold : recentOsc[j].overbought)) {
        if (isOS ? recentOsc[j].value < best.value : recentOsc[j].value > best.value) {
          best = recentOsc[j];
        }
        j += 1;
      }
      const bar = candleByTime.get(best.time);
      if (bar) {
        extremePoints.push({
          time: best.time,
          side: isOS ? 'BULL' : 'BEAR',
          osc: best.value,
          rsi: best.rsi,
          price: isOS ? bar.low : bar.high,
        });
      }
      idx = j;
    }
  }

  // 结构高低点方向（优先采用严格交替的 HH/HL/LH/LL 结构点，无则回退原始摆动点）
  const structHighs = structurePivots.filter((p) => p.type === 'H');
  const structLows = structurePivots.filter((p) => p.type === 'L');
  const last2Lows = (structLows.length >= 2 ? structLows : swings.lows).slice(-2);
  const last2Highs = (structHighs.length >= 2 ? structHighs : swings.highs).slice(-2);
  const higherLow = last2Lows.length === 2 && last2Lows[1].price > last2Lows[0].price;
  const higherHigh = last2Highs.length === 2 && last2Highs[1].price > last2Highs[0].price;
  const lowerHigh = last2Highs.length === 2 && last2Highs[1].price < last2Highs[0].price;
  const lowerLow = last2Lows.length === 2 && last2Lows[1].price < last2Lows[0].price;

  const isBullCandle = latest.close > latest.open || (prev && prev.close > prev.open && latest.close >= prev.open);
  const isBearCandle = latest.close < latest.open || (prev && prev.close < prev.open && latest.close <= prev.open);

  const pattern15m = tfKey === '15m' ? detect15mPattern(candles, ema21, osc) : null;
  const pattern1h = tfKey === '1h' ? detect15mPattern(candles, ema21, osc) : null;
  // 盘中行情留给实时曲线。水平线和观察事件仅使用已收盘 4H，回放扫描无需生成绘图数据。
  // 默认 v10 视图（includeTiered = false）零三级重放开销；开启三级对照视图时仅执行一次 buildTiered4hHistory 并复用给观察点。
  const chart4 = tfKey === '4h' && !skipChart;
  const majorLevels4h = chart4 ? detectMajor4hLevels(candles, nowSec) : null;
  const tieredHist4h = chart4 && includeTiered ? buildTiered4hHistory(candles, nowSec) : null;
  const tieredLevels4h = tieredHist4h ? tieredHist4h.latest : null;
  const watchSignals4h = chart4
    ? detect4hWatchSignals(candles, osc, ema200, null, nowSec, tieredHist4h ? { includeTiered: true, tieredHist: tieredHist4h } : {})
    : null;

  return {
    tfKey,
    candles,
    spot,
    ema21,
    ema55,
    ema200,
    osc,
    extremePoints,
    swings,
    structurePivots,
    sr,
    majorLevels4h,
    tieredLevels4h,
    watchSignals4h,
    wicks,
    lastEma21,
    lastEma55,
    lastEma200,
    lastOsc,
    minOscRecent: Number.isFinite(minOscRecent) ? minOscRecent : null,
    maxOscRecent: Number.isFinite(maxOscRecent) ? maxOscRecent : null,
    aboveEma21: lastEma21 != null && spot >= lastEma21,
    aboveEma200: lastEma200 != null && spot >= lastEma200,
    higherLow,
    higherHigh,
    lowerHigh,
    lowerLow,
    isBullCandle,
    isBearCandle,
    pattern15m,
    pattern1h,
  };
}

/**
 * 识别真正的 4H 大级别水平关键位（供实时扫描器与主图「4H 关键位」按钮共用，保证完全一致）
 * 规则：近 220 根已收盘 4H（约 36.7 天）内，用自适应 ZigZag 提取显著波段拐点，
 * 按 ±0.6%~1.0% 聚类（触碰间隔 ≥ 6 根 = 24h），只保留「≥ 2 次触碰」或「现行箱体绝对高低点」，
 * 剔除近期实体反复穿烂的杂波位，整张图最多保留 6 条清晰大级别水平线。
 */
export function extractRaw4hLevelCandidates(closed = [], symbol = '') {
  if (!Array.isArray(closed) || closed.length < 40) return null;

  const win = closed.slice(-220);
  const spot = win[win.length - 1].close;
  const asOfCloseTs = win[win.length - 1].time + 14400;
  if (!(spot > 0)) return null;

  const recent60 = win.slice(-60);
  const ranges = recent60.map((b) => (b.high - b.low) / b.close).sort((a, b) => a - b);
  const medRange = ranges[Math.floor(ranges.length / 2)] || 0.012;
  const zzPct = Math.max(0.014, Math.min(0.036, medRange * 2.0));
  const clusterTol = Math.max(0.006, Math.min(0.010, medRange * 0.55));
  const minSpacing = Math.max(0.014, Math.min(0.032, medRange * 1.55));

  const activeBars = win.slice(-120);
  const activeHiBar = activeBars.reduce((best, b) => (b.high > best.high ? b : best), activeBars[0]);
  const activeLoBar = activeBars.reduce((best, b) => (b.low < best.low ? b : best), activeBars[0]);
  const boxTop = activeHiBar.high;
  const boxBot = activeLoBar.low;

  const confirmTimeAt = (cIdx) => {
    const clamped = Math.max(0, Math.min(win.length - 1, cIdx));
    return win[clamped].time + 14400;
  };

  const pivots = [];
  let dir = 0;
  let extIdx = 0;
  for (let i = 1; i < win.length; i += 1) {
    const b = win[i];
    if (dir === 0) {
      if (b.high >= win[extIdx].low * (1 + zzPct)) {
        pivots.push({ kind: 'L', idx: extIdx, time: win[extIdx].time, confirmIdx: i, confirmTime: confirmTimeAt(i), price: win[extIdx].low });
        dir = 1;
        extIdx = i;
      } else if (b.low <= win[extIdx].high * (1 - zzPct)) {
        pivots.push({ kind: 'H', idx: extIdx, time: win[extIdx].time, confirmIdx: i, confirmTime: confirmTimeAt(i), price: win[extIdx].high });
        dir = -1;
        extIdx = i;
      } else if (b.high > win[extIdx].high) {
        extIdx = i;
      }
    } else if (dir === 1) {
      if (b.high > win[extIdx].high) {
        extIdx = i;
      } else if (b.low <= win[extIdx].high * (1 - zzPct)) {
        pivots.push({ kind: 'H', idx: extIdx, time: win[extIdx].time, confirmIdx: i, confirmTime: confirmTimeAt(i), price: win[extIdx].high });
        dir = -1;
        extIdx = i;
      }
    } else {
      if (b.low < win[extIdx].low) {
        extIdx = i;
      } else if (b.high >= win[extIdx].low * (1 + zzPct)) {
        pivots.push({ kind: 'L', idx: extIdx, time: win[extIdx].time, confirmIdx: i, confirmTime: confirmTimeAt(i), price: win[extIdx].low });
        dir = 1;
        extIdx = i;
      }
    }
  }
  if (win.length - 1 - extIdx >= 4) {
    const cIdx = extIdx + 4;
    pivots.push({
      kind: dir === 1 ? 'H' : 'L',
      idx: extIdx,
      time: win[extIdx].time,
      confirmIdx: cIdx,
      confirmTime: confirmTimeAt(cIdx),
      price: dir === 1 ? win[extIdx].high : win[extIdx].low,
    });
  }

  const ensureExtreme = (bar, kind) => {
    const idx = win.findIndex((b) => b.time === bar.time);
    const price = kind === 'H' ? bar.high : bar.low;
    if (idx >= 0 && win.length - 1 - idx >= 4 && !pivots.some((p) => Math.abs(p.idx - idx) <= 3)) {
      const cIdx = idx + 4;
      pivots.push({ kind, idx, time: bar.time, confirmIdx: cIdx, confirmTime: confirmTimeAt(cIdx), price });
    }
  };
  ensureExtreme(activeHiBar, 'H');
  ensureExtreme(activeLoBar, 'L');

  const relevantPivots = pivots.filter((p) => Math.abs(p.price - spot) / spot <= 0.22);
  const clusters = [];
  for (const p of relevantPivots.sort((a, b) => a.time - b.time)) {
    const match = clusters.find((cl) => Math.abs(cl.price - p.price) / cl.price <= clusterTol);
    if (match) {
      if (!match.touches.some((t) => Math.abs(t.idx - p.idx) < 6)) {
        match.touches.push(p);
        if (p.kind === 'H') match.highCount += 1;
        else match.lowCount += 1;
        match.bandLow = Math.min(match.bandLow, p.price);
        match.bandHigh = Math.max(match.bandHigh, p.price);
        match.price = match.touches.reduce((s, x) => s + x.price, 0) / match.touches.length;
        match.lastIdx = Math.max(match.lastIdx, p.idx);
      }
    } else {
      clusters.push({
        price: p.price,
        bandLow: p.price,
        bandHigh: p.price,
        touches: [p],
        highCount: p.kind === 'H' ? 1 : 0,
        lowCount: p.kind === 'L' ? 1 : 0,
        lastIdx: p.idx,
      });
    }
  }

  const resolveTieredRole = (cl, isTopExtreme, isBotExtreme) => {
    const rawFlip = cl.highCount >= 1 && cl.lowCount >= 1;
    const highDominantRes = cl.price >= spot && cl.highCount >= Math.max(2, cl.lowCount * 2);
    const lowDominantSup = cl.price <= spot && cl.lowCount >= Math.max(2, cl.highCount * 2);
    const topCeilingRes = isTopExtreme && cl.price >= spot * 0.996 && cl.highCount >= cl.lowCount;
    const botFloorSup = isBotExtreme && cl.price <= spot * 1.004 && cl.lowCount >= cl.highCount;

    // 严格区分「纯前高/前低未确认回踩」与「双侧已回踩确认互换」，修复价格在 (-0.4%, 0) 死区被误标反方向的问题（如 HYPE 68.0615）
    if (cl.highCount >= 1 && cl.lowCount === 0) {
      if (cl.price < spot * 0.996) {
        return { tieredRole: 'FLIP', flipStatus: 'breakout_pending', tieredKind: '突破待确认互换' };
      }
      return {
        tieredRole: 'RES',
        flipStatus: 'none',
        tieredKind: isTopExtreme && cl.touches.length < 2 ? '大前高' : '箱体上沿',
      };
    }
    if (cl.lowCount >= 1 && cl.highCount === 0) {
      if (cl.price > spot * 1.004) {
        return { tieredRole: 'FLIP', flipStatus: 'breakout_pending', tieredKind: '突破待确认互换' };
      }
      return {
        tieredRole: 'SUP',
        flipStatus: 'none',
        tieredKind: isBotExtreme && cl.touches.length < 2 ? '大前低' : '箱体下沿',
      };
    }
    if (rawFlip && !topCeilingRes && !botFloorSup && !highDominantRes && !lowDominantSup) {
      return { tieredRole: 'FLIP', flipStatus: 'confirmed_flip', tieredKind: '支阻互换' };
    }
    const r = (topCeilingRes || highDominantRes || cl.price >= spot) ? 'RES' : 'SUP';
    return {
      tieredRole: r,
      flipStatus: 'none',
      tieredKind: r === 'RES' ? '箱体上沿' : '箱体下沿',
    };
  };

  const recent24 = win.slice(-24);
  const scored = [];
  const weakExtras = [];
  for (const cl of clusters) {
    let bodyCross = 0;
    for (const b of recent24) {
      const lo = Math.min(b.open, b.close);
      const hi = Math.max(b.open, b.close);
      if (lo < cl.price * 0.998 && hi > cl.price * 1.002) bodyCross += 1;
    }
    const isTopExtreme = Math.abs(cl.price - boxTop) / boxTop <= clusterTol * 1.3;
    const isBotExtreme = Math.abs(cl.price - boxBot) / boxBot <= clusterTol * 1.3;
    const isRangeExtreme = isTopExtreme || isBotExtreme;
    const rawFlip = cl.highCount >= 1 && cl.lowCount >= 1;
    const distSpot = Math.abs(cl.price - spot) / spot;

    const sortedConfirm = cl.touches.map((t) => t.confirmTime).filter(Number.isFinite).sort((a, b) => a - b);
    const firstCandidateTime = cl.touches.length >= 2
      ? (sortedConfirm[1] ?? sortedConfirm[0] ?? asOfCloseTs)
      : (sortedConfirm[0] ?? asOfCloseTs);
    const bandWidthPct = Number((((cl.bandHigh - cl.bandLow) / cl.price) * 100).toFixed(2)) + 0;
    const centerToBandLowPct = Number((((cl.bandLow - cl.price) / cl.price) * 100).toFixed(2)) + 0;
    const centerToBandHighPct = Number((((cl.bandHigh - cl.price) / cl.price) * 100).toFixed(2)) + 0;
    const source = isRangeExtreme
      ? (cl.touches.length < 2 ? 'range_extreme_single' : 'range_extreme')
      : 'multi_cluster';
    const { tieredRole, flipStatus, tieredKind } = resolveTieredRole(cl, isTopExtreme, isBotExtreme);
    const matureTouches = cl.touches.filter((t) => (win.length - 1 - t.idx) >= 10);
    const hasMatureTouch = matureTouches.length >= 1;
    const proxBonus = Math.max(0, 1 - Math.abs(cl.price - spot) / Math.max(boxTop - boxBot, spot * 0.05)) * 1.5;
    const score = cl.touches.length * 3.0 + (rawFlip ? 2.5 : 0) + (isRangeExtreme ? 4.5 : 0) + proxBonus - bodyCross * 0.8;
    const priceLabel = symbol ? formatCryptoPrice(cl.price, symbol) : String(Number(cl.price.toFixed(4)));

    if (cl.touches.length < 2 && !isRangeExtreme) continue;
    if (bodyCross >= 4 && !isRangeExtreme) {
      // 穿烂临界（bodyCross === 4）且近现价的多触点仅作为 B 级弱确认观察候补，严禁进入正式 S/A 或 v10
      if (bodyCross === 4 && distSpot <= 0.12 && cl.touches.length >= 2) {
        weakExtras.push({
          price: Number(cl.price.toFixed(4)),
          bandLow: Number(cl.bandLow.toFixed(4)),
          bandHigh: Number(cl.bandHigh.toFixed(4)),
          bandWidthPct,
          centerToBandLowPct,
          centerToBandHighPct,
          touches: cl.touches.map((t) => ({ time: t.time, price: t.price, kind: t.kind, confirmTime: t.confirmTime })),
          touchCount: cl.touches.length,
          highCount: cl.highCount,
          lowCount: cl.lowCount,
          isFlip: tieredRole === 'FLIP',
          isRangeExtreme: false,
          hasMatureTouch,
          bodyCross,
          kind: tieredKind,
          role: tieredRole,
          tieredRole,
          tieredKind,
          flipStatus,
          source,
          firstCandidateTime,
          firstVisibleTime: firstCandidateTime,
          distSpot,
          label: `4H ${tieredKind} ${priceLabel}`,
          score,
          weakReason: 'body_cross_borderline',
        });
      }
      continue;
    }

    // 仅真正均衡的顶底互换，或纯前高被站上/纯前低被跌破才归为「支阻互换」(暗黄)；
    // 现行箱体极值顶/底或高/低点压倒性主导（≥2倍且位于对应压力/支撑侧）归入暗红(RES)/暗绿(SUP)
    const brokenHighToSup = cl.highCount >= 1 && cl.lowCount === 0 && cl.price < spot * 0.996;
    const brokenLowToRes = cl.lowCount >= 1 && cl.highCount === 0 && cl.price > spot * 1.004;
    const highDominantRes = cl.price >= spot && cl.highCount >= Math.max(2, cl.lowCount * 2);
    const lowDominantSup = cl.price <= spot && cl.lowCount >= Math.max(2, cl.highCount * 2);
    const topCeilingRes = isTopExtreme && cl.price >= spot * 0.996 && cl.highCount >= cl.lowCount;
    const botFloorSup = isBotExtreme && cl.price <= spot * 1.004 && cl.lowCount >= cl.highCount;
    const isFlip = brokenHighToSup || brokenLowToRes || (rawFlip && !topCeilingRes && !botFloorSup && !highDominantRes && !lowDominantSup);
    const role = isFlip ? 'FLIP' : (topCeilingRes || highDominantRes || cl.price >= spot ? 'RES' : 'SUP');

    const kind = isFlip
      ? '支阻互换'
      : role === 'RES'
        ? (isTopExtreme && cl.touches.length < 2 ? '大前高' : '箱体上沿')
        : (isBotExtreme && cl.touches.length < 2 ? '大前低' : '箱体下沿');
    scored.push({
      price: Number(cl.price.toFixed(4)),
      bandLow: Number(cl.bandLow.toFixed(4)),
      bandHigh: Number(cl.bandHigh.toFixed(4)),
      bandWidthPct,
      centerToBandLowPct,
      centerToBandHighPct,
      touches: cl.touches.map((t) => ({ time: t.time, price: t.price, kind: t.kind, confirmTime: t.confirmTime })),
      touchCount: cl.touches.length,
      highCount: cl.highCount,
      lowCount: cl.lowCount,
      isFlip,
      isRangeExtreme,
      hasMatureTouch,
      bodyCross,
      kind,
      role,
      tieredRole,
      tieredKind,
      flipStatus,
      source,
      firstCandidateTime,
      firstVisibleTime: firstCandidateTime,
      distSpot,
      label: `4H ${kind} ${priceLabel}`,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);

  const singleExtras = [];
  if (pivots.length >= 2) {
    const orderedPivots = [...pivots].sort((a, b) => a.idx - b.idx);
    const recent8 = win.slice(-8);
    for (let i = 0; i < orderedPivots.length; i += 1) {
      const p = orderedPivots[i];
      const age = win.length - 1 - p.idx;
      if (age < 4 || age > 120) continue;
      const distSpot = Math.abs(p.price - spot) / spot;
      if (distSpot > 0.22) continue;
      if (p.kind === 'H' && p.price < spot * 0.994) continue;
      if (p.kind === 'L' && p.price > spot * 1.006) continue;
      const prev = i > 0 ? orderedPivots[i - 1] : null;
      const next = i < orderedPivots.length - 1 ? orderedPivots[i + 1] : null;
      const leftAmp = prev ? Math.abs(p.price - prev.price) / p.price : zzPct;
      const rightAmp = next ? Math.abs(next.price - p.price) / p.price : Math.abs(spot - p.price) / p.price;
      const prominence = Math.min(leftAmp, rightAmp);
      const maxSwing = Math.max(leftAmp, rightAmp);

      // 近 8 根（~32h）必须彻底未被实体穿过；近 24 根与形成后累计实体穿过 ≤ 2 次（允许单次假突破回落，排除横盘穿烂）
      let recent8Cross = 0;
      for (const b of recent8) {
        const lo = Math.min(b.open, b.close);
        const hi = Math.max(b.open, b.close);
        if (lo < p.price * 0.998 && hi > p.price * 1.002) recent8Cross += 1;
      }

      let recentCross = 0;
      for (const b of recent24) {
        const lo = Math.min(b.open, b.close);
        const hi = Math.max(b.open, b.close);
        if (lo < p.price * 0.998 && hi > p.price * 1.002) recentCross += 1;
      }

      let slicedAfter = 0;
      for (let j = p.idx + 2; j < win.length; j += 1) {
        const b = win[j];
        const lo = Math.min(b.open, b.close);
        const hi = Math.max(b.open, b.close);
        if (lo < p.price * 0.998 && hi > p.price * 1.002) slicedAfter += 1;
      }

      const kind = p.kind === 'H' ? '大前高' : '大前低';
      const role = p.kind === 'H' ? 'RES' : 'SUP';
      const priceLabel = symbol ? formatCryptoPrice(p.price, symbol) : String(Number(p.price.toFixed(4)));
      const matureCloseTs = p.time + 9 * 14400; // age >= 8 bars after pivot open => close of bar idx+8
      const firstCandidateTime = Math.min(asOfCloseTs, Math.max(p.confirmTime, age >= 8 ? matureCloseTs : p.confirmTime));

      const strictOk = age >= 8 && prominence >= zzPct * 1.2 && maxSwing >= zzPct * 1.75
        && recent8Cross === 0 && recentCross <= 2 && slicedAfter <= 2;

      if (strictOk) {
        singleExtras.push({
          price: Number(p.price.toFixed(4)),
          bandLow: Number(p.price.toFixed(4)),
          bandHigh: Number(p.price.toFixed(4)),
          bandWidthPct: 0,
          centerToBandLowPct: 0,
          centerToBandHighPct: 0,
          touches: [{ time: p.time, price: p.price, kind: p.kind, confirmTime: p.confirmTime }],
          touchCount: 1,
          highCount: p.kind === 'H' ? 1 : 0,
          lowCount: p.kind === 'L' ? 1 : 0,
          isFlip: false,
          isSinglePivot: true,
          isRangeExtreme: false,
          hasMatureTouch: true,
          bodyCross: recentCross,
          kind,
          role,
          tieredRole: role,
          tieredKind: kind,
          flipStatus: 'none',
          source: 'single_pivot',
          firstCandidateTime,
          firstVisibleTime: firstCandidateTime,
          label: `4H ${kind} ${priceLabel}`,
          score: prominence * 100 + maxSwing * 30,
          distSpot,
        });
      } else if (distSpot <= 0.12 && prominence >= zzPct * 1.1 && maxSwing >= zzPct * 1.5 && recentCross <= 3 && slicedAfter <= 3) {
        weakExtras.push({
          price: Number(p.price.toFixed(4)),
          bandLow: Number(p.price.toFixed(4)),
          bandHigh: Number(p.price.toFixed(4)),
          bandWidthPct: 0,
          centerToBandLowPct: 0,
          centerToBandHighPct: 0,
          touches: [{ time: p.time, price: p.price, kind: p.kind, confirmTime: p.confirmTime }],
          touchCount: 1,
          highCount: p.kind === 'H' ? 1 : 0,
          lowCount: p.kind === 'L' ? 1 : 0,
          isFlip: false,
          isSinglePivot: true,
          isRangeExtreme: false,
          hasMatureTouch: age >= 8,
          bodyCross: recentCross,
          kind,
          role,
          tieredRole: role,
          tieredKind: kind,
          flipStatus: 'none',
          source: 'single_pivot',
          firstCandidateTime: p.confirmTime,
          firstVisibleTime: p.confirmTime,
          label: `4H ${kind} ${priceLabel}`,
          score: prominence * 100 + maxSwing * 30,
          distSpot,
          weakReason: age < 8 ? 'immature_pivot' : 'confirmation_borderline',
        });
      }
    }
    singleExtras.sort((a, b) => a.distSpot - b.distSpot || b.score - a.score);
  }

  return { scored, singleExtras, weakExtras, spot, asOfCloseTs, clusterTol, minSpacing, medRange, boxTop, boxBot };
}

export function detectMajor4hLevels(candles4h = [], closeTs = Infinity, symbol = '') {
  if (!Array.isArray(candles4h) || candles4h.length < 40) return [];
  const closed = Number.isFinite(closeTs)
    ? candles4h.filter((b) => b.time + 14400 <= closeTs)
    : candles4h;
  const raw = extractRaw4hLevelCandidates(closed, symbol);
  if (!raw) return [];

  const { scored, singleExtras, spot, minSpacing } = raw;
  const kept = [];
  for (const lv of scored) {
    if (kept.some((k) => Math.abs(k.price - lv.price) / k.price < minSpacing)) continue;
    kept.push(lv);
    if (kept.length >= 6) break;
  }

  // v9.1：不挤掉近处（≤12%）多次确认位的前提下，补充清晰、波段显著的单次 4H 大前高/大前低；
  // 若 6 个槽位已满，仅允许距现价 ≤12% 的近期清晰前高/前低替换掉距现价 >12% 的远期非极值老线
  for (const lv of singleExtras) {
    if (kept.some((k) => Math.abs(k.price - lv.price) / k.price < minSpacing)) continue;
    if (kept.length < 6) {
      kept.push(lv);
    } else if (lv.distSpot <= 0.12) {
      // 仅替换距现价 >12% 且非箱体绝对极值的远期老线，绝不挤掉近处多次确认位
      let farIdx = -1;
      let farDist = 0.12;
      for (let k = 0; k < kept.length; k += 1) {
        if (kept[k].isRangeExtreme) continue;
        const d = Math.abs(kept[k].price - spot) / spot;
        if (d > farDist) {
          farDist = d;
          farIdx = k;
        }
      }
      if (farIdx >= 0) kept[farIdx] = lv;
    }
  }
  return kept.sort((a, b) => b.price - a.price);
}

/**
 * QUANT-02 隔离对照算法：因果迟滞（Hysteresis）4H 关键位稳定性状态机（单步纯函数）。
 * 解决动态 minSpacing 轻微波动导致有效关键位在某根 4H 消失、下一根又恢复的抖动问题。
 * 规则（仅读已收盘 4H，绝无硬编码价位/日期，绝无未来函数）：
 * - 保留（Retention）：上一根已激活关键位在当前候选池中仍有效（同价区 ≤ clusterTol*1.35、未穿烂、未滑出 22%），
 *   优先保留并更新其最新触碰/角色，最小非重叠间距由 enterSpacing 放宽至 retainSpacing = max(1.2%, minSpacing*0.72)。
 * - 失效（Invalidation）：候选池已淘汰（滑出 220 根窗 / 距现价 >22% / 近 24 根实体穿烂 ≥4 次 / 单次位近期被穿）、
 *   或与更高分保留位发生价区重叠（间距 < retainSpacing）时立即剔除。
 * - 替换（Replacement）：空槽优先按 enterSpacing（近处 ≤12% 且 ≥3 触强聚类或箱体极值允许按 retainSpacing）补入新候选；
 *   满 6 槽时仅允许近处（≤12%）或箱体极值新候选替换距现价 >12% 的远期非极值老线；若 6 槽均在 ≤12% 内或为箱体极值，则不替换。
 */
export function stepStable4hLevels(prevActive = [], raw = null) {
  if (!raw) return [];
  const { scored, singleExtras, spot, clusterTol, minSpacing } = raw;
  const enterSpacing = minSpacing;
  const retainSpacing = Math.max(0.012, minSpacing * 0.72);
  const matchTol = clusterTol * 1.35;
  const pool = [...scored, ...singleExtras];
  const usedPool = new Set();

  // 1) 保留与失效：匹配上一根已收盘 4H 的激活关键位
  const retainedCandidates = [];
  for (const prev of prevActive || []) {
    if (!Number.isFinite(prev?.price)) continue;
    let bestIdx = -1;
    let bestErr = Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      if (usedPool.has(i)) continue;
      const cand = pool[i];
      const err = Math.abs(cand.price - prev.price) / prev.price;
      if (err > matchTol) continue;
      const parityPenalty = Boolean(cand.isSinglePivot) === Boolean(prev.isSinglePivot) ? 0 : 0.002;
      if (err + parityPenalty < bestErr) {
        bestErr = err + parityPenalty;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      usedPool.add(bestIdx);
      const matched = pool[bestIdx];
      retainedCandidates.push({
        ...matched,
        stability: {
          status: 'retained',
          retainedBars: (prev.stability?.retainedBars || 0) + 1,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        },
      });
    }
  }

  // 1b) 同区升级：若同价区（< retainSpacing）内出现触碰更多且分数更高的新聚类，原地升级，避免弱 2 触老线永久压制强 3 触位
  for (let r = 0; r < retainedCandidates.length; r += 1) {
    const cur = retainedCandidates[r];
    if (cur.isRangeExtreme) continue;
    let upgradeIdx = -1;
    for (let i = 0; i < scored.length; i += 1) {
      if (usedPool.has(i)) continue;
      const cand = scored[i];
      const gap = Math.abs(cand.price - cur.price) / Math.min(cand.price, cur.price);
      if (gap >= retainSpacing) continue;
      const clearlyStronger = (cand.touchCount > cur.touchCount && cand.score >= cur.score + 1.0)
        || (cand.score >= cur.score + 2.5);
      if (clearlyStronger && (upgradeIdx < 0 || cand.score > scored[upgradeIdx].score)) {
        upgradeIdx = i;
      }
    }
    if (upgradeIdx >= 0) {
      usedPool.add(upgradeIdx);
      const upgraded = scored[upgradeIdx];
      retainedCandidates[r] = {
        ...upgraded,
        stability: {
          status: 'upgraded',
          retainedBars: 0,
          replacedPrice: cur.price,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        },
      };
    }
  }

  // 保留位按极值优先 + 分数降序做 retainSpacing 冲突消解
  retainedCandidates.sort((a, b) => (Number(Boolean(b.isRangeExtreme)) - Number(Boolean(a.isRangeExtreme))) || (b.score - a.score));
  const kept = [];
  for (const lv of retainedCandidates) {
    if (kept.some((k) => Math.abs(k.price - lv.price) / Math.min(k.price, lv.price) < retainSpacing)) continue;
    kept.push(lv);
    if (kept.length >= 6) break;
  }

  const pickReplaceVictim = (cand) => {
    const candDist = Math.abs(cand.price - spot) / spot;
    if (!(candDist <= 0.12 || cand.isRangeExtreme)) return -1;
    // 满 6 槽时仅允许替换距现价 >12% 的远期非极值老线；若全为近端（≤12%）或箱体极值则不替换
    let farIdx = -1;
    let farDist = 0.12;
    for (let k = 0; k < kept.length; k += 1) {
      if (kept[k].isRangeExtreme) continue;
      const d = Math.abs(kept[k].price - spot) / spot;
      if (d > farDist) {
        farDist = d;
        farIdx = k;
      }
    }
    return farIdx;
  };

  // 2) 补入新多次聚类候选（普通位用 enterSpacing；箱体极值或近处 ≥3 触强聚类允许以 retainSpacing 与保留位共存，不挤掉已保留位）
  for (let i = 0; i < scored.length; i += 1) {
    if (usedPool.has(i)) continue;
    const cand = scored[i];
    const candDist = Math.abs(cand.price - spot) / spot;
    const reqSpace = (cand.isRangeExtreme || (cand.touchCount >= 3 && candDist <= 0.12)) ? retainSpacing : enterSpacing;
    if (kept.some((k) => Math.abs(k.price - cand.price) / Math.min(k.price, cand.price) < reqSpace)) continue;
    if (kept.length < 6) {
      kept.push({
        ...cand,
        stability: {
          status: 'new',
          retainedBars: 0,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        },
      });
    } else {
      const victimIdx = pickReplaceVictim(cand);
      if (victimIdx >= 0) {
        kept[victimIdx] = {
          ...cand,
          stability: {
            status: 'replaced',
            retainedBars: 0,
            replacedPrice: kept[victimIdx].price,
            enterSpacing: Number((enterSpacing * 100).toFixed(3)),
            retainSpacing: Number((retainSpacing * 100).toFixed(3)),
          },
        };
      }
    }
  }

  // 3) 补入清晰单次大前高/大前低（与 v9.1 一致：尊重 enterSpacing，满槽仅替换 >12% 远期非极值老线）
  for (let i = 0; i < singleExtras.length; i += 1) {
    if (usedPool.has(scored.length + i)) continue;
    const cand = singleExtras[i];
    if (kept.some((k) => Math.abs(k.price - cand.price) / Math.min(k.price, cand.price) < enterSpacing)) continue;
    if (kept.length < 6) {
      kept.push({
        ...cand,
        stability: {
          status: 'new',
          retainedBars: 0,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        },
      });
    } else if (cand.distSpot <= 0.12) {
      let farIdx = -1;
      let farDist = 0.12;
      for (let k = 0; k < kept.length; k += 1) {
        if (kept[k].isRangeExtreme) continue;
        const d = Math.abs(kept[k].price - spot) / spot;
        if (d > farDist) {
          farDist = d;
          farIdx = k;
        }
      }
      if (farIdx >= 0) {
        kept[farIdx] = {
          ...cand,
          stability: {
            status: 'replaced',
            retainedBars: 0,
            replacedPrice: kept[farIdx].price,
            enterSpacing: Number((enterSpacing * 100).toFixed(3)),
            retainSpacing: Number((retainSpacing * 100).toFixed(3)),
          },
        };
      }
    }
  }

  return kept.sort((a, b) => b.price - a.price);
}

/**
 * QUANT-02 隔离对照：按确定性已收盘 4H 因果重放（默认回放最近 48 根已收盘 4H = 8 天预热）计算稳定关键位。
 * 保证无未来函数、无硬编码、仅依赖 closeTs 之前已收盘 4H 数据且完全可复现。
 */
export function detectStableMajor4hLevels(candles4h = [], closeTs = Infinity, symbol = '', options = {}) {
  if (!Array.isArray(candles4h) || candles4h.length < 40) return [];
  const closed = Number.isFinite(closeTs)
    ? candles4h.filter((b) => b.time + 14400 <= closeTs)
    : candles4h;
  if (closed.length < 40) return [];
  const replayBars = Math.max(1, Math.min(closed.length - 40, Number(options.replayBars) || 48));
  let active = [];
  for (let end = closed.length - replayBars; end <= closed.length; end += 1) {
    const raw = extractRaw4hLevelCandidates(closed.slice(0, end), symbol);
    active = stepStable4hLevels(active, raw);
  }
  return active;
}

/** 对照 v10 关键位与稳定对照关键位集合差异（只读辅助，用于 UI 与回测报告） */
export function compareMajor4hLevelSets(v10Levels = [], stableLevels = []) {
  const tol = 0.004;
  const hasMatch = (list, target) => (list || []).some(
    (lv) => Number.isFinite(lv?.price) && Math.abs(lv.price - target.price) / target.price <= tol
  );
  const retainedOnly = (stableLevels || []).filter((lv) => !hasMatch(v10Levels, lv));
  const droppedInStable = (v10Levels || []).filter((lv) => !hasMatch(stableLevels, lv));
  return {
    same: retainedOnly.length === 0 && droppedInStable.length === 0,
    retainedOnly,
    droppedInStable,
  };
}

/**
 * QUANT-03 三级 4H 关键位分层判定（仅隔离对照，不改 v10 生产默认行为）：
 * - S 级：多次验证（≥3 触且近 24 根实体穿破 ≤2 次且成熟）、或 ≥2 触箱体极值且清晰。
 * - A 级：已确认的重要前高/前低（含单次箱体极值与单次大前高/大前低补位）、2 触多点聚类、或支阻互换。
 * - B 级：近现价（≤12%）有效但因间距冲突、6 槽名额限制或确认度不足落选的位置，严格仅观察，禁止进入正式开单路径。
 */
export function classifyTiered4hLevel(lv) {
  if (!lv) return 'B';
  if (lv.observationOnly || lv.weakReason) return 'B';
  const tc = Number(lv.touchCount) || 0;
  const bc = Number(lv.bodyCross) || 0;
  if ((tc >= 3 && bc <= 2 && lv.hasMatureTouch) || (lv.isRangeExtreme && tc >= 2 && bc <= 2)) {
    return 'S';
  }
  return 'A';
}

/**
 * QUANT-03 纯因果单步状态转移（冷启动逐根重放与分段恢复 100% 等价）：
 * - 保留（Retention）：上一根已收盘 4H 正式 S/A 位仍在候选池（容差 clusterTol*1.35）时优先保留并冻结 earliest firstVisibleTime，
 *   非重叠间距由 enterSpacing 放宽至 retainSpacing = max(1.2%, minSpacing*0.72)。
 * - 同区升级（Upgrade）：同价区（< retainSpacing）内出现箱体极值或触碰更多/分差显著领先的新聚类时原地升级（被替代者落入 B 级）。
 * - 失效（Invalidation）：跌出候选池（超 220 根窗 / 距现价 >22% / 非极值近 24 根穿破 ≥4 次 / 单次位被穿）或发生 < retainSpacing 冲突时立即剔除。
 * - 远近配额与替换（Near/Far & Replacement）：正式最多 6 槽，远端（>12% 非极值）最多占 2 槽；近端（≤12%）优先补空，满 6 槽时仅替换最远的 >12% 非极值老线，绝不挤掉近端已保留位。
 * - B 级收集：所有未入选正式 S/A 的近现价（≤12%）有效候选按 spacing / slot_limit / confirmation 归入 B 级（最多 4 条），严格标记 observationOnly: true, canEnterFormal: false。
 */
export function stepTiered4hLevels(prevFormal = [], raw = null, symbol = '', stepOptions = {}) {
  if (!raw) {
    return { formalLevels: [], sLevels: [], aLevels: [], bLevels: [], allLevels: [], meta: null };
  }
  const isInitialSeed = Boolean(stepOptions?.isInitialSeed);
  const originCloseTs = Number.isFinite(stepOptions?.originCloseTs) ? stepOptions.originCloseTs : null;
  const { scored = [], singleExtras = [], weakExtras = [], spot, asOfCloseTs, clusterTol, minSpacing } = raw;
  const enterSpacing = minSpacing;
  const retainSpacing = Math.max(0.010, minSpacing * 0.72);
  const matchTol = clusterTol * 1.35;
  const MAX_FORMAL = 6;
  const MAX_FAR_NON_EXTREME = 2;
  const MAX_B = 4;

  const pool = [...scored, ...singleExtras];
  const usedPool = new Set();
  const displacedForB = [];

  const toFormalRecord = (cand, stabilityMeta, frozenCandidateTime, formalEntryTime, formalTimeStatus = 'exact') => {
    const role = cand.tieredRole || cand.role;
    const kind = cand.tieredKind || cand.kind;
    const flipStatus = cand.flipStatus || (role === 'FLIP' ? 'confirmed_flip' : 'none');
    const tier = classifyTiered4hLevel(cand);
    const priceLabel = symbol ? formatCryptoPrice(cand.price, symbol) : String(Number(cand.price.toFixed(4)));
    const rawCandidateTime = cand.firstCandidateTime ?? cand.firstVisibleTime ?? asOfCloseTs;
    const windowCandidateTime = Math.min(rawCandidateTime, asOfCloseTs);
    const isTruncated = formalTimeStatus === 'window_truncated';
    // 若该位在当前历史窗口起点（startEnd）即已入场且延续至今，其真实首次入选早于可见历史，
    // 诚实标记 formalTimeStatus='window_truncated'、firstFormalTime/firstCandidateTime/firstVisibleTime/retainedBars=null，
    // 绝不把窗口起点伪装成真实首次入选时刻；仅通过 windowCandidateTime 给出当前 220 根窗内的候选确认时间。
    const firstCandidateTime = isTruncated
      ? null
      : (Number.isFinite(frozenCandidateTime)
        ? Math.min(frozenCandidateTime, asOfCloseTs)
        : windowCandidateTime);
    const firstFormalTime = isTruncated
      ? null
      : (Number.isFinite(formalEntryTime)
        ? Math.min(formalEntryTime, asOfCloseTs)
        : asOfCloseTs);
    return {
      ...cand,
      role,
      kind,
      isFlip: role === 'FLIP',
      flipStatus,
      tier,
      source: cand.source || (cand.isSinglePivot ? 'single_pivot' : (cand.isRangeExtreme ? 'range_extreme' : 'multi_cluster')),
      formalTimeStatus: isTruncated ? 'window_truncated' : 'exact',
      firstCandidateTime,
      firstFormalTime,
      // 正式线的可见时间严格等于本轮正式首次入选时间；早于窗口起点则为 null
      firstVisibleTime: firstFormalTime,
      windowCandidateTime,
      observationOnly: false,
      canEnterFormal: true,
      label: `4H ${kind} ${priceLabel}`,
      stability: {
        ...stabilityMeta,
        seededAtOrigin: isTruncated,
      },
    };
  };

  // 1) 保留与失效：匹配上一根已收盘 4H 的激活正式 S/A 关键位（保留时沿用原 formalTimeStatus / firstFormalTime / firstCandidateTime）
  const retainedCandidates = [];
  for (const prev of prevFormal || []) {
    if (!Number.isFinite(prev?.price) || prev.observationOnly || prev.tier === 'B') continue;
    let bestIdx = -1;
    let bestErr = Infinity;
    for (let i = 0; i < pool.length; i += 1) {
      if (usedPool.has(i)) continue;
      const cand = pool[i];
      const err = Math.abs(cand.price - prev.price) / prev.price;
      if (err > matchTol) continue;
      const parityPenalty = Boolean(cand.isSinglePivot) === Boolean(prev.isSinglePivot) ? 0 : 0.002;
      if (err + parityPenalty < bestErr) {
        bestErr = err + parityPenalty;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      usedPool.add(bestIdx);
      const matched = pool[bestIdx];
      const prevTruncated = prev.formalTimeStatus === 'window_truncated' || prev.stability?.seededAtOrigin === true;
      const prevCandTs = Number.isFinite(prev.firstCandidateTime) ? prev.firstCandidateTime : prev.firstVisibleTime;
      const prevFormalTs = Number.isFinite(prev.firstFormalTime) ? prev.firstFormalTime : prev.firstVisibleTime;
      const nextRetainedBars = prevTruncated
        ? null
        : (Number.isFinite(prev.stability?.retainedBars) ? prev.stability.retainedBars + 1 : 1);
      retainedCandidates.push(toFormalRecord(matched, {
        status: 'retained',
        retainedBars: nextRetainedBars,
        enterSpacing: Number((enterSpacing * 100).toFixed(3)),
        retainSpacing: Number((retainSpacing * 100).toFixed(3)),
      }, prevCandTs, prevFormalTs, prevTruncated ? 'window_truncated' : 'exact'));
    }
  }

  // 1b) 同区升级：同价区（< retainSpacing）出现更强多触点聚类或箱体极值时原地升级；新晋升级位以当前收盘 asOfCloseTs 记为首次正式入选时间
  for (let r = 0; r < retainedCandidates.length; r += 1) {
    const cur = retainedCandidates[r];
    if (cur.isRangeExtreme) continue;
    let upgradeIdx = -1;
    let upgradeScore = -Infinity;
    for (let i = 0; i < scored.length; i += 1) {
      if (usedPool.has(i)) continue;
      const cand = scored[i];
      const gap = Math.abs(cand.price - cur.price) / Math.min(cand.price, cur.price);
      if (gap >= retainSpacing) continue;
      const muchStronger = (cand.isRangeExtreme && cand.score >= cur.score)
        || (cand.touchCount > cur.touchCount && cand.score >= cur.score + 1.0)
        || cand.score >= cur.score + 2.5;
      if (!muchStronger || cand.score <= upgradeScore) continue;
      const collidesOtherStronger = retainedCandidates.some(
        (other, idx) => idx !== r
          && Math.abs(other.price - cand.price) / Math.min(other.price, cand.price) < retainSpacing
          && other.score >= cand.score
      );
      if (collidesOtherStronger) continue;
      upgradeScore = cand.score;
      upgradeIdx = i;
    }
    if (upgradeIdx >= 0) {
      usedPool.add(upgradeIdx);
      displacedForB.push(cur);
      const upCand = scored[upgradeIdx];
      retainedCandidates[r] = toFormalRecord(upCand, {
        status: 'upgraded',
        retainedBars: 0,
        replacedPrice: cur.price,
        replacedFirstFormalTime: cur.firstFormalTime,
        enterSpacing: Number((enterSpacing * 100).toFixed(3)),
        retainSpacing: Number((retainSpacing * 100).toFixed(3)),
      }, upCand.firstCandidateTime, asOfCloseTs, 'exact');
    }
  }

  // 1c) 保留位冲突消解：近现价(≤12%) > S级 > 分数（箱体极值已内置 +4.5 分加成），控制远端非极值最多占 2 槽
  const isNear = (lv) => Math.abs(lv.price - spot) / spot <= 0.12;
  const isFarNonExtreme = (lv) => !lv.isRangeExtreme && Math.abs(lv.price - spot) / spot > 0.12;
  retainedCandidates.sort((a, b) => (
    (Number(isNear(b)) - Number(isNear(a)))
    || ((b.tier === 'S' ? 1 : 0) - (a.tier === 'S' ? 1 : 0))
    || (b.score - a.score)
  ));

  const kept = [];
  for (const lv of retainedCandidates) {
    if (kept.some((k) => Math.abs(k.price - lv.price) / Math.min(k.price, lv.price) < retainSpacing)) {
      displacedForB.push(lv);
      continue;
    }
    if (isFarNonExtreme(lv) && kept.filter(isFarNonExtreme).length >= MAX_FAR_NON_EXTREME) {
      continue;
    }
    kept.push(lv);
    if (kept.length >= MAX_FORMAL) break;
  }

  const pickFarVictim = (cand) => {
    if (!(isNear(cand) || cand.isRangeExtreme)) return -1;
    let farIdx = -1;
    let farDist = 0.12;
    for (let k = 0; k < kept.length; k += 1) {
      if (kept[k].isRangeExtreme) continue;
      const d = Math.abs(kept[k].price - spot) / spot;
      if (d > farDist) {
        farDist = d;
        farIdx = k;
      }
    }
    return farIdx;
  };

  const entryTimeStatus = isInitialSeed ? 'window_truncated' : 'exact';
  const entryStatus = isInitialSeed ? 'seeded' : 'new';
  const entryRetainedBars = isInitialSeed ? null : 0;

  // 2) 补入新多次聚类候选：近现价/箱体极值优先，限制远端老线挤占近位；新入选/失效后重入均以当前收盘 asOfCloseTs 记为 firstFormalTime
  const remainingScoredIdx = [];
  for (let i = 0; i < scored.length; i += 1) {
    if (!usedPool.has(i)) remainingScoredIdx.push(i);
  }
  remainingScoredIdx.sort((ia, ib) => {
    const a = scored[ia];
    const b = scored[ib];
    return (
      (Number(Boolean(b.isRangeExtreme) || isNear(b)) - Number(Boolean(a.isRangeExtreme) || isNear(a)))
      || (b.score - a.score)
    );
  });

  for (const i of remainingScoredIdx) {
    const cand = scored[i];
    const candNear = isNear(cand);
    const reqSpace = (cand.isRangeExtreme || (cand.touchCount >= 3 && candNear)) ? retainSpacing : enterSpacing;
    if (kept.some((k) => Math.abs(k.price - cand.price) / Math.min(k.price, cand.price) < reqSpace)) continue;
    if (isFarNonExtreme(cand) && kept.filter(isFarNonExtreme).length >= MAX_FAR_NON_EXTREME) continue;
    if (kept.length < MAX_FORMAL) {
      usedPool.add(i);
      kept.push(toFormalRecord(cand, {
        status: entryStatus,
        retainedBars: entryRetainedBars,
        enterSpacing: Number((enterSpacing * 100).toFixed(3)),
        retainSpacing: Number((retainSpacing * 100).toFixed(3)),
      }, cand.firstCandidateTime, asOfCloseTs, entryTimeStatus));
    } else {
      const victimIdx = pickFarVictim(cand);
      if (victimIdx >= 0) {
        usedPool.add(i);
        kept[victimIdx] = toFormalRecord(cand, {
          status: isInitialSeed ? 'seeded' : 'replaced',
          retainedBars: entryRetainedBars,
          replacedPrice: kept[victimIdx].price,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        }, cand.firstCandidateTime, asOfCloseTs, entryTimeStatus);
      }
    }
  }

  // 3) 补入清晰单次大前高/大前低（遵循 enterSpacing、远端 2 槽上限、满槽仅替换 >12% 远端非极值）
  for (let i = 0; i < singleExtras.length; i += 1) {
    const poolIdx = scored.length + i;
    if (usedPool.has(poolIdx)) continue;
    const cand = singleExtras[i];
    if (kept.some((k) => Math.abs(k.price - cand.price) / Math.min(k.price, cand.price) < enterSpacing)) continue;
    if (isFarNonExtreme(cand) && kept.filter(isFarNonExtreme).length >= MAX_FAR_NON_EXTREME) continue;
    if (kept.length < MAX_FORMAL) {
      usedPool.add(poolIdx);
      kept.push(toFormalRecord(cand, {
        status: entryStatus,
        retainedBars: entryRetainedBars,
        enterSpacing: Number((enterSpacing * 100).toFixed(3)),
        retainSpacing: Number((retainSpacing * 100).toFixed(3)),
      }, cand.firstCandidateTime, asOfCloseTs, entryTimeStatus));
    } else {
      const victimIdx = pickFarVictim(cand);
      if (victimIdx >= 0) {
        usedPool.add(poolIdx);
        kept[victimIdx] = toFormalRecord(cand, {
          status: isInitialSeed ? 'seeded' : 'replaced',
          retainedBars: entryRetainedBars,
          replacedPrice: kept[victimIdx].price,
          enterSpacing: Number((enterSpacing * 100).toFixed(3)),
          retainSpacing: Number((retainSpacing * 100).toFixed(3)),
        }, cand.firstCandidateTime, asOfCloseTs, entryTimeStatus);
      }
    }
  }

  // 4) 正式 S/A 列表按价格降序排定并分配编号
  const rolePrefix = { RES: '压', SUP: '撑', FLIP: '换' };
  const roleCounter = { RES: 0, SUP: 0, FLIP: 0 };
  const formalLevels = kept
    .sort((a, b) => b.price - a.price)
    .map((lv) => {
      roleCounter[lv.role] = (roleCounter[lv.role] || 0) + 1;
      return { ...lv, code: `${rolePrefix[lv.role] || '位'}${roleCounter[lv.role]}` };
    });

  // 5) B 级观察位：仅收集未进入正式 S/A 的近现价（≤12%）有效候选，明确落选原因，严禁进入正式开单路径
  const bPool = [];
  const nearFormalDup = (p) => formalLevels.some((k) => Math.abs(k.price - p) / Math.min(k.price, p) <= clusterTol * 0.55);
  for (const cand of [...displacedForB, ...scored, ...singleExtras, ...weakExtras]) {
    if (!Number.isFinite(cand?.price)) continue;
    const dist = Math.abs(cand.price - spot) / spot;
    if (dist > 0.12) continue;
    if (nearFormalDup(cand.price)) continue;
    const withinSpacing = formalLevels.some(
      (k) => Math.abs(k.price - cand.price) / Math.min(k.price, cand.price) < enterSpacing
    );
    const dropReason = cand.weakReason
      ? 'confirmation'
      : withinSpacing
        ? 'spacing'
        : formalLevels.length >= MAX_FORMAL
          ? 'slot_limit'
          : 'confirmation';
    bPool.push({ cand, dropReason, dist });
  }
  const bClassRank = (c) => {
    if (c.weakReason) return 2;
    if ((c.touchCount || 0) >= 2) return 0;
    return 1;
  };
  bPool.sort((a, b) => (
    (bClassRank(a.cand) - bClassRank(b.cand))
    || ((a.dist <= 0.06 ? 0 : 1) - (b.dist <= 0.06 ? 0 : 1))
    || ((b.cand.touchCount || 0) - (a.cand.touchCount || 0))
    || (b.cand.score - a.cand.score)
    || (a.dist - b.dist)
  ));

  const bPicked = [];
  for (const item of bPool) {
    if (bPicked.some((x) => Math.abs(x.price - item.cand.price) / Math.min(x.price, item.cand.price) <= clusterTol * 1.1)) {
      continue;
    }
    const c = item.cand;
    const role = c.tieredRole || c.role;
    const kind = c.tieredKind || c.kind;
    const flipStatus = c.flipStatus || (role === 'FLIP' ? 'confirmed_flip' : 'none');
    const priceLabel = symbol ? formatCryptoPrice(c.price, symbol) : String(Number(c.price.toFixed(4)));
    const firstCandidateTime = Math.min(c.firstCandidateTime ?? c.firstVisibleTime ?? asOfCloseTs, asOfCloseTs);
    bPicked.push({
      ...c,
      role,
      kind,
      isFlip: role === 'FLIP',
      flipStatus,
      tier: 'B',
      source: c.source || (c.isSinglePivot ? 'single_pivot' : 'multi_cluster'),
      formalTimeStatus: 'observation_only',
      firstCandidateTime,
      firstFormalTime: null,
      firstVisibleTime: firstCandidateTime,
      windowCandidateTime: firstCandidateTime,
      dropReason: item.dropReason,
      observationOnly: true,
      canEnterFormal: false,
      label: `4H B级·${kind} ${priceLabel}`,
    });
    if (bPicked.length >= MAX_B) break;
  }
  const bLevels = bPicked
    .sort((a, b) => b.price - a.price)
    .map((lv, idx) => ({ ...lv, code: `B${idx + 1}` }));

  const sLevels = formalLevels.filter((l) => l.tier === 'S');
  const aLevels = formalLevels.filter((l) => l.tier === 'A');
  return {
    formalLevels,
    sLevels,
    aLevels,
    bLevels,
    allLevels: [...formalLevels, ...bLevels],
    meta: {
      spot,
      asOfCloseTs,
      originCloseTs,
      clusterTol,
      enterSpacing,
      retainSpacing,
      maxFormal: MAX_FORMAL,
      maxFarNonExtreme: MAX_FAR_NON_EXTREME,
      maxB: MAX_B,
    },
  };
}

/**
 * QUANT-03 统一固定起点因果重放器（一次线性扫描生成全部已收盘 4H 快照）：
 * - 默认固定从第 40 根已收盘 4H（或显式传入 options.originCloseTs）起连续推进至 closeTs，绝不使用滑动 48 根窗口。
 * - 起点步（end === startEnd）即已存在的正式位诚实标记 formalTimeStatus='window_truncated'（firstFormalTime/retainedBars=null），
 *   消除长箱体下因加载窗口长度不同导致的伪首次入选时间/保留根数漂移；在窗口内新入选/升级/失效重入的位精确记录 firstFormalTime 与 retainedBars。
 */
export function buildTiered4hHistory(candles4h = [], closeTs = Infinity, symbol = '', options = {}) {
  const empty = { formalLevels: [], sLevels: [], aLevels: [], bLevels: [], allLevels: [], meta: null };
  const byCloseTs = new Map();
  if (!Array.isArray(candles4h) || candles4h.length < 40) {
    return { latest: empty, byCloseTs, originCloseTs: null, barsProcessed: 0 };
  }
  const closed = Number.isFinite(closeTs)
    ? candles4h.filter((b) => b.time + 14400 <= closeTs)
    : candles4h;
  if (closed.length < 40) {
    return { latest: empty, byCloseTs, originCloseTs: null, barsProcessed: 0 };
  }

  let startEnd = 40;
  if (Number.isFinite(options.originCloseTs)) {
    const idx = closed.findIndex((b) => b.time + 14400 >= options.originCloseTs);
    if (idx >= 39) startEnd = idx + 1;
  } else if (Number.isFinite(options.replayBars) && options.replayBars > 0) {
    startEnd = Math.max(40, closed.length - Math.floor(options.replayBars));
  }

  const originCloseTs = closed[startEnd - 1].time + 14400;
  let state = empty;
  for (let end = startEnd; end <= closed.length; end += 1) {
    const raw = extractRaw4hLevelCandidates(closed.slice(0, end), symbol);
    state = stepTiered4hLevels(state.formalLevels, raw, symbol, {
      isInitialSeed: end === startEnd,
      originCloseTs,
    });
    byCloseTs.set(closed[end - 1].time + 14400, state);
  }
  return {
    latest: state,
    byCloseTs,
    originCloseTs,
    barsProcessed: closed.length - startEnd + 1,
  };
}

const TIERED_CHECKPOINT_MIN_HISTORY = 220;

function cloneTieredValue(v) {
  if (v === null || typeof v !== 'object') {
    return Object.is(v, -0) ? 0 : v;
  }
  if (Array.isArray(v)) return v.map(cloneTieredValue);
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (val !== undefined) out[k] = cloneTieredValue(val);
  }
  return out;
}

function validateTiered4hCheckpoint(checkpoint, symbol = '') {
  if (!checkpoint || typeof checkpoint !== 'object') {
    return { ok: false, reason: 'missing_checkpoint' };
  }
  if (checkpoint.version !== 1) {
    return { ok: false, reason: 'unsupported_version' };
  }
  const reqSymbol = String(symbol || '').trim().toUpperCase();
  const cpSymbol = typeof checkpoint.symbol === 'string' ? checkpoint.symbol.trim().toUpperCase() : null;
  if (cpSymbol === null || cpSymbol !== reqSymbol) {
    return { ok: false, reason: 'symbol_mismatch' };
  }
  if (!Number.isFinite(checkpoint.asOfCloseTs) || checkpoint.asOfCloseTs <= 0) {
    return { ok: false, reason: 'invalid_as_of_close_ts' };
  }
  if (
    checkpoint.originCloseTs !== null
    && (!Number.isFinite(checkpoint.originCloseTs) || checkpoint.originCloseTs <= 0 || checkpoint.originCloseTs > checkpoint.asOfCloseTs)
  ) {
    return { ok: false, reason: 'invalid_origin_close_ts' };
  }
  const meta = checkpoint.meta;
  if (
    !meta
    || typeof meta !== 'object'
    || meta.asOfCloseTs !== checkpoint.asOfCloseTs
    || (meta.originCloseTs ?? null) !== (checkpoint.originCloseTs ?? null)
    || !Number.isFinite(meta.spot) || meta.spot <= 0
    || !Number.isFinite(meta.clusterTol) || meta.clusterTol <= 0
    || !Number.isFinite(meta.enterSpacing) || meta.enterSpacing <= 0
    || !Number.isFinite(meta.retainSpacing) || meta.retainSpacing <= 0
    || meta.maxFormal !== 6
    || meta.maxFarNonExtreme !== 2
    || meta.maxB !== 4
  ) {
    return { ok: false, reason: 'invalid_meta' };
  }
  if (!Array.isArray(checkpoint.formalLevels) || checkpoint.formalLevels.length > 6) {
    return { ok: false, reason: 'invalid_formal_levels' };
  }
  const validRoles = new Set(['RES', 'SUP', 'FLIP']);
  const validSources = new Set(['range_extreme', 'range_extreme_single', 'multi_cluster', 'single_pivot']);
  const validFlip = new Set(['confirmed_flip', 'breakout_pending', 'none']);
  const validStability = new Set(['new', 'retained', 'replaced', 'upgraded', 'seeded']);
  const validDrop = new Set(['spacing', 'slot_limit', 'confirmation']);
  const seenCodes = new Set();

  const validateTouches = (lv) => {
    if (!Array.isArray(lv.touches) || lv.touches.length === 0) {
      return { ok: false, reason: 'missing_touches' };
    }
    if (Number.isInteger(lv.touchCount) && lv.touchCount !== lv.touches.length) {
      return { ok: false, reason: 'touch_count_mismatch' };
    }
    for (let t = 0; t < lv.touches.length; t += 1) {
      const pt = lv.touches[t];
      if (
        !pt
        || typeof pt !== 'object'
        || !Number.isFinite(pt.time) || pt.time <= 0
        || !Number.isFinite(pt.price) || pt.price <= 0
        || (pt.kind !== 'H' && pt.kind !== 'L')
      ) {
        return { ok: false, reason: 'invalid_touch_point' };
      }
      if (t > 0 && pt.time < lv.touches[t - 1].time) {
        return { ok: false, reason: 'touches_out_of_order' };
      }
      if (!Number.isFinite(pt.confirmTime) || pt.confirmTime < pt.time) {
        return { ok: false, reason: 'invalid_touch_confirm_time' };
      }
      if (pt.confirmTime > checkpoint.asOfCloseTs) {
        return { ok: false, reason: 'touch_confirm_after_snapshot' };
      }
    }
    return { ok: true, reason: null };
  };

  for (let i = 0; i < checkpoint.formalLevels.length; i += 1) {
    const lv = checkpoint.formalLevels[i];
    if (
      !lv
      || typeof lv !== 'object'
      || typeof lv.code !== 'string' || !lv.code
      || !Number.isFinite(lv.price) || lv.price <= 0
      || !Number.isFinite(lv.bandLow) || !Number.isFinite(lv.bandHigh) || lv.bandLow <= 0 || lv.bandLow > lv.bandHigh
      || !validRoles.has(lv.role)
      || typeof lv.kind !== 'string' || !lv.kind
      || (lv.tier !== 'S' && lv.tier !== 'A')
      || !validSources.has(lv.source)
      || (lv.isSinglePivot !== undefined && typeof lv.isSinglePivot !== 'boolean')
      || (lv.isRangeExtreme !== undefined && typeof lv.isRangeExtreme !== 'boolean')
      || (lv.source === 'single_pivot' && lv.isSinglePivot !== true)
      || !validFlip.has(lv.flipStatus)
      || lv.observationOnly !== false
      || lv.canEnterFormal !== true
      || !Number.isFinite(lv.windowCandidateTime) || lv.windowCandidateTime > checkpoint.asOfCloseTs
      || !lv.stability || typeof lv.stability !== 'object'
      || !validStability.has(lv.stability.status)
      || typeof lv.stability.seededAtOrigin !== 'boolean'
    ) {
      return { ok: false, reason: 'invalid_formal_level' };
    }
    const bandEps = Math.max(1e-9, Math.abs(lv.price) * 1e-9);
    if (lv.price < lv.bandLow - bandEps || lv.price > lv.bandHigh + bandEps) {
      return { ok: false, reason: 'price_outside_band' };
    }
    if (seenCodes.has(lv.code)) {
      return { ok: false, reason: 'duplicate_level_code' };
    }
    seenCodes.add(lv.code);
    if (i > 0) {
      const prevLv = checkpoint.formalLevels[i - 1];
      if (lv.price > prevLv.price + bandEps) {
        return { ok: false, reason: 'levels_out_of_order' };
      }
      if (Math.abs(prevLv.price - lv.price) / Math.min(prevLv.price, lv.price) < 1e-6) {
        return { ok: false, reason: 'duplicate_formal_level' };
      }
    }
    const touchCheck = validateTouches(lv);
    if (!touchCheck.ok) return touchCheck;
    if (lv.formalTimeStatus === 'window_truncated') {
      if (
        lv.firstFormalTime !== null
        || lv.firstCandidateTime !== null
        || lv.firstVisibleTime !== null
        || lv.stability.retainedBars !== null
        || lv.stability.seededAtOrigin !== true
      ) {
        return { ok: false, reason: 'invalid_truncated_timestamps' };
      }
    } else if (lv.formalTimeStatus === 'exact') {
      if (
        !Number.isFinite(lv.firstFormalTime) || lv.firstFormalTime > checkpoint.asOfCloseTs
        || !Number.isFinite(lv.firstCandidateTime) || lv.firstCandidateTime > lv.firstFormalTime
        || lv.firstVisibleTime !== lv.firstFormalTime
        || !Number.isInteger(lv.stability.retainedBars) || lv.stability.retainedBars < 0
        || lv.stability.seededAtOrigin !== false
      ) {
        return { ok: false, reason: 'invalid_exact_timestamps' };
      }
    } else {
      return { ok: false, reason: 'invalid_formal_time_status' };
    }
  }

  if (!Array.isArray(checkpoint.bLevels) || checkpoint.bLevels.length > 4) {
    return { ok: false, reason: 'invalid_b_levels' };
  }
  for (let i = 0; i < checkpoint.bLevels.length; i += 1) {
    const bl = checkpoint.bLevels[i];
    if (
      !bl
      || typeof bl !== 'object'
      || typeof bl.code !== 'string' || !bl.code
      || !Number.isFinite(bl.price) || bl.price <= 0
      || !Number.isFinite(bl.bandLow) || !Number.isFinite(bl.bandHigh) || bl.bandLow <= 0 || bl.bandLow > bl.bandHigh
      || !validRoles.has(bl.role)
      || typeof bl.kind !== 'string' || !bl.kind
      || bl.tier !== 'B'
      || bl.observationOnly !== true
      || bl.canEnterFormal !== false
      || bl.firstFormalTime !== null
      || bl.formalTimeStatus !== 'observation_only'
      || !Number.isFinite(bl.firstCandidateTime) || bl.firstCandidateTime > checkpoint.asOfCloseTs
      || bl.firstVisibleTime !== bl.firstCandidateTime
      || !validDrop.has(bl.dropReason)
    ) {
      return { ok: false, reason: 'invalid_b_level' };
    }
    const bandEps = Math.max(1e-9, Math.abs(bl.price) * 1e-9);
    if (bl.price < bl.bandLow - bandEps || bl.price > bl.bandHigh + bandEps) {
      return { ok: false, reason: 'price_outside_band' };
    }
    if (seenCodes.has(bl.code)) {
      return { ok: false, reason: 'duplicate_level_code' };
    }
    seenCodes.add(bl.code);
    if (i > 0) {
      const prevBl = checkpoint.bLevels[i - 1];
      if (bl.price > prevBl.price + bandEps) {
        return { ok: false, reason: 'levels_out_of_order' };
      }
      if (Math.abs(prevBl.price - bl.price) / Math.min(prevBl.price, bl.price) < 1e-6) {
        return { ok: false, reason: 'duplicate_b_level' };
      }
    }
    const touchCheck = validateTouches(bl);
    if (!touchCheck.ok) return touchCheck;
  }

  return { ok: true, reason: null };
}

function restoreTieredSnapshotFromCheckpoint(checkpoint) {
  const formalLevels = cloneTieredValue(checkpoint.formalLevels);
  const bLevels = cloneTieredValue(checkpoint.bLevels);
  const sLevels = formalLevels.filter((lv) => lv.tier === 'S');
  const aLevels = formalLevels.filter((lv) => lv.tier === 'A');
  return {
    formalLevels,
    sLevels,
    aLevels,
    bLevels,
    allLevels: [...formalLevels, ...bLevels],
    meta: cloneTieredValue(checkpoint.meta),
  };
}

/**
 * 序列化 QUANT-03 三级关键位因果检查点（无损保存正式 S/A、B 级观察位与 meta，供持久层/跨窗口精确续算与零新增无损还原）。
 */
export function serializeTiered4hCheckpoint(state, symbol = '') {
  if (
    !state
    || !Array.isArray(state.formalLevels)
    || !Array.isArray(state.bLevels)
    || !state.meta
    || !Number.isFinite(state.meta.asOfCloseTs)
  ) {
    return null;
  }
  const cp = {
    version: 1,
    symbol: String(symbol || '').trim().toUpperCase(),
    asOfCloseTs: state.meta.asOfCloseTs,
    originCloseTs: Number.isFinite(state.meta.originCloseTs) ? state.meta.originCloseTs : null,
    formalLevels: cloneTieredValue(state.formalLevels),
    bLevels: cloneTieredValue(state.bLevels),
    meta: cloneTieredValue(state.meta),
  };
  return validateTiered4hCheckpoint(cp, symbol).ok ? cp : null;
}

/**
 * 从持久化检查点续算 QUANT-03 三级历史：
 * - 严格校验检查点版本、标的匹配、完整正式/B 级与 meta 字段、检查点前至少 220 根（完整候选回看窗）连续已收盘 4H K 线、
 *   以及检查点收盘价与对应 4H K 线对齐；全部通过方进入 mode: 'resumed_checkpoint'。
 * - 若无新增已收盘 K 线（cpIdx === closed.length - 1），直接无损还原原快照（barsProcessed: 0），严禁二次推进改写 stability 状态。
 * - 任一校验失败（短窗口 <220 根、K 线断档、跨标的、字段缺失或损坏、检查点过时/超前）均确定性降级至冷启动 buildTiered4hHistory（mode: 'cold_fallback'）。
 */
export function resumeTiered4hHistory(candles4h = [], checkpoint = null, closeTs = Infinity, symbol = '', options = {}) {
  const closed = Number.isFinite(closeTs)
    ? (candles4h || []).filter((b) => b.time + 14400 <= closeTs)
    : (candles4h || []);
  const fallback = (reason) => ({
    ...buildTiered4hHistory(closed, Infinity, symbol, options),
    resumedFromCheckpoint: false,
    mode: 'cold_fallback',
    fallbackReason: reason,
  });

  const check = validateTiered4hCheckpoint(checkpoint, symbol);
  if (!check.ok) return fallback(check.reason);

  if (closed.length < TIERED_CHECKPOINT_MIN_HISTORY) {
    return fallback('insufficient_history_window');
  }
  const cpIdx = closed.findIndex((b) => b.time + 14400 === checkpoint.asOfCloseTs);
  if (cpIdx < 0) {
    return fallback('checkpoint_timestamp_not_found');
  }
  if (cpIdx < TIERED_CHECKPOINT_MIN_HISTORY - 1) {
    return fallback('insufficient_pre_checkpoint_history');
  }

  // 校验覆盖检查点 220 根回看窗至末尾全部已收盘 K 线的数值有效性与严格 4H 连续性（无断档/乱序）
  const windowStartIdx = cpIdx - (TIERED_CHECKPOINT_MIN_HISTORY - 1);
  for (let i = windowStartIdx; i < closed.length; i += 1) {
    const b = closed[i];
    if (
      !b
      || !Number.isFinite(b.time)
      || ![b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0)
    ) {
      return fallback('invalid_candle_ohlc');
    }
    if (i > windowStartIdx && b.time !== closed[i - 1].time + 14400) {
      return fallback('non_contiguous_4h_history');
    }
  }

  // 校验检查点对应 K 线收盘价与 checkpoint.meta.spot 一致，防止跨标的/篡改 K 线误续算
  const cpBar = closed[cpIdx];
  if (Math.abs(cpBar.close - checkpoint.meta.spot) > Math.max(1e-9, Math.abs(checkpoint.meta.spot) * 1e-9)) {
    return fallback('checkpoint_spot_mismatch');
  }

  const originCloseTs = Number.isFinite(checkpoint.originCloseTs)
    ? checkpoint.originCloseTs
    : closed[39].time + 14400;
  const restored = restoreTieredSnapshotFromCheckpoint(checkpoint);
  const byCloseTs = new Map();
  byCloseTs.set(checkpoint.asOfCloseTs, restored);

  if (cpIdx === closed.length - 1) {
    return {
      latest: restored,
      byCloseTs,
      originCloseTs,
      barsProcessed: 0,
      resumedFromCheckpoint: true,
      mode: 'resumed_checkpoint',
    };
  }

  let prevFormal = restored.formalLevels;
  let state = restored;
  for (let end = cpIdx + 2; end <= closed.length; end += 1) {
    const raw = extractRaw4hLevelCandidates(closed.slice(0, end), symbol);
    state = stepTiered4hLevels(prevFormal, raw, symbol, { isInitialSeed: false, originCloseTs });
    prevFormal = state.formalLevels;
    byCloseTs.set(closed[end - 1].time + 14400, state);
  }
  return {
    latest: state,
    byCloseTs,
    originCloseTs,
    barsProcessed: closed.length - (cpIdx + 1),
    resumedFromCheckpoint: true,
    mode: 'resumed_checkpoint',
  };
}

/**
 * QUANT-03 隔离对照入口：仅使用 closeTs 之前已收盘 4H 数据计算三级关键位（S/A 正式 + B 仅观察）。
 * - 传入 options.prevFormal 时按单步增量推进（用于持久化/分段恢复）。
 * - 传入 options.checkpoint 时优先经 resumeTiered4hHistory 无损续算，无效时自动确定性冷启动回退。
 * - 默认采用固定起点全量因果重放（startEnd = 40），起点即存在的老位诚实标为 window_truncated。
 */
export function detectTiered4hLevels(candles4h = [], closeTs = Infinity, symbol = '', options = {}) {
  const empty = { formalLevels: [], sLevels: [], aLevels: [], bLevels: [], allLevels: [], meta: null };
  if (!Array.isArray(candles4h) || candles4h.length < 40) return empty;
  const closed = Number.isFinite(closeTs)
    ? candles4h.filter((b) => b.time + 14400 <= closeTs)
    : candles4h;
  if (closed.length < 40) return empty;

  if (Array.isArray(options.prevFormal)) {
    const raw = extractRaw4hLevelCandidates(closed, symbol);
    return stepTiered4hLevels(options.prevFormal, raw, symbol, {
      isInitialSeed: Boolean(options.isInitialSeed),
      originCloseTs: options.originCloseTs,
    });
  }
  if (options.checkpoint) {
    return resumeTiered4hHistory(closed, options.checkpoint, Infinity, symbol, options).latest;
  }

  return buildTiered4hHistory(closed, Infinity, symbol, options).latest;
}

/** 对照 v10 关键位与 QUANT-03 三级关键位差异（只读辅助） */
export function compareTiered4hLevels(v10Levels = [], tieredResult = null) {
  const formal = tieredResult?.formalLevels || [];
  const bLevels = tieredResult?.bLevels || [];
  const tol = 0.004;
  const hasMatch = (list, target) => (list || []).some(
    (lv) => Number.isFinite(lv?.price) && Math.abs(lv.price - target.price) / target.price <= tol
  );
  const formalAdded = formal.filter((lv) => !hasMatch(v10Levels, lv));
  const v10Dropped = (v10Levels || []).filter((lv) => !hasMatch(formal, lv));
  const roleDiffs = [];
  for (const lv of formal) {
    const m = (v10Levels || []).find((x) => Math.abs(x.price - lv.price) / lv.price <= tol);
    if (m && m.role !== lv.role) {
      roleDiffs.push({ price: lv.price, v10Role: m.role, tieredRole: lv.role, flipStatus: lv.flipStatus });
    }
  }
  return {
    sameFormal: formalAdded.length === 0 && v10Dropped.length === 0 && roleDiffs.length === 0,
    formalAdded,
    v10Dropped,
    roleDiffs,
    bCount: bLevels.length,
  };
}

/**
 * 识别 4H 主图交互式「观察信号点」（供用户自行切 1H / 15m 观察判断是否入场，不影响自动开单引擎）：
 * 1) 关键位 + 4H 超买/超卖共振（hasLevel: true）：4H 超买/超卖波段同时触及已有 4H 支撑/阻力/前高/前低/支阻互换或 4H EMA200；
 * 2) 纯 4H 超买/超卖（hasLevel: false）：4H 已进入超买/超卖区，但尚未遇到前高/前低/关键位（附带最近关键位距离供参考）。
 */
export function detect4hWatchSignals(candles4h = [], osc4h = [], ema200_4h = [], _currentLevels = null, nowSec = Math.floor(Date.now() / 1000), options = {}) {
  if (!Array.isArray(candles4h) || candles4h.length < 20 || !Array.isArray(osc4h) || !osc4h.length) return [];
  const closed = candles4h.filter((bar) => bar.time + 14400 <= nowSec);
  const candleByTime = new Map(closed.map((c) => [c.time, c]));
  const ema200ByTime = new Map((ema200_4h || []).map((x) => [x.time, x.value]));

  // 从完整序列分组后截取展示窗口，防止左边界切断波段、重置起点。
  const recentOsc = osc4h.filter((pt) => candleByTime.has(pt.time));
  const windowStart = recentOsc.at(-220)?.time ?? -Infinity;
  const clusters = [];
  let i = 0;
  while (i < recentOsc.length) {
    const pt = recentOsc[i];
    if (!pt.oversold && !pt.overbought) {
      i += 1;
      continue;
    }
    const isOS = Boolean(pt.oversold);
    const items = [pt];
    let j = i + 1;
    let gap = 0;
    while (j < recentOsc.length) {
      const cur = recentOsc[j];
      if (cur.time !== recentOsc[j - 1].time + 14400) break;
      const same = isOS ? Boolean(cur.oversold) : Boolean(cur.overbought);
      const opposite = isOS ? Boolean(cur.overbought) : Boolean(cur.oversold);
      if (opposite) break;
      if (same) {
        items.push(cur);
        gap = 0;
      } else {
        gap += 1;
        if (gap > 1) break;
      }
      j += 1;
    }
    // 两根中性线或反向极值才结束一轮。缺口无法证明结束。
    const terminal = recentOsc[j];
    const confirmedAt = terminal && terminal.time === recentOsc[j - 1].time + 14400
      ? terminal.time + 14400 : null;
    if (items.at(-1).time >= windowStart) clusters.push({ isOS, items, confirmedAt });
    i = j;
  }

  const includeTiered = Boolean(options?.includeTiered || options?.tieredHist);
  const tieredHist = includeTiered ? (options?.tieredHist || buildTiered4hHistory(closed, Infinity, '')) : null;
  const tieredCloseKeys = tieredHist ? [...tieredHist.byCloseTs.keys()].sort((a, b) => a - b) : [];
  const lookupTieredAsOf = (tsLimit) => {
    if (!tieredHist) return null;
    if (tieredHist.byCloseTs.has(tsLimit)) return tieredHist.byCloseTs.get(tsLimit);
    let lo = 0;
    let hi = tieredCloseKeys.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (tieredCloseKeys[mid] <= tsLimit) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best >= 0
      ? tieredHist.byCloseTs.get(tieredCloseKeys[best])
      : { formalLevels: [], sLevels: [], aLevels: [], bLevels: [], allLevels: [], meta: null };
  };

  const evaluateWatchResonance = (levelList, peakEma200, isOS, extPrice, peakBar, confirmedAt) => {
    const candidates = [...(levelList || [])];
    // 保持原信号口径：极值柱 EMA200 共振仅用于判定共振徽章，并另标极值时间，不混入波段起点前 asOfEma200
    if (Number.isFinite(peakEma200) && peakEma200 > 0) {
      candidates.push({
        code: 'EMA200',
        kind: '4H EMA200',
        role: 'EMA200',
        price: peakEma200,
        highCount: 1,
        lowCount: 1,
      });
    }

    let hitLevel = null;
    let nearestLevel = null;
    for (const lv of candidates) {
      // B 级仅观察位严禁参与正式观察共振徽章判定
      if (lv.observationOnly || lv.tier === 'B') continue;
      const shortfall = isOS ? (extPrice - lv.price) / lv.price : (lv.price - extPrice) / lv.price;
      const zone = levelZone(shortfall, isOS ? peakBar.close >= lv.price : peakBar.close <= lv.price);
      const absDist = Math.abs(extPrice - lv.price) / lv.price;
      // 方向相反的线须先发生角色转换。刺破后收盘仍在错误一侧不算收回。
      const dirOk = lv.role === 'FLIP' || lv.role === 'EMA200'
        || lv.role === (isOS ? 'SUP' : 'RES');

      if (dirOk && zone === 'TEST') {
        if (!hitLevel || absDist < hitLevel._absDist) {
          hitLevel = {
            code: lv.code,
            kind: lv.kind || (lv.role === 'RES' ? '阻力位' : lv.role === 'SUP' ? '支撑位' : '支阻互换'),
            role: lv.role,
            price: lv.price,
            ...(lv.tier ? { tier: lv.tier } : {}),
            distPct: Number((absDist * 100).toFixed(2)),
            shortfallPct: Number((shortfall * 100).toFixed(2)),
            ...(lv.role === 'EMA200' ? { ema200At: peakBar.time } : {}),
            _absDist: absDist,
          };
        }
      }

      // 记录尚未到达时最近的顺方向关键位（给纯超买/超卖卡片提供参考距离）
      if (dirOk && lv.role !== 'EMA200' && zone === 'WATCH') {
        if (!nearestLevel || shortfall < nearestLevel._shortfall) {
          nearestLevel = {
            code: lv.code,
            kind: lv.kind || (lv.role === 'RES' ? '前高/阻力' : lv.role === 'SUP' ? '前低/支撑' : '支阻互换'),
            role: lv.role,
            price: lv.price,
            ...(lv.tier ? { tier: lv.tier } : {}),
            distPct: Number((shortfall * 100).toFixed(2)),
            _shortfall: shortfall,
          };
        }
      }
    }

    if (hitLevel) delete hitLevel._absDist;
    if (nearestLevel) delete nearestLevel._shortfall;

    const hasLevel = Boolean(hitLevel);
    const rawBadge = hasLevel
      ? (isOS ? `★${hitLevel.code}+超卖` : `★${hitLevel.code}+超买`)
      : nearestLevel ? (isOS ? '近撑·超卖' : '近压·超买') : (isOS ? '超卖' : '超买');

    return {
      hasLevel,
      hitLevel,
      nearestLevel,
      badge: confirmedAt ? rawBadge : `形成中·${rawBadge}`,
    };
  };

  const results = [];
  for (const cl of clusters) {
    const { isOS, items } = cl;
    const side = isOS ? 'BULL' : 'BEAR';
    const startTime = items[0].time;
    const endTime = items[items.length - 1].time;

    let peakBar = null;
    let extPrice = isOS ? Infinity : -Infinity;
    for (const pt of items) {
      const bar = candleByTime.get(pt.time);
      if (!bar) continue;
      if (isOS) {
        if (bar.low < extPrice || (bar.low === extPrice && !peakBar)) {
          extPrice = bar.low;
          peakBar = bar;
        }
      } else {
        if (bar.high > extPrice || (bar.high === extPrice && !peakBar)) {
          extPrice = bar.high;
          peakBar = bar;
        }
      }
    }
    if (!peakBar || peakBar.time < windowStart || !Number.isFinite(extPrice)) continue;
    const peak = items.find((pt) => pt.time === peakBar.time);
    // 冻结在这一轮开始前能看到的水平位与 EMA200（time + 14400 <= startTime）。今天的聚类中心、角色和排名不能回填过去。
    const counts = { RES: 0, SUP: 0, FLIP: 0 };
    const prefix = { RES: '压', SUP: '撑', FLIP: '换' };
    const asOfLevels = detectMajor4hLevels(closed, startTime).map((lv) => ({
      ...lv, code: prefix[lv.role] + (++counts[lv.role]),
    }));
    const asOfTieredSnap = lookupTieredAsOf(startTime);
    const asOfTieredLevels = asOfTieredSnap ? asOfTieredSnap.formalLevels : null;
    const asOfBLevels = asOfTieredSnap ? asOfTieredSnap.bLevels : null;
    const asOfTieredOriginCloseTs = tieredHist ? tieredHist.originCloseTs : null;
    let asOfEma200 = null;
    let asOfEma200Time = null;
    for (const pt of (ema200_4h || [])) {
      if (pt.time + 14400 <= startTime && candleByTime.has(pt.time) && Number.isFinite(pt.value) && pt.value > 0) {
        if (asOfEma200Time == null || pt.time > asOfEma200Time) {
          asOfEma200Time = pt.time;
          asOfEma200 = pt.value;
        }
      }
    }
    const peakEma200 = ema200ByTime.get(peakBar.time);
    const v10Watch = evaluateWatchResonance(asOfLevels, peakEma200, isOS, extPrice, peakBar, cl.confirmedAt);
    const tieredWatch = asOfTieredLevels
      ? evaluateWatchResonance(asOfTieredLevels, peakEma200, isOS, extPrice, peakBar, cl.confirmedAt)
      : null;

    results.push({
      id: `W4H_${startTime}_${side}`,
      confirmedAt: cl.confirmedAt,
      time: peakBar.time,
      startTime,
      endTime,
      side,
      price: extPrice,
      close: peakBar.close,
      osc: Number(peak.value.toFixed(1)),
      rsi: Math.round(peak.rsi ?? 50),
      barCount: items.length,
      hasLevel: v10Watch.hasLevel,
      hitLevel: v10Watch.hitLevel,
      nearestLevel: v10Watch.nearestLevel,
      asOfLevels,
      asOfTieredLevels,
      asOfBLevels,
      asOfTieredOriginCloseTs,
      tieredWatch,
      asOfEma200,
      asOfEma200Time,
      peakEma200: Number.isFinite(peakEma200) && peakEma200 > 0 ? peakEma200 : null,
      badge: v10Watch.badge,
    });
  }

  return results;
}

/**
 * 识别 4H 大周期市场状态（多头趋势 / 空头趋势 / 震荡不确定）
 * 用于驱动「顺势 1.0% / 震荡与逆势 0.5% / 红线 0%」分档仓位控制
 */
export function detect4hMarketRegime(tf4h, spot) {
  if (!tf4h || !spot) {
    return {
      code: 'RANGE_UNCERTAIN',
      label: '4H 数据不足 · 视为震荡',
      shortLabel: '震荡未明',
      macroBias: 'NEUTRAL',
      color: '#f5b731',
      ema21SlopePct: 0,
      ema200GapPct: 0,
      ema21Crosses: 0,
      summary: '等待 4H 均线与结构加载完整',
    };
  }

  const ema21Arr = tf4h.ema21 || [];
  const lastEma21 = tf4h.lastEma21;
  const lastEma200 = tf4h.lastEma200;
  const lookbackIdx = Math.max(0, ema21Arr.length - 7); // 近 6 根 4H ≈ 24h 斜率
  const prevEma21 = ema21Arr[lookbackIdx]?.value ?? lastEma21;
  const ema21SlopePct = prevEma21 && lastEma21 ? ((lastEma21 - prevEma21) / prevEma21) * 100 : 0;
  const ema200GapPct = lastEma200 ? ((spot - lastEma200) / lastEma200) * 100 : 0;
  const ema21GapPct = lastEma21 ? ((spot - lastEma21) / lastEma21) * 100 : 0;
  const emaSpreadPct = lastEma21 && lastEma200 ? ((lastEma21 - lastEma200) / lastEma200) * 100 : 0;
  const above21 = tf4h.aboveEma21;
  const above200 = lastEma200 != null ? tf4h.aboveEma200 : above21;
  const ema21Above200 = lastEma21 != null && lastEma200 != null ? lastEma21 >= lastEma200 : above21;

  // 统计近 18 根 4H K 线（3 天）穿越 4H EMA21 的次数，识别箱体震荡拉锯
  const emaByTime = new Map(ema21Arr.map((e) => [e.time, e.value]));
  const recent4h = (tf4h.candles || []).slice(-18);
  let ema21Crosses = 0;
  let prevSign = 0;
  for (const bar of recent4h) {
    const e = emaByTime.get(bar.time);
    if (e == null) continue;
    const sign = bar.close >= e ? 1 : -1;
    if (prevSign !== 0 && sign !== prevSign) ema21Crosses += 1;
    prevSign = sign;
  }

  const macroBias = lastEma200 != null
    ? (emaSpreadPct >= 1.2 || (above200 && ema21Above200)
      ? 'BULL'
      : (emaSpreadPct <= -1.2 || (!above200 && !ema21Above200) ? 'BEAR' : 'NEUTRAL'))
    : (above21 ? 'BULL' : 'BEAR');

  const isFlatChop = ema21Crosses >= 3 && Math.abs(ema21SlopePct) < 1.0;

  let code = 'RANGE_UNCERTAIN';
  let label = '4H 震荡 / 方向未明';
  let shortLabel = '震荡未明';
  let color = '#f5b731';

  if (!isFlatChop) {
    // 多头排列且顺结构（允许回踩至 EMA200/EMA21 附近，这正是顺势低多买点）
    if (
      macroBias === 'BULL' &&
      (emaSpreadPct >= 1.2 || (above21 && ema21SlopePct >= 0.35)) &&
      !(tf4h.lowerHigh && tf4h.lowerLow)
    ) {
      code = 'BULL_TREND';
      label = '4H 多头趋势（顺势做多 1% · 逆势空 0.5%）';
      shortLabel = '4H 多头趋势';
      color = '#3dd68c';
    } else if (
      macroBias === 'BEAR' &&
      (emaSpreadPct <= -1.2 || (!above21 && ema21SlopePct <= -0.35)) &&
      !(tf4h.higherHigh && tf4h.higherLow)
    ) {
      code = 'BEAR_TREND';
      label = '4H 空头趋势（顺势做空 1% · 逆势多 0.5%）';
      shortLabel = '4H 空头趋势';
      color = '#f87171';
    }
  }

  if (code === 'RANGE_UNCERTAIN') {
    if (macroBias === 'BEAR') {
      label = '4H 低位箱体震荡（大周期 EMA200 偏空 · 建议 0.5%）';
      shortLabel = '偏空震荡';
    } else if (macroBias === 'BULL') {
      label = '4H 高位箱体震荡（大周期 EMA200 偏多 · 建议 0.5%）';
      shortLabel = '偏多震荡';
    }
  }

  const parts = [];
  if (lastEma200 != null) parts.push(`距 4H EMA200 ${ema200GapPct >= 0 ? '+' : ''}${ema200GapPct.toFixed(1)}%`);
  if (lastEma21 != null) parts.push(`距 EMA21 ${ema21GapPct >= 0 ? '+' : ''}${ema21GapPct.toFixed(1)}% (24h斜率 ${ema21SlopePct >= 0 ? '+' : ''}${ema21SlopePct.toFixed(2)}%)`);
  if (isFlatChop) parts.push(`近 3 日穿越 EMA21 ${ema21Crosses} 次属拉锯震荡`);

  return {
    code,
    label,
    shortLabel,
    macroBias,
    color,
    ema21SlopePct,
    ema200GapPct,
    ema21GapPct,
    emaSpreadPct,
    ema21Crosses,
    isFlatChop,
    summary: parts.join(' · '),
  };
}

/**
 * 计算按账户本金和风险比例的实盘以损定仓参数
 */
export function computePositionSizing(accountEquity, riskPctOfAccount, entry, stopLoss, target1, target2, side) {
  const equity = Math.max(0, Number(accountEquity) || 0);
  const riskPct = Math.max(0, Number(riskPctOfAccount) || 0);
  const riskDistPct = entry > 0 ? (Math.abs(entry - stopLoss) / entry) * 100 : 0;
  const riskAmountU = equity * (riskPct / 100);
  const notionalU = riskDistPct > 0 && riskAmountU > 0 ? riskAmountU / (riskDistPct / 100) : 0;
  const qty = entry > 0 && notionalU > 0 ? notionalU / entry : 0;
  const effectiveLeverage = equity > 0 && notionalU > 0 ? notionalU / equity : 0;
  const riskPerUnit = Math.max(Math.abs(entry - stopLoss), entry * 0.0001);
  const rr1 = side === 'SHORT' ? (entry - target1) / riskPerUnit : (target1 - entry) / riskPerUnit;
  const rr2 = side === 'SHORT' ? (entry - target2) / riskPerUnit : (target2 - entry) / riskPerUnit;
  const blendedR = 0.5 * Math.max(0, rr1) + 0.5 * Math.max(0, rr2);
  const estProfitT1U = riskAmountU * 0.5 * Math.max(0, rr1);
  const estProfitFullU = riskAmountU * blendedR;
  return {
    equity,
    riskPct,
    riskDistPct,
    riskAmountU,
    notionalU,
    qty,
    effectiveLeverage,
    rr1,
    rr2,
    blendedR,
    estProfitT1U,
    estProfitFullU,
  };
}

/**
 * 多周期联动分析（「4H + 1H + 15m 叠 Buff + v2.0 AI 交易决策与风控控制」主引擎）
 */
export function analyzeMultiTimeframe(timeframes = {}, symbol = '', options = {}) {
  const tf4h = analyzeSingleTimeframe(timeframes['4h'], '4h', options);
  const tf1h = analyzeSingleTimeframe(timeframes['1h'], '1h');
  const tf15m = analyzeSingleTimeframe(timeframes['15m'], '15m');
  const tf5m = analyzeSingleTimeframe(timeframes['5m'], '5m');

  const spot = tf5m?.spot ?? tf15m?.spot ?? tf1h?.spot ?? tf4h?.spot ?? null;
  if (!spot) return null;

  const pctDist = (target) => (target != null && spot > 0 ? ((target - spot) / spot) * 100 : null);
  const absDist = (target) => (target != null && spot > 0 ? Math.abs((target - spot) / spot) * 100 : Infinity);

  // ── 0. 4H 市场大结构状态识别（顺势 1% / 震荡与逆势 0.5%）──
  const marketRegime = detect4hMarketRegime(tf4h, spot);

  // ── 1. 4H 关键位置与信号判定（遵循 v2.0：4H 关键位本身即算 4H 层到位）──
  const h4Oversold = Boolean(
    (tf4h?.lastOsc?.rsi != null && tf4h.lastOsc.rsi <= 38) ||
    (tf4h?.minOscRecent != null && tf4h.minOscRecent <= -28)
  );
  const h4Overbought = Boolean(
    (tf4h?.lastOsc?.rsi != null && tf4h.lastOsc.rsi >= 62) ||
    (tf4h?.maxOscRecent != null && tf4h.maxOscRecent >= 28)
  );

  // 精确匹配命中的 4H 关键支撑 / 压力位
  const pickNearestMatchedLevel = (candidates) => {
    const hit = candidates
      .filter((c) => Number.isFinite(c.price) && c.price > 0 && c.cond)
      .sort((a, b) => Math.abs(a.distPct) - Math.abs(b.distPct));
    return hit[0] || null;
  };

  const matched4hSupport = tf4h ? pickNearestMatchedLevel([
    {
      kind: 'SUPPORT',
      label: '4H 关键支撑',
      price: tf4h.sr.support,
      distPct: pctDist(tf4h.sr.support),
      cond: absDist(tf4h.sr.support) <= 2.8,
    },
    {
      kind: 'PREV_LOW',
      label: '4H 前低支撑',
      price: tf4h.sr.prevLow,
      distPct: pctDist(tf4h.sr.prevLow),
      cond: tf4h.sr.prevLow <= spot * 1.008 && absDist(tf4h.sr.prevLow) <= 2.8,
    },
    {
      kind: 'EMA200',
      label: '4H EMA200 支撑',
      price: tf4h.lastEma200,
      distPct: pctDist(tf4h.lastEma200),
      cond: absDist(tf4h.lastEma200) <= 2.2 && spot >= (tf4h.lastEma200 || 0) * 0.99,
    },
    {
      kind: 'EMA21',
      label: '4H EMA21 顺势回踩',
      price: tf4h.lastEma21,
      distPct: pctDist(tf4h.lastEma21),
      cond: marketRegime.code === 'BULL_TREND' && tf4h.aboveEma21 && absDist(tf4h.lastEma21) <= 1.8,
    },
  ]) : null;

  const matched4hResistance = tf4h ? pickNearestMatchedLevel([
    {
      kind: 'RESISTANCE',
      label: '4H 关键压力',
      price: tf4h.sr.resistance,
      distPct: pctDist(tf4h.sr.resistance),
      cond: absDist(tf4h.sr.resistance) <= 2.8,
    },
    {
      kind: 'PREV_HIGH',
      label: '4H 前高压力',
      price: tf4h.sr.prevHigh,
      distPct: pctDist(tf4h.sr.prevHigh),
      cond: tf4h.sr.prevHigh >= spot * 0.992 && absDist(tf4h.sr.prevHigh) <= 2.8,
    },
    {
      kind: 'EMA200',
      label: '4H EMA200 压制',
      price: tf4h.lastEma200,
      distPct: pctDist(tf4h.lastEma200),
      cond: absDist(tf4h.lastEma200) <= 2.2 && spot <= (tf4h.lastEma200 || Infinity) * 1.01,
    },
    {
      kind: 'EMA21',
      label: '4H EMA21 顺势反抽',
      price: tf4h.lastEma21,
      distPct: pctDist(tf4h.lastEma21),
      cond: marketRegime.code === 'BEAR_TREND' && !tf4h.aboveEma21 && absDist(tf4h.lastEma21) <= 2.0,
    },
  ]) : null;

  const near4hSupport = Boolean(matched4hSupport);
  const near4hResistance = Boolean(matched4hResistance);

  const recent4hBullWick = tf4h?.wicks?.slice().reverse().find((w) => w.side === 'BULL' && w.barsAgo <= 4) || null;
  const recent4hBearWick = tf4h?.wicks?.slice().reverse().find((w) => w.side === 'BEAR' && w.barsAgo <= 4) || null;

  // ── 2. 1H 右侧结构判定 ──
  const h1BullStruct = Boolean(
    tf1h && (
      (tf1h.aboveEma21 && tf1h.isBullCandle) ||
      (tf1h.higherLow && tf1h.aboveEma21) ||
      (tf1h.higherLow && tf1h.isBullCandle)
    )
  );
  const h1BearStruct = Boolean(
    tf1h && (
      (!tf1h.aboveEma21 && tf1h.isBearCandle) ||
      (tf1h.lowerHigh && !tf1h.aboveEma21) ||
      (tf1h.lowerHigh && tf1h.isBearCandle)
    )
  );

  // ── 3. 15m 形态与右侧触发判定 ──
  const db15 = tf15m?.pattern15m?.doubleBottom || null;
  const dt15 = tf15m?.pattern15m?.doubleTop || null;
  const bullRetest15 = tf15m?.pattern15m?.bullRetest || null;
  const bearRetest15 = tf15m?.pattern15m?.bearRetest || null;
  const emaCross15 = tf15m?.pattern15m?.emaCross || null;
  const has15mBullStruct = Boolean(db15 || bullRetest15);
  const has15mBearStruct = Boolean(dt15 || bearRetest15);
  const m15Above21 = Boolean(tf15m?.aboveEma21);
  const m15Below21 = Boolean(tf15m && !tf15m.aboveEma21);

  // ── 4. 双档结构止损（主档紧结构 SL / 宽档防扫 SL）+ 真实结构 T1/T2 空间测算 ──
  const recent15mBars = (tf15m?.candles || []).slice(-18);
  const recent15mLow = recent15mBars.length ? Math.min(...recent15mBars.map((c) => c.low)) : null;
  const recent15mHigh = recent15mBars.length ? Math.max(...recent15mBars.map((c) => c.high)) : null;
  const recent1hBars = (tf1h?.candles || []).slice(-12);
  const recent1hLow = recent1hBars.length ? Math.min(...recent1hBars.map((c) => c.low)) : null;
  const recent1hHigh = recent1hBars.length ? Math.max(...recent1hBars.map((c) => c.high)) : null;

  const pickTargetLevels = (side, riskAmt) => {
    // 区分 4H 强结构边界（isMajor=true，即使较近也要敬畏以防顶脸开单）与 1H/4H EMA21 中继位（需距现价 ≥ 1.15%，避免把形态颈线当 T1）
    const raw = side === 'LONG'
      ? [
          { price: tf1h?.sr?.resistance, label: '1H 压力/前高', prio: 2, isMajor: false },
          { price: tf4h?.lastEma21, label: '4H EMA21', prio: 3, isMajor: false },
          { price: tf1h?.sr?.prevHigh, label: '1H 前高', prio: 1, isMajor: false },
          { price: tf4h?.sr?.resistance, label: '4H 关键压力', prio: 4, isMajor: true },
          { price: tf4h?.sr?.prevHigh, label: '4H 前高', prio: 3, isMajor: true },
          { price: tf4h?.lastEma200, label: '4H EMA200', prio: 5, isMajor: true },
        ]
      : [
          { price: tf1h?.sr?.support, label: '1H 支撑/前低', prio: 2, isMajor: false },
          { price: tf4h?.lastEma21, label: '4H EMA21', prio: 3, isMajor: false },
          { price: tf1h?.sr?.prevLow, label: '1H 前低', prio: 1, isMajor: false },
          { price: tf4h?.sr?.support, label: '4H 关键支撑', prio: 4, isMajor: true },
          { price: tf4h?.sr?.prevLow, label: '4H 前低', prio: 3, isMajor: true },
          { price: tf4h?.lastEma200, label: '4H EMA200', prio: 5, isMajor: true },
        ];

    const minMinorDist = Math.max(spot * 0.0115, riskAmt * 1.02);
    const minMajorDist = spot * 0.0075;

    const filtered = raw
      .filter((x) => {
        if (!Number.isFinite(x.price)) return false;
        const delta = side === 'LONG' ? x.price - spot : spot - x.price;
        if (delta <= 0) return false;
        return x.isMajor ? delta >= minMajorDist : delta >= minMinorDist;
      })
      .sort((a, b) => (side === 'LONG' ? a.price - b.price : b.price - a.price));

    // 去重相距 < 0.45% 的相邻结构位（优先保留高优先级 4H 标签）
    const dedup = [];
    for (const item of filtered) {
      const prev = dedup[dedup.length - 1];
      if (prev && Math.abs(item.price - prev.price) / spot < 0.0045) {
        if (item.prio > prev.prio) dedup[dedup.length - 1] = item;
      } else {
        dedup.push(item);
      }
    }

    const t1 = dedup[0] || {
      price: side === 'LONG' ? spot + Math.max(riskAmt * 1.5, spot * 0.02) : spot - Math.max(riskAmt * 1.5, spot * 0.02),
      label: '1.5R 结构延伸',
    };
    const minT2Gap = Math.max(spot * 0.009, riskAmt * 0.8);
    const t2Candidate = dedup.find((x) => (side === 'LONG' ? x.price >= t1.price + minT2Gap : x.price <= t1.price - minT2Gap));
    const t2 = t2Candidate || {
      price: side === 'LONG'
        ? t1.price + Math.max(riskAmt * 1.6, Math.abs(t1.price - spot) * 0.9)
        : t1.price - Math.max(riskAmt * 1.6, Math.abs(t1.price - spot) * 0.9),
      label: '破位等幅延伸',
    };
    return { t1, t2 };
  };

  // 做多双档止损
  const buildLongPlan = () => {
    const primaryCandidates = [
      db15 ? { price: Math.min(db15.l1.price, db15.l2.price) * 0.9975, label: '15m W底极值外侧' } : null,
      bullRetest15 ? { price: Math.min(bullRetest15.l1.price, bullRetest15.l2.price) * 0.9975, label: '15m 次低结构外侧' } : null,
      recent15mLow && recent15mLow < spot ? { price: recent15mLow * 0.9975, label: '15m 近期低点外侧' } : null,
      recent1hLow && recent1hLow < spot ? { price: recent1hLow * 0.997, label: '1H 结构低点外侧' } : null,
      tf1h?.sr?.support && tf1h.sr.support < spot ? { price: tf1h.sr.support * 0.997, label: '1H 支撑外侧' } : null,
      tf4h?.sr?.support && tf4h.sr.support < spot ? { price: tf4h.sr.support * 0.9965, label: '4H 支撑外侧' } : null,
    ].filter(Boolean);

    const pickPrimary = primaryCandidates.find((c) => {
      const pct = ((spot - c.price) / spot) * 100;
      return pct >= 0.45 && pct <= 2.8;
    }) || primaryCandidates.find((c) => c.price < spot * 0.996) || { price: spot * 0.982, label: '默认 1.8% 防守' };

    const wideBaseCandidates = [
      recent4hBullWick && recent4hBullWick.low < spot ? { price: recent4hBullWick.low * 0.9965, label: '4H 长下影低点外侧' } : null,
      tf4h?.sr?.support && tf4h.sr.support < spot ? { price: tf4h.sr.support * 0.996, label: '4H 关键支撑外侧' } : null,
      tf4h?.sr?.prevLow && tf4h.sr.prevLow < spot ? { price: tf4h.sr.prevLow * 0.996, label: '4H 前低外侧' } : null,
    ].filter((c) => c && c.price < pickPrimary.price && ((spot - c.price) / spot) * 100 <= 5.0);

    const pickWide = wideBaseCandidates.sort((a, b) => b.price - a.price)[0] || {
      price: Math.min(pickPrimary.price * 0.993, spot * 0.972),
      label: '宽档防扫止损',
    };

    const primaryRisk = Math.max(spot - pickPrimary.price, spot * 0.004);
    const wideRisk = Math.max(spot - pickWide.price, primaryRisk);
    const { t1, t2 } = pickTargetLevels('LONG', primaryRisk);
    const rr1 = (t1.price - spot) / primaryRisk;
    const rr2 = (t2.price - spot) / primaryRisk;
    const wideRR1 = (t1.price - spot) / wideRisk;
    const wideRR2 = (t2.price - spot) / wideRisk;

    return {
      side: 'LONG',
      entry: spot,
      stopLoss: pickPrimary.price,
      stopLabel: pickPrimary.label,
      riskPct: (primaryRisk / spot) * 100,
      wideStopLoss: pickWide.price,
      wideStopLabel: pickWide.label,
      wideRiskPct: (wideRisk / spot) * 100,
      target1: t1.price,
      t1Label: t1.label,
      target2: t2.price,
      t2Label: t2.label,
      rr1,
      rr2,
      wideRR1,
      wideRR2,
    };
  };

  // 做空双档止损
  const buildShortPlan = () => {
    const primaryCandidates = [
      dt15 ? { price: Math.max(dt15.h1.price, dt15.h2.price) * 1.0025, label: '15m M顶极值外侧' } : null,
      bearRetest15 ? { price: Math.max(bearRetest15.h1.price, bearRetest15.h2.price) * 1.0025, label: '15m 次高结构外侧' } : null,
      recent15mHigh && recent15mHigh > spot ? { price: recent15mHigh * 1.0025, label: '15m 近期高点外侧' } : null,
      recent1hHigh && recent1hHigh > spot ? { price: recent1hHigh * 1.003, label: '1H 结构高点外侧' } : null,
      tf1h?.sr?.resistance && tf1h.sr.resistance > spot ? { price: tf1h.sr.resistance * 1.003, label: '1H 压力外侧' } : null,
      tf4h?.sr?.resistance && tf4h.sr.resistance > spot ? { price: tf4h.sr.resistance * 1.0035, label: '4H 压力外侧' } : null,
    ].filter(Boolean);

    const pickPrimary = primaryCandidates.find((c) => {
      const pct = ((c.price - spot) / spot) * 100;
      return pct >= 0.45 && pct <= 2.8;
    }) || primaryCandidates.find((c) => c.price > spot * 1.004) || { price: spot * 1.018, label: '默认 1.8% 防守' };

    const wideBaseCandidates = [
      recent4hBearWick && recent4hBearWick.high > spot ? { price: recent4hBearWick.high * 1.0035, label: '4H 长上影高点外侧' } : null,
      tf4h?.sr?.resistance && tf4h.sr.resistance > spot ? { price: tf4h.sr.resistance * 1.004, label: '4H 关键压力外侧' } : null,
      tf4h?.sr?.prevHigh && tf4h.sr.prevHigh > spot ? { price: tf4h.sr.prevHigh * 1.004, label: '4H 前高外侧' } : null,
    ].filter((c) => c && c.price > pickPrimary.price && ((c.price - spot) / spot) * 100 <= 5.0);

    const pickWide = wideBaseCandidates.sort((a, b) => a.price - b.price)[0] || {
      price: Math.max(pickPrimary.price * 1.007, spot * 1.028),
      label: '宽档防扫止损',
    };

    const primaryRisk = Math.max(pickPrimary.price - spot, spot * 0.004);
    const wideRisk = Math.max(pickWide.price - spot, primaryRisk);
    const { t1, t2 } = pickTargetLevels('SHORT', primaryRisk);
    const rr1 = (spot - t1.price) / primaryRisk;
    const rr2 = (spot - t2.price) / primaryRisk;
    const wideRR1 = (spot - t1.price) / wideRisk;
    const wideRR2 = (spot - t2.price) / wideRisk;

    return {
      side: 'SHORT',
      entry: spot,
      stopLoss: pickPrimary.price,
      stopLabel: pickPrimary.label,
      riskPct: (primaryRisk / spot) * 100,
      wideStopLoss: pickWide.price,
      wideStopLabel: pickWide.label,
      wideRiskPct: (wideRisk / spot) * 100,
      target1: t1.price,
      t1Label: t1.label,
      target2: t2.price,
      t2Label: t2.label,
      rr1,
      rr2,
      wideRR1,
      wideRR2,
    };
  };

  const longPlan = buildLongPlan();
  const shortPlan = buildShortPlan();

  // ── 5. 叠 Buff 清单（7 项多头 / 7 项空头，含极简短标签 short）──
  const longBuffs = [
    {
      id: 'h4-pos',
      tf: '4H',
      short: matched4hSupport ? `${matched4hSupport.label} ${formatCryptoPrice(matched4hSupport.price, symbol)}` : '4H 关键支撑位',
      title: '4H 关键支撑 / 前低 / EMA200 到位',
      hit: near4hSupport,
      detail: matched4hSupport
        ? `已触及 ${matched4hSupport.label} ${formatCryptoPrice(matched4hSupport.price, symbol)}（距现价 ${matched4hSupport.distPct >= 0 ? '+' : ''}${matched4hSupport.distPct.toFixed(2)}%）`
        : (tf4h ? `最近 4H 支撑 ${formatCryptoPrice(tf4h.sr.support, symbol)}（距现价 ${pctDist(tf4h.sr.support)?.toFixed(2)}%）` : '加载中'),
    },
    {
      id: 'h4-os',
      tf: '4H',
      short: tf4h?.lastOsc ? `超卖 (RSI ${tf4h.lastOsc.rsi})` : '超卖极值',
      title: '4H 超卖极值区',
      hit: h4Oversold,
      detail: tf4h?.lastOsc ? `4H RSI ${tf4h.lastOsc.rsi} · 近期震荡最低 ${tf4h.minOscRecent?.toFixed(0)}（≤ -28 触发超卖）` : '—',
    },
    {
      id: 'h4-wick',
      tf: '4H',
      short: recent4hBullWick ? `长下影 ${recent4hBullWick.wickRatio}%` : '长下影止跌',
      title: '4H 长下影线止跌信号',
      hit: Boolean(recent4hBullWick),
      detail: recent4hBullWick ? `${recent4hBullWick.barsAgo === 0 ? '当前' : `${recent4hBullWick.barsAgo}根前`} 4H K线出现 ${recent4hBullWick.wickRatio}% 长下影线（低点 ${formatCryptoPrice(recent4hBullWick.low, symbol)}）` : '近 4 根 4H 暂无明显长下影线',
    },
    {
      id: 'h1-struct',
      tf: '1H',
      short: h1BullStruct ? (tf1h?.higherLow ? '结构走高 HL' : '站上 EMA21') : '右侧结构 / EMA21',
      title: '1H 右侧结构走高 / 站上 EMA21',
      hit: h1BullStruct,
      detail: tf1h ? `${tf1h.higherLow ? '低点抬高(HL) · ' : ''}${tf1h.aboveEma21 ? '已站上' : '未站上'} 1H EMA21 (${formatCryptoPrice(tf1h.lastEma21, symbol)})` : '—',
    },
    {
      id: 'h1-rr',
      tf: '1H',
      short: `空间 T1 ${longPlan.rr1.toFixed(1)}R / T2 ${longPlan.rr2.toFixed(1)}R`,
      title: '盈亏比空间合格（T1 ≥ 1.0R · T2 ≥ 1.6R）',
      hit: longPlan.rr1 >= 1.0 && longPlan.rr2 >= 1.6,
      detail: `主档止损距 ${longPlan.riskPct.toFixed(2)}% · T1(${longPlan.t1Label}) R:R ${longPlan.rr1.toFixed(2)} / T2(${longPlan.t2Label}) R:R ${longPlan.rr2.toFixed(2)}`,
    },
    {
      id: 'm15-db',
      tf: '15m',
      short: db15 ? `W底${db15.bullDivergence ? '·底背离' : ''}` : bullRetest15 ? `次低HL${bullRetest15.bullDivergence ? '·底背离' : ''}` : 'W底 / 次低二测',
      title: '15m 双底 / 次低二测不破结构',
      hit: has15mBullStruct,
      detail: db15
        ? `W底成立：${formatCryptoPrice(db15.l1.price, symbol)} → ${formatCryptoPrice(db15.l2.price, symbol)}（${db15.higherSecondLow ? '抬高底' : '持平不破'}${db15.bullDivergence ? ' · 底背离' : ''}）`
        : bullRetest15
          ? `15m 抬高次低 HL：${formatCryptoPrice(bullRetest15.l1.price, symbol)} → ${formatCryptoPrice(bullRetest15.l2.price, symbol)}${bullRetest15.bullDivergence ? ' · 底背离' : ''}`
          : '近期 15m 暂无 W底/次低二测结构（V 反不追）',
    },
    {
      id: 'm15-ema21',
      tf: '15m',
      short: m15Above21 ? '站上 EMA21' : `待站上 EMA21 (${formatCryptoPrice(tf15m?.lastEma21, symbol)})`,
      title: '15m 站上 EMA21 右侧触发',
      hit: m15Above21,
      detail: tf15m ? `现价 ${formatCryptoPrice(spot, symbol)} ${m15Above21 ? '≥' : '<'} 15m EMA21 (${formatCryptoPrice(tf15m.lastEma21, symbol)})` : '—',
    },
  ];

  const shortBuffs = [
    {
      id: 'h4-res',
      tf: '4H',
      short: matched4hResistance ? `${matched4hResistance.label} ${formatCryptoPrice(matched4hResistance.price, symbol)}` : '4H 关键压力位',
      title: '4H 关键压力 / 前高 / EMA200 到位',
      hit: near4hResistance,
      detail: matched4hResistance
        ? `已触及 ${matched4hResistance.label} ${formatCryptoPrice(matched4hResistance.price, symbol)}（距现价 ${matched4hResistance.distPct >= 0 ? '+' : ''}${matched4hResistance.distPct.toFixed(2)}%）`
        : (tf4h ? `最近 4H 压力 ${formatCryptoPrice(tf4h.sr.resistance, symbol)}（距现价 +${pctDist(tf4h.sr.resistance)?.toFixed(2)}%）` : '加载中'),
    },
    {
      id: 'h4-ob',
      tf: '4H',
      short: tf4h?.lastOsc ? `超买 (RSI ${tf4h.lastOsc.rsi})` : '超买极值',
      title: '4H 超买极值区',
      hit: h4Overbought,
      detail: tf4h?.lastOsc ? `4H RSI ${tf4h.lastOsc.rsi} · 近期震荡最高 ${tf4h.maxOscRecent?.toFixed(0)}（≥ +28 触发超买）` : '—',
    },
    {
      id: 'h4-uwick',
      tf: '4H',
      short: recent4hBearWick ? `长上影 ${recent4hBearWick.wickRatio}%` : '长上影受阻',
      title: '4H 长上影线受阻信号',
      hit: Boolean(recent4hBearWick),
      detail: recent4hBearWick ? `${recent4hBearWick.barsAgo === 0 ? '当前' : `${recent4hBearWick.barsAgo}根前`} 4H K线出现 ${recent4hBearWick.wickRatio}% 长上影线（高点 ${formatCryptoPrice(recent4hBearWick.high, symbol)}）` : '近 4 根 4H 暂无明显长上影线',
    },
    {
      id: 'h1-bstruct',
      tf: '1H',
      short: h1BearStruct ? (tf1h?.lowerHigh ? '结构走弱 LH' : '跌破 EMA21') : '右侧走弱 / EMA21',
      title: '1H 右侧结构走弱 / 跌破 EMA21',
      hit: h1BearStruct,
      detail: tf1h ? `${tf1h.lowerHigh ? '高点降低(LH) · ' : ''}${tf1h.aboveEma21 ? '仍在上方' : '已跌破'} 1H EMA21 (${formatCryptoPrice(tf1h.lastEma21, symbol)})` : '—',
    },
    {
      id: 'h1-srr',
      tf: '1H',
      short: `空间 T1 ${shortPlan.rr1.toFixed(1)}R / T2 ${shortPlan.rr2.toFixed(1)}R`,
      title: '下跌空间合格（T1 ≥ 1.0R · T2 ≥ 1.6R）',
      hit: shortPlan.rr1 >= 1.0 && shortPlan.rr2 >= 1.6,
      detail: `主档止损距 ${shortPlan.riskPct.toFixed(2)}% · T1(${shortPlan.t1Label}) R:R ${shortPlan.rr1.toFixed(2)} / T2(${shortPlan.t2Label}) R:R ${shortPlan.rr2.toFixed(2)}`,
    },
    {
      id: 'm15-dt',
      tf: '15m',
      short: dt15 ? `M顶${dt15.bearDivergence ? '·顶背离' : ''}` : bearRetest15 ? `次高LH${bearRetest15.bearDivergence ? '·顶背离' : ''}` : 'M顶 / 次高二测',
      title: '15m 双顶 / 次高二测不过结构',
      hit: has15mBearStruct,
      detail: dt15
        ? `M顶成立：${formatCryptoPrice(dt15.h1.price, symbol)} → ${formatCryptoPrice(dt15.h2.price, symbol)}（${dt15.lowerSecondHigh ? '高点降低' : '承压不过'}${dt15.bearDivergence ? ' · 顶背离' : ''}）`
        : bearRetest15
          ? `15m 降低次高 LH：${formatCryptoPrice(bearRetest15.h1.price, symbol)} → ${formatCryptoPrice(bearRetest15.h2.price, symbol)}${bearRetest15.bearDivergence ? ' · 顶背离' : ''}`
          : '近期 15m 暂无 M顶/次高二测结构（急砸不追）',
    },
    {
      id: 'm15-bema21',
      tf: '15m',
      short: m15Below21 ? '跌破 EMA21' : `待跌破 EMA21 (${formatCryptoPrice(tf15m?.lastEma21, symbol)})`,
      title: '15m 跌破 EMA21 右侧触发',
      hit: m15Below21,
      detail: tf15m ? `现价 ${formatCryptoPrice(spot, symbol)} ${m15Below21 ? '<' : '≥'} 15m EMA21 (${formatCryptoPrice(tf15m.lastEma21, symbol)})` : '—',
    },
  ];

  const longCount = longBuffs.filter((b) => b.hit).length;
  const shortCount = shortBuffs.filter((b) => b.hit).length;

  // ── 6. v2.0 四道硬门禁 + 分情况风险配比（顺势 1.0% / 震荡与逆势 0.5% / 红线 0%）──
  const evaluateSideDecision = (side) => {
    const isLong = side === 'LONG';
    const plan = isLong ? longPlan : shortPlan;
    const buffCount = isLong ? longCount : shortCount;
    const matchedLevel = isLong ? matched4hSupport : matched4hResistance;
    const h4Pos = isLong ? near4hSupport : near4hResistance;
    const h4Extreme = isLong ? h4Oversold : h4Overbought;
    const h4Wick = isLong ? recent4hBullWick : recent4hBearWick;
    const h1Struct = isLong ? h1BullStruct : h1BearStruct;
    const m15Struct = isLong ? has15mBullStruct : has15mBearStruct;
    const m15Trigger = isLong ? m15Above21 : m15Below21;

    // 顺势 / 震荡 / 逆势归类
    let alignment = 'RANGE_MODE';
    let alignmentLabel = '震荡 / 方向未明';
    if (
      (marketRegime.code === 'BULL_TREND' && isLong) ||
      (marketRegime.code === 'BEAR_TREND' && !isLong)
    ) {
      alignment = 'TREND_ALIGNED';
      alignmentLabel = '顺 4H 主趋势';
    } else if (
      (marketRegime.code === 'BULL_TREND' && !isLong) ||
      (marketRegime.code === 'BEAR_TREND' && isLong)
    ) {
      alignment = 'COUNTER_TREND';
      alignmentLabel = '逆 4H 主趋势（博反转）';
    } else if (
      (marketRegime.macroBias === 'BEAR' && isLong) ||
      (marketRegime.macroBias === 'BULL' && !isLong)
    ) {
      alignment = 'RANGE_COUNTER_MACRO';
      alignmentLabel = '箱体震荡（逆 EMA200 大方向）';
    } else {
      alignment = 'RANGE_MODE';
      alignmentLabel = '箱体震荡边界';
    }

    // 合规窗口组合匹配
    let combo = null;
    if (h4Pos && (h4Extreme || h4Wick) && m15Struct && m15Trigger) {
      combo = '4H左侧 + 15m右侧';
    } else if (h4Pos && h1Struct && m15Struct && m15Trigger) {
      combo = '4H右侧 + 15m右侧';
    } else if (h4Pos && h1Struct && m15Trigger && (alignment === 'TREND_ALIGNED' || h4Wick || h4Extreme)) {
      combo = '4H右侧 + 1H右侧';
    }

    const vBounceTrap = Boolean(h4Pos && m15Trigger && !m15Struct && !h1Struct);

    // 四道硬门禁
    const gate4hPos = {
      id: 'g-pos',
      label: '4H 关键位到位',
      pass: h4Pos,
      detail: matchedLevel
        ? `${matchedLevel.label} ${formatCryptoPrice(matchedLevel.price, symbol)} (${matchedLevel.distPct >= 0 ? '+' : ''}${matchedLevel.distPct.toFixed(2)}%)`
        : `未到 4H 关键位（核心红线：不到位不开单）`,
    };
    const gateSpace = {
      id: 'g-rr',
      label: '盈亏比红线（T1 ≥ 1.0R）',
      pass: plan.rr1 >= 1.0 && plan.rr2 >= 1.6,
      detail: plan.rr1 < 1.0
        ? `T1 仅 ${plan.rr1.toFixed(2)}R < 1.0R（触发红线禁止开仓/加仓）`
        : plan.rr2 < 1.6
          ? `T1 ${plan.rr1.toFixed(2)}R 达标，但 T2 ${plan.rr2.toFixed(2)}R < 1.6R`
          : `T1 ${plan.rr1.toFixed(2)}R / T2 ${plan.rr2.toFixed(2)}R 空间充足`,
    };
    const needCounterProtection = alignment === 'COUNTER_TREND' || alignment === 'RANGE_COUNTER_MACRO';
    const hasCounterProtection = Boolean(h4Pos && (h4Extreme || h4Wick));
    const gateRegime = {
      id: 'g-regime',
      label: '顺逆势风控审核',
      pass: !needCounterProtection || hasCounterProtection,
      detail: alignment === 'TREND_ALIGNED'
        ? `顺 4H 主趋势 · 达标可配 1.0% 标准风险`
        : needCounterProtection
          ? (hasCounterProtection
            ? `${alignmentLabel} · 已具备 4H 极值/长影保护，上限 0.5%`
            : `${alignmentLabel} · 缺 4H 极值或长影线双保护，禁逆势硬做`)
          : `4H 震荡期不确定性较高 · 上限 0.5% 轻仓`,
    };
    const gateTrigger = {
      id: 'g-trigger',
      label: '15m/1H 右侧触发',
      pass: Boolean(combo),
      detail: combo
        ? `命中组合【${combo}】`
        : vBounceTrap
          ? `疑似 V 反（缺 15m 双底/双顶或次低次高二测），禁止追单`
          : (isLong
            ? `等待 15m W底/次低不破 + 站上 15m EMA21 (${formatCryptoPrice(tf15m?.lastEma21, symbol)})`
            : `等待 15m M顶/次高不过 + 跌破 15m EMA21 (${formatCryptoPrice(tf15m?.lastEma21, symbol)})`),
    };

    const gates = [gate4hPos, gateRegime, gateSpace, gateTrigger];
    const blockers = gates.filter((g) => !g.pass).map((g) => `${g.label}：${g.detail}`);

    // 下单指令与资金风险百分比
    const targetRiskIfTriggered = alignment === 'TREND_ALIGNED' && buffCount >= 5 ? 1.0 : 0.5;
    let actionCode = 'BLOCKED';
    let priority = 1;
    let riskPctOfAccount = 0;
    let plannedRiskPct = 0;
    let actionBadge = '🚫 红线拦截 · 0% 空仓';
    let actionTone = 'dim';
    let headline = '';
    let riskReason = '';

    if (gate4hPos.pass && gateSpace.pass && gateRegime.pass && gateTrigger.pass) {
      if (alignment === 'TREND_ALIGNED' && buffCount >= 5) {
        actionCode = 'EXECUTE_FULL';
        priority = 4;
        riskPctOfAccount = 1.0;
        plannedRiskPct = 1.0;
        actionBadge = isLong ? '✅ 顺势做多 · 1.0% 满档' : '✅ 顺势做空 · 1.0% 满档';
        actionTone = isLong ? 'profit' : 'loss';
        headline = `${symbol} 顺 4H 主趋势共振达标（${buffCount}/7 Buff · ${combo}），允许按 1.0% 标准风险以损定仓执行。`;
        riskReason = '4H 主趋势同向 + 4H 关键位到位 + 右侧触发 + 盈亏比达标 → 标准 1.0% 风险（历史复盘顺势单期望 +2.81R）。';
      } else {
        actionCode = 'EXECUTE_HALF';
        priority = 3;
        riskPctOfAccount = 0.5;
        plannedRiskPct = 0.5;
        actionBadge = alignment === 'COUNTER_TREND'
          ? (isLong ? '⚡ 逆势博反弹多 · 0.5% 轻仓' : '⚡ 逆势摸顶空 · 0.5% 轻仓')
          : (isLong ? '⚡ 震荡/轻仓做多 · 0.5%' : '⚡ 震荡/轻仓做空 · 0.5%');
        actionTone = 'amber';
        headline = `${symbol} 满足 4 项门禁（${buffCount}/7 Buff · ${combo}），因属「${alignmentLabel}」，降档至 0.5% 半风险轻仓快进快出。`;
        riskReason = '震荡箱体或逆势反弹行情 T2 打满率偏低（25%–33%），严格减半至 0.5% 风险并优先在 T1 强锁利。';
      }
    } else if (gate4hPos.pass && gateSpace.pass && gateRegime.pass && !gateTrigger.pass) {
      actionCode = 'PREPARE';
      priority = 2;
      riskPctOfAccount = 0;
      plannedRiskPct = targetRiskIfTriggered;
      actionBadge = isLong ? `👀 备战做多 · 等 15m 触发 (预案 ${targetRiskIfTriggered}%)` : `👀 备战做空 · 等 15m 触发 (预案 ${targetRiskIfTriggered}%)`;
      actionTone = 'teal';
      headline = `4H 关键位已到位且空间合格（T1 ${plan.rr1.toFixed(2)}R / T2 ${plan.rr2.toFixed(2)}R），${vBounceTrap ? '谨防 V 反假突破，' : ''}现阶段 0% 观望，待 15m 右侧信号落地后按 ${targetRiskIfTriggered.toFixed(1)}% 执行。`;
      riskReason = `触发前严格 0% 空仓；一旦 15m 确认，按「${alignmentLabel}」自动匹配 ${targetRiskIfTriggered.toFixed(1)}% 风险仓位。`;
    } else {
      actionCode = 'BLOCKED';
      priority = 1;
      riskPctOfAccount = 0;
      plannedRiskPct = 0;
      actionBadge = '🚫 禁止下单 · 0% 空仓观望';
      actionTone = 'dim';
      headline = !gate4hPos.pass
        ? `${symbol} 当前处于中间地带，尚未触及 4H 关键${isLong ? '支撑' : '压力'}，严格遵守「不到 4H 关键位不交易」。`
        : !gateSpace.pass
          ? `${symbol} 虽靠近关键位，但一目标 R:R 仅 ${plan.rr1.toFixed(2)} (< 1.0)，触发空间红线拦截，宁可错过不做烂单。`
          : `${symbol} 逆大周期方向且缺少 4H 极值/长影线双重保护，禁止主观猜底/摸顶。`;
      riskReason = '硬红线未通过时强制 0% 风险，避免震荡中轴来回磨损（回测验证无过滤强做 193 笔亏损 -8.39R）。';
    }

    // 止盈管理与持仓反向信号控制规则
    const isTrend = alignment === 'TREND_ALIGNED';
    const tpManagement = {
      t1Action: isTrend
        ? `触及 T1 (${formatCryptoPrice(plan.target1, symbol)} · ${plan.t1Label}) 减仓 50%，止损移至开仓成本价（BE）`
        : `震荡/逆势重锁利：触及 T1 (${formatCryptoPrice(plan.target1, symbol)} · ${plan.t1Label}) 减仓 50%~70%，立即推保本（BE）`,
      t2Action: isTrend
        ? `剩余 50% 持仓博弈 T2 (${formatCryptoPrice(plan.target2, symbol)} · ${plan.t2Label})，或沿 4H EMA21 移动跟踪`
        : `剩余仓位触及 T2 (${formatCryptoPrice(plan.target2, symbol)}) 全平；若 15m 走弱直接提前落袋`,
      reverseRule: '未到 T1 出现同级反向强信号 → 先减半降险、破结构止损无条件出；已过 T1 出现反向信号 → 余仓直接止盈落袋。',
      addOnRedLines: [
        '原单已到达 T1 后，中途反抽严禁加仓（防高成本拉高保本线）',
        '任何新单/加仓单距 T1 盈亏比 < 1.0R，一律拒绝执行',
        '逆势单与震荡 0.5% 轻仓单只做一枪，不滚仓不补仓',
      ],
    };

    return {
      side,
      sideCn: isLong ? '做多' : '做空',
      buffCount,
      alignment,
      alignmentLabel,
      combo,
      vBounceTrap,
      matchedLevel,
      gates,
      blockers,
      actionCode,
      priority,
      riskPctOfAccount,
      plannedRiskPct,
      actionBadge,
      actionTone,
      headline,
      riskReason,
      plan,
      tpManagement,
    };
  };

  const longEval = evaluateSideDecision('LONG');
  const shortEval = evaluateSideDecision('SHORT');

  // 选择综合最优 AI 决策方向
  const chooseWinner = () => {
    if (longEval.priority !== shortEval.priority) {
      return longEval.priority > shortEval.priority ? longEval : shortEval;
    }
    if (longEval.buffCount !== shortEval.buffCount) {
      return longEval.buffCount > shortEval.buffCount ? longEval : shortEval;
    }
    if (longEval.alignment === 'TREND_ALIGNED' && shortEval.alignment !== 'TREND_ALIGNED') return longEval;
    if (shortEval.alignment === 'TREND_ALIGNED' && longEval.alignment !== 'TREND_ALIGNED') return shortEval;
    return longEval.plan.rr2 >= shortEval.plan.rr2 ? longEval : shortEval;
  };
  const aiAdvice = chooseWinner();

  let bias = 'NEUTRAL';
  if (aiAdvice.actionCode === 'EXECUTE_FULL' || aiAdvice.actionCode === 'EXECUTE_HALF' || aiAdvice.actionCode === 'PREPARE') {
    bias = aiAdvice.side;
  } else if (longCount >= 3 && longCount >= shortCount + 1) {
    bias = 'LONG';
  } else if (shortCount >= 3 && shortCount >= longCount + 1) {
    bias = 'SHORT';
  }

  const bestCount = bias === 'LONG' ? longCount : bias === 'SHORT' ? shortCount : Math.max(longCount, shortCount);

  // 顶栏综合结论严格与 AI 风控门禁保持一致（避免再出现「R:R 0.27 却提示偏多右侧」的误导！）
  let verdict = aiAdvice.actionBadge;
  let tone = aiAdvice.actionTone;
  if (aiAdvice.actionCode === 'BLOCKED') {
    verdict = `🚫 红线拦截 · 观望（多${longCount} / 空${shortCount}）`;
    tone = 'dim';
  }

  const tradePlan = aiAdvice.plan;

  // ── 7. 跨周期关键位投影（带命中高亮与分类）──
  const overlayLevels = [];
  const pushLevel = (id, tf, label, price, color, style = 'dashed', lineWidth = 1, isHit = false, role = 'ref') => {
    if (!Number.isFinite(price) || !(price > 0)) return;
    overlayLevels.push({
      id,
      tf,
      label,
      price,
      distPct: pctDist(price),
      color,
      style,
      lineWidth,
      isHit,
      role,
    });
  };

  if (tf4h) {
    pushLevel('4h-res', '4H', '4H 关键压力', tf4h.sr.resistance, '#f87171', 'solid', 2, matched4hResistance?.kind === 'RESISTANCE', 'resistance');
    if (tf4h.sr.prevHigh && Math.abs(tf4h.sr.prevHigh - tf4h.sr.resistance) / spot > 0.004) {
      pushLevel('4h-ph', '4H', tf4h.sr.prevHigh < spot ? '4H 突破前高(转支撑)' : '4H 前高', tf4h.sr.prevHigh, tf4h.sr.prevHigh < spot ? '#2dd4bf' : '#fb923c', 'dashed', 1, matched4hResistance?.kind === 'PREV_HIGH', 'resistance');
    }
    pushLevel('4h-sup', '4H', '4H 关键支撑', tf4h.sr.support, '#3dd68c', 'solid', 2, matched4hSupport?.kind === 'SUPPORT', 'support');
    if (tf4h.sr.prevLow && Math.abs(tf4h.sr.prevLow - tf4h.sr.support) / spot > 0.004) {
      pushLevel('4h-pl', '4H', tf4h.sr.prevLow > spot ? '4H 破位前低(转压力)' : '4H 前低', tf4h.sr.prevLow, tf4h.sr.prevLow > spot ? '#fb923c' : '#2dd4bf', 'dashed', 1, matched4hSupport?.kind === 'PREV_LOW', 'support');
    }
    pushLevel('4h-ema21', '4H', '4H EMA21', tf4h.lastEma21, '#f5b731', 'dotted', 1, matched4hSupport?.kind === 'EMA21' || matched4hResistance?.kind === 'EMA21', 'ema');
    pushLevel('4h-ema200', '4H', '4H EMA200 (牛熊线)', tf4h.lastEma200, '#38bdf8', 'dashed', 1.5, matched4hSupport?.kind === 'EMA200' || matched4hResistance?.kind === 'EMA200', 'ema200');
  }
  if (tf1h) {
    pushLevel('1h-ph', '1H', '1H 压力/前高', tf1h.sr.resistance, '#f472b6', 'dashed', 1, false, 'resistance');
    pushLevel('1h-pl', '1H', '1H 支撑/前低', tf1h.sr.support, '#34d399', 'dashed', 1, false, 'support');
    if (tf1h.lastEma21) pushLevel('1h-ema21', '1H', '1H EMA21', tf1h.lastEma21, '#fbbf24', 'dotted', 1, false, 'ema');
  }

  // ── 8. 当前已激活的关键位置 + 关键信号摘要条（用于主图顶部直观标注）──
  const keySignalsSummary = [];
  keySignalsSummary.push({
    tf: '4H',
    kind: 'REGIME',
    label: marketRegime.shortLabel,
    detail: marketRegime.summary,
    tone: marketRegime.code === 'BULL_TREND' ? 'profit' : marketRegime.code === 'BEAR_TREND' ? 'loss' : 'amber',
  });
  if (matched4hSupport) {
    keySignalsSummary.push({
      tf: '4H',
      kind: 'POS',
      label: `命中 ${matched4hSupport.label} ${formatCryptoPrice(matched4hSupport.price, symbol)}`,
      detail: `距现价 ${matched4hSupport.distPct.toFixed(2)}%`,
      tone: 'profit',
    });
  }
  if (matched4hResistance) {
    keySignalsSummary.push({
      tf: '4H',
      kind: 'POS',
      label: `命中 ${matched4hResistance.label} ${formatCryptoPrice(matched4hResistance.price, symbol)}`,
      detail: `距现价 +${matched4hResistance.distPct.toFixed(2)}%`,
      tone: 'loss',
    });
  }
  if (h4Oversold) keySignalsSummary.push({ tf: '4H', kind: 'EXTREME', label: `4H 超卖 (RSI ${tf4h.lastOsc?.rsi})`, detail: '', tone: 'profit' });
  if (h4Overbought) keySignalsSummary.push({ tf: '4H', kind: 'EXTREME', label: `4H 超买 (RSI ${tf4h.lastOsc?.rsi})`, detail: '', tone: 'loss' });
  if (recent4hBullWick) keySignalsSummary.push({ tf: '4H', kind: 'WICK', label: `4H 长下影 ${recent4hBullWick.wickRatio}%`, detail: '', tone: 'teal' });
  if (recent4hBearWick) keySignalsSummary.push({ tf: '4H', kind: 'WICK', label: `4H 长上影 ${recent4hBearWick.wickRatio}%`, detail: '', tone: 'amber' });
  if (h1BullStruct) keySignalsSummary.push({ tf: '1H', kind: 'STRUCT', label: '1H 右侧走高', detail: '', tone: 'profit' });
  if (h1BearStruct) keySignalsSummary.push({ tf: '1H', kind: 'STRUCT', label: '1H 右侧走弱', detail: '', tone: 'loss' });
  if (db15) keySignalsSummary.push({ tf: '15m', kind: 'PATTERN', label: db15.aboveEma21 ? '15m W底·上21' : '15m W底待上21', detail: '', tone: 'teal' });
  else if (bullRetest15) keySignalsSummary.push({ tf: '15m', kind: 'PATTERN', label: bullRetest15.aboveEma21 ? '15m 次低HL·上21' : '15m 次低HL', detail: '', tone: 'teal' });
  if (dt15) keySignalsSummary.push({ tf: '15m', kind: 'PATTERN', label: dt15.belowEma21 ? '15m M顶·破21' : '15m M顶待破21', detail: '', tone: 'amber' });
  else if (bearRetest15) keySignalsSummary.push({ tf: '15m', kind: 'PATTERN', label: bearRetest15.belowEma21 ? '15m 次高LH·破21' : '15m 次高LH', detail: '', tone: 'amber' });

  // ── 各周期 K 线图上信号标注（Markers）──
  const buildMarkers = (tfObj) => {
    if (!tfObj) return [];
    const list = [];
    tfObj.swings.highs.slice(-2).forEach((h) => {
      list.push({ time: h.time, position: 'aboveBar', color: '#f87171', shape: 'arrowDown', text: `${tfObj.tfKey.toUpperCase()}前高` });
    });
    tfObj.swings.lows.slice(-2).forEach((l) => {
      list.push({ time: l.time, position: 'belowBar', color: '#3dd68c', shape: 'arrowUp', text: `${tfObj.tfKey.toUpperCase()}前低` });
    });
    tfObj.wicks.slice(-4).forEach((w) => {
      list.push({
        time: w.time,
        position: w.side === 'BULL' ? 'belowBar' : 'aboveBar',
        color: w.side === 'BULL' ? '#2dd4bf' : '#fb923c',
        shape: 'circle',
        text: w.side === 'BULL' ? `下影${w.wickRatio}%` : `上影${w.wickRatio}%`,
      });
    });
    if (tfObj.tfKey === '4h' && tfObj.extremePoints?.length) {
      tfObj.extremePoints.slice(-3).forEach((ep) => {
        list.push({
          time: ep.time,
          position: ep.side === 'BULL' ? 'belowBar' : 'aboveBar',
          color: ep.side === 'BULL' ? '#3dd68c' : '#f87171',
          shape: 'circle',
          text: ep.side === 'BULL' ? `超卖(${ep.rsi})` : `超买(${ep.rsi})`,
        });
      });
    }
    if (tfObj.pattern15m?.doubleBottom) {
      const db = tfObj.pattern15m.doubleBottom;
      list.push({ time: db.l1.time, position: 'belowBar', color: '#3dd68c', shape: 'arrowUp', text: '双底①' });
      list.push({ time: db.l2.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: db.aboveEma21 ? '双底②·上21多' : '双底②不破' });
    } else if (tfObj.pattern15m?.bullRetest) {
      const br = tfObj.pattern15m.bullRetest;
      list.push({ time: br.l2.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: br.aboveEma21 ? '次低HL·上21' : '次低HL' });
    }
    if (tfObj.pattern15m?.doubleTop) {
      const dt = tfObj.pattern15m.doubleTop;
      list.push({ time: dt.h1.time, position: 'aboveBar', color: '#f87171', shape: 'arrowDown', text: '双顶①' });
      list.push({ time: dt.h2.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: dt.belowEma21 ? '双顶②·破21空' : '双顶②不过' });
    } else if (tfObj.pattern15m?.bearRetest) {
      const sr = tfObj.pattern15m.bearRetest;
      list.push({ time: sr.h2.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: sr.belowEma21 ? '次高LH·破21' : '次高LH' });
    }
    if (tfObj.pattern15m?.emaCross) {
      const ec = tfObj.pattern15m.emaCross;
      list.push({
        time: ec.time,
        position: ec.side === 'LONG' ? 'belowBar' : 'aboveBar',
        color: ec.side === 'LONG' ? '#3dd68c' : '#f87171',
        shape: ec.side === 'LONG' ? 'arrowUp' : 'arrowDown',
        text: ec.side === 'LONG' ? '上21触发' : '破21触发',
      });
    }
    return list.sort((a, b) => a.time - b.time);
  };

  return {
    symbol,
    spot,
    tf: { '4h': tf4h, '1h': tf1h, '15m': tf15m, '5m': tf5m },
    marketRegime,
    longBuffs,
    shortBuffs,
    longCount,
    shortCount,
    bestCount,
    bias,
    verdict,
    tone,
    tradePlan,
    longPlan,
    shortPlan,
    aiAdvice,
    evalBySide: { LONG: longEval, SHORT: shortEval },
    keySignalsSummary,
    overlayLevels: overlayLevels.sort((a, b) => b.price - a.price),
    markersByTf: {
      '4h': buildMarkers(tf4h),
      '1h': buildMarkers(tf1h),
      '15m': buildMarkers(tf15m),
      '5m': buildMarkers(tf5m),
    },
  };
}

function formatUtc8Datetime(unixSec) {
  if (!Number.isFinite(unixSec)) return '—';
  const d = new Date((unixSec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * 严格因果模拟单笔开单记录在后续 K 线上的实际盈亏状态
 * 支持：
 *   1) 单笔旧记录（兼容）；
 *   2) v2 分批记录（A 25% 破15m21 / B 25% 破颈线 / C 50% 1H收破1H21，总风险封顶 1R）
 * 规则：保守同棒先触 SL 优先；触及 T1 减仓 50% 并将余仓止损移至各批次成本保本（BE）；未结束则实时跟踪浮盈浮亏
 */
export function simulateTradeOutcome(trade, candles4h = [], candles15m = [], options = {}) {
  if (!trade || !Array.isArray(candles4h) || !candles4h.length) return trade;
  if (trade.closed) return trade; // 已止盈/止损并存档的单永久定格，不再重算
  const isLong = trade.side === 'LONG';
  const risk = Math.max(Math.abs(trade.entry - trade.sl), trade.entry * 0.0005);
  const rr1 = Number.isFinite(trade.rr1) ? trade.rr1 : (isLong ? (trade.t1 - trade.entry) / risk : (trade.entry - trade.t1) / risk);
  const rr2 = Number.isFinite(trade.rr2) ? trade.rr2 : (isLong ? (trade.t2 - trade.entry) / risk : (trade.entry - trade.t2) / risk);

  const nowSec = Number(options.nowSec) || 0;
  const resumeTs = Math.max(trade.ts, Number(trade.simTo) || 0);
  const bars15 = Array.isArray(candles15m)
    ? candles15m.filter((b) => b.time > resumeTs && (!nowSec || b.time + 900 <= nowSec))
    : [];
  const last15Ts = bars15.length ? bars15[bars15.length - 1].time : resumeTs;
  const first15Ts = bars15.length ? bars15[0].time : Infinity;
  const bars4Pre = candles4h.filter((b) => b.time > Math.max(trade.bar4hTime, resumeTs) && b.time < first15Ts && (!nowSec || b.time + 14400 <= nowSec));
  const bars4Post = candles4h.filter((b) => b.time > Math.max(trade.bar4hTime, last15Ts) && (!nowSec || b.time + 14400 <= nowSec));
  const simBars = [...bars4Pre, ...bars15, ...bars4Post].sort((a, b) => a.time - b.time);

  // ── v2/v5 分批模式（A25 / B25 / C50）──
  if (Array.isArray(trade.tranches) && trade.tranches.length > 0) {
    const tranches = trade.tranches.map((tr) => ({ ...tr }));
    const candles1h = Array.isArray(options.candles1h) ? options.candles1h : [];
    const h1ByTime = new Map(candles1h.map((b) => [b.time, b]));

    let bDone = Boolean(trade.simDoneB ?? tranches.some((tr) => tr.tag === 'B' || tr.tag === 'AB'));
    let cDone = Boolean(trade.simDoneC ?? tranches.some((tr) => tr.tag === 'C'));
    let hitT1Global = Boolean(trade.simHitT1 ?? tranches.some((tr) => tr.hitT1));
    let anySL = tranches.some((tr) => tr.res === '止损');
    let t1Time = trade.t1Time || null;
    let lastExitTs = parseUtc8Datetime(trade.exitDt) ?? null;
    let lastExitPrice = trade.exitPrice ?? null;
    const neckPrice = Number.isFinite(trade.neckPrice) ? trade.neckPrice : null;

    for (const bar of simBars) {
      const bt = bar.time;
      const is15mBar = bt >= first15Ts && bt <= last15Ts;
      let allClosed = true;

      for (const tr of tranches) {
        if (tr.closed) continue;
        const trRisk = Math.max(Math.abs(tr.entry - trade.sl), tr.entry * 0.0005);
        const curSL = tr.hitT1 ? tr.entry : trade.sl;
        const slHit = isLong ? bar.low <= curSL : bar.high >= curSL;
        if (slHit) {
          tr.closed = true;
          tr.exitTs = bt;
          tr.exitPrice = curSL;
          lastExitTs = bt;
          lastExitPrice = curSL;
          if (tr.hitT1) {
            const trRr1 = ((trade.t1 - tr.entry) * (isLong ? 1 : -1)) / trRisk;
            tr.r = Number((0.5 * trRr1).toFixed(2));
            tr.res = 'T1保本';
          } else {
            tr.r = -1.0;
            tr.res = '止损';
            anySL = true;
          }
          continue;
        }
        const t1Hit = isLong ? bar.high >= trade.t1 : bar.low <= trade.t1;
        if (!tr.hitT1 && t1Hit) {
          tr.hitT1 = true;
          hitT1Global = true;
          if (!t1Time) t1Time = bt;
        }
        const t2Hit = isLong ? bar.high >= trade.t2 : bar.low <= trade.t2;
        if (tr.hitT1 && t2Hit) {
          tr.closed = true;
          tr.exitTs = bt;
          tr.exitPrice = trade.t2;
          lastExitTs = bt;
          lastExitPrice = trade.t2;
          const trRr1 = ((trade.t1 - tr.entry) * (isLong ? 1 : -1)) / trRisk;
          const trRr2 = ((trade.t2 - tr.entry) * (isLong ? 1 : -1)) / trRisk;
          tr.r = Number((0.5 * trRr1 + 0.5 * trRr2).toFixed(2));
          tr.res = 'T2全盈';
          continue;
        }
        allClosed = false;
      }

      if (allClosed && (anySL || hitT1Global)) break;

      // 未触 T1、未止损时：24h 内检测 B（15m 破颈线），48h 内检测 C（1H M顶/W底右肩收破 1H EMA21）
      if (is15mBar && !hitT1Global && !anySL) {
        if (!bDone && neckPrice != null && bt - trade.ts <= 24 * 3600) {
          const bHit = isLong ? bar.close > neckPrice : bar.close < neckPrice;
          if (bHit) {
            const bRisk = Math.abs(bar.close - trade.sl);
            if (bRisk > bar.close * 0.0005) {
              tranches.push({
                tag: 'B',
                w: 0.25,
                ts: bt,
                dt: formatUtc8Datetime(bt),
                entry: Number(bar.close.toFixed(4)),
                r: 0,
                res: '持仓中',
                closed: false,
                hitT1: false,
              });
              bDone = true;
            }
          }
        }
        const closeTs = bt + 900;
        if (!cDone && bt - trade.ts <= 48 * 3600 && closeTs % 3600 === 0) {
          const h1Open = closeTs - 3600;
          const h1Bar = h1ByTime.get(h1Open);
          if (h1Bar && is1hMTopCBatchTriggered(candles1h, closeTs, isLong, trade.ts)) {
            const cEntry = h1Bar.close;
            const cRisk = Math.abs(cEntry - trade.sl);
            if (cRisk > cEntry * 0.0005) {
              tranches.push({
                tag: 'C',
                w: 0.50,
                ts: bt,
                dt: formatUtc8Datetime(bt),
                entry: Number(cEntry.toFixed(4)),
                r: 0,
                res: '持仓中',
                closed: false,
                hitT1: false,
              });
              cDone = true;
            }
          }
        }
      }
    }

    const lastClose = (bars15.length ? bars15[bars15.length - 1].close : null) ?? candles4h[candles4h.length - 1]?.close ?? trade.entry;
    let totalWeightedR = 0;
    let allClosedFinal = true;
    for (const tr of tranches) {
      if (tr.closed) {
        totalWeightedR += tr.w * (Number(tr.r) || 0);
      } else {
        allClosedFinal = false;
        const trRisk = Math.max(Math.abs(tr.entry - trade.sl), tr.entry * 0.0005);
        const curOpenR = ((lastClose - tr.entry) * (isLong ? 1 : -1)) / trRisk;
        if (tr.hitT1) {
          const trRr1 = ((trade.t1 - tr.entry) * (isLong ? 1 : -1)) / trRisk;
          tr.r = Number((0.5 * trRr1 + 0.5 * curOpenR).toFixed(2));
          tr.res = '过T1持仓';
        } else {
          tr.r = Number(curOpenR.toFixed(2));
          tr.res = '持仓中';
        }
        totalWeightedR += tr.w * tr.r;
      }
    }

    const filledPct = Math.round(tranches.reduce((s, tr) => s + tr.w, 0) * 100);
    const realizedR = Number(totalWeightedR.toFixed(2));
    let status = 'OPEN';
    let statusLabel = `分批持仓中（已成交 ${filledPct}%）`;
    let statusShort = '持仓中';
    if (allClosedFinal && (anySL || hitT1Global)) {
      if (realizedR <= 0) {
        status = 'LOSS_SL';
        statusLabel = `分批止损（成交 ${filledPct}%）`;
        statusShort = '止损';
      } else if (tranches.some((tr) => tr.res === 'T2全盈')) {
        status = 'WIN_T2';
        statusLabel = '分批 T2 全盈';
        statusShort = 'T2全盈';
      } else {
        status = 'WIN_T1_BE';
        statusLabel = '分批 T1 保本';
        statusShort = 'T1保本';
      }
    } else if (hitT1Global) {
      status = 'OPEN_T1';
      statusLabel = `已过 T1 · 保本持仓（${filledPct}%）`;
      statusShort = '过T1持仓';
    }

    // 同步更新 tfTable 里的 1H C批与 15m A/B 状态
    const tfTable = Array.isArray(trade.tfTable)
      ? trade.tfTable.map((row) => {
          if (row.tf === '1H') {
            const cTr = tranches.find((tr) => tr.tag === 'C');
            const cTxt = cTr ? `C批 ${cTr.dt.slice(11)} 1H二破21` : 'C批待1H二破21';
            const rest = String(row.sig || '').replace(/C批[^·]*/, '').replace(/^\s*·\s*/, '').trim();
            return { ...row, sig: rest ? `${cTxt} · ${rest}` : cTxt };
          }
          return row;
        })
      : trade.tfTable;

    return {
      ...trade,
      tranches,
      tfTable,
      combo: `${tranches.map((tr) => tr.tag).join('+')} 分批(${filledPct}%)`,
      rr1: Number(rr1.toFixed(2)),
      rr2: Number(rr2.toFixed(2)),
      t1Time: t1Time ? Math.floor(t1Time / 14400) * 14400 : null,
      exitTime: allClosedFinal && lastExitTs ? Math.floor(lastExitTs / 14400) * 14400 : null,
      exitDt: allClosedFinal && lastExitTs ? formatUtc8Datetime(lastExitTs) : null,
      exitPrice: allClosedFinal && lastExitPrice != null ? lastExitPrice : lastClose,
      status,
      statusLabel,
      statusShort,
      realizedR,
      ...(options.archive
        ? {
            closed: Boolean(allClosedFinal && (anySL || hitT1Global)),
            simTo: Math.max(resumeTs, last15Ts),
            simHitT1: hitT1Global,
            simDoneB: bDone,
            simDoneC: cDone,
          }
        : {}),
    };
  }

  // ── 兼容旧版单笔模拟 ──
  let hitT1 = Boolean(trade.simTo && trade.simHitT1);
  let hitT2 = false;
  let hitSL = false;
  let t1Time = hitT1 ? trade.t1Time : null;
  let exitTime = null;
  let exitPrice = null;

  for (const bar of simBars) {
    if (isLong) {
      const curSL = hitT1 ? trade.entry : trade.sl;
      if (bar.low <= curSL) {
        hitSL = !hitT1;
        exitTime = bar.time;
        exitPrice = curSL;
        break;
      }
      if (!hitT1 && bar.high >= trade.t1) {
        hitT1 = true;
        t1Time = bar.time;
      }
      if (hitT1 && bar.high >= trade.t2) {
        hitT2 = true;
        exitTime = bar.time;
        exitPrice = trade.t2;
        break;
      }
    } else {
      const curSL = hitT1 ? trade.entry : trade.sl;
      if (bar.high >= curSL) {
        hitSL = !hitT1;
        exitTime = bar.time;
        exitPrice = curSL;
        break;
      }
      if (!hitT1 && bar.low <= trade.t1) {
        hitT1 = true;
        t1Time = bar.time;
      }
      if (hitT1 && bar.low <= trade.t2) {
        hitT2 = true;
        exitTime = bar.time;
        exitPrice = trade.t2;
        break;
      }
    }
  }

  const lastClose = (bars15.length ? bars15[bars15.length - 1].close : null) ?? candles4h[candles4h.length - 1]?.close ?? trade.entry;
  const openR = (isLong ? (lastClose - trade.entry) : (trade.entry - lastClose)) / risk;

  let status = 'OPEN';
  let statusLabel = '持仓跟踪中';
  let statusShort = '持仓中';
  let realizedR = Number(openR.toFixed(2));

  if (hitT2) {
    status = 'WIN_T2';
    statusLabel = '双目标全盈 (T1+T2)';
    statusShort = 'T2全盈';
    realizedR = Number((0.5 * rr1 + 0.5 * rr2).toFixed(2));
  } else if (hitT1 && exitTime) {
    status = 'WIN_T1_BE';
    statusLabel = 'T1止盈50% + 推保本出';
    statusShort = 'T1保本';
    realizedR = Number((0.5 * rr1).toFixed(2));
  } else if (hitSL) {
    status = 'LOSS_SL';
    statusLabel = '触发止损 (SL)';
    statusShort = '止损';
    realizedR = -1.0;
  } else if (hitT1) {
    status = 'OPEN_T1';
    statusLabel = '已过T1 · 保本持仓中';
    statusShort = '过T1持仓';
    realizedR = Number((0.5 * rr1 + 0.5 * openR).toFixed(2));
  }

  return {
    ...trade,
    rr1: Number(rr1.toFixed(2)),
    rr2: Number(rr2.toFixed(2)),
    t1Time: t1Time ? Math.floor(t1Time / 14400) * 14400 : null,
    exitTime: exitTime ? Math.floor(exitTime / 14400) * 14400 : null,
    exitDt: exitTime ? formatUtc8Datetime(exitTime) : null,
    exitPrice: exitPrice ?? lastClose,
    status,
    statusLabel,
    statusShort,
    realizedR,
    ...(options.archive
      ? { closed: Boolean(exitTime), simTo: Math.max(resumeTs, last15Ts), simHitT1: hitT1 }
      : {}),
  };
}

const BAR_15M = 900;
const SCAN_WINDOW_15M = 260;
const SAME_SWING_COOLDOWN_SEC = 20 * 3600;
const SAME_SWING_MAX_BLOCK_SEC = 28 * 3600;

/**
 * 还原「closeTs 这一刻」真实能看到的高周期 K 线：
 * 已收盘的整根直接用；当时还没走完的那一根，只用 closeTs 之前的 15m 拼出来。
 * （若直接取整根 4H/1H，会把开单之后才出现的高低点/收盘价提前泄露给信号判断）
 */
function higherTfAsOf(bars, tfSec, closeTs, bars15) {
  // 4H 保留 600 根确保 200 周期 EMA 收敛与主图一致；1H 保留 260 根足够 EMA21/55 与摆动点
  const maxBars = tfSec >= 14400 ? 600 : 260;
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time + tfSec <= closeTs) lo = mid + 1;
    else hi = mid;
  }
  const closed = bars.slice(Math.max(0, lo - maxBars), lo);
  const openTime = Math.floor((closeTs - 1) / tfSec) * tfSec;
  if (openTime + tfSec > closeTs) {
    let open = null;
    let high = -Infinity;
    let low = Infinity;
    let close = null;
    let volume = 0;
    for (let i = bars15.length - 1; i >= 0; i -= 1) {
      const b = bars15[i];
      if (b.time < openTime) break;
      if (b.time + BAR_15M > closeTs) continue;
      if (close == null) close = b.close;
      open = b.open;
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      volume += b.volume || 0;
    }
    if (open != null) {
      closed.push({ time: openTime, open, high, low, close, volume });
      if (closed.length > maxBars) closed.shift();
    }
  }
  return closed;
}

function parseUtc8Datetime(dt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(String(dt || '').trim());
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) / 1000) - 8 * 3600;
}

/**
 * 同一波段冷却截止时间（严格因果，上限 28h）：
 * - 已止损离场（LOSS_SL）：止损后短冷却 4 小时，避免误锁下一波真正到位的入场；
 * - 持仓中或盈利平仓：至少冷却 20 小时，最多挡 28 小时，防止同一波段重复堆单。
 */
function swingBlockUntil(trade) {
  const exactExit = parseUtc8Datetime(trade.exitDt) ?? (trade.exitTime ? trade.exitTime + 14400 : null);
  if (trade.status === 'LOSS_SL' && exactExit != null) {
    return Math.min(exactExit + 4 * 3600, trade.ts + SAME_SWING_MAX_BLOCK_SEC);
  }
  return Math.max(
    trade.ts + SAME_SWING_COOLDOWN_SEC,
    Math.min(exactExit || Infinity, trade.ts + SAME_SWING_MAX_BLOCK_SEC)
  );
}

/**
 * v5 C 批（50%）触发校验：必须由 1H 自身走出 M顶/次高LH（做空）或 W底/次低HL（做多），
 * 且第二顶/底（右肩，时间不早于 entryTs - 6h）收盘穿过 1H EMA21；第一个单顶破 1H EMA21 不触发。
 * 固定截取 closeTs 之前最近 160 根已收盘 1H K 线，确保严格因果与冷/热扫描完全一致。
 */
export function is1hMTopCBatchTriggered(candles1h, closeTs, isLong, entryTs) {
  if (!Array.isArray(candles1h) || candles1h.length < 36) return false;
  let lo = 0;
  let hi = candles1h.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles1h[mid].time + 3600 <= closeTs) lo = mid + 1;
    else hi = mid;
  }
  if (lo < 36) return false;
  const slice1 = candles1h.slice(Math.max(0, lo - 160), lo);
  const e1 = calcEMA(slice1, 21);
  if (e1.length < 3) return false;
  const eMap = new Map(e1.map((x) => [x.time, x.value]));
  const n = slice1.length;
  const side = isLong ? 'LONG' : 'SHORT';

  // 快速等价预判：最近 2 根已收盘 1H 必须有同向穿越 1H EMA21（匹配 detect15mPattern 的 barsAgo <= 1）
  let recentCrossSide = null;
  for (let k = n - 1; k >= Math.max(1, n - 2); k -= 1) {
    const bCur = slice1[k];
    const bPrev = slice1[k - 1];
    const ec = eMap.get(bCur.time);
    const ep = eMap.get(bPrev.time);
    if (ec == null || ep == null) continue;
    if (bPrev.close < ep && bCur.close >= ec) { recentCrossSide = 'LONG'; break; }
    if (bPrev.close > ep && bCur.close <= ec) { recentCrossSide = 'SHORT'; break; }
  }
  if (recentCrossSide !== side) return false;

  const tf1 = analyzeSingleTimeframe(slice1, '1h');
  const p1 = tf1?.pattern1h;
  if (!p1 || !p1.emaCross || p1.emaCross.side !== side || p1.emaCross.barsAgo > 1) return false;
  const pat1 = isLong ? (p1.doubleBottom || p1.bullRetest) : (p1.doubleTop || p1.bearRetest);
  if (!pat1) return false;
  const p2 = isLong ? pat1.l2 : pat1.h2;
  if (!p2 || p2.time < entryTs - 6 * 3600) return false;
  return true;
}

/**
 * v10 规则评估器（收窄真实触达范围 + 方案 A + 0.2% 观察轨保留真实触达互换）：
 * - 4H 大级别真硬位（detectMajor4hLevels 最多 6 条水平线 + 补空位清晰单次大前高/大前低 + 600 根预热 EMA200；不认孤立 EMA21）
 * - 单次大前高/大前低仅限正式单（防 0.2% 观察轨盲接飞刀）；支阻互换：正式单仅限 4H 顺势，0.2% 观察轨允许记录真实触达互换
 * - 真实触达关键位校验（v10 收窄）：W/M 最深极点对齐画线中心价，未触达 ≤ 0.35%、刺破收回 ≤ 0.65%，且右脚 ② 距画线 ≤ 0.80%，杜绝悬空抬脚追单与深破废位
 * - 4H 同一关键位全轨共享锁：未触及另一个 4H 水平关键位前只开单一次
 * - 15m EMA21 同侧真三点 W底/M顶 + A25 / B25 / C50(1H二破21) + 固定 1.5R/2.0R
 * 严格因果：只读取 an（由 higherTfAsOf 还原）与已收盘 K 线。
 */
export function evaluateV2Candidate(an, s4, s1, s15, closeTs, symbol, options = {}) {
  const allowFormal = options.allowFormal !== false;
  const allowProbe = options.allowProbe !== false;
  if (!allowFormal && !allowProbe) return null;

  const tf4 = an?.tf?.['4h'];
  const tf1 = an?.tf?.['1h'];
  const tf15 = an?.tf?.['15m'];
  if (!tf4 || !tf1 || !tf15 || !tf15.pattern15m) return null;

  const cur = s15[s15.length - 1];
  const entry = cur.close;
  const p15 = tf15.pattern15m;
  const recent15 = s15.slice(-16);
  const peakHigh15 = Math.max(...recent15.map((b) => b.high));
  const peakLow15 = Math.min(...recent15.map((b) => b.low));
  const closed4All = s4.filter((b) => b.time + 14400 <= closeTs);
  const closed4h6 = closed4All.slice(-6);
  const high4_6 = closed4h6.length ? Math.max(...closed4h6.map((b) => b.high)) : peakHigh15;
  const low4_6 = closed4h6.length ? Math.min(...closed4h6.map((b) => b.low)) : peakLow15;
  const osc15ByTime = new Map((tf15.osc || []).map((x) => [x.time, x]));
  const ema15ByTime = new Map((tf15.ema21 || []).map((x) => [x.time, x.value]));

  // 自适应 4H 同位锁带宽（基于近 60 根已收盘 4H 振幅中位数，完全因果）
  const closed4Win60 = closed4All.slice(-60);
  const ranges4 = closed4Win60.map((b) => (b.high - b.low) / b.close).sort((a, b) => a - b);
  const medRange4 = ranges4[Math.floor(ranges4.length / 2)] || 0.012;
  const sameZoneTol = Math.max(0.018, Math.min(0.032, medRange4 * 1.4));
  const minUnlockSep = Math.max(0.024, Math.min(0.050, medRange4 * 2.0));
  const lockedLevel = options.lockedLevel || null;

  // 使用统一的 4H 大级别真硬位（生产默认 v10 不变；隔离对照回测可显式传入 levelMode: 'stable' | 'tiered'）
  const major4 = typeof options.resolveLevels === 'function'
    ? options.resolveLevels(s4, closeTs, symbol)
    : options.levelMode === 'tiered'
      ? detectTiered4hLevels(s4, closeTs, symbol).formalLevels
      : options.levelMode === 'stable'
        ? detectStableMajor4hLevels(s4, closeTs, symbol)
        : detectMajor4hLevels(s4, closeTs, symbol);

  const candidates = [];
  for (const side of ['SHORT', 'LONG']) {
    const isLong = side === 'LONG';
    // 顺势必须「现价」与「4H EMA21」同在 4H EMA200 同侧（避免空头反抽刺破 EMA200 被误判成多头顺势）
    const emaAligned = Number.isFinite(tf4.lastEma21) && Number.isFinite(tf4.lastEma200)
      && (isLong ? tf4.lastEma21 >= tf4.lastEma200 : tf4.lastEma21 <= tf4.lastEma200);
    const isTrend = (isLong ? Boolean(tf4.aboveEma200) : !tf4.aboveEma200) && emaAligned;

    // 1) 15m 必须走出真正的「EMA21 同侧 W底（做多）」或「EMA21 同侧 M顶（做空）」（顺势/逆势统一严格要求三点折线 ①→颈线→②，不认横盘毛刺）+ A 批破 EMA21
    const pat = isLong ? p15.doubleBottom : p15.doubleTop;
    if (!pat) continue;
    const pt1 = isLong ? pat.l1 : pat.h1;
    const midPt = isLong ? pat.peak : pat.trough;
    const pt2 = isLong ? pat.l2 : pat.h2;
    if (!pt1 || !midPt || !pt2) continue;
    const patSpan = pt2.index - pt1.index + 1;
    if (patSpan < 4 || patSpan > 24) continue;
    // 右脚 ② 形成后须在 6 根 15m（1.5h）内及时突破/跌破 EMA21，排除右脚后长期横盘拖沓
    if (s15.length - 1 - pt2.index > 6) continue;
    const barPt1 = s15[pt1.index];
    const barPt2 = s15[pt2.index];
    const ePt1 = ema15ByTime.get(pt1.time);
    const ePt2 = ema15ByTime.get(pt2.time);
    if (!barPt1 || !barPt2 || !Number.isFinite(ePt1) || !Number.isFinite(ePt2)) continue;
    const peaksOnSide = isLong
      ? (barPt1.close <= ePt1 && barPt2.close <= ePt2)
      : (barPt1.close >= ePt1 && barPt2.close >= ePt2);
    if (!peaksOnSide) continue;
    let exceededMidBand = false;
    for (let k = pt1.index; k <= pt2.index; k += 1) {
      const bMid = s15[k];
      const eMid = ema15ByTime.get(bMid.time);
      if (!Number.isFinite(eMid)) continue;
      if (isLong ? (bMid.high > eMid * 1.01) : (bMid.low < eMid * 0.99)) {
        exceededMidBand = true;
        break;
      }
    }
    if (exceededMidBand) continue;

    const aCross = p15.emaCross;
    if (!aCross || aCross.side !== side || aCross.barsAgo > 1) continue;
    const lastOsc15 = tf15.lastOsc?.value ?? 0;
    if (isLong ? lastOsc15 >= 28 : lastOsc15 <= -28) continue;

    // 2) 先判定正式单 vs 逆势 0.2% 观察轨，再按角色过滤 4H 关键位
    const recentOsc4 = (tf4.osc || []).slice(-6);
    const minRsi4 = recentOsc4.length ? Math.min(...recentOsc4.map((x) => x.rsi ?? 50)) : 50;
    const maxRsi4 = recentOsc4.length ? Math.max(...recentOsc4.map((x) => x.rsi ?? 50)) : 50;
    const ob4 = isLong
      ? (tf4.minOscRecent <= -28 || minRsi4 <= 38)
      : (tf4.maxOscRecent >= 28 || maxRsi4 >= 62);

    const r1 = osc15ByTime.get(pt1.time)?.rsi ?? null;
    const r2 = osc15ByTime.get(pt2.time)?.rsi ?? null;
    const rsi15Strong = (r1 != null && r2 != null)
      ? (isLong ? (r1 <= 31 && r2 - r1 >= 5) : (r1 >= 67 && r1 - r2 >= 5))
      : Boolean(isLong ? p15.bullDivergence : p15.bearDivergence);
    const rsiDesc = (r1 != null && r2 != null) ? `${Math.round(r1)}→${Math.round(r2)}` : '';

    const counterDualOk = ob4 && rsi15Strong;
    const isCounterProbe = !isTrend && !counterDualOk;
    if (isCounterProbe && !allowProbe) continue;
    if (!isCounterProbe && !allowFormal) continue;

    // 3) 4H 大级别硬位置（方案 A + 0.2% 观察轨保留真实触达互换）：
    //    - 单次大前高/大前低仅限正式单，避免 0.2% 观察轨盲接单次飞刀
    //    - 中间「支阻互换」：正式单仅限 4H 顺势可做；逆势正式单只认前高/前低/箱体沿/EMA200；0.2% 观察轨允许记录真实触达互换
    const patExt = isLong ? Math.min(pt1.price, pt2.price) : Math.max(pt1.price, pt2.price);
    const allowFlipHere = isTrend || isCounterProbe;
    const hardLevels = [];
    for (const lv of major4) {
      if (lv.tier === 'B' || lv.observationOnly || lv.canEnterFormal === false) continue;
      if (!lv.hasMatureTouch) continue;
      if (lv.isSinglePivot && isCounterProbe) continue;
      if (lv.isFlip && !allowFlipHere) continue;
      if (isLong) {
        if (lv.lowCount >= 1) {
          hardLevels.push(lv);
        } else if (lv.highCount >= 1 && entry >= lv.price * 1.001 && allowFlipHere) {
          hardLevels.push({ ...lv, isFlip: true, kind: '支阻互换', label: `4H 支阻互换 ${formatCryptoPrice(lv.price, symbol)}` });
        }
      } else {
        if (lv.highCount >= 1) {
          hardLevels.push(lv);
        } else if (lv.lowCount >= 1 && entry <= lv.price * 0.999 && allowFlipHere) {
          hardLevels.push({ ...lv, isFlip: true, kind: '支阻互换', label: `4H 支阻互换 ${formatCryptoPrice(lv.price, symbol)}` });
        }
      }
    }
    if (Number.isFinite(tf4.lastEma200)) {
      hardLevels.push({ kind: 'EMA200', isFlip: false, label: `4H EMA200 ${formatCryptoPrice(tf4.lastEma200, symbol)}`, price: tf4.lastEma200 });
    }

    // 真实触达校验（v10 收窄）：W/M 最深极点 patExt 未触达 ≤ 0.35%、刺破收回 ≤ 0.65%，且第二脚（右脚 ②）距画线 ≤ 0.80%（杜绝抬脚悬空追单）
    let matched = null;
    for (const lv of hardLevels) {
      const shortfall = isLong ? (patExt - lv.price) / lv.price : (lv.price - patExt) / lv.price;
      const pierce = Math.max(0, -shortfall);
      const p2Shortfall = isLong ? (pt2.price - lv.price) / lv.price : (lv.price - pt2.price) / lv.price;
      const dist = Math.abs(patExt - lv.price) / lv.price;
      const rightSide = isLong ? entry >= lv.price * 0.995 : entry <= lv.price * 1.005;
      if (shortfall <= 0.0035 && pierce <= 0.0065 && p2Shortfall <= 0.008 && rightSide && (!matched || dist < matched.dist)) {
        matched = { ...lv, dist, shortfall, p2Shortfall };
      }
    }
    if (!matched) continue;

    // 4H 同一关键位未去过别的关键位前只开单一次（全轨共享锁）
    if (lockedLevel && Math.abs(matched.price - lockedLevel.price) / lockedLevel.price <= sameZoneTol) {
      continue;
    }

    const missingReason = !isCounterProbe
      ? ''
      : (!ob4 && !rsi15Strong ? '缺4H极值+15m背离' : (!ob4 ? '缺4H极值' : '缺15m背离'));

    const hitEma200Overlap = matched.kind !== 'EMA200' && Number.isFinite(tf4.lastEma200) && Math.abs(patExt - tf4.lastEma200) / tf4.lastEma200 <= 0.012;
    const hitEma21Overlap = Number.isFinite(tf4.lastEma21) && Math.abs(patExt - tf4.lastEma21) / tf4.lastEma21 <= 0.008;
    const wick4 = (tf4.wicks || []).find((w) => w.barsAgo <= 4 && w.side === (isLong ? 'BULL' : 'BEAR'));
    const res4Hit = hitEma200Overlap || hitEma21Overlap || ob4 || Boolean(wick4);

    // 4) 止损（近 6 根已收盘 4H 极值与 15m W/M 极点取更外侧 + 0.3%）、结构空间校验（T2 ≥ 1.6R）与固定盈亏比止盈（1.5R 减半推保本 / 2.0R 全平）
    const sl = isLong ? Math.min(low4_6, peakLow15, patExt) * 0.997 : Math.max(high4_6, peakHigh15, patExt) * 1.003;
    const risk = Math.abs(entry - sl);
    const riskPct = (risk / entry) * 100;
    if (!(riskPct >= 0.4 && riskPct <= 6.5)) continue;

    const basePlan = an.evalBySide?.[side]?.plan;
    if (!basePlan) continue;
    const structRr2 = ((basePlan.target2 - entry) * (isLong ? 1 : -1)) / risk;
    if (!(structRr2 >= 1.6)) continue;

    const t1 = isLong ? entry + 1.5 * risk : entry - 1.5 * risk;
    const t2 = isLong ? entry + 2.0 * risk : entry - 2.0 * risk;
    const rr1 = 1.5;
    const rr2 = 2.0;

    // 5) 清晰度分档（顺势清晰 A 级 1.0% / 顺势普通 B 级 0.5% / 逆势双满足 0.5% / 逆势试探 0.2%）
    const ob15 = isLong ? tf15.minOscRecent <= -28 : tf15.maxOscRecent >= 28;
    const clarityHits = (rsi15Strong ? 1 : 0) + (ob4 || ob15 ? 1 : 0) + (res4Hit ? 1 : 0);
    const isGradeA = isTrend && clarityHits >= 2;
    const riskAcctPct = isGradeA ? 1.0 : (isCounterProbe ? 0.2 : 0.5);
    const sizingTag = isGradeA
      ? 'A级 1.0%'
      : (isTrend ? 'B级 0.5%' : (counterDualOk ? '逆势 0.5%' : '逆势 0.2%'));

    // 1H 双顶/双底（保留）与 C 批初始状态（需 1H M顶/W底右肩收破 1H EMA21，第一顶破 21 不进）
    const h1Pat = isLong ? tf1.pattern1h?.doubleBottom : tf1.pattern1h?.doubleTop;
    const closed1h = s1.filter((b) => b.time + 3600 <= closeTs);
    const e1Arr = closed1h.length >= 21 ? calcEMA(closed1h, 21) : [];
    const lastE1 = e1Arr.length ? e1Arr[e1Arr.length - 1].value : tf1.lastEma21;
    const cAlready = is1hMTopCBatchTriggered(s1, closeTs, isLong, cur.time);
    const neckPrice = Number.isFinite(pat.neckline) ? pat.neckline : midPt.price;
    const bAlready = Boolean(neckPrice != null && (isLong ? entry > neckPrice : entry < neckPrice));

    const pattern15m = {
      kind: isLong ? 'W底' : 'M顶',
      p1: { time: pt1.time, price: Number(pt1.price.toFixed(4)) },
      mid: { time: midPt.time, price: Number(midPt.price.toFixed(4)) },
      p2: { time: pt2.time, price: Number(pt2.price.toFixed(4)) },
    };

    const score = (isGradeA ? 10 : isTrend ? 6 : counterDualOk ? 3 : 1) + clarityHits + (h1Pat ? 1 : 0);
    candidates.push({
      side, isLong, isTrend, isCounterProbe, missingReason, matched, ob4, wick4, hitEma200Overlap, hitEma21Overlap,
      pat, patName: isLong ? 'W底' : 'M顶', pattern15m, minUnlockSep,
      rsi15Strong, rsiDesc, h1Pat: Boolean(h1Pat), lastE1, cAlready, bAlready, neckPrice,
      entry, sl, t1, t2, t1Label: '固定 1.5R 减半保本', t2Label: '固定 2.0R 全平',
      riskPct, rr1, rr2, riskAcctPct, sizingTag, clarityHits, score, ob15, structRr2,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

/**
 * 实时多周期前向自动扫描器（v9：4H 大前高/大前低补位 + 真实触达校验 + 同位共享锁 + 顺势互换 / 0.2% 观察轨）
 * 不重绘的三个前提（改动时务必保留，见 check-trades.mjs）：
 *   1) 每根已收盘的 15m 依次判断，且只用已收盘的 15m；
 *   2) 高周期用 higherTfAsOf 还原，不看未来；
 *   3) 每次判断都用固定长度的 15m 窗口，不随数据起点变化。
 */
export function scanLiveForwardTrades(timeframes = {}, symbol = '', options = {}) {
  const c4 = timeframes['4h'] || [];
  const c1 = timeframes['1h'] || [];
  const c15 = timeframes['15m'] || [];
  if (c4.length < 210 || c1.length < 40 || c15.length < 85) return [];

  const includeCounterProbe = options.includeCounterProbe !== false;
  const afterTs = Number(options.afterTs || 0);
  const probeAfterTs = Number(options.probeAfterTs ?? afterTs);
  const existingKeys = new Set(options.existingKeys || []);
  const startIdNum = Number(options.startIdNum || 1);
  const startProbeIdNum = Number(options.startProbeIdNum || 1);
  const probeIdPrefix = String(options.probeIdPrefix || 'NP');
  const idPrefix = String(options.idPrefix || 'N');

  const nowSec = Number(options.nowSec) || Math.floor(Date.now() / 1000);
  const c15Win = options.fullHistory ? c15 : c15.slice(-900);
  const found = [];
  let blockUntilTs = afterTs;
  let probeBlockUntilTs = probeAfterTs;
  let seq = startIdNum;
  let probeSeq = startProbeIdNum;

  // 4H 同一关键位共享锁：价格实际触及另一个不同的 4H 水平关键位后才自动解锁（只读已收盘 4H，冷扫与增量扫 100% 等价）
  let lockedLevel = options.initialLock && Number.isFinite(options.initialLock.price)
    ? {
      ts: Number(options.initialLock.ts || 0),
      price: Number(options.initialLock.price),
      minUnlockSep: Number(options.initialLock.minUnlockSep) || 0.024,
    }
    : null;

  const levelMode = options.levelMode === 'tiered' ? 'tiered' : (options.levelMode === 'stable' ? 'stable' : 'v10');
  const tieredHist = levelMode === 'tiered' ? buildTiered4hHistory(c4, nowSec, symbol, options) : null;
  const tieredCloseKeys = tieredHist ? [...tieredHist.byCloseTs.keys()].sort((a, b) => a - b) : null;
  const shadowLevelCache = levelMode === 'stable' ? new Map() : null;
  const resolveLevelsAt = (bars4, ts) => {
    if (levelMode === 'v10') return detectMajor4hLevels(bars4, ts, symbol);
    const key = Math.floor(ts / 14400) * 14400;
    if (levelMode === 'tiered' && tieredHist) {
      if (tieredHist.byCloseTs.has(key)) return tieredHist.byCloseTs.get(key).formalLevels;
      let lo = 0;
      let hi = tieredCloseKeys.length - 1;
      let best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (tieredCloseKeys[mid] <= key) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return best >= 0 ? tieredHist.byCloseTs.get(tieredCloseKeys[best]).formalLevels : [];
    }
    if (!shadowLevelCache.has(key)) {
      shadowLevelCache.set(key, detectStableMajor4hLevels(bars4, key, symbol));
    }
    return shadowLevelCache.get(key);
  };

  const tryUnlockOnBar = (bar, closeTs) => {
    if (!lockedLevel || bar.time <= lockedLevel.ts) return;
    const sep = lockedLevel.minUnlockSep;
    if (Math.abs(bar.high - lockedLevel.price) / lockedLevel.price < sep
      && Math.abs(bar.low - lockedLevel.price) / lockedLevel.price < sep) {
      return;
    }
    const major4Cur = resolveLevelsAt(c4, closeTs);
    for (const lv of major4Cur) {
      if (Math.abs(lv.price - lockedLevel.price) / lockedLevel.price < sep) continue;
      if (bar.low <= lv.price * 1.004 && bar.high >= lv.price * 0.996) {
        lockedLevel = null;
        return;
      }
    }
  };

  if (lockedLevel) {
    for (let pre = 0; pre < Math.min(SCAN_WINDOW_15M - 1, c15Win.length); pre += 1) {
      const preBar = c15Win[pre];
      const preCloseTs = preBar.time + BAR_15M;
      if (preCloseTs > nowSec) break;
      tryUnlockOnBar(preBar, preCloseTs);
      if (!lockedLevel) break;
    }
  }

  for (let idx = SCAN_WINDOW_15M - 1; idx < c15Win.length; idx += 1) {
    const curBar = c15Win[idx];
    const curTs = curBar.time;
    const closeTs = curTs + BAR_15M;
    if (closeTs > nowSec) continue;
    tryUnlockOnBar(curBar, closeTs);

    const allowFormal = curTs > blockUntilTs;
    const allowProbe = includeCounterProbe && curTs > probeBlockUntilTs;
    if (!allowFormal && !allowProbe) continue;

    const s15 = c15Win.slice(idx + 1 - SCAN_WINDOW_15M, idx + 1);
    // 严格等价的因果剪枝：A 批要求近 1 根 15m 收盘穿过 15m EMA21，未穿过时直接跳过高周期重算
    const e15Quick = calcEMA(s15, 21);
    const e15Map = new Map(e15Quick.map((x) => [x.time, x.value]));
    let hasRecentEmaCross = false;
    for (let k = s15.length - 1; k >= Math.max(1, s15.length - 2); k -= 1) {
      const bCur = s15[k];
      const bPrev = s15[k - 1];
      const ec = e15Map.get(bCur.time);
      const ep = e15Map.get(bPrev.time);
      if (ec != null && ep != null && ((bPrev.close < ep && bCur.close >= ec) || (bPrev.close > ep && bCur.close <= ec))) {
        hasRecentEmaCross = true;
        break;
      }
    }
    if (!hasRecentEmaCross) continue;

    const s1 = higherTfAsOf(c1, 3600, closeTs, s15);
    const s4 = higherTfAsOf(c4, 14400, closeTs, s15);
    if (s4.length < 208 || s1.length < 36) continue;

    const an = analyzeMultiTimeframe({ '4h': s4, '1h': s1, '15m': s15 }, symbol, { skipChart: true });
    const cand = evaluateV2Candidate(an, s4, s1, s15, closeTs, symbol, {
      allowFormal,
      allowProbe,
      lockedLevel,
      levelMode,
      resolveLevels: levelMode !== 'v10' ? resolveLevelsAt : undefined,
    });
    if (!cand) continue;

    const bar4hTime = Math.floor(curTs / 14400) * 14400;
    const formalKey = `${symbol}:${bar4hTime}:${cand.side}`;
    const dedupKey = cand.isCounterProbe ? `${formalKey}:P` : formalKey;
    if (existingKeys.has(dedupKey) || (cand.isCounterProbe && existingKeys.has(formalKey))) {
      if (cand.isCounterProbe) {
        probeBlockUntilTs = Math.max(probeBlockUntilTs, curTs + SAME_SWING_COOLDOWN_SEC);
      } else {
        blockUntilTs = Math.max(blockUntilTs, curTs + SAME_SWING_COOLDOWN_SEC);
      }
      continue;
    }

    const dtStr = formatUtc8Datetime(curTs);
    const initTranches = [];
    if (cand.bAlready) {
      initTranches.push({ tag: 'AB', w: 0.50, ts: curTs, dt: dtStr, entry: Number(cand.entry.toFixed(4)), r: 0, res: '持仓中', closed: false, hitT1: false });
    } else {
      initTranches.push({ tag: 'A', w: 0.25, ts: curTs, dt: dtStr, entry: Number(cand.entry.toFixed(4)), r: 0, res: '持仓中', closed: false, hitT1: false });
    }
    if (cand.cAlready) {
      initTranches.push({ tag: 'C', w: 0.50, ts: curTs, dt: dtStr, entry: Number(cand.entry.toFixed(4)), r: 0, res: '持仓中', closed: false, hitT1: false });
    }

    const sig4 = [cand.isTrend ? '顺势' : (cand.isCounterProbe ? '逆势试探(0.2%)' : '逆势')];
    if (cand.missingReason) sig4.push(cand.missingReason);
    if (cand.hitEma200Overlap) sig4.push('叠EMA200');
    if (cand.hitEma21Overlap) sig4.push('叠EMA21');
    if (cand.ob4) sig4.push(cand.isLong ? '超卖' : '超买');
    if (cand.wick4) sig4.push(cand.isLong ? `长下影 ${cand.wick4.wickRatio}%` : `长上影 ${cand.wick4.wickRatio}%`);

    const sig1 = [cand.cAlready ? `C批 ${dtStr.slice(11)} 1H二破21` : 'C批待1H二破21'];
    if (cand.h1Pat) sig1.push(cand.isLong ? '1H双底' : '1H双顶');

    const sig15 = [cand.patName];
    if (cand.rsiDesc) sig15.push(cand.rsi15Strong ? `背离 ${cand.rsiDesc}` : `RSI ${cand.rsiDesc}`);
    sig15.push(cand.bAlready ? 'AB触发' : 'A触发');

    const sideBuffs = (cand.side === 'SHORT' ? an.shortBuffs : an.longBuffs) || [];
    const hitBuffCount = sideBuffs.filter((b) => b.hit).length;

    const tradeId = cand.isCounterProbe
      ? `${probeIdPrefix}${String(probeSeq).padStart(2, '0')}`
      : `${idPrefix}${String(seq).padStart(2, '0')}`;

    const rawTrade = {
      id: tradeId,
      symbol,
      source: options.source || 'LIVE',
      dedupKey,
      ts: curTs,
      bar4hTime,
      dt: dtStr,
      side: cand.side,
      regime: cand.isTrend ? '4H 顺势' : (cand.isCounterProbe ? '4H 逆势试探' : '4H 逆势'),
      isCounterProbe: cand.isCounterProbe || undefined,
      missingReason: cand.missingReason || undefined,
      combo: `${initTranches.map((tr) => tr.tag).join('+')} 分批`,
      riskAcctPct: cand.riskAcctPct,
      sizingTag: cand.sizingTag,
      keyLevelLabel: cand.matched.label,
      keyLevelPrice: cand.matched.price,
      levelUnlockSep: Number(cand.minUnlockSep.toFixed(4)),
      neckPrice: cand.neckPrice,
      pattern15m: cand.pattern15m,
      signals: [...sig4, ...sig1, ...sig15],
      tfTable: [
        { tf: '4H', pos: cand.matched.label, sig: sig4.join(' · ') },
        { tf: '1H', pos: Number.isFinite(cand.lastE1) ? `EMA21 ${formatCryptoPrice(cand.lastE1, symbol)}` : 'EMA21', sig: sig1.join(' · ') },
        { tf: '15m', pos: cand.neckPrice ? `颈线 ${formatCryptoPrice(cand.neckPrice, symbol)}` : 'EMA21', sig: sig15.join(' · ') },
      ],
      tranches: initTranches,
      buffScore: hitBuffCount,
      buffTotal: 7,
      buffs: sideBuffs.map((b) => ({
        tf: b.tf,
        name: String(b.short || b.title).replace(new RegExp(`^${b.tf}\\s*`, 'i'), ''),
        hit: Boolean(b.hit),
        detail: b.detail,
      })),
      entry: Number(cand.entry.toFixed(4)),
      sl: Number(cand.sl.toFixed(4)),
      t1: Number(cand.t1.toFixed(4)),
      t1Label: cand.t1Label,
      t2: Number(cand.t2.toFixed(4)),
      t2Label: cand.t2Label,
      riskPct: Number(cand.riskPct.toFixed(2)),
      rr1: Number(cand.rr1.toFixed(2)),
      rr2: Number(cand.rr2.toFixed(2)),
      note: cand.isCounterProbe
        ? `逆势试探 0.2%（${cand.missingReason}，独立观察轨道）· ${cand.matched.label} · 15m EMA21同侧${cand.patName} A批触发，按 A25/B25/C50(1H二破21) 分批，T1(${cand.t1Label}) 减半推保本，T2(${cand.t2Label}) 全平。`
        : `${cand.sizingTag} · ${cand.matched.label} · 15m EMA21同侧${cand.patName} A批触发，按 A25/B25/C50(1H二破21) 分批，T1(${cand.t1Label}) 减半推保本，T2(${cand.t2Label}) 全平。`,
    };

    const simulated = simulateTradeOutcome(rawTrade, c4, c15, { archive: options.archive, candles1h: c1, nowSec });
    found.push(simulated);
    existingKeys.add(dedupKey);

    // 同一波段不重复堆单 + 锁定当前 4H 关键位直至触及另一 4H 水平关键位
    if (cand.isCounterProbe) {
      probeSeq += 1;
      probeBlockUntilTs = swingBlockUntil(simulated);
    } else {
      seq += 1;
      blockUntilTs = swingBlockUntil(simulated);
    }
    lockedLevel = {
      ts: curTs,
      price: cand.matched.price,
      minUnlockSep: cand.minUnlockSep,
    };
  }

  return found;
}

/** 统一按 1,000U 基准统计开单绩效（1.0%=10U / 0.5%=5U / 0.2%=2U） */
export function computeTradeStats(trades = []) {
  let closed = 0;
  let open = 0;
  let wins = 0;
  let losses = 0;
  let totalPnlU = 0;
  let grossWinU = 0;
  let grossLossU = 0;
  let archiveCount = 0;
  let liveCount = 0;
  let probeCount = 0;

  for (const t of trades || []) {
    const riskPct = Number(t?.riskAcctPct);
    const unitU = Number.isFinite(riskPct) && riskPct > 0 ? 10 * riskPct : 5;
    const pnlU = (Number(t?.realizedR) || 0) * unitU;
    totalPnlU += pnlU;
    if (t?.source === 'LIVE') liveCount += 1;
    else archiveCount += 1;
    if (t?.isCounterProbe || riskPct <= 0.25) probeCount += 1;
    if (t?.status === 'OPEN' || t?.status === 'OPEN_T1') {
      open += 1;
    } else {
      closed += 1;
      if (t.realizedR > 0) wins += 1;
      else losses += 1;
      if (pnlU > 0) grossWinU += pnlU;
      else grossLossU += Math.abs(pnlU);
    }
  }

  return {
    total: (trades || []).length,
    closed,
    open,
    wins,
    losses,
    winRatePct: closed ? Number(((wins / closed) * 100).toFixed(1)) : 0,
    totalPnlU: Number(totalPnlU.toFixed(1)),
    profitFactor: grossLossU > 0 ? Number((grossWinU / grossLossU).toFixed(2)) : (grossWinU > 0 ? 99 : 0),
    archiveCount,
    liveCount,
    probeCount,
  };
}

/**
 * 合并「已验证历史复盘归档 + 已存档实时记录 + 最新 K 线前向扫描」
 * 输出可直接渲染在 4H/1H/15m 主图上的完整开单记录列表及绩效统计
 * options.scan=false：只合并不扫描（页面使用服务器存档时）；options.archive：服务器存档模式
 */
export function buildSymbolTradeRecords(timeframes = {}, symbol = 'BTC', persistedLiveSignals = [], options = {}) {
  const c4 = timeframes['4h'] || [];
  const c1 = timeframes['1h'] || [];
  const c15 = timeframes['15m'] || [];
  if (!c4.length) {
    return {
      trades: [],
      newLiveSignals: [],
      liveTrades: [],
      stats: computeTradeStats([]),
    };
  }

  // 1) 历史归档：BTC 使用复盘归档（默认原归档；图表可传入新版优化归档）；其余 6 标的默认使用 10–12 月严格因果前向归档
  const rawArchive = Array.isArray(options.archiveTrades)
    ? options.archiveTrades
    : symbol === 'BTC'
      ? BTC_VERIFIED_ARCHIVE_TRADES
      : (CAUSAL_ARCHIVE_BY_SYMBOL[symbol] || []);
  const archive = rawArchive.map((t) => (t && t.source === 'CAUSAL' && !t.closed
    ? simulateTradeOutcome(t, c4, c15, { archive: options.archive, candles1h: c1, nowSec: options.nowSec })
    : t));

  // 2) 已存档的实时信号：已平仓的原样保留，未平仓的按最新 K 线续算
  const persistedForSym = (Array.isArray(persistedLiveSignals) ? persistedLiveSignals : [])
    .filter((t) => t && t.symbol === symbol)
    .map((t) => simulateTradeOutcome(t, c4, c15, { archive: options.archive, candles1h: c1, nowSec: options.nowSec }))
    .sort((a, b) => a.ts - b.ts);

  const existingKeys = new Set([
    ...archive.map((t) => t.dedupKey || `${symbol}:${t.bar4hTime}:${t.side}${t.isCounterProbe ? ':P' : ''}`),
    ...persistedForSym.map((t) => t.dedupKey || `${symbol}:${t.bar4hTime}:${t.side}${t.isCounterProbe ? ':P' : ''}`),
  ]);

  const cutoffFromArchive = symbol === 'BTC'
    ? BTC_ARCHIVE_CUTOFF_TS
    : (archive.length ? CAUSAL_ARCHIVE_CUTOFF_TS : 0);

  const formalPersisted = persistedForSym.filter((t) => !t.isCounterProbe);
  const probePersisted = persistedForSym.filter((t) => t.isCounterProbe);
  const persistedFormalBlockTs = formalPersisted.reduce((m, t) => Math.max(m, swingBlockUntil(t)), 0);
  const persistedProbeBlockTs = probePersisted.reduce((m, t) => Math.max(m, swingBlockUntil(t)), 0);
  const scanAfterTs = Math.max(cutoffFromArchive, persistedFormalBlockTs);
  const scanProbeAfterTs = Math.max(cutoffFromArchive, persistedProbeBlockTs);

  const maxFormalNum = formalPersisted.reduce((m, t) => Math.max(m, Number(String(t.id || '').replace(/\D/g, '')) || 0), 0);
  const maxProbeNum = probePersisted.reduce((m, t) => Math.max(m, Number(String(t.id || '').replace(/\D/g, '')) || 0), 0);
  const lastPersisted = persistedForSym.length ? persistedForSym[persistedForSym.length - 1] : null;
  const initialLock = lastPersisted && Number.isFinite(lastPersisted.keyLevelPrice)
    ? {
      ts: lastPersisted.ts,
      price: lastPersisted.keyLevelPrice,
      minUnlockSep: Number.isFinite(lastPersisted.levelUnlockSep) ? lastPersisted.levelUnlockSep : 0.024,
    }
    : null;

  // 3) 自动前向扫描最新生成的 K 线（v9：正式单与 0.2% 观察轨并行扫描，并共享 4H 同位锁）
  const newLiveSignals = options.scan === false ? [] : scanLiveForwardTrades(timeframes, symbol, {
    archive: options.archive,
    includeCounterProbe: options.includeCounterProbe !== false,
    afterTs: scanAfterTs,
    probeAfterTs: scanProbeAfterTs,
    existingKeys,
    initialLock,
    startIdNum: maxFormalNum + 1,
    startProbeIdNum: maxProbeNum + 1,
    nowSec: options.nowSec,
  });

  const allTrades = [...archive, ...persistedForSym, ...newLiveSignals]
    .sort((a, b) => a.ts - b.ts);

  return {
    trades: allTrades,
    newLiveSignals,
    liveTrades: [...persistedForSym, ...newLiveSignals].sort((a, b) => a.ts - b.ts),
    stats: computeTradeStats(allTrades),
  };
}



// 独立证据试算。极值无论跨几个周期只算一次，EMA 与影线属于同一组位置确认。
// 仅供复核。保持 v10 clarityHits、风险、持久化和通知路径不变。
export function compareBuffEvidence(c) {
  // v10 只排除补位的 isSinglePivot，箱体极值还可能通过主聚类产生单触点。
  const excludeProbe = Boolean(c.isCounterProbe && c.matched?.touchCount === 1);
  const divergence = Boolean(c.rsi15Strong);
  const extreme = Boolean(c.ob4 || c.ob15);
  const confluence = Boolean(c.hitEma200Overlap || c.hitEma21Overlap || c.wick4);
  const hits = [divergence, extreme, confluence].filter(Boolean).length;
  return {
    divergence, extreme, confluence, hits, excludeProbe,
    grade: excludeProbe ? '排除单触点' : c.isTrend ? (hits >= 2 ? 'A' : 'B') : (c.isCounterProbe ? '观察' : '逆势'),
  };
}

// 只读观察，不修改 v10 扫描或风险。使用未舍入的有向距离，负数为刺破。
export function levelZone(gap, reclaimed) {
  if (!Number.isFinite(gap) || !reclaimed || Math.abs(gap) > 0.0065 + 1e-12) return null;
  return gap > 0.0035 + 1e-12 ? 'WATCH' : 'TEST';
}

export function closedLevelZones(bars, pattern, levelsBefore) {
  const last = bars.at(-1);
  const zones = [];
  if (!last) return zones;
  for (const side of ['SHORT', 'LONG']) {
    const long = side === 'LONG';
    const pat = long ? pattern?.doubleBottom : pattern?.doubleTop;
    const left = long ? pat?.l1 : pat?.h1;
    const right = long ? pat?.l2 : pat?.h2;
    const recent = left && right && right.time <= last.time && last.time - right.time <= 6 * 900;
    const price = recent ? (long ? Math.min : Math.max)(left.price, right.price) : (long ? last.low : last.high);
    const levels = levelsBefore(recent ? left.time : last.time);
    for (const lv of levels) {
      if (!lv.hasMatureTouch || !(lv.price > 0)) continue;
      if (lv.role !== 'FLIP' && lv.role !== (long ? 'SUP' : 'RES')) continue;
      const gap = (long ? 1 : -1) * (price - lv.price) / lv.price;
      const zone = levelZone(gap, long ? last.close >= lv.price : last.close <= lv.price);
      if (!zone) continue;
      zones.push({ side, price, level: lv.price, kind: lv.kind, gap, zone,
        rightGap: recent ? (long ? 1 : -1) * (right.price - lv.price) / lv.price : null });
    }
  }
  return zones.sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap));
}

// 最近一根收盘时的技术条件，未应用账户已有持仓、冷却、同位锁或存档去重。
// 复用扫描器的 260 根窗口、历史截面和评估器，不能将此结果写入交易记录。
export function inspectClosedSetup(frames = {}, symbol = '', nowSec = Math.floor(Date.now() / 1000), options = {}) {
  const includeTiered = options?.includeTiered !== false;
  const closeTs = Math.floor(nowSec / BAR_15M) * BAR_15M;
  const s15 = (frames['15m'] || []).filter((b) => b.time + BAR_15M <= closeTs).slice(-SCAN_WINDOW_15M);
  const unavailable = (reason) => ({ closeTs, reason, candidate: null, comparison: null });
  if (s15.length < SCAN_WINDOW_15M) return unavailable('15m 历史不足');
  const contiguous = (bars, step, end) => bars.every((b, i) =>
    b.time === end - (bars.length - i) * step &&
    [b.open, b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0)
  );
  if (!contiguous(s15, BAR_15M, closeTs)) return unavailable('15m 缺线或尚未更新');
  const s4 = higherTfAsOf(frames['4h'] || [], 14400, closeTs, s15);
  const s1 = higherTfAsOf(frames['1h'] || [], 3600, closeTs, s15);
  if (s4.length < 210 || s1.length < 40) return unavailable('高周期历史不足');
  if (!contiguous(s4, 14400, Math.ceil(closeTs / 14400) * 14400)
      || !contiguous(s1, 3600, Math.ceil(closeTs / 3600) * 3600)) {
    return unavailable('高周期缺线或尚未更新');
  }
  const an = analyzeMultiTimeframe({ '4h': s4, '1h': s1, '15m': s15 }, symbol, { skipChart: true });
  const candidate = evaluateV2Candidate(an, s4, s1, s15, closeTs, symbol);
  const closed1 = s1.filter((b) => b.time + 3600 <= closeTs);
  const levels = detectMajor4hLevels(s4, closeTs, symbol);
  const stableLevels = detectStableMajor4hLevels(s4, closeTs, symbol);
  const zones = closedLevelZones(s15, an.tf['15m'].pattern15m, (ts) => detectMajor4hLevels(s4, ts, symbol));
  const stableZones = closedLevelZones(s15, an.tf['15m'].pattern15m, (ts) => detectStableMajor4hLevels(s4, ts, symbol));
  const stableCandidate = evaluateV2Candidate(an, s4, s1, s15, closeTs, symbol, { levelMode: 'stable' });

  let tiered = null;
  let tieredZones = [];
  let tieredCandidate = null;
  let tieredComparison = null;
  if (includeTiered) {
    const tieredHist = buildTiered4hHistory(s4, closeTs, symbol);
    const tieredKeys = [...tieredHist.byCloseTs.keys()].sort((a, b) => a - b);
    const lookupTieredFormal = (ts) => {
      const key = Math.floor(ts / 14400) * 14400;
      if (tieredHist.byCloseTs.has(key)) return tieredHist.byCloseTs.get(key).formalLevels;
      let lo = 0;
      let hi = tieredKeys.length - 1;
      let best = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (tieredKeys[mid] <= key) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return best >= 0 ? tieredHist.byCloseTs.get(tieredKeys[best]).formalLevels : [];
    };
    tiered = tieredHist.latest;
    tieredZones = closedLevelZones(s15, an.tf['15m'].pattern15m, lookupTieredFormal);
    tieredCandidate = evaluateV2Candidate(an, s4, s1, s15, closeTs, symbol, {
      levelMode: 'tiered',
      resolveLevels: (_bars4, ts) => lookupTieredFormal(ts),
    });
    tieredComparison = compareTiered4hLevels(levels, tiered);
  }
  return {
    closeTs, candidate, comparison: candidate ? compareBuffEvidence(candidate) : null,
    tf4: an.tf['4h'], tf1: analyzeSingleTimeframe(closed1, '1h'), tf15: an.tf['15m'],
    zones,
    levels,
    stableLevels,
    stableZones,
    stableCandidate,
    levelComparison: compareMajor4hLevelSets(levels, stableLevels),
    tiered,
    tieredZones,
    tieredCandidate,
    tieredComparison,
  };
}
