// 美股 & A 股期权多策略组合生成器与到期收益曲线计算（纯前端量化引擎，零外部模型依赖）

function round2(v) {
  return Number.isFinite(v) ? Number(v.toFixed(2)) : null;
}

function fmtPx(v) {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 500) return v.toFixed(1);
  if (abs < 10) return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return v.toFixed(2);
}

/**
 * 给定多腿期权（或正股+期权）计算价格 S 时的到期净盈亏（按合约乘数核算，美股默认 100，A 股 ETF 默认 10000，中证1000 MO 为 100）。
 * leg: { kind: 'option'|'stock', type?: 'P'|'C', side: 'long'|'short', strike?: number, price: number, qty?: number }
 */
export function evaluateStrategyPayoff(legs, spotAtExpiry, multiplier = 100) {
  let pnl = 0;
  for (const leg of legs) {
    const qty = leg.qty || 1;
    if (leg.kind === 'stock') {
      const dir = leg.side === 'short' ? -1 : 1;
      pnl += dir * (spotAtExpiry - leg.price) * multiplier * qty;
      continue;
    }
    const intrinsic = leg.type === 'P'
      ? Math.max(0, leg.strike - spotAtExpiry)
      : Math.max(0, spotAtExpiry - leg.strike);
    if (leg.side === 'short') {
      pnl += (leg.price - intrinsic) * multiplier * qty;
    } else {
      pnl += (intrinsic - leg.price) * multiplier * qty;
    }
  }
  return pnl;
}

/**
 * 生成用于 SVG 绘图的关键拐点与零轴穿越点，保证绿/红面积填充与折线完全精确。
 */
export function buildPayoffSeries(legs, spot, extraPrices = [], multiplier = 100) {
  const strikes = legs.filter((l) => l.kind !== 'stock' && Number.isFinite(l.strike)).map((l) => l.strike);
  const anchors = [spot, ...strikes, ...extraPrices].filter((v) => Number.isFinite(v) && v > 0);
  if (!anchors.length) return null;

  const minAnchor = Math.min(...anchors);
  const maxAnchor = Math.max(...anchors);
  const span = Math.max(maxAnchor - minAnchor, (spot || maxAnchor) * 0.12);
  const minX = Math.max(0.001, minAnchor - span * 0.45);
  const maxX = maxAnchor + span * 0.45;

  const rawXs = new Set([minX, maxX]);
  strikes.forEach((k) => {
    if (k >= minX && k <= maxX) rawXs.add(k);
  });
  if (Number.isFinite(spot) && spot >= minX && spot <= maxX) rawXs.add(spot);
  extraPrices.forEach((p) => {
    if (Number.isFinite(p) && p >= minX && p <= maxX) rawXs.add(p);
  });
  for (let i = 1; i <= 24; i += 1) {
    rawXs.add(minX + ((maxX - minX) * i) / 25);
  }
  const sortedXs = [...rawXs].sort((a, b) => a - b);
  const basePts = sortedXs.map((x) => ({ x, y: evaluateStrategyPayoff(legs, x, multiplier) }));

  const points = [];
  const breakevens = [];
  for (let i = 0; i < basePts.length; i += 1) {
    const curr = basePts[i];
    if (i > 0) {
      const prev = basePts[i - 1];
      if ((prev.y < 0 && curr.y > 0) || (prev.y > 0 && curr.y < 0)) {
        const t = (0 - prev.y) / (curr.y - prev.y);
        const bx = prev.x + t * (curr.x - prev.x);
        points.push({ x: bx, y: 0, isBreakeven: true });
        breakevens.push(bx);
      }
    }
    if (Math.abs(curr.y) < 1e-6 && curr.x > minX && curr.x < maxX) {
      if (!breakevens.some((b) => Math.abs(b - curr.x) < 1e-4)) breakevens.push(curr.x);
    }
    points.push(curr);
  }

  const ys = points.map((p) => p.y);
  const maxY = Math.max(10, ...ys);
  const minY = Math.min(-10, ...ys);
  return { points, minX, maxX, minY, maxY, breakevens };
}

