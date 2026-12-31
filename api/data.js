const XLSX = require('xlsx');

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://wheel-data.vercel.app',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
const EXTRA_ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
);
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_FAILURES = 12;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const TICKER_PATTERN = /^[A-Za-z0-9.^=-]{1,24}$/;
const FUTU_ALLOWED_PATHS = new Set([
  '/api/watchlist',
  '/api/watchlist/add',
  '/api/watchlist/delete',
  '/api/stock-option-summary',
  '/api/option-days',
  '/api/option-chain',
]);
const authFailures = new Map();

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (DEFAULT_ALLOWED_ORIGINS.has(origin) || EXTRA_ALLOWED_ORIGINS.has(origin)) return true;
  if (process.env.VERCEL_URL && origin === `https://${process.env.VERCEL_URL}`) return true;
  if (/^https:\/\/wheel-data(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin)) return true;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{2,5})?$/i.test(origin)) return true;
  return false;
}

function applySecurityAndCorsHeaders(req, res) {
  const origin = req.headers?.origin || '';
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
}

function clientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
}

function checkAuthRateLimit(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const entry = authFailures.get(ip);
  if (!entry) return { limited: false, retryAfterSec: 0 };
  if (now - entry.firstAt > AUTH_WINDOW_MS) {
    authFailures.delete(ip);
    return { limited: false, retryAfterSec: 0 };
  }
  if (entry.count >= AUTH_MAX_FAILURES) {
    const retryAfterSec = Math.max(1, Math.ceil((AUTH_WINDOW_MS - (now - entry.firstAt)) / 1000));
    return { limited: true, retryAfterSec };
  }
  return { limited: false, retryAfterSec: 0 };
}

function recordAuthFailure(req) {
  const ip = clientIp(req);
  const now = Date.now();
  if (authFailures.size > 500) {
    for (const [key, item] of authFailures.entries()) {
      if (now - item.firstAt > AUTH_WINDOW_MS) authFailures.delete(key);
    }
  }
  const entry = authFailures.get(ip);
  if (!entry || now - entry.firstAt > AUTH_WINDOW_MS) {
    authFailures.set(ip, { count: 1, firstAt: now });
  } else {
    entry.count += 1;
    authFailures.set(ip, entry);
  }
}

function clearAuthFailures(req) {
  authFailures.delete(clientIp(req));
}

function rejectUnauthorized(req, res, message = '密码错误') {
  recordAuthFailure(req);
  const rate = checkAuthRateLimit(req);
  if (rate.limited) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    return res.status(429).json({ error: '验证失败次数过多，请稍后再试' });
  }
  return res.status(401).json({ error: message });
}

function isValidTicker(ticker) {
  return typeof ticker === 'string' && TICKER_PATTERN.test(ticker);
}

async function readRequestBody(req, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(req.headers?.['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    const error = new Error('Payload too large');
    error.statusCode = 413;
    throw error;
  }
  const chunks = [];
  let total = 0;
  let exceeded = false;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      exceeded = true;
      chunks.length = 0;
      continue;
    }
    if (!exceeded) chunks.push(chunk);
  }
  if (exceeded) {
    const error = new Error('Payload too large');
    error.statusCode = 413;
    throw error;
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function redisGet(url, token, key) {
  const res = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  return data.result || null;
}

async function redisSet(url, token, key, valueStr) {
  const res = await fetch(`${url}/set/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain; charset=utf-8' },
    body: valueStr,
  });
  return res.ok;
}

function canUseLocalFileStorage() {
  return process.env.NODE_ENV !== 'production' && !process.env.UPSTASH_REDIS_REST_URL;
}

async function localGet() {
  if (!canUseLocalFileStorage()) return null;
  try {
    return await require('fs').promises.readFile(process.env.LOCAL_DATA_FILE, 'utf8');
  } catch {
    return null;
  }
}

async function localSet(valueStr) {
  if (!canUseLocalFileStorage()) return false;
  const fs = require('fs').promises;
  const path = require('path');
  await fs.mkdir(path.dirname(process.env.LOCAL_DATA_FILE), { recursive: true });
  await fs.writeFile(process.env.LOCAL_DATA_FILE, valueStr);
  return true;
}

// 常数时间字符串比较，防止密码校验被时序攻击猜出内容
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return require('crypto').timingSafeEqual(bufA, bufB);
}

// A 股 ETF 期权公共行情。期权与标的行情只走交易所官方公开接口；
// 深交所公开 Greeks 不可靠，因此在服务端用官方收盘价做 BS 反推。
const CN_OPTION_UNDERLYINGS = {
  '510500': { symbol: '510500', quoteSymbol: 'sh510500', name: '南方中证500ETF', exchange: 'SSE', multiplier: 10000, indexCode: '000905', indexName: '中证500指数' },
  '159922': { symbol: '159922', quoteSymbol: 'sz159922', name: '嘉实中证500ETF', exchange: 'SZSE', multiplier: 10000, indexCode: '000905', indexName: '中证500指数' },
  '588000': { symbol: '588000', quoteSymbol: 'sh588000', name: '华夏科创50ETF', exchange: 'SSE', multiplier: 10000, indexCode: '000688', indexName: '科创50指数' },
  'MO': { symbol: 'MO', quoteSymbol: 'sh000852', name: '中证1000股指期权', exchange: 'CFFEX', multiplier: 100, indexCode: '000852', indexName: '中证1000指数', isIndexOption: true },
};
const CN_BENCHMARK_INDICES = {
  '000905': { code: '000905', quoteSymbol: 'sh000905', name: '中证500指数' },
  '000688': { code: '000688', quoteSymbol: 'sh000688', name: '科创50指数' },
  '000852': { code: '000852', quoteSymbol: 'sh000852', name: '中证1000指数' },
};
const cnOptionCache = new Map();
let cnMonthCache = { time: 0, months: [] };
const cnIndexCache = new Map();
const CN_INDEX_CACHE_MS = 5 * 60 * 1000;
const BROWSER_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36';
// 上游请求策略：Vercel 的函数实例是短生命周期的，因此这里做的是“单实例保护”。
// 共享故障快照仍由 Redis 负责，避免在上游异常时连续重试拖慢整次函数执行。
const UPSTREAM_POLICY = {
  'qt.gtimg.cn': { minIntervalMs: 120, cooldownMs: 5000 },
  'hq.sinajs.cn': { minIntervalMs: 120, cooldownMs: 4000 },
  'cdn.cboe.com': { minIntervalMs: 220, cooldownMs: 8000 },
  'query1.finance.yahoo.com': { minIntervalMs: 180, cooldownMs: 8000 },
  'api.nasdaq.com': { minIntervalMs: 280, cooldownMs: 8000 },
  'yunhq.sse.com.cn': { minIntervalMs: 180, cooldownMs: 5000 },
  'szse.cn': { minIntervalMs: 180, cooldownMs: 5000 },
  'open.er-api.com': { minIntervalMs: 120, cooldownMs: 5000 },
  '_default': { minIntervalMs: 80, cooldownMs: 4000 },
};
const upstreamState = new Map();
const upstreamLocks = new Map();
let qqqStrategyMemoryCache = { time: 0, data: null };
const QQQ_STRATEGY_CACHE_KEY = 'wheel_qqq_strategy_latest';
let qqqPriceHistoryMemoryCache = { time: 0, data: null };
const QQQ_PRICE_HISTORY_CACHE_KEY = 'wheel_qqq_strategy_price_history';
const SZSE_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'User-Agent': BROWSER_USER_AGENT,
  Referer: 'https://www.szse.cn/market/product/option/index.html',
};
const SSE_HQ_BASE = 'https://yunhq.sse.com.cn:32042/';
const SSE_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'User-Agent': BROWSER_USER_AGENT,
  Referer: 'https://www.sse.com.cn/assortment/options/price/',
};

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function marketNumber(value) {
  if (value == null || value === '') return null;
  return finiteNumber(String(value).replace(/,/g, ''));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function upstreamHost(url) {
  try { return new URL(url).hostname; } catch { return '_default'; }
}

function upstreamPolicy(url) {
  const host = upstreamHost(url);
  return UPSTREAM_POLICY[host] || UPSTREAM_POLICY._default;
}

async function beforeUpstreamRequest(url) {
  const host = upstreamHost(url);
  const policy = upstreamPolicy(url);
  // 深交所报告接口并发请求容易触发网关限流；上交所行情接口支持并行拉取
  // 合约链和标的行情，不能让两次请求排队后把 Vercel 函数拖过超时上限。
  const serialized = host === 'www.szse.cn' || host === 'api.nasdaq.com';
  const previous = serialized ? (upstreamLocks.get(host) || Promise.resolve()) : Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  if (serialized) upstreamLocks.set(host, current);
  await previous.catch(() => {});
  const state = upstreamState.get(host) || { lastRequest: 0, failures: 0, cooldownUntil: 0 };
  const now = Date.now();
  if (state.cooldownUntil > now) {
    if (serialized) release();
    throw new Error(`${host} 暂时冷却中，请稍后重试`);
  }
  const gap = policy.minIntervalMs - (now - state.lastRequest);
  if (gap > 0) await wait(gap);
  state.lastRequest = Date.now();
  upstreamState.set(host, state);
  return { host, state, policy, release: serialized ? release : null };
}

function markUpstreamSuccess(host, state) {
  state.failures = 0;
  state.cooldownUntil = 0;
  upstreamState.set(host, state);
}

function markUpstreamFailure(host, state, policy) {
  state.failures = (state.failures || 0) + 1;
  if (state.failures >= 3) state.cooldownUntil = Date.now() + policy.cooldownMs;
  upstreamState.set(host, state);
}

async function fetchUpstream(url, options = {}, format = 'text') {
  const { timeoutMs = 8000, attempts = 2, ...fetchOptions } = options;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let requestContext;
    try {
      requestContext = await beforeUpstreamRequest(url);
      const response = await fetch(url, { ...fetchOptions, signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) {
        const error = new Error(`${response.status} ${response.statusText}`);
        throw error;
      } else if (format === 'json') {
        const value = await response.json();
        markUpstreamSuccess(requestContext.host, requestContext.state);
        return value;
      } else if (format === 'arrayBuffer') {
        const value = await response.arrayBuffer();
        markUpstreamSuccess(requestContext.host, requestContext.state);
        return value;
      } else {
        const value = await response.text();
        markUpstreamSuccess(requestContext.host, requestContext.state);
        return value;
      }
    } catch (error) {
      lastError = error;
      if (requestContext) markUpstreamFailure(requestContext.host, requestContext.state, requestContext.policy);
      if (/^4\d\d /.test(error.message) && !error.message.startsWith('429 ')) throw error;
    } finally {
      requestContext?.release?.();
    }
    if (attempt < attempts - 1) await wait(250 + attempt * 450);
  }
  throw lastError || new Error('上游行情暂时不可用');
}

async function fetchText(url, options = {}) {
  return fetchUpstream(url, options, 'text');
}

async function fetchJson(url, options = {}) {
  return fetchUpstream(url, options, 'json');
}

function decodeCapitolHtml(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x2F;|&#47;/gi, '/')
    .replace(/<!--([\s\S]*?)-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCapitolDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const named = raw.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),\s+(\d{4})/i);
  if (named) {
    const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const month = months[named[1].slice(0, 3).toLowerCase()];
    return `${named[3]}-${String(month + 1).padStart(2, '0')}-${String(named[2]).padStart(2, '0')}`;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseCapitolDelay(value) {
  const match = String(value || '').match(/(\d+)\s*d/i);
  return match ? Number(match[1]) : null;
}

function extractCapitolAnchor(rowHtml, pattern) {
  const match = rowHtml.match(pattern);
  return match ? decodeCapitolHtml(match[2]) : '';
}

function parseCapitolTraderRows(html) {
  const rawHtml = String(html || '');
  const tbody = rawHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || rawHtml;
  const rows = [...tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((match, index) => {
      const rowHtml = match[1];
      const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => decodeCapitolHtml(cell[1]));
      if (cells.length < 4) return null;
      const politician = extractCapitolAnchor(rowHtml, /href=["']([^"']*\/congressman\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i) || cells[0];
      const ticker = extractCapitolAnchor(rowHtml, /href=["']([^"']*\/ticker\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i) || cells[1];
      const typeText = cells[2] || '';
      const type = /purchase|buy/i.test(typeText) ? '买入'
        : /sale|sell/i.test(typeText) ? '卖出'
          : /exchange/i.test(typeText) ? '交换' : typeText || '其他';
      // 当前公开列表是四列：议员 / 代码 / 方向 / 金额区间。
      // 如果上游未来补充日期列，再兼容七列：交易日 / 披露日 / 延迟 / 金额区间。
      const hasDateColumns = cells.length >= 7;
      const tradeDate = hasDateColumns ? parseCapitolDate(cells[3]) : null;
      const disclosedDate = hasDateColumns ? parseCapitolDate(cells[4]) : null;
      const delayDays = hasDateColumns ? parseCapitolDelay(cells[5]) : null;
      if (!ticker && !politician) return null;
      return {
        id: `${tradeDate || 'unknown'}-${ticker || 'unknown'}-${politician || index}-${index}`,
        politician,
        ticker: String(ticker || '').toUpperCase(),
        type,
        tradeDate,
        disclosedDate,
        delayDays,
        amount: cells[hasDateColumns ? 6 : 3] || '—',
        sourceUrl: 'https://capitoltrader.com/latest-trades',
      };
    })
    .filter(Boolean);
  return rows;
}

function parseCapitolTraderProfileRows(html, politician) {
  const rawHtml = String(html || '');
  const tbody = rawHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || rawHtml;
  return [...tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((match, index) => {
      const rowHtml = match[1];
      const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => decodeCapitolHtml(cell[1]));
      if (cells.length < 3) return null;
      const ticker = extractCapitolAnchor(rowHtml, /href=["']([^"']*\/ticker\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i) || cells[0];
      const typeText = cells[1] || '';
      const type = /purchase|buy/i.test(typeText) ? '买入'
        : /sale|sell/i.test(typeText) ? '卖出'
          : /exchange/i.test(typeText) ? '交换' : typeText || '其他';
      if (!ticker || !typeText) return null;
      return {
        id: `profile-${ticker}-${type}-${index}`,
        politician,
        ticker: String(ticker).toUpperCase(),
        type,
        tradeDate: null,
        disclosedDate: null,
        delayDays: null,
        amount: cells[2] || '—',
        sourceUrl: 'https://capitoltrader.com/congressman/nancy-pelosi',
      };
    })
    .filter(Boolean)
    .slice(0, 12);
}

function cleanCapitolPolitician(value) {
  return String(value || '')
    .replace(/\s+[DR](?:House|Senate)[A-Za-z0-9 .-]+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCapitolMarketsFilingRows(html) {
  const rawHtml = String(html || '');
  const tbody = rawHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] || rawHtml;
  const rows = [...tbody.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((match, index) => {
      const rowHtml = match[1];
      const cells = [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((cell) => decodeCapitolHtml(cell[1]));
      if (cells.length < 5) return null;
      const rowText = decodeCapitolHtml(rowHtml);
      const politicianCell = cells[1] || '';
      const politician = cleanCapitolPolitician(
        extractCapitolAnchor(rowHtml, /href=["']([^"']*\/politicians?\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i)
          || extractCapitolAnchor(rowHtml, /href=["']([^"']*\/congressman\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/i)
          || politicianCell
      );
      const typeText = cells[2] || rowText;
      const type = /bought|purchase|buy/i.test(typeText) ? '买入'
        : /sold|sale|sell/i.test(typeText) ? '卖出'
          : /exchange/i.test(typeText) ? '交换' : '其他';
      const dates = [...rowText.matchAll(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+\d{4}\b/gi)]
        .map((item) => parseCapitolDate(item[0]))
        .filter(Boolean);
      const disclosedDate = parseCapitolDate(cells[0]) || dates[0];
      const tradeDate = parseCapitolDate(cells[4]) || dates.find((date) => date !== disclosedDate);
      const tickerMatch = rowText.match(/\$([A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?)\b/);
      const ticker = tickerMatch ? tickerMatch[1].toUpperCase() : '';
      const amountMatch = rowText.match(/\$[\d,.]+\s*[KMB]?\s*-\s*\$[\d,.]+\s*[KMB]?/i)
        || rowText.match(/\$[\d,.]+\s*[KMB]?/i);
      const amount = amountMatch ? amountMatch[0].replace(/\s+/g, '') : '—';
      const assetCell = cells[3] || '';
      const assetType = /option/i.test(assetCell) ? '期权' : /stock|share/i.test(assetCell) ? '股票' : assetCell || '其他';
      const optionMatch = assetCell.match(/(?:Call|Put) options?[\s\S]*/i);
      const optionDetails = optionMatch ? optionMatch[0].replace(/\s+/g, ' ').trim() : null;
      const delayMatch = rowText.match(/(\d+)\s+days?\s+to disclose/i);
      const delayDays = delayMatch ? Number(delayMatch[1]) : null;
      if (!politician || !ticker || !disclosedDate || !tradeDate) return null;
      return {
        id: `markets-${disclosedDate}-${tradeDate}-${ticker}-${politician}-${index}`,
        politician,
        ticker,
        type,
        tradeDate,
        disclosedDate,
        delayDays,
        amount,
        assetType,
        optionDetails,
        sourceUrl: 'https://capitolmarkets.org/filings',
      };
    })
    .filter(Boolean);
  return rows;
}

function summarizeCapitolFilingRows(rows) {
  const validRows = Array.isArray(rows) ? rows : [];
  const purchases = validRows.filter((row) => row.type === '买入');
  const sales = validRows.filter((row) => row.type === '卖出');
  const rank = (items, key) => {
    const groups = new Map();
    items.forEach((item) => {
      const value = String(item[key] || '').trim();
      if (value) groups.set(value, (groups.get(value) || 0) + 1);
    });
    return [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8).map(([name, count]) => ({ name, count }));
  };
  const people = [...new Map(validRows.map((row) => [row.politician, row.politician])).values()]
    .map((name) => {
      const personRows = validRows.filter((row) => row.politician === name).sort((a, b) => `${b.disclosedDate}${b.tradeDate}`.localeCompare(`${a.disclosedDate}${a.tradeDate}`));
      const personBuys = personRows.filter((row) => row.type === '买入').length;
      const personSells = personRows.filter((row) => row.type === '卖出').length;
      return {
        name,
        count: personRows.length,
        buyCount: personBuys,
        sellCount: personSells,
        buyRate: personRows.length ? personBuys / personRows.length * 100 : null,
        latestDisclosure: personRows[0]?.disclosedDate || null,
        latestTradeDate: personRows.map((row) => row.tradeDate).sort().at(-1) || null,
        tickers: rank(personRows, 'ticker').slice(0, 5).map((item) => item.name),
        rows: personRows,
      };
    })
    .sort((a, b) => b.count - a.count || String(b.latestDisclosure).localeCompare(String(a.latestDisclosure)) || a.name.localeCompare(b.name));
  const datedPurchases = purchases.filter((row) => row.tradeDate);
  const clusteredBuys = [];
  for (const ticker of rank(purchases, 'ticker').map((item) => item.name)) {
    const tickerRows = datedPurchases.filter((row) => row.ticker === ticker).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    const peopleInWindow = new Set();
    for (let index = 0; index < tickerRows.length; index += 1) {
      const start = new Date(tickerRows[index].tradeDate).getTime();
      const end = new Date(tickerRows[Math.min(tickerRows.length - 1, index + 2)].tradeDate).getTime();
      if (tickerRows.length >= 3 && Number.isFinite(start) && Number.isFinite(end) && end - start <= 14 * 86400000) {
        tickerRows.slice(index, index + 3).forEach((row) => peopleInWindow.add(row.politician));
      }
    }
    if (peopleInWindow.size >= 3) clusteredBuys.push({ ticker, count: peopleInWindow.size, politicians: [...peopleInWindow].slice(0, 5), latestTradeDate: tickerRows.at(-1)?.tradeDate || null });
  }
  const delays = validRows.map((row) => row.delayDays).filter((value) => Number.isFinite(value));
  return {
    rowCount: validRows.length,
    personCount: people.length,
    purchaseCount: purchases.length,
    saleCount: sales.length,
    purchaseRate: validRows.length ? purchases.length / validRows.length * 100 : null,
    averageDelayDays: delays.length ? delays.reduce((sum, value) => sum + value, 0) / delays.length : null,
    latestDisclosureDate: validRows.map((row) => row.disclosedDate).sort().at(-1) || null,
    topTickers: rank(validRows, 'ticker'),
    topPoliticians: rank(validRows, 'politician'),
    clusteredBuys: clusteredBuys.slice(0, 8),
    people,
  };
}

async function fetchCapitolMarketsRecent() {
  const html = await fetchText('https://capitolmarkets.org/filings', {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.8',
      Referer: 'https://capitolmarkets.org/',
      'User-Agent': BROWSER_USER_AGENT,
    },
    timeoutMs: 10000,
    attempts: 2,
  });
  const allRows = parseCapitolMarketsFilingRows(html);
  if (!allRows.length) throw new Error('Capitol Markets 公开披露页没有解析到带日期的记录');
  const end = new Date();
  const start = new Date(end.getTime() - 30 * 86400000);
  const rows = allRows.filter((row) => {
    const timestamp = new Date(row.disclosedDate).getTime();
    return Number.isFinite(timestamp) && timestamp >= start.getTime() && timestamp <= end.getTime() + 86400000;
  });
  if (!rows.length) throw new Error('Capitol Markets 当前页面没有最近 30 天披露');
  const summary = summarizeCapitolFilingRows(rows);
  const visibleCount = decodeCapitolHtml(html).match(/Showing\s+\d+[–-]\d+\s+of\s+([\d,]+)/i)?.[1];
  if (visibleCount) summary.totalDisclosedTrades = Number(visibleCount.replace(/,/g, ''));
  const dates = rows.map((row) => row.disclosedDate).sort();
  return {
    provider: 'Capitol Markets public filings fallback',
    source: 'Capitol Markets 公开披露页（第三方汇总）',
    sourceWarning: 'Capitol Trades 原站当前需要浏览器验证；这里按披露日筛选最近 30 天，并显示交易日供核对。第三方页面声明数据来自 House / Senate 官方披露，重要记录仍建议回到官方原文确认。',
    fetchedAt: new Date().toISOString(),
    asOf: dates.at(-1) || null,
    window: { days: 30, basis: 'disclosureDate', from: dates[0] || start.toISOString().slice(0, 10), to: dates.at(-1) || end.toISOString().slice(0, 10) },
    summary,
    rows,
    people: summary.people,
    featuredMembers: [],
    sourceLinks: {
      fallback: 'https://capitolmarkets.org/filings',
      capitolMarkets: 'https://capitolmarkets.org/filings',
      capitolTrades: 'https://www.capitoltrades.com/trades',
      house: 'https://disclosures-clerk.house.gov/FinancialDisclosure/ViewReport',
      senate: 'https://efdsearch.senate.gov/search/home/',
    },
  };
}

function summarizeCapitolTraderRows(rows) {
  const validRows = Array.isArray(rows) ? rows : [];
  const purchases = validRows.filter((row) => row.type === '买入');
  const sales = validRows.filter((row) => row.type === '卖出');
  const rank = (items, key) => {
    const groups = new Map();
    items.forEach((item) => {
      const value = String(item[key] || '').trim();
      if (!value) return;
      groups.set(value, (groups.get(value) || 0) + 1);
    });
    return [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
      .map(([name, count]) => ({ name, count }));
  };
  const datedPurchases = purchases.filter((row) => row.tradeDate);
  const clusteredBuys = [];
  for (const ticker of rank(purchases, 'ticker').map((item) => item.name)) {
    const tickerRows = datedPurchases.filter((row) => row.ticker === ticker).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
    const windowRows = tickerRows.filter((row, index) => {
      const start = new Date(row.tradeDate).getTime();
      const end = new Date(tickerRows[Math.min(tickerRows.length - 1, index + 2)]?.tradeDate || row.tradeDate).getTime();
      return tickerRows.length >= 3 && Number.isFinite(start) && Number.isFinite(end) && end - start <= 14 * 86400000;
    });
    const people = [...new Set(windowRows.map((row) => row.politician).filter(Boolean))];
    if (people.length >= 3) clusteredBuys.push({ ticker, count: people.length, politicians: people.slice(0, 5), latestTradeDate: windowRows.at(-1)?.tradeDate || null });
  }
  const delays = validRows.map((row) => row.delayDays).filter((value) => Number.isFinite(value));
  const latestDisclosureDate = validRows.map((row) => row.disclosedDate).filter(Boolean).sort().at(-1) || null;
  return {
    rowCount: validRows.length,
    purchaseCount: purchases.length,
    saleCount: sales.length,
    purchaseRate: validRows.length ? purchases.length / validRows.length * 100 : null,
    averageDelayDays: delays.length ? delays.reduce((sum, value) => sum + value, 0) / delays.length : null,
    latestDisclosureDate,
    topTickers: rank(validRows, 'ticker'),
    topPoliticians: rank(validRows, 'politician'),
    clusteredBuys: clusteredBuys.slice(0, 8),
  };
}

async function fetchCapitolTradesSummary() {
  try {
    return await fetchCapitolMarketsRecent();
  } catch {}
  const html = await fetchText('https://capitoltrader.com/latest-trades', {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.8',
      Referer: 'https://capitoltrader.com/',
      'User-Agent': BROWSER_USER_AGENT,
    },
    timeoutMs: 10000,
    attempts: 2,
  });
  const rows = parseCapitolTraderRows(html).slice(0, 120);
  if (!rows.length) throw new Error('议员交易公开页没有解析到最新披露');
  const summary = summarizeCapitolTraderRows(rows);
  const totalMatch = decodeCapitolHtml(html).match(/([\d,]+)\s+disclosed trades/i);
  if (totalMatch) summary.totalDisclosedTrades = Number(totalMatch[1].replace(/,/g, ''));
  let featuredMembers = [];
  try {
    const profileHtml = await fetchText('https://capitoltrader.com/congressman/nancy-pelosi', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.8',
        Referer: 'https://capitoltrader.com/latest-trades',
        'User-Agent': BROWSER_USER_AGENT,
      },
      timeoutMs: 8000,
      attempts: 1,
    });
    const profileRows = parseCapitolTraderProfileRows(profileHtml, 'Nancy Pelosi');
    if (profileRows.length) featuredMembers = [{ name: 'Nancy Pelosi', rows: profileRows, sourceUrl: 'https://capitoltrader.com/congressman/nancy-pelosi' }];
  } catch {}
  return {
    provider: 'Capitol Trader public fallback',
    source: 'Capitol Trader 公开页（第三方汇总）',
    sourceWarning: 'Capitol Trades 原站当前需要浏览器验证；此处显示的是第三方公开汇总，建议与官方披露原文交叉核对。',
    fetchedAt: new Date().toISOString(),
    asOf: summary.latestDisclosureDate || rows[0]?.disclosedDate || null,
    summary,
    rows,
    featuredMembers,
    sourceLinks: {
      fallback: 'https://capitoltrader.com/latest-trades',
      capitolTrades: 'https://www.capitoltrades.com/trades',
      house: 'https://disclosures-clerk.house.gov/FinancialDisclosure/ViewReport',
      senate: 'https://efdsearch.senate.gov/search/home/',
    },
  };
}

function quoteFreshness(source, quoteTime = null) {
  if (source === 'Tencent' || source === 'tencent-quote-index' || source === 'tencent-etf-realtime') return 'realtime';
  if (source === 'sse-official-realtime' || source === 'sina-option-realtime' || source === 'sina-quote-index') return 'realtime';
  if (source === 'CBOE' || source === 'Yahoo') return 'delayed';
  if (source === 'szse-official-close' || source === 'sse-official-close') return 'official-close';
  return quoteTime ? 'delayed' : 'unknown';
}

function withQuoteMeta(payload, { symbol, source, quoteTime = null, currency = null, assetType = 'stock', stale = false, staleReason = null } = {}) {
  return {
    ...payload,
    symbol: symbol || payload.symbol || payload.ticker || null,
    assetType: payload.assetType || assetType,
    currency: payload.currency || currency || null,
    source: payload.source || source || null,
    quoteTime: payload.quoteTime || quoteTime || null,
    receivedAt: payload.receivedAt || new Date().toISOString(),
    freshness: payload.freshness || quoteFreshness(payload.source || source, payload.quoteTime || quoteTime),
    stale: payload.stale ?? stale,
    staleReason: payload.staleReason || staleReason || null,
  };
}

async function fetchCboeStockQuote(ticker) {
  const data = await fetchJson(
    `https://cdn.cboe.com/api/global/delayed_quotes/options/${encodeURIComponent(ticker)}.json`,
    { headers: { 'User-Agent': BROWSER_USER_AGENT }, timeoutMs: 2500, attempts: 1 }
  );
  const quote = data?.data || {};
  const price = finiteNumber(quote.current_price) ?? finiteNumber(quote.close) ?? finiteNumber(quote.prev_day_close);
  if (!(price > 0)) return null;
  const quoteTime = quote.quote_time || quote.timestamp || quote.last_updated || null;
  return withQuoteMeta({ name: quote.company_name || quote.symbol_name || null, price }, {
    symbol: ticker,
    source: 'CBOE',
    quoteTime,
    currency: 'USD',
  });
}

async function fetchSinaUsStockQuote(ticker) {
  const code = String(ticker || '').trim().toLowerCase().replace(/\./g, '$');
  if (!code) return null;
  const buffer = await fetchUpstream(`https://hq.sinajs.cn/list=gb_${encodeURIComponent(code)}`, {
    headers: { Accept: '*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://finance.sina.com.cn/' },
    timeoutMs: 2500,
    attempts: 1,
  }, 'arrayBuffer');
  const text = new TextDecoder('gb18030').decode(buffer);
  const quoted = /="([^"]+)"/.exec(text)?.[1];
  const fields = quoted?.split(',') || [];
  const price = marketNumber(fields[1]);
  if (!(price > 0)) return null;
  const quoteTime = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(String(fields[3] || '').trim())
    ? String(fields[3]).trim()
    : null;
  return withQuoteMeta({
    name: fields[0] || null,
    price,
    previousClose: marketNumber(fields[26]),
    quoteTime,
  }, {
    symbol: ticker,
    source: 'Sina',
    quoteTime,
    currency: 'USD',
  });
}

