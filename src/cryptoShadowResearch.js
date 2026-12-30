/**
 * QUANT-04 多周期叠 Buff 研究模块（纯只读离线研究引擎，与生产 v10 及 0.2% 观察轨完全隔离）
 *
 * 规则版本：v0.1（预先冻结，不按回测结果调参）
 * 严格约束：
 * - 不得包含浏览器专用代码（供 Node 脚本与前端只读实验面板共同复用）
 * - 不分配交易编号、仓位、评分、买卖提示，不写生产存储，不发提醒
 * - 严格按 closeTs <= asOf 裁剪，严禁未来函数，严禁合成缺失 K 线
 * - 逐周期校验同源同合约（exchange + contract），绝不用首个来源代替全部
 */

import { buildTiered4hHistory, calcOscillator } from './cryptoQuant.js';

export const SHADOW_RESEARCH_VERSION = 'quant-04-v0.1';

export const SHADOW_FROZEN_PARAMS = Object.freeze({
  warmup4hMinBars: 220,
  swing4hWindowBars: 20,
  swing4hLeft: 2,
  swing4hRight: 2,
  osc1hPeriod: 14,
  div1hWindowBars: 24,
  div1hLeft: 2,
  div1hRight: 2,
  vol15mLookback: 20,
  vol15mRatioThreshold: 2.5,
  confirm5mBars: 3,
  confirm5mHorizonSec: 900,
  dedupWindowSec: 3600,
  forward1hBars: 12,
  forward1hHorizonSec: 3600,
  roundTripCostBp: 10, // 往返 10bp = 0.10%
});

export const TF_SECONDS = Object.freeze({
  '4h': 14400,
  '1h': 3600,
  '15m': 900,
  '5m': 300,
});

const REQUIRED_TFS = ['4h', '1h', '15m', '5m'];

export function formatUtc8(sec) {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function formatUtc8Short(sec) {
  if (!Number.isFinite(sec)) return '—';
  return formatUtc8(sec).slice(5);
}

export function utc8MonthKey(sec) {
  if (!Number.isFinite(sec)) return 'unknown';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

function normStr(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function normUpper(v) {
  return normStr(v).toUpperCase();
}

function normTf(v) {
  const s = normStr(v).toLowerCase();
  if (s === '4h' || s === '240' || s === '240m') return '4h';
  if (s === '1h' || s === '60' || s === '60m') return '1h';
  if (s === '15m' || s === '15') return '15m';
  if (s === '5m' || s === '5') return '5m';
  return '';
}

/**
 * 解析明确带时区的时间或 Unix 秒/毫秒。
 * 拒绝不带时区偏移的模糊时间字符串（如 "2026-10-01 08:00"），防止时区歧义导致伪因果或回填。
 */
export function parseExplicitTimestampSec(raw) {
  if (raw == null || raw === '') return { ok: false, sec: null, reason: 'missing_timestamp' };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return { ok: false, sec: null, reason: 'invalid_timestamp_number' };
    const sec = raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
    return { ok: true, sec, reason: null };
  }
  const s = String(raw).trim();
  if (!s) return { ok: false, sec: null, reason: 'missing_timestamp' };
  if (/^\d{10}(\.\d+)?$/.test(s)) {
    return { ok: true, sec: Math.floor(Number(s)), reason: null };
  }
  if (/^\d{13}$/.test(s)) {
    return { ok: true, sec: Math.floor(Number(s) / 1000), reason: null };
  }
  // 必须显式包含 Z 或 ±HH:MM / ±HHMM 时区偏移
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return { ok: false, sec: null, reason: 'ambiguous_timezone' };
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms) || ms <= 0) return { ok: false, sec: null, reason: 'invalid_iso_timestamp' };
  return { ok: true, sec: Math.floor(ms / 1000), reason: null };
}

/**
 * 简单且健壮的 CSV 行解析（支持双引号转义）
 */
function parseCsvRows(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (!lines.length) return [];
  const parseLine = (line) => {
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
  };
  const header = parseLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseLine(lines[i]);
    const obj = {};
    for (let c = 0; c < header.length; c += 1) {
      obj[header[c]] = cols[c] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

/**
 * 校验单条 K 线 OHLCV 有效性
 */
export function validateBar(bar, tfSec) {
  if (!bar || typeof bar !== 'object') return { ok: false, reason: 'invalid_bar_object' };
  const time = Number(bar.time);
  const open = Number(bar.open);
  const high = Number(bar.high);
  const low = Number(bar.low);
  const close = Number(bar.close);
  const volume = bar.volume === null || bar.volume === undefined || bar.volume === '' ? NaN : Number(bar.volume);

  if (!Number.isFinite(time) || !Number.isInteger(time) || time <= 0) {
    return { ok: false, reason: 'invalid_time' };
  }
  if (tfSec && time % tfSec !== 0) {
    return { ok: false, reason: 'misaligned_time' };
  }
  if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
    return { ok: false, reason: 'non_finite_ohlc' };
  }
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
    return { ok: false, reason: 'non_positive_price' };
  }
  if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) {
    return { ok: false, reason: 'inconsistent_ohlc' };
  }
  const volumeOk = Number.isFinite(volume) && volume > 0;
  return {
    ok: true,
    volumeOk,
    volumeReason: volumeOk ? null : (!Number.isFinite(volume) ? 'missing_volume' : 'non_positive_volume'),
    bar: { time, open, high, low, close, volume: Number.isFinite(volume) ? volume : null },
  };
}

/**
 * 严格从 5m 原始已收盘序列聚合高周期（15m / 1h / 4h）。
 * 只保留组内全部 5m 子柱完整且无缺口的高周期柱，绝不合成缺失 5m。
 */
export function aggregateFrom5mStrict(bars5m = [], targetTf = '15m') {
  const tfSec = TF_SECONDS[targetTf];
  if (!tfSec || tfSec < 300 || tfSec % 300 !== 0) {
    throw new Error(`Unsupported target timeframe: ${targetTf}`);
  }
  const expectedSub = tfSec / 300;
  const byTime = new Map();
  let duplicateCount = 0;
  for (const b of bars5m || []) {
    const v = validateBar(b, 300);
    if (!v.ok) continue;
    if (byTime.has(v.bar.time)) {
      duplicateCount += 1;
      continue;
    }
    byTime.set(v.bar.time, v.bar);
  }
  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
  const buckets = new Map();
  for (const b of sorted) {
    const bucketOpen = Math.floor(b.time / tfSec) * tfSec;
    if (!buckets.has(bucketOpen)) buckets.set(bucketOpen, []);
    buckets.get(bucketOpen).push(b);
  }
  const out = [];
  let droppedIncompleteBuckets = 0;
  for (const [bucketOpen, list] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
    if (list.length !== expectedSub) {
      droppedIncompleteBuckets += 1;
      continue;
    }
    let contiguous = true;
    for (let k = 0; k < expectedSub; k += 1) {
      if (list[k].time !== bucketOpen + k * 300) {
        contiguous = false;
        break;
      }
    }
    if (!contiguous) {
      droppedIncompleteBuckets += 1;
      continue;
    }
    let high = -Infinity;
    let low = Infinity;
    let volSum = 0;
    let allVolOk = true;
    for (const c of list) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      if (c.volume != null && c.volume > 0) volSum += c.volume;
      else allVolOk = false;
    }
    out.push({
      time: bucketOpen,
      open: list[0].open,
      high,
      low,
      close: list[list.length - 1].close,
      volume: allVolOk ? Number(volSum.toFixed(8)) : null,
    });
  }
  return { candles: out, droppedIncompleteBuckets, duplicateCount };
}

/**
 * 校验单周期序列完整性与按 closeTs <= asOf 因果裁剪
 */
export function auditTimeframeSeries(rawBars = [], tf, asOf) {
  const tfSec = TF_SECONDS[tf];
  if (!tfSec) throw new Error(`Unknown tf: ${tf}`);
  const issues = {
    unclosedExcluded: 0,
    invalidOhlc: 0,
    misaligned: 0,
    duplicates: 0,
    invalidVolume: 0,
    gaps: [],
    gapBarsMissing: 0,
    badVolumeTimes: new Set(),
    duplicateTimes: new Set(),
    gapOpenRanges: [],
  };

  if (!Array.isArray(rawBars) || !rawBars.length) {
    return { tf, tfSec, bars: [], byTime: new Map(), issues, empty: true };
  }

  const byTime = new Map();
  const validList = [];
  for (const raw of rawBars) {
    const v = validateBar(raw, tfSec);
    if (!v.ok) {
      if (v.reason === 'misaligned_time') issues.misaligned += 1;
      else issues.invalidOhlc += 1;
      continue;
    }
    if (Number.isFinite(asOf) && v.bar.time + tfSec > asOf) {
      issues.unclosedExcluded += 1;
      continue;
    }
    if (byTime.has(v.bar.time)) {
      issues.duplicates += 1;
      issues.duplicateTimes.add(v.bar.time);
      continue;
    }
    if (!v.volumeOk) {
      issues.invalidVolume += 1;
      issues.badVolumeTimes.add(v.bar.time);
    }
    byTime.set(v.bar.time, v.bar);
    validList.push(v.bar);
  }

  validList.sort((a, b) => a.time - b.time);

  for (let i = 1; i < validList.length; i += 1) {
    const prev = validList[i - 1];
    const cur = validList[i];
    const diff = cur.time - prev.time;
    if (diff > tfSec) {
      const missingCount = Math.round(diff / tfSec) - 1;
      issues.gapBarsMissing += missingCount;
      const gapRec = {
        fromOpenTs: prev.time + tfSec,
        toOpenTs: cur.time,
        missingBars: missingCount,
      };
      issues.gaps.push(gapRec);
      issues.gapOpenRanges.push([gapRec.fromOpenTs, gapRec.toOpenTs]);
    }
  }

  return {
    tf,
    tfSec,
    bars: validList,
    byTime,
    issues,
    empty: validList.length === 0,
    firstOpenTs: validList.length ? validList[0].time : null,
    lastOpenTs: validList.length ? validList[validList.length - 1].time : null,
    lastCloseTs: validList.length ? validList[validList.length - 1].time + tfSec : null,
  };
}