function pickNearestByDelta(list, targetAbsDelta, minD = 0.01, maxD = 0.99) {
  const candidates = list.filter((r) => r.absDelta != null && r.absDelta >= minD && r.absDelta <= maxD && (r.mid > 0 || r.bid > 0));
  if (!candidates.length) return null;
  return candidates.sort((a, b) => Math.abs(a.absDelta - targetAbsDelta) - Math.abs(b.absDelta - targetAbsDelta))[0];
}

function pickProtectiveWing(list, shortOpt, direction, spot) {
  const targetWidth = Math.max(spot * 0.045, 0.04);
  const candidates = list.filter((r) => {
    if (!(r.mid > 0 || r.ask > 0)) return false;
    return direction === 'lower' ? r.strike < shortOpt.strike : r.strike > shortOpt.strike;
  });
  if (!candidates.length) return null;
  return candidates.sort((a, b) => {
    const wa = Math.abs(shortOpt.strike - a.strike);
    const wb = Math.abs(shortOpt.strike - b.strike);
    return Math.abs(wa - targetWidth) - Math.abs(wb - targetWidth);
  })[0];
}

/**
 * 为单个标的 + 指定到期日自动构建富途风格多策略组合（支持美股 USD 与 A 股 CNY ETF/股指期权）。
 */