async function fetchNasdaqOptionChainAsCboe(ticker) {
  const upperTicker = String(ticker || '').trim().toUpperCase();
  const now = new Date();
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() + 270);
  const fromDate = now.toISOString().slice(0, 10);
  const toDate = end.toISOString().slice(0, 10);

  const results = await Promise.allSettled(['etf', 'stocks'].map(async (assetClass) => {
    const url = new URL(`https://api.nasdaq.com/api/quote/${encodeURIComponent(upperTicker)}/option-chain`);
    url.searchParams.set('assetclass', assetClass);
    url.searchParams.set('fromdate', fromDate);
    url.searchParams.set('todate', toDate);
    url.searchParams.set('limit', '3000');
    url.searchParams.set('money', 'all');
    const payload = await fetchJson(url.toString(), {
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Origin: 'https://www.nasdaq.com',
        Referer: 'https://www.nasdaq.com/',
        'User-Agent': BROWSER_USER_AGENT,
      },
      timeoutMs: 6500,
      attempts: 1,
    });
    const rows = payload?.data?.table?.rows;
    if (!Array.isArray(rows) || !rows.length) return null;
    return { assetClass, data: payload.data, rows };
  }));

  const hit = results
    .filter((item) => item.status === 'fulfilled' && item.value)
    .map((item) => item.value)
    .sort((a, b) => b.rows.length - a.rows.length)[0];
  if (!hit) throw new Error(`Nasdaq ${upperTicker} 期权链为空`);

  const lastTradeText = String(hit.data?.lastTrade || '');
  let currentPrice = marketNumber(/\$\s*([\d,.]+)/.exec(lastTradeText)?.[1]);
  const asOfMatch = /AS OF\s+([^)]+)/i.exec(lastTradeText);
  const quoteTime = asOfMatch ? asOfMatch[1].trim() : null;
  if (!(currentPrice > 0)) {
    const q = await fetchTencentQuote(`us${upperTicker}`, { symbol: upperTicker, currency: 'USD', timeoutMs: 2500 }).catch(() => null);
    currentPrice = q?.price || null;
  }

  const options = [];
  let currentExpiryIso = '';
  const nowMs = Date.now();
  const riskFreeRate = 0.045;

  for (const row of hit.rows) {
    if (row?.expirygroup) {
      const parsedMs = Date.parse(`${row.expirygroup} UTC`);
      if (Number.isFinite(parsedMs)) {
        currentExpiryIso = new Date(parsedMs).toISOString().slice(0, 10);
      }
      continue;
    }
    const strike = marketNumber(row?.strike);
    if (!(strike > 0)) continue;

    let yyMMdd = '';
    let strikePad = String(Math.round(strike * 1000)).padStart(8, '0');
    const urlMatch = /(\d{6})([cp])(\d{8})$/i.exec(String(row?.drillDownURL || ''));
    if (urlMatch) {
      yyMMdd = urlMatch[1];
      strikePad = urlMatch[3];
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(currentExpiryIso)) {
      yyMMdd = `${currentExpiryIso.slice(2, 4)}${currentExpiryIso.slice(5, 7)}${currentExpiryIso.slice(8, 10)}`;
    } else {
      continue;
    }
    const expiryIso = `20${yyMMdd.slice(0, 2)}-${yyMMdd.slice(2, 4)}-${yyMMdd.slice(4, 6)}`;
    const years = Math.max(1 / 365, (Date.parse(`${expiryIso}T21:00:00Z`) - nowMs) / (365 * 86400000));

    for (const [side, prefix] of [['C', 'c_'], ['P', 'p_']]) {
      const bid = marketNumber(row[`${prefix}Bid`]) ?? 0;
      const ask = marketNumber(row[`${prefix}Ask`]) ?? 0;
      const last = marketNumber(row[`${prefix}Last`]) ?? 0;
      const volume = marketNumber(row[`${prefix}Volume`]) ?? 0;
      const oi = marketNumber(row[`${prefix}Openinterest`]) ?? 0;
      if (!(bid > 0 || ask > 0 || last > 0 || oi > 0)) continue;

      const mid = (bid > 0 && ask > 0 && ask >= bid)
        ? (bid + ask) / 2
        : (last > 0 ? last : (ask > 0 ? ask : bid));
      let iv = null;
      let delta = null;
      if (currentPrice > 0 && mid > 0) {
        iv = impliedVol(side, mid, currentPrice, strike, years, riskFreeRate, 0);
        if (iv != null) {
          delta = bsValue(side, currentPrice, strike, years, riskFreeRate, 0, iv)?.delta ?? null;
        }
      }
      options.push({
        option: `${upperTicker}${yyMMdd}${side}${strikePad}`,
        bid,
        ask,
        last_trade_price: last,
        volume,
        open_interest: oi,
        iv: iv != null ? Number(iv.toFixed(4)) : null,
        delta: delta != null ? Number(delta.toFixed(4)) : null,
      });
    }
  }
  if (!options.length) throw new Error(`Nasdaq ${upperTicker} 期权链解析为空`);

  return {
    data: {
      current_price: currentPrice,
      close: currentPrice,
      quote_time: quoteTime,
      options,
    },
    symbol: upperTicker,
    assetType: 'option-chain',
    currency: 'USD',
    source: 'Nasdaq',
    quoteTime,
    receivedAt: new Date().toISOString(),
    freshness: 'delayed',
    stale: false,
  };
}

async function fetchOptionChartsOptionChain(ticker, opts = {}) {
  const mode = opts?.mode === 'leaps' ? 'leaps' : 'wheel';
  const upperTicker = String(ticker || '').trim().toUpperCase();
  const baseHeaders = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,*/*',
    Referer: `https://optioncharts.io/options/${encodeURIComponent(upperTicker)}/option-chain`,
  };
  const [shellHtml, infoHtml, priceHtml] = await Promise.all([
    fetchText(`https://optioncharts.io/async/option_chain?ticker=${encodeURIComponent(upperTicker)}&chart_page=shell`, {
      headers: baseHeaders,
      timeoutMs: 4500,
      attempts: 1,
    }),
    fetchText(`https://optioncharts.io/async/options_ticker_info?ticker=${encodeURIComponent(upperTicker)}&chart_page=shell`, {
      headers: baseHeaders,
      timeoutMs: 3500,
      attempts: 1,
    }).catch(() => ''),
    fetchText(`https://optioncharts.io/async/stock_price_widget?ticker=${encodeURIComponent(upperTicker)}`, {
      headers: baseHeaders,
      timeoutMs: 3500,
      attempts: 1,
    }).catch(() => ''),
  ]);

  const expTokens = [...new Set(String(shellHtml || '').match(/20\d{2}-\d{2}-\d{2}:[a-z]/g) || [])];
  if (!expTokens.length) throw new Error(`OptionCharts ${upperTicker} 无可用到期日`);

  const pricePlain = String(priceHtml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  let currentPrice = marketNumber(pricePlain.match(/\b([0-9][0-9,]*\.\d+)\s*USD\b/i)?.[1]);
  const quoteTime = (
    pricePlain.match(/(?:As of|At close:?)\s+([A-Z][a-z]{2}\s+\d{1,2},?\s+\d{1,2}:\d{2}\s*(?:AM|PM)\s*(?:EST|EDT|ET))/i)?.[1]
    || pricePlain.match(/At close:\s*([^()]+?)(?:\s*\(\(\)|$)/i)?.[1]
    || null
  )?.trim() || null;
  const marketStatus = pricePlain.match(/\b(Market Open|Market Closed|Pre-Market|After Hours)\b/i)?.[1] || null;
  if (!(currentPrice > 0)) {
    const q = await fetchTencentQuote(`us${upperTicker}`, { symbol: upperTicker, currency: 'USD', timeoutMs: 2200 }).catch(() => null);
    currentPrice = q?.price || null;
  }

  const infoPlain = String(infoHtml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const iv30 = finiteNumber(infoPlain.match(/30-day implied volatility of\s*([\d.]+)%/i)?.[1]);
  const rangeMatch = infoPlain.match(/ranged from\s*([\d.]+)%\s*on[^%]+to\s*([\d.]+)%/i);
  const iv30Low = finiteNumber(rangeMatch?.[1]);
  const iv30High = finiteNumber(rangeMatch?.[2]);

  // 按模式筛选到期日：
  // wheel 模式优先覆盖 3-14 天周度/双周度（备兑卖 Call 主力窗口，避免被 0-2DTE 挤掉）+ 15-65 天卖 Put 窗口 + 66-150 天季月；
  // leaps 模式覆盖 270-600 天远期。
  const nowMs = Date.now();
  const tokenized = expTokens.map((token) => {
    const dateStr = token.slice(0, 10);
    const ts = Date.parse(`${dateStr}T16:00:00Z`);
    const dow = new Date(ts).getUTCDay(); // 5 = Fri, 4 = Thu (节假日提前)
    return {
      token,
      dte: Math.round((ts - nowMs) / 86400000),
      isWeeklyAnchor: dow === 5 || dow === 4 || token.endsWith(':m'),
    };
  });
  let selectedExps = [];
  if (mode === 'leaps') {
    selectedExps = tokenized.filter((item) => item.dte >= 270 && item.dte <= 600).slice(0, 8).map((item) => item.token);
    if (!selectedExps.length) selectedExps = expTokens.slice(-4);
  } else {
    const weekly3to14 = tokenized.filter((item) => item.dte >= 3 && item.dte <= 14);
    const nearPreferred = [
      ...weekly3to14.filter((item) => item.isWeeklyAnchor),
      ...weekly3to14.filter((item) => !item.isWeeklyAnchor),
    ].slice(0, 4);
    const immediate = tokenized.filter((item) => item.dte >= 0 && item.dte < 3).slice(0, 1);
    const wheel = tokenized.filter((item) => item.dte >= 15 && item.dte <= 65).slice(0, 6);
    const mid = tokenized.filter((item) => item.dte >= 66 && item.dte <= 150).slice(0, 2);
    selectedExps = [...new Set([...immediate, ...nearPreferred, ...wheel, ...mid].map((item) => item.token))].slice(0, 12);
    if (!selectedExps.length) selectedExps = expTokens.slice(0, 8);
  }
  const pageResults = await Promise.allSettled(selectedExps.map((expToken) => fetchText(
    `https://optioncharts.io/async/option_chain?ticker=${encodeURIComponent(upperTicker)}&expiration_dates=${encodeURIComponent(expToken)}&view=list&columns=last%2Cbid%2Cask%2Cvolume%2Coi%2Civ%2Cdelta`,
    { headers: baseHeaders, timeoutMs: 4500, attempts: 1 },
  )));

  const parsePercent = (raw) => {
    const num = marketNumber(String(raw || '').replace(/%/g, ''));
    return num != null ? Number((num / 100).toFixed(4)) : null;
  };
  const byOcc = new Map();
  for (const result of pageResults) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const html = result.value;
    const trMatches = html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
    for (const match of trMatches) {
      const tr = match[1];
      const occ = /\/option\/contract\/([A-Z0-9]+)/.exec(tr)?.[1];
      if (!occ || !/(\d{6})([CP])(\d{8})$/.test(occ)) continue;
      const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
        .map((c) => c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      // 列顺序：Strike | Last | Bid | Ask | Volume | OI | IV | Delta
      if (cells.length < 8) continue;
      const last = marketNumber(cells[1]) ?? 0;
      const bid = marketNumber(cells[2]) ?? 0;
      const ask = marketNumber(cells[3]) ?? 0;
      const volume = marketNumber(cells[4]) ?? 0;
      const oi = marketNumber(cells[5]) ?? 0;
      if (!(bid > 0 || ask > 0 || last > 0 || oi > 0)) continue;
      const iv = parsePercent(cells[6]);
      const delta = marketNumber(cells[7]);
      byOcc.set(occ, {
        option: occ,
        bid,
        ask,
        last_trade_price: last,
        volume,
        open_interest: oi,
        iv,
        delta: delta != null ? Number(delta.toFixed(4)) : null,
      });
    }
  }
  const options = [...byOcc.values()];
  if (!options.length) throw new Error(`OptionCharts ${upperTicker} 期权链解析为空`);

  return {
    data: {
      current_price: currentPrice,
      close: currentPrice,
      quote_time: quoteTime,
      market_status: marketStatus,
      iv30,
      iv30_one_year_high: iv30High,
      iv30_one_year_low: iv30Low,
      options,
    },
    symbol: upperTicker,
    assetType: 'option-chain',
    currency: 'USD',
    source: 'OptionCharts',
    quoteTime,
    marketStatus,
    receivedAt: new Date().toISOString(),
    freshness: 'delayed',
    stale: false,
  };
}

async function fetchExchangeRateQuote(ticker) {
  const match = /^([A-Z]{3})([A-Z]{3})=X$/.exec(String(ticker || '').toUpperCase());
  if (!match) return null;
  const [, base, target] = match;
  const data = await fetchJson(`https://open.er-api.com/v6/latest/${base}`, {
    headers: { 'User-Agent': BROWSER_USER_AGENT },
    timeoutMs: 4500,
    attempts: 1,
  });
  const price = finiteNumber(data?.rates?.[target]);
  if (!(price > 0)) return null;
  return withQuoteMeta({ name: `${base}/${target}`, price }, {
    symbol: ticker,
    source: 'ExchangeRate',
    currency: target,
  });
}

// “压舱石”监控数据：930955 的 PE / 股息率优先取中证指数官方数据文件，
// 10 年期国债并行取新浪 CN10YT 与东方财富中债收益率曲线（RPTA_WEB_TREASURYYIELD），ETF.run 补充 PB。
function anchorScaled(value, threshold = 20) {
  const n = finiteNumber(value);
  if (!(n > 0)) return null;
  return Math.abs(n) > threshold ? n / 100 : n;
}

async function fetchSinaAnchorBondYield() {
  const raw = await fetchText('https://hq.sinajs.cn/list=globalbd_cn10yt', {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Referer: 'https://stock.finance.sina.com.cn/forex/globalbd/cn10yt.html',
    },
    timeoutMs: 2200,
    attempts: 1,
  });
  const match = /globalbd_cn10yt="([^"]*)"/.exec(raw);
  const fields = match ? match[1].split(',') : [];
  const value = finiteNumber(fields[1]);
  if (!(value > 0)) throw new Error('新浪 CN10YT 无有效收益率');
  return {
    value,
    quoteTime: fields[12] && fields[13] ? `${fields[12]}T${fields[13]}+08:00` : null,
    source: 'Sina CN10YT',
  };
}

async function fetchEastmoneyAnchorBondYield() {
  const payload = await fetchJson(
    'https://datacenter.eastmoney.com/api/data/get?type=RPTA_WEB_TREASURYYIELD&sty=ALL&p=1&ps=5&st=SOLAR_DATE&sr=-1',
    {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://data.eastmoney.com/',
      },
      timeoutMs: 3500,
      attempts: 1,
    },
  );
  const rows = Array.isArray(payload?.result?.data) ? payload.result.data : [];
  const latest = rows.find((row) => finiteNumber(row?.EMM00166466) > 0);
  const value = finiteNumber(latest?.EMM00166466);
  if (!(value > 0)) throw new Error('东财中债 10Y 收益率为空');
  const dateStr = String(latest?.SOLAR_DATE || '').slice(0, 10);
  return {
    value: Number(value.toFixed(4)),
    quoteTime: /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : null,
    source: 'ChinaBond 10Y (Eastmoney)',
  };
}

async function fetchCsIndexAnchorValuation() {
  const now = new Date();
  const start = new Date(now.getTime() - 20 * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
  const end = now.toISOString().slice(0, 10).replace(/-/g, '');
  const [perfPayload, indicatorBuffer] = await Promise.all([
    fetchJson(`https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode=930955&startDate=${start}&endDate=${end}`, {
      headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
      timeoutMs: 6500,
      attempts: 1,
    }).catch(() => null),
    fetchUpstream('https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/930955indicator.xls', {
      headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/vnd.ms-excel' },
      timeoutMs: 6500,
      attempts: 1,
    }, 'arrayBuffer').catch(() => null),
  ]);
  const perfRows = Array.isArray(perfPayload?.data) ? perfPayload.data : [];
  const perf = [...perfRows].sort((a, b) => String(b.tradeDate || '').localeCompare(String(a.tradeDate || '')))[0] || {};
  let indicator = {};
  if (indicatorBuffer && indicatorBuffer.byteLength <= 1024 * 1024) {
    try {
      const workbook = XLSX.read(Buffer.from(indicatorBuffer), {
        type: 'buffer',
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
      });
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, raw: true });
      const row = rows.slice(1).find(item => String(item?.[1] || '') === '930955') || rows[1] || [];
      indicator = {
        date: row[0] ? String(row[0]) : null,
        pe: finiteNumber(row[6]),
        dividendYield: finiteNumber(row[9]) ?? finiteNumber(row[8]),
      };
    } catch (error) {
      console.warn('CSIndex indicator parse:', error.message);
    }
  }
  const indexPE = indicator.pe ?? finiteNumber(perf.peg);
  const dividendYield = indicator.dividendYield;
  if (indexPE == null && dividendYield == null) throw new Error('中证指数官方估值暂时不可用');
  return {
    indexPE,
    dividendYield,
    asOf: indicator.date || perf.tradeDate || null,
    source: 'CSIndex official',
    sourceLinks: {
      index: 'https://www.csindex.com.cn/zh-CN/indices/index-detail/930955#/indices/family/detail?indexCode=930955',
      indicator: 'https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/930955indicator.xls',
    },
  };
}

// 中证指数的日频 indicator 文件不提供 PB；同时在部分云函数出口可能访问缓慢，
// 因此 ETF.run 公开估值页既提供 PB，也作为 PE / 股息率 的可靠备份源。
async function fetchEtfRunAnchorPb() {
  const raw = await fetchText('https://www.etf.run/index/CSI/930955', {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml',
      Referer: 'https://www.etf.run/',
    },
    timeoutMs: 5000,
    attempts: 1,
  });
  const value = finiteNumber(raw.match(/最新市净率<\/span><span[^>]*>([\d.]+)<\/span>/)?.[1])
    ?? finiteNumber(raw.match(/PB[：:]\s*([\d.]+)倍/)?.[1]);
  const pe = finiteNumber(raw.match(/最新市盈率<\/span><span[^>]*>([\d.]+)<\/span>/)?.[1])
    ?? finiteNumber(raw.match(/PE[：:]\s*([\d.]+)倍/)?.[1]);
  const dividendYield = finiteNumber(raw.match(/股息率<\/span><span[^>]*>([\d.]+)%/)?.[1])
    ?? finiteNumber(raw.match(/股息率[：:]\s*([\d.]+)%/)?.[1]);
  if (!(value > 0) && !(pe > 0) && !(dividendYield > 0)) throw new Error('ETF.run 估值无有效值');
  const asOf = (raw.match(/更新时间[：:]\s*(\d{4}[-/]\d{2}[-/]\d{2})/)?.[1] || '').replace(/[-/]/g, '') || null;
  return { value, pe, dividendYield, asOf, source: 'ETF.run' };
}

async function fetchAnchorDividendHistory() {
  // 东方财富 pingzhongdata 近期去掉了 unitMoney 中的具体派息数字（变成“每10份派现金元”），
  // 因此主源改用天天基金官方分红送配页（fhsp_159307.html），并结合 pingzhongdata 净值曲线补齐除权前参考净值。
  const [f10Raw, pzRaw] = await Promise.all([
    fetchText('https://fundf10.eastmoney.com/fhsp_159307.html', {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*',
        Referer: 'https://fundf10.eastmoney.com/',
      },
      timeoutMs: 9000,
      attempts: 1,
    }).catch(() => ''),
    fetchText('https://fund.eastmoney.com/pingzhongdata/159307.js', {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/javascript,text/plain,*/*',
        Referer: 'https://fund.eastmoney.com/159307.html',
      },
      timeoutMs: 7000,
      attempts: 1,
    }).catch(() => ''),
  ]);

  // 提取历史净值序列，用于给每次分红匹配除权日前一个交易日的单位净值
  const navByDate = [];
  const trendText = pzRaw.match(/var\s+Data_netWorthTrend\s*=\s*(\[[\s\S]*?\]);/)?.[1];
  if (trendText) {
    try {
      const trend = JSON.parse(trendText);
      for (const item of Array.isArray(trend) ? trend : []) {
        const y = finiteNumber(item?.y);
        if (y > 0 && item?.x > 0) {
          const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(item.x));
          navByDate.push({ date: d, nav: y });
        }
      }
      navByDate.sort((a, b) => a.date.localeCompare(b.date));
    } catch {}
  }
  const navBefore = (exDate) => {
    let best = null;
    for (const row of navByDate) {
      if (row.date < exDate) best = row.nav;
      else break;
    }
    return best ?? navByDate.find((row) => row.date === exDate)?.nav ?? null;
  };

  let events = [];
  if (f10Raw) {
    const trMatches = [...f10Raw.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const match of trMatches) {
      const text = match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
      if (!dates || dates.length < 2) continue;
      // 表格列：年份 | 权益登记日 | 除息日 | 每份分红 | 分红发放日
      const exDate = dates[1];
      const per10 = finiteNumber(text.match(/每10份派现金\s*([\d.]+)\s*元/)?.[1]);
      const per1 = finiteNumber(text.match(/每份派现金\s*([\d.]+)\s*元/)?.[1]);
      const perShare = per1 > 0 ? per1 : (per10 > 0 ? Number((per10 / 10).toFixed(6)) : null);
      if (!(perShare > 0)) continue;
      const desc = text.match(/每(?:10)?份派现金\s*[\d.]+\s*元/)?.[0] || `每份派现金${perShare}元`;
      events.push({
        id: `159307-${exDate}`,
        exDate,
        perShare,
        referencePrice: navBefore(exDate),
        description: desc,
      });
    }
  }

  // 若 f10 页面不可用，再回退解析 pingzhongdata 的 unitMoney
  if (!events.length && trendText) {
    try {
      const trend = JSON.parse(trendText);
      events = (Array.isArray(trend) ? trend : [])
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => typeof item?.unitMoney === 'string' && item.unitMoney.includes('分红'))
        .map(({ item, index }) => {
          const per10 = finiteNumber(item.unitMoney.match(/每10份派现金\s*([\d.]+)\s*元/)?.[1]);
          const per1 = finiteNumber(item.unitMoney.match(/每份派现金\s*([\d.]+)\s*元/)?.[1]);
          const perShare = per1 > 0 ? per1 : (per10 > 0 ? Number((per10 / 10).toFixed(6)) : null);
          if (!(perShare > 0) || !(item.x > 0)) return null;
          const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(item.x));
          return {
            id: `159307-${date}`,
            exDate: date,
            perShare,
            referencePrice: finiteNumber(trend[index - 1]?.y) ?? finiteNumber(item.y),
            description: item.unitMoney,
          };
        })
        .filter(Boolean);
    } catch {}
  }

  const deduped = [...new Map(events.map((item) => [item.exDate, item])).values()]
    .sort((a, b) => a.exDate.localeCompare(b.exDate));
  if (!deduped.length) throw new Error('159307 暂无可识别分红记录');
  return {
    symbol: '159307.SZ',
    events: deduped,
    asOf: deduped.at(-1)?.exDate || null,
    source: 'Eastmoney F10 dividend history',
    sourceLink: 'https://fundf10.eastmoney.com/fhsp_159307.html',
    stale: false,
  };
}

async function fetchAnchorMetrics() {
  const lastVerifiedAnchorSnapshot = {
    indexPE: 8.52,
    dividendYield: 4.86,
    bond10Y: 1.506,
    asOf: '20261218',
  };
  const headers = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://quote.eastmoney.com/',
  };
  // push2.eastmoney 在部分云出口容易超时，缩短为 1.8s 避免把整个接口拖到 6 秒以上。
  const indexRequest = fetchJson(
    'https://push2.eastmoney.com/api/qt/stock/get?secid=2.930955&fields=f58,f43,f57,f162,f164,f167,f173,f124',
    { headers, timeoutMs: 1800, attempts: 1 },
  ).catch(() => null);
  const sinaBondRequest = fetchSinaAnchorBondYield().catch(() => null);
  const emBondRequest = fetchEastmoneyAnchorBondYield().catch(() => null);
  const csIndexRequest = fetchCsIndexAnchorValuation().catch(() => null);
  const pbRequest = fetchEtfRunAnchorPb().catch(() => null);
  const [indexPayload, sinaBondPayload, emBondPayload, csIndex, pbPayload] = await Promise.all([
    indexRequest, sinaBondRequest, emBondRequest, csIndexRequest, pbRequest,
  ]);
  const bondPayload = sinaBondPayload?.value > 0 ? sinaBondPayload : (emBondPayload?.value > 0 ? emBondPayload : null);
  const index = indexPayload?.data || {};
  const indexPE = csIndex?.indexPE ?? anchorScaled(index.f164 ?? index.f162) ?? pbPayload?.pe ?? null;
  const indexPB = anchorScaled(index.f167, 5) ?? pbPayload?.value ?? null;
  const dividendYield = csIndex?.dividendYield ?? anchorScaled(index.f173) ?? pbPayload?.dividendYield ?? null;
  // f43 是指数点位，不是债券收益率；新浪失败时必须走已验证快照，
  // 不能把 930955 的点位误当成 CN10Y 百分比。
  const bond10Y = bondPayload?.value ?? null;
  const stale = indexPE == null || dividendYield == null || bond10Y == null;
  const resolvedPE = indexPE ?? lastVerifiedAnchorSnapshot.indexPE;
  const resolvedDividendYield = dividendYield ?? lastVerifiedAnchorSnapshot.dividendYield;
  const resolvedBond10Y = bond10Y ?? lastVerifiedAnchorSnapshot.bond10Y;
  const liveSource = [
    csIndex?.source || (pbPayload?.pe || pbPayload?.dividendYield ? pbPayload.source : null),
    bondPayload?.source,
    indexPB != null ? (anchorScaled(index.f167, 5) != null ? 'Eastmoney PB' : 'ETF.run PB') : null,
  ].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' + ');
  return {
    indexCode: '930955',
    indexName: '中证红利低波100',
    etfCode: '159307',
    indexPE: resolvedPE,
    indexPB,
    dividendYield: resolvedDividendYield,
    bond10Y: resolvedBond10Y,
    spread: resolvedDividendYield - resolvedBond10Y,
    asOf: csIndex?.asOf || pbPayload?.asOf || bondPayload?.quoteTime || lastVerifiedAnchorSnapshot.asOf,
    source: stale ? `${liveSource || '官方数据'} · 最近已验证快照` : liveSource,
    stale,
    warning: stale ? '部分上游行情暂时不可用，已使用最近一次中证/新浪已验证快照；恢复后会自动更新。' : null,
    sourceLinks: {
      index: csIndex?.sourceLinks?.index || 'https://quote.eastmoney.com/zz/2.930955.html',
      bond: 'https://stock.finance.sina.com.cn/forex/globalbd/cn10yt.html',
      chinabond: 'https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/showCbrc',
      pb: 'https://www.etf.run/index/CSI/930955',
    },
  };
}

function parseUsSlashDate(raw) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(raw || '').trim());
  if (!match) return null;
  return `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
}

async function fetchTreasuryYieldCurveRows(years = 10) {
  const currentYear = new Date().getUTCFullYear();
  const targetYears = Array.from({ length: years }, (_, idx) => currentYear - idx);
  const results = await Promise.allSettled(targetYears.map(async (year) => {
    const url = `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
    const csv = await fetchText(url, {
      headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'text/csv,text/plain,*/*' },
      timeoutMs: 6500,
      attempts: 1,
    });
    const lines = String(csv || '').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines.shift().split(',').map((h) => h.replace(/^"|"$/g, '').trim());
    const dateIdx = headers.findIndex((h) => h.toLowerCase() === 'date');
    const oneIdx = headers.findIndex((h) => /^1\s*yr$/i.test(h));
    const tenIdx = headers.findIndex((h) => /^10\s*yr$/i.test(h));
    if (dateIdx < 0 || oneIdx < 0 || tenIdx < 0) return [];
    return lines.map((line) => {
      const fields = line.split(',').map((f) => f.replace(/^"|"$/g, '').trim());
      const date = parseUsSlashDate(fields[dateIdx]);
      const oneY = fields[oneIdx] === '' ? null : finiteNumber(fields[oneIdx]);
      const tenY = fields[tenIdx] === '' ? null : finiteNumber(fields[tenIdx]);
      if (!date || oneY == null || tenY == null) return null;
      return { date, tenY, oneY };
    }).filter(Boolean);
  }));
  const byDate = new Map();
  results.forEach((res) => {
    if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
    res.value.forEach((row) => byDate.set(row.date, row));
  });
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchCboeVixHistoryMap() {
  const csv = await fetchText('https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'text/csv,text/plain,*/*' },
    timeoutMs: 6500,
    attempts: 1,
  });
  const lines = String(csv || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new Error('CBOE VIX CSV 为空');
  const headers = lines.shift().split(',').map((h) => h.trim().toUpperCase());
  const dateIdx = headers.indexOf('DATE');
  const closeIdx = headers.indexOf('CLOSE');
  if (dateIdx < 0 || closeIdx < 0) throw new Error('CBOE VIX CSV 字段不完整');
  const vixByDate = new Map();
  lines.forEach((line) => {
    const fields = line.split(',');
    const date = parseUsSlashDate(fields[dateIdx]);
    const close = finiteNumber(fields[closeIdx]);
    if (date && close != null && close > 0) vixByDate.set(date, close);
  });
  return vixByDate;
}

async function fetchSinaUsDailySeries(ticker, fromDate, toDate) {
  const sinaSymbol = ticker === '^NDX'
    ? '.NDX'
    : ticker.toUpperCase().split('.')[0].replace(/-/g, '.');
  const raw = await fetchText(
    `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/x/US_MinKService.getDailyK?symbol=${encodeURIComponent(sinaSymbol)}&___qn=3`,
    {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: '*/*',
        Referer: 'https://finance.sina.com.cn/',
      },
      timeoutMs: 5500,
      attempts: 1,
    },
  );
  const startIdx = raw.indexOf('[');
  const endIdx = raw.lastIndexOf(']');
  if (startIdx < 0 || endIdx <= startIdx) throw new Error(`${ticker} 新浪日线格式异常`);
  const parsed = JSON.parse(raw.slice(startIdx, endIdx + 1));
  return (Array.isArray(parsed) ? parsed : [])
    .map((row) => ({ date: String(row?.d || ''), close: finiteNumber(row?.c) }))
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close > 0 && (!fromDate || row.date >= fromDate) && (!toDate || row.date <= toDate))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchTencentUsDailySeries(ticker, fromDate, toDate, limit = 600) {
  const upper = ticker.toUpperCase();
  const base = upper.split('.')[0];
  const codes = upper === '^NDX' ? ['us.NDX'] : [`us${base}.OQ`, `us${base}.AM`, `us${base}.N`];
  const results = await Promise.allSettled(codes.map(async (code) => {
    const payload = await fetchJson(
      `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${encodeURIComponent(`${code},day,${fromDate},${toDate},${limit},qfq`)}`,
      { headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' }, timeoutMs: 4500, attempts: 1 },
    );
    const series = payload?.data?.[code]?.qfqday || payload?.data?.[code]?.day || [];
    const rows = (Array.isArray(series) ? series : [])
      .map((item) => ({ date: String(item?.[0] || ''), close: finiteNumber(item?.[2]) }))
      .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close > 0 && (!fromDate || row.date >= fromDate) && (!toDate || row.date <= toDate))
      .sort((a, b) => a.date.localeCompare(b.date));
    return rows.length ? rows : null;
  }));
  const best = results
    .filter((r) => r.status === 'fulfilled' && Array.isArray(r.value) && r.value.length)
    .map((r) => r.value)
    .sort((a, b) => b.length - a.length)[0];
  if (!best?.length) throw new Error(`${ticker} 腾讯日线为空`);
  return best;
}