/**
 * 逐周期来源与合约校验（严禁用首个周期来源代替全部）
 */
export function verifyMultiTfProvenance(input = {}) {
  const topExchange = normUpper(input.exchange);
  const topContract = normUpper(input.contract);
  const sourcesByTf = input.sourcesByTf || input.provenanceByTf || null;
  const tfCheck = {};
  const reasons = [];

  if (!sourcesByTf || typeof sourcesByTf !== 'object') {
    return {
      ok: false,
      mixedSource: false,
      unverifiableSource: true,
      exchange: topExchange || null,
      contract: topContract || null,
      byTf: {},
      reasons: ['missing_per_tf_provenance'],
      message: '缺少逐周期来源字段（sourcesByTf），严禁用单一/首个周期来源代替全部周期；在线来源无法证明时仅开放本地离线导入回放。',
    };
  }

  const seenPairs = new Set();
  for (const tf of REQUIRED_TFS) {
    const entry = sourcesByTf[tf];
    const ex = normUpper(entry?.exchange);
    const ct = normUpper(entry?.contract);
    const label = normStr(entry?.sourceLabel || entry?.source || '');
    const missing = !ex || !ct;
    tfCheck[tf] = {
      exchange: ex || null,
      contract: ct || null,
      sourceLabel: label || (ex && ct ? `${ex}:${ct}` : '缺失'),
      ok: !missing,
    };
    if (missing) {
      reasons.push(`missing_source_${tf}`);
    } else {
      seenPairs.add(`${ex}|${ct}`);
      if (topExchange && ex !== topExchange) reasons.push(`exchange_mismatch_${tf}`);
      if (topContract && ct !== topContract) reasons.push(`contract_mismatch_${tf}`);
    }
  }

  const mixedSource = seenPairs.size > 1
    || reasons.some((r) => r.startsWith('exchange_mismatch_') || r.startsWith('contract_mismatch_'));
  const unverifiableSource = reasons.some((r) => r.startsWith('missing_source_'));

  if (mixedSource && !reasons.includes('mixed_source')) reasons.push('mixed_source');

  const ok = !mixedSource && !unverifiableSource && seenPairs.size === 1;
  const [resolvedEx, resolvedCt] = ok ? [...seenPairs][0].split('|') : [topExchange || null, topContract || null];

  return {
    ok,
    mixedSource,
    unverifiableSource,
    exchange: resolvedEx,
    contract: resolvedCt,
    byTf: tfCheck,
    reasons,
    message: ok
      ? `同源校验通过：${resolvedEx} / ${resolvedCt}（4H/1H/15m/5m 逐周期一致）`
      : mixedSource
        ? `检测到跨源或跨合约混用（${[...seenPairs].join(' vs ')}），受影响结果已标为不可验证。`
        : `逐周期来源不完整（${reasons.join(', ')}），无法证明同源同合约。`,
  };
}

/**
 * 解析并去重本地导入的 TradingView / 人工外部事件（支持 JSON 数组 / 对象 / CSV 文本）。
 * 去重键：exchange + contract + tf + kind + barTime + firstSeenAt
 * 因果可用时刻：earliestUsableAt = max(barTime + tfSec, firstSeenAt)
 * 缺字段或时间无明确时区时标为不可用并说明原因，严禁回填或冒充。
 */
export function parseExternalTradingViewEvents(rawInput, defaultFilter = null) {
  let rawList = [];
  let parseError = null;
  if (rawInput == null || rawInput === '') {
    return { valid: [], unavailable: [], duplicates: [], parseError: null, totalRaw: 0 };
  }
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return { valid: [], unavailable: [], duplicates: [], parseError: null, totalRaw: 0 };
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : [parsed]);
      } catch (e) {
        parseError = `JSON 解析失败: ${e.message}`;
        return { valid: [], unavailable: [], duplicates: [], parseError, totalRaw: 0 };
      }
    } else {
      rawList = parseCsvRows(trimmed);
    }
  } else if (Array.isArray(rawInput)) {
    rawList = rawInput;
  } else if (typeof rawInput === 'object' && Array.isArray(rawInput.events)) {
    rawList = rawInput.events;
  } else {
    parseError = '不支持的外部事件输入格式（请提供 JSON 数组或 CSV）';
    return { valid: [], unavailable: [], duplicates: [], parseError, totalRaw: 0 };
  }

  const valid = [];
  const unavailable = [];
  const duplicates = [];
  const seenKeys = new Set();

  rawList.forEach((item, idx) => {
    const rowNo = idx + 1;
    if (!item || typeof item !== 'object') {
      unavailable.push({ rowNo, reason: 'invalid_row', missingFields: ['object'], raw: item });
      return;
    }
    const source = normStr(item.source || item.provider);
    const exchange = normUpper(item.exchange);
    const contract = normUpper(item.contract || item.symbol);
    const symbol = normUpper(item.symbol || item.contract);
    const tf = normTf(item.tf || item.timeframe || item.interval);
    const kind = normStr(item.kind || item.type || item.eventType);
    const rawDir = normUpper(item.direction || item.side);
    const direction = rawDir === 'LONG' || rawDir === 'BULL' || rawDir === 'BUY' || rawDir === 'UP'
      ? 'LONG'
      : rawDir === 'SHORT' || rawDir === 'BEAR' || rawDir === 'SELL' || rawDir === 'DOWN'
        ? 'SHORT'
        : rawDir === 'NEUTRAL' || rawDir === 'NONE'
          ? 'NEUTRAL'
          : '';

    const barParsed = parseExplicitTimestampSec(item.barTime ?? item.bar_time ?? item.time);
    const seenParsed = parseExplicitTimestampSec(item.firstSeenAt ?? item.first_seen_at ?? item.seenAt);

    const missingFields = [];
    if (!source) missingFields.push('source');
    if (!exchange) missingFields.push('exchange');
    if (!contract) missingFields.push('contract/symbol');
    if (!tf) missingFields.push('tf');
    if (!kind) missingFields.push('kind');
    if (!direction) missingFields.push('direction');
    if (!barParsed.ok) missingFields.push(`barTime(${barParsed.reason})`);
    if (!seenParsed.ok) missingFields.push(`firstSeenAt(${seenParsed.reason})`);

    if (missingFields.length) {
      unavailable.push({
        rowNo,
        source: source || '未知来源',
        exchange: exchange || '缺失',
        contract: contract || '缺失',
        tf: tf || normStr(item.tf || ''),
        kind: kind || '缺失',
        reason: 'missing_or_invalid_fields',
        missingFields,
      });
      return;
    }

    const tfSec = TF_SECONDS[tf];
    const barTime = barParsed.sec;
    const firstSeenAt = seenParsed.sec;
    const barCloseTs = barTime + tfSec;
    const earliestUsableAt = Math.max(barCloseTs, firstSeenAt);
    const delaySec = firstSeenAt - barCloseTs;

    if (barTime % tfSec !== 0) {
      unavailable.push({
        rowNo,
        source,
        exchange,
        contract,
        tf,
        kind,
        barTime,
        firstSeenAt,
        reason: 'misaligned_bar_time',
        missingFields: [`barTime(未对齐 ${tf})`],
      });
      return;
    }

    // 精确去重键：交易所 + 合约 + 周期 + 类型 + 标注时间 + 首次可见时间
    const dedupKey = `${exchange}|${contract}|${tf}|${kind.toLowerCase()}|${barTime}|${firstSeenAt}`;
    if (seenKeys.has(dedupKey)) {
      duplicates.push({ rowNo, dedupKey, source, exchange, contract, tf, kind, barTime, firstSeenAt });
      return;
    }
    seenKeys.add(dedupKey);

    const record = {
      id: `tv_${rowNo}_${barTime}_${firstSeenAt}`,
      dedupKey,
      source,
      exchange,
      contract,
      symbol,
      tf,
      tfSec,
      kind,
      direction,
      barTime,
      barCloseTs,
      firstSeenAt,
      earliestUsableAt,
      delaySec,
      note: normStr(item.note || item.label || ''),
      isProxy: false,
      labelOrigin: 'EXTERNAL_TV',
    };

    if (defaultFilter) {
      const fEx = normUpper(defaultFilter.exchange);
      const fCt = normUpper(defaultFilter.contract);
      record.matchesDatasetSource = (!fEx || record.exchange === fEx) && (!fCt || record.contract === fCt);
    } else {
      record.matchesDatasetSource = true;
    }

    valid.push(record);
  });

  valid.sort((a, b) => a.earliestUsableAt - b.earliestUsableAt || a.barTime - b.barTime || a.dedupKey.localeCompare(b.dedupKey));

  return {
    valid,
    unavailable,
    duplicates,
    parseError,
    totalRaw: rawList.length,
  };
}

