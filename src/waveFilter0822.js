/**
 * QUANT-04 第一阶段：「波段过滤器 0822 只读副图」统一数据模型、解析器、去重与只读增量客户端
 *
 * 严格边界：
 * - 纯本机私有只读展示，绝不接入开单、自动决策、评分、回测或生产写入
 * - 绝不声称复刻任何私有算法；波动预警阴影与顶底背离文字必须严格来自独立原始事件字段，
 *   方向未知一律显示中性，严禁用超买/超卖阈值猜测或推断背离/预警
 * - 未知首次可见时间（firstSeenAt === null）仅允许展示在历史静态图并明确标注，严禁进入因果回放
 * - 标的、来源（交易所）、周期必须与当前图表一致，否则拒绝混画并明确提示
 * - 不含浏览器强制依赖（Node 单测与 React 组件共享同一份逻辑）
 */

export const WAVE_0822_VERSION = '0822';

export const TF_TO_INTERVAL_MIN = Object.freeze({
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
});

export const INTERVAL_MIN_TO_TF = Object.freeze({
  5: '5m',
  15: '15m',
  60: '1h',
  240: '4h',
});

export const VALID_EVENT_KINDS = Object.freeze(['sample', 'extreme', 'volatility', 'divergence']);
export const VALID_DIRECTIONS = Object.freeze(['long', 'short', 'neutral', 'unknown']);

export const EXISTING_PAGE_AUTH_STORAGE_KEY = 'whl-cloud-pwd';

function normStr(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function normUpper(v) {
  return normStr(v).toUpperCase();
}

export function normalizeIntervalMin(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw) && INTERVAL_MIN_TO_TF[raw]) {
    return raw;
  }
  const s = normStr(String(raw ?? '')).toLowerCase();
  if (!s) return null;
  if (TF_TO_INTERVAL_MIN[s]) return TF_TO_INTERVAL_MIN[s];
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (INTERVAL_MIN_TO_TF[n]) return n;
  }
  if (/^\d+m$/.test(s)) {
    const n = Number(s.slice(0, -1));
    if (INTERVAL_MIN_TO_TF[n]) return n;
  }
  return null;
}

export function extractBaseSymbol(symbolOrContract) {
  const s = normUpper(symbolOrContract);
  if (!s) return '';
  // 例如 BTCUSDT.P / BTC-USDT-SWAP / BTCUSDT / BTCUSD / BTC -> BTC
  return s
    .replace(/\.P$/i, '')
    .replace(/[-/]?(USDT|USDC|USD|PERP|SWAP)$/i, '')
    .replace(/[-/]?(USDT|USDC|USD|PERP|SWAP)$/i, '')
    .replace(/[^A-Z0-9]/g, '');
}

export function defaultTvSymbolForChart(chartSymbol, exchange = 'BINANCE') {
  const base = extractBaseSymbol(chartSymbol || 'BTC') || 'BTC';
  const ex = normUpper(exchange);
  if (ex === 'OKX') return `${base}USDT.P`;
  return `${base}USDT.P`;
}

export function inferExchangeFromChartSource(sourceStr) {
  const s = normUpper(sourceStr || '');
  if (!s) return '';
  if (s.includes('BINANCE')) return 'BINANCE';
  if (s.includes('OKX')) return 'OKX';
  if (s.includes('HYPERLIQUID')) return 'HYPERLIQUID';
  return '';
}

export function normalizeDirection(raw) {
  if (raw == null || raw === '') return 'unknown';
  const s = normStr(String(raw)).toLowerCase();
  if (!s || s === 'unknown' || s === 'na' || s === 'n/a' || s === '?') return 'unknown';
  if (s === 'long' || s === 'bull' || s === 'bullish' || s === 'buy' || s === 'up' || s === '多' || s === '底背离' || s === '底') {
    return 'long';
  }
  if (s === 'short' || s === 'bear' || s === 'bearish' || s === 'sell' || s === 'down' || s === '空' || s === '顶背离' || s === '顶') {
    return 'short';
  }
  if (s === 'neutral' || s === 'none' || s === '中性') return 'neutral';
  return 'unknown';
}

export function directionDisplayText(direction) {
  const d = normalizeDirection(direction);
  if (d === 'long') return '多（底背离）';
  if (d === 'short') return '空（顶背离）';
  return '中性（方向未知）';
}

export function directionShortTag(direction) {
  const d = normalizeDirection(direction);
  if (d === 'long') return '底多';
  if (d === 'short') return '顶空';
  return '中性';
}