// 美股利差监控优先使用 FRED 的官方 H.15 日频序列（10Y - 1Y + VIXCLS）；
// 若 FRED 超时或不可达，自动回退到美国财政部官方每日收益率 CSV + CBOE VIX History CSV。
async function fetchUsAnchorYields() {
  const requestOptions = {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Accept: 'text/csv,text/plain,*/*',
    },
    timeoutMs: 4500,
    attempts: 1,
  };
  let allRows = [];
  let yieldSourceLabel = 'FRED / Federal Reserve H.15 + CBOE VIXCLS';
  // Vercel hkg1 访问 FRED 经常超时：官方财政部 + CBOE 兜底与 FRED 同时启动，FRED 失败时无需再串行等待。
  const officialFallback = Promise.all([
    fetchTreasuryYieldCurveRows(10),
    fetchCboeVixHistoryMap(),
  ]);
  officialFallback.catch(() => {});
  try {
    const [raw, vixRaw] = await Promise.all([
      fetchText('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10,DGS1', requestOptions),
      fetchText('https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS', requestOptions),
    ]);
    const lines = String(raw || '').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new Error('FRED 收益率序列为空');
    const headers = lines.shift().split(',');
    const dateIndex = headers.indexOf('observation_date');
    const tenIndex = headers.indexOf('DGS10');
    const oneIndex = headers.indexOf('DGS1');
    if (dateIndex < 0 || tenIndex < 0 || oneIndex < 0) throw new Error('FRED CSV 字段不完整');
    const vixLines = String(vixRaw || '').trim().split(/\r?\n/).filter(Boolean);
    if (vixLines.length < 2) throw new Error('FRED VIX 序列为空');
    const vixHeaders = vixLines.shift().split(',');
    const vixDateIndex = vixHeaders.indexOf('observation_date');
    const vixValueIndex = vixHeaders.indexOf('VIXCLS');
    if (vixDateIndex < 0 || vixValueIndex < 0) throw new Error('FRED VIX 字段不完整');
    const vixByDate = new Map(vixLines.map((line) => {
      const fields = line.split(',');
      const value = fields[vixValueIndex] === '' ? null : finiteNumber(fields[vixValueIndex]);
      return [fields[vixDateIndex], value];
    }).filter(([date, value]) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) && value != null));
    allRows = lines.map((line) => {
      const fields = line.split(',');
      const date = fields[dateIndex];
      const tenY = fields[tenIndex] === '' ? null : finiteNumber(fields[tenIndex]);
      const oneY = fields[oneIndex] === '' ? null : finiteNumber(fields[oneIndex]);
      const vix = vixByDate.get(date) ?? null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || tenY == null || oneY == null) return null;
      return { date, tenY, oneY, spread: tenY - oneY, vix };
    }).filter(Boolean);
    if (!allRows.length || !allRows.some((row) => row.vix != null)) {
      throw new Error('FRED 收益率或 VIX 配对数据为空');
    }
  } catch {
    const [treasuryRows, vixByDate] = await officialFallback;
    if (!treasuryRows.length) throw new Error('美国财政部官方收益率数据为空');
    allRows = treasuryRows.map((row) => ({
      date: row.date,
      tenY: row.tenY,
      oneY: row.oneY,
      spread: row.tenY - row.oneY,
      vix: vixByDate.get(row.date) ?? null,
    }));
    yieldSourceLabel = 'US Treasury Official + CBOE VIX History';
  }
  if (!allRows.length) throw new Error('美股 10Y / 1Y 收益率数据为空');
  const vixRows = allRows.filter((row) => row.vix != null);
  if (!vixRows.length) throw new Error('VIX 历史数据为空');
  const spreads = allRows.map((row) => row.spread).sort((a, b) => a - b);
  const latest = allRows[allRows.length - 1];
  const latestVix = vixRows[vixRows.length - 1];
  const percentileRank = (value) => {
    const count = spreads.filter((item) => item <= value).length;
    return spreads.length > 1 ? (count - 1) / (spreads.length - 1) * 100 : 50;
  };
  const percentile = (ratio) => {
    const position = (spreads.length - 1) * ratio;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    if (lower === upper) return spreads[lower];
    return spreads[lower] + (spreads[upper] - spreads[lower]) * (position - lower);
  };
  const round = (value, digits = 3) => Number(Number(value).toFixed(digits));
  const vixReference = vixRows.slice(-2520);
  const vixValues = vixReference.map((row) => row.vix).sort((a, b) => a - b);
  const vixPercentile = (value) => {
    const count = vixValues.filter((item) => item <= value).length;
    return vixValues.length > 1 ? (count - 1) / (vixValues.length - 1) * 100 : 50;
  };
  const fiveDaysAgo = vixRows[Math.max(0, vixRows.length - 6)];
  let spyRows = [];
  let spySource = null;
  const now = new Date();
  const from = new Date(now);
  from.setUTCFullYear(from.getUTCFullYear() - 5);
  const formatDate = (date) => date.toISOString().slice(0, 10);
  const fromStr = formatDate(from);
  const toStr = formatDate(now);
  try {
    const nasdaqUrl = `https://api.nasdaq.com/api/quote/SPY/historical?assetclass=etf&fromdate=${fromStr}&todate=${toStr}&limit=5000`;
    const nasdaqResponse = await fetch(nasdaqUrl, {
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Origin: 'https://www.nasdaq.com',
        Referer: 'https://www.nasdaq.com/market-activity/etf/spy/historical',
        'User-Agent': BROWSER_USER_AGENT,
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!nasdaqResponse.ok) throw new Error(`Nasdaq SPY ${nasdaqResponse.status}`);
    const nasdaqPayload = await nasdaqResponse.json();
    const nasdaqRows = nasdaqPayload?.data?.tradesTable?.rows || [];
    spyRows = nasdaqRows.map((row) => {
      const [month, day, year] = String(row.date || '').split('/');
      return { date: `${year}-${month?.padStart(2, '0')}-${day?.padStart(2, '0')}`, close: marketNumber(row.close) };
    }).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close != null).sort((a, b) => a.date.localeCompare(b.date));
    if (spyRows.length) spySource = 'Nasdaq · SPY ETF 日收盘';
  } catch {}
  if (!spyRows.length) {
    try {
      const sinaSpy = await fetchSinaUsDailySeries('SPY', fromStr, toStr);
      if (sinaSpy.length) {
        spyRows = sinaSpy;
        spySource = 'Sina · SPY ETF 日收盘';
      }
    } catch {}
  }
  for (const host of spyRows.length ? [] : ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const spyResponse = await fetch(`https://${host}/v8/finance/chart/SPY?interval=1d&range=5y&events=div%2Csplits`, {
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          Referer: 'https://finance.yahoo.com/',
          'User-Agent': BROWSER_USER_AGENT,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!spyResponse.ok) throw new Error(`Yahoo SPY ${spyResponse.status}`);
      const spyPayload = await spyResponse.json();
      const spyResult = spyPayload?.chart?.result?.[0];
      const spyTimestamps = Array.isArray(spyResult?.timestamp) ? spyResult.timestamp : [];
      const spyCloses = Array.isArray(spyResult?.indicators?.quote?.[0]?.close) ? spyResult.indicators.quote[0].close : [];
      spyRows = spyTimestamps.map((timestamp, index) => {
        const close = finiteNumber(spyCloses[index]);
        return {
          date: new Date(Number(timestamp) * 1000).toISOString().slice(0, 10),
          close,
        };
      }).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close != null);
      if (spyRows.length) { spySource = 'Yahoo Finance · SPY 日收盘（延迟）'; break; }
    } catch {}
  }
  return {
    symbol: 'US10Y1Y',
    rows: allRows.slice(-1300).map((row) => ({
      date: row.date,
      tenY: round(row.tenY),
      oneY: round(row.oneY),
      spread: round(row.spread),
      vix: row.vix == null ? null : round(row.vix),
    })),
    current: {
      date: latest.date,
      tenY: round(latest.tenY),
      oneY: round(latest.oneY),
      spread: round(latest.spread),
      vix: round(latestVix.vix, 2),
      vixDate: latestVix.date,
    },
    history: {
      count: allRows.length,
      percentile: round(percentileRank(latest.spread), 1),
      p50: round(percentile(0.5)),
      p75: round(percentile(0.75)),
      p90: round(percentile(0.9)),
      p95: round(percentile(0.95)),
      min: round(spreads[0]),
      max: round(spreads[spreads.length - 1]),
    },
    vixHistory: {
      count: vixReference.length,
      percentile: round(vixPercentile(latestVix.vix), 1),
      change5d: round(latestVix.vix - fiveDaysAgo.vix, 2),
      min: round(vixValues[0], 2),
      max: round(vixValues[vixValues.length - 1], 2),
    },
    spyRows: spyRows.slice(-1300).map((row) => ({ date: row.date, close: round(row.close, 4) })),
    spySource,
    asOf: latest.date,
    source: `${yieldSourceLabel}${spySource ? ` + ${spySource}` : ''}`,
    sourceLinks: {
      fred10: 'https://fred.stlouisfed.org/series/DGS10',
      fred1: 'https://fred.stlouisfed.org/series/DGS1',
      vix: 'https://www.cboe.com/tradable_products/vix/vix_historical_data/',
      etfMonitor: 'https://www.etfmonitor.cn/market-sentiment',
      spy: 'https://www.nasdaq.com/market-activity/etf/spy/historical',
      treasury: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?page=1&type=daily_treasury_yield_curve',
    },
    stale: false,
  };
}

async function fetchYahooDailySeries(ticker, range = '2y') {
  let lastError;
  const end = new Date();
  const start = new Date(end);
  if (range === '5d') start.setUTCDate(start.getUTCDate() - 14);
  else start.setUTCFullYear(start.getUTCFullYear() - (range === '5y' ? 5 : 2));
  const day = (date) => date.toISOString().slice(0, 10);
  const fromStr = day(start);
  const toStr = day(end);

  // Nasdaq 历史接口对 NDX、QQQ、TQQQ 都能返回完整复权日线；优先使用它，
  // 避免 Vercel 出口同时访问 Yahoo 时被 429 限流，并在失败时自动回退新浪/腾讯。
  try {
    const symbol = ticker === '^NDX' ? 'NDX' : ticker.toUpperCase().split('.')[0];
    const assetClass = ticker === '^NDX' ? 'index' : 'etf';
    const url = new URL(`https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical`);
    url.searchParams.set('assetclass', assetClass);
    url.searchParams.set('fromdate', fromStr);
    url.searchParams.set('todate', toStr);
    url.searchParams.set('limit', range === '5d' ? '50' : '1500');
    const payload = await fetchJson(url.toString(), {
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Origin: 'https://www.nasdaq.com',
        Referer: 'https://www.nasdaq.com/',
        'User-Agent': BROWSER_USER_AGENT,
      },
      timeoutMs: 6500,
      attempts: 1,
    });
    const rows = (payload?.data?.tradesTable?.rows || []).map((row) => {
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(row.date || ''));
      if (!match) return null;
      const close = marketNumber(row.close);
      return {
        date: `${match[3]}-${match[1]}-${match[2]}`,
        close,
      };
    }).filter((row) => row && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (rows.length) return rows;
    lastError = new Error(`${ticker} Nasdaq 没有可用日线`);
  } catch (error) {
    lastError = error;
  }

  // 回退 1：新浪美股日线（支持 .NDX / QQQ / TQQQ，在亚太出口稳定可用）
  try {
    const rows = await fetchSinaUsDailySeries(ticker, fromStr, toStr);
    if (rows.length) return rows;
  } catch (error) {
    lastError = error;
  }

  // 回退 2：腾讯日线（us.NDX / usQQQ.OQ / usTQQQ.OQ）
  try {
    const limit = range === '5d' ? 20 : range === '5y' ? 1400 : 600;
    const rows = await fetchTencentUsDailySeries(ticker, fromStr, toStr, limit);
    if (rows.length) return rows;
  } catch (error) {
    lastError = error;
  }

  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    try {
      const payload = await fetchJson(
        `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=${range}&events=div%2Csplits`,
        {
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://finance.yahoo.com/',
            'User-Agent': BROWSER_USER_AGENT,
          },
          timeoutMs: 5000,
          attempts: 1,
        },
      );
      const result = payload?.chart?.result?.[0];
      const timestamps = Array.isArray(result?.timestamp) ? result.timestamp : [];
      const closes = Array.isArray(result?.indicators?.quote?.[0]?.close)
        ? result.indicators.quote[0].close
        : [];
      const rows = timestamps.map((timestamp, index) => {
        const close = finiteNumber(closes[index]);
        return {
          date: new Date(Number(timestamp) * 1000).toISOString().slice(0, 10),
          close,
        };
      }).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.close > 0);
      if (rows.length) return rows;
      lastError = new Error(`${ticker} 没有可用日线`);
    } catch (error) {
      lastError = error;
    }
  }
  const stooqSymbol = ticker === '^NDX' ? '^ndx' : `${ticker.toLowerCase()}.us`;
  try {
    const compact = (date) => date.toISOString().slice(0, 10).replace(/-/g, '');
    const raw = await fetchText(
      `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol)}&d1=${compact(start)}&d2=${compact(end)}&i=d`,
      { headers: { Accept: 'text/csv,text/plain,*/*', 'User-Agent': BROWSER_USER_AGENT }, timeoutMs: 5000, attempts: 1 },
    );
    const rows = String(raw || '').trim().split(/\r?\n/).slice(1).map((line) => {
      const fields = line.split(',');
      const close = finiteNumber(fields[4]);
      return { date: fields[0], close };
    }).filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date || '') && row.close > 0);
    if (rows.length) return rows;
  } catch (error) {
    lastError = error;
  }
  throw lastError || new Error(`${ticker} 日线暂时不可用`);
}

function calculateQqqLiveSnapshot(series) {
  const byDate = new Map(series.ndx.map((row) => [row.date, {
    date: row.date,
    ndx: row.close,
    qqq: series.qqqByDate.get(row.date)?.close ?? null,
    tqqq: series.tqqqByDate.get(row.date)?.close ?? null,
  }]));
  const rows = [...byDate.values()]
    .filter((row) => row.qqq > 0 && row.tqqq > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length < 200) throw new Error('QQQ / TQQQ / NDX 共同日线不足，暂时无法计算');

  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const sampleStd = (values) => {
    if (values.length < 2) return null;
    const average = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
  };
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const points = [];
  for (let index = 175; index < rows.length; index += 1) {
    const row = rows[index];
    const maWindow = rows.slice(index - 174, index + 1).map((item) => item.ndx);
    const returns = rows.slice(Math.max(1, index - 19), index + 1)
      .map((item, offset) => item.ndx / rows[Math.max(1, index - 19) + offset - 1].ndx - 1);
    if (returns.length < 20) continue;
    const sigma = sampleStd(returns) * Math.sqrt(252) * 100;
    const bullish = row.ndx > mean(maWindow);
    const tqqqWeight = bullish ? clamp(19 / (3 * sigma), 0, 1) * 100 : 0;
    const qqqWeight = bullish ? 100 - tqqqWeight : 50;
    points.push({ ...row, ma: mean(maWindow), sigma20: sigma, bullish, tqqqWeight, qqqWeight, cashWeight: 100 - tqqqWeight - qqqWeight });
  }
  const latest = points.at(-1);
  if (!latest) throw new Error('QQQ 策略没有最新计算点');

  const dailyStrategyReturns = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const qqqReturn = next.qqq / current.qqq;
    const tqqqReturn = next.tqqq / current.tqqq;
    const factor = current.qqqWeight / 100 * qqqReturn
      + current.tqqqWeight / 100 * tqqqReturn
      + current.cashWeight / 100;
    if (Number.isFinite(factor) && factor > 0) dailyStrategyReturns.push({ date: next.date, factor });
  }
  const window = dailyStrategyReturns.slice(-252);
  const factor = window.reduce((product, item) => product * item.factor, 1);
  const rollingAnnualized = window.length ? (factor ** (252 / window.length) - 1) * 100 : null;
  const halfYearSeries = dailyStrategyReturns.map((item, index) => {
    const halfYearWindow = dailyStrategyReturns.slice(Math.max(0, index - 125), index + 1);
    const halfYearFactor = halfYearWindow.reduce((product, row) => product * row.factor, 1);
    const point = points.find((row) => row.date === item.date);
    return {
      date: item.date,
      annualized: Number(((halfYearFactor ** (252 / halfYearWindow.length) - 1) * 100).toFixed(2)),
      sigma20: Number((point?.sigma20 || 0).toFixed(2)),
      tqqq: Number((point?.tqqqWeight || 0).toFixed(1)),
      qqq: Number((point?.qqqWeight || 0).toFixed(1)),
    };
  }).slice(-126);
  const latestOperationCutoff = new Date(`${latest.date}T00:00:00Z`).getTime() - 31 * 86400000;
  // 目标仓位每天都会随 σ20 变化，但实际仓位只在周度决策日更新。
  // 4% 无操作带必须与“上次已执行仓位”比较，不能与前一天目标比较。
  let executedTqqq = 0;
  const operationHistory = points.map((point, index) => {
    const previous = points[index - 1];
    const next = points[index + 1];
    const pointDay = new Date(`${point.date}T00:00:00Z`).getUTCDay();
    const nextDay = next ? new Date(`${next.date}T00:00:00Z`).getUTCDay() : null;
    const isWeekLast = !next || nextDay <= pointDay;
    const currentTqqq = executedTqqq;
    const rebalanceDiff = point.tqqqWeight - currentTqqq;
    const needsRebalance = Math.abs(rebalanceDiff) >= 4 || (point.tqqqWeight === 0 && currentTqqq > 0);
    let action;
    if (!point.bullish) {
      action = previous?.bullish ? '趋势破位 · 次日防守' : '防守观察 · 不调仓';
      executedTqqq = 0;
    } else if (isWeekLast && needsRebalance) {
      action = previous && !previous.bullish ? '恢复多头 · 下周一调仓' : '周度调仓 · 下周一执行';
      executedTqqq = point.tqqqWeight;
    } else if (previous && !previous.bullish) {
      action = '恢复多头 · 等周度调仓';
    } else {
      action = '观察 · 不调仓';
    }
    return {
      date: point.date,
      action,
      trend: point.bullish ? '多头' : '防守',
      sigma20: Number(point.sigma20.toFixed(2)),
      tqqq: Number(point.tqqqWeight.toFixed(1)),
      qqq: Number(point.qqqWeight.toFixed(1)),
      cash: Number(point.cashWeight.toFixed(1)),
      currentTqqq: Number(currentTqqq.toFixed(1)),
      rebalanceDiff: Number(rebalanceDiff.toFixed(1)),
    };
  });
  const operations = operationHistory.filter((row) => new Date(`${row.date}T00:00:00Z`).getTime() >= latestOperationCutoff);
  const latestQqq = rows.at(-1);
  const latestTqqq = rows.at(-1);
  return {
    asOf: latest.date,
    current: {
      ndx: Number(latest.ndx.toFixed(2)),
      ma: Number(latest.ma.toFixed(2)),
      maDistance: Number(((latest.ndx / latest.ma - 1) * 100).toFixed(2)),
      trend: latest.tqqqWeight > 0 ? '多头' : '防守',
      sigma20: Number(latest.sigma20.toFixed(2)),
      tqqq: Number(latest.tqqqWeight.toFixed(1)),
      qqq: Number(latest.qqqWeight.toFixed(1)),
      cash: Number(latest.cashWeight.toFixed(1)),
      qqqPrice: Number(latestQqq.qqq.toFixed(4)),
      tqqqPrice: Number(latestTqqq.tqqq.toFixed(4)),
    },
    performance: {
      rollingAnnualized: rollingAnnualized == null ? null : Number(rollingAnnualized.toFixed(2)),
      windowDays: window.length,
      basis: '最近 252 个交易日 · QQQ/TQQQ 股票层 · 不含 Put 收益',
    },
    halfYearAnnualized: halfYearSeries,
    recentOperations: operations,
    source: 'Nasdaq 历史日线；失败时回退 Yahoo Finance / Stooq · NDX / QQQ / TQQQ 日收盘（延迟）',
  };
}

async function saveQqqStrategySnapshot(snapshot) {
  const data = { ...snapshot, cachedAt: new Date().toISOString(), cacheKey: QQQ_STRATEGY_CACHE_KEY };
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    const ok = await redisSet(redisUrl, redisToken, QQQ_STRATEGY_CACHE_KEY, JSON.stringify(data));
    if (!ok) throw new Error('QQQ 策略快照写入 Redis 失败');
  }
  qqqStrategyMemoryCache = { time: Date.now(), data };
  return data;
}

async function readQqqStrategySnapshot() {
  if (qqqStrategyMemoryCache.data) return qqqStrategyMemoryCache.data;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) return null;
  const raw = await redisGet(redisUrl, redisToken, QQQ_STRATEGY_CACHE_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (data?.current && Array.isArray(data?.halfYearAnnualized)) {
      qqqStrategyMemoryCache = { time: Date.now(), data };
      return data;
    }
  } catch {}
  return null;
}

async function readQqqPriceHistory() {
  if (qqqPriceHistoryMemoryCache.data) return qqqPriceHistoryMemoryCache.data;
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) return null;
  const raw = await redisGet(redisUrl, redisToken, QQQ_PRICE_HISTORY_CACHE_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data) && data.length) {
      qqqPriceHistoryMemoryCache = { time: Date.now(), data };
      return data;
    }
  } catch {}
  return null;
}

async function saveQqqPriceHistory(history) {
  const data = history.slice(-900);
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    const ok = await redisSet(redisUrl, redisToken, QQQ_PRICE_HISTORY_CACHE_KEY, JSON.stringify(data));
    if (!ok) throw new Error('QQQ 历史价格写入 Redis 失败');
  }
  qqqPriceHistoryMemoryCache = { time: Date.now(), data };
  return data;
}

function mergeQqqPriceHistory(history, series) {
  const merged = new Map((Array.isArray(history) ? history : []).map((row) => [row.date, row]));
  const qqqByDate = new Map(series.qqq.map((row) => [row.date, row.close]));
  const tqqqByDate = new Map(series.tqqq.map((row) => [row.date, row.close]));
  series.ndx.forEach((row) => {
    const qqq = qqqByDate.get(row.date);
    const tqqq = tqqqByDate.get(row.date);
    if (row.close > 0 && qqq > 0 && tqqq > 0) merged.set(row.date, { date: row.date, ndx: row.close, qqq, tqqq });
  });
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-900);
}

async function refreshQqqCachedSnapshot() {
  let history = await readQqqPriceHistory();
  const lastCachedDate = history?.[history.length - 1]?.date || '';
  const staleGapDays = /^\d{4}-\d{2}-\d{2}$/.test(lastCachedDate)
    ? (Date.now() - Date.parse(`${lastCachedDate}T00:00:00Z`)) / 86400000
    : Infinity;
  if (!history || history.length < 200 || staleGapDays > 10) {
    const [ndx, qqq, tqqq] = await Promise.all([
      fetchYahooDailySeries('^NDX', '2y'),
      fetchYahooDailySeries('QQQ', '2y'),
      fetchYahooDailySeries('TQQQ', '2y'),
    ]);
    history = mergeQqqPriceHistory(history, { ndx, qqq, tqqq });
  } else {
    // 历史缓存已经足够计算 MA175 / σ20 / 半年年化，此后只取最近几天补齐
    // 周末、节假日和上游延迟造成的缺口，不再每次重拉两年历史。
    const [ndx, qqq, tqqq] = await Promise.all([
      fetchYahooDailySeries('^NDX', '5d'),
      fetchYahooDailySeries('QQQ', '5d'),
      fetchYahooDailySeries('TQQQ', '5d'),
    ]);
    history = mergeQqqPriceHistory(history, { ndx, qqq, tqqq });
  }
  if (history.length < 200) throw new Error('QQQ 历史价格缓存不足 200 个共同交易日');
  await saveQqqPriceHistory(history);
  return saveQqqStrategySnapshot(calculateQqqLiveSnapshot({
    ndx: history.map((row) => ({ date: row.date, close: row.ndx })),
    qqq: history.map((row) => ({ date: row.date, close: row.qqq })),
    tqqq: history.map((row) => ({ date: row.date, close: row.tqqq })),
    qqqByDate: new Map(history.map((row) => [row.date, { date: row.date, close: row.qqq }])),
    tqqqByDate: new Map(history.map((row) => [row.date, { date: row.date, close: row.tqqq }])),
  }));
}

function normalCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

function bsValue(type, spot, strike, years, rate, dividend, volatility) {
  if (!(spot > 0 && strike > 0 && years > 0 && volatility > 0)) return null;
  const rootT = Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate - dividend + volatility * volatility / 2) * years) / (volatility * rootT);
  const d2 = d1 - volatility * rootT;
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
  const lowValue = bsValue(type, spot, strike, years, rate, dividend, low)?.price;
  const highValue = bsValue(type, spot, strike, years, rate, dividend, high)?.price;
  if (lowValue == null || optionPrice < lowValue - 1e-5 || optionPrice > highValue + 1e-5) return null;
  for (let i = 0; i < 72; i += 1) {
    const mid = (low + high) / 2;
    const value = bsValue(type, spot, strike, years, rate, dividend, mid).price;
    if (value > optionPrice) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

function marketPrice(contract) {
  if (contract.bid > 0 && contract.ask > 0 && contract.ask >= contract.bid) return (contract.bid + contract.ask) / 2;
  return contract.last > 0 ? contract.last : null;
}

function enrichLocalGreeks(contracts, spot) {
  const rate = 0.015;
  const pairYields = new Map();
  const groups = new Map();
  contracts.forEach((contract) => {
    const key = `${contract.contractStyle || 'M'}-${Number(contract.strike).toFixed(4)}`;
    if (!groups.has(key)) groups.set(key, {});
    groups.get(key)[contract.type] = contract;
  });
  groups.forEach((pair, key) => {
    if (!pair.C || !pair.P) return;
    const call = marketPrice(pair.C);
    const put = marketPrice(pair.P);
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
  return contracts.map((contract) => {
    const key = `${contract.contractStyle || 'M'}-${Number(contract.strike).toFixed(4)}`;
    const dividend = pairYields.get(key) ?? fallbackYield;
    const years = Math.max((contract.dte ?? 1) / 365, 1 / 365);
    const price = marketPrice(contract);
    const iv = impliedVol(contract.type, price, spot, contract.strike, years, rate, dividend);
    const delta = iv ? bsValue(contract.type, spot, contract.strike, years, rate, dividend, iv)?.delta : null;
    return { ...contract, iv, delta, greekSource: 'local-bs', dividendYield: dividend };
  });
}

function fallbackOptionMonths() {
  const todayStr = shanghaiDate();
  const [year, monthNum] = todayStr.split('-').map(Number);
  const currentMonth = `${year}${String(monthNum).padStart(2, '0')}`;
  // 当月第 4 个星期三到期日过后，当月合约已摘牌，近月应自动切到下月。
  const baseMonthIndex = todayStr > fourthWednesday(currentMonth) ? monthNum : (monthNum - 1);
  const result = [];
  const addMonth = (date) => {
    const value = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!result.includes(value)) result.push(value);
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

function shanghaiDate(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function daysUntil(dateString, fromDate = shanghaiDate()) {
  const expiry = new Date(`${dateString}T00:00:00+08:00`).getTime();
  const start = new Date(`${fromDate}T00:00:00+08:00`).getTime();
  return Math.max(0, Math.round((expiry - start) / 86400000));
}

function fourthWednesday(month) {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(4, 6)) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const firstWednesday = 1 + ((3 - first.getUTCDay() + 7) % 7);
  const day = firstWednesday + 21;
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function thirdFriday(month) {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(4, 6)) - 1;
  const first = new Date(Date.UTC(year, monthIndex, 1));
  const firstFriday = 1 + ((5 - first.getUTCDay() + 7) % 7);
  const day = firstFriday + 14;
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function fallbackCffexOptionMonths() {
  const todayStr = shanghaiDate();
  const [year, monthNum] = todayStr.split('-').map(Number);
  const currentMonth = `${year}${String(monthNum).padStart(2, '0')}`;
  // 中金所股指期权到期日为当月第 3 个星期五，过后近月自动切至下月。
  const baseMonthIndex = todayStr > thirdFriday(currentMonth) ? monthNum : (monthNum - 1);
  const result = [];
  const addMonth = (date) => {
    const value = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!result.includes(value)) result.push(value);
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

function formatSseQuoteTime(dateValue, timeValue) {
  const date = String(dateValue || '').padStart(8, '0');
  const time = String(timeValue || '').padStart(6, '0');
  if (date.length !== 8) return '';
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}${timeValue == null ? '' : ` ${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`}`;
}

function formatTencentQuoteTime(value) {
  const time = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(time)) return time;
  if (/^\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}$/.test(time)) return time.replace(/\//g, '-');
  if (/^\d{14}$/.test(time)) {
    return `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)} ${time.slice(8, 10)}:${time.slice(10, 12)}:${time.slice(12, 14)}`;
  }
  return '';
}

function pickLatestQuote(quotes) {
  return quotes.filter(Boolean).sort((a, b) => {
    const aTime = Date.parse(a.quoteTime || '') || 0;
    const bTime = Date.parse(b.quoteTime || '') || 0;
    return bTime - aTime;
  })[0] || null;
}

async function fetchTencentBenchmarkIndex(meta) {
  const text = await fetchText(`https://qt.gtimg.cn/q=${encodeURIComponent(meta.quoteSymbol)}`, {
    headers: {
      Accept: '*/*',
      'User-Agent': BROWSER_USER_AGENT,
      Referer: 'https://gu.qq.com/',
    },
    timeoutMs: 2200,
    attempts: 1,
  });
  const quoted = /="([^"]+)"/.exec(text)?.[1];
  const fields = quoted?.split('~') || [];
  const price = marketNumber(fields[3]);
  if (!(price > 0) || fields[2] !== meta.code) throw new Error(`腾讯${meta.name}行情为空`);
  const quoteTime = formatTencentQuoteTime(fields[30]) || shanghaiDate();
  return withQuoteMeta({
    code: meta.code, name: meta.name, price,
    change: marketNumber(fields[31]), changePct: marketNumber(fields[32]),
    previousClose: marketNumber(fields[4]),
    quoteTime,
    source: 'tencent-quote-index',
  }, {
    symbol: meta.code, source: 'tencent-quote-index', quoteTime, currency: 'CNY', assetType: 'index',
  });
}

async function fetchSinaBenchmarkIndex(meta) {
  const buffer = await fetchUpstream(`https://hq.sinajs.cn/list=${encodeURIComponent(meta.quoteSymbol)}`, {
    headers: { Accept: '*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://finance.sina.com.cn/' },
    timeoutMs: 2200,
    attempts: 1,
  }, 'arrayBuffer');
  const text = new TextDecoder('gb18030').decode(buffer);
  const quoted = /="([^"]+)"/.exec(text)?.[1];
  const fields = quoted?.split(',') || [];
  const price = marketNumber(fields[3]);
  const prevClose = marketNumber(fields[2]);
  if (!(price > 0)) throw new Error(`新浪${meta.name}行情为空`);
  const change = prevClose > 0 ? price - prevClose : null;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : null;
  const quoteTime = fields[30] && fields[31] ? `${fields[30]} ${fields[31]}` : shanghaiDate();
  return withQuoteMeta({
    code: meta.code, name: meta.name, price,
    change, changePct, previousClose: prevClose,
    quoteTime,
    source: 'sina-quote-index',
  }, {
    symbol: meta.code, source: 'sina-quote-index', quoteTime, currency: 'CNY', assetType: 'index',
  });
}