/**
 * 构建确定性稳定 levelId（用于多关键位平局打破与冻结标识）
 */
export function buildFrozenLevelId(lv) {
  const role = lv.role || 'UNK';
  const tier = lv.tier || 'X';
  const priceKey = Number.isFinite(lv.price) ? String(Math.round(lv.price * 1e4)) : '0';
  const anchorTs = Number.isFinite(lv.firstFormalTime)
    ? String(lv.firstFormalTime)
    : Number.isFinite(lv.windowCandidateTime)
      ? `w${lv.windowCandidateTime}`
      : 'trunc';
  return `${role}:${tier}:${priceKey}:${anchorTs}:${lv.code || ''}`;
}

/**
 * 规则 2 上下文：4H 最近 20 根已收盘 K 线中，左右各 2 根严格确认的最近两个高点与低点
 */
export function evaluate4hSwingContext(closed4hUpToStart) {
  const winLen = SHADOW_FROZEN_PARAMS.swing4hWindowBars;
  const L = SHADOW_FROZEN_PARAMS.swing4hLeft;
  const R = SHADOW_FROZEN_PARAMS.swing4hRight;
  if (!Array.isArray(closed4hUpToStart) || closed4hUpToStart.length < L + R + 3) {
    return { status: 'INSUFFICIENT', label: '不足', highs: [], lows: [], windowBars: closed4hUpToStart?.length || 0 };
  }
  const win = closed4hUpToStart.slice(-winLen);
  const highs = [];
  const lows = [];
  for (let i = L; i <= win.length - R - 1; i += 1) {
    const cur = win[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - L; j <= i + R; j += 1) {
      if (j === i) continue;
      if (win[j].high >= cur.high) isHigh = false;
      if (win[j].low <= cur.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    const confirmTs = win[i + R].time + 14400;
    if (isHigh) highs.push({ time: cur.time, price: cur.high, confirmTs });
    if (isLow) lows.push({ time: cur.time, price: cur.low, confirmTs });
  }
  const last2H = highs.slice(-2);
  const last2L = lows.slice(-2);
  if (last2H.length < 2 || last2L.length < 2) {
    return { status: 'INSUFFICIENT', label: '不足', highs: last2H, lows: last2L, windowBars: win.length };
  }
  const hUp = last2H[1].price > last2H[0].price;
  const hDown = last2H[1].price < last2H[0].price;
  const lUp = last2L[1].price > last2L[0].price;
  const lDown = last2L[1].price < last2L[0].price;
  if (hUp && lUp) return { status: 'SYNC_UP', label: '同步升', highs: last2H, lows: last2L, windowBars: win.length };
  if (hDown && lDown) return { status: 'SYNC_DOWN', label: '同步降', highs: last2H, lows: last2L, windowBars: win.length };
  return { status: 'MIXED', label: '混合', highs: last2H, lows: last2L, windowBars: win.length };
}

/**
 * 检查有序 K 线切片内部是否完全连续（无缺根）
 */
function isSliceContiguous(bars, tfSec) {
  for (let i = 1; i < bars.length; i += 1) {
    if (bars[i].time - bars[i - 1].time !== tfSec) return false;
  }
  return true;
}

/**
 * 规则 3：1H 背景（截至触发 15m 收盘 T 的已收 1H）
 * - 独立字段 1：超卖 / 超买（复用仓库 calcOscillator）
 * - 独立字段 2：近 24 根 1H 内左右各 2 根严格确认的最近两极点背离（确认时刻 = 第二极点右侧两根收盘后）
 */
export function evaluate1hBackground(closed1hAll, T, role, duplicateTimes1h = null) {
  const closed1h = closed1hAll.filter((b) => b.time + 3600 <= T);
  const period = SHADOW_FROZEN_PARAMS.osc1hPeriod;
  const divWin = SHADOW_FROZEN_PARAMS.div1hWindowBars;
  const L = SHADOW_FROZEN_PARAMS.div1hLeft;
  const R = SHADOW_FROZEN_PARAMS.div1hRight;

  if (closed1h.length <= period + 2) {
    return {
      asOfTs: T,
      last1hCloseTs: closed1h.length ? closed1h[closed1h.length - 1].time + 3600 : null,
      extreme: { status: 'NA', hit: null, reason: 'insufficient_1h_bars', osc: null, rsi: null },
      divergence: { status: 'NA', hit: null, reason: 'insufficient_1h_bars', confirmTs: null, pivots: [] },
      filterStatus: 'NA',
      filterHit: null,
      isProxy: true,
    };
  }

  // 检查最近 24 根是否连续无缺口/重复
  const recentForOsc = closed1h.slice(-(period + 2));
  const oscContiguous = isSliceContiguous(recentForOsc, 3600);
  const oscDup = duplicateTimes1h ? recentForOsc.some((b) => duplicateTimes1h.has(b.time)) : false;
  const oscSeries = calcOscillator(closed1h, period);
  const oscByTime = new Map(oscSeries.map((o) => [o.time, o]));
  const lastBar = closed1h[closed1h.length - 1];
  const lastOsc = oscByTime.get(lastBar.time) || null;

  let extreme;
  if (!oscContiguous || oscDup) {
    extreme = { status: 'NA', hit: null, reason: oscDup ? 'duplicate_in_1h_osc_window' : 'gap_in_1h_osc_window', osc: null, rsi: null, barTime: lastBar.time, barCloseTs: lastBar.time + 3600 };
  } else if (!lastOsc) {
    extreme = { status: 'NA', hit: null, reason: 'osc_unavailable', osc: null, rsi: null, barTime: lastBar.time, barCloseTs: lastBar.time + 3600 };
  } else {
    const hit = role === 'SUP' ? Boolean(lastOsc.oversold) : Boolean(lastOsc.overbought);
    extreme = {
      status: hit ? (role === 'SUP' ? 'OVERSOLD' : 'OVERBOUGHT') : 'NONE',
      hit,
      reason: null,
      osc: lastOsc.value,
      rsi: lastOsc.rsi,
      barTime: lastBar.time,
      barCloseTs: lastBar.time + 3600,
    };
  }

  let divergence;
  if (closed1h.length < divWin) {
    divergence = { status: 'NA', hit: null, reason: 'insufficient_24_1h_bars', confirmTs: null, pivots: [] };
  } else {
    const win = closed1h.slice(-divWin);
    const winDup = duplicateTimes1h ? win.some((b) => duplicateTimes1h.has(b.time)) : false;
    if (!isSliceContiguous(win, 3600) || winDup) {
      divergence = { status: 'NA', hit: null, reason: winDup ? 'duplicate_in_1h_div_window' : 'gap_in_1h_div_window', confirmTs: null, pivots: [] };
    } else {
      const missingOsc = win.some((b) => !oscByTime.has(b.time));
      if (missingOsc) {
        divergence = { status: 'NA', hit: null, reason: 'osc_warmup_incomplete_for_24h', confirmTs: null, pivots: [] };
      } else {
        const pivots = [];
        for (let i = L; i <= win.length - R - 1; i += 1) {
          const cur = win[i];
          let isExt = true;
          for (let j = i - L; j <= i + R; j += 1) {
            if (j === i) continue;
            if (role === 'SUP') {
              if (win[j].low <= cur.low) { isExt = false; break; }
            } else if (win[j].high >= cur.high) {
              isExt = false;
              break;
            }
          }
          if (isExt) {
            const oscPt = oscByTime.get(cur.time);
            pivots.push({
              idx: i,
              time: cur.time,
              price: role === 'SUP' ? cur.low : cur.high,
              osc: oscPt.value,
              confirmTs: win[i + R].time + 3600,
            });
          }
        }
        const last2 = pivots.slice(-2);
        if (last2.length < 2) {
          divergence = {
            status: 'NONE',
            hit: false,
            reason: 'fewer_than_2_confirmed_pivots',
            confirmTs: null,
            pivots: last2,
          };
        } else {
          const [p1, p2] = last2;
          const hit = role === 'SUP'
            ? (p2.price < p1.price && p2.osc > p1.osc)
            : (p2.price > p1.price && p2.osc < p1.osc);
          divergence = {
            status: hit ? (role === 'SUP' ? 'BULL_DIV' : 'BEAR_DIV') : 'NONE',
            hit,
            reason: null,
            confirmTs: p2.confirmTs,
            pivots: [
              { time: p1.time, price: p1.price, osc: p1.osc, confirmTs: p1.confirmTs },
              { time: p2.time, price: p2.price, osc: p2.osc, confirmTs: p2.confirmTs },
            ],
          };
        }
      }
    }
  }

  let filterStatus = 'MISS';
  let filterHit = false;
  if (extreme.hit === true || divergence.hit === true) {
    filterStatus = 'HIT';
    filterHit = true;
  } else if (extreme.status === 'NA' && divergence.status === 'NA') {
    filterStatus = 'NA';
    filterHit = null;
  } else if (extreme.status === 'NA' || divergence.status === 'NA') {
    // 另一项未命中且存在 NA 项时标 NA，不把缺失当作未命中
    filterStatus = 'NA';
    filterHit = null;
  }

  return {
    asOfTs: T,
    last1hCloseTs: lastBar.time + 3600,
    extreme,
    divergence,
    filterStatus,
    filterHit,
    isProxy: true,
  };
}

/**
 * 规则 5：检查 5m 观察窗内是否出现反向实体吞没（独立描述项，不改变收回/延续分类）
 */
function detect5mReverseEngulfing(m5Bars, role) {
  for (let k = 1; k < m5Bars.length; k += 1) {
    const prev = m5Bars[k - 1];
    const cur = m5Bars[k];
    const prevBody = Math.abs(prev.close - prev.open);
    const curBody = Math.abs(cur.close - cur.open);
    if (role === 'SUP') {
      const prevBear = prev.close < prev.open;
      const curBull = cur.close > cur.open;
      if (prevBear && curBull && cur.open <= prev.close && cur.close >= prev.open && curBody > prevBody) {
        return { detected: true, barTime: cur.time, barCloseTs: cur.time + 300 };
      }
    } else {
      const prevBull = prev.close > prev.open;
      const curBear = cur.close < cur.open;
      if (prevBull && curBear && cur.open >= prev.close && cur.close <= prev.open && curBody > prevBody) {
        return { detected: true, barTime: cur.time, barCloseTs: cur.time + 300 };
      }
    }
  }
  return { detected: false, barTime: null, barCloseTs: null };
}

/**
 * 规则 5：在 D = T + 900 统一判定 5m 收回 / 延续 / 未确认 / 等待 / 缺失
 */
function evaluate5mConfirmation(trigger15m, center, role, audit5m, T, asOf) {
  const D = T + SHADOW_FROZEN_PARAMS.confirm5mHorizonSec;
  if (Number.isFinite(asOf) && asOf < D) {
    return {
      decisionTs: D,
      status: 'PENDING',
      label: '等待至 D',
      reason: 'as_of_before_D',
      bars: [],
      piercedAny: null,
      reverseEngulfing: { detected: null, barTime: null, barCloseTs: null },
    };
  }
  const expectedTimes = [T, T + 300, T + 600];
  const m5Bars = [];
  for (const ts of expectedTimes) {
    const b = audit5m.byTime.get(ts);
    if (!b || (Number.isFinite(asOf) && b.time + 300 > asOf)) {
      return {
        decisionTs: D,
        status: 'MISSING_DATA',
        label: '缺失 5m',
        reason: `missing_5m_bar_${ts}`,
        bars: m5Bars,
        piercedAny: null,
        reverseEngulfing: { detected: null, barTime: null, barCloseTs: null },
      };
    }
    if (audit5m.issues.duplicateTimes.has(ts)) {
      return {
        decisionTs: D,
        status: 'MISSING_DATA',
        label: '5m 重复异常',
        reason: `duplicate_5m_bar_${ts}`,
        bars: m5Bars,
        piercedAny: null,
        reverseEngulfing: { detected: null, barTime: null, barCloseTs: null },
      };
    }
    m5Bars.push(b);
  }

  let piercedAny;
  let isReclaim;
  let isContinuation;
  if (role === 'SUP') {
    piercedAny = trigger15m.low < center || m5Bars.some((b) => b.low < center);
    isReclaim = piercedAny && m5Bars[2].close > center;
    isContinuation = m5Bars[1].close < center && m5Bars[2].close < center;
  } else {
    piercedAny = trigger15m.high > center || m5Bars.some((b) => b.high > center);
    isReclaim = piercedAny && m5Bars[2].close < center;
    isContinuation = m5Bars[1].close > center && m5Bars[2].close > center;
  }

  const status = isReclaim ? 'RECLAIM' : (isContinuation ? 'CONTINUATION' : 'UNCONFIRMED');
  const label = status === 'RECLAIM' ? '收回' : status === 'CONTINUATION' ? '延续' : '未确认';
  const reverseEngulfing = detect5mReverseEngulfing(m5Bars, role);

  return {
    decisionTs: D,
    status,
    label,
    reason: null,
    bars: m5Bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })),
    piercedAny,
    lastClose: m5Bars[2].close,
    last2SameBreakSide: isContinuation,
    reverseEngulfing,
  };
}

