/**
 * QUANT-04 第一阶段：「波段过滤器 0822 只读副图」统一数据模型、解析器、去重/修正管理、
 * 逐周期来源与市场类型核验、因果/实时双时钟裁剪及只读增量客户端
 *
 * 严格边界：
 * - 纯本机私有只读展示，绝不接入开单、自动决策、评分、回测或生产写入
 * - 绝不声称复刻任何私有算法；波动预警阴影与顶底背离文字必须严格来自独立原始事件字段，
 *   方向未知一律显示中性，严禁用超买/超卖阈值猜测或推断背离/预警
 * - 未知首次可见时间（firstSeenAt === null）仅允许展示在历史静态图并明确标注，严禁进入因果回放
 * - 严格核对当前周期实际交易所、完整合约、市场类型（spot/perp）与周期；无法确认或不一致时停止叠加
 * - 主图复盘期间强制按复盘时点因果过滤；实时因果模式独立校验 K 线收盘时刻与实时可见时钟
 * - 区分完全重复与内容修正：保留旧值与修正可见时间，确保修正前复盘结果不变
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
  return s
    .replace(/\.P$/i, '')
    .replace(/[-/]?(PERP|SWAP)$/i, '')
    .replace(/[-/]?(USDT|USDC|USD)$/i, '')
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * 解析合约字符串为标准化 { raw, base, quote, normalizedPair, marketType }
 * 严格区分永续（.P / -SWAP / -PERP / PERP）与现货（无永续后缀）：绝不把现货误判为永续！
 */
export function parseContractSpec(symbolStr, explicitMarketType = '') {
  const raw = normUpper(symbolStr);
  const expMt = normStr(explicitMarketType).toLowerCase();
  if (!raw) {
    return { raw: '', base: '', quote: '', normalizedPair: '', marketType: 'unknown' };
  }
  let marketType = expMt === 'perp' || expMt === 'spot' ? expMt : '';
  let core = raw;
  if (/\.P$/i.test(core)) {
    if (!marketType) marketType = 'perp';
    core = core.slice(0, -2);
  } else if (/[-_/](SWAP|PERP)$/i.test(core)) {
    if (!marketType) marketType = 'perp';
    core = core.replace(/[-_/](SWAP|PERP)$/i, '');
  } else if (/(?:USDT|USDC|USD)PERP$/i.test(core)) {
    if (!marketType) marketType = 'perp';
    core = core.replace(/PERP$/i, '');
  } else if (!marketType) {
    marketType = 'spot';
  }

  const compact = core.replace(/[-_/]/g, '');
  let base = compact;
  let quote = '';
  for (const q of ['USDT', 'USDC', 'BUSD', 'USD']) {
    if (compact.endsWith(q) && compact.length > q.length) {
      base = compact.slice(0, -q.length);
      quote = q;
      break;
    }
  }
  const normalizedPair = quote ? `${base}${quote}` : base;
  return { raw, base, quote, normalizedPair, marketType };
}

export function defaultTvSymbolForChart(chartSymbol, marketType = 'perp') {
  const base = extractBaseSymbol(chartSymbol || 'BTC') || 'BTC';
  return marketType === 'spot' ? `${base}USDT` : `${base}USDT.P`;
}

export function inferExchangeFromChartSource(sourceStr) {
  const s = normUpper(sourceStr || '');
  if (!s) return '';
  if (s.includes('BINANCE')) return 'BINANCE';
  if (s.includes('OKX')) return 'OKX';
  if (s.includes('HYPERLIQUID')) return 'HYPERLIQUID';
  return '';
}

/**
 * 解析主图单周期 source 描述字符串为精确 { exchange, contract, normalizedPair, marketType }
 * 严格区分 Binance 现货回退 (`Binance (BTCUSDT)` -> spot) 与 OKX 永续 (`OKX Swap (BTC-USDT-SWAP)` -> perp)
 */
export function parseChartSourceString(sourceStr) {
  const raw = normStr(sourceStr);
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const parenMatch = raw.match(/\(([^)]+)\)/);
  const rawContract = parenMatch ? normUpper(parenMatch[1]) : '';

  let exchange = '';
  let marketType = 'unknown';

  if (upper.includes('OKX')) {
    exchange = 'OKX';
    if (upper.includes('SWAP') || rawContract.includes('SWAP') || rawContract.includes('PERP') || rawContract.endsWith('.P')) {
      marketType = 'perp';
    } else if (upper.includes('SPOT') || (rawContract && !rawContract.includes('SWAP'))) {
      marketType = 'spot';
    }
  } else if (upper.includes('HYPERLIQUID')) {
    exchange = 'HYPERLIQUID';
    marketType = 'perp';
  } else if (upper.includes('BINANCE')) {
    exchange = 'BINANCE';
    // 注意：/api/data.js 与直连回退均调用 data-api.binance.vision/api/v3/klines（现货接口），
    // 只有显式标明 UM / FUTURES / PERP / .P 时才认永续，严禁把现货回退当永续！
    if (
      upper.includes('UM')
      || upper.includes('FUTURES')
      || upper.includes('PERP')
      || upper.includes('SWAP')
      || rawContract.endsWith('.P')
    ) {
      marketType = 'perp';
    } else if (rawContract) {
      marketType = 'spot';
    }
  }

  if (!exchange || !rawContract || marketType === 'unknown') {
    return {
      parsed: false,
      exchange: exchange || null,
      contract: rawContract || null,
      normalizedPair: null,
      marketType: 'unknown',
      rawSource: raw,
    };
  }

  let normalizedContract = rawContract;
  if (exchange === 'HYPERLIQUID' && !/(USDT|USDC|USD)/i.test(rawContract)) {
    // Hyperliquid candleSnapshot 返回单币名（如 BTC），其永续为 USD/USDC 计价，不能静默伪装成 BTCUSDT.P
    normalizedContract = `${rawContract}-USD-PERP`;
  }
  const spec = parseContractSpec(normalizedContract, marketType);
  return {
    parsed: true,
    exchange,
    contract: rawContract,
    normalizedPair: spec.normalizedPair,
    base: spec.base,
    quote: spec.quote,
    marketType,
    rawSource: raw,
  };
}

/**
 * 核验当前主图周期的实际来源（交易所 + 完整合约 + 市场类型 + 周期）。
 * 严禁用多周期汇总 source 猜测当前周期的来源：必须具备当前周期的 sourceByTf[timeframe]，
 * 或本次载荷本身仅包含唯一一个周期（单周期拉取）。
 */
export function resolveActiveChartProvenance(payload, timeframe, chartSymbol = '') {
  const interval = normalizeIntervalMin(timeframe);
  const tfKey = INTERVAL_MIN_TO_TF[interval] || String(timeframe || '').toLowerCase();
  const baseChart = extractBaseSymbol(chartSymbol || payload?.symbol || '');

  if (!payload || !interval) {
    return {
      verified: false,
      exchange: null,
      contract: null,
      normalizedPair: null,
      marketType: 'unknown',
      interval: interval || null,
      reason: '主图 K 线尚未就绪，无法确认当前周期来源与合约',
      label: '来源未确认',
    };
  }

  const tfSource = payload.sourceByTf?.[tfKey] || null;
  const loadedTfs = Object.keys(payload.timeframes || {}).filter((k) => Array.isArray(payload.timeframes[k]) && payload.timeframes[k].length > 0);
  const singleTfFallback = !tfSource && loadedTfs.length === 1 && loadedTfs[0] === tfKey ? payload.source : null;
  const resolvedRawSource = tfSource || singleTfFallback;

  if (!resolvedRawSource) {
    return {
      verified: false,
      exchange: null,
      contract: null,
      normalizedPair: null,
      marketType: 'unknown',
      interval,
      rawSource: payload.source || null,
      reason: `主图载荷仅含汇总来源（${payload.source || '未知'}），缺少 ${tfKey} 逐周期来源字段（sourceByTf），无法确认当前周期实际交易所与市场类型，已停止叠加`,
      label: `来源无法确认（缺 ${tfKey} 逐周期来源）`,
    };
  }

  const parsed = parseChartSourceString(resolvedRawSource);
  if (!parsed || !parsed.parsed) {
    return {
      verified: false,
      exchange: parsed?.exchange || null,
      contract: parsed?.contract || null,
      normalizedPair: null,
      marketType: 'unknown',
      interval,
      rawSource: resolvedRawSource,
      reason: `无法解析当前 ${tfKey} 主图来源「${resolvedRawSource}」的交易所、完整合约或市场类型，已停止叠加`,
      label: '来源无法解析',
    };
  }

  if (baseChart && parsed.base && parsed.base !== baseChart) {
    return {
      verified: false,
      exchange: parsed.exchange,
      contract: parsed.contract,
      normalizedPair: parsed.normalizedPair,
      marketType: parsed.marketType,
      interval,
      rawSource: resolvedRawSource,
      reason: `主图来源合约 ${parsed.contract} 与当前标的 ${baseChart} 不一致，已停止叠加`,
      label: '主图标的异常',
    };
  }

  const mtText = parsed.marketType === 'perp' ? '永续' : '现货';
  return {
    verified: true,
    exchange: parsed.exchange,
    contract: parsed.contract,
    normalizedPair: parsed.normalizedPair,
    base: parsed.base,
    quote: parsed.quote,
    marketType: parsed.marketType,
    interval,
    rawSource: resolvedRawSource,
    reason: null,
    label: `${parsed.exchange} ${mtText} (${parsed.contract}) · ${interval}m`,
  };
}

