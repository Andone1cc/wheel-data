// 浏览器直连 A 股期权实时行情（上交所官方 JSONP + 新浪中金所 MO JSONP）
// 用于绕开云端服务器 IP 被国内行情网关 403/超时的限制，毫秒级获取含买卖一档、成交量与持仓量的实时期权链。

const CN_DIRECT_CONFIGS = {
  '510500': {
    symbol: '510500',
    quoteSymbol: 'sh510500',
    name: '南方中证500ETF',
    exchange: 'SSE',
    multiplier: 10000,
    indexCode: '000905',
    indexName: '中证500指数',
  },
  '588000': {
    symbol: '588000',
    quoteSymbol: 'sh588000',
    name: '华夏科创50ETF',
    exchange: 'SSE',
    multiplier: 10000,
    indexCode: '000688',
    indexName: '科创50指数',
  },
  MO: {
    symbol: 'MO',
    quoteSymbol: 'sh000852',
    name: '中证1000股指期权',
    exchange: 'CFFEX',
    multiplier: 100,
    indexCode: '000852',
    indexName: '中证1000指数',
  },
};

function marketNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function shanghaiDateStr() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function daysUntilDate(dateStr, fromDate = shanghaiDateStr()) {
  const expiry = new Date(`${dateStr}T00:00:00+08:00`).getTime();
  const start = new Date(`${fromDate}T00:00:00+08:00`).getTime();
  return Math.max(0, Math.round((expiry - start) / 86400000));
}

function fourthWednesday(month) {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(4, 6)) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const firstWednesday = 1 + ((3 - first.getUTCDay() + 7) % 7);
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(firstWednesday + 21).padStart(2, '0')}`;
}

function thirdFriday(month) {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(4, 6)) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const firstFriday = 1 + ((5 - first.getUTCDay() + 7) % 7);
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(firstFriday + 14).padStart(2, '0')}`;
}

function activeSseMonths() {
  const todayStr = shanghaiDateStr();
  const [year, monthNum] = todayStr.split('-').map(Number);
  const currentMonth = `${year}${String(monthNum).padStart(2, '0')}`;
  const baseMonthIndex = todayStr > fourthWednesday(currentMonth) ? monthNum : (monthNum - 1);
  const result = [];
  const addMonth = (date) => {
    const val = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!result.includes(val)) result.push(val);
  };
  addMonth(new Date(Date.UTC(year, baseMonthIndex, 1)));
  addMonth(new Date(Date.UTC(year, baseMonthIndex + 1, 1)));
  let cursor = new Date(Date.UTC(year, baseMonthIndex + 2, 1));
  while (result.length < 4) {
    if ([2, 5, 8, 11].includes(cursor.getUTCMonth())) addMonth(cursor);
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }
  return result;
}

function activeCffexMonths() {
  const todayStr = shanghaiDateStr();
  const [year, monthNum] = todayStr.split('-').map(Number);
  const currentMonth = `${year}${String(monthNum).padStart(2, '0')}`;
  const baseMonthIndex = todayStr > thirdFriday(currentMonth) ? monthNum : (monthNum - 1);
  const result = [];
  const addMonth = (date) => {
    const val = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!result.includes(val)) result.push(val);
  };
  addMonth(new Date(Date.UTC(year, baseMonthIndex, 1)));
  addMonth(new Date(Date.UTC(year, baseMonthIndex + 1, 1)));
  addMonth(new Date(Date.UTC(year, baseMonthIndex + 2, 1)));
  let cursor = new Date(Date.UTC(year, baseMonthIndex + 3, 1));
  while (result.length < 6) {
    if ([2, 5, 8, 11].includes(cursor.getUTCMonth())) addMonth(cursor);
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }
  return result;
}

function formatSseQuoteTime(dateNum, timeNum) {
  const d = String(dateNum || '').replace(/\D/g, '');
  if (d.length !== 8) return shanghaiDateStr();
  const datePart = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  const t = String(timeNum || '').replace(/\D/g, '').padStart(6, '0');
  if (t.length !== 6) return datePart;
  return `${datePart} ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}`;
}

// ── 本地 Black-Scholes IV & Delta 反推（与 api/data.js 保持完全同口径） ──
function normalCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