export function buildTickerStrategies({
  ticker,
  spot,
  expiry,
  dte,
  rows,
  heldStock,
  commPerSide = 0.65,
  multiplier = 100,
  currency = '$',
  isIndexOption = false,
}) {
  if (!spot || !rows?.length) return [];
  const expRows = expiry ? rows.filter((r) => r.expiry === expiry) : rows;
  const puts = expRows.filter((r) => r.type === 'P' && r.mid > 0).sort((a, b) => a.strike - b.strike);
  const calls = expRows.filter((r) => r.type === 'C' && r.mid > 0).sort((a, b) => a.strike - b.strike);
  const strategies = [];
  const minCashEdge = Math.max(5, commPerSide * 2);
  const expLabel = expiry || expRows[0]?.expiry || '';
  const effDte = dte || expRows[0]?.dte || 1;

  // 1. 卖出看跌期权垂直价差（Bull Put Credit Spread）— 温和看涨/不跌，风险可控
  const spShort = pickNearestByDelta(puts, 0.22, 0.06, 0.40);
  if (spShort) {
    const spLong = pickProtectiveWing(puts, spShort, 'lower', spot);
    if (spLong) {
      const credit = spShort.mid - spLong.mid;
      const width = spShort.strike - spLong.strike;
      if (credit * multiplier > minCashEdge && width > credit) {
        const netProfit = credit * multiplier - commPerSide * 2;
        const maxLoss = (width - credit) * multiplier + commPerSide * 2;
        const rrPct = maxLoss > 0 ? (netProfit / maxLoss) * 100 : null;
        const annualPct = maxLoss > 0 && effDte > 0 ? (netProfit / maxLoss) * (365 / effDte) * 100 : null;
        const be = spShort.strike - credit;
        const legs = [
          { kind: 'option', type: 'P', side: 'short', strike: spShort.strike, price: spShort.mid },
          { kind: 'option', type: 'P', side: 'long', strike: spLong.strike, price: spLong.mid },
        ];
        strategies.push({
          id: `bps-${ticker}-${expLabel}`,
          view: 'bullish',
          type: 'bull_put_spread',
          title: '卖出看跌期权垂直价差',
          enTitle: 'Bull Put Credit Spread',
          badge: '风险可控',
          badgeTone: 'teal',
          summary: `买入 ${fmtPx(spLong.strike)}P，卖出 ${fmtPx(spShort.strike)}P`,
          detail: `净收权利金 ${currency}${fmtPx(credit)} · 价差宽度 ${fmtPx(width)} · 最大保证金 ${currency}${Math.round(maxLoss).toLocaleString()}`,
          expiry: expLabel,
          dte: effDte,
          rewardRiskPct: round2(rrPct),
          profitProb: spShort.absDelta != null ? round2((1 - spShort.absDelta) * 100) : null,
          maxProfit: round2(netProfit),
          maxLoss: round2(-maxLoss),
          annualPct: round2(annualPct),
          breakevens: [Number(fmtPx(be))],
          legs,
          payoff: buildPayoffSeries(legs, spot, [be], multiplier),
        });
      }
    }
  }

  // 2. 卖出看跌期权（Cash-Secured Put / 卖沽收租）
  const csp = pickNearestByDelta(puts, 0.14, 0.04, 0.24);
  if (csp && (csp.bid > 0 || csp.mid > 0)) {
    const netProfit = csp.mid * multiplier - commPerSide;
    const cashReq = csp.strike * multiplier;
    const be = csp.strike - csp.mid;
    const annualPct = cashReq > 0 && effDte > 0 ? (netProfit / cashReq) * (365 / effDte) * 100 : null;
    const legs = [{ kind: 'option', type: 'P', side: 'short', strike: csp.strike, price: csp.mid }];
    strategies.push({
      id: `csp-${ticker}-${expLabel}`,
      view: 'bullish',
      type: 'cash_secured_put',
      title: isIndexOption ? '卖出认沽期权（现金交割）' : '卖出看跌期权（Wheel 起点）',
      enTitle: 'Cash-Secured Put',
      badge: '高胜率收租',
      badgeTone: 'profit',
      summary: `卖出 ${fmtPx(csp.strike)}P · Delta ${csp.delta?.toFixed(3) ?? '—'}`,
      detail: `参考 Mid ${currency}${fmtPx(csp.mid)} · 安全垫 ${csp.cushionPct?.toFixed(1) ?? '—'}% · 名义价值 ${currency}${Math.round(cashReq).toLocaleString()}`,
      expiry: expLabel,
      dte: effDte,
      rewardRiskPct: round2(annualPct),
      rewardRiskLabel: '潜在年化',
      profitProb: csp.absDelta != null ? round2((1 - csp.absDelta) * 100) : null,
      maxProfit: round2(netProfit),
      maxLoss: round2(-(be * multiplier)),
      maxLossLabel: '归零极值',
      annualPct: round2(annualPct),
      breakevens: [Number(fmtPx(be))],
      legs,
      payoff: buildPayoffSeries(legs, spot, [be], multiplier),
    });
  }

  // 3. 买入看涨期权垂直价差（Bull Call Debit Spread）
  const bcLong = pickNearestByDelta(calls, 0.55, 0.38, 0.74);
  if (bcLong) {
    const bcShort = pickProtectiveWing(calls, bcLong, 'higher', spot);
    if (bcShort) {
      const debit = bcLong.mid - bcShort.mid;
      const width = bcShort.strike - bcLong.strike;
      if (debit * multiplier > minCashEdge && width > debit) {
        const maxProfit = (width - debit) * multiplier - commPerSide * 2;
        const maxLoss = debit * multiplier + commPerSide * 2;
        const rrPct = maxLoss > 0 ? (maxProfit / maxLoss) * 100 : null;
        const be = bcLong.strike + debit;
        const popEst = bcLong.absDelta != null && bcShort.absDelta != null
          ? (bcLong.absDelta + (bcShort.absDelta - bcLong.absDelta) * (debit / width)) * 100
          : null;
        const legs = [
          { kind: 'option', type: 'C', side: 'long', strike: bcLong.strike, price: bcLong.mid },
          { kind: 'option', type: 'C', side: 'short', strike: bcShort.strike, price: bcShort.mid },
        ];
        strategies.push({
          id: `bcs-${ticker}-${expLabel}`,
          view: 'bullish',
          type: 'bull_call_spread',
          title: '买入看涨期权垂直价差',
          enTitle: 'Bull Call Debit Spread',
          badge: '高盈亏比',
          badgeTone: 'amber',
          summary: `买入 ${fmtPx(bcLong.strike)}C，卖出 ${fmtPx(bcShort.strike)}C`,
          detail: `净付权利金 ${currency}${fmtPx(debit)} · 突破 ${currency}${fmtPx(be)} 盈利，上限 ${fmtPx(bcShort.strike)}`,
          expiry: expLabel,
          dte: effDte,
          rewardRiskPct: round2(rrPct),
          profitProb: popEst != null ? round2(Math.max(5, Math.min(95, popEst))) : null,
          maxProfit: round2(maxProfit),
          maxLoss: round2(-maxLoss),
          annualPct: null,
          breakevens: [Number(fmtPx(be))],
          legs,
          payoff: buildPayoffSeries(legs, spot, [be], multiplier),
        });
      }
    }
  }

  // 4. 铁鹰价差（Iron Condor）
  const icPutShort = pickNearestByDelta(puts, 0.16, 0.07, 0.28);
  const icCallShort = pickNearestByDelta(calls, 0.16, 0.07, 0.28);
  if (icPutShort && icCallShort && icPutShort.strike < spot && icCallShort.strike > spot) {
    const icPutLong = pickProtectiveWing(puts, icPutShort, 'lower', spot);
    const icCallLong = pickProtectiveWing(calls, icCallShort, 'higher', spot);
    if (icPutLong && icCallLong) {
      const credit = (icPutShort.mid - icPutLong.mid) + (icCallShort.mid - icCallLong.mid);
      const wingWidth = Math.max(icPutShort.strike - icPutLong.strike, icCallLong.strike - icCallShort.strike);
      if (credit * multiplier > minCashEdge && wingWidth > credit) {
        const maxProfit = credit * multiplier - commPerSide * 4;
        const maxLoss = (wingWidth - credit) * multiplier + commPerSide * 4;
        const rrPct = maxLoss > 0 ? (maxProfit / maxLoss) * 100 : null;
        const annualPct = maxLoss > 0 && effDte > 0 ? (maxProfit / maxLoss) * (365 / effDte) * 100 : null;
        const beLow = icPutShort.strike - credit;
        const beHigh = icCallShort.strike + credit;
        const pop = icPutShort.absDelta != null && icCallShort.absDelta != null
          ? Math.max(10, (1 - icPutShort.absDelta - icCallShort.absDelta) * 100)
          : null;
        const legs = [
          { kind: 'option', type: 'P', side: 'long', strike: icPutLong.strike, price: icPutLong.mid },
          { kind: 'option', type: 'P', side: 'short', strike: icPutShort.strike, price: icPutShort.mid },
          { kind: 'option', type: 'C', side: 'short', strike: icCallShort.strike, price: icCallShort.mid },
          { kind: 'option', type: 'C', side: 'long', strike: icCallLong.strike, price: icCallLong.mid },
        ];
        strategies.push({
          id: `ic-${ticker}-${expLabel}`,
          view: 'neutral',
          type: 'iron_condor',
          title: '铁鹰期权价差（区间收租）',
          enTitle: 'Iron Condor',
          badge: '风险可控',
          badgeTone: 'teal',
          summary: `卖 ${fmtPx(icPutShort.strike)}P/${fmtPx(icCallShort.strike)}C · 买 ${fmtPx(icPutLong.strike)}P/${fmtPx(icCallLong.strike)}C`,
          detail: `到期落在 ${currency}${fmtPx(beLow)} ~ ${currency}${fmtPx(beHigh)} 区间获利，双向封顶亏损`,
          expiry: expLabel,
          dte: effDte,
          rewardRiskPct: round2(rrPct),
          profitProb: pop != null ? round2(pop) : null,
          maxProfit: round2(maxProfit),
          maxLoss: round2(-maxLoss),
          annualPct: round2(annualPct),
          breakevens: [Number(fmtPx(beLow)), Number(fmtPx(beHigh))],
          legs,
          payoff: buildPayoffSeries(legs, spot, [beLow, beHigh], multiplier),
        });
      }
    }
  }

  // 5. 备兑卖 Call（Covered Call）— 仅限股票/ETF（股指期权现金交割不适用实物备兑）
  const ccOpt = !isIndexOption ? pickNearestByDelta(calls, 0.22, 0.08, 0.36) : null;
  if (ccOpt && (ccOpt.bid > 0 || ccOpt.mid > 0)) {
    const costRef = heldStock?.wheelNetCost ?? heldStock?.cashCost ?? spot;
    const be = spot - ccOpt.mid;
    const maxProfit = (ccOpt.strike - spot + ccOpt.mid) * multiplier - commPerSide;
    const annualPrem = spot > 0 && effDte > 0 ? ((ccOpt.mid * multiplier - commPerSide) / (spot * multiplier)) * (365 / effDte) * 100 : null;
    const legs = [
      { kind: 'stock', side: 'long', price: spot },
      { kind: 'option', type: 'C', side: 'short', strike: ccOpt.strike, price: ccOpt.mid },
    ];
    strategies.push({
      id: `cc-${ticker}-${expLabel}`,
      view: 'neutral',
      type: 'covered_call',
      title: '备兑卖出看涨期权（持股增强）',
      enTitle: 'Covered Call',
      badge: heldStock ? `持股 ${heldStock.shares} 股` : 'Wheel 收租',
      badgeTone: 'purple',
      summary: `持有现货 + 卖出 ${fmtPx(ccOpt.strike)}C（Mid ${currency}${fmtPx(ccOpt.mid)}）`,
      detail: heldStock
        ? `权利金年化 +${annualPrem?.toFixed(1) ?? '—'}% · Wheel 净成本 ${currency}${fmtPx(Number(costRef))}`
        : `权利金年化 +${annualPrem?.toFixed(1) ?? '—'}% · 现价下方提供 ${((ccOpt.mid / spot) * 100).toFixed(1)}% 缓冲`,
      expiry: expLabel,
      dte: effDte,
      rewardRiskPct: round2(annualPrem),
      rewardRiskLabel: '权利金年化',
      profitProb: ccOpt.absDelta != null ? round2((1 - ccOpt.absDelta) * 100) : null,
      profitProbLabel: '不被行权率',
      maxProfit: round2(maxProfit),
      maxLoss: round2(-(be * multiplier)),
      maxLossLabel: '现货风险',
      annualPct: round2(annualPrem),
      breakevens: [Number(fmtPx(be))],
      costRef: heldStock ? costRef : null,
      legs,
      payoff: buildPayoffSeries(legs, spot, [be, ...(heldStock ? [costRef] : [])], multiplier),
    });
  }

  // 6. 卖出看涨期权垂直价差（Bear Call Credit Spread）
  const bcCreditShort = pickNearestByDelta(calls, 0.22, 0.08, 0.36);
  if (bcCreditShort) {
    const bcCreditLong = pickProtectiveWing(calls, bcCreditShort, 'higher', spot);
    if (bcCreditLong) {
      const credit = bcCreditShort.mid - bcCreditLong.mid;
      const width = bcCreditLong.strike - bcCreditShort.strike;
      if (credit * multiplier > minCashEdge && width > credit) {
        const maxProfit = credit * multiplier - commPerSide * 2;
        const maxLoss = (width - credit) * multiplier + commPerSide * 2;
        const rrPct = maxLoss > 0 ? (maxProfit / maxLoss) * 100 : null;
        const annualPct = maxLoss > 0 && effDte > 0 ? (maxProfit / maxLoss) * (365 / effDte) * 100 : null;
        const be = bcCreditShort.strike + credit;
        const legs = [
          { kind: 'option', type: 'C', side: 'short', strike: bcCreditShort.strike, price: bcCreditShort.mid },
          { kind: 'option', type: 'C', side: 'long', strike: bcCreditLong.strike, price: bcCreditLong.mid },
        ];
        strategies.push({
          id: `bear-cs-${ticker}-${expLabel}`,
          view: 'bearish',
          type: 'bear_call_spread',
          title: '卖出看涨期权垂直价差',
          enTitle: 'Bear Call Credit Spread',
          badge: '风险可控',
          badgeTone: 'teal',
          summary: `卖出 ${fmtPx(bcCreditShort.strike)}C，买入 ${fmtPx(bcCreditLong.strike)}C`,
          detail: `只要到期不涨破 ${currency}${fmtPx(be)} 即盈利 · 最大保证金 ${currency}${Math.round(maxLoss).toLocaleString()}`,
          expiry: expLabel,
          dte: effDte,
          rewardRiskPct: round2(rrPct),
          profitProb: bcCreditShort.absDelta != null ? round2((1 - bcCreditShort.absDelta) * 100) : null,
          maxProfit: round2(maxProfit),
          maxLoss: round2(-maxLoss),
          annualPct: round2(annualPct),
          breakevens: [Number(fmtPx(be))],
          legs,
          payoff: buildPayoffSeries(legs, spot, [be], multiplier),
        });
      }
    }
  }

  // 7. 买入看跌期权垂直价差（Bear Put Debit Spread）
  const bpLong = pickNearestByDelta(puts, 0.52, 0.36, 0.70);
  if (bpLong) {
    const bpShort = pickProtectiveWing(puts, bpLong, 'lower', spot);
    if (bpShort) {
      const debit = bpLong.mid - bpShort.mid;
      const width = bpLong.strike - bpShort.strike;
      if (debit * multiplier > minCashEdge && width > debit) {
        const maxProfit = (width - debit) * multiplier - commPerSide * 2;
        const maxLoss = debit * multiplier + commPerSide * 2;
        const rrPct = maxLoss > 0 ? (maxProfit / maxLoss) * 100 : null;
        const be = bpLong.strike - debit;
        const popEst = bpLong.absDelta != null && bpShort.absDelta != null
          ? (bpLong.absDelta + (bpShort.absDelta - bpLong.absDelta) * (debit / width)) * 100
          : null;
        const legs = [
          { kind: 'option', type: 'P', side: 'long', strike: bpLong.strike, price: bpLong.mid },
          { kind: 'option', type: 'P', side: 'short', strike: bpShort.strike, price: bpShort.mid },
        ];
        strategies.push({
          id: `bear-ps-${ticker}-${expLabel}`,
          view: 'bearish',
          type: 'bear_put_spread',
          title: '买入看跌期权垂直价差',
          enTitle: 'Bear Put Debit Spread',
          badge: '下跌对冲',
          badgeTone: 'amber',
          summary: `买入 ${fmtPx(bpLong.strike)}P，卖出 ${fmtPx(bpShort.strike)}P`,
          detail: `净付权利金 ${currency}${fmtPx(debit)} · 跌破 ${currency}${fmtPx(be)} 开始获利，适合持仓保护`,
          expiry: expLabel,
          dte: effDte,
          rewardRiskPct: round2(rrPct),
          profitProb: popEst != null ? round2(Math.max(5, Math.min(95, popEst))) : null,
          maxProfit: round2(maxProfit),
          maxLoss: round2(-maxLoss),
          annualPct: null,
          breakevens: [Number(fmtPx(be))],
          legs,
          payoff: buildPayoffSeries(legs, spot, [be], multiplier),
        });
      }
    }
  }

  return strategies;
}