/**
 * 1H 前向收益评估（严格从 D 的下一可成交开盘 = 开盘时间 D 至 D+3600 的最后收盘）
 * 支撑做多、压力做空同向计，扣往返 10bp（0.10%），缺满 12 根 5m 不进收益。
 */
function evaluateForward1h(D, role, audit5m, asOf) {
  const endTs = D + SHADOW_FROZEN_PARAMS.forward1hHorizonSec;
  if (Number.isFinite(asOf) && asOf < endTs) {
    return { complete: false, status: 'PENDING', reason: 'as_of_before_forward_end', startTs: D, endTs };
  }
  const bars = [];
  for (let k = 0; k < SHADOW_FROZEN_PARAMS.forward1hBars; k += 1) {
    const ts = D + k * 300;
    const b = audit5m.byTime.get(ts);
    if (!b || (Number.isFinite(asOf) && b.time + 300 > asOf)) {
      return { complete: false, status: 'INCOMPLETE', reason: `missing_forward_5m_${ts}`, startTs: D, endTs };
    }
    if (audit5m.issues.duplicateTimes.has(ts)) {
      return { complete: false, status: 'INCOMPLETE', reason: `duplicate_forward_5m_${ts}`, startTs: D, endTs };
    }
    bars.push(b);
  }

  const entryOpen = bars[0].open;
  const exitClose = bars[bars.length - 1].close;
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (const b of bars) {
    if (b.high > maxHigh) maxHigh = b.high;
    if (b.low < minLow) minLow = b.low;
  }

  const dir = role === 'SUP' ? 1 : -1;
  const grossRetPct = dir * ((exitClose - entryOpen) / entryOpen) * 100;
  const costPct = SHADOW_FROZEN_PARAMS.roundTripCostBp / 100; // 10bp = 0.10%
  const netRetPct = grossRetPct - costPct;
  const mfePct = role === 'SUP'
    ? Math.max(0, ((maxHigh - entryOpen) / entryOpen) * 100)
    : Math.max(0, ((entryOpen - minLow) / entryOpen) * 100);
  const maePct = role === 'SUP'
    ? Math.max(0, ((entryOpen - minLow) / entryOpen) * 100)
    : Math.max(0, ((maxHigh - entryOpen) / entryOpen) * 100);
  const rangePct = ((maxHigh - minLow) / entryOpen) * 100;

  return {
    complete: true,
    status: 'COMPLETE',
    reason: null,
    startTs: D,
    endTs,
    direction: role === 'SUP' ? 'LONG_PROXY' : 'SHORT_PROXY',
    entryOpen,
    exitClose,
    maxHigh,
    minLow,
    grossRetPct: Number(grossRetPct.toFixed(4)),
    costPct,
    netRetPct: Number(netRetPct.toFixed(4)),
    mfePct: Number(mfePct.toFixed(4)),
    maePct: Number(maePct.toFixed(4)),
    rangePct: Number(rangePct.toFixed(4)),
  };
}