async function fetchTencentEtfQuote(config) {
  const exchangePrefix = config.exchange === 'SZSE' ? 'sz' : 'sh';
  const text = await fetchText(`https://qt.gtimg.cn/q=${exchangePrefix}${config.symbol}`, {
    headers: {
      Accept: '*/*',
      'User-Agent': BROWSER_USER_AGENT,
      Referer: 'https://gu.qq.com/',
    },
    timeoutMs: 2200,
    attempts: 1,
  });
  const quoted = /="([^"]+)"/.exec(text)?.[1];
  const fields = quoted?.split('~') || [];
  const price = marketNumber(fields[3]);
  if (!(price > 0)) throw new Error(`${config.symbol} ETF 盘中行情为空`);
  return withQuoteMeta({
    price,
    previousClose: marketNumber(fields[4]),
    change: marketNumber(fields[31]),
    changePct: marketNumber(fields[32]),
    quoteTime: formatTencentQuoteTime(fields[30]) || shanghaiDate(),
    source: 'tencent-etf-realtime',
  }, {
    symbol: config.symbol, source: 'tencent-etf-realtime', quoteTime: formatTencentQuoteTime(fields[30]) || shanghaiDate(), currency: 'CNY', assetType: 'etf',
  });
}

function parseTencentQuoteText(text, { symbol, tencentSymbol, currency = null, assetType = 'stock' } = {}) {
  const fields = (text.match(/="([\s\S]*?)";/)?.[1] || '').split('~');
  const price = marketNumber(fields[3]);
  if (fields.length < 4 || !(price > 0)) return null;
  const sourceCurrency = currency || fields[75] || fields[35] || null;
  const quoteTime = formatTencentQuoteTime(fields[30]) || null;
  return withQuoteMeta({
    name: fields[1] || null,
    code: fields[2] || tencentSymbol || null,
    price,
    previousClose: marketNumber(fields[4]),
    changePct: marketNumber(fields[32]),
    volume: marketNumber(fields[6]),
    quoteTime,
    source: 'Tencent',
  }, {
    symbol: symbol || tencentSymbol,
    source: 'Tencent',
    quoteTime,
    currency: sourceCurrency,
    assetType,
  });
}

async function fetchTencentQuote(tencentSymbol, options = {}) {
  const buffer = await fetchUpstream(`https://qt.gtimg.cn/q=${encodeURIComponent(tencentSymbol)}`, {
    headers: { Accept: '*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://gu.qq.com/' },
    timeoutMs: options.timeoutMs || 3000,
    attempts: options.attempts || 1,
  }, 'arrayBuffer');
  const text = new TextDecoder('gbk').decode(buffer);
  return parseTencentQuoteText(text, { ...options, tencentSymbol });
}

async function fetchLiveEtfQuote(config) {
  return fetchTencentEtfQuote(config);
}

async function fetchCnBenchmarkIndex(indexCode = '000905') {
  const meta = CN_BENCHMARK_INDICES[indexCode] || CN_BENCHMARK_INDICES['000905'];
  const cached = cnIndexCache.get(meta.code);
  if (cached?.data && Date.now() - cached.time < CN_INDEX_CACHE_MS) {
    return { ...cached.data, cached: true };
  }
  try {
    let data = null;
    const errors = [];
    for (const loader of [
      () => fetchTencentBenchmarkIndex(meta),
      () => fetchSinaBenchmarkIndex(meta),
      async () => {
        const payload = await fetchJson(sseHqUrl(`v1/sh1/list/self/${meta.code}`, {
          select: 'code,cpxxextendname,last,change,chg_rate,amp_rate,volume,amount,prev_close',
        }), { headers: SSE_HEADERS, timeoutMs: 2200, attempts: 1 });
        const row = payload?.list?.[0];
        const price = marketNumber(row?.[2]);
        if (!(price > 0)) throw new Error(`上交所${meta.name}行情为空`);
        const quoteTime = formatSseQuoteTime(payload.date, payload.time);
        return withQuoteMeta({
          code: meta.code, name: meta.name, price,
          change: marketNumber(row?.[3]), changePct: marketNumber(row?.[4]),
          previousClose: marketNumber(row?.[8]),
          quoteTime,
          source: 'sse-official-index',
        }, {
          symbol: meta.code, source: 'sse-official-index', quoteTime, currency: 'CNY', assetType: 'index',
        });
      },
    ]) {
      try {
        data = await loader();
        if (data?.price > 0) break;
      } catch (err) {
        errors.push(err);
      }
    }
    if (!data) throw errors[0] || new Error(`${meta.name}行情拉取失败`);
    cnIndexCache.set(meta.code, { time: Date.now(), data });
    return { ...data, cached: false };
  } catch (error) {
    if (cached?.data) {
      return { ...cached.data, cached: true, stale: true, freshness: 'stale', staleReason: 'upstream-unavailable' };
    }
    throw error;
  }
}

async function fetchCsi500Index() {
  return fetchCnBenchmarkIndex('000905');
}

function sseHqUrl(path, params) {
  const url = new URL(path, SSE_HQ_BASE);
  Object.entries(params || {}).forEach(([key, value]) => url.searchParams.set(key, value));
  return url.toString();
}

function szseReportUrl(params) {
  const url = new URL('https://www.szse.cn/api/report/ShowReport/data');
  Object.entries({ SHOWTYPE: 'JSON', ...params }).forEach(([key, value]) => {
    if (value != null && value !== '') url.searchParams.set(key, value);
  });
  return url.toString();
}

async function fetchSzseReport(params) {
  // 深交所标准 HTTPS 接口通常在 1 秒内返回。限制单次等待和重试次数，
  // 避免 Vercel 因一个上游请求反复重试而耗尽整次函数执行时间。
  const payload = await fetchJson(szseReportUrl(params), {
    headers: SZSE_HEADERS,
    timeoutMs: 3000,
    attempts: 2,
  });
  const report = Array.isArray(payload) ? payload[0] : payload;
  if (!report || report.error) throw new Error(report?.error || '深交所官方数据为空');
  return report;
}

async function fetchSzseReportPages(params, firstReport) {
  const pageCount = Math.max(1, Number(firstReport?.metadata?.pagecount) || 1);
  if (pageCount === 1) return firstReport.data || [];
  const remaining = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) => fetchSzseReport({ ...params, PAGENO: index + 2 }))
  );
  return [firstReport, ...remaining].flatMap((report) => report.data || []);
}

async function fetchSzseOfficialCloseChain(config, month, months, realtime = false) {
  const monthLabel = `${Number(month.slice(-2))}月`;
  const optionQueries = [`中证500ETF购${monthLabel}`, `中证500ETF沽${monthLabel}`];
  let realtimeUnderlying = null;
  if (realtime) {
    try {
      realtimeUnderlying = await fetchLiveEtfQuote(config);
    } catch {}
  }
  let latestError;

  for (let offset = 0; offset >= -7; offset -= 1) {
    const quoteDate = shanghaiDate(offset);
    const quoteParams = optionQueries.map((query) => ({
      CATALOGID: '1815_stock_snapshot', TABKEY: 'tab6', txtDMorJC: query,
      txtBeginDate: quoteDate, txtEndDate: quoteDate, PAGENO: 1,
    }));
    const catalogParams = optionQueries.map((query) => ({
      CATALOGID: 'ysplbrb', TABKEY: 'tab1', txtQueryKeyAndJC: query, PAGENO: 1,
    }));
    try {
      const [callQuotesFirst, putQuotesFirst, callCatalog, putCatalog, underlyingReport] = await Promise.all([
        fetchSzseReport(quoteParams[0]),
        fetchSzseReport(quoteParams[1]),
        fetchSzseReport(catalogParams[0]),
        fetchSzseReport(catalogParams[1]),
        realtimeUnderlying
          ? Promise.resolve({ data: [{ ss: realtimeUnderlying.price }] })
          : fetchSzseReport({
            CATALOGID: '1815_stock_snapshot', TABKEY: 'tab2', txtDMorJC: config.symbol,
            txtBeginDate: quoteDate, txtEndDate: quoteDate, PAGENO: 1,
          }),
      ]);
      const underlyingRow = (underlyingReport.data || [])[0];
      if (!(underlyingRow && marketNumber(underlyingRow.ss) > 0)) continue;
      if (!(callQuotesFirst.data?.length || putQuotesFirst.data?.length)) continue;

      const [callQuotes, putQuotes] = await Promise.all([
        fetchSzseReportPages(quoteParams[0], callQuotesFirst),
        fetchSzseReportPages(quoteParams[1], putQuotesFirst),
      ]);
      const catalogByCode = new Map(
        [...(callCatalog.data || []), ...(putCatalog.data || [])].map((row) => [row.hydm, row])
      );
      const contracts = [...callQuotes, ...putQuotes].map((row) => {
        const catalog = catalogByCode.get(row.hybm) || {};
        const expiry = catalog.xqrq || null;
        return {
          code: row.hybm,
          name: catalog.hymc || row.hyjc || '',
          type: (catalog.hylx || row.hyjc || '').includes('沽') ? 'P' : 'C',
          strike: marketNumber(catalog.xqj),
          multiplier: marketNumber(catalog.hydw) || config.multiplier,
          expiry,
          dte: expiry ? daysUntil(expiry, quoteDate) : null,
          bidSize: null,
          bid: null,
          ask: null,
          askSize: null,
          last: marketNumber(row.jspj) ?? marketNumber(row.jjsj),
          settlement: marketNumber(row.jjsj),
          previousSettlement: marketNumber(row.qjsj),
          changePct: marketNumber(row.zdf),
          volume: marketNumber(row.cjl),
          openInterest: marketNumber(row.wpcl),
          quoteTime: quoteDate,
          contractStyle: 'M',
          priceSource: 'szse-official-close',
        };
      }).filter((contract) => contract.code && contract.strike > 0);
      if (!contracts.length) continue;

      const officialUnderlyingPrice = marketNumber(underlyingRow.ss);
      const underlyingPrice = realtimeUnderlying?.price || officialUnderlyingPrice;
      const underlyingQuoteTime = realtimeUnderlying?.quoteTime || quoteDate;
      return {
        ...config,
        assetType: 'option-chain',
        currency: 'CNY',
        months,
        selectedMonth: month,
        underlyingPrice,
        underlyingQuoteTime,
        underlyingSource: realtimeUnderlying?.source || 'szse-official-close',
        quoteTime: quoteDate,
        contracts: enrichLocalGreeks(contracts, underlyingPrice),
        delayed: true,
        source: 'szse-official-close',
        freshness: 'official-close',
        receivedAt: new Date().toISOString(),
        notice: realtimeUnderlying
          ? `159922 标的使用腾讯盘中行情（${underlyingQuoteTime}）；期权链为深交所官方收盘口径（${quoteDate}），不含实时买卖盘。`
          : `深交所期权链为日终口径，最新官方发布日为 ${quoteDate}；交易日盘中显示上一交易日属于正常情况，不含实时买卖盘。`,
        greekNote: realtimeUnderlying
          ? 'IV/Delta 由深交所官方收盘期权价与腾讯盘中 ETF 现价按 Black-Scholes 反推，仅供研究。'
          : 'IV/Delta 由深交所官方收盘价按 Black-Scholes 反推，仅供研究。',
      };
    } catch (error) {
      // 网络层错误与交易日无关，继续扫描前 7 天只会重复等待同一个故障源。
      // 立即交给共享快照兜底；仅在接口成功但当天无数据时才继续找上一交易日。
      latestError = error;
      break;
    }
  }
  throw latestError || new Error('深交所最近交易日行情为空');
}

async function fetchSinaOptionChain(config, month, months) {
  const yymm = month.slice(2, 6);
  const upKey = `OP_UP_${config.symbol}${yymm}`;
  const downKey = `OP_DOWN_${config.symbol}${yymm}`;
  const listQuery = [upKey, downKey, config.quoteSymbol].map(encodeURIComponent).join(',');
  const listBuffer = await fetchUpstream(
    `https://hq.sinajs.cn/list=${listQuery}`,
    {
      headers: { Accept: '*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://finance.sina.com.cn/' },
      timeoutMs: 6000,
      attempts: 1,
    },
    'arrayBuffer',
  ).catch((err) => { throw new Error(`新浪合约列表: ${err.message}`); });
  const listText = new TextDecoder('gb18030').decode(listBuffer);
  const parseSinaMap = (text) => {
    const map = new Map();
    for (const line of text.split(/\r?\n/)) {
      const match = /var hq_str_([^=]+)="([^"]*)";/.exec(line);
      if (match) map.set(match[1].trim(), match[2]);
    }
    return map;
  };
  const listMap = parseSinaMap(listText);
  const upCodes = (listMap.get(upKey) || '').split(',').map((item) => item.trim()).filter(Boolean);
  const downCodes = (listMap.get(downKey) || '').split(',').map((item) => item.trim()).filter(Boolean);
  const rawCodes = [...new Set([...upCodes, ...downCodes])];
  if (!rawCodes.length) throw new Error(`${config.symbol} ${month} 新浪期权合约列表为空`);

  const etfFields = (listMap.get(config.quoteSymbol) || '').split(',');
  let underlyingPrice = marketNumber(etfFields[3]) || marketNumber(etfFields[2]);
  let underlyingQuoteTime = etfFields[30] && etfFields[31] ? `${etfFields[30]} ${etfFields[31]}` : shanghaiDate();
  let underlyingSource = 'sina-option-realtime';
  if (!(underlyingPrice > 0)) {
    const liveEtf = await fetchLiveEtfQuote(config);
    underlyingPrice = liveEtf.price;
    underlyingQuoteTime = liveEtf.quoteTime || underlyingQuoteTime;
    underlyingSource = liveEtf.source || 'tencent-etf-realtime';
  }

  // 同时批量拉取 CON_OP（实时盘口/量仓）与 CON_SO（标准交易代码），每次最多 60 项避免 URL 过长。
  const queryItems = rawCodes.flatMap((code) => {
    const id = code.replace(/^CON_OP_/, '');
    return [`CON_OP_${id}`, `CON_SO_${id}`];
  });
  const quoteMap = new Map();
  const chunks = [];
  for (let i = 0; i < queryItems.length; i += 60) chunks.push(queryItems.slice(i, i + 60));
  const chunkTexts = await Promise.all(chunks.map(async (chunk) => {
    const buf = await fetchUpstream(
      `https://hq.sinajs.cn/list=${chunk.join(',')}`,
      {
        headers: { Accept: '*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://finance.sina.com.cn/' },
        timeoutMs: 6000,
        attempts: 1,
      },
      'arrayBuffer',
    ).catch((err) => { throw new Error(`新浪合约行情(${chunk.length}项): ${err.message}`); });
    return new TextDecoder('gb18030').decode(buf);
  }));
  chunkTexts.forEach((text) => {
    parseSinaMap(text).forEach((val, key) => quoteMap.set(key, val));
  });

  const defaultExpiry = fourthWednesday(month);
  let latestQuoteTime = '';
  const contracts = rawCodes.map((rawCode) => {
    const id = rawCode.replace(/^CON_OP_/, '');
    const opStr = quoteMap.get(`CON_OP_${id}`) || '';
    if (!opStr) return null;
    const f = opStr.split(',');
    const soFields = (quoteMap.get(`CON_SO_${id}`) || '').split(',');
    const strike = marketNumber(f[7]);
    if (!(strike > 0)) return null;
    const rawLast = marketNumber(f[2]);
    const bid = marketNumber(f[1]);
    const ask = marketNumber(f[3]);
    const prevSettlement = marketNumber(f[44]);
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(f[46] || '') ? f[46] : defaultExpiry;
    const contractStyle = (f[43] || soFields[16] || 'M').trim() || 'M';
    const rawTime = String(f[32] || '').trim();
    const quoteTime = rawTime && !rawTime.endsWith('00:00:00') ? rawTime : underlyingQuoteTime;
    if (quoteTime && quoteTime > latestQuoteTime) latestQuoteTime = quoteTime;
    const stdCode = String(soFields[12] || '').trim();
    const type = (f[45] || '').trim() === 'P' || (f[37] || '').includes('沽') ? 'P' : 'C';
    return {
      code: stdCode || id,
      exchangeCode: id,
      name: (f[37] || stdCode || id).trim(),
      type,
      strike,
      multiplier: contractStyle === 'M' ? config.multiplier : null,
      expiry,
      dte: daysUntil(expiry),
      bidSize: marketNumber(f[0]),
      bid: bid > 0 ? bid : null,
      ask: ask > 0 ? ask : null,
      askSize: marketNumber(f[4]),
      last: rawLast > 0 ? rawLast : null,
      settlement: prevSettlement > 0 ? prevSettlement : null,
      previousSettlement: prevSettlement > 0 ? prevSettlement : null,
      changePct: rawLast > 0 ? marketNumber(f[6]) : null,
      volume: marketNumber(f[41]),
      openInterest: marketNumber(f[5]),
      quoteTime,
      contractStyle,
      priceSource: 'sina-option-realtime',
    };
  }).filter(Boolean);

  if (!contracts.length) throw new Error(`${config.symbol} ${month} 新浪期权解析结果为空`);
  const chainQuoteTime = latestQuoteTime || underlyingQuoteTime;
  return {
    ...config,
    assetType: 'option-chain',
    currency: 'CNY',
    months,
    selectedMonth: month,
    underlyingPrice,
    underlyingQuoteTime,
    underlyingSource,
    quoteTime: chainQuoteTime,
    contracts: enrichLocalGreeks(contracts, underlyingPrice),
    delayed: false,
    source: 'sina-option-realtime',
    freshness: 'realtime',
    receivedAt: new Date().toISOString(),
    notice: `实时行情通道（含买卖一档、成交量与持仓量）；标的 ${config.symbol} 现价更新时间 ${underlyingQuoteTime}。`,
    greekNote: 'IV/Delta 优先按买卖中间价（无盘口时取最新价）以 Black-Scholes 反推，仅供研究。',
  };
}

async function getSseMonths() {
  if (cnMonthCache.months.length && Date.now() - cnMonthCache.time < 15 * 60 * 1000) return cnMonthCache.months;
  const months = fallbackOptionMonths();
  cnMonthCache = { time: Date.now(), months };
  return months;
}

async function fetchSseOfficialChain(config, month, months) {
  const expiry = fourthWednesday(month);
  const [chain, underlying] = await Promise.all([
    fetchJson(sseHqUrl(`v1/sho/list/tstyle/${config.symbol}_${month.slice(-2)}`, {
      select: 'contractid,last,chg_rate,presetpx,exepx,bidpx1,askpx1,volume,open_interest',
      order: 'contractid,ase',
    }), { headers: SSE_HEADERS, timeoutMs: 6500, attempts: 1 }).catch((err) => { throw new Error(`上交所期权链: ${err.message}`); }),
    fetchJson(sseHqUrl(`v1/sh1/list/self/${config.symbol}`, {
      select: 'code,cpxxextendname,last,change,chg_rate,amp_rate,volume,amount,prev_close',
    }), { headers: SSE_HEADERS, timeoutMs: 6500, attempts: 1 }).catch((err) => { throw new Error(`上交所标的: ${err.message}`); }),
  ]);
  const underlyingRow = underlying?.list?.[0];
  const underlyingPrice = marketNumber(underlyingRow?.[2]);
  if (!(underlyingPrice > 0)) throw new Error('上交所标的行情为空');

  const contracts = (chain?.list || []).map((row) => {
    const contractId = String(row?.[0] || '');
    const type = contractId.includes('P') ? 'P' : 'C';
    const contractStyle = contractId.slice(11, 12) || 'M';
    const bid = marketNumber(row?.[5]);
    const ask = marketNumber(row?.[6]);
    return {
      code: contractId,
      name: contractId,
      type,
      strike: marketNumber(row?.[4]),
      multiplier: contractStyle === 'M' ? config.multiplier : null,
      expiry,
      dte: daysUntil(expiry),
      bidSize: null,
      bid: bid > 0 ? bid : null,
      ask: ask > 0 ? ask : null,
      askSize: null,
      last: marketNumber(row?.[1]),
      previousSettlement: marketNumber(row?.[3]),
      changePct: marketNumber(row?.[2]),
      volume: marketNumber(row?.[7]),
      openInterest: marketNumber(row?.[8]),
      quoteTime: formatSseQuoteTime(chain.date, chain.time),
      contractStyle,
      priceSource: 'sse-official-realtime',
    };
  }).filter((contract) => contract.code && contract.strike > 0);
  if (!contracts.length) throw new Error(`${month} 上交所官方期权行情为空`);

  return {
    ...config,
    assetType: 'option-chain',
    currency: 'CNY',
    months,
    selectedMonth: month,
    underlyingPrice,
    quoteTime: formatSseQuoteTime(chain.date, chain.time),
    contracts: enrichLocalGreeks(contracts, underlyingPrice),
    source: 'sse-official-realtime',
    freshness: 'realtime',
    receivedAt: new Date().toISOString(),
    notice: '上交所官方实时行情（含买卖一档、成交量与持仓量）。',
    greekNote: 'IV/Delta 优先按买卖中间价（无盘口时取最新价）以 Black-Scholes 反推，仅供研究。',
  };
}

function withUpstreamErrors(errors, fallbackMessage) {
  const error = errors[errors.length - 1] || new Error(fallbackMessage);
  error.upstreamErrors = errors.map((err) => String(err?.message || err).slice(0, 160));
  return error;
}

// 所有来源同时发起、按优先级取结果：主源失败时备用源已在途，最坏耗时≈单源超时而非多源超时之和。
async function loadByPriority(loaders, fallbackMessage) {
  const tasks = loaders.map((loader) => {
    const task = Promise.resolve().then(loader);
    task.catch(() => {});
    return task;
  });
  const errors = [];
  for (const task of tasks) {
    try { return await task; } catch (err) { errors.push(err); }
  }
  throw withUpstreamErrors(errors, fallbackMessage);
}

async function fetchSseChain(config, requestedMonth, realtime = true) {
  const months = await getSseMonths();
  const requested = /^\d{6}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : '';
  const month = requested && months.includes(requested) ? requested : (requested || months[0]);
  if (requested && !months.includes(requested)) months.unshift(requested);
  if (!month) throw new Error('暂未查询到上交所可用合约月份');
  // 交互查询优先走新浪实时通道（稳定、含买卖盘口与量仓）；上交所 32042 端口作为回退。
  // 收盘 Cron 优先官方，失败再回退新浪，避免快照落空。
  const loaders = realtime
    ? [() => fetchSinaOptionChain(config, month, months), () => fetchSseOfficialChain(config, month, months)]
    : [() => fetchSseOfficialChain(config, month, months), () => fetchSinaOptionChain(config, month, months)];
  return loadByPriority(loaders, `${config.symbol} 上交所期权链拉取失败`);
}

async function fetchSzseChain(config, requestedMonth, realtime = false) {
  const months = fallbackOptionMonths();
  const requested = /^\d{6}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : '';
  const month = requested || months[0];
  if (requested && !months.includes(requested)) months.unshift(requested);
  if (!month) throw new Error('暂未查询到深交所可用合约月份');
  // 实时模式优先走新浪实时盘口（毫秒级返回且含 Bid/Ask），深交所日终报表作为回退；
  // 收盘 Cron 保持深交所日终官方优先、新浪兜底。
  const loaders = realtime
    ? [() => fetchSinaOptionChain(config, month, months), () => fetchSzseOfficialCloseChain(config, month, months, realtime)]
    : [() => fetchSzseOfficialCloseChain(config, month, months, realtime), () => fetchSinaOptionChain(config, month, months)];
  return loadByPriority(loaders, `${config.symbol} 深交所期权链拉取失败`);
}

async function fetchCffexSinaMoChain(config, month, months) {
  const yymm = month.slice(2, 6);
  const pinzhong = `mo${yymm}`;
  const [payload, indexQuote] = await Promise.all([
    fetchJson(
      `https://stock.finance.sina.com.cn/futures/api/openapi.php/OptionService.getOptionData?type=futures&product=mo&exchange=cffex&pinzhong=${encodeURIComponent(pinzhong)}`,
      {
        headers: { Accept: 'application/json,*/*', 'User-Agent': BROWSER_USER_AGENT, Referer: 'https://stock.finance.sina.com.cn/' },
        timeoutMs: 5500,
        attempts: 2,
      },
    ).catch((err) => { throw new Error(`新浪MO期权链: ${err.message}`); }),
    fetchCnBenchmarkIndex(config.indexCode || '000852').catch(() => null),
  ]);
  const up = Array.isArray(payload?.result?.data?.up) ? payload.result.data.up : [];
  const down = Array.isArray(payload?.result?.data?.down) ? payload.result.data.down : [];
  if (!up.length && !down.length) throw new Error(`${config.symbol} ${month} 新浪中金所期权链为空`);

  const expiry = thirdFriday(month);
  const dte = daysUntil(expiry);
  const quoteTime = indexQuote?.quoteTime || shanghaiDate();
  const parseSide = (rows, type) => rows.map((row) => {
    const rawCode = String(row?.[8] || (typeof row?.[7] === 'string' && /[CP]\d/i.test(row[7]) ? row[7] : '')).trim();
    const strikeFromCode = marketNumber(/[CP](\d+(?:\.\d+)?)$/i.exec(rawCode)?.[1]);
    const strike = marketNumber(row?.[7]) || strikeFromCode;
    if (!(strike > 0)) return null;
    const bid = marketNumber(row?.[1]);
    const last = marketNumber(row?.[2]);
    const ask = marketNumber(row?.[3]);
    const code = (rawCode || `MO${yymm}-${type}-${strike}`).toUpperCase();
    return {
      code,
      name: code,
      type,
      strike,
      multiplier: config.multiplier,
      expiry,
      dte,
      bidSize: marketNumber(row?.[0]),
      bid: bid > 0 ? bid : null,
      ask: ask > 0 ? ask : null,
      askSize: marketNumber(row?.[4]),
      last: last > 0 ? last : null,
      settlement: null,
      previousSettlement: null,
      changePct: marketNumber(row?.[6]),
      volume: null,
      openInterest: marketNumber(row?.[5]),
      quoteTime,
      contractStyle: 'M',
      priceSource: 'sina-cffex-realtime',
    };
  }).filter(Boolean);

  const contracts = [...parseSide(up, 'C'), ...parseSide(down, 'P')];
  if (!contracts.length) throw new Error(`${config.symbol} ${month} 新浪中金所期权解析为空`);
  const underlyingPrice = indexQuote?.price || null;
  return {
    ...config,
    assetType: 'option-chain',
    currency: 'CNY',
    months,
    selectedMonth: month,
    underlyingPrice,
    underlyingQuoteTime: quoteTime,
    underlyingSource: indexQuote?.source || 'tencent-index',
    quoteTime,
    contracts: underlyingPrice > 0 ? enrichLocalGreeks(contracts, underlyingPrice) : contracts,
    delayed: false,
    source: 'sina-cffex-realtime',
    freshness: 'realtime',
    receivedAt: new Date().toISOString(),
    notice: `中金所中证1000股指期权（MO，乘数 ¥100/点，到期日为合约月第3个周五）；基准中证1000指数更新时间 ${quoteTime}。`,
    greekNote: 'IV/Delta 优先按买卖中间价（无盘口时取最新价）以 Black-Scholes 反推，仅供研究。',
  };
}

async function fetchCffexOfficialMoChain(config, month, months) {
  const yymm = month.slice(2, 6);
  const prefix = `MO${yymm}-`;
  const expiry = thirdFriday(month);
  const offsets = [0, -1, -2, -3];
  const [indexQuote, csvResults] = await Promise.all([
    fetchCnBenchmarkIndex(config.indexCode || '000852').catch(() => null),
    Promise.allSettled(offsets.map(async (offset) => {
      const dateStr = shanghaiDate(offset);
      const ym = dateStr.slice(0, 7).replace('-', '');
      const dd = dateStr.slice(8, 10);
      const ymd = dateStr.replace(/-/g, '');
      const buf = await fetchUpstream(
        `http://www.cffex.com.cn/sj/hqsj/rtj/${ym}/${dd}/${ymd}_1.csv`,
        { headers: { 'User-Agent': BROWSER_USER_AGENT, Referer: 'http://www.cffex.com.cn/' }, timeoutMs: 3200, attempts: 1 },
        'arrayBuffer',
      );
      const text = new TextDecoder('gb18030').decode(buf);
      const lines = text.split(/\r?\n/).filter((line) => line.startsWith(prefix));
      if (!lines.length) throw new Error('empty');
      return { dateStr, lines };
    })),
  ]);
  const hit = csvResults.find((r) => r.status === 'fulfilled' && r.value?.lines?.length);
  if (!hit) {
    const firstErr = csvResults.find((r) => r.status === 'rejected')?.reason?.message || '无可用官方 CSV';
    throw new Error(`中金所官方CSV: ${firstErr}`);
  }
  const { dateStr, lines } = hit.value;
  const dte = daysUntil(expiry, dateStr);
  const contracts = lines.map((line) => {
    const f = line.split(',');
    const code = String(f[0] || '').trim();
    const match = /^MO\d{4}-([CP])-(\d+(?:\.\d+)?)$/.exec(code);
    if (!match) return null;
    const type = match[1];
    const strike = marketNumber(match[2]);
    const close = marketNumber(f[8]);
    const settlement = marketNumber(f[9]);
    const prevSettlement = marketNumber(f[10]);
    const delta = marketNumber(f[13]);
    return {
      code,
      name: code,
      type,
      strike,
      multiplier: config.multiplier,
      expiry,
      dte,
      bidSize: null,
      bid: null,
      ask: null,
      askSize: null,
      last: close > 0 ? close : (settlement > 0 ? settlement : null),
      settlement: settlement > 0 ? settlement : null,
      previousSettlement: prevSettlement > 0 ? prevSettlement : null,
      changePct: prevSettlement > 0 && close > 0 ? Number(((close - prevSettlement) / prevSettlement * 100).toFixed(2)) : null,
      volume: marketNumber(f[4]),
      openInterest: marketNumber(f[6]),
      delta: delta != null ? (type === 'P' ? -Math.abs(delta) : Math.abs(delta)) : null,
      quoteTime: dateStr,
      contractStyle: 'M',
      priceSource: 'cffex-official-close',
    };
  }).filter(Boolean);
  if (!contracts.length) throw new Error(`${config.symbol} ${month} 中金所官方行情为空`);
  const underlyingPrice = indexQuote?.price || null;
  return {
    ...config,
    assetType: 'option-chain',
    currency: 'CNY',
    months,
    selectedMonth: month,
    underlyingPrice,
    underlyingQuoteTime: indexQuote?.quoteTime || dateStr,
    underlyingSource: indexQuote?.source || 'cffex-official-close',
    quoteTime: dateStr,
    contracts: underlyingPrice > 0 ? enrichLocalGreeks(contracts, underlyingPrice) : contracts,
    delayed: true,
    source: 'cffex-official-close',
    freshness: 'official-close',
    receivedAt: new Date().toISOString(),
    notice: `中金所中证1000股指期权官方日终行情（${dateStr}，乘数 ¥100/点，含官方 Delta）。`,
    greekNote: 'IV 按结算/收盘价以 Black-Scholes 反推，仅供研究。',
  };
}

async function fetchCffexChain(config, requestedMonth, realtime = true) {
  const months = fallbackCffexOptionMonths();
  const requested = /^\d{6}$/.test(String(requestedMonth || '')) ? String(requestedMonth) : '';
  const month = requested || months[0];
  if (requested && !months.includes(requested)) months.unshift(requested);
  const loaders = realtime
    ? [() => fetchCffexSinaMoChain(config, month, months), () => fetchCffexOfficialMoChain(config, month, months)]
    : [() => fetchCffexOfficialMoChain(config, month, months), () => fetchCffexSinaMoChain(config, month, months)];
  return loadByPriority(loaders, `${config.symbol} 中金所期权链拉取失败`);
}