/**
 * 核对一条记录或目标上下文与当前主图已核验来源是否 4 维完全一致（交易所 + 完整合约 + 市场类型 + 周期）。
 * 仅当用户显式开启 allowCrossExchangePerp=true 且双方均为同币种永续合约（perp）与同周期时，
 * 才允许跨所时间轴只读对照（仍严格禁止现货与永续混配，且返回 crossExchangeRef=true 强制标注）。
 */
export function checkProvenanceMatch(chartProv, target, options = {}) {
  if (!chartProv || !chartProv.verified) {
    return {
      ok: false,
      crossExchangeRef: false,
      reasons: [chartProv?.reason || '当前周期主图来源无法确认'],
    };
  }
  const allowCrossEx = Boolean(options?.allowCrossExchangePerp);
  const ex = normUpper(target?.exchange);
  const iv = normalizeIntervalMin(target?.interval);
  const spec = parseContractSpec(target?.symbol || target?.contract || '', target?.marketType || '');
  const reasons = [];
  const bothPerp = chartProv.marketType === 'perp' && spec.marketType === 'perp';
  const crossExchangeRef = Boolean(allowCrossEx && bothPerp && ex && ex !== chartProv.exchange);

  if (!ex || (!crossExchangeRef && ex !== chartProv.exchange)) {
    reasons.push(`交易所不一致（主图 ${chartProv.exchange} vs 0822 ${ex || '空'}）`);
  }
  if (!spec.marketType || spec.marketType === 'unknown' || spec.marketType !== chartProv.marketType) {
    const m1 = chartProv.marketType === 'perp' ? '永续' : '现货';
    const m2 = spec.marketType === 'perp' ? '永续' : spec.marketType === 'spot' ? '现货' : '未知';
    reasons.push(`市场类型不一致（主图 ${m1} vs 0822 ${m2}）`);
  }
  if (!spec.normalizedPair || spec.normalizedPair !== chartProv.normalizedPair) {
    reasons.push(`合约不一致（主图 ${chartProv.contract} [${chartProv.normalizedPair}] vs 0822 ${spec.raw || '空'} [${spec.normalizedPair || '空'}]）`);
  }
  if (!iv || iv !== chartProv.interval) {
    reasons.push(`周期不一致（主图 ${chartProv.interval}m vs 0822 ${iv ?? '空'}m）`);
  }
  return { ok: reasons.length === 0, crossExchangeRef: reasons.length === 0 && crossExchangeRef, reasons };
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
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return { ok: false, sec: null, reason: 'ambiguous_timezone' };
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms) || ms <= 0) return { ok: false, sec: null, reason: 'invalid_iso' };
  return { ok: true, sec: Math.floor(ms / 1000), reason: null };
}

/**
 * 仅当 CSV 表头显式声明为 UTC+8（如 time_utc8 / time_utc+8 / 北京时间）时，
 * 才允许解析不带时区后缀的 YYYY-MM-DD HH:mm[:ss] 字符串并严格按 +08:00 转为 Unix 秒；
 * 普通 time 列仍强制走 parseUnixSecStrict 拒绝无时区歧义时间。
 */
export function parseUtc8DateTimeStrict(raw) {
  if (raw == null || raw === '') return { ok: false, sec: null, reason: 'missing' };
  const s = String(raw).trim();
  if (!s) return { ok: false, sec: null, reason: 'missing' };
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const [, yy, mo, dd, hh, mi, ss = '00'] = m;
    const iso = `${yy}-${mo.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mi.padStart(2, '0')}:${ss.padStart(2, '0')}+08:00`;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || ms <= 0) return { ok: false, sec: null, reason: 'invalid_utc8_datetime' };
    // 校验日期未发生月份溢出（如 2026-02-30）
    const check = new Date(ms + 8 * 3600 * 1000);
    if (
      check.getUTCFullYear() !== Number(yy)
      || check.getUTCMonth() + 1 !== Number(mo)
      || check.getUTCDate() !== Number(dd)
      || check.getUTCHours() !== Number(hh)
      || check.getUTCMinutes() !== Number(mi)
      || check.getUTCSeconds() !== Number(ss)
    ) {
      return { ok: false, sec: null, reason: 'invalid_utc8_calendar' };
    }
    return { ok: true, sec: Math.floor(ms / 1000), reason: null };
  }
  return parseUnixSecStrict(raw);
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
 * 槽位键（定位同一交易所+合约+周期+版本+类型+K线时间）
 */
export function buildWave0822SlotKey(rec) {
  const ex = normUpper(rec.exchange);
  const sym = normUpper(rec.symbol);
  const iv = rec.interval;
  const ver = normStr(rec.version || WAVE_0822_VERSION);
  const kind = normStr(rec.kind).toLowerCase();
  const bt = rec.barTime;
  return `${ex}|${sym}|${iv}|${ver}|${kind}|${bt}`;
}

/**
 * 语义内容签名（用于区分「完全重复」与「内容修正冲突」）
 */
export function buildRecordContentSignature(rec) {
  const f = rec.fields || null;
  const numStr = (v) => (Number.isFinite(v) ? String(Number(v.toFixed(8))) : 'null');
  const fieldsSig = f
    ? [
        numStr(f.divergenceLine),
        numStr(f.overbought),
        numStr(f.oversold),
        numStr(f.overbought2),
        numStr(f.oversold2),
        numStr(f.plot1),
        numStr(f.plot2),
      ].join(',')
    : 'none';
  return `${normalizeDirection(rec.direction)}|${numStr(rec.value)}|${normStr(rec.rawLabel || '')}|${fieldsSig}`;
}

/**
 * 统一基础去重键：交易所 + 合约 + 周期 + 版本 + 类型 + 标注时间 + 首次可见时间
 */