export function parseUnixSecStrict(raw) {
  if (raw == null || raw === '') return { ok: false, sec: null, reason: 'missing' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return { ok: false, sec: null, reason: 'invalid_number' };
    const sec = raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
    return { ok: true, sec, reason: null };
  }
  const s = String(raw).trim();
  if (!s) return { ok: false, sec: null, reason: 'missing' };
  if (/^\d{10}(\.\d+)?$/.test(s)) return { ok: true, sec: Math.floor(Number(s)), reason: null };
  if (/^\d{13}$/.test(s)) return { ok: true, sec: Math.floor(Number(s) / 1000), reason: null };
  // 带显式时区的 ISO 时间（Z 或 ±HH:MM / ±HHMM）
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return { ok: false, sec: null, reason: 'ambiguous_timezone' };
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms) || ms <= 0) return { ok: false, sec: null, reason: 'invalid_iso' };
  return { ok: true, sec: Math.floor(ms / 1000), reason: null };
}

function parseFiniteNumOrNull(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw).trim();
  if (!s || /^nan$/i.test(s) || /^null$/i.test(s) || s === '—' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function formatUtc8DateTime(sec) {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function formatDelaySec(delaySec) {
  if (!Number.isFinite(delaySec)) return '未知';
  const abs = Math.abs(delaySec);
  const sign = delaySec >= 0 ? '+' : '-';
  if (abs < 60) return `${sign}${Math.round(abs)}s`;
  if (abs < 3600) return `${sign}${(abs / 60).toFixed(1)}m`;
  return `${sign}${(abs / 3600).toFixed(2)}h`;
}

/**
 * 构建统一去重键：交易所 + 合约 + 周期 + 版本 + 类型 + 标注时间 + 首次可见时间
 */
export function buildWave0822DedupKey(rec) {
  const ex = normUpper(rec.exchange);
  const sym = normUpper(rec.symbol);
  const iv = rec.interval;
  const ver = normStr(rec.version || WAVE_0822_VERSION);
  const kind = normStr(rec.kind).toLowerCase();
  const bt = rec.barTime;
  const fsKey = Number.isFinite(rec.firstSeenAt) ? String(rec.firstSeenAt) : 'unknown';
  return `${ex}|${sym}|${iv}|${ver}|${kind}|${bt}|${fsKey}`;
}

/**
 * 归一化单条事件为统一数据模型（历史导入 / 本地测试追加 / GET /api/tv-events 共用）
 */
export function normalizeWave0822Record(raw, defaults = {}) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'invalid_object', missingFields: ['object'] };
  }
  const exchange = normUpper(raw.exchange ?? defaults.exchange);
  const symbol = normUpper(raw.symbol ?? raw.contract ?? defaults.symbol);
  const interval = normalizeIntervalMin(raw.interval ?? raw.tf ?? defaults.interval);
  const version = normStr(raw.version ?? defaults.version ?? WAVE_0822_VERSION) || WAVE_0822_VERSION;
  const kind = normStr(raw.kind ?? raw.type ?? defaults.kind).toLowerCase();
  const direction = normalizeDirection(raw.direction ?? raw.side ?? 'unknown');
  const origin = normStr(raw.origin ?? defaults.origin ?? 'local_append') || 'local_append';
  const sourceLabel = normStr(raw.sourceLabel ?? raw.source ?? defaults.sourceLabel ?? origin);

  const missingFields = [];
  if (!exchange) missingFields.push('exchange');
  if (!symbol) missingFields.push('symbol');
  if (!interval) missingFields.push('interval');
  if (!VALID_EVENT_KINDS.includes(kind)) missingFields.push(`kind(${kind || 'missing'})`);
  if (version !== WAVE_0822_VERSION) missingFields.push(`version(${version})`);

  const barParsed = parseUnixSecStrict(raw.barTime ?? raw.bar_time ?? raw.time);
  if (!barParsed.ok) missingFields.push(`barTime(${barParsed.reason})`);

  if (missingFields.length) {
    return { ok: false, reason: 'invalid_or_missing_fields', missingFields, raw };
  }

  const tfSec = interval * 60;
  const barTime = barParsed.sec;
  if (barTime % tfSec !== 0) {
    return { ok: false, reason: 'misaligned_bar_time', missingFields: [`barTime(未对齐${interval}m)`], raw };
  }
  const barCloseTs = barTime + tfSec;

  // firstSeenAt 允许在历史静态 CSV 导入时缺失，但必须严格标为 unknown_static_history 且禁止进入因果回放
  let firstSeenAt = null;
  let firstSeenReason = null;
  if (raw.firstSeenAt !== undefined && raw.firstSeenAt !== null && raw.firstSeenAt !== '') {
    const fsParsed = parseUnixSecStrict(raw.firstSeenAt);
    if (!fsParsed.ok) {
      return { ok: false, reason: 'invalid_first_seen_at', missingFields: [`firstSeenAt(${fsParsed.reason})`], raw };
    }
    firstSeenAt = fsParsed.sec;
  } else {
    firstSeenReason = 'unknown_first_seen_at';
  }

  let receivedAt = null;
  if (raw.receivedAt !== undefined && raw.receivedAt !== null && raw.receivedAt !== '') {
    const rcParsed = parseUnixSecStrict(raw.receivedAt);
    if (!rcParsed.ok) {
      return { ok: false, reason: 'invalid_received_at', missingFields: [`receivedAt(${rcParsed.reason})`], raw };
    }
    receivedAt = rcParsed.sec;
  }

  const value = raw.value === undefined ? null : parseFiniteNumOrNull(raw.value);
  if (raw.value !== undefined && raw.value !== null && raw.value !== '' && value === null) {
    return { ok: false, reason: 'invalid_value', missingFields: ['value(需为数值或null)'], raw };
  }

  const fields = raw.fields && typeof raw.fields === 'object'
    ? {
        divergenceLine: parseFiniteNumOrNull(raw.fields.divergenceLine),
        overbought: parseFiniteNumOrNull(raw.fields.overbought),
        oversold: parseFiniteNumOrNull(raw.fields.oversold),
        overbought2: parseFiniteNumOrNull(raw.fields.overbought2),
        oversold2: parseFiniteNumOrNull(raw.fields.oversold2),
        plot1: parseFiniteNumOrNull(raw.fields.plot1),
        plot2: parseFiniteNumOrNull(raw.fields.plot2),
      }
    : (kind === 'sample'
      ? {
          divergenceLine: value,
          overbought: null,
          oversold: null,
          overbought2: null,
          oversold2: null,
          plot1: null,
          plot2: null,
        }
      : null);

  const causalEligible = Number.isFinite(firstSeenAt);
  const earliestUsableAt = causalEligible ? Math.max(barCloseTs, firstSeenAt) : null;
  const delaySec = causalEligible ? firstSeenAt - barCloseTs : null;

  const rec = {
    version: WAVE_0822_VERSION,
    exchange,
    symbol,
    baseSymbol: extractBaseSymbol(symbol),
    interval,
    kind,
    direction,
    barTime,
    barCloseTs,
    firstSeenAt,
    receivedAt,
    firstSeenStatus: causalEligible ? 'known' : 'unknown_static_history',
    firstSeenReason,
    causalEligible,
    earliestUsableAt,
    delaySec,
    value,
    fields,
    origin,
    sourceLabel,
    rawLabel: normStr(raw.rawLabel ?? raw.note ?? '') || null,
  };
  rec.dedupKey = buildWave0822DedupKey(rec);
  return { ok: true, record: rec };
}