/**
 * 为跨标的「卖 Put 垂直价差 Top 推荐」提取单标的最佳 Bull Put Credit Spread。
 */
export function buildBestPutSpreadForTicker({ ticker, spot, rows, commPerSide = 0.65, multiplier = 100 }) {
  if (!spot || !rows?.length) return null;
  const puts = rows.filter((r) => r.type === 'P' && r.dte >= 14 && r.dte <= 70 && r.mid > 0);
  const byExp = new Map();
  puts.forEach((p) => {
    if (!byExp.has(p.expiry)) byExp.set(p.expiry, []);
    byExp.get(p.expiry).push(p);
  });

  const minCashEdge = Math.max(5, commPerSide * 2);
  let best = null;
  for (const [expiry, list] of byExp.entries()) {
    const shortOpt = pickNearestByDelta(list, 0.20, 0.06, 0.34);
    if (!shortOpt) continue;
    const longOpt = pickProtectiveWing(list, shortOpt, 'lower', spot);
    if (!longOpt) continue;
    const credit = shortOpt.mid - longOpt.mid;
    const width = shortOpt.strike - longOpt.strike;
    if (!(credit * multiplier > minCashEdge && width > credit)) continue;
    const maxProfit = credit * multiplier - commPerSide * 2;
    const maxLoss = (width - credit) * multiplier + commPerSide * 2;
    if (maxProfit <= 0 || maxLoss <= 0) continue;
    const rrPct = (maxProfit / maxLoss) * 100;
    const annualPct = (maxProfit / maxLoss) * (365 / shortOpt.dte) * 100;
    const be = shortOpt.strike - credit;
    const pop = shortOpt.absDelta != null ? (1 - shortOpt.absDelta) * 100 : null;
    const score = Math.min(annualPct, 180) * 0.3 + (pop || 75) * 0.8 + (shortOpt.cushionPct || 0) * 1.1;
    if (!best || score > best.score) {
      const legs = [
        { kind: 'option', type: 'P', side: 'short', strike: shortOpt.strike, price: shortOpt.mid },
        { kind: 'option', type: 'P', side: 'long', strike: longOpt.strike, price: longOpt.mid },
      ];
      best = {
        id: `top-bps-${ticker}-${expiry}-${shortOpt.strike}`,
        ticker,
        expiry,
        dte: shortOpt.dte,
        spot,
        shortStrike: shortOpt.strike,
        longStrike: longOpt.strike,
        credit: Number(fmtPx(credit)),
        width: Number(fmtPx(width)),
        maxProfit: round2(maxProfit),
        maxLoss: round2(-maxLoss),
        marginReq: round2(maxLoss),
        rewardRiskPct: round2(rrPct),
        annualPct: round2(annualPct),
        profitProb: round2(pop),
        cushionPct: round2(((spot - be) / spot) * 100),
        breakeven: Number(fmtPx(be)),
        score,
        payoff: buildPayoffSeries(legs, spot, [be], multiplier),
      };
    }
  }
  return best;
}

export function buildCoveredCallPayoff(spot, strike, premium, costRef, multiplier = 100) {
  if (!(spot > 0 && strike > 0 && premium > 0)) return null;
  const be = spot - premium;
  const legs = [
    { kind: 'stock', side: 'long', price: spot },
    { kind: 'option', type: 'C', side: 'short', strike, price: premium },
  ];
  return buildPayoffSeries(legs, spot, [be, ...(costRef > 0 ? [costRef] : [])], multiplier);
}

export function buildShortPutPayoff(spot, strike, premium, multiplier = 100) {
  if (!(spot > 0 && strike > 0 && premium > 0)) return null;
  const be = strike - premium;
  const legs = [{ kind: 'option', type: 'P', side: 'short', strike, price: premium }];
  return buildPayoffSeries(legs, spot, [be], multiplier);
}

export function buildLongCallPayoff(spot, strike, premium, multiplier = 100) {
  if (!(spot > 0 && strike > 0 && premium > 0)) return null;
  const be = strike + premium;
  const legs = [{ kind: 'option', type: 'C', side: 'long', strike, price: premium }];
  return buildPayoffSeries(legs, spot, [be, spot * 1.25], multiplier);
}