export function buildWave0822DedupKey(rec) {
  const fsKey = Number.isFinite(rec.firstSeenAt) ? String(rec.firstSeenAt) : 'unknown';
  return `${buildWave0822SlotKey(rec)}|${fsKey}`;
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
  const hasRawVersion = raw.version !== undefined && raw.version !== null && String(raw.version).trim() !== '';
  const version = hasRawVersion
    ? normStr(String(raw.version))
    : normStr(defaults.version ?? WAVE_0822_VERSION);
  const kind = normStr(raw.kind ?? raw.type ?? defaults.kind).toLowerCase();
  const direction = normalizeDirection(raw.direction ?? raw.side ?? 'unknown');
  const origin = normStr(raw.origin ?? defaults.origin ?? 'local_append') || 'local_append';
  const sourceLabel = normStr(raw.sourceLabel ?? raw.source ?? defaults.sourceLabel ?? origin);

  const missingFields = [];
  if (!exchange) missingFields.push('exchange');
  if (!symbol) missingFields.push('symbol');
  if (!interval) missingFields.push('interval');
  if (!VALID_EVENT_KINDS.includes(kind)) missingFields.push(`kind(${kind || 'missing'})`);
  if (version !== WAVE_0822_VERSION) {
    return {
      ok: false,
      reason: 'version_mismatch',
      missingFields: [`version(${version || 'missing'}!=0822)`],
      raw,
    };
  }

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

  const contractSpec = parseContractSpec(symbol, raw.marketType ?? defaults.marketType ?? '');
  const causalEligible = Number.isFinite(firstSeenAt);
  const earliestUsableAt = causalEligible ? Math.max(barCloseTs, firstSeenAt) : null;
  const delaySec = causalEligible ? firstSeenAt - barCloseTs : null;

  const rec = {
    version: WAVE_0822_VERSION,
    versionUnverified: Boolean(raw.versionUnverified ?? defaults.versionUnverified ?? false),
    exchange,
    symbol,
    baseSymbol: contractSpec.base || extractBaseSymbol(symbol),
    normalizedPair: contractSpec.normalizedPair,
    marketType: contractSpec.marketType,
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
    isRevision: false,
    revisionIndex: 0,
    revisionSeenAt: causalEligible ? firstSeenAt : (Number.isFinite(receivedAt) ? receivedAt : null),
    supersedesKey: null,
    previousValue: null,
    previousFields: null,
    previousDirection: null,
  };
  rec.slotKey = buildWave0822SlotKey(rec);
  rec.contentSig = buildRecordContentSignature(rec);
  rec.dedupKey = buildWave0822DedupKey(rec);
  rec.storageKey = `${rec.dedupKey}|rev0`;
  return { ok: true, record: rec };
}

/**
 * 统一合并、去重与修正冲突保留（历史导入、本地测试追加、/api/tv-events 增量共用）：
 * - 完全相同（同槽位 + 同首次可见时间 + 同内容签名）-> 去重计数 duplicates++
 * - 同槽位但内容不同 -> 绝不静默丢弃或覆盖旧值！保留旧记录，追加带 revisionSeenAt 的修正记录，
 *   确保修正前复盘不变、修正后可见新值并可审计旧值。
 */
export function mergeWave0822Records(existing = [], incoming = [], options = {}) {
  const nowSec = Number.isFinite(options.nowSec) ? Math.floor(options.nowSec) : Math.floor(Date.now() / 1000);
  const stored = [...(existing || [])];
  const bySlot = new Map();
  for (const r of stored) {
    if (!r) continue;
    const sk = r.slotKey || buildWave0822SlotKey(r);
    if (!bySlot.has(sk)) bySlot.set(sk, []);
    bySlot.get(sk).push(r);
  }

  let added = 0;
  let duplicates = 0;
  let revisions = 0;
  const revisionEvents = [];

  for (const rawRec of incoming || []) {
    if (!rawRec) continue;
    const r = { ...rawRec };
    const sk = r.slotKey || buildWave0822SlotKey(r);
    const sig = r.contentSig || buildRecordContentSignature(r);
    const dKey = r.dedupKey || buildWave0822DedupKey(r);
    r.slotKey = sk;
    r.contentSig = sig;
    r.dedupKey = dKey;

    const list = bySlot.get(sk) || [];
    // 1) 完全重复检查：同 dedupKey（同槽位+同首次可见时间）且内容完全一致
    const exactDup = list.some((old) => (old.dedupKey || buildWave0822DedupKey(old)) === dKey && (old.contentSig || buildRecordContentSignature(old)) === sig);
    if (exactDup) {
      duplicates += 1;
      continue;
    }

    if (!list.length) {
      const baseRec = {
        ...r,
        isRevision: false,
        revisionIndex: 0,
        revisionSeenAt: r.revisionSeenAt ?? (r.causalEligible ? r.firstSeenAt : (Number.isFinite(r.receivedAt) ? r.receivedAt : null)),
        storageKey: `${dKey}|rev0`,
      };
      stored.push(baseRec);
      bySlot.set(sk, [baseRec]);
      added += 1;
      continue;
    }

    // 2) 同槽位已存在记录：判断是同内容不同首次可见，还是内容修正冲突
    const latestPrev = list[list.length - 1];
    const prevSig = latestPrev.contentSig || buildRecordContentSignature(latestPrev);
    if (prevSig === sig) {
      // 同内容但首次可见时间不同（例如静态历史 unknown 之后又收到带真实 firstSeenAt 的因果记录）：保留并补录，不算内容修正
      const nextIdx = list.length;
      const nextRec = {
        ...r,
        isRevision: false,
        revisionIndex: nextIdx,
        revisionSeenAt: r.causalEligible ? r.firstSeenAt : (Number.isFinite(r.receivedAt) ? r.receivedAt : nowSec),
        storageKey: `${dKey}|v${nextIdx}`,
      };
      stored.push(nextRec);
      list.push(nextRec);
      added += 1;
      continue;
    }

    // 3) 内容冲突 / 修正：保留旧记录不变，新记录标为修正并记录明确可见时刻 revisionSeenAt
    const prevRevSeen = Number.isFinite(latestPrev.revisionSeenAt) ? latestPrev.revisionSeenAt : null;
    let revSeenAt = Number.isFinite(r.receivedAt)
      ? r.receivedAt
      : (Number.isFinite(r.firstSeenAt) ? r.firstSeenAt : nowSec);
    if (prevRevSeen != null && revSeenAt < prevRevSeen) {
      revSeenAt = Math.max(nowSec, prevRevSeen + 1);
    }
    const nextIdx = list.length;
    const revRec = {
      ...r,
      isRevision: true,
      revisionIndex: nextIdx,
      revisionSeenAt: revSeenAt,
      receivedAt: Number.isFinite(r.receivedAt) ? r.receivedAt : revSeenAt,
      supersedesKey: latestPrev.storageKey || latestPrev.dedupKey,
      previousValue: latestPrev.value,
      previousFields: latestPrev.fields ? { ...latestPrev.fields } : null,
      previousDirection: latestPrev.direction,
      storageKey: `${dKey}|rev${nextIdx}`,
    };
    stored.push(revRec);
    list.push(revRec);
    revisions += 1;
    revisionEvents.push({
      slotKey: sk,
      barTime: r.barTime,
      kind: r.kind,
      previousValue: latestPrev.value,
      newValue: r.value,
      previousDirection: latestPrev.direction,
      newDirection: r.direction,
      revisionSeenAt: revSeenAt,
    });
  }

  stored.sort(
    (a, b) => a.barTime - b.barTime
      || a.kind.localeCompare(b.kind)
      || (a.revisionIndex || 0) - (b.revisionIndex || 0)
      || (a.firstSeenAt ?? -1) - (b.firstSeenAt ?? -1)
      || (a.storageKey || a.dedupKey).localeCompare(b.storageKey || b.dedupKey)
  );

  return { records: stored, added, duplicates, revisions, revisionEvents };
}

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
 * 解析 TradingView 导出的「波段过滤器 0822」CSV：
 * - 按列下标映射，区分两个同名 Plot 列
 * - 解析原始 version 列，非 0822 或缺失时拒收整行并注明行号
 * - 拒绝纯 OHLC 文件（表头无任何 0822 指标/事件列，或整行无有效 0822 指标数值）
 * - 严禁从超买/超卖或 Plot 反推波动预警或顶底背离
 */