/**
 * 统一合并与去重（历史导入、本地测试追加、/api/tv-events 增量共用同一去重逻辑）
 */
export function mergeWave0822Records(existing = [], incoming = []) {
  const byKey = new Map();
  for (const r of existing || []) {
    if (r?.dedupKey) byKey.set(r.dedupKey, r);
  }
  let added = 0;
  let duplicates = 0;
  for (const r of incoming || []) {
    if (!r?.dedupKey) continue;
    if (byKey.has(r.dedupKey)) {
      duplicates += 1;
      continue;
    }
    byKey.set(r.dedupKey, r);
    added += 1;
  }
  const records = [...byKey.values()].sort(
    (a, b) => a.barTime - b.barTime
      || a.kind.localeCompare(b.kind)
      || (a.firstSeenAt ?? -1) - (b.firstSeenAt ?? -1)
      || a.dedupKey.localeCompare(b.dedupKey)
  );
  return { records, added, duplicates };
}

/**
 * 健壮的 CSV 行切分（支持引号转义，保留列位置以正确区分两个同名 Plot 列）
 */
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function isTruthyRawFlag(raw) {
  const s = normStr(String(raw ?? '')).toLowerCase();
  if (!s) return false;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off' || s === 'nan' || s === 'null' || s === 'none' || s === '-') {
    return false;
  }
  return true;
}