function medianOf(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function meanOf(arr) {
  if (!arr.length) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

export function summarizeShadowEvents(events = []) {
  const totalEvents = events.length;
  const completed = events.filter((e) => e.forward1h?.complete);
  const n = completed.length;
  if (!n) {
    return {
      totalEvents,
      n: 0,
      incompleteCount: totalEvents,
      netPosCount: 0,
      netPositiveRatePct: null,
      meanNetPct: null,
      medianNetPct: null,
      meanMfePct: null,
      medianMfePct: null,
      meanMaePct: null,
      medianMaePct: null,
      meanRangePct: null,
      medianRangePct: null,
    };
  }
  const nets = completed.map((e) => e.forward1h.netRetPct);
  const mfes = completed.map((e) => e.forward1h.mfePct);
  const maes = completed.map((e) => e.forward1h.maePct);
  const ranges = completed.map((e) => e.forward1h.rangePct);
  const netPosCount = nets.filter((v) => v > 0).length;
  const round = (v) => (v == null ? null : Number(v.toFixed(4)));
  return {
    totalEvents,
    n,
    incompleteCount: totalEvents - n,
    netPosCount,
    netPositiveRatePct: Number(((netPosCount / n) * 100).toFixed(2)),
    meanNetPct: round(meanOf(nets)),
    medianNetPct: round(medianOf(nets)),
    meanMfePct: round(meanOf(mfes)),
    medianMfePct: round(medianOf(mfes)),
    meanMaePct: round(meanOf(maes)),
    medianMaePct: round(medianOf(maes)),
    meanRangePct: round(meanOf(ranges)),
    medianRangePct: round(medianOf(ranges)),
  };
}

/**
 * 构建完整分组统计表：
 * - 2×3 矩阵（普通量/放量 × 收回/延续/未确认）
 * - 1H 过滤前后对照（全体 vs 1H命中 vs 1H未命中 vs 1H NA）
 * - 分月对照（按触发收盘 T 所属 UTC+8 月份）
 */
export function buildShadowSummaryTables(dedupEvents = []) {
  const volGroups = ['HIGH_VOL', 'NORMAL_VOL'];
  const outcomes = ['RECLAIM', 'CONTINUATION', 'UNCONFIRMED'];
  const matrix = {};
  for (const vg of volGroups) {
    matrix[vg] = {};
    for (const oc of outcomes) {
      const subset = dedupEvents.filter((e) => e.stage15m.volGroup === vg && e.stage5m.status === oc);
      matrix[vg][oc] = {
        all: summarizeShadowEvents(subset),
        h1Hit: summarizeShadowEvents(subset.filter((e) => e.stage1h.filterStatus === 'HIT')),
        h1Miss: summarizeShadowEvents(subset.filter((e) => e.stage1h.filterStatus === 'MISS')),
        h1Na: summarizeShadowEvents(subset.filter((e) => e.stage1h.filterStatus === 'NA')),
      };
    }
  }

  const byVol = {
    HIGH_VOL: summarizeShadowEvents(dedupEvents.filter((e) => e.stage15m.volGroup === 'HIGH_VOL')),
    NORMAL_VOL: summarizeShadowEvents(dedupEvents.filter((e) => e.stage15m.volGroup === 'NORMAL_VOL')),
    UNVERIFIABLE: summarizeShadowEvents(dedupEvents.filter((e) => e.stage15m.volGroup === 'UNVERIFIABLE')),
  };

  const byOutcome = {
    RECLAIM: summarizeShadowEvents(dedupEvents.filter((e) => e.stage5m.status === 'RECLAIM')),
    CONTINUATION: summarizeShadowEvents(dedupEvents.filter((e) => e.stage5m.status === 'CONTINUATION')),
    UNCONFIRMED: summarizeShadowEvents(dedupEvents.filter((e) => e.stage5m.status === 'UNCONFIRMED')),
    PENDING: summarizeShadowEvents(dedupEvents.filter((e) => e.stage5m.status === 'PENDING')),
    MISSING_DATA: summarizeShadowEvents(dedupEvents.filter((e) => e.stage5m.status === 'MISSING_DATA')),
  };

  const by1hFilter = {
    ALL: summarizeShadowEvents(dedupEvents),
    HIT: summarizeShadowEvents(dedupEvents.filter((e) => e.stage1h.filterStatus === 'HIT')),
    MISS: summarizeShadowEvents(dedupEvents.filter((e) => e.stage1h.filterStatus === 'MISS')),
    NA: summarizeShadowEvents(dedupEvents.filter((e) => e.stage1h.filterStatus === 'NA')),
  };

  const monthKeys = [...new Set(dedupEvents.map((e) => utc8MonthKey(e.T)))].sort();
  const byMonth = {};
  for (const mk of monthKeys) {
    const mEvents = dedupEvents.filter((e) => utc8MonthKey(e.T) === mk);
    byMonth[mk] = {
      all: summarizeShadowEvents(mEvents),
      highVolReclaim: summarizeShadowEvents(mEvents.filter((e) => e.stage15m.volGroup === 'HIGH_VOL' && e.stage5m.status === 'RECLAIM')),
      highVolContinuation: summarizeShadowEvents(mEvents.filter((e) => e.stage15m.volGroup === 'HIGH_VOL' && e.stage5m.status === 'CONTINUATION')),
      normalVolReclaim: summarizeShadowEvents(mEvents.filter((e) => e.stage15m.volGroup === 'NORMAL_VOL' && e.stage5m.status === 'RECLAIM')),
      normalVolContinuation: summarizeShadowEvents(mEvents.filter((e) => e.stage15m.volGroup === 'NORMAL_VOL' && e.stage5m.status === 'CONTINUATION')),
      h1Hit: summarizeShadowEvents(mEvents.filter((e) => e.stage1h.filterStatus === 'HIT')),
    };
  }

  return { overall: summarizeShadowEvents(dedupEvents), matrix, byVol, byOutcome, by1hFilter, byMonth };
}

/**
 * 在已收盘 4H 快照中查找 closeTs <= targetTs 的最新快照
 */
function findLatestSnapshotAtOrBefore(sortedSnapshots, targetTs) {
  let lo = 0;
  let hi = sortedSnapshots.length - 1;
  let ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sortedSnapshots[mid].closeTs <= targetTs) {
      ans = sortedSnapshots[mid];
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/**
 * 因果挂载外部 TradingView 事件（严格按 earliestUsableAt <= stageTs，严禁回填）
 */
function attachCausalExternalEvents(externalValid, T, D, asOf) {
  const windowStart = T - 3600; // 关联触发前 1h 至观察窗内的外部标注
  const visibleAtT = [];
  const visibleAtD = [];
  const delayedAfterD = [];

  for (const ev of externalValid || []) {
    if (!ev.matchesDatasetSource) continue;
    // 只关联标注柱时间在 [T - 3600, D) 范围内的事件
    if (ev.barTime < windowStart || ev.barTime >= D) continue;
    if (Number.isFinite(asOf) && ev.earliestUsableAt > asOf) continue;
    if (ev.earliestUsableAt <= T) {
      visibleAtT.push(ev);
      visibleAtD.push(ev);
    } else if (ev.earliestUsableAt <= D) {
      visibleAtD.push(ev);
    } else {
      // 延迟到达（> D）：明确标出延迟，严禁回填到 T 或 D
      delayedAfterD.push(ev);
    }
  }
  return { visibleAtT, visibleAtD, delayedAfterD };
}

/**
 * 核心入口：QUANT-04 多周期叠 Buff 因果研究扫描器
 *
 * @param {object} input
 * @param {string} input.symbol         标的代码（如 'BTC'）
 * @param {string} [input.exchange]     期望交易所标识（如 'BINANCE-UM'）
 * @param {string} [input.contract]     期望合约标识（如 'BTCUSDT'）
 * @param {object} input.sourcesByTf    逐周期来源 { '4h': { exchange, contract }, '1h': ..., '15m': ..., '5m': ... }
 * @param {object} input.timeframes     { '4h': Bar[], '1h': Bar[], '15m': Bar[], '5m': Bar[] }
 * @param {number} [input.asOf]         当前截止时间（Unix 秒），严格只用 closeTs <= asOf
 * @param {number} [input.startTs]      研究统计起始触发时间（Unix 秒，针对 15m openTime 或 T，默认不限）
 * @param {number} [input.endTs]        研究统计截止时间（Unix 秒，默认 asOf）
 * @param {Array|string} [input.externalEvents] 可选本地导入的 TradingView 事件 JSON/CSV
 */
export function runShadowBuffResearch(input = {}) {
  const symbol = normUpper(input.symbol || 'BTC');
  const asOf = Number.isFinite(input.asOf) ? input.asOf : Infinity;
  const startTs = Number.isFinite(input.startTs) ? input.startTs : -Infinity;
  const endTs = Number.isFinite(input.endTs) ? Math.min(input.endTs, asOf) : asOf;

  // 1) 逐周期同源同合约校验
  const provenance = verifyMultiTfProvenance(input);

  // 2) 逐周期数据完整性与 closeTs <= asOf 因果裁剪
  const tfRaw = input.timeframes || {};
  const audits = {
    '4h': auditTimeframeSeries(tfRaw['4h'], '4h', asOf),
    '1h': auditTimeframeSeries(tfRaw['1h'], '1h', asOf),
    '15m': auditTimeframeSeries(tfRaw['15m'], '15m', asOf),
    '5m': auditTimeframeSeries(tfRaw['5m'], '5m', asOf),
  };

  // 3) 可选本地 TradingView 外部事件解析与去重
  const externalParsed = parseExternalTradingViewEvents(
    input.externalEvents,
    provenance.ok ? { exchange: provenance.exchange, contract: provenance.contract } : null
  );

  // 若来源无法证明或存在混源，严禁猜测同源并直接返回不可验证状态
  if (!provenance.ok) {
    return {
      version: SHADOW_RESEARCH_VERSION,
      params: SHADOW_FROZEN_PARAMS,
      symbol,
      asOf: Number.isFinite(asOf) ? asOf : null,
      verifiable: false,
      unverifiableReason: provenance.mixedSource ? 'mixed_source' : 'unverifiable_source',
      provenance,
      audits: summarizeAudits(audits),
      externalEvents: {
        validCount: externalParsed.valid.length,
        unavailableCount: externalParsed.unavailable.length,
        duplicateCount: externalParsed.duplicates.length,
        parseError: externalParsed.parseError,
        valid: externalParsed.valid,
        unavailable: externalParsed.unavailable,
        duplicates: externalParsed.duplicates,
      },
      rawQualifiedEvents: [],
      events: [],
      dedupExcluded: [],
      excluded: {
        counts: {},
        items: [],
      },
      summary: buildShadowSummaryTables([]),
    };
  }

  // 4) 固定起点重放 4H 三级关键位历史（复用 QUANT-03 buildTiered4hHistory）
  const bars4h = audits['4h'].bars;
  const bars1h = audits['1h'].bars;
  const bars15m = audits['15m'].bars;
  const tieredHist = buildTiered4hHistory(bars4h, asOf, symbol);

  // 构建按 closeTs 升序排列的 4H 快照索引
  const sortedSnapshots = [];
  for (const [closeTs, state] of tieredHist.byCloseTs.entries()) {
    sortedSnapshots.push({ closeTs, state });
  }
  sortedSnapshots.sort((a, b) => a.closeTs - b.closeTs);

  // 辅助：快速定位 t15 前已收盘的 4H 柱数量（用于严格校验 >=220 根预热）
  const closed4hCountBefore = (t15) => {
    let lo = 0;
    let hi = bars4h.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bars4h[mid].time + 14400 <= t15) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const excludedCounts = {
    no_4h_warmup: 0,
    gap_or_dup_in_4h_warmup: 0,
    no_4h_snapshot: 0,
    missing_prev_15m: 0,
    duplicate_15m: 0,
    b_tier_excluded: 0,
    flip_excluded: 0,
    unknown_role_excluded: 0,
    band_only_no_center_touch: 0,
    bidirectional_conflict: 0,
    dedup_overlapped_1h: 0,
  };
  const excludedItems = [];
  const rawQualifiedEvents = [];

  for (let i = 0; i < bars15m.length; i += 1) {
    const cur15 = bars15m[i];
    const t15 = cur15.time;
    const T = t15 + 900;

    // 仅统计完整落在研究窗口 [startTs, endTs] 内的触发柱（开盘 >= startTs 且收盘 <= endTs）
    if (t15 < startTs || T > endTs) continue;

    // 检查 4H 预热（至少 220 根连续已收盘 4H）
    const warmup4h = closed4hCountBefore(t15);
    if (warmup4h < SHADOW_FROZEN_PARAMS.warmup4hMinBars) {
      excludedCounts.no_4h_warmup += 1;
      continue;
    }

    const recent220_4h = bars4h.slice(warmup4h - SHADOW_FROZEN_PARAMS.warmup4hMinBars, warmup4h);
    const has4hGapOrDup = !isSliceContiguous(recent220_4h, 14400)
      || recent220_4h.some((b) => audits['4h'].issues.duplicateTimes.has(b.time));
    if (has4hGapOrDup) {
      excludedCounts.gap_or_dup_in_4h_warmup += 1;
      excludedItems.push({ T, t15, reason: 'gap_or_dup_in_4h_warmup' });
      continue;
    }

    const snap = findLatestSnapshotAtOrBefore(sortedSnapshots, t15);
    if (!snap) {
      excludedCounts.no_4h_snapshot += 1;
      continue;
    }

    // 检查前一根连续已收 15m
    const prev15 = audits['15m'].byTime.get(t15 - 900);
    if (!prev15) {
      excludedCounts.missing_prev_15m += 1;
      excludedItems.push({ T, t15, reason: 'missing_prev_15m' });
      continue;
    }
    if (audits['15m'].issues.duplicateTimes.has(t15) || audits['15m'].issues.duplicateTimes.has(t15 - 900)) {
      excludedCounts.duplicate_15m += 1;
      excludedItems.push({ T, t15, reason: 'duplicate_15m' });
      continue;
    }

    // 检查该 15m 是否测试了 4H 关键位（先分类记录排除项）
    const formalLevels = snap.state?.formalLevels || [];
    const bLevels = snap.state?.bLevels || [];
    const eligibleTouches = [];
    let bandOnlyHit = false;
    let flipHit = false;
    let unknownRoleHit = false;
    let bTierHit = false;

    for (const lv of formalLevels) {
      if (lv.tier !== 'S' && lv.tier !== 'A') continue;
      if (lv.role === 'FLIP') {
        const touchedFlip = (prev15.close > lv.price && cur15.low <= lv.price) || (prev15.close < lv.price && cur15.high >= lv.price);
        if (touchedFlip) flipHit = true;
        continue;
      }
      if (lv.role !== 'SUP' && lv.role !== 'RES') {
        const touchedUnk = (prev15.close > lv.price && cur15.low <= lv.price) || (prev15.close < lv.price && cur15.high >= lv.price);
        if (touchedUnk) unknownRoleHit = true;
        continue;
      }
      if (lv.role === 'SUP') {
        if (prev15.close > lv.price) {
          if (cur15.low <= lv.price) {
            eligibleTouches.push({ lv, role: 'SUP', distPrev: Math.abs(prev15.close - lv.price) });
          } else if (Number.isFinite(lv.bandHigh) && cur15.low <= lv.bandHigh) {
            bandOnlyHit = true;
          }
        }
      } else if (lv.role === 'RES') {
        if (prev15.close < lv.price) {
          if (cur15.high >= lv.price) {
            eligibleTouches.push({ lv, role: 'RES', distPrev: Math.abs(prev15.close - lv.price) });
          } else if (Number.isFinite(lv.bandLow) && cur15.high >= lv.bandLow) {
            bandOnlyHit = true;
          }
        }
      }
    }

    for (const bl of bLevels) {
      const touchedB = (prev15.close > bl.price && cur15.low <= bl.price) || (prev15.close < bl.price && cur15.high >= bl.price);
      if (touchedB) {
        bTierHit = true;
        break;
      }
    }

    if (!eligibleTouches.length) {
      if (flipHit) {
        excludedCounts.flip_excluded += 1;
        excludedItems.push({ T, t15, reason: 'flip_excluded' });
      }
      if (unknownRoleHit) {
        excludedCounts.unknown_role_excluded += 1;
        excludedItems.push({ T, t15, reason: 'unknown_role_excluded' });
      }
      if (bTierHit) {
        excludedCounts.b_tier_excluded += 1;
        excludedItems.push({ T, t15, reason: 'b_tier_excluded' });
      }
      if (bandOnlyHit) {
        excludedCounts.band_only_no_center_touch += 1;
        excludedItems.push({ T, t15, reason: 'band_only_no_center_touch' });
      }
      continue;
    }

    // 检查双向冲突（同一根 15m 同时合格触碰 SUP 与 RES）
    const hasSup = eligibleTouches.some((x) => x.role === 'SUP');
    const hasRes = eligibleTouches.some((x) => x.role === 'RES');
    if (hasSup && hasRes) {
      excludedCounts.bidirectional_conflict += 1;
      excludedItems.push({
        T,
        t15,
        reason: 'bidirectional_conflict',
        levels: eligibleTouches.map((x) => ({ code: x.lv.code, role: x.role, price: x.lv.price })),
      });
      continue;
    }

    // 同向多位取距前收最近，平局按稳定 levelId
    eligibleTouches.sort((a, b) => (
      (a.distPrev - b.distPrev) || buildFrozenLevelId(a.lv).localeCompare(buildFrozenLevelId(b.lv))
    ));
    const chosen = eligibleTouches[0];
    const lv = chosen.lv;
    const role = chosen.role;
    const levelId = buildFrozenLevelId(lv);

    // 冻结 4H 关键位快照 + 4H 摆动上下文
    const closed4hBefore = bars4h.slice(0, warmup4h);
    const swing4hContext = evaluate4hSwingContext(closed4hBefore);
    const stage4h = {
      frozenAtTs: t15,
      snapshotCloseTs: snap.closeTs,
      warmup4hBars: warmup4h,
      levelId,
      code: lv.code,
      tier: lv.tier,
      role,
      center: lv.price,
      bandLow: lv.bandLow ?? lv.price,
      bandHigh: lv.bandHigh ?? lv.price,
      confirmTs: lv.firstFormalTime ?? null,
      formalTimeStatus: lv.formalTimeStatus || 'unknown',
      windowCandidateTime: lv.windowCandidateTime ?? null,
      touchCount: lv.touchCount || lv.touches?.length || 1,
      swingContext: swing4hContext,
    };

    // 规则 3：1H 背景（截至 T 的已收 1H）
    const stage1h = evaluate1hBackground(bars1h, T, role, audits['1h'].issues.duplicateTimes);

    // 规则 4：15m 成交量比（本根 / 此前连续 20 根均量）与当根收回
    let volRatio = null;
    let avgVol20 = null;
    let volGroup = 'UNVERIFIABLE';
    let volReason = null;
    if (cur15.volume == null || !(cur15.volume > 0)) {
      volReason = 'invalid_trigger_volume';
    } else {
      let sum20 = 0;
      let volOk = true;
      for (let k = 1; k <= SHADOW_FROZEN_PARAMS.vol15mLookback; k += 1) {
        const prevTs = t15 - k * 900;
        const pb = audits['15m'].byTime.get(prevTs);
        if (!pb) {
          volOk = false;
          volReason = 'gap_or_insufficient_vol_warmup';
          break;
        }
        if (audits['15m'].issues.duplicateTimes.has(prevTs)) {
          volOk = false;
          volReason = 'duplicate_in_vol_window';
          break;
        }
        if (pb.volume == null || !(pb.volume > 0)) {
          volOk = false;
          volReason = 'invalid_prior_volume';
          break;
        }
        sum20 += pb.volume;
      }
      if (volOk) {
        avgVol20 = sum20 / SHADOW_FROZEN_PARAMS.vol15mLookback;
        volRatio = cur15.volume / avgVol20;
        volGroup = volRatio >= SHADOW_FROZEN_PARAMS.vol15mRatioThreshold ? 'HIGH_VOL' : 'NORMAL_VOL';
      }
    }

    const pierced15m = role === 'SUP' ? cur15.low < lv.price : cur15.high > lv.price;
    const closedSameSide15m = role === 'SUP' ? cur15.close > lv.price : cur15.close < lv.price;
    const reclaimedOn15m = pierced15m && closedSameSide15m;
    const stage15m = {
      barTime: t15,
      closeTs: T,
      prevClose: prev15.close,
      open: cur15.open,
      high: cur15.high,
      low: cur15.low,
      close: cur15.close,
      volume: cur15.volume,
      avgVol20: avgVol20 != null ? Number(avgVol20.toFixed(6)) : null,
      volRatio: volRatio != null ? Number(volRatio.toFixed(4)) : null,
      volGroup,
      volLabel: volGroup === 'HIGH_VOL' ? '放量(≥2.5x)' : volGroup === 'NORMAL_VOL' ? '普通量(<2.5x)' : '量比不可验证',
      volReason,
      pierced15m,
      closedSameSide15m,
      reclaimedOn15m,
      isProxy: true,
    };

    // 规则 5：5m 确认（统一在 D = T + 900 判定）
    const stage5m = evaluate5mConfirmation(cur15, lv.price, role, audits['5m'], T, asOf);
    const D = stage5m.decisionTs;

    // 规则 6：1H 前向评估（从开盘时间 D 至 D+3600 收盘）
    const forward1h = evaluateForward1h(D, role, audits['5m'], asOf);

    // 因果关联外部 TradingView 事件（严格分栏，不回填）
    const externalSignals = attachCausalExternalEvents(externalParsed.valid, T, D, asOf);

    rawQualifiedEvents.push({
      eventId: `${symbol}_${T}_${role}_${lv.tier}`,
      symbol,
      exchange: provenance.exchange,
      contract: provenance.contract,
      role,
      t15,
      T,
      D,
      monthUtc8: utc8MonthKey(T),
      t15Utc8: formatUtc8(t15),
      tUtc8: formatUtc8(T),
      dUtc8: formatUtc8(D),
      stage4h,
      stage1h,
      stage15m,
      stage5m,
      forward1h,
      externalSignals,
    });
  }

  // 全局按标的按时间去重：D 起 1h 窗口不重叠，先取最早，不按结果去重
  rawQualifiedEvents.sort((a, b) => a.D - b.D || a.T - b.T || a.eventId.localeCompare(b.eventId));
  const events = [];
  const dedupExcluded = [];
  let nextAllowedD = -Infinity;
  let lastKeptId = null;
  for (const ev of rawQualifiedEvents) {
    if (ev.D < nextAllowedD) {
      excludedCounts.dedup_overlapped_1h += 1;
      dedupExcluded.push({
        eventId: ev.eventId,
        T: ev.T,
        D: ev.D,
        role: ev.role,
        levelCode: ev.stage4h.code,
        overlappedWith: lastKeptId,
        reason: 'dedup_overlapped_1h',
      });
      continue;
    }
    events.push(ev);
    nextAllowedD = ev.D + SHADOW_FROZEN_PARAMS.dedupWindowSec;
    lastKeptId = ev.eventId;
  }

  return {
    version: SHADOW_RESEARCH_VERSION,
    params: SHADOW_FROZEN_PARAMS,
    symbol,
    asOf: Number.isFinite(asOf) ? asOf : null,
    verifiable: true,
    unverifiableReason: null,
    provenance,
    audits: summarizeAudits(audits),
    externalEvents: {
      validCount: externalParsed.valid.length,
      unavailableCount: externalParsed.unavailable.length,
      duplicateCount: externalParsed.duplicates.length,
      parseError: externalParsed.parseError,
      valid: externalParsed.valid,
      unavailable: externalParsed.unavailable,
      duplicates: externalParsed.duplicates,
    },
    rawQualifiedCount: rawQualifiedEvents.length,
    rawQualifiedEvents,
    events,
    dedupExcluded,
    excluded: {
      counts: excludedCounts,
      items: excludedItems,
    },
    summary: buildShadowSummaryTables(events),
  };
}

function summarizeAudits(audits) {
  const out = {};
  for (const tf of REQUIRED_TFS) {
    const a = audits[tf];
    out[tf] = {
      count: a.bars.length,
      firstOpenTs: a.firstOpenTs,
      lastOpenTs: a.lastOpenTs,
      lastCloseTs: a.lastCloseTs,
      unclosedExcluded: a.issues.unclosedExcluded,
      invalidOhlc: a.issues.invalidOhlc,
      misaligned: a.issues.misaligned,
      duplicates: a.issues.duplicates,
      invalidVolume: a.issues.invalidVolume,
      gapCount: a.issues.gaps.length,
      gapBarsMissing: a.issues.gapBarsMissing,
      gaps: a.issues.gaps.slice(0, 20),
    };
  }
  return out;
}

/**
 * 解析离线本地 OHLCV 导入（支持 JSON 对象/数组或 Binance/通用 5m CSV）
 * - JSON 格式 1（完整多周期包）：{ symbol, exchange, contract, sourcesByTf, timeframes: { '4h', '1h', '15m', '5m' } }
 * - JSON 格式 2（单 5m 包）：{ symbol, exchange, contract, bars5m: [...] } -> 严格聚合 15m/1h/4h
 * - CSV 格式（5m K 线，支持 Binance official header 或通用 time/open/high/low/close/volume，支持可选 exchange/contract 列）
 */
export function parseOfflineOhlcvImport(rawText, fallbackMeta = {}) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, error: '导入内容为空' };

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.timeframes) {
        return {
          ok: true,
          symbol: normUpper(parsed.symbol || fallbackMeta.symbol || 'BTC'),
          exchange: normUpper(parsed.exchange || fallbackMeta.exchange || ''),
          contract: normUpper(parsed.contract || fallbackMeta.contract || ''),
          sourcesByTf: parsed.sourcesByTf || parsed.provenanceByTf || null,
          timeframes: parsed.timeframes,
          externalEvents: parsed.externalEvents || null,
          importMode: 'json_multi_tf',
        };
      }
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.bars5m) ? parsed.bars5m : parsed?.candles);
      if (!Array.isArray(list) || !list.length) {
        return { ok: false, error: 'JSON 中未找到 timeframes 或 5m K 线数组（bars5m/candles）' };
      }
      const ex = normUpper((!Array.isArray(parsed) && parsed.exchange) || fallbackMeta.exchange || '');
      const ct = normUpper((!Array.isArray(parsed) && parsed.contract) || fallbackMeta.contract || '');
      const sym = normUpper((!Array.isArray(parsed) && parsed.symbol) || fallbackMeta.symbol || ct.replace(/USDT.*$/, '') || 'BTC');
      return buildFrom5mBars(list, { symbol: sym, exchange: ex, contract: ct, importMode: 'json_5m_aggregated' });
    } catch (e) {
      return { ok: false, error: `OHLCV JSON 解析失败: ${e.message}` };
    }
  }

  // CSV 模式（支持 Binance 官方 12 列 5m CSV 或通用 6 列 CSV）
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim());
  if (!lines.length) return { ok: false, error: 'CSV 内容为空' };
  const firstCols = lines[0].split(',').map((s) => s.trim().replace(/^\uFEFF/, ''));
  const hasHeader = Number.isNaN(Number(firstCols[0]));
  const startIdx = hasHeader ? 1 : 0;
  const headerLower = hasHeader ? firstCols.map((h) => h.toLowerCase()) : [];

  const idxOf = (names, fallback) => {
    if (!hasHeader) return fallback;
    for (const n of names) {
      const idx = headerLower.indexOf(n);
      if (idx >= 0) return idx;
    }
    return fallback;
  };

  const iTime = idxOf(['open_time', 'time', 'timestamp', 'open_ts'], 0);
  const iOpen = idxOf(['open'], 1);
  const iHigh = idxOf(['high'], 2);
  const iLow = idxOf(['low'], 3);
  const iClose = idxOf(['close'], 4);
  const iVol = idxOf(['volume', 'vol'], 5);
  const iEx = hasHeader ? headerLower.indexOf('exchange') : -1;
  const iCt = hasHeader ? (headerLower.indexOf('contract') >= 0 ? headerLower.indexOf('contract') : headerLower.indexOf('symbol')) : -1;

  let csvExchange = normUpper(fallbackMeta.exchange || '');
  let csvContract = normUpper(fallbackMeta.contract || '');
  const bars5m = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const cols = lines[i].split(',').map((s) => s.trim());
    if (cols.length < 6) continue;
    const tp = parseExplicitTimestampSec(cols[iTime]);
    if (!tp.ok) continue;
    if (iEx >= 0 && cols[iEx] && !csvExchange) csvExchange = normUpper(cols[iEx]);
    if (iCt >= 0 && cols[iCt] && !csvContract) csvContract = normUpper(cols[iCt]);
    bars5m.push({
      time: tp.sec,
      open: Number(cols[iOpen]),
      high: Number(cols[iHigh]),
      low: Number(cols[iLow]),
      close: Number(cols[iClose]),
      volume: cols[iVol] === '' ? null : Number(cols[iVol]),
    });
  }
  if (!bars5m.length) return { ok: false, error: 'CSV 中未解析到有效的 5m K 线（请确保首列为 Unix 秒/毫秒或带明确时区的 ISO 时间）' };
  const sym = normUpper(fallbackMeta.symbol || csvContract.replace(/[-/]?(USDT|USD|PERP|SWAP).*$/i, '') || 'BTC');
  return buildFrom5mBars(bars5m, { symbol: sym, exchange: csvExchange, contract: csvContract, importMode: 'csv_5m_aggregated' });
}

