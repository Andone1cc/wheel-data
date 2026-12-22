/* ═══════════════════════════════════════════════════════
 * 虚拟币 & 贵金属多周期技术分析与「叠 Buff」交易引擎
 * 核心方法论：4H 定位置/极值/影线 · 1H 右侧结构/空间 · 15m 双底/双顶上21优化盈亏比
 * ═══════════════════════════════════════════════════════ */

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

export function formatCryptoPrice(price, symbol = '') {
  const n = Number(price);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (symbol === 'BTC' || abs >= 10000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (abs >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (abs >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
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
  if (!Array.isArray(candles) || candles.length < 25) return [];
  const radius = tfKey === '4h' ? 3 : 4;
  const raw = detectSwings(candles, radius, radius);
  const combined = [
    ...raw.highs.map((h) => ({ ...h, type: 'H' })),
    ...raw.lows.map((l) => ({ ...l, type: 'L' })),
  ].sort((a, b) => a.index - b.index || (a.type === 'H' ? -1 : 1));

  if (!combined.length) return [];

  // 自适应最小波动幅度（基于近期 K 线平均振幅），同时兼容 BTC/ETH/HYPE 与低波黄金白银
  const sample = candles.slice(-120);
  const avgRangePct = sample.reduce((s, c) => s + (c.close > 0 ? (c.high - c.low) / c.close : 0), 0) / Math.max(1, sample.length);
  const minSwingPct = Math.max(0.0022, avgRangePct * 1.45);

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
    if (pt.index - last.index < 3) continue;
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
 * 15m 双底（二测前低不破 + 上 21 均线）/ 双顶（二测前高不过 + 破 21 均线）识别
 * 同时输出用于主图绘制 W 底 / M 顶 折线线段与颈线的精确顶点坐标
 */
export function detect15mPattern(candles, ema21Series, oscSeries) {
  const empty = { doubleBottom: null, doubleTop: null, bullDivergence: false, bearDivergence: false, visualPatterns: [] };
  if (!Array.isArray(candles) || candles.length < 40) return empty;
  const swings = detectSwings(candles, 2, 2);
  const oscByTime = new Map((oscSeries || []).map((o) => [o.time, o.value]));
  const latest = candles[candles.length - 1];
  const lastEma21 = ema21Series?.length ? ema21Series[ema21Series.length - 1].value : null;
  const recentStart = candles.length - 64;

  const findLeftAnchor = (pivotIdx, isBottom) => {
    const from = Math.max(0, pivotIdx - 12);
    if (from >= pivotIdx) return null;
    let bestIdx = from;
    for (let k = from; k < pivotIdx; k++) {
      if (isBottom ? candles[k].high > candles[bestIdx].high : candles[k].low < candles[bestIdx].low) {
        bestIdx = k;
      }
    }
    const c = candles[bestIdx];
    const price = isBottom ? c.high : c.low;
    const pivotPrice = isBottom ? candles[pivotIdx].low : candles[pivotIdx].high;
    if (Math.abs(price - pivotPrice) / Math.max(1e-9, pivotPrice) < 0.0025) return null;
    return { index: bestIdx, time: c.time, price };
  };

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

  // 1) 当前活跃双底（最近 64 根 15m 内，二测在最近 24 根内，未跌穿）
  let doubleBottom = null;
  let bullDivergence = false;
  const lows = swings.lows.filter((l) => l.index >= recentStart);
  for (let b = lows.length - 1; b >= 1; b--) {
    const l2 = lows[b];
    if (candles.length - 1 - l2.index > 24) break;
    for (let a = b - 1; a >= 0; a--) {
      const l1 = lows[a];
      const gap = l2.index - l1.index;
      if (gap < 4 || gap > 44) continue;
      const diffPct = (l2.price - l1.price) / l1.price;
      if (diffPct < -0.004 || diffPct > 0.014) continue;
      const peak = findMidExtreme(l1.index, l2.index, true);
      if (!peak) continue;
      const bouncePct = (peak.price - Math.min(l1.price, l2.price)) / Math.min(l1.price, l2.price);
      if (bouncePct < 0.004) continue;
      if (latest.close < Math.min(l1.price, l2.price) * 0.998) continue;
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
        leftAnchor: findLeftAnchor(l1.index, true),
        endPoint: { index: candles.length - 1, time: latest.time, price: Math.max(latest.close, l2.price) },
        neckline: peak.price,
        aboveEma21,
        higherSecondLow: l2.price >= l1.price,
        bullDivergence,
      };
      break;
    }
    if (doubleBottom) break;
  }

  // 2) 当前活跃双顶（镜像逻辑）
  let doubleTop = null;
  let bearDivergence = false;
  const highs = swings.highs.filter((h) => h.index >= recentStart);
  for (let b = highs.length - 1; b >= 1; b--) {
    const h2 = highs[b];
    if (candles.length - 1 - h2.index > 24) break;
    for (let a = b - 1; a >= 0; a--) {
      const h1 = highs[a];
      const gap = h2.index - h1.index;
      if (gap < 4 || gap > 44) continue;
      const diffPct = (h2.price - h1.price) / h1.price;
      if (diffPct > 0.004 || diffPct < -0.014) continue;
      const trough = findMidExtreme(h1.index, h2.index, false);
      if (!trough) continue;
      const dropPct = (Math.max(h1.price, h2.price) - trough.price) / Math.max(h1.price, h2.price);
      if (dropPct < 0.004) continue;
      if (latest.close > Math.max(h1.price, h2.price) * 1.002) continue;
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
        leftAnchor: findLeftAnchor(h1.index, false),
        endPoint: { index: candles.length - 1, time: latest.time, price: Math.min(latest.close, h2.price) },
        neckline: trough.price,
        belowEma21,
        lowerSecondHigh: h2.price <= h1.price,
        bearDivergence,
      };
      break;
    }
    if (doubleTop) break;
  }

  // 若同时检测到旧的双底与更新的双顶，仅保留结构更新/更有效的一侧，避免震荡区双边同时亮灯
  if (doubleBottom && doubleTop) {
    if (doubleBottom.l2.index > doubleTop.h2.index && doubleBottom.aboveEma21) {
      doubleTop = null;
    } else if (doubleTop.h2.index > doubleBottom.l2.index && doubleTop.belowEma21) {
      doubleBottom = null;
    } else if (doubleBottom.aboveEma21 && !doubleTop.belowEma21) {
      doubleTop = null;
    } else if (doubleTop.belowEma21 && !doubleBottom.aboveEma21) {
      doubleBottom = null;
    }
  }

  // 3) 近期历史可视化的 15m 双底/双顶形态（最近 175 根内最多补 2 个不重叠的清晰形态，方便复盘 W/M 线段）
  const visualPatterns = [];
  if (doubleBottom) visualPatterns.push(doubleBottom);
  if (doubleTop) visualPatterns.push(doubleTop);

  const overlapsExisting = (startIdx, endIdx) =>
    visualPatterns.some((p) => {
      const pStart = p.l1?.index ?? p.h1?.index ?? 0;
      const pEnd = p.l2?.index ?? p.h2?.index ?? 0;
      return !(endIdx < pStart - 4 || startIdx > pEnd + 4);
    });

  const histStart = Math.max(0, candles.length - 175);
  const allLows = swings.lows.filter((l) => l.index >= histStart);
  const allHighs = swings.highs.filter((h) => h.index >= histStart);
  const histCandidates = [];

  for (let b = allLows.length - 1; b >= 1; b--) {
    const l2 = allLows[b];
    for (let a = b - 1; a >= 0; a--) {
      const l1 = allLows[a];
      const gap = l2.index - l1.index;
      if (gap < 5 || gap > 38) continue;
      const diffPct = (l2.price - l1.price) / l1.price;
      if (diffPct < -0.0035 || diffPct > 0.011) continue;
      const peak = findMidExtreme(l1.index, l2.index, true);
      if (!peak) continue;
      const bouncePct = (peak.price - Math.min(l1.price, l2.price)) / Math.min(l1.price, l2.price);
      if (bouncePct < 0.0055) continue;
      // 找二测后 4~18 根内的反弹高点，作为 W 底右腿终点（需真正走出至少 50% 颈线高度）
      const endLimit = Math.min(candles.length - 1, l2.index + 18);
      if (endLimit <= l2.index + 1) continue;
      let rightHighIdx = l2.index + 1;
      for (let k = l2.index + 1; k <= endLimit; k++) {
        if (candles[k].high > candles[rightHighIdx].high) rightHighIdx = k;
      }
      const rightRise = candles[rightHighIdx].high - l2.price;
      if (rightRise < (peak.price - l2.price) * 0.55) continue;
      histCandidates.push({
        type: 'DOUBLE_BOTTOM',
        active: false,
        l1,
        peak,
        l2,
        leftAnchor: findLeftAnchor(l1.index, true),
        endPoint: { index: rightHighIdx, time: candles[rightHighIdx].time, price: candles[rightHighIdx].high },
        neckline: peak.price,
        higherSecondLow: l2.price >= l1.price,
        sortIdx: l2.index,
      });
      break;
    }
  }

  for (let b = allHighs.length - 1; b >= 1; b--) {
    const h2 = allHighs[b];
    for (let a = b - 1; a >= 0; a--) {
      const h1 = allHighs[a];
      const gap = h2.index - h1.index;
      if (gap < 5 || gap > 38) continue;
      const diffPct = (h2.price - h1.price) / h1.price;
      if (diffPct > 0.0035 || diffPct < -0.011) continue;
      const trough = findMidExtreme(h1.index, h2.index, false);
      if (!trough) continue;
      const dropPct = (Math.max(h1.price, h2.price) - trough.price) / Math.max(h1.price, h2.price);
      if (dropPct < 0.0055) continue;
      const endLimit = Math.min(candles.length - 1, h2.index + 18);
      if (endLimit <= h2.index + 1) continue;
      let rightLowIdx = h2.index + 1;
      for (let k = h2.index + 1; k <= endLimit; k++) {
        if (candles[k].low < candles[rightLowIdx].low) rightLowIdx = k;
      }
      const rightDrop = h2.price - candles[rightLowIdx].low;
      if (rightDrop < (h2.price - trough.price) * 0.55) continue;
      histCandidates.push({
        type: 'DOUBLE_TOP',
        active: false,
        h1,
        trough,
        h2,
        leftAnchor: findLeftAnchor(h1.index, false),
        endPoint: { index: rightLowIdx, time: candles[rightLowIdx].time, price: candles[rightLowIdx].low },
        neckline: trough.price,
        lowerSecondHigh: h2.price <= h1.price,
        sortIdx: h2.index,
      });
      break;
    }
  }

  histCandidates.sort((a, b) => b.sortIdx - a.sortIdx);
  for (const cand of histCandidates) {
    if (visualPatterns.length >= 3) break;
    const sIdx = cand.l1?.index ?? cand.h1?.index ?? 0;
    const eIdx = cand.l2?.index ?? cand.h2?.index ?? 0;
    if (!overlapsExisting(sIdx, eIdx)) {
      visualPatterns.push(cand);
    }
  }

  return { doubleBottom, doubleTop, bullDivergence, bearDivergence, visualPatterns };
}

export function analyzeSingleTimeframe(candles, tfKey) {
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

  return {
    tfKey,
    candles,
    spot,
    ema21,
    ema55,
    ema200,
    osc,
    swings,
    structurePivots,
    sr,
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
  };
}

/**
 * 多周期联动分析（「4H + 1H + 15m 叠 Buff」主引擎）
 */
export function analyzeMultiTimeframe(timeframes = {}, symbol = '') {
  const tf4h = analyzeSingleTimeframe(timeframes['4h'], '4h');
  const tf1h = analyzeSingleTimeframe(timeframes['1h'], '1h');
  const tf15m = analyzeSingleTimeframe(timeframes['15m'], '15m');
  const tf5m = analyzeSingleTimeframe(timeframes['5m'], '5m');

  const spot = tf5m?.spot ?? tf15m?.spot ?? tf1h?.spot ?? tf4h?.spot ?? null;
  if (!spot) return null;

  const pctDist = (target) => (target != null && spot > 0 ? ((target - spot) / spot) * 100 : null);
  const absDist = (target) => (target != null && spot > 0 ? Math.abs((target - spot) / spot) * 100 : Infinity);

  // ── 4H 信号判定 ──
  const h4Oversold = Boolean(
    (tf4h?.lastOsc?.rsi != null && tf4h.lastOsc.rsi <= 38) ||
    (tf4h?.minOscRecent != null && tf4h.minOscRecent <= -28)
  );
  const h4Overbought = Boolean(
    (tf4h?.lastOsc?.rsi != null && tf4h.lastOsc.rsi >= 62) ||
    (tf4h?.maxOscRecent != null && tf4h.maxOscRecent >= 28)
  );

  const near4hSupport = Boolean(
    tf4h && (
      absDist(tf4h.sr.support) <= 2.8 ||
      (tf4h.sr.prevLow <= spot * 1.005 && absDist(tf4h.sr.prevLow) <= 2.8) ||
      (tf4h.aboveEma21 && absDist(tf4h.lastEma21) <= 1.8) ||
      (tf4h.aboveEma200 && absDist(tf4h.lastEma200) <= 2.2)
    )
  );
  const near4hResistance = Boolean(
    tf4h && (
      absDist(tf4h.sr.resistance) <= 2.8 ||
      (tf4h.sr.prevHigh >= spot * 0.995 && absDist(tf4h.sr.prevHigh) <= 2.8) ||
      (!tf4h.aboveEma21 && absDist(tf4h.lastEma21) <= 1.8) ||
      (!tf4h.aboveEma200 && absDist(tf4h.lastEma200) <= 2.2)
    )
  );

  const recent4hBullWick = tf4h?.wicks?.find((w) => w.side === 'BULL' && w.barsAgo <= 4) || null;
  const recent4hBearWick = tf4h?.wicks?.find((w) => w.side === 'BEAR' && w.barsAgo <= 4) || null;

  // ── 1H 右侧结构 & 空间判定 ──
  const h1BullStruct = Boolean(
    tf1h && (
      (tf1h.aboveEma21 && tf1h.isBullCandle) ||
      (tf1h.higherLow && tf1h.isBullCandle)
    )
  );
  const h1BearStruct = Boolean(
    tf1h && (
      (!tf1h.aboveEma21 && tf1h.isBearCandle) ||
      (tf1h.lowerHigh && tf1h.isBearCandle)
    )
  );

  // 计算多/空结构止损与目标盈亏比（R:R）
  const longStopBase = Math.min(
    ...[tf15m?.pattern15m?.doubleBottom?.l2?.price, tf1h?.sr?.support, tf4h?.sr?.support]
      .filter((v) => Number.isFinite(v) && v < spot)
  );
  const longStop = Number.isFinite(longStopBase) ? longStopBase * 0.997 : spot * 0.975;
  const longTarget1 = [tf1h?.sr?.resistance, tf4h?.lastEma21, tf1h?.sr?.prevHigh]
    .filter((v) => Number.isFinite(v) && v > spot * 1.005)
    .sort((a, b) => a - b)[0] || spot * 1.03;
  const longTarget2 = [tf4h?.sr?.resistance, tf4h?.sr?.prevHigh, tf4h?.lastEma200]
    .filter((v) => Number.isFinite(v) && v > longTarget1 * 1.003)
    .sort((a, b) => a - b)[0] || longTarget1 * 1.025;
  const longRisk = Math.max(spot - longStop, spot * 0.004);
  const longRR1 = (longTarget1 - spot) / longRisk;
  const longRR2 = (longTarget2 - spot) / longRisk;

  const shortStopBase = Math.max(
    ...[tf15m?.pattern15m?.doubleTop?.h2?.price, tf1h?.sr?.resistance, tf4h?.sr?.resistance]
      .filter((v) => Number.isFinite(v) && v > spot)
  );
  const shortStop = Number.isFinite(shortStopBase) ? shortStopBase * 1.003 : spot * 1.025;
  const shortTarget1 = [tf1h?.sr?.support, tf4h?.lastEma21, tf1h?.sr?.prevLow]
    .filter((v) => Number.isFinite(v) && v < spot * 0.995)
    .sort((a, b) => b - a)[0] || spot * 0.97;
  const shortTarget2 = [tf4h?.sr?.support, tf4h?.sr?.prevLow, tf4h?.lastEma200]
    .filter((v) => Number.isFinite(v) && v < shortTarget1 * 0.997)
    .sort((a, b) => b - a)[0] || shortTarget1 * 0.975;
  const shortRisk = Math.max(shortStop - spot, spot * 0.004);
  const shortRR1 = (spot - shortTarget1) / shortRisk;
  const shortRR2 = (spot - shortTarget2) / shortRisk;

  // ── 15m 精准形态判定 ──
  const db15 = tf15m?.pattern15m?.doubleBottom || null;
  const dt15 = tf15m?.pattern15m?.doubleTop || null;
  const m15Above21 = Boolean(tf15m?.aboveEma21);
  const m15Below21 = Boolean(tf15m && !tf15m.aboveEma21);

  // ── 叠 Buff 清单（7 项多头 / 7 项空头）──
  const longBuffs = [
    {
      id: 'h4-pos',
      tf: '4H',
      title: '4H 关键支撑 / 前低位置',
      hit: near4hSupport,
      detail: tf4h ? `4H 支撑 ${formatCryptoPrice(tf4h.sr.support, symbol)}（距现价 ${pctDist(tf4h.sr.support)?.toFixed(2)}%）· EMA21 ${formatCryptoPrice(tf4h.lastEma21, symbol)}` : '加载中',
    },
    {
      id: 'h4-os',
      tf: '4H',
      title: '4H 超卖极值区',
      hit: h4Oversold,
      detail: tf4h?.lastOsc ? `4H RSI ${tf4h.lastOsc.rsi} · 近期震荡最低 ${tf4h.minOscRecent?.toFixed(0)}（≤ -28 触发超卖）` : '—',
    },
    {
      id: 'h4-wick',
      tf: '4H',
      title: '4H 长下影线止跌信号',
      hit: Boolean(recent4hBullWick),
      detail: recent4hBullWick ? `${recent4hBullWick.barsAgo === 0 ? '当前' : `${recent4hBullWick.barsAgo}根前`} 4H K线出现 ${recent4hBullWick.wickRatio}% 长下影线（低点 ${formatCryptoPrice(recent4hBullWick.low, symbol)}）` : '近 4 根 4H 暂无明显长下影线',
    },
    {
      id: 'h1-struct',
      tf: '1H',
      title: '1H 右侧结构走高 / 站上 EMA21',
      hit: h1BullStruct,
      detail: tf1h ? `${tf1h.higherLow ? '低点抬高(HL) · ' : ''}${tf1h.aboveEma21 ? '已站上' : '未站上'} 1H EMA21 (${formatCryptoPrice(tf1h.lastEma21, symbol)})` : '—',
    },
    {
      id: 'h1-rr',
      tf: '1H',
      title: '高低点波动空间充足（R:R ≥ 1.6）',
      hit: longRR2 >= 1.6 || longRR1 >= 1.5,
      detail: `止损距 ${((longRisk / spot) * 100).toFixed(2)}% · 一目标 R:R ${longRR1.toFixed(2)} / 二目标 R:R ${longRR2.toFixed(2)}`,
    },
    {
      id: 'm15-db',
      tf: '15m',
      title: '15m 双底成立（二测前低不破）',
      hit: Boolean(db15),
      detail: db15 ? `一低 ${formatCryptoPrice(db15.l1.price, symbol)} → 二测 ${formatCryptoPrice(db15.l2.price, symbol)}（${db15.higherSecondLow ? '低点抬高' : '持平不破'}${db15.bullDivergence ? ' · 附底背离' : ''}）` : '近期 15m 暂未形成标准双底二测',
    },
    {
      id: 'm15-ema21',
      tf: '15m',
      title: '15m 站上 EMA21 右侧触发',
      hit: m15Above21,
      detail: tf15m ? `现价 ${formatCryptoPrice(spot, symbol)} ${m15Above21 ? '≥' : '<'} 15m EMA21 (${formatCryptoPrice(tf15m.lastEma21, symbol)})` : '—',
    },
  ];

  const shortBuffs = [
    {
      id: 'h4-res',
      tf: '4H',
      title: '4H 关键压力 / 前高位置',
      hit: near4hResistance,
      detail: tf4h ? `4H 压力 ${formatCryptoPrice(tf4h.sr.resistance, symbol)}（距现价 +${pctDist(tf4h.sr.resistance)?.toFixed(2)}%）· EMA21 ${formatCryptoPrice(tf4h.lastEma21, symbol)}` : '加载中',
    },
    {
      id: 'h4-ob',
      tf: '4H',
      title: '4H 超买极值区',
      hit: h4Overbought,
      detail: tf4h?.lastOsc ? `4H RSI ${tf4h.lastOsc.rsi} · 近期震荡最高 ${tf4h.maxOscRecent?.toFixed(0)}（≥ +28 触发超买）` : '—',
    },
    {
      id: 'h4-uwick',
      tf: '4H',
      title: '4H 长上影线受阻信号',
      hit: Boolean(recent4hBearWick),
      detail: recent4hBearWick ? `${recent4hBearWick.barsAgo === 0 ? '当前' : `${recent4hBearWick.barsAgo}根前`} 4H K线出现 ${recent4hBearWick.wickRatio}% 长上影线（高点 ${formatCryptoPrice(recent4hBearWick.high, symbol)}）` : '近 4 根 4H 暂无明显长上影线',
    },
    {
      id: 'h1-bstruct',
      tf: '1H',
      title: '1H 右侧结构走弱 / 跌破 EMA21',
      hit: h1BearStruct,
      detail: tf1h ? `${tf1h.lowerHigh ? '高点降低(LH) · ' : ''}${tf1h.aboveEma21 ? '仍在上方' : '已跌破'} 1H EMA21 (${formatCryptoPrice(tf1h.lastEma21, symbol)})` : '—',
    },
    {
      id: 'h1-srr',
      tf: '1H',
      title: '下跌波动空间充足（R:R ≥ 1.6）',
      hit: shortRR2 >= 1.6 || shortRR1 >= 1.5,
      detail: `止损距 ${((shortRisk / spot) * 100).toFixed(2)}% · 一目标 R:R ${shortRR1.toFixed(2)} / 二目标 R:R ${shortRR2.toFixed(2)}`,
    },
    {
      id: 'm15-dt',
      tf: '15m',
      title: '15m 双顶成立（二测前高不过）',
      hit: Boolean(dt15),
      detail: dt15 ? `一高 ${formatCryptoPrice(dt15.h1.price, symbol)} → 二测 ${formatCryptoPrice(dt15.h2.price, symbol)}（${dt15.lowerSecondHigh ? '高点降低' : '承压不过'}${dt15.bearDivergence ? ' · 附顶背离' : ''}）` : '近期 15m 暂未形成标准双顶二测',
    },
    {
      id: 'm15-bema21',
      tf: '15m',
      title: '15m 跌破 EMA21 右侧触发',
      hit: m15Below21,
      detail: tf15m ? `现价 ${formatCryptoPrice(spot, symbol)} ${m15Below21 ? '<' : '≥'} 15m EMA21 (${formatCryptoPrice(tf15m.lastEma21, symbol)})` : '—',
    },
  ];

  const longCount = longBuffs.filter((b) => b.hit).length;
  const shortCount = shortBuffs.filter((b) => b.hit).length;

  let bias = 'NEUTRAL';
  if (longCount >= 3 && longCount >= shortCount + 1) bias = 'LONG';
  else if (shortCount >= 3 && shortCount >= longCount + 1) bias = 'SHORT';

  const bestCount = bias === 'LONG' ? longCount : bias === 'SHORT' ? shortCount : Math.max(longCount, shortCount);
  let verdict = '多空博弈 · 等待 4H/1H 右侧确认';
  let tone = 'dim';
  if (bias === 'LONG') {
    if (longCount >= 5) { verdict = `🔥 多头强共振（叠 ${longCount}/7 Buff · 重点关注）`; tone = 'profit'; }
    else { verdict = `📈 偏多右侧结构（叠 ${longCount}/7 Buff）`; tone = 'teal'; }
  } else if (bias === 'SHORT') {
    if (shortCount >= 5) { verdict = `❄️ 空头强共振（叠 ${shortCount}/7 Buff · 重点关注）`; tone = 'loss'; }
    else { verdict = `📉 偏空右侧结构（叠 ${shortCount}/7 Buff）`; tone = 'amber'; }
  }

  const tradePlan = bias === 'SHORT'
    ? {
        side: 'SHORT',
        entry: spot,
        stopLoss: shortStop,
        target1: shortTarget1,
        target2: shortTarget2,
        riskPct: (shortRisk / spot) * 100,
        rr1: shortRR1,
        rr2: shortRR2,
      }
    : {
        side: 'LONG',
        entry: spot,
        stopLoss: longStop,
        target1: longTarget1,
        target2: longTarget2,
        riskPct: (longRisk / spot) * 100,
        rr1: longRR1,
        rr2: longRR2,
      };

  // ── 跨周期关键位投影（重点标注 4H 与 1H 关键位置，切任何周期都能叠加在图上）──
  const overlayLevels = [];
  const pushLevel = (id, tf, label, price, color, style = 'dashed', lineWidth = 1) => {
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
    });
  };

  if (tf4h) {
    pushLevel('4h-res', '4H', '4H 压力位', tf4h.sr.resistance, '#f87171', 'solid', 2);
    if (tf4h.sr.prevHigh && Math.abs(tf4h.sr.prevHigh - tf4h.sr.resistance) / spot > 0.004) {
      pushLevel('4h-ph', '4H', tf4h.sr.prevHigh < spot ? '4H 突破前高(转支撑)' : '4H 前高', tf4h.sr.prevHigh, tf4h.sr.prevHigh < spot ? '#2dd4bf' : '#fb923c', 'dashed', 1);
    }
    pushLevel('4h-sup', '4H', '4H 支撑位', tf4h.sr.support, '#3dd68c', 'solid', 2);
    if (tf4h.sr.prevLow && Math.abs(tf4h.sr.prevLow - tf4h.sr.support) / spot > 0.004) {
      pushLevel('4h-pl', '4H', tf4h.sr.prevLow > spot ? '4H 破位前低(转压力)' : '4H 前低', tf4h.sr.prevLow, tf4h.sr.prevLow > spot ? '#fb923c' : '#2dd4bf', 'dashed', 1);
    }
    pushLevel('4h-ema21', '4H', '4H EMA21', tf4h.lastEma21, '#f5b731', 'dotted', 1);
    pushLevel('4h-ema200', '4H', '4H EMA200', tf4h.lastEma200, '#38bdf8', 'dotted', 1);
  }
  if (tf1h) {
    pushLevel('1h-ph', '1H', '1H 压力/前高', tf1h.sr.resistance, '#f472b6', 'dashed', 1);
    pushLevel('1h-pl', '1H', '1H 支撑/前低', tf1h.sr.support, '#34d399', 'dashed', 1);
    if (tf1h.lastEma21) pushLevel('1h-ema21', '1H', '1H EMA21', tf1h.lastEma21, '#fbbf24', 'dotted', 1);
  }

  // ── 各周期 K 线图上信号标注（Markers）──
  const buildMarkers = (tfObj) => {
    if (!tfObj) return [];
    const list = [];
    // 最近 2 个摆动前高/前低
    tfObj.swings.highs.slice(-2).forEach((h) => {
      list.push({ time: h.time, position: 'aboveBar', color: '#f87171', shape: 'arrowDown', text: `${tfObj.tfKey.toUpperCase()}前高` });
    });
    tfObj.swings.lows.slice(-2).forEach((l) => {
      list.push({ time: l.time, position: 'belowBar', color: '#3dd68c', shape: 'arrowUp', text: `${tfObj.tfKey.toUpperCase()}前低` });
    });
    // 长影线反转信号
    tfObj.wicks.slice(-4).forEach((w) => {
      list.push({
        time: w.time,
        position: w.side === 'BULL' ? 'belowBar' : 'aboveBar',
        color: w.side === 'BULL' ? '#2dd4bf' : '#fb923c',
        shape: 'circle',
        text: w.side === 'BULL' ? `下影${w.wickRatio}%` : `上影${w.wickRatio}%`,
      });
    });
    // 15m 双底/双顶标注
    if (tfObj.pattern15m?.doubleBottom) {
      const db = tfObj.pattern15m.doubleBottom;
      list.push({ time: db.l1.time, position: 'belowBar', color: '#3dd68c', shape: 'arrowUp', text: '双底①' });
      list.push({ time: db.l2.time, position: 'belowBar', color: '#2dd4bf', shape: 'arrowUp', text: db.aboveEma21 ? '双底②·上21多' : '双底②不破' });
    }
    if (tfObj.pattern15m?.doubleTop) {
      const dt = tfObj.pattern15m.doubleTop;
      list.push({ time: dt.h1.time, position: 'aboveBar', color: '#f87171', shape: 'arrowDown', text: '双顶①' });
      list.push({ time: dt.h2.time, position: 'aboveBar', color: '#fb923c', shape: 'arrowDown', text: dt.belowEma21 ? '双顶②·破21空' : '双顶②不过' });
    }
    // Lightweight Charts requires markers sorted strictly by ascending time
    return list.sort((a, b) => a.time - b.time);
  };

  return {
    symbol,
    spot,
    tf: { '4h': tf4h, '1h': tf1h, '15m': tf15m, '5m': tf5m },
    longBuffs,
    shortBuffs,
    longCount,
    shortCount,
    bestCount,
    bias,
    verdict,
    tone,
    tradePlan,
    overlayLevels: overlayLevels.sort((a, b) => b.price - a.price),
    markersByTf: {
      '4h': buildMarkers(tf4h),
      '1h': buildMarkers(tf1h),
      '15m': buildMarkers(tf15m),
      '5m': buildMarkers(tf5m),
    },
  };
}