/**
 * 解析 TradingView 导出的「波段过滤器 0822」CSV。
 * 按列下标精确映射：
 * - time
 * - 背离线
 * - 超买区域 / 超卖区域
 * - 二级超买 / 二级超卖
 * - 两个同名 Plot（按出现顺序映射为 plot1 / plot2，绝不互相覆盖）
 * - 独立原始事件列（可选）：波动预警 / 顶底背离 / 背离方向 / firstSeenAt / receivedAt
 *   严禁用超买/超卖或 Plot 数值反推波动预警或顶底背离！
 */
export function parseWave0822Csv(csvText, meta = {}) {
  const exchange = normUpper(meta.exchange);
  const symbol = normUpper(meta.symbol);
  const interval = normalizeIntervalMin(meta.interval);
  const sourceLabel = normStr(meta.sourceLabel || '本地 CSV 历史导入');

  if (!exchange || !symbol || !interval) {
    return {
      ok: false,
      error: 'CSV 导入必须明确指定交易所（exchange）、合约（symbol）与周期（interval 分钟数），不可留空或猜测。',
      records: [],
      rejected: [],
      duplicates: 0,
      headerMap: null,
    };
  }

  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: 'CSV 至少需要包含表头与 1 行数据。', records: [], rejected: [], duplicates: 0, headerMap: null };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const headersLower = headers.map((h) => h.toLowerCase());

  const findExactOrAlias = (aliases) => {
    for (let i = 0; i < headers.length; i += 1) {
      if (aliases.includes(headers[i]) || aliases.includes(headersLower[i])) return i;
    }
    return -1;
  };

  // 查找全部名为 "Plot"（或 plot1 / plot2）的列下标，严格区分两个同名 Plot
  const plotIndices = [];
  for (let i = 0; i < headers.length; i += 1) {
    if (headersLower[i] === 'plot' || headersLower[i] === 'plot1' || headersLower[i] === 'plot2' || headersLower[i] === 'plot 1' || headersLower[i] === 'plot 2') {
      plotIndices.push(i);
    }
  }

  const colMap = {
    time: findExactOrAlias(['time', 'timestamp', 'bartime', 'bar_time', '时间']),
    divergenceLine: findExactOrAlias(['背离线', 'divergenceline', 'divergence_line']),
    overbought: findExactOrAlias(['超买区域', 'overbought', '超买']),
    oversold: findExactOrAlias(['超卖区域', 'oversold', '超卖']),
    overbought2: findExactOrAlias(['二级超买', '二级超买区域', 'overbought2', 'secondary_overbought']),
    oversold2: findExactOrAlias(['二级超卖', '二级超卖区域', 'oversold2', 'secondary_oversold']),
    plot1: plotIndices[0] ?? -1,
    plot2: plotIndices[1] ?? -1,
    // 独立原始事件字段（仅在 CSV 显式提供原始事件列时读取，严禁从阈值推断）
    volatilityEvent: findExactOrAlias(['波动预警', '波动预警事件', 'volatility', 'volatility_event', 'vol_warning']),
    divergenceEvent: findExactOrAlias(['顶底背离', '背离事件', '背离标记', 'divergence', 'divergence_event']),
    divergenceDir: findExactOrAlias(['背离方向', '顶底方向', 'divergence_direction', 'direction']),
    firstSeenAt: findExactOrAlias(['firstseenat', 'first_seen_at', '首次可见时间']),
    receivedAt: findExactOrAlias(['receivedat', 'received_at', '接收时间']),
    exchangeCol: findExactOrAlias(['exchange', '交易所']),
    symbolCol: findExactOrAlias(['symbol', 'contract', '合约', '标的']),
    intervalCol: findExactOrAlias(['interval', 'tf', '周期']),
  };

  if (colMap.time < 0) {
    return {
      ok: false,
      error: `CSV 缺少必需的 time 列（检测到表头：${headers.join(', ')}）`,
      records: [],
      rejected: [],
      duplicates: 0,
      headerMap: colMap,
    };
  }

  const rawRecords = [];
  const rejected = [];

  for (let rowIdx = 1; rowIdx < lines.length; rowIdx += 1) {
    const cols = splitCsvLine(lines[rowIdx]);
    const rowNo = rowIdx + 1;
    const rawTime = cols[colMap.time];
    const rowEx = colMap.exchangeCol >= 0 && cols[colMap.exchangeCol] ? normUpper(cols[colMap.exchangeCol]) : exchange;
    const rowSym = colMap.symbolCol >= 0 && cols[colMap.symbolCol] ? normUpper(cols[colMap.symbolCol]) : symbol;
    const rowIv = colMap.intervalCol >= 0 && cols[colMap.intervalCol] ? normalizeIntervalMin(cols[colMap.intervalCol]) : interval;

    const rawFirstSeen = colMap.firstSeenAt >= 0 ? cols[colMap.firstSeenAt] : '';
    const rawReceived = colMap.receivedAt >= 0 ? cols[colMap.receivedAt] : '';

    const divergenceLine = colMap.divergenceLine >= 0 ? parseFiniteNumOrNull(cols[colMap.divergenceLine]) : null;
    const overbought = colMap.overbought >= 0 ? parseFiniteNumOrNull(cols[colMap.overbought]) : null;
    const oversold = colMap.oversold >= 0 ? parseFiniteNumOrNull(cols[colMap.oversold]) : null;
    const overbought2 = colMap.overbought2 >= 0 ? parseFiniteNumOrNull(cols[colMap.overbought2]) : null;
    const oversold2 = colMap.oversold2 >= 0 ? parseFiniteNumOrNull(cols[colMap.oversold2]) : null;
    const plot1 = colMap.plot1 >= 0 ? parseFiniteNumOrNull(cols[colMap.plot1]) : null;
    const plot2 = colMap.plot2 >= 0 ? parseFiniteNumOrNull(cols[colMap.plot2]) : null;

    const sampleRes = normalizeWave0822Record({
      exchange: rowEx,
      symbol: rowSym,
      interval: rowIv,
      version: WAVE_0822_VERSION,
      kind: 'sample',
      direction: 'unknown',
      barTime: rawTime,
      firstSeenAt: rawFirstSeen || null,
      receivedAt: rawReceived || null,
      value: divergenceLine,
      fields: {
        divergenceLine,
        overbought,
        oversold,
        overbought2,
        oversold2,
        plot1,
        plot2,
      },
      origin: 'local_csv',
      sourceLabel,
    });

    if (!sampleRes.ok) {
      rejected.push({ rowNo, reason: sampleRes.reason, missingFields: sampleRes.missingFields });
      continue;
    }
    rawRecords.push(sampleRes.record);

    // 独立原始事件 1：波动预警（仅来自原始列，严禁从阈值猜）
    if (colMap.volatilityEvent >= 0 && isTruthyRawFlag(cols[colMap.volatilityEvent])) {
      const volRaw = cols[colMap.volatilityEvent];
      const volVal = parseFiniteNumOrNull(volRaw);
      const volRes = normalizeWave0822Record({
        exchange: rowEx,
        symbol: rowSym,
        interval: rowIv,
        version: WAVE_0822_VERSION,
        kind: 'volatility',
        direction: 'unknown',
        barTime: rawTime,
        firstSeenAt: rawFirstSeen || null,
        receivedAt: rawReceived || null,
        value: volVal,
        rawLabel: volRaw,
        origin: 'local_csv',
        sourceLabel,
      });
      if (volRes.ok) rawRecords.push(volRes.record);
    }

    // 独立原始事件 2：顶底背离（仅来自原始列，方向未知一律标 unknown -> 中性，严禁用超买/超卖猜背离）
    if (colMap.divergenceEvent >= 0 && isTruthyRawFlag(cols[colMap.divergenceEvent])) {
      const divRaw = cols[colMap.divergenceEvent];
      const dirRaw = colMap.divergenceDir >= 0 ? cols[colMap.divergenceDir] : divRaw;
      const dir = normalizeDirection(dirRaw);
      const divVal = parseFiniteNumOrNull(divRaw);
      const divRes = normalizeWave0822Record({
        exchange: rowEx,
        symbol: rowSym,
        interval: rowIv,
        version: WAVE_0822_VERSION,
        kind: 'divergence',
        direction: dir,
        barTime: rawTime,
        firstSeenAt: rawFirstSeen || null,
        receivedAt: rawReceived || null,
        value: divVal,
        rawLabel: divRaw,
        origin: 'local_csv',
        sourceLabel,
      });
      if (divRes.ok) rawRecords.push(divRes.record);
    }
  }

  const merged = mergeWave0822Records([], rawRecords);
  const unknownFirstSeenCount = merged.records.filter((r) => !r.causalEligible).length;

  return {
    ok: true,
    error: null,
    records: merged.records,
    added: merged.added,
    duplicates: merged.duplicates,
    rejected,
    unknownFirstSeenCount,
    headerMap: {
      headers,
      ...colMap,
      plotColumnsCount: plotIndices.length,
    },
  };
}