export function parseWave0822Csv(csvText, meta = {}) {
  const exchange = normUpper(meta.exchange);
  const symbol = normUpper(meta.symbol);
  const interval = normalizeIntervalMin(meta.interval);
  const sourceLabel = normStr(meta.sourceLabel || '本地 CSV 历史导入');
  const importReceivedAt = Number.isFinite(meta.receivedAt) ? Math.floor(meta.receivedAt) : null;

  if (!exchange || !symbol || !interval) {
    return {
      ok: false,
      error: 'CSV 导入必须明确指定交易所（exchange）、合约（symbol）与周期（interval 分钟数），不可留空或猜测。',
      records: [],
      rejected: [],
      duplicates: 0,
      revisions: 0,
      headerMap: null,
    };
  }

  const lines = String(csvText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: 'CSV 至少需要包含表头与 1 行数据。', records: [], rejected: [], duplicates: 0, revisions: 0, headerMap: null };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const headersLower = headers.map((h) => h.toLowerCase());

  const findExactOrAlias = (aliases) => {
    for (let i = 0; i < headers.length; i += 1) {
      if (aliases.includes(headers[i]) || aliases.includes(headersLower[i])) return i;
    }
    return -1;
  };

  const barePlotIndices = [];
  let namedPlot1 = -1;
  let namedPlot2 = -1;
  for (let i = 0; i < headers.length; i += 1) {
    const hl = headersLower[i];
    if (hl === 'plot1' || hl === 'plot 1') namedPlot1 = namedPlot1 < 0 ? i : namedPlot1;
    else if (hl === 'plot2' || hl === 'plot 2') namedPlot2 = namedPlot2 < 0 ? i : namedPlot2;
    else if (hl === 'plot') barePlotIndices.push(i);
  }
  const plot1Idx = namedPlot1 >= 0 ? namedPlot1 : (barePlotIndices[0] ?? -1);
  const plot2Idx = namedPlot2 >= 0 ? namedPlot2 : (barePlotIndices[namedPlot1 >= 0 ? 0 : 1] ?? -1);
  const plotColumnsCount = (plot1Idx >= 0 ? 1 : 0) + (plot2Idx >= 0 ? 1 : 0);

  const utc8TimeAliases = ['time_utc8', 'time_utc+8', 'time_bj', '北京时间', 'utc8_time'];
  const genericTimeAliases = ['time', 'timestamp', 'bartime', 'bar_time', '时间'];
  const utc8TimeIdx = findExactOrAlias(utc8TimeAliases);
  const genericTimeIdx = findExactOrAlias(genericTimeAliases);
  const timeColIdx = utc8TimeIdx >= 0 ? utc8TimeIdx : genericTimeIdx;
  const isUtc8TimeCol = utc8TimeIdx >= 0;

  const colMap = {
    time: timeColIdx,
    isUtc8TimeCol,
    version: findExactOrAlias(['version', '版本', 'indicator_version', 'ver']),
    divergenceLine: findExactOrAlias(['背离线', 'divergenceline', 'divergence_line']),
    overbought: findExactOrAlias(['超买区域', 'overbought', '超买']),
    oversold: findExactOrAlias(['超卖区域', 'oversold', '超卖']),
    overbought2: findExactOrAlias(['二级超买', '二级超买区域', 'overbought2', 'secondary_overbought']),
    oversold2: findExactOrAlias(['二级超卖', '二级超卖区域', 'oversold2', 'secondary_oversold']),
    plot1: plot1Idx,
    plot2: plot2Idx,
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
      error: `CSV 缺少必需的 time / time_utc8 列（检测到表头：${headers.join(', ')}）`,
      records: [],
      rejected: [],
      duplicates: 0,
      revisions: 0,
      versionColPresent: false,
      versionUnverified: false,
      headerMap: colMap,
    };
  }

  // 纯 OHLC 文件拦截：必须至少包含一个 0822 指标列或独立原始事件列
  const hasAnyIndicatorOrEventCol = (
    colMap.divergenceLine >= 0
    || colMap.overbought >= 0
    || colMap.oversold >= 0
    || colMap.overbought2 >= 0
    || colMap.oversold2 >= 0
    || colMap.plot1 >= 0
    || colMap.plot2 >= 0
    || colMap.volatilityEvent >= 0
    || colMap.divergenceEvent >= 0
  );
  if (!hasAnyIndicatorOrEventCol) {
    return {
      ok: false,
      error: `未检测到任何 0822 指标或事件列（检测到表头：${headers.join(', ')}）；纯 OHLC 行情 CSV 不得生成有效指标样本。`,
      records: [],
      rejected: [],
      duplicates: 0,
      revisions: 0,
      versionColPresent: colMap.version >= 0,
      versionUnverified: colMap.version < 0,
      headerMap: colMap,
    };
  }

  const versionColPresent = colMap.version >= 0;
  const versionUnverified = !versionColPresent;
  const rawRecords = [];
  const rejected = [];

  for (let rowIdx = 1; rowIdx < lines.length; rowIdx += 1) {
    const cols = splitCsvLine(lines[rowIdx]);
    const rowNo = rowIdx + 1;

    // 显式 version 列隔离：非 0822 或缺失直接拒收整行并注明行号
    if (versionColPresent) {
      const rawVer = normStr(cols[colMap.version] ?? '');
      if (!rawVer) {
        rejected.push({ rowNo, reason: 'missing_version', missingFields: ['version(空)'], detail: `第 ${rowNo} 行 version 列为空，仅允许 0822` });
        continue;
      }
      if (rawVer !== WAVE_0822_VERSION) {
        rejected.push({
          rowNo,
          reason: 'version_mismatch',
          version: rawVer,
          missingFields: [`version(${rawVer}!=0822)`],
          detail: `第 ${rowNo} 行版本为 ${rawVer}（与 0822 冲突，已拒收整行）`,
        });
        continue;
      }
    }

    const rawTimeCell = cols[colMap.time];
    let resolvedBarTimeInput = rawTimeCell;
    if (isUtc8TimeCol) {
      const parsedUtc8 = parseUtc8DateTimeStrict(rawTimeCell);
      if (!parsedUtc8.ok) {
        rejected.push({ rowNo, reason: 'invalid_bar_time', missingFields: [`time_utc8(${parsedUtc8.reason})`], detail: `第 ${rowNo} 行 time_utc8 解析失败：${rawTimeCell}` });
        continue;
      }
      resolvedBarTimeInput = parsedUtc8.sec;
    }

    const rowEx = colMap.exchangeCol >= 0 && cols[colMap.exchangeCol] ? normUpper(cols[colMap.exchangeCol]) : exchange;
    const rowSym = colMap.symbolCol >= 0 && cols[colMap.symbolCol] ? normUpper(cols[colMap.symbolCol]) : symbol;
    const rowIv = colMap.intervalCol >= 0 && cols[colMap.intervalCol] ? normalizeIntervalMin(cols[colMap.intervalCol]) : interval;

    const rawFirstSeen = colMap.firstSeenAt >= 0 ? cols[colMap.firstSeenAt] : '';
    const rawReceived = colMap.receivedAt >= 0 ? cols[colMap.receivedAt] : '';
    const effectiveReceived = rawReceived || (importReceivedAt != null ? importReceivedAt : null);

    const divergenceLine = colMap.divergenceLine >= 0 ? parseFiniteNumOrNull(cols[colMap.divergenceLine]) : null;
    const overbought = colMap.overbought >= 0 ? parseFiniteNumOrNull(cols[colMap.overbought]) : null;
    const oversold = colMap.oversold >= 0 ? parseFiniteNumOrNull(cols[colMap.oversold]) : null;
    const overbought2 = colMap.overbought2 >= 0 ? parseFiniteNumOrNull(cols[colMap.overbought2]) : null;
    const oversold2 = colMap.oversold2 >= 0 ? parseFiniteNumOrNull(cols[colMap.oversold2]) : null;
    const plot1 = colMap.plot1 >= 0 ? parseFiniteNumOrNull(cols[colMap.plot1]) : null;
    const plot2 = colMap.plot2 >= 0 ? parseFiniteNumOrNull(cols[colMap.plot2]) : null;

    const hasNumericIndicator = [divergenceLine, overbought, oversold, overbought2, oversold2, plot1, plot2].some((v) => v != null);
    const hasVolEvent = colMap.volatilityEvent >= 0 && isTruthyRawFlag(cols[colMap.volatilityEvent]);
    const hasDivEvent = colMap.divergenceEvent >= 0 && isTruthyRawFlag(cols[colMap.divergenceEvent]);

    if (!hasNumericIndicator && !hasVolEvent && !hasDivEvent) {
      rejected.push({ rowNo, reason: 'empty_indicator_row', missingFields: ['无有效 0822 指标或事件字段'], detail: `第 ${rowNo} 行无有效 0822 数值或原始事件` });
      continue;
    }

    if (hasNumericIndicator) {
      const sampleRes = normalizeWave0822Record({
        exchange: rowEx,
        symbol: rowSym,
        interval: rowIv,
        version: WAVE_0822_VERSION,
        versionUnverified,
        kind: 'sample',
        direction: 'unknown',
        barTime: resolvedBarTimeInput,
        firstSeenAt: rawFirstSeen || null,
        receivedAt: effectiveReceived,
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
        rejected.push({ rowNo, reason: sampleRes.reason, missingFields: sampleRes.missingFields, detail: `第 ${rowNo} 行拒收：${sampleRes.missingFields.join(', ')}` });
        continue;
      }
      rawRecords.push(sampleRes.record);
    }

    if (hasVolEvent) {
      const volRaw = cols[colMap.volatilityEvent];
      const volVal = parseFiniteNumOrNull(volRaw);
      const volRes = normalizeWave0822Record({
        exchange: rowEx,
        symbol: rowSym,
        interval: rowIv,
        version: WAVE_0822_VERSION,
        versionUnverified,
        kind: 'volatility',
        direction: 'unknown',
        barTime: resolvedBarTimeInput,
        firstSeenAt: rawFirstSeen || null,
        receivedAt: effectiveReceived,
        value: volVal,
        rawLabel: volRaw,
        origin: 'local_csv',
        sourceLabel,
      });
      if (volRes.ok) rawRecords.push(volRes.record);
      else rejected.push({ rowNo, reason: volRes.reason, missingFields: volRes.missingFields, detail: `第 ${rowNo} 行波动预警拒收：${volRes.missingFields.join(', ')}` });
    }

    if (hasDivEvent) {
      const divRaw = cols[colMap.divergenceEvent];
      const dirRaw = colMap.divergenceDir >= 0 && normStr(cols[colMap.divergenceDir]) ? cols[colMap.divergenceDir] : divRaw;
      const dir = normalizeDirection(dirRaw);
      const divVal = parseFiniteNumOrNull(divRaw);
      const divRes = normalizeWave0822Record({
        exchange: rowEx,
        symbol: rowSym,
        interval: rowIv,
        version: WAVE_0822_VERSION,
        versionUnverified,
        kind: 'divergence',
        direction: dir,
        barTime: resolvedBarTimeInput,
        firstSeenAt: rawFirstSeen || null,
        receivedAt: effectiveReceived,
        value: divVal,
        rawLabel: divRaw,
        origin: 'local_csv',
        sourceLabel,
      });
      if (divRes.ok) rawRecords.push(divRes.record);
      else rejected.push({ rowNo, reason: divRes.reason, missingFields: divRes.missingFields, detail: `第 ${rowNo} 行背离拒收：${divRes.missingFields.join(', ')}` });
    }
  }

  const merged = mergeWave0822Records([], rawRecords, { nowSec: importReceivedAt ?? undefined });
  const unknownFirstSeenCount = merged.records.filter((r) => !r.causalEligible).length;

  return {
    ok: true,
    error: null,
    records: merged.records,
    added: merged.added,
    duplicates: merged.duplicates,
    revisions: merged.revisions,
    revisionEvents: merged.revisionEvents,
    rejected,
    unknownFirstSeenCount,
    versionColPresent,
    versionUnverified,
    headerMap: {
      headers,
      ...colMap,
      plotColumnsCount,
    },
  };
}