function bsValue(type, spot, strike, years, rate, dividend, vol) {
  if (!(spot > 0 && strike > 0 && years > 0 && vol > 0)) return null;
  const rootT = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate - dividend + (vol * vol) / 2) * years) / (vol * rootT);
  const d2 = d1 - vol * rootT;
  const spotPv = spot * Math.exp(-dividend * years);
  const strikePv = strike * Math.exp(-rate * years);
  const price = type === 'C'
    ? spotPv * normalCdf(d1) - strikePv * normalCdf(d2)
    : strikePv * normalCdf(-d2) - spotPv * normalCdf(-d1);
  const delta = type === 'C'
    ? Math.exp(-dividend * years) * normalCdf(d1)
    : Math.exp(-dividend * years) * (normalCdf(d1) - 1);
  return { price, delta };
}

function impliedVol(type, optionPrice, spot, strike, years, rate, dividend) {
  if (!(optionPrice > 0 && spot > 0 && strike > 0 && years > 0)) return null;
  let low = 0.001;
  let high = 5;
  const lowV = bsValue(type, spot, strike, years, rate, dividend, low)?.price;
  const highV = bsValue(type, spot, strike, years, rate, dividend, high)?.price;
  if (lowV == null || optionPrice < lowV - 1e-5 || optionPrice > highV + 1e-5) return null;
  for (let i = 0; i < 72; i += 1) {
    const mid = (low + high) / 2;
    const val = bsValue(type, spot, strike, years, rate, dividend, mid).price;
    if (val > optionPrice) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

function contractMarkPrice(c) {
  if (c.bid > 0 && c.ask > 0 && c.ask >= c.bid) return (c.bid + c.ask) / 2;
  return c.last > 0 ? c.last : null;
}

function enrichLocalGreeks(contracts, spot) {
  const rate = 0.015;
  const pairYields = new Map();
  const groups = new Map();
  contracts.forEach((c) => {
    const key = `${c.contractStyle || 'M'}-${Number(c.strike).toFixed(4)}`;
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[c.type] = c;
  });
  groups.forEach((pair, key) => {
    if (!pair.C || !pair.P) return;
    const call = contractMarkPrice(pair.C);
    const put = contractMarkPrice(pair.P);
    const years = Math.max((pair.C.dte ?? pair.P.dte ?? 1) / 365, 1 / 365);
    const discountedSpot = call != null && put != null
      ? call - put + pair.C.strike * Math.exp(-rate * years)
      : null;
    if (discountedSpot > 0 && spot > 0) {
      const q = Math.max(-0.05, Math.min(0.25, -Math.log(discountedSpot / spot) / years));
      pairYields.set(key, q);
    }
  });
  const validYields = [...pairYields.values()].sort((a, b) => a - b);
  const fallbackYield = validYields.length ? validYields[Math.floor(validYields.length / 2)] : 0;
  return contracts.map((c) => {
    const key = `${c.contractStyle || 'M'}-${Number(c.strike).toFixed(4)}`;
    const dividend = pairYields.get(key) ?? fallbackYield;
    const years = Math.max((c.dte ?? 1) / 365, 1 / 365);
    const price = contractMarkPrice(c);
    const iv = impliedVol(c.type, price, spot, c.strike, years, rate, dividend);
    const delta = iv ? bsValue(c.type, spot, c.strike, years, rate, dividend, iv)?.delta : null;
    return { ...c, iv, delta, greekSource: 'local-bs', dividendYield: dividend };
  });
}

let jsonpSeq = 0;
function loadJsonp(baseUrl, params = {}, timeoutMs = 4500) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('非浏览器环境'));
  }
  return new Promise((resolve, reject) => {
    jsonpSeq += 1;
    const cbName = `__whlJsonp_${Date.now().toString(36)}_${jsonpSeq}`;
    const url = new URL(baseUrl);
    url.searchParams.set('callback', cbName);
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== '') url.searchParams.set(k, String(v));
    });
    url.searchParams.set('_', String(Date.now()));

    let settled = false;
    const script = document.createElement('script');
    const cleanup = () => {
      try { delete window[cbName]; } catch { window[cbName] = undefined; }
      if (script.parentNode) script.parentNode.removeChild(script);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('浏览器直连超时'));
    }, timeoutMs);

    window[cbName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error('浏览器直连加载失败'));
    };
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.src = url.toString();
    document.head.appendChild(script);
  });
}

export function canFetchCnOptionDirect(symbol) {
  const norm = String(symbol || '').trim().toUpperCase();
  return norm === '588000' || norm === '510500' || norm === 'MO';
}