/**
 * 解析 JSON 事件输入（支持 { events: [...] }、数组 [...] 或单个事件对象）
 * 与 GET /api/tv-events 响应结构 100% 一致
 */
export function parseWave0822JsonEvents(rawInput, defaults = {}) {
  let list = [];
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return { ok: false, error: 'JSON 内容为空', records: [], rejected: [], duplicates: 0 };
    try {
      const parsed = JSON.parse(trimmed);
      list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : [parsed]);
    } catch (e) {
      return { ok: false, error: `JSON 解析失败：${e.message}`, records: [], rejected: [], duplicates: 0 };
    }
  } else if (Array.isArray(rawInput)) {
    list = rawInput;
  } else if (rawInput && typeof rawInput === 'object') {
    list = Array.isArray(rawInput.events) ? rawInput.events : [rawInput];
  } else {
    return { ok: false, error: '无效的事件输入格式', records: [], rejected: [], duplicates: 0 };
  }

  const valid = [];
  const rejected = [];
  list.forEach((item, idx) => {
    const res = normalizeWave0822Record(item, defaults);
    if (res.ok) valid.push(res.record);
    else rejected.push({ index: idx, reason: res.reason, missingFields: res.missingFields });
  });

  const merged = mergeWave0822Records([], valid);
  return {
    ok: true,
    error: null,
    records: merged.records,
    added: merged.added,
    duplicates: merged.duplicates,
    rejected,
  };
}