async function fetchCnOptionChain(symbol, month, force = false, realtime = false, options = {}) {
  const normSymbol = String(symbol || '').trim().toUpperCase();
  const config = CN_OPTION_UNDERLYINGS[normSymbol];
  if (!config) throw new Error('仅支持 510500、159922、588000、MO');
  const cacheKey = `${normSymbol}-${month || 'near'}-${realtime ? 'realtime' : 'official'}`;
  const cached = cnOptionCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.time < 60000) return { ...cached.data, cached: true };
  try {
    // 并行拉取对应基准指数（中证500 / 科创50 / 中证1000），异常吞掉绝不阻塞主期权链。
    const indexCode = config.indexCode || '000905';
    const [data, index] = await Promise.all([
      config.exchange === 'SSE'
        ? fetchSseChain(config, month, realtime)
        : config.exchange === 'CFFEX'
          ? fetchCffexChain(config, month, realtime)
          : fetchSzseChain(config, month, realtime),
      fetchCnBenchmarkIndex(indexCode).catch(() => cnIndexCache.get(indexCode)?.data || null),
    ]);
    const enriched = index && data.underlyingPrice > 0 ? {
      ...data,
      indexCode: index.code || indexCode,
      indexName: index.name || config.indexName,
      indexPrice: index.price,
      indexQuoteTime: index.quoteTime,
      indexSource: index.source,
      contracts: data.contracts.map((contract) => ({
        ...contract,
        indexStrike: contract.strike > 0 ? (contract.strike / data.underlyingPrice) * index.price : null,
      })),
    } : {
      ...data,
      indexCode,
      indexName: config.indexName,
    };
    const fetchedAt = new Date().toISOString();
    const dataDate = String(enriched.quoteTime || enriched.underlyingQuoteTime || shanghaiDate()).slice(0, 10);
    const snapshot = {
      ...enriched,
      dataDate,
      fetchedAt,
      snapshotSavedAt: Date.now(),
    };
    cnOptionCache.set(cacheKey, { time: Date.now(), data: snapshot });
    const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
    const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (redisUrl && redisToken && options.persist !== false) {
      // 普通查询不阻塞行情响应；收盘 Cron 会显式 await 持久化。
      redisSet(redisUrl, redisToken, `wheel_cn_option_${cacheKey}`, JSON.stringify(snapshot)).catch(() => {});
    }
    return { ...snapshot, cached: false, stale: false };
  } catch (error) {
    let fallback = cached?.data || null;
    if (!fallback) {
      const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
      const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
      if (redisUrl && redisToken) {
        try {
          // 实时请求与收盘 Cron 使用不同缓存键；实时失败时必须读取收盘快照。
          const requestedMonth = /^\d{6}$/.test(String(month || ''))
            ? String(month)
            : fallbackOptionMonths()[0];
          const altMode = realtime ? 'official' : 'realtime';
          const keys = [
            `wheel_cn_option_${cacheKey}`,
            `wheel_cn_option_${symbol}-${month || 'near'}-${altMode}`,
            `wheel_cn_option_eod_latest_${symbol}_${requestedMonth}`,
            `wheel_cn_option_preclose_latest_${symbol}_${requestedMonth}`,
          ];
          for (const key of keys) {
            const raw = await redisGet(redisUrl, redisToken, key);
            const parsed = raw ? JSON.parse(raw) : null;
            if (parsed?.contracts?.length) {
              fallback = parsed;
              break;
            }
          }
        } catch {}
      }
    }
    if (fallback) {
      const snapshotTime = fallback.dataDate || fallback.quoteTime || (fallback.snapshotSavedAt
        ? new Date(fallback.snapshotSavedAt).toISOString()
        : '时间未知');
      const isSzseClose = fallback.source === 'szse-official-close';
      return {
        ...fallback,
        cached: true,
        stale: true,
        freshness: 'stale',
        cacheScope: cached ? 'memory' : 'shared',
        staleReason: isSzseClose ? 'official-close-lag' : 'upstream-unavailable',
        upstreamErrors: error?.upstreamErrors || [String(error?.message || error).slice(0, 160)],
        warning: isSzseClose
          ? `深交所期权链为日终口径，最新官方发布日为 ${snapshotTime}；当前为云端保存的官方快照。`
          : `实时行情源暂时不可用，已返回云端最近快照（${snapshotTime}）。`,
      };
    }
    throw error;
  }
}

function cnOptionEodKey(symbol, month) {
  return `wheel_cn_option_eod_latest_${symbol}_${month}`;
}

async function persistCnOptionSnapshot(snapshot, cacheKey, options = {}) {
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) throw new Error('未配置 UPSTASH_REDIS_REST_URL/TOKEN，无法保存收盘快照');
  const month = snapshot.selectedMonth;
  const dataDate = snapshot.dataDate || String(snapshot.quoteTime || shanghaiDate()).slice(0, 10);
  const mode = options.mode || 'eod';
  const isPreclose = mode === 'preclose';
  const latestKey = isPreclose
    ? `wheel_cn_option_preclose_latest_${snapshot.symbol}_${month}`
    : cnOptionEodKey(snapshot.symbol, month);
  const value = JSON.stringify({
    ...snapshot,
    dataDate,
    fetchedAt: snapshot.fetchedAt || new Date().toISOString(),
    snapshotMode: mode,
    snapshotSource: snapshot.source || null,
    freshness: isPreclose ? (snapshot.freshness || 'delayed') : 'official-close',
    notice: isPreclose
      ? `盘中预备快照（${dataDate}）；期权链可能仍为上一交易日官方口径。`
      : `交易日收盘快照（${dataDate}）；盘中实时数据不可用时将自动使用此快照。`,
    stale: false,
  });
  const keys = [
    `wheel_cn_option_${cacheKey}`,
    isPreclose
      ? `wheel_cn_option_preclose_${snapshot.symbol}_${dataDate}_${month}`
      : `wheel_cn_option_eod_${snapshot.symbol}_${dataDate}_${month}`,
    latestKey,
  ];
  const results = await Promise.all(keys.map((key) => redisSet(redisUrl, redisToken, key, value)));
  if (results.some((ok) => !ok)) throw new Error('收盘快照写入 Redis 失败');
  return { key: latestKey, dataDate, month };
}

async function runCnOptionEodSync(symbol) {
  const normSymbol = String(symbol || '').toUpperCase();
  const configuredMonths = normSymbol === 'MO' ? fallbackCffexOptionMonths() : fallbackOptionMonths();
  const months = process.env.CN_OPTION_EOD_ALL_MONTHS === '1'
    ? configuredMonths
    : configuredMonths.slice(0, 2);
  const startedAt = new Date().toISOString();
  const results = [];
  const errors = [];
  for (const month of months) {
    try {
      // 收盘任务不请求腾讯盘中价，保证 ETF、期权链和 Greeks 使用同一交易日口径。
      const payload = await fetchCnOptionChain(normSymbol, month, true, false, { persist: false });
      const saved = await persistCnOptionSnapshot({
        ...payload,
        snapshotMode: 'eod',
        fetchedAt: new Date().toISOString(),
      }, `${normSymbol}-${month}-official`);
      results.push({ symbol: normSymbol, month, dataDate: saved.dataDate, contracts: payload.contracts?.length || 0 });
    } catch (error) {
      errors.push({ symbol: normSymbol, month, error: error.message });
    }
  }
  return {
    symbol,
    startedAt,
    finishedAt: new Date().toISOString(),
    months,
    saved: results,
    errors,
    ok: results.length > 0 && errors.length === 0,
  };
}

async function runCnOptionPrecloseSync(symbol) {
  const normSymbol = String(symbol || '').toUpperCase();
  const months = (normSymbol === 'MO' ? fallbackCffexOptionMonths() : fallbackOptionMonths()).slice(0, 2);
  const startedAt = new Date().toISOString();
  const results = [];
  const errors = [];
  for (const month of months) {
    try {
      // 预备任务请求盘中标的价；深交所期权链仍可能是上一交易日官方收盘口径。
      const payload = await fetchCnOptionChain(symbol, month, true, true, { persist: false });
      const saved = await persistCnOptionSnapshot({
        ...payload,
        snapshotMode: 'preclose',
        fetchedAt: new Date().toISOString(),
      }, `${symbol}-${month}-realtime`, { mode: 'preclose' });
      results.push({ symbol, month, dataDate: saved.dataDate, contracts: payload.contracts?.length || 0 });
    } catch (error) {
      errors.push({ symbol, month, error: error.message });
    }
  }
  return {
    symbol,
    startedAt,
    finishedAt: new Date().toISOString(),
    months,
    saved: results,
    errors,
    ok: results.length > 0 && errors.length === 0,
  };
}

// ══════════════════════════════════════════════════
// 虚拟币永续 K 线（/api/crypto-klines 与开单存档共用）
// ══════════════════════════════════════════════════
async function fetchCryptoKlineInterval(sym, iv, limit, force = false) {
  const okxBarMap = { '4h': '4H', '1h': '1H', '15m': '15m', '5m': '5m' };
  const msPerBar = { '4h': 4 * 3600000, '1h': 3600000, '15m': 900000, '5m': 300000 };
  const ttlMap = { '4h': 90000, '1h': 60000, '15m': 25000, '5m': 15000 };

  if (!globalThis.__cryptoKlineCache) globalThis.__cryptoKlineCache = new Map();
  if (!globalThis.__cryptoKlineInflight) globalThis.__cryptoKlineInflight = new Map();
  const cache = globalThis.__cryptoKlineCache;
  const inflight = globalThis.__cryptoKlineInflight;

  const parseOkx = (rows) => {
    const byTime = new Map();
    for (const r of rows || []) {
      const time = Math.floor(Number(r[0]) / 1000);
      const close = Number(r[4]);
      if (!Number.isFinite(time) || !Number.isFinite(close) || !(close > 0)) continue;
      byTime.set(time, {
        time,
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close,
        volume: Number(r[5]) || 0,
      });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  };

  const fetchOkxHistoryPage = async (instId, bar, afterCursor, pageLimit) => {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=${encodeURIComponent(instId)}&bar=${bar}&after=${encodeURIComponent(String(afterCursor))}&limit=${pageLimit}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const resp = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT },
          signal: AbortSignal.timeout(attempt === 0 ? 3200 : 2500),
        });
        if (resp.ok) {
          const json = await resp.json();
          if (json?.code === '0' && Array.isArray(json.data) && json.data.length) {
            return json.data;
          }
        }
      } catch {
        // retry once on transient network/429 blip
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 160));
    }
    return [];
  };

  const ck = `${sym}:${iv}:${limit}`;
  const hit = cache.get(ck);
  const started = Date.now();
  const barMs = msPerBar[iv];
  const epoch = Math.floor(started / barMs);
  const flightKey = ck + ':' + epoch;
  if (!force && hit && started - hit.ts < ttlMap[iv] &&
      Math.floor(hit.val.sampleMs / barMs) === epoch) {
    return { ...hit.val, cached: true };
  }
  if (!force && inflight.has(flightKey)) return inflight.get(flightKey);

  // 用请求发起时刻保守封顶。未确认的柱不可因网络延迟而变成终值。
  const remember = (val, sampleMs = started) => {
    const value = { ...val, sampleMs };
    if (started >= (cache.get(ck)?.ts || 0)) cache.set(ck, { ts: started, val: value });
    return { ...value, cached: false };
  };
  const run = (async () => {
    const errs = [];
    // 1. OKX Perpetual Swap (BTC/ETH/SOL/HYPE/BNB/XAU/XAG 全覆盖；>300根并发翻页补齐，最高 900 根确保 EMA200 长历史贯通)
    for (const suffix of ['-USDT-SWAP', '-USDT']) {
      try {
        const instId = `${sym}${suffix}`;
        const firstLimit = Math.min(300, limit);
        const r = await fetch(
          `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(instId)}&bar=${okxBarMap[iv]}&limit=${firstLimit}`,
          { headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3500) }
        );
        if (r.ok) {
          const j = await r.json();
          if (j?.code === '0' && Array.isArray(j.data) && j.data.length >= 20) {
            const source = suffix.includes('SWAP') ? `OKX Swap (${instId})` : `OKX Spot (${instId})`;
            const sampleMs = j.data.reduce((ms, row) => String(row[8]) === '0'
              ? Math.min(ms, Number(row[0]) + barMs - 1) : ms, started);
            if (!Number.isFinite(sampleMs)) throw new Error('K 线时间异常');
            let candles = parseOkx(j.data);
            const step = barMs / 1000;
            const oldest = candles[0]?.time;
            const contiguous = (rows) => rows.every((b, k) => !k || b.time === rows[k-1].time + step);
            if (!oldest || !contiguous(candles)) throw new Error('首页 K 线不连续');
            // 仅复用同一市场已确认且与新首页无缝衔接的历史。
            if (!force && hit?.val.source === source && !hit.val.incomplete) {
              const prefix = hit.val.candles.filter(b => b.time < oldest && (b.time + step) * 1000 <= hit.val.sampleMs);
              if (prefix.at(-1)?.time === oldest - step && prefix.length + candles.length >= limit) {
                candles = prefix.concat(candles).slice(-limit);
              }
            }
            let incomplete = false;
            if (candles.length < limit && j.data.length >= 280) {
              const tasks = [];
              for (let offset = 0; offset < limit - candles.length; offset += 300) {
                tasks.push(fetchOkxHistoryPage(instId, okxBarMap[iv], oldest * 1000 - offset * barMs,
                  Math.min(300, Math.max(60, limit - candles.length - offset))));
              }
              for (const rows of await Promise.all(tasks)) {
                const older = parseOkx(rows).filter(b => b.time < candles[0].time);
                if (!older.length || older.at(-1).time + step !== candles[0].time || !contiguous(older)) {
                  incomplete = true;
                  break;
                }
                candles = older.concat(candles);
              }
              if (candles.length < limit) incomplete = true;
            }
            return remember({ interval: iv, candles: candles.slice(-limit), source, incomplete }, sampleMs);
          }
          // 仅当合约不存在或条数不足时才继续尝试现货 -USDT；若限频/报错直接切备用源
          if (j?.code && j.code !== '0' && j.code !== '51001') {
            errs.push(`OKX${suffix}: code=${j.code}`);
            break;
          }
        } else if (r.status === 429 || r.status >= 500) {
          errs.push(`OKX${suffix}: HTTP ${r.status}`);
          break;
        }
      } catch (e) {
        errs.push(`OKX${suffix}: ${e.message}`);
        // 网络/超时直接切备用源，避免双倍消耗 Vercel 10 秒函数预算
        break;
      }
    }
    // 2. Hyperliquid Perp API
    try {
      const endTime = Date.now();
      const startTime = endTime - (msPerBar[iv] * (limit + 5));
      const r = await fetch('https://api.hyperliquid.xyz/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_USER_AGENT },
        body: JSON.stringify({ type: 'candleSnapshot', req: { coin: sym, interval: iv, startTime, endTime } }),
        signal: AbortSignal.timeout(2800),
      });
      if (r.ok) {
        const arr = await r.json();
        if (Array.isArray(arr) && arr.length >= 20) {
          const candles = arr
            .map((c) => ({
              time: Math.floor(Number(c.t) / 1000),
              open: Number(c.o),
              high: Number(c.h),
              low: Number(c.l),
              close: Number(c.c),
              volume: Number(c.v) || 0,
            }))
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
            .sort((a, b) => a.time - b.time)
            .slice(-limit);
          const val = { interval: iv, candles, source: `Hyperliquid (${sym})` };
          return remember(val);
        }
      }
    } catch (e) { errs.push(`HL: ${e.message}`); }
    // 3. Binance Vision Spot fallback
    try {
      const r = await fetch(
        `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(sym + 'USDT')}&interval=${iv}&limit=${limit}`,
        { headers: { Accept: 'application/json', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(2800) }
      );
      if (r.ok) {
        const arr = await r.json();
        if (Array.isArray(arr) && arr.length >= 20) {
          const candles = arr
            .map((k) => ({
              time: Math.floor(Number(k[0]) / 1000),
              open: Number(k[1]),
              high: Number(k[2]),
              low: Number(k[3]),
              close: Number(k[4]),
              volume: Number(k[5]) || 0,
            }))
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
            .sort((a, b) => a.time - b.time);
          const val = { interval: iv, candles, source: `Binance (${sym}USDT)` };
          return remember(val);
        }
      }
    } catch (e) { errs.push(`Binance: ${e.message}`); }

    if (hit?.val) return { ...hit.val, cached: true, stale: true };
    throw new Error(`未获取到 ${sym} ${iv} K 线（${errs.slice(0, 2).join('; ')}）`);
  })();

  if (!force) inflight.set(flightKey, run);
  try { return await run; }
  finally { if (inflight.get(flightKey) === run) inflight.delete(flightKey); }
}

// ══════════════════════════════════════════════════
// 虚拟币开单存档：服务器扫描新信号、记录止盈止损，存 Redis，每个币一个 key
// 触发：Vercel Cron 每天 4 次 + 打开页面时（同一币 10 分钟内最多扫一次）
// 扫描只依赖已收盘 K 线，晚几小时补扫结果也一样；15m 可回看约 6 天
// ══════════════════════════════════════════════════
const CRYPTO_TRADE_SYMBOLS = ['BTC', 'ETH', 'SOL', 'HYPE', 'BNB', 'XAU', 'XAG'];
const CRYPTO_TRADE_MAX_AGE_MS = 10 * 60 * 1000;
const cryptoTradeInflight = new Map();
const cryptoTradeLastTry = new Map();
let cryptoEnginePromise = null;

function loadCryptoEngine() {
  cryptoEnginePromise ||= import('../src/cryptoQuant.js')
    .then((m) => (m.buildSymbolTradeRecords ? m : m.default));
  return cryptoEnginePromise;
}

function cryptoTradesLocalFile(sym) {
  const path = require('path');
  return path.join(path.dirname(process.env.LOCAL_DATA_FILE), `crypto_trades_v10_${sym}.json`);
}

// 读取失败必须抛错：绝不能把「读不到」当成「没有记录」，否则会用空数据覆盖历史
async function readCryptoTrades(sym) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  let raw = null;
  if (url && token) {
    const r = await fetch(`${url}/get/${encodeURIComponent(`wheel_crypto_trades_v10_${sym}`)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = await r.json();
    if (!r.ok || data.error || !('result' in data)) throw new Error(`存档读取失败 ${data.error || r.status}`);
    raw = data.result;
  } else if (canUseLocalFileStorage()) {
    raw = await require('fs').promises.readFile(cryptoTradesLocalFile(sym), 'utf8')
      .catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  } else {
    throw new Error('服务器未配置 Redis，无法存档');
  }
  if (!raw) return { symbol: sym, trades: [], updatedAt: null };
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved?.trades)) throw new Error('存档格式异常');
  return saved;
}

async function writeCryptoTrades(sym, record) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    const ok = await redisSet(url, token, `wheel_crypto_trades_v10_${sym}`, JSON.stringify(record));
    if (!ok) throw new Error('存档写入失败');
    return;
  }
  const file = cryptoTradesLocalFile(sym);
  await require('fs').promises.mkdir(require('path').dirname(file), { recursive: true });
  await require('fs').promises.writeFile(file, JSON.stringify(record));
}

// ══════════════════════════════════════════════════
// 虚拟币信号推送引擎（iPhone PWA 原生 Web Push + Bark 双通道）
// 仅追加新键，绝不触碰 wheel_crypto_trades_v1..v9 历史开单存档
// ══════════════════════════════════════════════════
const CRYPTO_VAPID_KEY = 'wheel_crypto_vapid_v1';
const CRYPTO_NOTIFY_CONFIG_KEY = 'wheel_crypto_notify_config_v1';
const CRYPTO_NOTIFIED_KEY = 'wheel_crypto_notified_v5';
const CRYPTO_ALERT_LOG_KEY = 'wheel_crypto_alert_log_v5';
const CRYPTO_MOBILE_BASE_URL = 'https://wheel-data.vercel.app/m';

function cryptoKvLocalFile(name) {
  const path = require('path');
  return path.join(path.dirname(process.env.LOCAL_DATA_FILE), `${name}.json`);
}

async function readCryptoKv(redisKey, localName, fallback) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  let raw = null;
  if (url && token) {
    const r = await fetch(`${url}/get/${encodeURIComponent(redisKey)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && !data.error && 'result' in data) raw = data.result;
  } else if (canUseLocalFileStorage()) {
    raw = await require('fs').promises.readFile(cryptoKvLocalFile(localName), 'utf8').catch(() => null);
  }
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function writeCryptoKv(redisKey, localName, value) {
  const str = JSON.stringify(value);
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    const ok = await redisSet(url, token, redisKey, str);
    if (!ok) throw new Error(`写入 ${redisKey} 失败`);
    return;
  }
  if (!canUseLocalFileStorage()) throw new Error('服务器未配置 Redis，无法保存配置');
  const file = cryptoKvLocalFile(localName);
  await require('fs').promises.mkdir(require('path').dirname(file), { recursive: true });
  await require('fs').promises.writeFile(file, str);
}

function defaultNotifyConfig() {
  return {
    barkUrl: '',
    barkSound: 'bell',
    barkLevel: 'timeSensitive',
    events: { entry: true, addOn: true, exit: true },
    subscriptions: [],
    updatedAt: null,
  };
}

async function readNotifyConfig() {
  const raw = await readCryptoKv(CRYPTO_NOTIFY_CONFIG_KEY, CRYPTO_NOTIFY_CONFIG_KEY, null);
  const base = defaultNotifyConfig();
  if (!raw || typeof raw !== 'object') return base;
  return {
    barkUrl: typeof raw.barkUrl === 'string' ? raw.barkUrl : '',
    barkSound: typeof raw.barkSound === 'string' && raw.barkSound ? raw.barkSound : 'bell',
    barkLevel: ['active', 'timeSensitive', 'passive'].includes(raw.barkLevel) ? raw.barkLevel : 'timeSensitive',
    events: {
      entry: raw.events?.entry !== false,
      addOn: raw.events?.addOn !== false,
      exit: raw.events?.exit !== false,
    },
    subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions.filter((s) => s?.endpoint && s?.keys?.p256dh && s?.keys?.auth) : [],
    updatedAt: raw.updatedAt || null,
  };
}

function normalizeBarkUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    // 支持直接粘贴 Bark 设备 Key
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(candidate)) {
      throw new Error('Bark 地址或 Key 格式不正确（请输入 https://api.day.app/你的Key 或直接填设备 Key）');
    }
    candidate = `https://api.day.app/${candidate}`;
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Bark URL 格式不正确');
  }
  if (parsed.protocol !== 'https:') throw new Error('Bark 地址必须使用 HTTPS');
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost'
    || host.endsWith('.local')
    || /^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host)
    || host === '::1'
    || host === '[::1]'
  ) {
    throw new Error('Bark 地址不能指向内网地址');
  }
  // 去掉末尾多余的占位路径或斜杠，仅保留协议+域名+设备Key前缀
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (!segments.length) throw new Error('Bark 地址缺少设备 Key');
  return `${parsed.origin}/${segments[0]}`;
}

function maskBarkUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    const key = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    const masked = key.length <= 6 ? '***' : `${key.slice(0, 3)}***${key.slice(-3)}`;
    return `${u.origin}/${masked}`;
  } catch {
    return '***';
  }
}

let webPushPromise = null;
function loadWebPush() {
  webPushPromise ||= import('web-push').then((m) => m.default || m);
  return webPushPromise;
}

async function getOrCreateVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: String(process.env.VAPID_PUBLIC_KEY).trim(),
      privateKey: String(process.env.VAPID_PRIVATE_KEY).trim(),
      subject: String(process.env.VAPID_SUBJECT || 'mailto:alerts@wheel-data.vercel.app').trim(),
    };
  }
  const existing = await readCryptoKv(CRYPTO_VAPID_KEY, CRYPTO_VAPID_KEY, null);
  if (existing?.publicKey && existing?.privateKey) {
    return {
      publicKey: existing.publicKey,
      privateKey: existing.privateKey,
      subject: existing.subject || 'mailto:alerts@wheel-data.vercel.app',
    };
  }
  const webpush = await loadWebPush();
  const pair = webpush.generateVAPIDKeys();
  const saved = {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    subject: 'mailto:alerts@wheel-data.vercel.app',
    createdAt: new Date().toISOString(),
  };
  await writeCryptoKv(CRYPTO_VAPID_KEY, CRYPTO_VAPID_KEY, saved).catch(() => {});
  return saved;
}