export async function fetchCnOptionDirectJsonp(symbol, requestedMonth = '') {
  const norm = String(symbol || '').trim().toUpperCase();
  const config = CN_DIRECT_CONFIGS[norm];
  if (!config) throw new Error('暂不支持该标的浏览器直连');

  if (config.exchange === 'SSE') {
    const months = activeSseMonths();
    const req = /^\d{6}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : '';
    const month = req && months.includes(req) ? req : (req || months[0]);
    if (req && !months.includes(req)) months.unshift(req);
    const expiry = fourthWednesday(month);
    const dte = daysUntilDate(expiry);

    const [chain, underlying, idxData] = await Promise.all([
      loadJsonp(`https://yunhq.sse.com.cn:32042/v1/sho/list/tstyle/${config.symbol}_${month.slice(-2)}`, {
        select: 'contractid,last,chg_rate,presetpx,exepx,bidpx1,askpx1,volume,open_interest',
        order: 'contractid,ase',
      }, 5500),
      loadJsonp(`https://yunhq.sse.com.cn:32042/v1/sh1/list/self/${config.symbol}`, {
        select: 'code,cpxxextendname,last,change,chg_rate,prev_close',
      }, 5500),
      loadJsonp(`https://yunhq.sse.com.cn:32042/v1/sh1/list/self/${config.indexCode}`, {
        select: 'code,cpxxextendname,last,change,chg_rate,prev_close',
      }, 5500).catch(() => null),
    ]);

    const uRow = underlying?.list?.[0];
    const underlyingPrice = marketNum(uRow?.[2]);
    if (!(underlyingPrice > 0)) throw new Error('上交所直连标的行情为空');

    const idxRow = idxData?.list?.[0];
    let indexPrice = marketNum(idxRow?.[2]);
    let indexQuoteTime = idxData ? formatSseQuoteTime(idxData.date, idxData.time) : null;
    let indexSource = indexPrice > 0 ? 'sse-direct-index' : null;
    if (!(indexPrice > 0) && typeof fetch === 'function') {
      try {
        const idxResp = await fetch(`/api/cn-options?indexOnly=1&index=${encodeURIComponent(config.indexCode)}`, {
          signal: AbortSignal.timeout(3000),
        });
        if (idxResp.ok) {
          const idxJson = await idxResp.json();
          const p = marketNum(idxJson?.price);
          if (p > 0) {
            indexPrice = p;
            indexQuoteTime = idxJson?.quoteTime || indexQuoteTime;
            indexSource = idxJson?.source || 'backend-index';
          }
        }
      } catch {}
    }
    const quoteTime = formatSseQuoteTime(chain?.date, chain?.time);

    const rawContracts = (chain?.list || []).map((row) => {
      const code = String(row?.[0] || '').trim();
      const type = code.includes('P') ? 'P' : 'C';
      const contractStyle = code.slice(11, 12) || 'M';
      const strike = marketNum(row?.[4]);
      const bid = marketNum(row?.[5]);
      const ask = marketNum(row?.[6]);
      const last = marketNum(row?.[1]);
      return {
        code,
        name: code,
        type,
        strike,
        multiplier: contractStyle === 'M' ? config.multiplier : null,
        expiry,
        dte,
        bidSize: null,
        bid: bid > 0 ? bid : null,
        ask: ask > 0 ? ask : null,
        askSize: null,
        last: last > 0 ? last : null,
        previousSettlement: marketNum(row?.[3]),
        changePct: marketNum(row?.[2]),
        volume: marketNum(row?.[7]),
        openInterest: marketNum(row?.[8]),
        quoteTime,
        contractStyle,
        priceSource: 'sse-direct-realtime',
      };
    }).filter((c) => c.code && c.strike > 0);

    if (!rawContracts.length) throw new Error(`${month} 上交所直连期权行情为空`);
    const contracts = enrichLocalGreeks(rawContracts, underlyingPrice).map((c) => ({
      ...c,
      indexStrike: indexPrice > 0 && c.strike > 0 ? (c.strike / underlyingPrice) * indexPrice : null,
    }));

    return {
      ...config,
      assetType: 'option-chain',
      currency: 'CNY',
      months,
      selectedMonth: month,
      underlyingPrice,
      indexPrice: indexPrice > 0 ? indexPrice : null,
      indexQuoteTime,
      indexSource,
      quoteTime,
      dataDate: quoteTime.slice(0, 10),
      fetchedAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      contracts,
      source: 'sse-direct-realtime',
      freshness: 'realtime',
      cached: false,
      stale: false,
      notice: '浏览器直连上交所官方实时行情（含买一/卖一、成交量与持仓量）。',
      greekNote: 'IV/Delta 优先按买卖中间价以 Black-Scholes 本地反推，仅供研究。',
    };
  }

  if (config.exchange === 'CFFEX') {
    const months = activeCffexMonths();
    const req = /^\d{6}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : '';
    const month = req && months.includes(req) ? req : (req || months[0]);
    if (req && !months.includes(req)) months.unshift(req);
    const yymm = month.slice(2, 6);
    const [payload, idxData] = await Promise.all([
      loadJsonp('https://stock.finance.sina.com.cn/futures/api/openapi.php/OptionService.getOptionData', {
        type: 'futures',
        product: 'mo',
        exchange: 'cffex',
        pinzhong: `mo${yymm}`,
      }, 5500),
      loadJsonp('https://yunhq.sse.com.cn:32042/v1/sh1/list/self/000852', {
        select: 'code,cpxxextendname,last,change,chg_rate,prev_close',
      }, 5500).catch(() => null),
    ]);
    const up = Array.isArray(payload?.result?.data?.up) ? payload.result.data.up : [];
    const down = Array.isArray(payload?.result?.data?.down) ? payload.result.data.down : [];
    if (!up.length && !down.length) throw new Error('新浪直连 MO 期权链为空');

    const expiry = payload?.result?.data?.info?.expire_date || thirdFriday(month);
    const dte = daysUntilDate(expiry);
    const idxRow = idxData?.list?.[0];
    const indexPrice = marketNum(idxRow?.[2]);
    const quoteTime = idxData ? formatSseQuoteTime(idxData.date, idxData.time) : shanghaiDateStr();

    const parseSide = (rows, type) => rows.map((row) => {
      const rawCode = String(row?.[8] || (typeof row?.[7] === 'string' && /[CP]\d/i.test(row[7]) ? row[7] : '')).trim();
      const strikeFromCode = marketNum(/[CP](\d+(?:\.\d+)?)$/i.exec(rawCode)?.[1]);
      const strike = marketNum(row?.[7]) || strikeFromCode;
      if (!(strike > 0)) return null;
      const bid = marketNum(row?.[1]);
      const last = marketNum(row?.[2]);
      const ask = marketNum(row?.[3]);
      const code = (rawCode || `MO${yymm}-${type}-${strike}`).toUpperCase();
      return {
        code,
        name: code,
        type,
        strike,
        multiplier: config.multiplier,
        expiry,
        dte,
        bidSize: marketNum(row?.[0]),
        bid: bid > 0 ? bid : null,
        ask: ask > 0 ? ask : null,
        askSize: marketNum(row?.[4]),
        last: last > 0 ? last : null,
        previousSettlement: null,
        changePct: marketNum(row?.[6]),
        volume: null,
        openInterest: marketNum(row?.[5]),
        quoteTime,
        contractStyle: 'M',
        priceSource: 'sina-direct-realtime',
      };
    }).filter(Boolean);

    const rawContracts = [...parseSide(up, 'C'), ...parseSide(down, 'P')];
    const strikes = rawContracts.map((c) => c.strike).filter((s) => s > 0).sort((a, b) => a - b);
    const underlyingPrice = indexPrice > 0 ? indexPrice : (strikes[Math.floor(strikes.length / 2)] || 0);
    if (!(underlyingPrice > 0)) throw new Error('中证1000指数行情为空');

    const contracts = enrichLocalGreeks(rawContracts, underlyingPrice).map((c) => ({
      ...c,
      indexStrike: c.strike,
    }));

    return {
      ...config,
      assetType: 'option-chain',
      currency: 'CNY',
      months,
      selectedMonth: month,
      underlyingPrice,
      indexPrice: underlyingPrice,
      quoteTime,
      dataDate: quoteTime.slice(0, 10),
      fetchedAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      contracts,
      source: 'sina-direct-realtime',
      freshness: 'realtime',
      cached: false,
      stale: false,
      notice: '浏览器直连新浪中金所实时行情（含买卖一档与持仓量）。',
      greekNote: 'IV/Delta 优先按买卖中间价以 Black-Scholes 本地反推，仅供研究。',
    };
  }

  throw new Error('暂不支持该标的浏览器直连');
}