/**
 * 按当前图表上下文（chartSymbol, exchange, symbol, intervalMin）严格过滤并隔离不匹配记录。
 * 规则：标的、来源（交易所）、周期必须全部一致；不一致的记录隔离报告，绝不画到当前图表。
 */
export function filterWave0822ByContext(records = [], context = {}) {
  const chartBase = extractBaseSymbol(context.chartSymbol);
  const targetExchange = normUpper(context.exchange);
  const targetSymbol = normUpper(context.symbol);
  const targetInterval = normalizeIntervalMin(context.interval);

  const matched = [];
  const mismatched = [];

  for (const r of records || []) {
    const reasons = [];
    if (chartBase && r.baseSymbol !== chartBase) reasons.push(`标的(${r.baseSymbol}!=${chartBase})`);
    if (targetExchange && r.exchange !== targetExchange) reasons.push(`来源(${r.exchange}!=${targetExchange})`);
    if (targetSymbol && r.symbol !== targetSymbol) reasons.push(`合约(${r.symbol}!=${targetSymbol})`);
    if (targetInterval && r.interval !== targetInterval) reasons.push(`周期(${r.interval}m!=${targetInterval}m)`);
    if (reasons.length) {
      mismatched.push({ record: r, reasons });
    } else {
      matched.push(r);
    }
  }
  return { matched, mismatched };
}

/**
 * 构建副图渲染序列（支持静态历史图 vs 严格因果视图）
 * - static_history：渲染所有匹配当前上下文的记录，但对 unknown_static_history 显式计数与标记
 * - causal_only：严禁 unknown_static_history 进入，且严格按 earliestUsableAt <= asOf 裁剪
 */