function buildFrom5mBars(bars5m, meta) {
  const agg15 = aggregateFrom5mStrict(bars5m, '15m');
  const agg1h = aggregateFrom5mStrict(bars5m, '1h');
  const agg4h = aggregateFrom5mStrict(bars5m, '4h');
  const hasProv = Boolean(meta.exchange && meta.contract);
  const provEntry = hasProv ? { exchange: meta.exchange, contract: meta.contract, sourceLabel: `${meta.exchange}:${meta.contract} (5m聚合)` } : null;
  return {
    ok: true,
    symbol: meta.symbol,
    exchange: meta.exchange || '',
    contract: meta.contract || '',
    sourcesByTf: hasProv ? { '4h': provEntry, '1h': provEntry, '15m': provEntry, '5m': provEntry } : null,
    timeframes: {
      '5m': bars5m,
      '15m': agg15.candles,
      '1h': agg1h.candles,
      '4h': agg4h.candles,
    },
    aggregationMeta: {
      dropped15m: agg15.droppedIncompleteBuckets,
      dropped1h: agg1h.droppedIncompleteBuckets,
      dropped4h: agg4h.droppedIncompleteBuckets,
    },
    importMode: meta.importMode,
  };
}

/**
 * 小型合成夹具生成器（仅用于单测与离线 UI 功能演示，严禁宣称真实收益效果）
 * 构造 >=240 根 4H 预热（明显箱体支撑 50,000 / 压力 54,000）+ 受控 15m 触位（放量收回 + 普通量延续）+ 1H 超卖/背离 + 完整 5m 序列
 */