async function dispatchCryptoNotification(event, config) {
  const result = {
    bark: { enabled: Boolean(config.barkUrl), ok: false, error: '' },
    webPush: { enabled: config.subscriptions.length > 0, sent: 0, failed: 0, pruned: 0, error: '' },
  };
  const jumpUrl = event.url || CRYPTO_MOBILE_BASE_URL;

  // 1) Bark 推送（iOS APNs 原生直达）
  if (config.barkUrl) {
    try {
      const resp = await fetch(config.barkUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          title: event.title,
          body: event.body,
          group: '叠Buff信号',
          sound: config.barkSound || 'bell',
          level: config.barkLevel || 'timeSensitive',
          url: jumpUrl,
          icon: 'https://wheel-data.vercel.app/icon-crypto-192.png',
        }),
        signal: AbortSignal.timeout(8000),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && (data.code == null || data.code === 200)) {
        result.bark.ok = true;
      } else {
        result.bark.error = data.message || `HTTP ${resp.status}`;
      }
    } catch (e) {
      result.bark.error = e.message;
    }
  }

  // 2) iPhone PWA 原生 Web Push
  if (config.subscriptions.length > 0) {
    try {
      const webpush = await loadWebPush();
      const vapid = await getOrCreateVapidKeys();
      webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
      const payload = JSON.stringify({
        title: event.title,
        body: event.body,
        tag: event.key || `crypto-${Date.now()}`,
        url: jumpUrl,
        symbol: event.symbol || '',
        tradeId: event.tradeId || '',
        kind: event.kind || 'entry',
        ts: event.ts || Math.floor(Date.now() / 1000),
      });
      const deadEndpoints = new Set();
      await Promise.all(config.subscriptions.map(async (sub) => {
        try {
          await webpush.sendNotification(sub, payload, { TTL: 3600, urgency: 'high' });
          result.webPush.sent += 1;
        } catch (err) {
          result.webPush.failed += 1;
          const code = Number(err?.statusCode || 0);
          if (code === 404 || code === 410) {
            deadEndpoints.add(sub.endpoint);
          } else if (!result.webPush.error) {
            result.webPush.error = err?.body || err?.message || `HTTP ${code || 'ERR'}`;
          }
        }
      }));
      if (deadEndpoints.size > 0) {
        result.webPush.pruned = deadEndpoints.size;
        const nextSubs = config.subscriptions.filter((s) => !deadEndpoints.has(s.endpoint));
        await writeCryptoKv(CRYPTO_NOTIFY_CONFIG_KEY, CRYPTO_NOTIFY_CONFIG_KEY, {
          ...config,
          subscriptions: nextSubs,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    } catch (e) {
      result.webPush.error = e.message;
    }
  }

  return result;
}

async function detectAndNotifyTradeEvents(sym, prevTrades, nextTrades, nowSec) {
  const { formatCryptoPrice } = await loadCryptoEngine();
  const px = (v) => formatCryptoPrice(v, sym);
  const prevByKey = new Map((prevTrades || []).map((t) => [t.dedupKey || `${sym}:${t.bar4hTime}:${t.side}`, t]));
  const events = [];

  for (const t of nextTrades || []) {
    if (t.isCounterProbe) continue; // 观察轨保留模拟记录，不发送交易提醒
    const tKey = t.dedupKey || `${sym}:${t.bar4hTime}:${t.side}`;
    const prev = prevByKey.get(tKey);
    const sideCn = t.side === 'SHORT' ? '做空' : '做多';
    const jumpUrl = `${CRYPTO_MOBILE_BASE_URL}?symbol=${encodeURIComponent(sym)}&trade=${encodeURIComponent(t.id)}`;

    // 1) 新开单信号（仅推送近 6 小时内新触发的 A/AB 信号，避免首次回补旧单刷屏）
    if (!prev && nowSec - t.ts <= 6 * 3600) {
      events.push({
        key: `entry:${tKey}`,
        category: 'entry',
        kind: 'entry',
        symbol: sym,
        tradeId: t.id,
        side: t.side,
        ts: t.ts,
        createdAt: new Date(nowSec * 1000).toISOString(),
        title: `🔔 ${sym} ${sideCn} ${t.id} · ${t.sizingTag}`,
        body: `${t.keyLevelLabel} · 进 ${px(t.entry)} · SL ${px(t.sl)} · T1 ${px(t.t1)} · T2 ${px(t.t2)}`,
        url: jumpUrl,
      });
    }

    if (prev) {
      // 2) B 批破颈线 / C 批 1H 双顶右肩破 21 加仓提醒
      const prevTags = new Set((prev.tranches || []).map((tr) => tr.tag));
      const filledPct = Math.round((t.tranches || []).reduce((s, tr) => s + (tr.w || 0), 0) * 100);
      for (const tr of t.tranches || []) {
        if ((tr.tag === 'B' || tr.tag === 'C') && !prevTags.has(tr.tag) && nowSec - (tr.ts || t.ts) <= 6 * 3600) {
          const reason = tr.tag === 'C' ? '1H双顶/底右肩破21' : '15m收盘破颈线';
          events.push({
            key: `addon:${tKey}:${tr.tag}`,
            category: 'addOn',
            kind: `addon_${tr.tag}`,
            symbol: sym,
            tradeId: t.id,
            side: t.side,
            ts: tr.ts || nowSec,
            createdAt: new Date(nowSec * 1000).toISOString(),
            title: `➕ ${sym} ${t.id} 触发 ${tr.tag}批(${Math.round((tr.w || 0) * 100)}%)`,
            body: `${sideCn}加仓 · ${reason} @ ${px(tr.entry)} · 已成交 ${filledPct}%`,
            url: jumpUrl,
          });
        }
      }

      // 3) 止盈 / 止损平仓提醒
      const prevHitT1 = Boolean(prev.simHitT1 || prev.status === 'OPEN_T1');
      const curHitT1 = Boolean(t.simHitT1 || t.status === 'OPEN_T1');
      if (!prev.closed && t.closed) {
        const riskPct = Number(t.riskAcctPct);
        const unitU = Number.isFinite(riskPct) && riskPct > 0 ? 10 * riskPct : 5;
        const pnlU = (t.realizedR * unitU).toFixed(1);
        const icon = t.realizedR > 0 ? '✅' : '🛑';
        const rStr = `${t.realizedR > 0 ? '+' : ''}${Number(t.realizedR).toFixed(2)}R`;
        events.push({
          key: `close:${tKey}:${t.status}`,
          category: 'exit',
          kind: t.realizedR > 0 ? 'win' : 'loss',
          symbol: sym,
          tradeId: t.id,
          side: t.side,
          ts: nowSec,
          createdAt: new Date(nowSec * 1000).toISOString(),
          title: `${icon} ${sym} ${t.id} ${t.statusShort} ${rStr}`,
          body: `${sideCn}离场 @ ${px(t.exitPrice)} · 1kU基准 ${t.realizedR > 0 ? '+' : ''}${pnlU}U`,
          url: jumpUrl,
        });
      } else if (!prevHitT1 && curHitT1) {
        events.push({
          key: `t1:${tKey}`,
          category: 'exit',
          kind: 't1',
          symbol: sym,
          tradeId: t.id,
          side: t.side,
          ts: nowSec,
          createdAt: new Date(nowSec * 1000).toISOString(),
          title: `🎯 ${sym} ${t.id} 触及 T1(1.5R) 推保本`,
          body: `${sideCn}半仓落袋 @ ${px(t.t1)} · 余仓止损移至各批成本保本`,
          url: jumpUrl,
        });
      }
    }
  }

  if (!events.length) return [];

  const notified = await readCryptoKv(CRYPTO_NOTIFIED_KEY, CRYPTO_NOTIFIED_KEY, {});
  const freshEvents = events.filter((e) => !notified[e.key]);
  if (!freshEvents.length) return [];

  const config = await readNotifyConfig();
  const alertLog = await readCryptoKv(CRYPTO_ALERT_LOG_KEY, CRYPTO_ALERT_LOG_KEY, []);
  const nextLog = Array.isArray(alertLog) ? [...alertLog] : [];

  for (const ev of freshEvents) {
    notified[ev.key] = nowSec;
    nextLog.unshift({
      key: ev.key,
      category: ev.category,
      kind: ev.kind,
      symbol: ev.symbol,
      tradeId: ev.tradeId,
      side: ev.side,
      ts: ev.ts,
      createdAt: ev.createdAt,
      title: ev.title,
      body: ev.body,
      url: ev.url,
    });
    if (config.events?.[ev.category] !== false && (config.barkUrl || config.subscriptions.length > 0)) {
      await dispatchCryptoNotification(ev, config).catch(() => {});
    }
  }

  // 裁剪去重表（保留最新 500 条）与提醒日志（保留最新 60 条）
  const keptNotified = Object.fromEntries(
    Object.entries(notified)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 500)
  );
  await Promise.all([
    writeCryptoKv(CRYPTO_NOTIFIED_KEY, CRYPTO_NOTIFIED_KEY, keptNotified).catch(() => {}),
    writeCryptoKv(CRYPTO_ALERT_LOG_KEY, CRYPTO_ALERT_LOG_KEY, nextLog.slice(0, 60)).catch(() => {}),
  ]);
  return freshEvents;
}

async function runCryptoTradeSync(sym, saved) {
  const sec = { '4h': 14400, '1h': 3600, '15m': 900 };
  const ivs = Object.keys(sec);
  const results = await Promise.all(ivs.map((iv) => fetchCryptoKlineInterval(sym, iv, 900)));
  const nowSec = Math.floor(Date.now() / 1000);
  const timeframes = {};
  results.forEach((r, i) => {
    const iv = ivs[i];
    // 存档只认 OKX 永续：换交易所价格有偏差，可能误判止损
    if (!String(r.source).startsWith('OKX Swap') || r.stale) throw new Error(`${iv} 行情不是最新 OKX 永续数据，本次不更新`);
    const boundary = Math.floor(nowSec / sec[iv]) * sec[iv];
    if (r.incomplete || !Number.isFinite(r.sampleMs) || r.sampleMs < boundary * 1000) {
      throw new Error(`${iv} 收盘尚未确认或历史缺页，等待重试`);
    }
    const bars = r.candles.filter((b) => b.time + sec[iv] <= boundary);
    if (bars.at(-1)?.time !== boundary - sec[iv]) throw new Error(`${iv} 缺少最近收盘柱`);
    for (let k = 1; k < bars.length; k += 1) {
      if (bars[k].time - bars[k - 1].time !== sec[iv]) throw new Error(`${iv} 行情有缺口，本次不更新`);
    }
    timeframes[iv] = bars;
  });
  const { buildSymbolTradeRecords } = await loadCryptoEngine();
  const { liveTrades } = buildSymbolTradeRecords(timeframes, sym, saved.trades, { nowSec, archive: true });
  if (liveTrades.length < saved.trades.length) throw new Error('新结果比存档少，已拒绝覆盖');
  const record = { symbol: sym, trades: liveTrades, updatedAt: new Date(Date.now()).toISOString() };
  await writeCryptoTrades(sym, record);
  // 异步检测并推送新开单 / 加仓 / 平仓事件（失败不影响主存档）
  await detectAndNotifyTradeEvents(sym, saved.trades, liveTrades, nowSec).catch(() => {});
  return record;
}

/** 返回某币存档；过期则先补扫。补扫失败时仍返回旧存档，并带上 error */
async function getCryptoTrades(sym) {
  const saved = await readCryptoTrades(sym);
  const fresh = saved.updatedAt && Date.now() - Date.parse(saved.updatedAt) < CRYPTO_TRADE_MAX_AGE_MS;
  const triedRecently = Date.now() - (cryptoTradeLastTry.get(sym) || 0) < 60 * 1000;
  if (cryptoTradeInflight.has(sym)) return cryptoTradeInflight.get(sym);
  if (fresh || triedRecently) return saved;
  cryptoTradeLastTry.set(sym, Date.now());
  const job = runCryptoTradeSync(sym, saved)
    .catch((e) => ({ ...saved, error: e.message }))
    .finally(() => cryptoTradeInflight.delete(sym));
  cryptoTradeInflight.set(sym, job);
  return job;
}

module.exports = async function handler(req, res) {
  applySecurityAndCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const reqUrl = req.url || '';
  // 统一在最上面解析一次密码，后面所有需要鉴权的分支都用它
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const passwordOk = !!process.env.ACCESS_PASSWORD && safeEqual(token, process.env.ACCESS_PASSWORD);
  const requirePassword = (message = '密码错误') => {
    const rate = checkAuthRateLimit(req);
    if (rate.limited) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: '验证失败次数过多，请稍后再试' });
      return false;
    }
    if (!passwordOk) {
      rejectUnauthorized(req, res, message);
      return false;
    }
    clearAuthFailures(req);
    return true;
  };

  if (reqUrl.split('?')[0] === '/api/tv-events') {
    return require('../server/tvEvents.cjs').tvEvents(req, res, requirePassword, readRequestBody);
  }

  // ══════════════════════════════════════════════════
  // 私有 0822 历史稀疏 Plot 存储接口（仅个人鉴权只读/写入展示用）
  // 严格与交易评分、回测、归档、通知及 /api/tv-events 隔离，不进 Git / 客户端包
  // ══════════════════════════════════════════════════
  if (reqUrl.split('?')[0] === '/api/tv-history') {
    res.setHeader('Cache-Control', 'private, no-store');
    res.removeHeader('Access-Control-Allow-Origin');
    if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    if (!requirePassword('请先登录后访问 0822 私有历史数据')) return;

    const TV_HIST_INTERVALS = new Set([5, 15, 60, 240]);
    const TV_HIST_KINDS = new Set(['sample', 'extreme', 'volatility', 'divergence']);
    const TV_HIST_DIRS = new Set(['long', 'short', 'neutral', 'unknown']);
    const TV_HIST_MAX_RECORDS = 2000;

    const cleanUpper = (v, re, fallback) => {
      const s = String(v || fallback || '').trim().toUpperCase();
      return re.test(s) ? s : '';
    };
    const safeNum = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    const sanitizeRecord = (raw, defEx, defSym) => {
      if (!raw || typeof raw !== 'object') return null;
      const exchange = cleanUpper(raw.exchange, /^[A-Z0-9_-]{2,20}$/, defEx);
      const symbol = cleanUpper(raw.symbol, /^[A-Z0-9._-]{3,28}$/, defSym);
      const interval = Number(raw.interval);
      const version = String(raw.version || '0822').trim();
      const kind = String(raw.kind || '').trim().toLowerCase();
      const direction = TV_HIST_DIRS.has(String(raw.direction || 'unknown').trim().toLowerCase())
        ? String(raw.direction || 'unknown').trim().toLowerCase()
        : 'unknown';
      const barTime = Number(raw.barTime);
      if (!exchange || !symbol || !TV_HIST_INTERVALS.has(interval) || version !== '0822' || !TV_HIST_KINDS.has(kind)) {
        return null;
      }
      if (!Number.isInteger(barTime) || barTime <= 0 || barTime % (interval * 60) !== 0) return null;
      const firstSeenAt = raw.firstSeenAt === null || raw.firstSeenAt === undefined || raw.firstSeenAt === ''
        ? null
        : (Number.isInteger(Number(raw.firstSeenAt)) ? Number(raw.firstSeenAt) : null);
      const receivedAt = raw.receivedAt === null || raw.receivedAt === undefined || raw.receivedAt === ''
        ? null
        : (Number.isInteger(Number(raw.receivedAt)) ? Number(raw.receivedAt) : null);
      const value = safeNum(raw.value);
      let fields = null;
      if (raw.fields && typeof raw.fields === 'object') {
        fields = {
          divergenceLine: safeNum(raw.fields.divergenceLine),
          overbought: safeNum(raw.fields.overbought),
          oversold: safeNum(raw.fields.oversold),
          overbought2: safeNum(raw.fields.overbought2),
          oversold2: safeNum(raw.fields.oversold2),
          plot1: safeNum(raw.fields.plot1),
          plot2: safeNum(raw.fields.plot2),
        };
      }
      return {
        exchange,
        symbol,
        interval,
        version: '0822',
        kind,
        direction,
        barTime,
        firstSeenAt,
        receivedAt,
        value,
        fields,
        versionUnverified: Boolean(raw.versionUnverified),
        origin: 'private_cloud_history',
        sourceLabel: String(raw.sourceLabel || '私有云历史 (0822)').slice(0, 64),
      };
    };

    const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
    const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    const useRedis = Boolean(redisUrl && redisToken);
    if (!useRedis && process.env.NODE_ENV === 'production') {
      return res.status(503).json({ error: '私有历史存储未配置' });
    }
    if (!globalThis.__tvHistoryMemStore) globalThis.__tvHistoryMemStore = new Map();
    const readHistKey = async (key) => {
      if (useRedis) return redisGet(redisUrl, redisToken, key);
      return globalThis.__tvHistoryMemStore.get(key) || null;
    };
    const writeHistKey = async (key, valStr) => {
      if (useRedis) return redisSet(redisUrl, redisToken, key, valStr);
      globalThis.__tvHistoryMemStore.set(key, valStr);
      return true;
    };

    const parsedUrl = new URL(reqUrl, 'http://localhost');
    const qExchange = cleanUpper(parsedUrl.searchParams.get('exchange'), /^[A-Z0-9_-]{2,20}$/, 'BINANCE');
    const qSymbol = cleanUpper(parsedUrl.searchParams.get('symbol'), /^[A-Z0-9._-]{3,28}$/, 'BTCUSDT.P');
    const qIntervalRaw = parsedUrl.searchParams.get('interval');
    const qInterval = qIntervalRaw ? Number(qIntervalRaw) : null;
    if (!qExchange || !qSymbol || (qIntervalRaw && !TV_HIST_INTERVALS.has(qInterval))) {
      return res.status(400).json({ error: '无效的 exchange / symbol / interval 参数' });
    }
    const histKey = `wheel_tv_display_history_v1:0822:${qExchange}:${qSymbol}`;

    if (req.method === 'GET') {
      try {
        const rawStr = await readHistKey(histKey);
        let stored = { updatedAt: null, records: [] };
        if (rawStr) {
          try { stored = JSON.parse(rawStr) || stored; } catch {}
        }
        const allRecs = Array.isArray(stored.records) ? stored.records : [];
        const filtered = qInterval ? allRecs.filter((r) => Number(r?.interval) === qInterval) : allRecs;
        return res.status(200).json({
          ok: true,
          exchange: qExchange,
          symbol: qSymbol,
          version: '0822',
          updatedAt: stored.updatedAt || null,
          count: filtered.length,
          records: filtered,
        });
      } catch (err) {
        return res.status(503).json({ error: '读取私有历史失败', detail: err.message });
      }
    }

    if (req.method === 'DELETE') {
      try {
        const updatedAt = Math.floor(Date.now() / 1000);
        await writeHistKey(histKey, JSON.stringify({ updatedAt, records: [] }));
        return res.status(200).json({ ok: true, exchange: qExchange, symbol: qSymbol, count: 0, updatedAt });
      } catch (err) {
        return res.status(503).json({ error: '清空私有历史失败', detail: err.message });
      }
    }

    // POST: 写入/合并私有历史记录
    let bodyObj;
    try {
      const rawBody = typeof req.body === 'string'
        ? req.body
        : (req.body && typeof req.body === 'object' ? JSON.stringify(req.body) : await readRequestBody(req, 512 * 1024));
      bodyObj = JSON.parse(rawBody || '{}');
    } catch (err) {
      return res.status(err.statusCode === 413 ? 413 : 400).json({ error: '无效 JSON 请求体' });
    }

    const bodyEx = cleanUpper(bodyObj?.exchange, /^[A-Z0-9_-]{2,20}$/, qExchange);
    const bodySym = cleanUpper(bodyObj?.symbol, /^[A-Z0-9._-]{3,28}$/, qSymbol);
    if (!bodyEx || !bodySym) {
      return res.status(400).json({ error: '缺少合法 exchange 或 symbol' });
    }
    const targetKey = `wheel_tv_display_history_v1:0822:${bodyEx}:${bodySym}`;
    const incomingRaw = Array.isArray(bodyObj?.records) ? bodyObj.records : [];
    if (incomingRaw.length > TV_HIST_MAX_RECORDS) {
      return res.status(400).json({ error: `单次最多写入 ${TV_HIST_MAX_RECORDS} 条记录` });
    }
    const sanitized = [];
    let rejected = 0;
    for (const item of incomingRaw) {
      const clean = sanitizeRecord(item, bodyEx, bodySym);
      if (clean && clean.exchange === bodyEx && clean.symbol === bodySym) sanitized.push(clean);
      else rejected += 1;
    }

    const mode = bodyObj?.mode === 'replace' ? 'replace' : 'merge';
    try {
      let existing = [];
      if (mode === 'merge') {
        const rawStr = await readHistKey(targetKey);
        if (rawStr) {
          try {
            const parsed = JSON.parse(rawStr);
            if (Array.isArray(parsed?.records)) existing = parsed.records;
          } catch {}
        }
      }
      const dedup = new Map();
      const keyOf = (r) => `${r.exchange}|${r.symbol}|${r.interval}|0822|${r.kind}|${r.barTime}|${r.firstSeenAt ?? 'unknown'}`;
      for (const r of existing) dedup.set(keyOf(r), r);
      for (const r of sanitized) dedup.set(keyOf(r), r);
      const nextRecords = [...dedup.values()]
        .sort((a, b) => a.interval - b.interval || a.barTime - b.barTime || a.kind.localeCompare(b.kind))
        .slice(-TV_HIST_MAX_RECORDS);
      const updatedAt = Math.floor(Date.now() / 1000);
      const saved = await writeHistKey(targetKey, JSON.stringify({ updatedAt, records: nextRecords }));
      if (!saved) return res.status(503).json({ error: '写入私有历史存储失败' });
      return res.status(200).json({
        ok: true,
        exchange: bodyEx,
        symbol: bodySym,
        mode,
        accepted: sanitized.length,
        rejected,
        count: nextRecords.length,
        updatedAt,
      });
    } catch (err) {
      return res.status(503).json({ error: '保存私有历史失败', detail: err.message });
    }
  }

  // ══════════════════════════════════════════════════
  // A 股期权收盘快照任务（Vercel Cron 专用）
  // /api/cron/cn-options-510500
  // /api/cron/cn-options-159922
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cron/cn-options') || reqUrl.includes('cronSymbol=')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const cronSecret = process.env.CRON_SECRET;
    const cronAuthorized = cronSecret && safeEqual(token, cronSecret);
    if (process.env.NODE_ENV === 'production' && !cronAuthorized) {
      return res.status(401).json({ error: 'Cron secret 不正确' });
    }
    const cronUrl = new URL(reqUrl, 'http://localhost');
    const symbol = (cronUrl.searchParams.get('symbol')
      || cronUrl.searchParams.get('cronSymbol')
      || (reqUrl.toUpperCase().includes('-MO') ? 'MO' : reqUrl.includes('588000') ? '588000' : reqUrl.includes('159922') ? '159922' : '510500')).toUpperCase();
    try {
      const result = reqUrl.includes('preclose') || cronUrl.searchParams.get('cronMode') === 'preclose'
        ? await runCnOptionPrecloseSync(symbol)
        : await runCnOptionEodSync(symbol);
      const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
      const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
      if (redisUrl && redisToken) {
        const statusKey = `wheel_cn_option_eod_status_${shanghaiDate()}`;
        await redisSet(redisUrl, redisToken, statusKey, JSON.stringify(result));
      }
      return res.status(result.ok ? 200 : 502).json(result);
    } catch (error) {
      return res.status(500).json({ error: 'A 股期权收盘任务失败', detail: error.message });
    }
  }

  // ══════════════════════════════════════════════════
  // QQQ 策略日线缓存任务（Vercel Cron 专用）
  // 页面不触发上游请求，只读取 wheel_qqq_strategy_latest。
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cron/qqq-strategy') || reqUrl.includes('cronQqqStrategy=1')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const cronSecret = process.env.CRON_SECRET;
    const cronAuthorized = cronSecret && safeEqual(token, cronSecret);
    if (process.env.NODE_ENV === 'production' && !cronAuthorized) {
      return res.status(401).json({ error: 'Cron secret 不正确' });
    }
    try {
      const snapshot = await refreshQqqCachedSnapshot();
      return res.status(200).json({ ok: true, asOf: snapshot.asOf, cachedAt: snapshot.cachedAt, source: snapshot.source });
    } catch (error) {
      // 不覆盖上一次成功快照；下一次定时任务继续重试。
      return res.status(502).json({ error: 'QQQ 策略缓存刷新失败', detail: error.message });
    }
  }

  // 页面手动刷新 QQQ 策略缓存（复用登录密码，不暴露 CRON_SECRET）
  if (reqUrl.startsWith('/api/qqq-strategy/refresh') || reqUrl.includes('manualQqqStrategy=1')) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!requirePassword('请先登录后再刷新 QQQ 策略缓存')) return;
    try {
      const snapshot = await refreshQqqCachedSnapshot();
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ ...snapshot, cached: true, manual: true });
    } catch (error) {
      return res.status(502).json({ error: 'QQQ 策略缓存刷新失败', detail: error.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 美股 Wheel 大模型深度建议（需登录密码）
  // 支持在 Vercel 环境变量配置 GEMINI_API_KEY / DEEPSEEK_API_KEY / OPENAI_API_KEY / AI_API_KEY
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/ai-wheel-advice')) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!requirePassword('请先登录后再生成 AI 策略建议')) return;
    res.setHeader('Cache-Control', 'no-store');

    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const deepseekKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
    const openaiKey = String(process.env.OPENAI_API_KEY || '').trim();
    const genericKey = String(process.env.AI_API_KEY || '').trim();

    if (!geminiKey && !deepseekKey && !openaiKey && !genericKey) {
      return res.status(200).json({
        configured: false,
        provider: null,
        model: null,
        message: '尚未在 Vercel 环境变量中配置大模型 API Key（支持 GEMINI_API_KEY、DEEPSEEK_API_KEY、OPENAI_API_KEY 或 AI_API_KEY）。当前已自动展示本地量化引擎结果。',
      });
    }

    const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
    const snapshotJson = JSON.stringify(body).slice(0, 14000);
    const systemPrompt = [
      '你是一名专注美股期权 Wheel（卖 Put 接货 + 备兑卖 Call 降本）策略的资深期权风控顾问。',
      '请严格基于用户提供的实时持仓、Wheel 净成本、SGOV 保证金余额、历史标的战绩和最新筛选出的候选期权链数据，用简洁中文给出可落地的操作建议。',
      '输出结构固定为 4 个小节（使用简明要点，不要空话套话）：',
      '1. 账户风险与保证金评估（重点看 SGOV 底仓、在途卖 Put 敞口、杠杆 ETF 集中度）',
      '2. 持股备兑卖 Call 操作建议（高波动如 SOXL/TQQQ/MSTR 优先按周/双周 5~18 天节奏给具体行权价、到期日与防卖飞提醒；低波动如 IAU 按月度节奏）',
      '3. 卖 Put 机会点评（结合安全垫、年化、Delta 与用户过往战绩，指出最值得关注和应回避的合约）',
      '4. 下周执行清单（2~3 条具体触发价或风控动作）',
      '注意：所有价格/行权价必须严格引用输入数据，不得编造不存在的合约或行情；结尾附一句“以上仅作研究参考，不构成投资建议”。',
    ].join('\n');
    const userPrompt = `以下是我美股账户与候选期权链的实时快照（JSON）：\n${snapshotJson}`;

    try {
      let provider = '';
      let model = '';
      let advice = '';

      if (geminiKey) {
        provider = 'Google Gemini';
        model = String(process.env.GEMINI_MODEL || process.env.AI_MODEL || 'gemini-2.5-flash').trim();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 1600 },
          }),
          signal: AbortSignal.timeout(25000),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
        advice = (data?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('').trim();
      } else {
        const apiKey = genericKey || deepseekKey || openaiKey;
        const defaultBase = !genericKey && deepseekKey ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1';
        const baseUrl = String(process.env.AI_BASE_URL || defaultBase).replace(/\/+$/, '');
        model = String(process.env.AI_MODEL || (!genericKey && deepseekKey ? 'deepseek-chat' : 'gpt-4o-mini')).trim();
        provider = baseUrl.includes('deepseek') ? 'DeepSeek' : baseUrl.includes('openai') ? 'OpenAI' : 'Custom OpenAI-Compatible';
        const resp = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.35,
            max_tokens: 1600,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(25000),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data?.error?.message || `LLM HTTP ${resp.status}`);
        advice = String(data?.choices?.[0]?.message?.content || '').trim();
      }

      if (!advice) throw new Error('大模型返回内容为空');
      return res.status(200).json({
        configured: true,
        provider,
        model,
        advice,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      return res.status(502).json({
        configured: true,
        error: '大模型建议生成失败',
        detail: error.message,
      });
    }
  }

  // ══════════════════════════════════════════════════
  // 富途 OpenD API 代理（需密码 —— 这条链路能直接访问你的
  // 真实交易网关，不鉴权=任何人都能读写你的行情/仓位接口）
  // /api/futu/* → 转发到富途服务器（严格白名单路径）
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/futu/')) {
    if (!requirePassword('密码错误')) return;
    const FUTU_BASE = process.env.FUTU_API_URL;
    if (!FUTU_BASE) {
      // 不再内置任何默认地址，必须在 Vercel 环境变量里配置真实网关地址
      return res.status(500).json({ error: 'FUTU_API_URL 未配置' });
    }
    let parsedFutuReq;
    try {
      parsedFutuReq = new URL(reqUrl, 'http://localhost');
    } catch {
      return res.status(400).json({ error: '非法请求路径' });
    }
    const normalizedPath = parsedFutuReq.pathname.replace(/^\/api\/futu(?=\/|$)/, '/api');
    if (reqUrl.includes('..') || reqUrl.includes('\\') || !FUTU_ALLOWED_PATHS.has(normalizedPath)) {
      return res.status(403).json({ error: '不允许访问该富途代理路径' });
    }
    const futuUrl = new URL(`${normalizedPath}${parsedFutuReq.search}`, FUTU_BASE.endsWith('/') ? FUTU_BASE : `${FUTU_BASE}/`).toString();

    try {
      const fetchOpts = {
        method: req.method,
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
      };

      // POST 请求转发 body（限制大小）
      if (req.method === 'POST' || req.method === 'PUT') {
        fetchOpts.body = await readRequestBody(req, 512 * 1024);
      }

      const futuRes = await fetch(futuUrl, fetchOpts);
      const data = await futuRes.json();
      res.setHeader('Cache-Control', 'no-store');
      return res.status(futuRes.status).json(data);
    } catch (e) {
      if (e.statusCode === 413) return res.status(413).json({ error: '请求体过大' });
      return res.status(502).json({ error: 'Futu API 连接失败', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // CBOE 期权链代理（CBOE 被 WAF 拦截时并行回退 OptionCharts.io 与 Nasdaq 期权链）
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cboe/')) {
    let ticker = '';
    try {
      ticker = decodeURIComponent(reqUrl.replace('/api/cboe/', '').split('?')[0]).trim();
    } catch {
      return res.status(400).json({ error: '无效标的代码' });
    }
    if (!isValidTicker(ticker)) {
      return res.status(400).json({ error: '无效标的代码' });
    }
    const reqParsedUrl = new URL(reqUrl, 'http://localhost');
    const mode = reqParsedUrl.searchParams.get('mode') === 'leaps' ? 'leaps' : 'wheel';
    const forceRefresh = reqParsedUrl.searchParams.get('refresh') === '1';
    const cacheHeader = forceRefresh ? 'no-store' : 'public, s-maxage=20, stale-while-revalidate=60';
    let cboeError = null;
    try {
      const data = await fetchJson(
        `https://cdn.cboe.com/api/global/delayed_quotes/options/${encodeURIComponent(ticker)}.json`,
        { headers: { 'User-Agent': BROWSER_USER_AGENT }, timeoutMs: 2500, attempts: 1 }
      );
      const quote = data?.data || {};
      if (!Array.isArray(quote.options) || !quote.options.length) {
        throw new Error('CBOE 期权链为空');
      }
      const quoteTime = quote.quote_time || quote.timestamp || quote.last_updated || null;
      const payload = {
        ...data,
        symbol: ticker,
        assetType: 'option-chain',
        currency: 'USD',
        source: 'CBOE',
        quoteTime,
        receivedAt: new Date().toISOString(),
        freshness: 'delayed',
        stale: false,
      };
      res.setHeader('Cache-Control', cacheHeader);
      return res.status(200).json(payload);
    } catch (e) {
      cboeError = e;
    }
    try {
      const fallbackPayload = await Promise.any([
        fetchOptionChartsOptionChain(ticker, { mode }),
        fetchNasdaqOptionChainAsCboe(ticker),
      ]);
      res.setHeader('Cache-Control', cacheHeader);
      return res.status(200).json(fallbackPayload);
    } catch (fallbackErr) {
      const details = Array.isArray(fallbackErr?.errors)
        ? fallbackErr.errors.map((err) => err?.message || String(err)).join(' | ')
        : (fallbackErr?.message || String(fallbackErr));
      return res.status(502).json({
        error: 'CBOE failed',
        detail: `${cboeError?.message || 'CBOE unavailable'} | Fallback: ${details}`,
      });
    }
  }

  // ══════════════════════════════════════════════════
  // “压舱石”股债息差监控
  // /api/anchor-metrics
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/anchor-metrics')) {
    try {
      const payload = await fetchAnchorMetrics();
      res.setHeader('Cache-Control', reqUrl.includes('refresh=') ? 'no-store' : 'public, s-maxage=900, stale-while-revalidate=3600');
      return res.status(200).json(payload);
    } catch (e) {
      return res.status(502).json({ error: '压舱石监控数据暂时不可用', detail: e.message });
    }
  }

  if (reqUrl.startsWith('/api/anchor-dividends')) {
    try {
      const payload = await fetchAnchorDividendHistory();
      res.setHeader('Cache-Control', reqUrl.includes('refresh=') ? 'no-store' : 'public, s-maxage=86400, stale-while-revalidate=172800');
      return res.status(200).json(payload);
    } catch (e) {
      return res.status(502).json({ error: '159307 分红历史暂时不可用', detail: e.message });
    }
  }

  if (reqUrl.startsWith('/api/us-anchor-yields')) {
    try {
      const payload = await fetchUsAnchorYields();
      res.setHeader('Cache-Control', reqUrl.includes('refresh=') ? 'no-store' : 'public, s-maxage=900, stale-while-revalidate=3600');
      return res.status(200).json(payload);
    } catch (e) {
      return res.status(502).json({ error: '美股 10Y / 1Y 收益率暂时不可用', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 议员交易公开披露摘要
  // 原站存在浏览器验证，当前使用明确标注的公开第三方回退页；
  // 页面同时提供 Capitol Trades、House Clerk 和 Senate eFD 交叉核对入口。
  // /api/capitol-trades
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/capitol-trades')) {
    try {
      const payload = await fetchCapitolTradesSummary();
      res.setHeader('Cache-Control', reqUrl.includes('refresh=') ? 'no-store' : 'public, s-maxage=21600, stale-while-revalidate=43200');
      return res.status(200).json(payload);
    } catch (e) {
      return res.status(502).json({ error: '议员交易摘要暂时不可用', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // QQQ 策略快照（优先读 Redis 缓存；若缺失或滞后超过 4 天则自动触发自愈刷新）
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/qqq-strategy')) {
    try {
      let snapshot = await readQqqStrategySnapshot();
      const asOfMs = /^\d{4}-\d{2}-\d{2}$/.test(String(snapshot?.asOf || ''))
        ? Date.parse(`${snapshot.asOf}T00:00:00Z`)
        : 0;
      const staleDays = asOfMs ? (Date.now() - asOfMs) / 86400000 : Infinity;
      if (!snapshot || staleDays > 4) {
        try {
          snapshot = await refreshQqqCachedSnapshot();
          res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=1800');
          return res.status(200).json({ ...snapshot, cached: false, autoRefreshed: true });
        } catch (refreshError) {
          if (!snapshot) {
            return res.status(503).json({ error: 'QQQ 策略缓存尚未生成，且实时刷新失败', detail: refreshError.message });
          }
          res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
          return res.status(200).json({ ...snapshot, cached: true, stale: true, staleReason: refreshError.message });
        }
      }
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=1800');
      return res.status(200).json({ ...snapshot, cached: true });
    } catch (e) {
      return res.status(503).json({ error: 'QQQ 策略缓存读取失败', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 股价代理（A/H 股腾讯优先免等 Yahoo；美股多源并发 + 新浪兜底）
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/quote/')) {
    let ticker = '';
    try {
      ticker = decodeURIComponent(reqUrl.replace('/api/quote/', '').split('?')[0]).trim();
    } catch {
      return res.status(400).json({ ticker: '', price: null, name: null, error: '无效标的代码' });
    }
    if (!isValidTicker(ticker)) {
      return res.status(400).json({ ticker, price: null, name: null, error: '无效标的代码' });
    }
    try {
      const upperTicker = ticker.toUpperCase();
      const isHk = upperTicker.endsWith('.HK');
      const isSse = upperTicker.endsWith('.SS');
      const isSzse = upperTicker.endsWith('.SZ');
      const isCnOrHk = isHk || isSse || isSzse;
      const isFx = upperTicker.includes('=');
      const isOcc = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(upperTicker);
      const code = upperTicker.split('.')[0];
      const tencentSymbol = isHk
        ? `hk${code.padStart(5, '0')}`
        : isSse ? `sh${code}`
          : isSzse ? `sz${code}`
            : (!isFx && !isOcc) ? `us${code}` : '';
      const locale = isHk ? '&lang=zh-Hant-HK&region=HK' : (isSse || isSzse) ? '&lang=zh-CN&region=CN' : '';
      const fetchYahooQuote = (timeoutMs = 2500) => fetchJson(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d${locale}`,
        { headers: { 'User-Agent': BROWSER_USER_AGENT }, timeoutMs, attempts: 1 }
      ).then(data => {
        const meta = data?.chart?.result?.[0]?.meta || {};
        const price = finiteNumber(meta.regularMarketPrice) ?? finiteNumber(meta.previousClose);
        if (!(price > 0)) return null;
        const quoteTime = meta.regularMarketTime ? new Date(Number(meta.regularMarketTime) * 1000).toISOString() : null;
        return withQuoteMeta({
          name: meta.shortName || meta.longName || null,
          price,
          previousClose: finiteNumber(meta.previousClose),
          quoteTime,
        }, {
          symbol: ticker,
          source: 'Yahoo',
          quoteTime,
          currency: isHk ? 'HKD' : isSse || isSzse ? 'CNY' : 'USD',
        });
      }).catch(() => null);

      let selected = null;
      if (isCnOrHk) {
        // A/H 股先查腾讯实时行情（约 150-300ms），命中即返回，不再苦等被限流的 Yahoo 6 秒。
        const tencentQuote = await fetchTencentQuote(tencentSymbol, {
          symbol: ticker,
          currency: isHk ? 'HKD' : 'CNY',
          timeoutMs: 2500,
          attempts: 1,
        }).catch(() => null);
        if (tencentQuote?.price > 0) {
          selected = tencentQuote;
        } else {
          const yahooQuote = await fetchYahooQuote(3500);
          selected = [tencentQuote, yahooQuote].find((q) => q?.price > 0 || q?.name) || null;
        }
      } else if (isFx) {
        const [fxQuote, yahooQuote] = await Promise.all([
          fetchExchangeRateQuote(upperTicker).catch(() => null),
          fetchYahooQuote(3000),
        ]);
        selected = [fxQuote, yahooQuote].find((q) => q?.price > 0 || q?.name) || null;
      } else if (isOcc) {
        selected = await fetchYahooQuote(4000);
      } else {
        // 美股先并行查腾讯/新浪（Vercel hkg1 约 200-350ms 稳定返回），仅在双源缺失时回退 CBOE/Yahoo，避免被 Yahoo 限流拖慢 2.5s。
        // 任一源先返回有效价格即结束，避免慢源（如新浪偶发 2.5s 超时）拖住已就绪的腾讯结果。
        const requireQuote = (promise) => promise.then((q) => (q?.price > 0 ? q : Promise.reject(new Error('empty'))));
        const tencentTask = tencentSymbol
          ? fetchTencentQuote(tencentSymbol, {
            symbol: ticker,
            currency: 'USD',
            timeoutMs: 2200,
            attempts: 1,
          }).catch(() => null)
          : Promise.resolve(null);
        const sinaTask = fetchSinaUsStockQuote(upperTicker).catch(() => null);
        selected = await Promise.any([requireQuote(tencentTask), requireQuote(sinaTask)]).catch(() => null);
        if (!selected) {
          const [cboeQuote, yahooQuote, tencentQuote, sinaQuote] = await Promise.all([
            fetchCboeStockQuote(upperTicker).catch(() => null),
            fetchYahooQuote(2500),
            tencentTask,
            sinaTask,
          ]);
          selected = [cboeQuote, yahooQuote, tencentQuote, sinaQuote].find((q) => q?.price > 0 || q?.name) || null;
        }
      }

      const price = selected?.price ?? null;
      const name = selected?.name || null;
      if (price == null && !name) throw new Error('股票行情源暂时不可用');
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
      return res.status(200).json(withQuoteMeta({ ticker, price, name }, {
        symbol: ticker,
        source: selected?.source || 'unknown',
        quoteTime: selected?.quoteTime || null,
        currency: selected?.currency || (isHk ? 'HKD' : isSse || isSzse ? 'CNY' : isFx ? upperTicker.slice(3, 6) : 'USD'),
        assetType: isFx ? 'fx' : 'stock',
      }));
    } catch (e) {
      return res.status(502).json({ ticker, price: null, name: null, error: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 历史收盘价代理（用于到期自动结算和已平仓到期复盘）
  // /api/history/:ticker?date=YYYY-MM-DD
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/history/')) {
    const [rawTicker, query = ''] = reqUrl.replace('/api/history/', '').split('?');
    let ticker = '';
    try {
      ticker = decodeURIComponent(rawTicker).trim();
    } catch {
      return res.status(400).json({ ticker: '', price: null, error: '无效标的代码' });
    }
    if (!isValidTicker(ticker)) {
      return res.status(400).json({ ticker, price: null, error: '无效标的代码' });
    }
    const params = new URLSearchParams(query);
    const date = params.get('date');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
      return res.status(400).json({ ticker, price: null, error: 'date must be YYYY-MM-DD' });
    }

    const [y, m, d] = date.split('-').map(Number);
    const target = Date.UTC(y, m - 1, d);
    const fromDate = new Date(target - 10 * 86400000).toISOString().slice(0, 10);
    const toDate = new Date(target + 3 * 86400000).toISOString().slice(0, 10);
    const period1 = Math.floor((target - 10 * 86400000) / 1000);
    const period2 = Math.floor((target + 3 * 86400000) / 1000);
    const minTs = Math.floor((target - 10 * 86400000) / 1000);
    const targetEnd = Math.floor((target + 86399999) / 1000);
    const pickClose = (rows) => {
      if (!rows.length) return null;
      // 严禁回退到目标到期日之后的交易日价格，也避免拿超过 10 天前的陈旧行情误判行权。
      return rows
        .filter((row) => row && Number(row.price) > 0 && row.ts >= minTs && row.ts <= targetEnd)
        .sort((a, b) => b.ts - a.ts)[0] || null;
    };
    const sendHistoryHit = (picked, source) => {
      // 只有命中目标到期日当天收盘价才启用长缓存；若只拿到前一日收盘价（例如盘中查询），缩短缓存以便收盘后尽快刷新。
      const cacheHeader = picked.date === date
        ? 'public, s-maxage=86400, stale-while-revalidate=604800'
        : 'public, s-maxage=300, stale-while-revalidate=600';
      res.setHeader('Cache-Control', cacheHeader);
      return res.status(200).json({ ticker, date: picked.date, requestedDate: date, price: Number(picked.price), source });
    };
    const parseIsoTs = (isoDate) => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
      if (!match) return null;
      return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 1000);
    };

    const upperTicker = ticker.toUpperCase();
    const isSse = upperTicker.endsWith('.SS');
    const isSzse = upperTicker.endsWith('.SZ');
    const isHk = upperTicker.endsWith('.HK');
    const isCnOrHk = isSse || isSzse || isHk;

    // 深交所官方接口可直接给出 159922 在指定交易日的标的收盘价。
    // 到期行权判断必须使用这个“标的价格”，不能使用同日某张期权的结算价。
    if (/^159922\.SZ$/i.test(ticker)) {
      try {
        const report = await fetchSzseReport({
          CATALOGID: '1815_stock_snapshot', TABKEY: 'tab2', txtDMorJC: '159922',
          txtBeginDate: date, txtEndDate: date, PAGENO: 1,
        });
        const row = (report.data || []).find((item) => marketNumber(item?.ss) > 0);
        const price = marketNumber(row?.ss);
        if (price > 0) {
          return sendHistoryHit({ date, price }, 'SZSE official close');
        }
      } catch {}
    }

    // 腾讯日线接口（不复权 day）：在 Vercel 云函数出口稳定可用，支持美股（.OQ/.AM/.N）及 A/H 股。
    try {
      const qqCodes = isSse
        ? [`sh${upperTicker.replace('.SS', '')}`]
        : isSzse
          ? [`sz${upperTicker.replace('.SZ', '')}`]
          : isHk
            ? [`hk${upperTicker.replace('.HK', '').padStart(5, '0')}`]
            : !upperTicker.includes('=')
              ? [`us${upperTicker}.OQ`, `us${upperTicker}.AM`, `us${upperTicker}.N`]
              : [];

      if (qqCodes.length) {
        const qqResults = await Promise.allSettled(qqCodes.map(async (code) => {
          const qqRes = await fetch(
            `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${encodeURIComponent(`${code},day,${fromDate},${toDate},20,`)}`,
            { headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(4000) }
          );
          if (!qqRes.ok) return null;
          const payload = await qqRes.json();
          const series = payload?.data?.[code]?.day || payload?.data?.[code]?.qfqday || [];
          const rows = (Array.isArray(series) ? series : [])
            .map((item) => {
              const rowDate = String(item?.[0] || '');
              const ts = parseIsoTs(rowDate);
              const price = Number(item?.[2]);
              if (ts == null || !(price > 0)) return null;
              return { date: rowDate, ts, price };
            })
            .filter(Boolean);
          const inWindow = rows.filter((row) => row.date >= fromDate && row.date <= toDate);
          const picked = pickClose(inWindow);
          return picked ? { code, count: inWindow.length, exact: picked.date === date ? 1 : 0, picked } : null;
        }));
        const bestQq = qqResults
          .filter((item) => item.status === 'fulfilled' && item.value)
          .map((item) => item.value)
          .sort((a, b) => (b.count - a.count) || (b.exact - a.exact))[0];
        if (bestQq?.picked) {
          return sendHistoryHit(bestQq.picked, 'Tencent');
        }
      }
    } catch {}

    // 新浪美股日线接口（不复权）：无需猜测交易所后缀，覆盖美股正股及 Cboe/Arca ETF。
    if (!isCnOrHk && !upperTicker.includes('=')) {
      try {
        const sinaSymbol = upperTicker.replace(/-/g, '.');
        const sinaRes = await fetch(
          `https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/x/US_MinKService.getDailyK?symbol=${encodeURIComponent(sinaSymbol)}&___qn=3`,
          {
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              Accept: '*/*',
              Referer: 'https://finance.sina.com.cn/',
            },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (sinaRes.ok) {
          const text = await sinaRes.text();
          const startIdx = text.indexOf('[');
          const endIdx = text.lastIndexOf(']');
          if (startIdx >= 0 && endIdx > startIdx) {
            const rawRows = JSON.parse(text.slice(startIdx, endIdx + 1));
            const rows = (Array.isArray(rawRows) ? rawRows : [])
              .filter((row) => row?.d >= fromDate && row?.d <= date)
              .map((row) => {
                const ts = parseIsoTs(row.d);
                const price = Number(row.c);
                return ts != null && price > 0 ? { date: row.d, ts, price } : null;
              })
              .filter(Boolean);
            const picked = pickClose(rows);
            if (picked) {
              return sendHistoryHit(picked, 'Sina');
            }
          }
        }
      } catch {}
    }

    // Nasdaq 对 ETF 和股票使用不同 assetclass。DRAM 等 Cboe ETF 若按 stocks
    // 请求会直接返回 Symbol not exists，因此并行查询 etf 与 stocks 缩短耗时。
    if (!isCnOrHk && !upperTicker.includes('=')) {
      try {
        const nasdaqResults = await Promise.allSettled(['etf', 'stocks'].map(async (assetClass) => {
          const nasdaqUrl = new URL(`https://api.nasdaq.com/api/quote/${encodeURIComponent(ticker)}/historical`);
          nasdaqUrl.searchParams.set('assetclass', assetClass);
          nasdaqUrl.searchParams.set('fromdate', fromDate);
          nasdaqUrl.searchParams.set('todate', toDate);
          nasdaqUrl.searchParams.set('limit', '20');
          const nasdaqRes = await fetch(nasdaqUrl, {
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              Accept: 'application/json, text/plain, */*',
              Origin: 'https://www.nasdaq.com',
              Referer: 'https://www.nasdaq.com/',
            },
            signal: AbortSignal.timeout(3500),
          });
          if (!nasdaqRes.ok) return null;
          const rows = ((await nasdaqRes.json())?.data?.tradesTable?.rows || [])
            .map((row) => {
              const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row.date || '');
              const price = Number(String(row.close || '').replace(/[$,]/g, ''));
              if (!match || !(price > 0)) return null;
              const isoDate = `${match[3]}-${match[1]}-${match[2]}`;
              return { date: isoDate, ts: Math.floor(Date.UTC(Number(match[3]), Number(match[1]) - 1, Number(match[2])) / 1000), price };
            })
            .filter(Boolean);
          const picked = pickClose(rows);
          return picked ? { picked, source: `Nasdaq-${assetClass}` } : null;
        }));
        const hit = nasdaqResults.find((item) => item.status === 'fulfilled' && item.value)?.value;
        if (hit) {
          return sendHistoryHit(hit.picked, hit.source);
        }
      } catch {}
    }

    // Yahoo 的 query1 在云函数出口偶尔会返回 429；query2 使用同一数据但
    // 不同边缘节点，作为回退尝试。
    for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
      try {
        const payload = await fetchJson(
          `https://${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&period1=${period1}&period2=${period2}`,
          {
            headers: {
              Accept: 'application/json, text/plain, */*',
              'Accept-Language': 'en-US,en;q=0.9',
              Referer: 'https://finance.yahoo.com/',
              'User-Agent': BROWSER_USER_AGENT,
            },
            timeoutMs: 3500,
            attempts: 1,
          },
        );
        const result = payload?.chart?.result?.[0];
        const timestamps = result?.timestamp || [];
        const closes = result?.indicators?.quote?.[0]?.close || [];
        const rows = timestamps
          .map((ts, index) => ({ ts, price: closes[index], date: new Date(ts * 1000).toISOString().slice(0, 10) }))
          .filter((row) => Number(row.price) > 0);
        const picked = pickClose(rows);
        if (picked) {
          return sendHistoryHit(picked, 'Yahoo');
        }
      } catch {}
    }

    if (!isCnOrHk && !upperTicker.includes('=')) {
      try {
        const d1 = fromDate.replace(/-/g, '');
        const d2 = toDate.replace(/-/g, '');
        const stooqRes = await fetch(
          `https://stooq.com/q/d/l/?s=${encodeURIComponent(ticker.toLowerCase() + '.us')}&d1=${d1}&d2=${d2}&i=d`,
          { headers: { 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3500) }
        );
        const rows = (await stooqRes.text()).trim().split(/\r?\n/).slice(1)
          .map((line) => {
            const [rowDate, , , , close] = line.split(',');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(rowDate || '')) return null;
            const [yy, mm, dd] = rowDate.split('-').map(Number);
            return { date: rowDate, ts: Math.floor(Date.UTC(yy, mm - 1, dd) / 1000), price: Number(close) };
          })
          .filter((row) => row && Number.isFinite(row.price));
        const picked = pickClose(rows);
        if (picked) {
          return sendHistoryHit(picked, 'Stooq');
        }
      } catch {}
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ticker, date, price: null, error: '历史收盘价数据源暂时不可用' });
  }

  // ══════════════════════════════════════════════════
  // A 股 ETF 期权查询（中证500 / 科创50，公开只读，无需账户密码）
  // /api/cn-options?symbol=510500&month=202608
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cn-options')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const url = new URL(reqUrl, 'http://localhost');
    if (url.searchParams.get('indexOnly') === '1') {
      const indexCode = url.searchParams.get('index') || '000905';
      try {
        const data = await fetchCnBenchmarkIndex(indexCode);
        res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
        return res.status(200).json(data);
      } catch (e) {
        const name = (CN_BENCHMARK_INDICES[indexCode] || CN_BENCHMARK_INDICES['000905']).name;
        return res.status(502).json({ error: `${name}行情拉取失败`, detail: e.message });
      }
    }
    const symbol = url.searchParams.get('symbol') || '510500';
    const month = url.searchParams.get('month') || '';
    try {
      const force = url.searchParams.get('refresh') === '1';
      const realtime = url.searchParams.get('realtime') === '1';
      const data = await fetchCnOptionChain(symbol, month, force, realtime);
      res.setHeader('Cache-Control', force
        ? 'no-store'
        : 'public, s-maxage=30, stale-while-revalidate=300');
      return res.status(200).json(data);
    } catch (e) {
      return res.status(502).json({ error: 'A 股期权行情拉取失败', detail: e.message, upstreamErrors: e.upstreamErrors });
    }
  }

  // ══════════════════════════════════════════════════
  // 虚拟币开单存档（公开只读；只处理固定币种，且同一币 10 分钟内最多补扫一次）
  // /api/crypto-trades?symbol=BTC　单币　|　/api/cron/crypto-trades-N　定时扫全部
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cron/crypto-trades') || reqUrl.includes('cronCryptoTrades=1')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'no-store');
    const summary = {};
    for (const sym of CRYPTO_TRADE_SYMBOLS) {
      try {
        const r = await getCryptoTrades(sym);
        summary[sym] = { trades: r.trades.length, open: r.trades.filter((t) => !t.closed).length, updatedAt: r.updatedAt, error: r.error };
      } catch (e) {
        summary[sym] = { error: e.message };
      }
    }
    const ok = Object.values(summary).every((x) => !x.error);
    return res.status(ok ? 200 : 502).json({ ok, summary });
  }

  if (reqUrl.startsWith('/api/crypto-trades')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'no-store');
    const sym = String(new URL(reqUrl, 'http://localhost').searchParams.get('symbol') || 'BTC').toUpperCase();
    if (!CRYPTO_TRADE_SYMBOLS.includes(sym)) return res.status(404).json({ error: '该币种不在存档范围' });
    try {
      return res.status(200).json(await getCryptoTrades(sym));
    } catch (e) {
      return res.status(503).json({ error: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 虚拟币信号提醒配置与推送接口（iPhone PWA Web Push + Bark）
  // GET  /api/crypto-notify       公开只读：返回 VAPID 公钥与脱敏状态
  // POST /api/crypto-notify       需密码：保存 Bark / 开关 / 增删 Web Push 订阅
  // POST /api/crypto-notify/test  需密码：向已启用通道发送测试推送
  // GET  /api/crypto-alerts       公开只读：全 7 标的持仓与近期信号提醒流
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/crypto-notify/test')) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!requirePassword('请输入看板访问密码以发送测试推送')) return;
    res.setHeader('Cache-Control', 'no-store');
    try {
      const config = await readNotifyConfig();
      if (!config.barkUrl && config.subscriptions.length === 0) {
        return res.status(400).json({ error: '尚未配置 Bark 或开启 iPhone 原生推送' });
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const result = await dispatchCryptoNotification({
        key: `test:${nowSec}`,
        kind: 'test',
        symbol: 'BTC',
        tradeId: '',
        ts: nowSec,
        title: '🔔 叠Buff 手机提醒测试成功',
        body: '已连通 iPhone 17 Pro 信号推送 · 后续开单 / 加仓 / 止盈止损将自动直达锁屏',
        url: `${CRYPTO_MOBILE_BASE_URL}?symbol=BTC`,
      }, config);
      return res.status(200).json({ ok: result.bark.ok || result.webPush.sent > 0, result });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (reqUrl.startsWith('/api/crypto-notify')) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET') {
      try {
        const [config, vapid] = await Promise.all([
          readNotifyConfig(),
          getOrCreateVapidKeys().catch(() => null),
        ]);
        return res.status(200).json({
          vapidPublicKey: vapid?.publicKey || '',
          hasBark: Boolean(config.barkUrl),
          barkMasked: maskBarkUrl(config.barkUrl),
          barkSound: config.barkSound,
          barkLevel: config.barkLevel,
          pushCount: config.subscriptions.length,
          events: config.events,
          updatedAt: config.updatedAt,
        });
      } catch (e) {
        return res.status(500).json({ error: e.message });
      }
    }
    if (req.method === 'POST') {
      if (!requirePassword('请输入看板访问密码以保存提醒设置')) return;
      try {
        const rawBody = typeof req.body === 'string' ? req.body : (req.body ? JSON.stringify(req.body) : await readRequestBody(req, 64 * 1024));
        const body = JSON.parse(rawBody || '{}');
        const config = await readNotifyConfig();
        const action = String(body.action || 'save');

        if (action === 'subscribe') {
          const sub = body.subscription;
          if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
            return res.status(400).json({ error: '无效的浏览器推送订阅对象' });
          }
          const cleanSub = {
            endpoint: String(sub.endpoint),
            expirationTime: sub.expirationTime ?? null,
            keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) },
            ua: String(body.ua || req.headers['user-agent'] || '').slice(0, 120),
            createdAt: new Date().toISOString(),
          };
          const others = config.subscriptions.filter((s) => s.endpoint !== cleanSub.endpoint);
          config.subscriptions = [cleanSub, ...others].slice(0, 10);
        } else if (action === 'unsubscribe') {
          const ep = String(body.endpoint || '');
          config.subscriptions = ep
            ? config.subscriptions.filter((s) => s.endpoint !== ep)
            : [];
        } else {
          // action === 'save'
          if (body.barkUrl !== undefined) {
            config.barkUrl = body.barkUrl === '' ? '' : normalizeBarkUrl(body.barkUrl);
          }
          if (typeof body.barkSound === 'string' && body.barkSound.trim()) {
            config.barkSound = body.barkSound.trim().slice(0, 32);
          }
          if (['active', 'timeSensitive', 'passive'].includes(body.barkLevel)) {
            config.barkLevel = body.barkLevel;
          }
          if (body.events && typeof body.events === 'object') {
            config.events = {
              entry: body.events.entry !== false,
              addOn: body.events.addOn !== false,
              exit: body.events.exit !== false,
            };
          }
        }

        config.updatedAt = new Date().toISOString();
        await writeCryptoKv(CRYPTO_NOTIFY_CONFIG_KEY, CRYPTO_NOTIFY_CONFIG_KEY, config);
        return res.status(200).json({
          ok: true,
          hasBark: Boolean(config.barkUrl),
          barkMasked: maskBarkUrl(config.barkUrl),
          barkSound: config.barkSound,
          barkLevel: config.barkLevel,
          pushCount: config.subscriptions.length,
          events: config.events,
          updatedAt: config.updatedAt,
        });
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (reqUrl.startsWith('/api/crypto-alerts')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      const [alerts, records] = await Promise.all([
        readCryptoKv(CRYPTO_ALERT_LOG_KEY, CRYPTO_ALERT_LOG_KEY, []),
        Promise.all(CRYPTO_TRADE_SYMBOLS.map((sym) => readCryptoTrades(sym).catch(() => ({ symbol: sym, trades: [], updatedAt: null })))),
      ]);
      const bySymbol = {};
      const openTrades = [];
      for (const rec of records) {
        const list = Array.isArray(rec?.trades) ? rec.trades.filter(t => !t.isCounterProbe) : [];
        const openList = list.filter((t) => !t.closed && (t.status === 'OPEN' || t.status === 'OPEN_T1'));
        const latest = list.length ? list[list.length - 1] : null;
        bySymbol[rec.symbol] = {
          total: list.length,
          open: openList.length,
          updatedAt: rec.updatedAt || null,
          latest: latest ? {
            id: latest.id,
            side: latest.side,
            dt: latest.dt,
            ts: latest.ts,
            status: latest.status,
            statusShort: latest.statusShort,
            realizedR: latest.realizedR,
            sizingTag: latest.sizingTag,
            combo: latest.combo,
            entry: latest.entry,
            sl: latest.sl,
            t1: latest.t1,
            t2: latest.t2,
            keyLevelLabel: latest.keyLevelLabel,
          } : null,
        };
        for (const t of openList) {
          openTrades.push({
            symbol: rec.symbol,
            id: t.id,
            side: t.side,
            dt: t.dt,
            ts: t.ts,
            status: t.status,
            statusShort: t.statusShort,
            realizedR: t.realizedR,
            sizingTag: t.sizingTag,
            combo: t.combo,
            entry: t.entry,
            sl: t.sl,
            t1: t.t1,
            t2: t.t2,
            keyLevelLabel: t.keyLevelLabel,
          });
        }
      }
      openTrades.sort((a, b) => b.ts - a.ts);
      return res.status(200).json({
        alerts: Array.isArray(alerts) ? alerts : [],
        openTrades,
        bySymbol,
        serverTime: new Date().toISOString(),
      });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 虚拟币 & 贵金属永续合约 K 线（4H / 1H / 15m / 5m，公开只读）
  // /api/crypto-klines?symbol=ETH&intervals=4h,1h,15m,5m&limit=260
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/crypto-klines')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const url = new URL(reqUrl, 'http://localhost');
    const rawSym = String(url.searchParams.get('symbol') || 'ETH').trim().toUpperCase();
    const sym = rawSym.replace(/[-/]?(USDT|USD|PERP|SWAP)$/i, '').replace(/[^A-Z0-9]/g, '') || 'ETH';
    const limit = Math.min(900, Math.max(60, Number(url.searchParams.get('limit')) || 800));
    const force = url.searchParams.get('refresh') === '1';
    const compact = url.searchParams.get('compact') === '1';
    const allowed = new Set(['4h', '1h', '15m', '5m']);
    const rawIntervals = url.searchParams.get('intervals') || url.searchParams.get('interval') || '4h,1h,15m';
    const intervals = [...new Set(rawIntervals.split(',').map((s) => s.trim().toLowerCase()).filter((s) => allowed.has(s)))];
    if (!intervals.length) intervals.push('4h', '1h', '15m');

    // 支持按周期指定不同条数：limits=4h:800,1h:420,15m:580（减少非必要翻页与移动端传输体积）
    const limitByIv = {};
    const rawLimits = String(url.searchParams.get('limits') || '');
    if (rawLimits) {
      for (const part of rawLimits.split(',')) {
        const [k, v] = part.split(':').map((s) => s.trim().toLowerCase());
        const n = Number(v);
        if (allowed.has(k) && Number.isFinite(n) && n > 0) {
          limitByIv[k] = Math.min(900, Math.max(60, Math.round(n)));
        }
      }
    }

    const fetchSingleInterval = (iv) => fetchCryptoKlineInterval(sym, iv, limitByIv[iv] || limit, force);

    try {
      const settled = await Promise.allSettled(intervals.map((iv) => fetchSingleInterval(iv)));
      const timeframes = {};
      const fetchedAtByTf = {};
      const sourceByTf = {};
      const errors = {};
      let primarySource = '';
      settled.forEach((r, idx) => {
        const iv = intervals[idx];
        if (r.status === 'fulfilled' && Number.isFinite(r.value.sampleMs)) {
          timeframes[iv] = r.value.candles;
          fetchedAtByTf[iv] = new Date(r.value.sampleMs).toISOString();
          if (r.value.source) sourceByTf[iv] = r.value.source;
          if (r.value.stale || r.value.incomplete) errors[iv] = r.value.stale ? '使用旧快照' : '历史缺页';
          if (!primarySource) primarySource = r.value.source;
        } else {
          errors[iv] = r.reason?.message || '拉取失败';
        }
      });
      if (!Object.keys(timeframes).length) {
        return res.status(502).json({ error: `未获取到 ${sym} 行情数据`, symbol: sym, errors });
      }
      const refBars = timeframes['1h'] || timeframes['15m'] || timeframes['4h'] || timeframes['5m'] || [];
      const latest = refBars[refBars.length - 1] || null;
      const price = latest?.close ?? null;
      let change24hPct = null;
      if (timeframes['1h']?.length >= 25) {
        const b = timeframes['1h'];
        const prev = b[b.length - 25].close;
        if (prev > 0 && price > 0) change24hPct = ((price - prev) / prev) * 100;
      } else if (timeframes['4h']?.length >= 7) {
        const b = timeframes['4h'];
        const prev = b[b.length - 7].close;
        if (prev > 0 && price > 0) change24hPct = ((price - prev) / prev) * 100;
      }
      const outTimeframes = compact
        ? Object.fromEntries(
            Object.entries(timeframes).map(([iv, arr]) => [
              iv,
              arr.map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume]),
            ])
          )
        : timeframes;
      res.setHeader('Cache-Control', force ? 'no-store' : 'public, s-maxage=20, stale-while-revalidate=90');
      return res.status(200).json({
        symbol: sym,
        price,
        change24hPct,
        source: primarySource,
        sourceByTf,
        compact: compact || undefined,
        timeframes: outTimeframes,
        errors: Object.keys(errors).length ? errors : undefined,
        fetchedAtByTf,
        fetchedAt: new Date(Math.min(...Object.values(fetchedAtByTf).map(s => Date.parse(s)))).toISOString(),
      });
    } catch (e) {
      return res.status(502).json({ error: '虚拟币 K 线拉取失败', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // A 股股指期货（IC / IM / IF / IH）实时贴水、期限结构与历史基差（公开只读）
  // /api/cn-futures?refresh=1
  // ══════════════════════════════════════════════════
  if (reqUrl.startsWith('/api/cn-futures')) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const url = new URL(reqUrl, 'http://localhost');
    const force = url.searchParams.get('refresh') === '1';

    if (!globalThis.__cnFuturesCache) globalThis.__cnFuturesCache = { ts: 0, payload: null };
    if (!force && globalThis.__cnFuturesCache.payload && Date.now() - globalThis.__cnFuturesCache.ts < 15000) {
      res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=45');
      return res.status(200).json({ ...globalThis.__cnFuturesCache.payload, cached: true });
    }

    const today = shanghaiDate();
    const getCffexActiveMonths = (baseDate) => {
      let [y, m] = baseDate.split('-').map(Number);
      const curYm = `${y}${String(m).padStart(2, '0')}`;
      if (baseDate > thirdFriday(curYm)) {
        m += 1;
        if (m > 12) { m = 1; y += 1; }
      }
      const fmtYm = (yy, mm) => `${yy}${String(mm).padStart(2, '0')}`;
      const addMonth = (yy, mm, delta) => {
        const total = yy * 12 + (mm - 1) + delta;
        return [Math.floor(total / 12), (total % 12) + 1];
      };
      const [y1, m1] = [y, m];
      const [y2, m2] = addMonth(y1, m1, 1);
      // 找严格晚于下月 (y2, m2) 的后两个季月（03/06/09/12）
      const quarters = [];
      let [qy, qm] = addMonth(y2, m2, 1);
      while (quarters.length < 2) {
        if (qm % 3 === 0) quarters.push(fmtYm(qy, qm));
        [qy, qm] = addMonth(qy, qm, 1);
      }
      return [
        { month: fmtYm(y1, m1), role: '当月', roleKey: 'm1' },
        { month: fmtYm(y2, m2), role: '下月', roleKey: 'm2' },
        { month: quarters[0], role: '下季', roleKey: 'q1' },
        { month: quarters[1], role: '隔季', roleKey: 'q2' },
      ];
    };

    const activeMonths = getCffexActiveMonths(today);
    const PRODUCTS = [
      { code: 'IM', name: '中证1000', indexCode: 'sh000852', indexLabel: '000852', multiplier: 200, marginRate: 0.15, color: '#2dd4bf', primary: true },
      { code: 'IC', name: '中证500', indexCode: 'sh000905', indexLabel: '000905', multiplier: 200, marginRate: 0.15, color: '#f5b731', primary: true },
      { code: 'IF', name: '沪深300', indexCode: 'sh000300', indexLabel: '000300', multiplier: 300, marginRate: 0.12, color: '#4fa3e0', primary: false },
      { code: 'IH', name: '上证50', indexCode: 'sh000016', indexLabel: '000016', multiplier: 300, marginRate: 0.12, color: '#a78bfa', primary: false },
    ];

    try {
      // 1. 仅需 2 个轻量实时请求：腾讯 qt.gtimg.cn（4大现货指数）+ 东方财富中金所列表（1次返回全部 16 个活跃期指合约）
      //    历史日线采用「内存 20 分钟 + Upstash Redis 持久缓存 + 多源降级（腾讯/新浪/东财）」防云端限流空白
      if (!globalThis.__cnFuturesHistCache) globalThis.__cnFuturesHistCache = { ts: 0, key: '', spotHistMap: null, futHistMap: null, meta: null };
      const histCacheKey = activeMonths.map((m) => m.month).join(',');
      const isHistComplete = (sMap, fMap) =>
        (sMap?.get('IM')?.size || 0) >= 20 &&
        (sMap?.get('IC')?.size || 0) >= 20 &&
        (fMap?.get('IM:q1')?.rows?.length || 0) >= 20 &&
        (fMap?.get('IC:q1')?.rows?.length || 0) >= 20;

      const histFresh =
        !force &&
        globalThis.__cnFuturesHistCache.key === histCacheKey &&
        isHistComplete(globalThis.__cnFuturesHistCache.spotHistMap, globalThis.__cnFuturesHistCache.futHistMap) &&
        Date.now() - globalThis.__cnFuturesHistCache.ts < 20 * 60 * 1000;

      const qtSpotTask = fetch(`https://qt.gtimg.cn/q=${PRODUCTS.map((p) => p.indexCode).join(',')}`, {
        headers: { Referer: 'https://gu.qq.com/', 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(3000),
      })
        .then((r) => (r.ok ? r.text() : ''))
        .catch(() => '');

      const fetchLiveEmFutures = async () => {
        const emHeaders = { Referer: 'https://quote.eastmoney.com/', 'User-Agent': BROWSER_USER_AGENT };
        const map = new Map();
        const sinaMap = new Map();
        const ingestItem = (item) => {
          const dm = String(item?.dm || '').toUpperCase();
          if (/^(IC|IM|IF|IH)\d{4}$/.test(dm) && (Number(item?.p) > 0 || Number(item?.rp) > 0)) {
            map.set(dm, item);
          }
        };

        // 源 1：东财中金所全量列表（单次 3s，避免串行重试拉长首屏耗时）
        try {
          const j = await fetch('https://futsseapi.eastmoney.com/list/220?orderBy=ccl&sort=desc&pageSize=80&pageIndex=0', {
            headers: emHeaders,
            signal: AbortSignal.timeout(3000),
          }).then((r) => (r.ok ? r.json() : null));
          for (const item of j?.list || []) ingestItem(item);
        } catch {}
        if (map.size >= 12) return { map, sinaMap, source: 'em-list' };

        // 源 2 & 3 并发：东财单合约快照 + 新浪 hq.sinajs.cn 同时兜底（最坏耗时从 ~18s 降到 ~6s）
        const needed = PRODUCTS.flatMap((p) => activeMonths.map((am) => `${p.code}${am.month.slice(2)}`))
          .filter((code) => !map.has(code));
        const sinaKeys = [
          ...PRODUCTS.map((p) => p.indexCode),
          ...PRODUCTS.flatMap((p) => activeMonths.map((am) => `CFF_RE_${p.code}${am.month.slice(2)}`)),
        ];
        const [staticSettled, sinaRaw] = await Promise.all([
          needed.length
            ? Promise.all(
                needed.map((code) =>
                  fetch(`https://futsseapi.eastmoney.com/static/220_${encodeURIComponent(code)}_qt`, {
                    headers: emHeaders,
                    signal: AbortSignal.timeout(2800),
                  })
                    .then((r) => (r.ok ? r.json() : null))
                    .then((j) => j?.qt || null)
                    .catch(() => null)
                )
              )
            : Promise.resolve([]),
          fetch(`https://hq.sinajs.cn/list=${sinaKeys.join(',')}`, {
            headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': BROWSER_USER_AGENT },
            signal: AbortSignal.timeout(2800),
          }).then((r) => (r.ok ? r.text() : '')).catch(() => ''),
        ]);

        for (const qt of staticSettled) if (qt) ingestItem(qt);
        for (const line of String(sinaRaw || '').split('\n')) {
          const m = line.match(/hq_str_([^=]+)="([^"]*)"/);
          if (m && m[2]) sinaMap.set(m[1], m[2].split(','));
        }
        if (map.size >= 12) return { map, sinaMap, source: 'em-static' };
        if (sinaMap.size >= 12) return { map, sinaMap, source: map.size > 0 ? 'em-partial+sina' : 'sina-hq' };

        return { map, sinaMap, source: map.size > 0 ? 'em-partial' : 'em-empty' };
      };
      const emFutTask = fetchLiveEmFutures();

      const fetchSpotHistOne = async (p) => {
        // 源 1：腾讯 proxy.finance.qq.com 日线（香港云端最稳，无 WAF；460 日确保 1 年窗口内 EMA200 全程贯通）
        try {
          const j = await fetch(
            `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${encodeURIComponent(p.indexCode)},day,,,460,qfq`,
            { headers: { Referer: 'https://gu.qq.com/', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
          ).then((r) => (r.ok ? r.json() : null));
          const rows = j?.data?.[p.indexCode]?.day || j?.data?.[p.indexCode]?.qfqday || [];
          const bars = [];
          for (const row of rows) {
            const d = String(row?.[0] || '').slice(0, 10);
            const o = Number(row?.[1]);
            const c = Number(row?.[2]);
            const h = Number(row?.[3]);
            const l = Number(row?.[4]);
            if (d && Number.isFinite(c) && c > 0) {
              bars.push({
                d,
                o: Number.isFinite(o) && o > 0 ? o : c,
                c,
                h: Number.isFinite(h) && h > 0 ? h : Math.max(o || c, c),
                l: Number.isFinite(l) && l > 0 ? l : Math.min(o || c, c),
              });
            }
          }
          if (bars.length >= 20) return [p.code, bars, 'qq'];
        } catch {}

        // 源 2：新浪 CN_MarketData
        try {
          const arr = await fetch(
            `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${encodeURIComponent(p.indexCode)}&scale=240&ma=no&datalen=460`,
            { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
          ).then((r) => (r.ok ? r.json() : []));
          const bars = [];
          if (Array.isArray(arr)) {
            for (const row of arr) {
              const d = String(row?.day || '').slice(0, 10);
              const o = Number(row?.open);
              const c = Number(row?.close);
              const h = Number(row?.high);
              const l = Number(row?.low);
              if (d && Number.isFinite(c) && c > 0) {
                bars.push({
                  d,
                  o: Number.isFinite(o) && o > 0 ? o : c,
                  c,
                  h: Number.isFinite(h) && h > 0 ? h : Math.max(o || c, c),
                  l: Number.isFinite(l) && l > 0 ? l : Math.min(o || c, c),
                });
              }
            }
          }
          if (bars.length >= 20) return [p.code, bars, 'sina'];
        } catch {}

        // 源 3：东方财富 push2his
        try {
          const j = await fetch(
            `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.${p.indexLabel}&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55&klt=101&fqt=0&end=20500101&lmt=460`,
            { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
          ).then((r) => (r.ok ? r.json() : null));
          const bars = [];
          for (const line of j?.data?.klines || []) {
            const parts = String(line).split(',');
            const d = String(parts[0] || '').slice(0, 10);
            const o = Number(parts[1]);
            const c = Number(parts[2]);
            const h = Number(parts[3]);
            const l = Number(parts[4]);
            if (d && Number.isFinite(c) && c > 0) {
              bars.push({
                d,
                o: Number.isFinite(o) && o > 0 ? o : c,
                c,
                h: Number.isFinite(h) && h > 0 ? h : Math.max(o || c, c),
                l: Number.isFinite(l) && l > 0 ? l : Math.min(o || c, c),
              });
            }
          }
          if (bars.length >= 20) return [p.code, bars, 'em'];
        } catch {}

        return [p.code, [], 'none'];
      };

      const fetchFutHistOne = async (spec) => {
        // 源 1：新浪股指期货日线（支持 IM/IC/IF/IH 全季月合约）
        try {
          const txt = await fetch(
            `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var/InnerFuturesNewService.getDailyKLine?symbol=${encodeURIComponent(spec.contract)}`,
            { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
          ).then((r) => (r.ok ? r.text() : ''));
          const m = txt.match(/\[[\s\S]*\]/);
          const arr = m ? JSON.parse(m[0]) : [];
          if (Array.isArray(arr) && arr.length >= 5) {
            return [spec, arr.map((r) => ({ d: String(r.d || '').slice(0, 10), c: Number(r.c), v: Number(r.v) || 0, p: Number(r.p) || 0 })), 'sina'];
          }
        } catch {}

        // 源 2：东方财富中金所日线 push2his (secid=220.IM2703)
        try {
          const j = await fetch(
            `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=220.${encodeURIComponent(spec.contract)}&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55&klt=101&fqt=0&end=20500101&lmt=125`,
            { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
          ).then((r) => (r.ok ? r.json() : null));
          const rows = (j?.data?.klines || []).map((line) => {
            const parts = String(line).split(',');
            return { d: String(parts[0] || '').slice(0, 10), c: Number(parts[2]), v: 0, p: 0 };
          }).filter((r) => r.d && Number.isFinite(r.c) && r.c > 0);
          if (rows.length >= 5) return [spec, rows, 'em'];
        } catch {}

        return [spec, [], 'none'];
      };

      const barsToCloseMap = (bars) => {
        const m = new Map();
        for (const b of bars || []) {
          if (b?.d && Number.isFinite(b.c) && b.c > 0) m.set(b.d, b.c);
        }
        return m;
      };

      const histLoadTask = histFresh && globalThis.__cnFuturesHistCache.spotBarsMap
        ? Promise.resolve({
            spotHistMap: globalThis.__cnFuturesHistCache.spotHistMap,
            spotBarsMap: globalThis.__cnFuturesHistCache.spotBarsMap,
            futHistMap: globalThis.__cnFuturesHistCache.futHistMap,
            histMeta: { ...(globalThis.__cnFuturesHistCache.meta || {}), cacheHit: 'memory' },
          })
        : (async () => {
            const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
            const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
            const REDIS_HIST_KEY = 'cn_futures_hist_v3';
            let redisFallback = null;

            // 先尝试从 Upstash Redis 读取已持久化历史日线（跨冷启动秒开）
            if (redisUrl && redisToken) {
              try {
                const raw = await Promise.race([
                  redisGet(redisUrl, redisToken, REDIS_HIST_KEY),
                  new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
                ]);
                if (raw) {
                  const parsed = JSON.parse(raw);
                  if (parsed?.key === histCacheKey && parsed?.spotBars && parsed?.fut) {
                    const rSpotBars = new Map(
                      Object.entries(parsed.spotBars).map(([k, rows]) => [
                        k,
                        (rows || []).map(([d, o, c, h, l]) => ({ d, o, c, h, l })),
                      ])
                    );
                    const rSpot = new Map([...rSpotBars.entries()].map(([k, bars]) => [k, barsToCloseMap(bars)]));
                    const rFut = new Map(
                      Object.entries(parsed.fut).map(([k, entry]) => [
                        k,
                        {
                          spec: entry.spec,
                          rows: (entry.rows || []).map(([d, c]) => ({ d, c, v: 0, p: 0 })),
                        },
                      ])
                    );
                    if (isHistComplete(rSpot, rFut)) {
                      redisFallback = { spotHistMap: rSpot, spotBarsMap: rSpotBars, futHistMap: rFut, savedDate: parsed.savedDate, ts: parsed.ts || 0 };
                      const ageMs = Date.now() - (parsed.ts || 0);
                      if (!force && parsed.savedDate === today && ageMs < 6 * 60 * 60 * 1000) {
                        const meta = { cacheHit: 'redis', savedDate: parsed.savedDate };
                        globalThis.__cnFuturesHistCache = { ts: Date.now(), key: histCacheKey, spotHistMap: rSpot, spotBarsMap: rSpotBars, futHistMap: rFut, meta };
                        return { spotHistMap: rSpot, spotBarsMap: rSpotBars, futHistMap: rFut, histMeta: meta };
                      }
                    }
                  }
                }
              } catch {}
            }

            const futHistSpecs = PRODUCTS.flatMap((p) =>
              activeMonths.filter((am) => am.roleKey === 'q1' || am.roleKey === 'q2').map((am) => ({
                product: p.code,
                roleKey: am.roleKey,
                contract: `${p.code}${am.month.slice(2)}`,
                expiry: thirdFriday(am.month),
              }))
            );

            // 全部历史请求并发拉取；若存在 Redis 兜底则加 6.5s 总预算，防止上游抖动拖死整个接口
            const liveHistPromise = Promise.all([
              Promise.all(PRODUCTS.map((p) => fetchSpotHistOne(p))),
              Promise.all(futHistSpecs.map((spec) => fetchFutHistOne(spec))),
            ]);
            const liveResult = redisFallback
              ? await Promise.race([
                  liveHistPromise,
                  new Promise((resolve) => setTimeout(() => resolve(null), 6500)),
                ])
              : await liveHistPromise;

            if (!liveResult && redisFallback) {
              const meta = { cacheHit: 'redis-budget-fb', savedDate: redisFallback.savedDate };
              return {
                spotHistMap: redisFallback.spotHistMap,
                spotBarsMap: redisFallback.spotBarsMap,
                futHistMap: redisFallback.futHistMap,
                histMeta: meta,
              };
            }

            const [spotEntries, futEntries] = liveResult;

            const sMap = new Map();
            const sBarsMap = new Map();
            const spotSources = {};
            for (const [code, bars, src] of spotEntries) {
              if (bars.length >= 15) {
                sBarsMap.set(code, bars);
                sMap.set(code, barsToCloseMap(bars));
                spotSources[code] = `${src}:${bars.length}`;
              } else if (redisFallback?.spotBarsMap?.get(code)?.length >= 15) {
                const fb = redisFallback.spotBarsMap.get(code);
                sBarsMap.set(code, fb);
                sMap.set(code, barsToCloseMap(fb));
                spotSources[code] = `redis-fb:${fb.length}`;
              } else {
                sBarsMap.set(code, bars);
                sMap.set(code, barsToCloseMap(bars));
                spotSources[code] = `${src}:${bars.length}`;
              }
            }

            const fMap = new Map();
            const futSources = {};
            for (const [spec, rows, src] of futEntries) {
              const key = `${spec.product}:${spec.roleKey}`;
              if (rows.length >= 10) {
                fMap.set(key, { spec, rows });
                futSources[key] = `${src}:${rows.length}`;
              } else if (redisFallback?.futHistMap?.get(key)?.rows?.length >= 10) {
                const fb = redisFallback.futHistMap.get(key);
                fMap.set(key, fb);
                futSources[key] = `redis-fb:${fb.rows.length}`;
              } else {
                fMap.set(key, { spec, rows });
                futSources[key] = `${src}:${rows.length}`;
              }
            }

            const meta = { cacheHit: 'live', spotSources, futSources };
            if (isHistComplete(sMap, fMap)) {
              globalThis.__cnFuturesHistCache = { ts: Date.now(), key: histCacheKey, spotHistMap: sMap, spotBarsMap: sBarsMap, futHistMap: fMap, meta };
              if (redisUrl && redisToken) {
                const serialized = JSON.stringify({
                  key: histCacheKey,
                  savedDate: today,
                  ts: Date.now(),
                  spotBars: Object.fromEntries(
                    [...sBarsMap.entries()].map(([k, bars]) => [k, bars.map((b) => [b.d, b.o, b.c, b.h, b.l])])
                  ),
                  fut: Object.fromEntries(
                    [...fMap.entries()].map(([k, v]) => [k, { spec: v.spec, rows: v.rows.map((r) => [r.d, r.c]) }])
                  ),
                });
                await Promise.race([
                  redisSet(redisUrl, redisToken, REDIS_HIST_KEY, serialized).catch(() => false),
                  new Promise((resolve) => setTimeout(resolve, 700)),
                ]);
              }
            }
            return { spotHistMap: sMap, spotBarsMap: sBarsMap, futHistMap: fMap, histMeta: meta };
          })();

      const [qtRaw, emFutRes, { spotHistMap, spotBarsMap, futHistMap, histMeta }] = await Promise.all([qtSpotTask, emFutTask, histLoadTask]);

      const qtMap = new Map();
      for (const line of String(qtRaw || '').split('\n')) {
        const m = line.match(/v_([^=]+)="([^"]*)"/);
        if (m && m[2]) qtMap.set(m[1], m[2].split('~'));
      }
      const emMap = emFutRes?.map instanceof Map ? emFutRes.map : new Map();
      const sinaMap = emFutRes?.sinaMap instanceof Map ? emFutRes.sinaMap : new Map();
      let liveFutSource = emFutRes?.source || 'em-empty';

      // 源 4：内存 / Redis 当日实时期货快照兜底（防止收盘后或云端瞬时抖动丢数据）
      const redisUrlLive = process.env.UPSTASH_REDIS_REST_URL;
      const redisTokenLive = process.env.UPSTASH_REDIS_REST_TOKEN;
      const REDIS_LIVE_KEY = 'cn_futures_live_v1';
      if (emMap.size >= 12) {
        const compactEntries = [...emMap.entries()].map(([dm, item]) => [
          dm,
          {
            dm,
            p: Number(item.p) || Number(item.rp) || 0,
            rp: Number(item.rp) || Number(item.p) || 0,
            o: Number(item.o) || 0,
            h: Number(item.h) || 0,
            l: Number(item.l) || 0,
            qrspj: Number(item.qrspj) || 0,
            zjsj: Number(item.zjsj) || 0,
            zdf: item.zdf,
            vol: Number(item.vol) || 0,
            ccl: Number(item.ccl) || 0,
            mrj: Number(item.mrj) || 0,
            mcj: Number(item.mcj) || 0,
            jysj: item.jysj || '',
          },
        ]);
        const liveSnap = { savedDate: today, ts: Date.now(), items: compactEntries };
        globalThis.__cnFuturesLiveSnap = liveSnap;
        if (redisUrlLive && redisTokenLive && (!globalThis.__cnFuturesLiveSavedTs || Date.now() - globalThis.__cnFuturesLiveSavedTs > 60 * 1000)) {
          globalThis.__cnFuturesLiveSavedTs = Date.now();
          await Promise.race([
            redisSet(redisUrlLive, redisTokenLive, REDIS_LIVE_KEY, JSON.stringify(liveSnap)).catch(() => false),
            new Promise((resolve) => setTimeout(resolve, 900)),
          ]);
        }
      } else if (sinaMap.size < 12) {
        let snap = globalThis.__cnFuturesLiveSnap?.savedDate === today ? globalThis.__cnFuturesLiveSnap : null;
        if (!snap && redisUrlLive && redisTokenLive) {
          try {
            const raw = await Promise.race([
              redisGet(redisUrlLive, redisTokenLive, REDIS_LIVE_KEY),
              new Promise((resolve) => setTimeout(() => resolve(null), 1800)),
            ]);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed?.savedDate === today && Array.isArray(parsed.items)) snap = parsed;
            }
          } catch {}
        }
        if (snap?.items?.length) {
          for (const [dm, item] of snap.items) {
            if (!emMap.has(dm)) emMap.set(dm, item);
          }
          liveFutSource = 'live-snap-fb';
        }
      }

      const calcStats = (series, currentVal) => {
        const vals = series.map((x) => x.annualDiscountPct).filter((v) => Number.isFinite(v));
        if (!vals.length) return null;
        const sorted = [...vals].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        const cur = Number.isFinite(currentVal) ? currentVal : vals[vals.length - 1];
        const below = sorted.filter((v) => v <= cur).length;
        const percentile = Math.round((below / sorted.length) * 100);
        return {
          min: Number(sorted[0].toFixed(2)),
          max: Number(sorted[sorted.length - 1].toFixed(2)),
          median: Number(median.toFixed(2)),
          avg: Number(avg.toFixed(2)),
          current: Number(cur.toFixed(2)),
          percentile,
          count: vals.length,
        };
      };

      const fmtJysj = (v) => {
        const s = String(v || '').padStart(6, '0');
        return /^\d{6}$/.test(s) ? `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}` : '';
      };

      const productsOut = {};
      for (const p of PRODUCTS) {
        const qtF = qtMap.get(p.indexCode) || [];
        const idxFields = sinaMap.get(p.indexCode) || [];
        const idxDayMap = spotHistMap.get(p.code) || new Map();
        const histDates = [...idxDayMap.keys()].sort();
        const histLastDate = histDates[histDates.length - 1] || today;
        const histLastClose = histDates.length ? idxDayMap.get(histLastDate) : null;

        const qtDateRaw = String(qtF[30] || '');
        const qtDateFmt = qtDateRaw.length >= 8 ? `${qtDateRaw.slice(0, 4)}-${qtDateRaw.slice(4, 6)}-${qtDateRaw.slice(6, 8)}` : null;
        const qtTimeFmt = qtDateRaw.length >= 14 ? `${qtDateRaw.slice(8, 10)}:${qtDateRaw.slice(10, 12)}:${qtDateRaw.slice(12, 14)}` : '';

        const spotLast = Number(qtF[3]) || Number(idxFields[3]) || histLastClose || null;
        const spotPrev = Number(qtF[4]) || Number(idxFields[2]) || histLastClose || null;
        const spotOpen = Number(qtF[5]) || Number(idxFields[1]) || null;
        const spotHigh = Number(qtF[33]) || Number(idxFields[4]) || null;
        const spotLow = Number(qtF[34]) || Number(idxFields[5]) || null;
        const spotDate = qtDateFmt || idxFields[30] || histLastDate || today;
        const spotTime = qtTimeFmt || idxFields[31] || '';
        const spotChgPct = Number.isFinite(Number(qtF[32])) && qtF[32] !== ''
          ? Number(Number(qtF[32]).toFixed(2))
          : (spotLast && spotPrev ? Number((((spotLast - spotPrev) / spotPrev) * 100).toFixed(2)) : null);

        const contracts = [];
        for (const am of activeMonths) {
          const code = `${p.code}${am.month.slice(2)}`;
          const em = emMap.get(code) || null;
          const f = sinaMap.get(`CFF_RE_${code}`) || [];
          const histEntry = futHistMap.get(`${p.code}:${am.roleKey}`);
          const lastHistBar = histEntry?.rows?.length ? histEntry.rows[histEntry.rows.length - 1] : null;

          const emLast = Number(em?.p) || Number(em?.rp) || null;
          const sinaLast = Number(f[3]) || null;
          const liveLast = emLast || sinaLast || null;
          const isLive = Boolean(liveLast && liveLast > 0);
          const emPrevSettle = Number(em?.zjsj) || Number(em?.qrspj) || null;
          // 严禁跨日期混算：实时价缺失时，只用历史同日现货收盘价配对，绝不用今日现货减昨日尾盘期货！
          const last = isLive ? liveLast : (Number(lastHistBar?.c) || null);
          const prevSettle = emPrevSettle || Number(f[14]) || Number(f[13]) || Number(lastHistBar?.c) || null;
          const quoteDate = isLive ? (f[36] || spotDate) : (lastHistBar?.d || spotDate);
          const quoteTime = isLive ? (fmtJysj(em?.jysj) || f[37] || spotTime) : '收盘';
          const refSpot = isLive ? spotLast : (idxDayMap.get(quoteDate) || spotLast);
          const expiry = thirdFriday(am.month);
          const dte = Math.max(1, daysUntil(expiry, quoteDate));
          const basis = last && refSpot ? Number((last - refSpot).toFixed(2)) : null;
          const basisPct = basis != null && refSpot ? Number(((basis / refSpot) * 100).toFixed(3)) : null;
          const annualDiscountPct = basis != null && refSpot && dte > 0
            ? Number(((-(basis / refSpot) * (365 / dte)) * 100).toFixed(2))
            : null;
          const notionalCny = last ? Math.round(last * p.multiplier) : null;
          const marginEstCny = notionalCny ? Math.round(notionalCny * p.marginRate) : null;
          const idleCashCny = notionalCny && marginEstCny ? notionalCny - marginEstCny : null;
          const chgPct = isLive && Number.isFinite(Number(em?.zdf)) && em?.zdf !== '-'
            ? Number(Number(em.zdf).toFixed(2))
            : (isLive && last && prevSettle ? Number((((last - prevSettle) / prevSettle) * 100).toFixed(2)) : null);
          contracts.push({
            code,
            month: am.month,
            role: am.role,
            roleKey: am.roleKey,
            expiry,
            dte,
            isLive,
            open: Number(em?.o) || Number(f[0]) || null,
            high: Number(em?.h) || Number(f[1]) || null,
            low: Number(em?.l) || Number(f[2]) || null,
            last,
            prevClose: Number(em?.qrspj) || Number(f[13]) || null,
            prevSettlement: prevSettle,
            changePct: chgPct,
            volume: Number(em?.vol) || Number(f[4]) || Number(lastHistBar?.v) || 0,
            openInterest: Number(em?.ccl) || Number(f[6]) || Number(lastHistBar?.p) || 0,
            bid1: Number(em?.mrj) || Number(f[16]) || null,
            ask1: Number(em?.mcj) || Number(f[26]) || null,
            quoteDate,
            quoteTime,
            basis,
            basisPct,
            annualDiscountPct,
            notionalCny,
            marginEstCny,
            idleCashCny,
          });
        }

        // 跨期移仓年化矩阵（平近开远）
        const byRole = Object.fromEntries(contracts.map((c) => [c.roleKey, c]));
        const rollPairs = [
          ['m1', 'q1', '当月 → 下季'],
          ['m1', 'q2', '当月 → 隔季'],
          ['m2', 'q2', '下月 → 隔季'],
          ['q1', 'q2', '下季 → 隔季（主力远月移仓）'],
        ];
        const rollMatrix = rollPairs.map(([rk1, rk2, label]) => {
          const near = byRole[rk1];
          const far = byRole[rk2];
          if (!near?.last || !far?.last || !spotLast || near.quoteDate !== far.quoteDate) return null;
          const extraDays = Math.max(1, far.dte - near.dte);
          const spread = Number((far.last - near.last).toFixed(2));
          const spreadPct = Number(((spread / spotLast) * 100).toFixed(3));
          const rollAnnualPct = Number(((-(spread / spotLast) * (365 / extraDays)) * 100).toFixed(2));
          return {
            key: `${rk1}_${rk2}`,
            label,
            fromCode: near.code,
            toCode: far.code,
            fromRole: near.role,
            toRole: far.role,
            nearPrice: near.last,
            farPrice: far.last,
            extraDays,
            spread,
            spreadPct,
            rollAnnualPct,
          };
        }).filter(Boolean);

        // 拼接 105 日（下季）与 ~50 日（隔季）历史每日基差 & 年化贴水序列
        const buildHistory = (roleKey) => {
          const entry = futHistMap.get(`${p.code}:${roleKey}`);
          const liveC = byRole[roleKey];
          if (!entry) return [];
          const { spec, rows } = entry;
          const byDate = new Map();
          for (const r of rows) {
            const d = String(r.d || '');
            const futClose = Number(r.c);
            const idxClose = idxDayMap.get(d);
            if (!d || !(futClose > 0) || !(idxClose > 0)) continue;
            const dte = Math.max(1, daysUntil(spec.expiry, d));
            const basis = Number((futClose - idxClose).toFixed(2));
            const basisPct = Number(((basis / idxClose) * 100).toFixed(3));
            const annualDiscountPct = Number(((-(basis / idxClose) * (365 / dte)) * 100).toFixed(2));
            byDate.set(d, { date: d, spot: idxClose, futures: futClose, dte, basis, basisPct, annualDiscountPct });
          }
          // 仅在拿到当日真实实时期货价时才叠加盘中/收盘实时点，杜绝跨日假跳水
          if (liveC?.isLive && liveC?.last && spotLast && liveC.quoteDate) {
            byDate.set(liveC.quoteDate, {
              date: liveC.quoteDate,
              spot: spotLast,
              futures: liveC.last,
              dte: liveC.dte,
              basis: liveC.basis,
              basisPct: liveC.basisPct,
              annualDiscountPct: liveC.annualDiscountPct,
              live: true,
            });
          }
          return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
        };

        const histQ1 = buildHistory('q1');
        const histQ2 = buildHistory('q2');

        const spotKlineMap = new Map();
        for (const b of spotBarsMap?.get(p.code) || []) {
          if (b?.d && Number.isFinite(b.c) && b.c > 0) spotKlineMap.set(b.d, b);
        }
        if (spotDate && spotLast > 0) {
          const prevBar = spotKlineMap.get(spotDate);
          const o = spotOpen > 0 ? spotOpen : prevBar?.o || spotLast;
          const h = spotHigh > 0 ? Math.max(spotHigh, o, spotLast) : Math.max(prevBar?.h || spotLast, o, spotLast);
          const l = spotLow > 0 ? Math.min(spotLow, o, spotLast) : Math.min(prevBar?.l || spotLast, o, spotLast);
          spotKlineMap.set(spotDate, {
            d: spotDate,
            o: Number(o.toFixed(2)),
            c: Number(spotLast.toFixed(2)),
            h: Number(h.toFixed(2)),
            l: Number(l.toFixed(2)),
          });
        }
        const spotKlines = [...spotKlineMap.values()].sort((a, b) => a.d.localeCompare(b.d));

        productsOut[p.code] = {
          code: p.code,
          name: p.name,
          indexCode: p.indexLabel,
          multiplier: p.multiplier,
          marginRate: p.marginRate,
          color: p.color,
          primary: p.primary,
          spot: {
            price: spotLast,
            open: spotOpen,
            high: spotHigh,
            low: spotLow,
            prevClose: spotPrev,
            changePct: spotChgPct,
            quoteDate: spotDate,
            quoteTime: spotTime,
          },
          spotKlines,
          contracts,
          rollMatrix,
          history: {
            q1: histQ1,
            q2: histQ2,
          },
          stats: {
            q1: calcStats(histQ1, byRole.q1?.annualDiscountPct),
            q2: calcStats(histQ2, byRole.q2?.annualDiscountPct),
          },
        };
      }

      const hasFullHist =
        (productsOut.IM?.history?.q1?.length || 0) >= 20 &&
        (productsOut.IC?.history?.q1?.length || 0) >= 20;
      const hasLiveFutures =
        (productsOut.IM?.contracts || []).filter((c) => c.isLive).length >= 4 &&
        (productsOut.IC?.contracts || []).filter((c) => c.isLive).length >= 4;
      const payload = {
        asOfDate: today,
        activeMonths,
        products: productsOut,
        liveFutSource,
        histMeta,
        source: '东财/腾讯实时行情 + 多源历史日线',
        fetchedAt: new Date().toISOString(),
      };
      if (hasFullHist && hasLiveFutures) {
        globalThis.__cnFuturesCache = { ts: Date.now(), payload };
      }
      res.setHeader('Cache-Control', force || !hasFullHist || !hasLiveFutures ? 'no-store' : 'public, s-maxage=15, stale-while-revalidate=45');
      return res.status(200).json({ ...payload, cached: false });
    } catch (e) {
      return res.status(502).json({ error: '股指期货贴水数据拉取失败', detail: e.message });
    }
  }

  // ══════════════════════════════════════════════════
  // 云端数据同步（需密码）
  // ══════════════════════════════════════════════════
  if (!requirePassword('密码错误')) return;

  res.setHeader('Cache-Control', 'no-store');
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const key = 'wheel_data';

  if (req.method === 'GET' && reqUrl.includes('health')) {
    return res.status(200).json({ ok: true, time: Date.now() });
  }

  if (req.method === 'GET') {
    const raw = redisUrl && redisToken
      ? await redisGet(redisUrl, redisToken, key)
      : await localGet();
    if (!raw) return res.status(200).json({});
    try { return res.status(200).json(JSON.parse(raw)); }
    catch { return res.status(200).json({}); }
  }

  if (req.method === 'PUT') {
    let body = '';
    try {
      body = await readRequestBody(req, MAX_BODY_BYTES);
    } catch (e) {
      if (e.statusCode === 413) return res.status(413).json({ error: '同步数据超过 2MB 上限' });
      return res.status(400).json({ error: '请求体读取失败' });
    }
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      return res.status(400).json({ error: '无效 JSON' });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return res.status(400).json({ error: '同步数据必须是 JSON 对象' });
    }
    if (redisUrl && redisToken) await redisSet(redisUrl, redisToken, key, body);
    else await localSet(body);
    return res.status(200).json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