export function buildWave0822SubchartModel(allRecords = [], context = {}, options = {}) {
  const mode = options.mode === 'causal_only' ? 'causal_only' : 'static_history';
  const asOf = Number.isFinite(options.asOf) ? options.asOf : Infinity;
  const { matched, mismatched } = filterWave0822ByContext(allRecords, context);

  const excludedUnknownFirstSeen = [];
  const excludedAfterAsOf = [];
  const visible = [];

  for (const r of matched) {
    if (mode === 'causal_only') {
      if (!r.causalEligible) {
        excludedUnknownFirstSeen.push(r);
        continue;
      }
      if (r.earliestUsableAt > asOf) {
        excludedAfterAsOf.push(r);
        continue;
      }
    }
    visible.push(r);
  }

  // 按 barTime 聚合同一根 K 线上的样本、极值、波动预警与顶底背离事件
  const byBar = new Map();
  const ensureBar = (barTime) => {
    if (!byBar.has(barTime)) {
      byBar.set(barTime, {
        barTime,
        divergenceLine: null,
        overbought: null,
        oversold: null,
        overbought2: null,
        oversold2: null,
        plot1: null,
        plot2: null,
        extremeEvents: [],
        volatilityEvents: [],
        divergenceEvents: [],
        hasUnknownFirstSeen: false,
        latestFirstSeenAt: null,
        latestReceivedAt: null,
        origins: new Set(),
      });
    }
    return byBar.get(barTime);
  };

  for (const r of visible) {
    const slot = ensureBar(r.barTime);
    slot.origins.add(r.origin);
    if (!r.causalEligible) slot.hasUnknownFirstSeen = true;
    if (Number.isFinite(r.firstSeenAt)) {
      slot.latestFirstSeenAt = slot.latestFirstSeenAt == null ? r.firstSeenAt : Math.max(slot.latestFirstSeenAt, r.firstSeenAt);
    }
    if (Number.isFinite(r.receivedAt)) {
      slot.latestReceivedAt = slot.latestReceivedAt == null ? r.receivedAt : Math.max(slot.latestReceivedAt, r.receivedAt);
    }

    if (r.kind === 'sample') {
      const f = r.fields || {};
      if (f.divergenceLine != null) slot.divergenceLine = f.divergenceLine;
      else if (r.value != null) slot.divergenceLine = r.value;
      if (f.overbought != null) slot.overbought = f.overbought;
      if (f.oversold != null) slot.oversold = f.oversold;
      if (f.overbought2 != null) slot.overbought2 = f.overbought2;
      if (f.oversold2 != null) slot.oversold2 = f.oversold2;
      if (f.plot1 != null) slot.plot1 = f.plot1;
      if (f.plot2 != null) slot.plot2 = f.plot2;
    } else if (r.kind === 'extreme') {
      slot.extremeEvents.push(r);
      if (r.value != null) {
        if (r.value >= 0 && slot.plot1 == null) slot.plot1 = r.value;
        else if (r.value < 0 && slot.plot2 == null) slot.plot2 = r.value;
      }
    } else if (r.kind === 'volatility') {
      slot.volatilityEvents.push(r);
    } else if (r.kind === 'divergence') {
      slot.divergenceEvents.push(r);
    }
  }

  const points = [...byBar.values()]
    .sort((a, b) => a.barTime - b.barTime)
    .map((slot) => ({ ...slot, origins: [...slot.origins] }));

  const unknownStaticCount = visible.filter((r) => !r.causalEligible).length;
  const causalKnownCount = visible.filter((r) => r.causalEligible).length;
  const volatilityCount = visible.filter((r) => r.kind === 'volatility').length;
  const divergenceCount = visible.filter((r) => r.kind === 'divergence').length;
  const extremeCount = visible.filter((r) => r.kind === 'extreme').length;

  return {
    mode,
    points,
    visibleRecords: visible,
    mismatched,
    excludedUnknownFirstSeen,
    excludedAfterAsOf,
    stats: {
      totalMatched: matched.length,
      visibleCount: visible.length,
      barCount: points.length,
      mismatchedCount: mismatched.length,
      unknownStaticCount,
      causalKnownCount,
      volatilityCount,
      divergenceCount,
      extremeCount,
    },
  };
}

/**
 * 构建同源只读 GET /api/tv-events URL（周期严格使用分钟数字）
 */
export function buildTvEventsApiUrl({ symbol, interval, exchange }) {
  const sym = normUpper(symbol);
  const ex = normUpper(exchange);
  const ivMin = normalizeIntervalMin(interval);
  if (!sym || !ex || !ivMin) {
    return { ok: false, url: null, reason: 'symbol、exchange、interval（分钟数）均不能为空' };
  }
  const qs = new URLSearchParams({
    symbol: sym,
    interval: String(ivMin),
    exchange: ex,
  });
  return { ok: true, url: `/api/tv-events?${qs.toString()}`, reason: null };
}

/**
 * 读取现有页面私密认证 Bearer 凭证（绝不硬编码任何密码）
 */