export function buildSyntheticShadowFixture(options = {}) {
  const symbol = normUpper(options.symbol || 'BTC');
  const exchange = normUpper(options.exchange || 'SYNTHETIC-FIXTURE');
  const contract = normUpper(options.contract || `${symbol}USDT-SYNTH`);
  const base4hBars = Number(options.warmup4hBars) || 240;
  // 对齐到 2026-10-01 00:00 UTC+8 = 2026-09-30 16:00 UTC 之前的 4H 整点
  const endWarmupTs = Math.floor(Date.parse('2026-10-10T00:00:00+08:00') / 1000);
  const start4hTs = endWarmupTs - base4hBars * 14400;

  // 1) 生成 240 根 4H 预热（在 50,000 ~ 54,000 区间反复多次触碰形成清晰 S 级支撑 ~50,000 与压力 ~54,000）
  const bars4h = [];
  for (let i = 0; i < base4hBars; i += 1) {
    const t = start4hTs + i * 14400;
    const phase = i % 16;
    let close;
    let high;
    let low;
    if (phase === 0) { close = 50280; low = 50000; high = 50650; }
    else if (phase === 8) { close = 53720; high = 54000; low = 53350; }
    else if (phase < 8) {
      const frac = phase / 8;
      close = 50280 + frac * (53720 - 50280);
      high = close + 220;
      low = close - 220;
    } else {
      const frac = (phase - 8) / 8;
      close = 53720 - frac * (53720 - 50280);
      high = close + 220;
      low = close - 220;
    }
    const open = i === 0 ? 50400 : bars4h[i - 1].close;
    high = Math.max(high, open, close);
    low = Math.min(low, open, close);
    bars4h.push({ time: t, open, high, low, close, volume: 1200 + (i % 5) * 80 });
  }

  // 2) 从 endWarmupTs - 36h 开始构建连续 5m 序列，覆盖 1H 预热 + 两个典型事件（事件1 放量收回、事件2 普通量延续）
  const start5mTs = endWarmupTs - 48 * 3600;
  const total5mBars = (48 + 16) * 12; // 64h 共 768 根 5m
  const bars5m = [];
  let prevClose = 51600;
  for (let i = 0; i < total5mBars; i += 1) {
    const t = start5mTs + i * 300;
    let close = prevClose;
    let high = prevClose + 30;
    let low = prevClose - 30;
    let volume = 100;

    // 前 48h 逐步回落到 50,350 附近，并在 1H 上制造超卖 + 价格新低/指标抬高的结构
    const relMin = (t - endWarmupTs) / 60;
    if (relMin < -600) {
      close = 51600 - ((t - start5mTs) / (38 * 3600)) * 1100 + Math.sin(i / 6) * 110;
      high = close + 45;
      low = close - 45;
    } else if (relMin < 0) {
      // 稳步靠近 50,250（保持在 50,000 支撑上方）
      const frac = (relMin + 600) / 600;
      close = 50550 - frac * 330 + Math.sin(i / 4) * 35;
      high = close + 30;
      low = close - 30;
    } else if (relMin >= 0 && relMin < 15) {
      // 事件 1 触发 15m（endWarmupTs .. +900）：放量下探严格穿破 50,000（低 49,880）
      volume = 360; // 3.6x >= 2.5x 放量
      if (relMin === 0) { close = 50060; high = 50220; low = 50010; }
      else if (relMin === 5) { close = 49940; high = 50080; low = 49880; }
      else { close = 49980; high = 50050; low = 49920; }
    } else if (relMin >= 15 && relMin < 30) {
      // 事件 1 的三根 5m 观察窗（T..T+900）：先低探后反向吞没并严格收回 50,000 上方
      volume = 210;
      if (relMin === 15) { close = 49930; high = 50010; low = 49900; }
      else if (relMin === 20) { close = 50120; high = 50150; low = 49910; } // 阳包阴吞没
      else { close = 50180; high = 50210; low = 50080; } // 末根严格高于 50,000 -> RECLAIM
    } else if (relMin >= 30 && relMin < 90) {
      // 事件 1 后续 1h 上涨反弹（+0.6%）
      const step = (relMin - 30) / 5;
      close = 50180 + (step + 1) * 28;
      high = close + 35;
      low = close - 20;
      volume = 130;
    } else if (relMin >= 90 && relMin < 240) {
      // 震荡回落至 50,180，准备事件 2（间隔 > 1h，不重叠）
      const step = (relMin - 90) / 150;
      close = 50520 - step * 340;
      high = close + 25;
      low = close - 25;
      volume = 100;
    } else if (relMin >= 240 && relMin < 255) {
      // 事件 2 触发 15m（普通量 < 2.5x）：下探严格穿破 50,000
      volume = 140; // ~1.4x 普通量
      if (relMin === 240) { close = 50050; high = 50180; low = 50010; }
      else if (relMin === 245) { close = 49950; high = 50060; low = 49910; }
      else { close = 49920; high = 49980; low = 49890; }
    } else if (relMin >= 255 && relMin < 270) {
      // 事件 2 的三根 5m 观察窗：末两根均严格收在 50,000 下方 -> CONTINUATION
      volume = 150;
      if (relMin === 255) { close = 49960; high = 50010; low = 49910; }
      else if (relMin === 260) { close = 49880; high = 49970; low = 49850; }
      else { close = 49820; high = 49900; low = 49800; }
    } else {
      // 事件 2 后续 1h 继续走弱
      const step = (relMin - 270) / 5;
      close = Math.max(49200, 49820 - (step + 1) * 20);
      high = close + 25;
      low = close - 30;
      volume = 110;
    }

    const open = prevClose;
    high = Math.max(high, open, close);
    low = Math.min(low, open, close);
    bars5m.push({ time: t, open: Number(open.toFixed(2)), high: Number(high.toFixed(2)), low: Number(low.toFixed(2)), close: Number(close.toFixed(2)), volume });
    prevClose = close;
  }

  const agg15 = aggregateFrom5mStrict(bars5m, '15m').candles;
  const agg1h = aggregateFrom5mStrict(bars5m, '1h').candles;
  const agg4hTail = aggregateFrom5mStrict(bars5m, '4h').candles.filter((b) => b.time >= endWarmupTs);
  const full4h = [...bars4h.filter((b) => b.time < endWarmupTs), ...agg4hTail];
  const prov = { exchange, contract, sourceLabel: `${exchange}:${contract} (合成演示夹具)` };

  const sampleExternalEvents = [
    {
      source: 'TradingView-Fixture',
      exchange,
      contract,
      symbol,
      tf: '15m',
      kind: 'trend_volume',
      direction: 'LONG',
      barTime: endWarmupTs,
      firstSeenAt: endWarmupTs + 915, // 收盘后延迟 15 秒可见（<= D，应在 D 阶段可见，不在 T 阶段提前可见）
      note: '示例外部趋势爆量标注（非 OHLCV 代理）',
    },
  ];

  return {
    symbol,
    exchange,
    contract,
    sourcesByTf: { '4h': prov, '1h': prov, '15m': prov, '5m': prov },
    timeframes: { '4h': full4h, '1h': agg1h, '15m': agg15, '5m': bars5m },
    externalEvents: sampleExternalEvents,
    asOf: bars5m[bars5m.length - 1].time + 300,
    startTs: endWarmupTs,
    isSyntheticFixture: true,
  };
}