/**
 * 解析单块 CSV 或包含多个周期（如 BTC 15m / 1H / 4H）的 Markdown/CSV 粘贴文本：
 * - 若只包含单一 CSV，直接走 parseWave0822Csv
 * - 若包含多段 ```csv ... ``` 或周期标题（15m/1H/4H/5m），逐段按各自周期调用 parseWave0822Csv 并统一合并去重
 */
export function parseWave0822MultiBlockCsv(rawText, meta = {}) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!text) {
    return {
      ok: false,
      error: '请先选择 CSV 文件或粘贴 CSV 内容。',
      records: [],
      rejected: [],
      duplicates: 0,
      revisions: 0,
      blocks: [],
      versionUnverified: false,
      headerMap: null,
    };
  }

  // 检测是否包含 Markdown ```csv 代码块（例如多周期历史 Plot 导出粘贴）
  const fencedBlocks = [];
  const fenceRe = /```(?:csv)?\s*\n([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRe.exec(text)) !== null) {
    const csvBody = (match[1] || '').trim();
    if (!csvBody) continue;
    // 取代码块前最多 240 字识别周期标签（如 BTC 15m / BTC 1H / BTC 4H / 5m）
    const prefix = text.slice(Math.max(0, match.index - 240), match.index);
    const tfMatches = [...prefix.matchAll(/\b(4h|1h|15m|5m|240m|60m)\b/gi)];
    const detectedTf = tfMatches.length ? normalizeIntervalMin(tfMatches[tfMatches.length - 1][1]) : null;
    fencedBlocks.push({
      interval: detectedTf || normalizeIntervalMin(meta.interval),
      csvBody,
    });
  }

  if (!fencedBlocks.length) {
    const single = parseWave0822Csv(text, meta);
    return {
      ...single,
      blocks: single.ok ? [{ interval: normalizeIntervalMin(meta.interval), count: single.records.length, rejected: single.rejected.length }] : [],
    };
  }

  const allRecords = [];
  const allRejected = [];
  const blocks = [];
  let versionUnverified = false;
  let lastHeaderMap = null;
  let totalDup = 0;
  let totalRev = 0;

  for (let i = 0; i < fencedBlocks.length; i += 1) {
    const blk = fencedBlocks[i];
    const parsed = parseWave0822Csv(blk.csvBody, {
      ...meta,
      interval: blk.interval,
      sourceLabel: `${normStr(meta.sourceLabel || '本地 CSV 历史导入')} (${blk.interval}m)`,
    });
    if (!parsed.ok) {
      allRejected.push({ rowNo: i + 1, reason: 'block_parse_failed', detail: `第 ${i + 1} 块（${blk.interval ?? '未知'}m）解析失败：${parsed.error}` });
      continue;
    }
    if (parsed.versionUnverified) versionUnverified = true;
    lastHeaderMap = parsed.headerMap;
    totalDup += parsed.duplicates || 0;
    totalRev += parsed.revisions || 0;
    allRecords.push(...parsed.records);
    allRejected.push(...parsed.rejected.map((r) => ({ ...r, interval: blk.interval })));
    blocks.push({
      interval: blk.interval,
      count: parsed.records.length,
      rejected: parsed.rejected.length,
    });
  }

  if (!allRecords.length) {
    return {
      ok: false,
      error: allRejected[0]?.detail || '未解析到任何有效 0822 CSV 记录。',
      records: [],
      rejected: allRejected,
      duplicates: totalDup,
      revisions: totalRev,
      blocks,
      versionUnverified,
      headerMap: lastHeaderMap,
    };
  }

  const merged = mergeWave0822Records([], allRecords, { nowSec: meta.receivedAt });
  return {
    ok: true,
    error: null,
    records: merged.records,
    added: merged.added,
    duplicates: totalDup + merged.duplicates,
    revisions: totalRev + merged.revisions,
    revisionEvents: merged.revisionEvents,
    rejected: allRejected,
    unknownFirstSeenCount: merged.records.filter((r) => !r.causalEligible).length,
    versionColPresent: !versionUnverified,
    versionUnverified,
    blocks,
    headerMap: lastHeaderMap,
  };
}

/**
 * 解析 JSON 事件输入（与 GET /api/tv-events 响应结构 100% 一致）
 */
export function parseWave0822JsonEvents(rawInput, defaults = {}) {
  let list = [];
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return { ok: false, error: 'JSON 内容为空', records: [], rejected: [], duplicates: 0, revisions: 0 };
    try {
      const parsed = JSON.parse(trimmed);
      list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : [parsed]);
    } catch (e) {
      return { ok: false, error: `JSON 解析失败：${e.message}`, records: [], rejected: [], duplicates: 0, revisions: 0 };
    }
  } else if (Array.isArray(rawInput)) {
    list = rawInput;
  } else if (rawInput && typeof rawInput === 'object') {
    list = Array.isArray(rawInput.events) ? rawInput.events : [rawInput];
  } else {
    return { ok: false, error: '无效的事件输入格式', records: [], rejected: [], duplicates: 0, revisions: 0 };
  }

  const valid = [];
  const rejected = [];
  list.forEach((item, idx) => {
    const res = normalizeWave0822Record(item, defaults);
    if (res.ok) valid.push(res.record);
    else rejected.push({ index: idx, rowNo: idx + 1, reason: res.reason, missingFields: res.missingFields });
  });

  const merged = mergeWave0822Records([], valid, { nowSec: defaults.receivedAt });
  return {
    ok: true,
    error: null,
    records: merged.records,
    added: merged.added,
    duplicates: merged.duplicates,
    revisions: merged.revisions,
    revisionEvents: merged.revisionEvents,
    rejected,
  };
}

/**
 * 严格按上下文（并优先按主图已核验来源 chartProvenance）过滤记录，不一致一律隔离
 */
export function filterWave0822ByContext(records = [], context = {}, chartProvenance = null, options = {}) {
  const chartBase = extractBaseSymbol(context.chartSymbol);
  const targetExchange = normUpper(context.exchange);
  const targetSymbol = normUpper(context.symbol);
  const targetInterval = normalizeIntervalMin(context.interval);
  const targetSpec = parseContractSpec(targetSymbol);

  const matched = [];
  const mismatched = [];

  for (const r of records || []) {
    const reasons = [];
    if (chartProvenance) {
      const pm = checkProvenanceMatch(chartProvenance, r, options);
      if (!pm.ok) reasons.push(...pm.reasons);
    } else {
      if (chartBase && r.baseSymbol !== chartBase) reasons.push(`标的(${r.baseSymbol}!=${chartBase})`);
      if (targetExchange && r.exchange !== targetExchange) reasons.push(`来源(${r.exchange}!=${targetExchange})`);
      if (targetSpec.normalizedPair && r.normalizedPair !== targetSpec.normalizedPair) reasons.push(`合约(${r.symbol}!=${targetSymbol})`);
      if (targetSpec.marketType !== 'unknown' && r.marketType !== targetSpec.marketType) reasons.push(`市场类型(${r.marketType}!=${targetSpec.marketType})`);
      if (targetInterval && r.interval !== targetInterval) reasons.push(`周期(${r.interval}m!=${targetInterval}m)`);
    }
    // 同时也校验是否与面板当前所选目标一致（防止副图配置本身与数据不符）
    if (!reasons.length && targetExchange && r.exchange !== targetExchange) {
      reasons.push(`来源(${r.exchange}!=${targetExchange})`);
    }
    if (!reasons.length && targetSymbol && r.symbol !== targetSymbol && r.normalizedPair !== targetSpec.normalizedPair) {
      reasons.push(`合约(${r.symbol}!=${targetSymbol})`);
    }

    if (reasons.length) mismatched.push({ record: r, reasons });
    else matched.push(r);
  }
  return { matched, mismatched };
}

/**
 * 判断单条记录在给定模式与时钟下是否可见（独立区分复盘截止时间 vs 实时可见时钟 + 末根已收盘时刻）
 */
function checkRecordVisibility(r, { effectiveMode, isReplayLocked, replayCutoffTs, liveNowTs, lastClosedBarCloseTs }) {
  // 1) 主图复盘期间：强制按 replayCutoffTs 因果裁剪（覆盖首次可见未知、未收盘柱、迟到事件、以及未来修正）
  if (isReplayLocked) {
    if (!r.causalEligible) return { ok: false, bucket: 'unknown_first_seen' };
    if (r.barCloseTs > replayCutoffTs) return { ok: false, bucket: 'unclosed_or_future_bar' };
    if (r.firstSeenAt > replayCutoffTs) return { ok: false, bucket: 'future_first_seen' };
    if (r.isRevision && Number.isFinite(r.revisionSeenAt) && r.revisionSeenAt > replayCutoffTs) {
      return { ok: false, bucket: 'future_revision' };
    }
    return { ok: true, bucket: 'visible' };
  }

  // 2) 实时「仅因果可见」模式：分开校验「K 线已收盘」与「实时可见时钟 liveNowTs」
  if (effectiveMode === 'causal_only') {
    if (!r.causalEligible) return { ok: false, bucket: 'unknown_first_seen' };
    const closedCap = Number.isFinite(lastClosedBarCloseTs)
      ? Math.min(lastClosedBarCloseTs, liveNowTs)
      : liveNowTs;
    if (r.barCloseTs > closedCap) return { ok: false, bucket: 'unclosed_or_future_bar' };
    if (r.firstSeenAt > liveNowTs) return { ok: false, bucket: 'future_first_seen' };
    if (r.isRevision && Number.isFinite(r.revisionSeenAt) && r.revisionSeenAt > liveNowTs) {
      return { ok: false, bucket: 'future_revision' };
    }
    return { ok: true, bucket: 'visible' };
  }

  // 3) 实时「历史静态图」模式：若传入显式 liveNowTs 截断修正（如回看修正前），仍按 revisionSeenAt 过滤未来修正
  if (r.isRevision && Number.isFinite(r.revisionSeenAt) && Number.isFinite(liveNowTs) && r.revisionSeenAt > liveNowTs) {
    return { ok: false, bucket: 'future_revision' };
  }
  return { ok: true, bucket: 'visible' };
}

/**
 * 构建副图渲染模型（统一支撑：来源阻断、复盘强制因果、实时双时钟因果、修正版本解析）
 */
export function buildWave0822SubchartModel(allRecords = [], context = {}, options = {}) {
  const chartProvenance = options.chartProvenance || null;
  const allowCrossExchangePerp = Boolean(options.allowCrossExchangePerp);
  const replayCutoffTs = Number.isFinite(options.replayCutoffTs)
    ? options.replayCutoffTs
    : (Number.isFinite(options.asOf) && options.mode === 'causal_only' && options.liveNowTs == null ? options.asOf : null);
  const isReplayLocked = Number.isFinite(options.replayCutoffTs);
  const effectiveMode = isReplayLocked ? 'causal_only' : (options.mode === 'causal_only' ? 'causal_only' : 'static_history');
  const liveNowTs = Number.isFinite(options.liveNowTs)
    ? options.liveNowTs
    : (Number.isFinite(options.asOf) ? options.asOf : Math.floor(Date.now() / 1000));
  const lastClosedBarCloseTs = Number.isFinite(options.lastClosedBarCloseTs) ? options.lastClosedBarCloseTs : null;

  // 若提供主图来源核验对象，先检查主图本身来源是否可确认、以及面板配置是否与主图一致
  let overlayBlocked = false;
  let blockReason = null;
  let crossExchangeRef = false;
  if (chartProvenance) {
    if (!chartProvenance.verified) {
      overlayBlocked = true;
      blockReason = chartProvenance.reason;
    } else {
      const ctxCheck = checkProvenanceMatch(chartProvenance, context, { allowCrossExchangePerp });
      if (!ctxCheck.ok) {
        overlayBlocked = true;
        blockReason = `${ctxCheck.reasons.join('；')}，已停止叠加`;
      } else {
        crossExchangeRef = Boolean(ctxCheck.crossExchangeRef);
      }
    }
  }

  if (overlayBlocked) {
    return {
      mode: effectiveMode,
      isReplayLocked,
      replayCutoffTs,
      overlayBlocked: true,
      crossExchangeRef: false,
      blockReason,
      points: [],
      visibleRecords: [],
      allMatchedRevisions: [],
      mismatched: (allRecords || []).map((r) => ({ record: r, reasons: [blockReason] })),
      excludedUnknownFirstSeen: [],
      excludedAfterAsOf: [],
      excludedUnclosed: [],
      excludedFutureRevisions: [],
      seam: {
        hasHistoryStatic: false,
        historyBarCount: 0,
        historyStartBarTime: null,
        historyEndBarTime: null,
        hasLiveWebhook: false,
        liveBarCount: 0,
        liveStartBarTime: null,
        liveEndBarTime: null,
        sparseExtremeOnly: false,
        hasUnverifiedVersion: false,
      },
      stats: {
        totalMatched: 0,
        visibleCount: 0,
        barCount: 0,
        mismatchedCount: (allRecords || []).length,
        unknownStaticCount: 0,
        causalKnownCount: 0,
        volatilityCount: 0,
        divergenceCount: 0,
        extremeCount: 0,
        revisionCount: 0,
      },
    };
  }

  const { matched, mismatched } = filterWave0822ByContext(allRecords, context, chartProvenance, { allowCrossExchangePerp });

  const excludedUnknownFirstSeen = [];
  const excludedAfterAsOf = [];
  const excludedUnclosed = [];
  const excludedFutureRevisions = [];
  const eligibleCandidates = [];

  for (const r of matched) {
    const chk = checkRecordVisibility(r, {
      effectiveMode,
      isReplayLocked,
      replayCutoffTs,
      liveNowTs,
      lastClosedBarCloseTs,
    });
    if (chk.ok) {
      eligibleCandidates.push(r);
    } else if (chk.bucket === 'unknown_first_seen') {
      excludedUnknownFirstSeen.push(r);
    } else if (chk.bucket === 'unclosed_or_future_bar') {
      excludedUnclosed.push(r);
      excludedAfterAsOf.push(r);
    } else if (chk.bucket === 'future_revision') {
      excludedFutureRevisions.push(r);
      excludedAfterAsOf.push(r);
    } else {
      excludedAfterAsOf.push(r);
    }
  }

  // 对同一 slotKey 解析当前可见的最新修正版本，同时保留可见历史修正链供审计
  const bySlot = new Map();
  for (const r of eligibleCandidates) {
    const sk = r.slotKey || buildWave0822SlotKey(r);
    if (!bySlot.has(sk)) bySlot.set(sk, []);
    bySlot.get(sk).push(r);
  }

  const visible = [];
  for (const list of bySlot.values()) {
    list.sort((a, b) => (a.revisionIndex || 0) - (b.revisionIndex || 0) || (a.revisionSeenAt ?? -1) - (b.revisionSeenAt ?? -1));
    const active = list[list.length - 1];
    visible.push({
      ...active,
      revisionCountInSlot: list.length,
      revisionHistory: list.length > 1
        ? list.map((x) => ({
            revisionIndex: x.revisionIndex || 0,
            value: x.value,
            direction: x.direction,
            firstSeenAt: x.firstSeenAt,
            revisionSeenAt: x.revisionSeenAt,
            isRevision: Boolean(x.isRevision),
          }))
        : null,
    });
  }
  visible.sort((a, b) => a.barTime - b.barTime || a.kind.localeCompare(b.kind));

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
        hasStaticHistory: false,
        hasWebhookLive: false,
        hasUnverifiedVersion: false,
        hasRevision: false,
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
    if (r.origin === 'local_csv' || !r.causalEligible) slot.hasStaticHistory = true;
    if (r.origin === 'api_tv_events' || (r.causalEligible && r.origin !== 'local_csv')) slot.hasWebhookLive = true;
    if (r.versionUnverified) slot.hasUnverifiedVersion = true;
    if (r.isRevision || (r.revisionCountInSlot || 1) > 1) slot.hasRevision = true;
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
        const isLiveApi = r.origin === 'api_tv_events';
        if (r.value > 0 && (slot.plot1 == null || isLiveApi)) slot.plot1 = r.value;
        else if (r.value < 0 && (slot.plot2 == null || isLiveApi)) slot.plot2 = r.value;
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

  const historyBars = points.filter((p) => p.hasStaticHistory);
  const liveBars = points.filter((p) => p.hasWebhookLive);
  const hasAnyContinuousCurveOrThreshold = points.some(
    (p) => p.divergenceLine != null || p.overbought != null || p.oversold != null
  );
  const hasAnyExtremeOrPlot = points.some(
    (p) => p.plot1 != null || p.plot2 != null || p.extremeEvents.length > 0
  );
  const seam = {
    hasHistoryStatic: historyBars.length > 0,
    historyBarCount: historyBars.length,
    historyStartBarTime: historyBars[0]?.barTime ?? null,
    historyEndBarTime: historyBars[historyBars.length - 1]?.barTime ?? null,
    hasLiveWebhook: liveBars.length > 0,
    liveBarCount: liveBars.length,
    liveStartBarTime: liveBars[0]?.barTime ?? null,
    liveEndBarTime: liveBars[liveBars.length - 1]?.barTime ?? null,
    sparseExtremeOnly: hasAnyExtremeOrPlot && !hasAnyContinuousCurveOrThreshold,
    hasUnverifiedVersion: points.some((p) => p.hasUnverifiedVersion),
  };

  return {
    mode: effectiveMode,
    isReplayLocked,
    replayCutoffTs,
    overlayBlocked: false,
    crossExchangeRef,
    blockReason: null,
    points,
    visibleRecords: visible,
    allMatchedRevisions: eligibleCandidates,
    mismatched,
    excludedUnknownFirstSeen,
    excludedAfterAsOf,
    excludedUnclosed,
    excludedFutureRevisions,
    seam,
    stats: {
      totalMatched: matched.length,
      visibleCount: visible.length,
      barCount: points.length,
      mismatchedCount: mismatched.length,
      unknownStaticCount: visible.filter((r) => !r.causalEligible).length,
      causalKnownCount: visible.filter((r) => r.causalEligible).length,
      volatilityCount: visible.filter((r) => r.kind === 'volatility').length,
      divergenceCount: visible.filter((r) => r.kind === 'divergence').length,
      extremeCount: visible.filter((r) => r.kind === 'extreme').length,
      revisionCount: visible.filter((r) => r.isRevision).length,
    },
  };
}

/**
 * 计算阈值线的连续有效分段（P2 #7）：
 * - 仅在拥有有限数值的相邻柱上连续绘制，遇到空值/缺根严格断开
 * - 禁止向画布首尾无数据区间延伸补齐
 */
export function buildContiguousThresholdSegments(renderBars = [], key = 'overbought') {
  const segments = [];
  let cur = null;
  for (let i = 0; i < (renderBars || []).length; i += 1) {
    const p = renderBars[i];
    const v = p && !p.empty ? p[key] : null;
    if (Number.isFinite(v)) {
      if (!cur) {
        cur = { startIdx: i, endIdx: i, points: [{ idx: i, barTime: p.barTime, value: v }] };
        segments.push(cur);
      } else {
        cur.endIdx = i;
        cur.points.push({ idx: i, barTime: p.barTime, value: v });
      }
    } else {
      cur = null;
    }
  }
  return segments;
}

/**
 * 计算主图可见时间窗切片（P1 #2）：
 * - 统一读取 fromTime / toTime（兼容旧 from / to）
 * - 与主图视口无交集时返回空数组（绝不静默回退到最后 120 根！）
 */
export function sliceCandlesForVisibleRange(candles = [], visibleTimeRange = null) {
  if (!Array.isArray(candles) || !candles.length) return { visibleCandles: [], startIdx: 0, endIdx: -1 };
  const fromTs = visibleTimeRange?.fromTime ?? visibleTimeRange?.from;
  const toTs = visibleTimeRange?.toTime ?? visibleTimeRange?.to;
  if (!Number.isFinite(fromTs) || !Number.isFinite(toTs)) {
    const startIdx = Math.max(0, candles.length - 120);
    return { visibleCandles: candles.slice(startIdx), startIdx, endIdx: candles.length - 1 };
  }
  let startIdx = -1;
  let endIdx = -1;
  const visibleCandles = [];
  for (let i = 0; i < candles.length; i += 1) {
    const t = candles[i].time;
    if (t >= fromTs && t <= toTs) {
      if (startIdx < 0) startIdx = i;
      endIdx = i;
      visibleCandles.push(candles[i]);
    }
  }
  return { visibleCandles, startIdx, endIdx };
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

export function readExistingPageBearerToken() {
  if (typeof window === 'undefined') return '';
  try {
    return String(window.localStorage?.getItem(EXISTING_PAGE_AUTH_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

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
    return { ok: false, connected: false, statusLabel: '未连接', reason: built.reason, httpStatus: null, url: null, records: [], rejected: [], duplicates: 0, revisions: 0 };
  }
  const bearer = normStr(token);
  if (!bearer) {
    return { ok: false, connected: false, statusLabel: '未连接', reason: '未检测到页面私密认证凭证（请先通过页面正常登录）', httpStatus: 401, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, connected: false, statusLabel: '未连接', reason: '当前运行环境不支持 fetch', httpStatus: null, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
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
      return { ok: false, connected: false, statusLabel: '未连接', reason: `无权限（HTTP ${res.status}，请确认页面认证密码）`, httpStatus: res.status, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
    }
    if (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 503) {
      return { ok: false, connected: false, statusLabel: '未连接', reason: `服务端接收口尚未配置（HTTP ${res.status}）`, httpStatus: res.status, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
    }
    if (!res.ok) {
      return { ok: false, connected: false, statusLabel: '未连接', reason: `接口异常（HTTP ${res.status}）`, httpStatus: res.status, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
    }

    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (ct && !ct.includes('application/json') && !ct.includes('+json')) {
      return { ok: false, connected: false, statusLabel: '未连接', reason: '服务端尚未返回 JSON（接口未配置或被回退至静态页）', httpStatus: res.status, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
    }

    const payload = await res.json();
    if (!payload || !Array.isArray(payload.events)) {
      return { ok: false, connected: false, statusLabel: '未连接', reason: '响应缺少 events 数组', httpStatus: res.status, url: built.url, records: [], rejected: [], duplicates: 0, revisions: 0 };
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
      revisions: parsed.revisions,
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
      revisions: 0,
    };
  }
}

/**
 * 构建同源私有 GET /api/tv-history URL（可选 interval；留空拉取该合约全部已存周期）
 */
export function buildTvHistoryApiUrl({ symbol, exchange, interval = null }) {
  const sym = normUpper(symbol);
  const ex = normUpper(exchange);
  if (!sym || !ex) {
    return { ok: false, url: null, reason: 'symbol 与 exchange 均不能为空' };
  }
  const qs = new URLSearchParams({ symbol: sym, exchange: ex });
  if (interval != null && interval !== '') {
    const ivMin = normalizeIntervalMin(interval);
    if (!ivMin) return { ok: false, url: null, reason: 'interval 必须为有效分钟数' };
    qs.set('interval', String(ivMin));
  }
  return { ok: true, url: `/api/tv-history?${qs.toString()}`, reason: null };
}

/**
 * 读取同源私有云 0822 历史稀疏 Plot（需现有页面私密认证 Bearer）
 * 返回记录经同一 normalizeWave0822Record / mergeWave0822Records 通道入库，保留未知首见静态属性
 */
export async function fetchTvHistoryReadOnly({
  symbol,
  exchange,
  interval = null,
  token,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  signal = undefined,
}) {
  const built = buildTvHistoryApiUrl({ symbol, exchange, interval });
  if (!built.ok) {
    return { ok: false, statusLabel: '未连接', reason: built.reason, httpStatus: null, url: null, records: [], updatedAt: null };
  }
  const bearer = normStr(token);
  if (!bearer) {
    return { ok: false, statusLabel: '未登录', reason: '未检测到页面私密认证凭证', httpStatus: 401, url: built.url, records: [], updatedAt: null };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, statusLabel: '未连接', reason: '当前环境不支持 fetch', httpStatus: null, url: built.url, records: [], updatedAt: null };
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
      return { ok: false, statusLabel: '未授权', reason: `无权限（HTTP ${res.status}）`, httpStatus: res.status, url: built.url, records: [], updatedAt: null };
    }
    if (!res.ok) {
      return { ok: false, statusLabel: '未连接', reason: `私有历史接口异常（HTTP ${res.status}）`, httpStatus: res.status, url: built.url, records: [], updatedAt: null };
    }
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (ct && !ct.includes('application/json') && !ct.includes('+json')) {
      return { ok: false, statusLabel: '未连接', reason: '服务端未返回 JSON', httpStatus: res.status, url: built.url, records: [], updatedAt: null };
    }
    const payload = await res.json();
    const rawList = Array.isArray(payload?.records) ? payload.records : [];
    const normalized = [];
    for (const item of rawList) {
      const r = normalizeWave0822Record(item, {
        exchange: normUpper(exchange),
        symbol: normUpper(symbol),
        origin: 'private_cloud_history',
        sourceLabel: item?.sourceLabel || '私有云历史 (0822)',
      });
      if (r.ok) normalized.push(r.record);
    }
    const merged = mergeWave0822Records([], normalized);
    return {
      ok: true,
      statusLabel: '已同步私有历史',
      reason: null,
      httpStatus: res.status,
      url: built.url,
      records: merged.records,
      updatedAt: payload?.updatedAt || null,
    };
  } catch (err) {
    return {
      ok: false,
      statusLabel: '未连接',
      reason: err?.name === 'AbortError' ? '请求已取消' : `读取私有历史失败（${err?.message || '网络错误'}）`,
      httpStatus: null,
      url: built.url,
      records: [],
      updatedAt: null,
    };
  }
}

export async function saveTvHistoryPrivate({
  symbol,
  exchange,
  records = [],
  mode = 'merge',
  token,
  fetchImpl = typeof fetch === 'function' ? fetch : null,
}) {
  const sym = normUpper(symbol);
  const ex = normUpper(exchange);
  const bearer = normStr(token);
  if (!sym || !ex || !bearer || typeof fetchImpl !== 'function') {
    return { ok: false, reason: '缺少认证或参数' };
  }
  const payloadRecs = (records || [])
    .filter((r) => r && r.exchange === ex && r.symbol === sym && r.version === WAVE_0822_VERSION && r.origin !== 'api_tv_events')
    .map((r) => ({
      exchange: r.exchange,
      symbol: r.symbol,
      interval: r.interval,
      version: WAVE_0822_VERSION,
      kind: r.kind,
      direction: r.direction || 'unknown',
      barTime: r.barTime,
      firstSeenAt: r.firstSeenAt ?? null,
      receivedAt: r.receivedAt ?? null,
      value: r.value ?? null,
      fields: r.fields || null,
      versionUnverified: Boolean(r.versionUnverified),
      sourceLabel: r.sourceLabel || '私有云历史 (0822)',
    }));
  try {
    const res = await fetchImpl('/api/tv-history', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({ exchange: ex, symbol: sym, mode, records: payloadRecs }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, reason: data?.error || `HTTP ${res.status}` };
    return { ok: true, count: data.count ?? payloadRecs.length, updatedAt: data.updatedAt || null };
  } catch (err) {
    return { ok: false, reason: err?.message || '同步失败' };
  }
}

/**
 * 生成对齐当前图表可见 K 线的合成测试 CSV（明确标注非真实/非私有数据）
 */
export function buildSynthetic0822CsvForCandles(candles = [], { interval = 15 } = {}) {
  const slice = (candles || []).slice(-60);
  if (!slice.length) return '';
  const tfSec = (normalizeIntervalMin(interval) || 15) * 60;
  const header = 'time,version,背离线,超买区域,超卖区域,二级超买,二级超卖,Plot,Plot,波动预警,顶底背离,背离方向';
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
    else if (idx === 47) { divFlag = '1'; divDir = 'unknown'; }
    rows.push(`${bt},0822,${wave},35,-35,45,-45,${p1},${p2},${volWarn},${divFlag},${divDir}`);
  });
  return rows.join('\n');
}
