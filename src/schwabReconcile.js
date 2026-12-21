/* ═══════════════════════════════════════════════════
   Schwab 券商流水 JSON 对账与校准解析器
   支持直接导入 Schwab 导出的 Individual_*_Transactions_*.json，
   精确按 FIFO 重算美股持仓成本（含反向合股 / Cash In Lieu）、
   补全活跃期权、对齐 SGOV 真实买卖与月度分红，以及同步出入金流水。
   不覆盖已平仓记录（closed）及 A/H 股 / 锚定资产数据。
═══════════════════════════════════════════════════ */

function parseCurrency(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = String(value || '').replace(/[$,\s]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseSchwabDate(rawDate) {
  const str = String(rawDate || '').trim();
  const asOfMatch = /as of\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(str);
  if (asOfMatch) return `${asOfMatch[3]}-${asOfMatch[1]}-${asOfMatch[2]}`;
  const mainMatch = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(str);
  if (mainMatch) return `${mainMatch[3]}-${mainMatch[1]}-${mainMatch[2]}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  return '';
}

function parseSchwabOptionSymbol(rawSymbol) {
  const match = /^([A-Z0-9.-]+)\s+(\d{2})\/(\d{2})\/(\d{4})\s+([\d.]+)\s+([CP])$/i.exec(String(rawSymbol || '').trim());
  if (!match) return null;
  return {
    ticker: match[1].toUpperCase(),
    expDate: `${match[4]}-${match[2]}-${match[3]}`,
    strike: Number(match[5]),
    type: match[6].toUpperCase(),
  };
}

function monthRange(startMonth, endMonth) {
  if (!/^\d{4}-\d{2}$/.test(startMonth) || !/^\d{4}-\d{2}$/.test(endMonth) || startMonth > endMonth) return [];
  const list = [];
  let [y, m] = startMonth.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    list.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return list;
}

export function isSchwabStatementJson(parsed) {
  return Boolean(parsed && typeof parsed === 'object' && Array.isArray(parsed.BrokerageTransactions) && parsed.BrokerageTransactions.length > 0);
}

export function reconcileSchwabTransactions(parsed, currentState = {}, options = {}) {
  if (!isSchwabStatementJson(parsed)) {
    throw new Error('未检测到有效的 Schwab BrokerageTransactions 流水');
  }
  const asOfDate = options.asOfDate || parseSchwabDate(parsed.ToDate) || new Date().toISOString().slice(0, 10);
  const fromDate = parseSchwabDate(parsed.FromDate) || '';

  // Schwab 导出默认为倒序（最新在前），反转为时间正序重放；同日先处理 Sell to Open / Assigned，再处理 Buy / Sell。
  const actionPriority = {
    'MoneyLink Transfer': 1,
    'Sell to Open': 2,
    'Buy to Open': 2,
    'Assigned': 3,
    'Buy': 4,
    'Reverse Split': 5,
    'Cash In Lieu': 6,
    'Sell': 7,
    'Buy to Close': 8,
    'Sell to Close': 8,
    'Expired': 9,
    'Cash Dividend': 10,
    'Qualified Dividend': 10,
    'NRA Tax Adj': 11,
    'Credit Interest': 12,
    'Margin Interest': 12,
  };
  const indexed = [...parsed.BrokerageTransactions].reverse().map((tx, idx) => ({
    ...tx,
    _idx: idx,
    _date: parseSchwabDate(tx.Date),
  }));
  indexed.sort((a, b) => a._date.localeCompare(b._date) || ((actionPriority[a.Action] || 50) - (actionPriority[b.Action] || 50)) || (a._idx - b._idx));

  // ── 1. 期权开仓记录、被行权 Put 权利金追踪与当前活跃持仓 ──
  const optionBooks = new Map();
  const opensByContract = new Map();
  const assignedPutQueue = new Map(); // key: `${ticker}|${date}|${strike}` -> [{qty, netPremPerShare}]

  for (const tx of indexed) {
    const opt = parseSchwabOptionSymbol(tx.Symbol);
    if (!opt) continue;
    const contractKey = `${opt.ticker}|${opt.expDate}|${opt.type}|${opt.strike}`;
    const qty = Math.abs(parseCurrency(tx.Quantity));
    const price = parseCurrency(tx.Price);
    const amount = parseCurrency(tx.Amount);
    const fee = parseCurrency(tx['Fees & Comm']);

    if (!optionBooks.has(contractKey)) {
      optionBooks.set(contractKey, { ...opt, netQty: 0, openLots: [] });
    }
    const book = optionBooks.get(contractKey);

    if (tx.Action === 'Sell to Open') {
      book.netQty -= qty;
      const netPremPerShare = qty > 0 && amount > 0 ? amount / (qty * 100) : Math.max(0, price - (fee / Math.max(1, qty * 100)));
      const lot = { openDate: tx._date, qty, premium: price, netPremPerShare, fee, amount };
      book.openLots.push(lot);
      if (!opensByContract.has(contractKey)) opensByContract.set(contractKey, []);
      opensByContract.get(contractKey).push({ ...lot });
    } else if (tx.Action === 'Buy to Open') {
      book.netQty += qty;
    } else if (tx.Action === 'Buy to Close' || tx.Action === 'Expired' || tx.Action === 'Assigned') {
      book.netQty += qty;
      if (tx.Action === 'Assigned' && opt.type === 'P') {
        const openQueue = opensByContract.get(contractKey) || [];
        let rem = qty;
        let totalNetPrem = 0;
        let matchedQty = 0;
        while (rem > 0 && openQueue.length) {
          const head = openQueue[0];
          const take = Math.min(rem, head.qty);
          totalNetPrem += take * head.netPremPerShare;
          matchedQty += take;
          head.qty -= take;
          rem -= take;
          if (head.qty <= 1e-9) openQueue.shift();
        }
        const avgNetPremPerShare = matchedQty > 0 ? totalNetPrem / matchedQty : 0;
        const asgKey = `${opt.ticker}|${tx._date}|${opt.strike.toFixed(4)}`;
        if (!assignedPutQueue.has(asgKey)) assignedPutQueue.set(asgKey, []);
        assignedPutQueue.get(asgKey).push({ qty, shares: qty * 100, netPremPerShare: avgNetPremPerShare });
      }
    } else if (tx.Action === 'Sell to Close') {
      book.netQty -= qty;
    }
  }

  // ── 2. 股票 FIFO 持仓重算（含反向合股与 Cash In Lieu 碎股成本分摊） ──
  const stockLots = new Map(); // ticker -> [{ acquireDate, shares, cashCostPerShare, netCostPerShare, source }]
  const reverseSplitRemovals = new Map(); // date -> [{ cusip, shares }]
  const cashInLieuBySym = new Map(); // ticker -> [{ date, amount }]
  const realizedStockEvents = [];

  for (const tx of indexed) {
    if (tx.Action === 'Cash In Lieu' && tx.Symbol) {
      const sym = String(tx.Symbol).trim().toUpperCase();
      if (!cashInLieuBySym.has(sym)) cashInLieuBySym.set(sym, []);
      cashInLieuBySym.get(sym).push({ date: tx._date, amount: parseCurrency(tx.Amount) });
    }
  }

  for (const tx of indexed) {
    if (parseSchwabOptionSymbol(tx.Symbol)) continue;
    const sym = String(tx.Symbol || '').trim().toUpperCase();
    if (!sym || sym === 'SGOV') continue;

    if (tx.Action === 'Buy') {
      const shares = Math.abs(parseCurrency(tx.Quantity));
      const amt = Math.abs(parseCurrency(tx.Amount));
      const cashCostPerShare = shares > 0 ? amt / shares : parseCurrency(tx.Price);
      const asgKey = `${sym}|${tx._date}|${cashCostPerShare.toFixed(4)}`;
      const asgList = assignedPutQueue.get(asgKey);
      let netCostPerShare = null;
      let source = 'manual';
      if (asgList && asgList.length) {
        let rem = shares;
        let totalPrem = 0;
        let matched = 0;
        while (rem > 0 && asgList.length) {
          const head = asgList[0];
          const take = Math.min(rem, head.shares);
          totalPrem += take * head.netPremPerShare;
          matched += take;
          head.shares -= take;
          rem -= take;
          if (head.shares <= 1e-9) asgList.shift();
        }
        if (matched > 0) {
          source = 'assigned';
          netCostPerShare = cashCostPerShare - (totalPrem / shares);
        }
      }
      if (!stockLots.has(sym)) stockLots.set(sym, []);
      stockLots.get(sym).push({
        acquireDate: tx._date,
        shares,
        cashCostPerShare,
        netCostPerShare,
        source,
      });
    } else if (tx.Action === 'Sell') {
      let rem = Math.abs(parseCurrency(tx.Quantity));
      const proceeds = parseCurrency(tx.Amount);
      const lots = stockLots.get(sym) || [];
      let costRemoved = 0;
      while (rem > 0 && lots.length) {
        const head = lots[0];
        const take = Math.min(rem, head.shares);
        costRemoved += take * head.cashCostPerShare;
        head.shares -= take;
        rem -= take;
        if (head.shares <= 1e-9) lots.shift();
      }
      realizedStockEvents.push({ date: tx._date, ticker: sym, shares: Math.abs(parseCurrency(tx.Quantity)), proceeds, costRemoved, pnl: proceeds - costRemoved });
    } else if (tx.Action === 'Reverse Split') {
      const qty = parseCurrency(tx.Quantity);
      if (qty < 0) {
        if (!reverseSplitRemovals.has(tx._date)) reverseSplitRemovals.set(tx._date, []);
        reverseSplitRemovals.get(tx._date).push({ symbol: sym, shares: Math.abs(qty) });
      } else if (qty > 0) {
        const lots = stockLots.get(sym) || [];
        const oldShares = lots.reduce((sum, lot) => sum + lot.shares, 0);
        if (oldShares > 0) {
          const totalCashCost = lots.reduce((sum, lot) => sum + lot.shares * lot.cashCostPerShare, 0);
          const hasNet = lots.some((lot) => lot.netCostPerShare != null);
          const totalNetCost = hasNet
            ? lots.reduce((sum, lot) => sum + lot.shares * (lot.netCostPerShare ?? lot.cashCostPerShare), 0)
            : null;
          const cilList = (cashInLieuBySym.get(sym) || []).filter((c) => c.date >= tx._date);
          let keptFraction = 1;
          let cilAmount = 0;
          if (cilList.length && oldShares > qty) {
            // 反推标准整数合股比例（例如 100 股 8 合 1 -> 12.5 股，保留 12 股、0.5 股 Cash In Lieu）
            let bestDivisor = null;
            for (let d = 2; d <= 100; d += 1) {
              if (Math.floor(oldShares / d) === qty && (oldShares / d) > qty) {
                bestDivisor = d;
                break;
              }
            }
            if (bestDivisor) {
              const exactPostShares = oldShares / bestDivisor;
              keptFraction = qty / exactPostShares;
              cilAmount = cilList.reduce((sum, item) => sum + item.amount, 0);
              const fractionalCost = totalCashCost * (1 - keptFraction);
              realizedStockEvents.push({
                date: cilList[0].date,
                ticker: sym,
                shares: exactPostShares - qty,
                proceeds: cilAmount,
                costRemoved: fractionalCost,
                pnl: cilAmount - fractionalCost,
              });
            }
          }
          const keptCashCost = totalCashCost * keptFraction;
          const keptNetCost = totalNetCost != null ? totalNetCost * keptFraction : null;
          const earliestDate = lots[0]?.acquireDate || tx._date;
          const source = lots.every((lot) => lot.source === 'assigned') ? 'assigned' : 'manual';
          stockLots.set(sym, [{
            acquireDate: earliestDate,
            shares: qty,
            cashCostPerShare: keptCashCost / qty,
            netCostPerShare: keptNetCost != null ? keptNetCost / qty : null,
            source,
          }]);
        }
      }
    }
  }

  // 合并现有股票行情（保留现价、行情源与时间戳），生成干净的对齐持仓列表
  const existingStockByTicker = new Map();
  (Array.isArray(currentState.stocks) ? currentState.stocks : []).forEach((s) => {
    const key = String(s?.ticker || '').trim().toUpperCase();
    if (!key) return;
    if (!existingStockByTicker.has(key) || (s.currentPrice > 0 && !existingStockByTicker.get(key)?.currentPrice)) {
      existingStockByTicker.set(key, s);
    }
  });

  let idSeed = Date.now();
  const makeId = () => {
    idSeed += 1;
    return idSeed;
  };

  const reconciledStocks = [];
  for (const [ticker, lots] of stockLots.entries()) {
    const totalShares = lots.reduce((sum, lot) => sum + lot.shares, 0);
    if (!(totalShares > 0)) continue;
    const totalCash = lots.reduce((sum, lot) => sum + lot.shares * lot.cashCostPerShare, 0);
    const hasNet = lots.some((lot) => lot.netCostPerShare != null);
    const totalNet = hasNet ? lots.reduce((sum, lot) => sum + lot.shares * (lot.netCostPerShare ?? lot.cashCostPerShare), 0) : null;
    const prev = existingStockByTicker.get(ticker);
    const cashCost = Number((totalCash / totalShares).toFixed(4));
    const netCost = totalNet != null ? Number((totalNet / totalShares).toFixed(4)) : null;
    const sources = new Set(lots.map((lot) => lot.source));
    reconciledStocks.push({
      id: prev?.id ?? makeId(),
      ticker,
      name: prev?.name || '',
      shares: Number(totalShares.toFixed(4)),
      costPerShare: cashCost,
      cashCostPerShare: cashCost,
      netCostPerShare: netCost,
      acquireDate: lots[0]?.acquireDate || prev?.acquireDate || asOfDate,
      source: sources.size === 1 && sources.has('assigned') ? 'assigned' : sources.size > 1 ? 'mixed' : 'manual',
      currentPrice: prev?.currentPrice ?? null,
      quoteSource: prev?.quoteSource || null,
      quoteTime: prev?.quoteTime || null,
      quoteFreshness: prev?.quoteFreshness || null,
      accountingVersion: 2,
    });
  }

  // ── 3. 活跃期权对齐（保留已有仓位 ID/行情，补齐漏记仓位，剔除已平仓/已行权） ──
  const existingPosByKey = new Map();
  (Array.isArray(currentState.positions) ? currentState.positions : []).forEach((p) => {
    const key = `${String(p.ticker || '').trim().toUpperCase()}|${String(p.expDate || '').slice(0, 10)}|${String(p.type || '').toUpperCase()}|${Number(p.strike)}`;
    existingPosByKey.set(key, p);
  });

  const reconciledPositions = [];
  const addedOptions = [];
  for (const [contractKey, book] of optionBooks.entries()) {
    // 仅处理仍在持仓的卖方短仓（netQty < 0）且尚未过期
    if (!(book.netQty < 0) || book.expDate < asOfDate) continue;
    const openQty = Math.abs(book.netQty);
    const totalOpenQty = book.openLots.reduce((sum, lot) => sum + lot.qty, 0);
    const avgPremium = totalOpenQty > 0
      ? book.openLots.reduce((sum, lot) => sum + lot.qty * lot.premium, 0) / totalOpenQty
      : 0;
    const openDate = book.openLots[0]?.openDate || asOfDate;
    const prev = existingPosByKey.get(contractKey);
    const stockRef = existingStockByTicker.get(book.ticker);
    const pos = {
      ...(prev || {}),
      id: prev?.id ?? makeId(),
      ticker: book.ticker,
      type: book.type,
      strike: book.strike,
      qty: openQty,
      premium: Number(avgPremium.toFixed(4)),
      openDate: prev?.openDate || openDate,
      expDate: book.expDate,
      currentPrice: prev?.currentPrice ?? stockRef?.currentPrice ?? null,
    };
    reconciledPositions.push(pos);
    if (!prev) addedOptions.push(`${book.ticker} ${book.expDate} $${book.strike}${book.type}`);
  }
  reconciledPositions.sort((a, b) => String(a.expDate).localeCompare(String(b.expDate)) || String(a.ticker).localeCompare(String(b.ticker)));

  // ── 4. SGOV 真实持仓、买卖流水与月度分红校准 ──
  const sgovTrades = indexed.filter((tx) => String(tx.Symbol || '').trim().toUpperCase() === 'SGOV' && (tx.Action === 'Buy' || tx.Action === 'Sell'));
  const sgovDivs = indexed.filter((tx) => String(tx.Symbol || '').trim().toUpperCase() === 'SGOV' && tx.Action === 'Cash Dividend');
  let runningDelta = 0;
  let minRunningDelta = 0;
  sgovTrades.forEach((tx) => {
    const qty = Math.abs(parseCurrency(tx.Quantity));
    runningDelta += tx.Action === 'Buy' ? qty : -qty;
    if (runningDelta < minRunningDelta) minRunningDelta = runningDelta;
  });
  const sgovOpeningShares = Math.max(0, -minRunningDelta);
  const sgovEndingShares = Math.max(0, sgovOpeningShares + runningDelta);

  const prevSgov = currentState.sgov && typeof currentState.sgov === 'object' ? currentState.sgov : {};
  const sgovPrice = Number(prevSgov.currentPrice) > 0 ? Number(prevSgov.currentPrice) : 100.29;
  const sgovEvents = sgovTrades.map((tx, idx) => {
    const qty = Math.abs(parseCurrency(tx.Quantity));
    const price = parseCurrency(tx.Price) || sgovPrice;
    const amount = Math.abs(parseCurrency(tx.Amount)) || qty * price;
    return {
      id: `schwab-sgov-${tx._date}-${tx.Action.toLowerCase()}-${qty}-${idx}`,
      date: tx._date,
      type: tx.Action === 'Buy' ? 'buy' : 'sell',
      shares: qty,
      price: Number(price.toFixed(4)),
      amount: Number(amount.toFixed(2)),
      note: 'Schwab 对账单同步',
      source: 'schwab-statement',
      sharesAppliedToBase: true,
    };
  });

  // 逐月计算期末 SGOV 份额与税前分红，保留对账单起始月之前的历史账单（如 2026-03..2026-06）
  const divByMonth = new Map();
  sgovDivs.forEach((tx) => {
    const m = tx._date.slice(0, 7);
    divByMonth.set(m, Number(((divByMonth.get(m) || 0) + parseCurrency(tx.Amount)).toFixed(2)));
  });
  const firstDivMonth = [...divByMonth.keys()].sort()[0] || (fromDate ? fromDate.slice(0, 7) : asOfDate.slice(0, 7));
  const endMonth = asOfDate.slice(0, 7);
  const prevMonthly = Array.isArray(prevSgov.monthlyRecords) ? prevSgov.monthlyRecords : [];
  const monthlyMap = new Map(prevMonthly.filter((row) => row?.month && row.month < firstDivMonth).map((row) => [row.month, row]));

  monthRange(firstDivMonth, endMonth).forEach((month) => {
    let endShares = sgovOpeningShares;
    let lastPrice = sgovPrice;
    sgovTrades.forEach((tx) => {
      if (tx._date.slice(0, 7) <= month) {
        const qty = Math.abs(parseCurrency(tx.Quantity));
        endShares += tx.Action === 'Buy' ? qty : -qty;
        const px = parseCurrency(tx.Price);
        if (px > 0) lastPrice = px;
      }
    });
    endShares = Math.max(0, endShares);
    const grossDividend = divByMonth.get(month) || 0;
    const prevRow = prevMonthly.find((row) => row?.month === month);
    const annualIncome = endShares > 0 ? (Number(prevRow?.annualIncome) > 0 ? Number(prevRow.annualIncome) : (grossDividend > 0 ? Number((grossDividend * 12).toFixed(2)) : 0)) : 0;
    monthlyMap.set(month, {
      month,
      shares: endShares,
      grossDividend,
      annualIncome,
      referencePrice: Number(lastPrice.toFixed(2)),
      source: 'statement',
    });
  });

  const reconciledSgov = {
    ...prevSgov,
    shares: sgovEndingShares,
    currentPrice: sgovPrice,
    marketValue: sgovEndingShares > 0 ? Number((sgovEndingShares * sgovPrice).toFixed(2)) : 0,
    dividendTaxRate: Number.isFinite(Number(prevSgov.dividendTaxRate)) ? Number(prevSgov.dividendTaxRate) : 10,
    autoDeductOnAssign: false,
    monthlyRecords: [...monthlyMap.values()].sort((a, b) => String(a.month).localeCompare(String(b.month))),
    events: sgovEvents,
  };

  // ── 5. 美股出入金流水校准（保留账单起始日前的初始本金记录） ──
  const existingFlows = Array.isArray(currentState.usCashFlows) ? currentState.usCashFlows : [];
  const earlierFlows = existingFlows.filter((flow) => {
    if (!flow?.date) return false;
    if (String(flow.id || '').startsWith('schwab-cf-')) return false;
    return !fromDate || String(flow.date) < fromDate;
  });
  const transferTxs = indexed.filter((tx) => tx.Action === 'MoneyLink Transfer');
  let netNewCashFlow = 0;
  const schwabFlows = transferTxs.map((tx, idx) => {
    const amt = parseCurrency(tx.Amount);
    netNewCashFlow += amt;
    const type = amt >= 0 ? 'deposit' : 'withdrawal';
    return {
      id: `schwab-cf-${tx._date}-${type}-${Math.abs(amt).toFixed(2)}-${idx}`,
      date: tx._date,
      type,
      amount: Number(Math.abs(amt).toFixed(2)),
      note: 'Schwab MoneyLink',
    };
  });
  const reconciledCashFlows = [...earlierFlows, ...schwabFlows].sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const realizedStockPnl = realizedStockEvents.reduce((sum, item) => sum + item.pnl, 0);

  return {
    patch: {
      positions: reconciledPositions,
      stocks: reconciledStocks,
      sgov: reconciledSgov,
      usCashFlows: reconciledCashFlows,
    },
    summary: {
      fromDate,
      toDate: asOfDate,
      stockCount: reconciledStocks.length,
      openOptionCount: reconciledPositions.length,
      addedOptions,
      sgovShares: sgovEndingShares,
      sgovEventCount: sgovEvents.length,
      sgovMonthsUpdated: monthRange(firstDivMonth, endMonth).length,
      transferCount: schwabFlows.length,
      netNewCashFlow: Number(netNewCashFlow.toFixed(2)),
      realizedStockPnl: Number(realizedStockPnl.toFixed(2)),
    },
  };
}