export function readExistingPageBearerToken() {
  if (typeof window === 'undefined') return '';
  try {
    return String(window.localStorage?.getItem(EXISTING_PAGE_AUTH_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

/**
 * 手动启用后的同源只读 GET /api/tv-events 请求客户端。
 * - 使用现有页面私密认证 Bearer，绝不硬编码凭证
 * - 无权限、未配置或不可达时返回明确「未连接」状态，绝不报错崩页
 * - 返回事件直接经过同一份 normalizeWave0822Record 与去重逻辑
 */
export async function fetchTvEventsReadOnly({
  symbol,
  interval,
  exchange,
  token,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  signal = undefined,
}) {
  const built = buildTvEventsApiUrl({ symbol, interval, exchange });
  if (!built.ok) {
    return {
      ok: false,
      connected: false,
      statusLabel: '未连接',
      reason: built.reason,
      httpStatus: null,
      url: null,
      records: [],
      rejected: [],
      duplicates: 0,
    };
  }
  const bearer = normStr(token);
  if (!bearer) {
    return {
      ok: false,
      connected: false,
      statusLabel: '未连接',
      reason: '未检测到页面私密认证凭证（请先通过页面正常登录）',
      httpStatus: 401,
      url: built.url,
      records: [],
      rejected: [],
      duplicates: 0,
    };
  }
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      connected: false,
      statusLabel: '未连接',
      reason: '当前运行环境不支持 fetch',
      httpStatus: null,
      url: built.url,
      records: [],
      rejected: [],
      duplicates: 0,
    };
  }

  try {
    const res = await fetchImpl(built.url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      cache: 'no-store',
      signal,
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        connected: false,
        statusLabel: '未连接',
        reason: `无权限（HTTP ${res.status}，请确认页面认证密码）`,
        httpStatus: res.status,
        url: built.url,
        records: [],
        rejected: [],
        duplicates: 0,
      };
    }
    if (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 503) {
      return {
        ok: false,
        connected: false,
        statusLabel: '未连接',
        reason: `服务端接收口尚未配置（HTTP ${res.status}）`,
        httpStatus: res.status,
        url: built.url,
        records: [],
        rejected: [],
        duplicates: 0,
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        connected: false,
        statusLabel: '未连接',
        reason: `接口异常（HTTP ${res.status}）`,
        httpStatus: res.status,
        url: built.url,
        records: [],
        rejected: [],
        duplicates: 0,
      };
    }

    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (ct && !ct.includes('application/json') && !ct.includes('+json')) {
      return {
        ok: false,
        connected: false,
        statusLabel: '未连接',
        reason: '服务端尚未返回 JSON（接口未配置或被回退至静态页）',
        httpStatus: res.status,
        url: built.url,
        records: [],
        rejected: [],
        duplicates: 0,
      };
    }

    const payload = await res.json();
    if (!payload || !Array.isArray(payload.events)) {
      return {
        ok: false,
        connected: false,
        statusLabel: '未连接',
        reason: '响应缺少 events 数组',
        httpStatus: res.status,
        url: built.url,
        records: [],
        rejected: [],
        duplicates: 0,
      };
    }

    const parsed = parseWave0822JsonEvents(payload.events, {
      origin: 'api_tv_events',
      sourceLabel: '同源只读 /api/tv-events',
    });

    return {
      ok: true,
      connected: true,
      statusLabel: '已连接（只读增量）',
      reason: null,
      httpStatus: res.status,
      url: built.url,
      records: parsed.records,
      rejected: parsed.rejected,
      duplicates: parsed.duplicates,
    };
  } catch (err) {
    return {
      ok: false,
      connected: false,
      statusLabel: '未连接',
      reason: err?.name === 'AbortError' ? '请求已取消' : `请求不可达（${err?.message || '网络错误'}）`,
      httpStatus: null,
      url: built.url,
      records: [],
      rejected: [],
      duplicates: 0,
    };
  }
}

/**
 * 生成对齐当前图表可见 K 线的合成测试 CSV（仅用于 UI 渲染与去重自测，明确标注非真实/非私有数据）
 */
export function buildSynthetic0822CsvForCandles(candles = [], { exchange = 'BINANCE', symbol = 'BTCUSDT.P', interval = 15 } = {}) {
  const slice = (candles || []).slice(-60);
  if (!slice.length) return '';
  const tfSec = (normalizeIntervalMin(interval) || 15) * 60;
  const header = 'time,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot,波动预警,顶底背离,背离方向';
  const rows = [header];
  slice.forEach((c, idx) => {
    const bt = Math.floor(Number(c.time) / tfSec) * tfSec;
    const wave = Math.round(Math.sin(idx * 0.34) * 44 * 10) / 10;
    const p1 = wave >= 35 ? Number(wave.toFixed(1)) : '';
    const p2 = wave <= -35 ? Number(wave.toFixed(1)) : '';
    const volWarn = (idx >= 18 && idx <= 22) ? '1' : '';
    let divFlag = '';
    let divDir = '';
    if (idx === 14) { divFlag = '1'; divDir = 'short'; }
    else if (idx === 33) { divFlag = '1'; divDir = 'long'; }
    else if (idx === 47) { divFlag = '1'; divDir = 'unknown'; } // 演示方向未知 -> 中性
    rows.push(`${bt},${wave},35,-35,45,-45,${p1},${p2},${volWarn},${divFlag},${divDir}`);
  });
  return rows.join('\n');
}
