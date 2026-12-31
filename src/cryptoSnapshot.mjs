// The timestamp belongs to the bars that were actually replaced, never the last HTTP response.
const seconds = { '4h': 14400, '1h': 3600, '15m': 900, '5m': 300 };

function canonicalKlineSourceIdentity(sourceStr) {
  if (typeof sourceStr !== 'string') return '';
  const raw = sourceStr.trim();
  if (!raw) return '';
  const upper = raw.toUpperCase();
  const paren = raw.match(/\(([^)]+)\)/);
  const contract = paren ? paren[1].trim().toUpperCase() : '';
  if (upper.includes('OKX')) {
    const mt = (upper.includes('SWAP') || contract.includes('SWAP') || contract.includes('PERP') || contract.endsWith('.P')) ? 'perp' : 'spot';
    return contract ? `OKX:${mt}:${contract}` : `RAW:${upper}`;
  }
  if (upper.includes('HYPERLIQUID')) {
    return contract ? `HYPERLIQUID:perp:${contract}` : `RAW:${upper}`;
  }
  if (upper.includes('BINANCE')) {
    const mt = (upper.includes('UM') || upper.includes('FUTURES') || upper.includes('PERP') || upper.includes('SWAP') || contract.endsWith('.P')) ? 'perp' : 'spot';
    return contract ? `BINANCE:${mt}:${contract}` : `RAW:${upper}`;
  }
  return `RAW:${upper}`;
}

export function mergeKlines(previous = {}, incoming, deep = false) {
  const timeframes = { ...previous.timeframes };
  const fetchedAtByTf = { ...previous.fetchedAtByTf };
  const sourceByTf = { ...(previous.sourceByTf || {}) };
  const errors = { ...previous.errors, ...incoming.errors };
  const prevKeys = Object.keys(previous.timeframes || {}).filter((k) => Array.isArray(previous.timeframes[k]) && previous.timeframes[k].length > 0);
  const incomingKeys = Object.keys(incoming.timeframes || {}).filter((k) => Array.isArray(incoming.timeframes[k]) && incoming.timeframes[k].length > 0);
  let updated = false;
  for (const [iv, rows] of Object.entries(incoming.timeframes || {})) {
    if (!rows?.length || !seconds[iv]) continue;
    const stamp = incoming.fetchedAtByTf?.[iv];
    const old = timeframes[iv] || [];
    if (!Number.isFinite(Date.parse(stamp)) || Date.parse(stamp) < Date.parse(fetchedAtByTf[iv])
      || old.at(-1)?.time > rows.at(-1).time) continue;

    const prevRawSource = previous.sourceByTf?.[iv]
      || (prevKeys.length === 1 && prevKeys[0] === iv && previous.source ? previous.source : '');
    const nextRawSource = incoming.sourceByTf?.[iv]
      || (incomingKeys.length === 1 && incomingKeys[0] === iv && incoming.source ? incoming.source : '');
    const prevId = canonicalKlineSourceIdentity(prevRawSource);
    const nextId = canonicalKlineSourceIdentity(nextRawSource);
    // 仅当旧/新来源均为同一交易所+同一市场类型+同一合约（或旧单测双方均无任何来源元数据）时才保留旧前缀；
    // 来源、市场类型或合约任一变更，或者无法确认同源时，必须丢弃旧前缀，禁止混合异源 K 线。
    const bothUnlabeled = !prevId && !nextId && !previous.source && !incoming.source;
    const canKeepPrefix = (Boolean(prevId && nextId) && prevId === nextId) || bothUnlabeled;

    // Keep only contiguous, previously closed history from the same verified source. Never promote a partial tail.
    const oldMs = Date.parse(fetchedAtByTf[iv]);
    const prefix = canKeepPrefix
      ? old.filter(b => b.time < rows[0].time && (b.time + seconds[iv]) * 1000 <= oldMs)
      : [];
    timeframes[iv] = prefix.length && prefix.at(-1)?.time + seconds[iv] === rows[0].time
      ? prefix.concat(rows).slice(-Math.max(old.length, rows.length)) : rows;
    fetchedAtByTf[iv] = stamp;
    if (nextRawSource) {
      sourceByTf[iv] = nextRawSource;
    } else {
      delete sourceByTf[iv];
    }
    if (!incoming.errors?.[iv]) delete errors[iv];
    updated = true;
  }
  const hasSourceByTf = Object.keys(sourceByTf).length > 0;
  return { ...previous, ...(updated ? incoming : {}), timeframes, fetchedAtByTf,
    sourceByTf: hasSourceByTf ? sourceByTf : undefined, errors,
    change24hPct: (updated ? incoming.change24hPct : null) ?? previous.change24hPct ?? null,
    _deepLoaded: Boolean(previous._deepLoaded || deep) };
}

export function snapshotTime(payload, nowMs = Date.now()) {
  const sampled = iv => Math.min(nowMs, Date.parse(payload?.fetchedAtByTf?.[iv]));
  // 15m drives replay. A cached 1h/4h can be reconstructed from 15m until its next close.
  let cap = sampled('15m');
  for (const iv of ['1h','4h']) {
    const step = seconds[iv] * 1000;
    cap = Math.min(cap, (Math.floor(sampled(iv) / step) + 1) * step - 1);
  }
  return Number.isFinite(cap) && cap > 0 ? Math.floor(cap / 1000) : 0;
}

export function shadowFirstWeight(c, ema) {
  if (!c || c.isCounterProbe || c.bAlready || !Number.isFinite(ema) || !Number.isFinite(c.entry)) return null;
  const aligned = c.side === 'LONG' ? c.entry > ema : c.entry < ema;
  return c.isTrend && aligned ? 0.25 : 0.125;
}

export function buildBuffChecklist(setup, side, opts = {}) {
  const isShort = side === 'SHORT';
  const stopTier = opts.stopTier || 'PRIMARY';
  const px = opts.formatPrice || ((v) => (Number.isFinite(v) ? String(v) : '—'));
  const pct = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` : '');

  const tf4 = setup?.tf4 || null;
  const tf1 = setup?.tf1 || null;
  const tf15 = setup?.tf15 || null;
  const missingData = Boolean(setup?.reason || !tf4 || !tf1 || !tf15);
  const candidate = !missingData && setup?.candidate?.side === side ? setup.candidate : null;
  const sideZones = !missingData ? (setup?.zones || []).filter((z) => z.side === side) : [];
  const sideStableZones = !missingData ? (setup?.stableZones || []).filter((z) => z.side === side) : [];
  const entry = tf15?.spot;
  const nearby = !missingData && Number.isFinite(entry)
    ? (setup?.levels || [])
      .filter((lv) => lv.role === 'FLIP' || lv.role === (isShort ? 'RES' : 'SUP'))
      .sort((a, b) => Math.abs(a.price - entry) - Math.abs(b.price - entry))[0]
    : null;

  // 1. 4H 位置
  let pos4h;
  if (missingData) {
    pos4h = { key: 'pos4h', label: '4H 位置', status: 'miss', statusLabel: '缺数据', detail: setup?.reason || '4H 已收盘数据不足' };
  } else if (candidate) {
    pos4h = { key: 'pos4h', label: '4H 位置', status: 'pass', statusLabel: '已到位', detail: candidate.matched.label };
  } else if (sideZones.length > 0) {
    const z = sideZones[0];
    const gapStr = `${z.gap < 0 ? '刺破收回' : '距线'} ${(Math.abs(z.gap) * 100).toFixed(2)}%`;
    pos4h = z.zone === 'TEST'
      ? { key: 'pos4h', label: '4H 位置', status: 'pass', statusLabel: '位置达标', detail: `${z.kind} ${px(z.level)}（${gapStr}，仅位置达标）` }
      : { key: 'pos4h', label: '4H 位置', status: 'watch', statusLabel: '仅观察', detail: `${z.kind} ${px(z.level)}（${gapStr} > 0.35%，仅观察）` };
  } else if (sideStableZones.length > 0) {
    const sz = sideStableZones[0];
    const gapStr = `${sz.gap < 0 ? '刺破收回' : '距线'} ${(Math.abs(sz.gap) * 100).toFixed(2)}%`;
    pos4h = { key: 'pos4h', label: '4H 位置', status: 'watch', statusLabel: '对照观察', detail: `稳定对照命中 ${sz.kind} ${px(sz.level)}（${gapStr}；v10 生产未命中）` };
  } else if (nearby) {
    pos4h = {
      key: 'pos4h',
      label: '4H 位置',
      status: 'miss',
      statusLabel: '未到位',
      detail: `最近 ${nearby.kind} ${px(nearby.price)}（${pct(100 * (nearby.price - entry) / entry)} · ${nearby.touchCount}触）`,
    };
  } else {
    pos4h = { key: 'pos4h', label: '4H 位置', status: 'miss', statusLabel: '无关键位', detail: '暂无已确认 4H 水平关键位' };
  }

  // 2. 4H 趋势
  let trend4h;
  if (missingData) {
    trend4h = { key: 'trend4h', label: '4H 趋势', status: 'miss', statusLabel: '缺数据', detail: '4H EMA21 / EMA200 未完成更新' };
  } else {
    const isTrend = isShort
      ? !tf4.aboveEma200 && tf4.lastEma21 <= tf4.lastEma200
      : tf4.aboveEma200 && tf4.lastEma21 >= tf4.lastEma200;
    const extreme = (tf4.osc || []).slice(-6).some((o) => (isShort ? o.value >= 28 || o.rsi >= 62 : o.value <= -28 || o.rsi <= 38));
    const extras = [];
    if (extreme) extras.push(isShort ? '近6根超买' : '近6根超卖');
    if (candidate?.wick4) extras.push(isShort ? '长上影' : '长下影');
    if (candidate?.hitEma200Overlap) extras.push('叠EMA200');
    if (candidate?.hitEma21Overlap) extras.push('叠EMA21');
    trend4h = isTrend
      ? {
        key: 'trend4h',
        label: '4H 趋势',
        status: 'pass',
        statusLabel: '顺势',
        detail: `现价与 EMA21 同在 EMA200 ${isShort ? '下方' : '上方'}${extras.length ? ` · ${extras.join(' · ')}` : ''}`,
      }
      : {
        key: 'trend4h',
        label: '4H 趋势',
        status: 'watch',
        statusLabel: '逆势',
        detail: `未同侧于 EMA200（需 4H 极值 + 15m 强背离双满足）${extras.length ? ` · ${extras.join(' · ')}` : ''}`,
      };
  }

  // 3. 1H 结构
  let struct1h;
  if (missingData) {
    struct1h = { key: 'struct1h', label: '1H 结构', status: 'miss', statusLabel: '缺数据', detail: '1H 已收盘数据不足' };
  } else {
    const h1Pat = isShort ? tf1.pattern1h?.doubleTop : tf1.pattern1h?.doubleBottom;
    const cHit = Boolean(candidate && !candidate.isCounterProbe && candidate.cAlready);
    const aligned = Number.isFinite(tf1.lastEma21) && (isShort ? tf1.spot < tf1.lastEma21 : tf1.spot > tf1.lastEma21);
    if (cHit) {
      struct1h = {
        key: 'struct1h',
        label: '1H 结构',
        status: 'pass',
        statusLabel: 'C批满足',
        detail: `${isShort ? '1H M顶' : '1H W底'}右肩收破 EMA21 ${px(tf1.lastEma21)}`,
      };
    } else if (h1Pat) {
      struct1h = {
        key: 'struct1h',
        label: '1H 结构',
        status: 'watch',
        statusLabel: '待右肩破21',
        detail: `${isShort ? '1H M顶' : '1H W底'}已成型，待右肩收破 EMA21 ${px(tf1.lastEma21)}`,
      };
    } else {
      struct1h = {
        key: 'struct1h',
        label: '1H 结构',
        status: 'miss',
        statusLabel: '待结构',
        detail: `待同向 1H ${isShort ? 'M顶' : 'W底'} · EMA21 ${px(tf1.lastEma21)}${aligned ? '（现价已同侧）' : ''}`,
      };
    }
  }

  // 4. 15m 形态及 EMA21
  let pat15m;
  if (missingData) {
    pat15m = { key: 'pat15m', label: '15m 形态及 EMA21', status: 'miss', statusLabel: '缺数据', detail: '15m 已收盘数据不足' };
  } else {
    const pat = isShort ? tf15.pattern15m?.doubleTop : tf15.pattern15m?.doubleBottom;
    const broke21 = Number.isFinite(tf15.lastEma21) && (isShort ? tf15.spot < tf15.lastEma21 : tf15.spot > tf15.lastEma21);
    if (candidate && !candidate.isCounterProbe) {
      pat15m = {
        key: 'pat15m',
        label: '15m 形态及 EMA21',
        status: 'pass',
        statusLabel: candidate.bAlready ? 'AB 满足' : 'A 满足',
        detail: `${isShort ? 'M顶' : 'W底'}收破 EMA21 ${px(tf15.lastEma21)}${pat ? ` · 颈线 ${px(pat.neckline)}` : ''}${candidate.rsi15Strong ? ' · 强背离' : ''}`,
      };
    } else if (candidate?.isCounterProbe) {
      pat15m = {
        key: 'pat15m',
        label: '15m 形态及 EMA21',
        status: 'watch',
        statusLabel: '仅观察轨',
        detail: `${isShort ? 'M顶' : 'W底'}已收破 EMA21，但${candidate.missingReason}`,
      };
    } else if (pat) {
      pat15m = {
        key: 'pat15m',
        label: '15m 形态及 EMA21',
        status: 'watch',
        statusLabel: broke21 ? '已破21待过滤' : '待收破21',
        detail: `${isShort ? 'M顶' : 'W底'} 颈线 ${px(pat.neckline)} · EMA21 ${px(tf15.lastEma21)}${broke21 ? '（未通过位置/空间过滤）' : '（尚未收破 EMA21）'}`,
      };
    } else {
      pat15m = {
        key: 'pat15m',
        label: '15m 形态及 EMA21',
        status: 'miss',
        statusLabel: '待三点形态',
        detail: `等待同侧三点 ${isShort ? 'M顶' : 'W底'} · EMA21 ${px(tf15.lastEma21)}`,
      };
    }
  }

  // 5. 开单状态（缺数据或仅观察绝不能显示“可开单”）
  let canOpen = false;
  let statusCode = 'WAITING';
  let statusLabel = '未就绪';
  let statusText = '条件未齐 · 暂不触发开单';

  if (missingData) {
    statusCode = 'DATA_MISSING';
    statusLabel = '缺数据';
    statusText = `${setup?.reason || '多周期数据未完整更新'} · 禁止触发开单`;
  } else if (!candidate) {
    if (sideZones.length > 0 || sideStableZones.length > 0) {
      statusCode = 'WATCH_ONLY';
      statusLabel = '仅观察';
      statusText = sideZones.length > 0
        ? '仅 4H 位置/观察区命中，15m/过滤未齐 · 仅观察不开单'
        : '仅稳定对照命中 4H 关键位（v10 生产未命中）· 仅观察不开单';
    } else {
      statusCode = 'WAITING';
      statusLabel = '等待条件';
      statusText = '未满足全部收盘条件 · 暂不开单';
    }
  } else if (setup?.comparison?.excludeProbe) {
    statusCode = 'WATCH_ONLY';
    statusLabel = '试算排除';
    statusText = '单触点试探被排除 · 仅复核不开正式单';
  } else if (candidate.isCounterProbe) {
    statusCode = 'PROBE_ONLY';
    statusLabel = '仅观察轨';
    statusText = `逆势缺项（${candidate.missingReason}）· 仅 0.2% 观察轨，不开正式单`;
  } else if (stopTier === 'WIDE') {
    statusCode = 'WIDE_PREVIEW';
    statusLabel = '宽档预览';
    statusText = '宽档仅预览止损与目标价 · 不沿用主档仓位开单';
  } else {
    canOpen = true;
    statusCode = 'CANDIDATE';
    statusLabel = '技术候选';
    statusText = `满足 v10 候选（${candidate.sizingTag}）· 过冷却与同位锁后可开单`;
  }

  const orderState = {
    key: 'orderState',
    label: '开单状态',
    status: canOpen ? 'pass' : (statusCode === 'DATA_MISSING' || statusCode === 'WAITING' ? 'miss' : 'watch'),
    statusLabel,
    detail: statusText,
  };

  return {
    canOpen,
    statusCode,
    statusLabel,
    statusText,
    items: [pos4h, trend4h, struct1h, pat15m, orderState],
  };
}

/**
 * 统一计算 4H 关键位三口径距离（供下方距离栏与点按详情浮层共用，保证 100% 同口径）：
 * - 现价距离 liveDistPct
 * - 已收 15m 极值距离 extDistPct（近 6 根已收 15m 内有效 W/M 取双脚最深极点，否则回退末根已收 15m 高/低）
 * - 已收 15m 收盘距离 closeDistPct
 */
export function computeKeyLevelDistances(levelPrice, ctx = {}) {
  const { liveSpot = null, lastClosed15 = null, pattern15m = null } = ctx || {};
  const hasLevel = Number.isFinite(levelPrice) && levelPrice > 0;
  const hasLive = Number.isFinite(liveSpot) && liveSpot > 0;
  const hasClosed15 = Boolean(
    lastClosed15
    && Number.isFinite(lastClosed15.time)
    && Number.isFinite(lastClosed15.high)
    && Number.isFinite(lastClosed15.low)
    && Number.isFinite(lastClosed15.close)
    && lastClosed15.close > 0
  );
  const refPrice = hasLive ? liveSpot : (hasClosed15 ? lastClosed15.close : null);
  const isAbove = typeof ctx?.isAbove === 'boolean'
    ? ctx.isAbove
    : (hasLevel && refPrice != null ? levelPrice >= refPrice : true);

  if (!hasLevel) {
    return { isAbove, liveDistPct: null, extInfo: null, extDistPct: null, closeDistPct: null };
  }

  const liveDistPct = hasLive ? ((levelPrice - liveSpot) / liveSpot) * 100 : null;
  const closeDistPct = hasClosed15 ? ((levelPrice - lastClosed15.close) / lastClosed15.close) * 100 : null;

  let extInfo = null;
  if (hasClosed15) {
    const pat = isAbove ? pattern15m?.doubleTop : pattern15m?.doubleBottom;
    const p1 = isAbove ? pat?.h1 : pat?.l1;
    const p2 = isAbove ? pat?.h2 : pat?.l2;
    const isRecent = Boolean(
      p1 && p2
      && Number.isFinite(p1.price) && Number.isFinite(p2.price)
      && Number.isFinite(p2.time)
      && p2.time <= lastClosed15.time
      && (lastClosed15.time - p2.time) <= 6 * 900
    );
    if (isRecent) {
      extInfo = {
        price: isAbove ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price),
        label: isAbove ? ' M顶极高' : ' W底极低',
        source: 'pattern',
      };
    } else {
      extInfo = {
        price: isAbove ? lastClosed15.high : lastClosed15.low,
        label: isAbove ? '高' : '低',
        source: 'bar',
      };
    }
  }

  const extDistPct = extInfo
    ? ((isAbove ? (levelPrice - extInfo.price) : (extInfo.price - levelPrice)) / levelPrice) * 100
    : null;

  return { isAbove, liveDistPct, extInfo, extDistPct, closeDistPct };
}

export function formatKeyLevelExtDist(extDistPct) {
  if (extDistPct == null || !Number.isFinite(extDistPct)) return '—';
  const abs = Math.abs(extDistPct);
  const digits = abs < 0.2 ? 4 : (abs < 1 ? 3 : 2);
  const numStr = abs.toFixed(digits);
  return extDistPct < 0 ? `刺破${numStr}%` : `距${numStr}%`;
}

/**
 * 严格分离 v10 生产视图与三级（S/A/B）隔离对照视图的 4H 关键位解析器：
 * - mode === 'v10'（默认）：
 *   * 正式线严格仅来自 v10（majorLevels4h / 历史复盘 selectedWatch.asOfLevels），绝不混拼三级标签/属性；
 *   * B 级观察位在 v10 视图下始终为空，避免两套集合混读。
 * - mode === 'tiered'（隔离对照）：
 *   * 正式线严格来自三级集合（tieredLevels4h.formalLevels / 历史复盘 selectedWatch.asOfTieredLevels）；
 *   * B 级观察位独立受 showBLevels 控制，仅来自 tieredLevels4h.bLevels / 历史复盘 selectedWatch.asOfBLevels，强制 observationOnly=true, canEnterFormal=false。
 */
export function resolveDisplayKeyLevels({
  mode = 'v10',
  isWatchReplay = false,
  selectedWatch = null,
  analysis4h = null,
  showBLevels = false,
} = {}) {
  const viewMode = mode === 'tiered' ? 'tiered' : 'v10';
  const scope = isWatchReplay && selectedWatch?.id ? selectedWatch.id : 'live';
  const rolePrefix = { RES: '压', SUP: '撑', FLIP: '换' };
  const roleCounter = { RES: 0, SUP: 0, FLIP: 0 };

  if (viewMode === 'v10') {
    const rawList = isWatchReplay && Array.isArray(selectedWatch?.asOfLevels)
      ? selectedWatch.asOfLevels
      : (analysis4h?.majorLevels4h || []);
    const formalLevels = rawList
      .filter((lv) => Number.isFinite(lv?.price))
      .map((lv) => {
        const role = lv.role === 'RES' || lv.role === 'SUP' ? lv.role : 'FLIP';
        roleCounter[role] += 1;
        const code = lv.code || `${rolePrefix[role]}${roleCounter[role]}`;
        // 剥离任何可能残留在原始候选上的三级专属字段，确保默认 v10 视图保持纯正 v10 语义
        const {
          tier: _t,
          firstFormalTime: _fft,
          firstCandidateTime: _fct,
          firstVisibleTime: _fvt,
          flipStatus: _fs,
          observationOnly: _oo,
          canEnterFormal: _cef,
          ...pureV10
        } = lv;
        return {
          ...pureV10,
          role,
          code,
          viewMode: 'v10',
          observationOnly: false,
          canEnterFormal: true,
          key: `v10:${scope}:${code}:${lv.price}`,
        };
      });
    return { viewMode: 'v10', formalLevels, bLevels: [], allDisplayLevels: formalLevels };
  }

  const rawFormal = isWatchReplay
    ? (Array.isArray(selectedWatch?.asOfTieredLevels) ? selectedWatch.asOfTieredLevels : [])
    : (analysis4h?.tieredLevels4h?.formalLevels || []);
  const formalLevels = rawFormal
    .filter((lv) => Number.isFinite(lv?.price) && !lv.observationOnly && lv.tier !== 'B')
    .map((lv) => {
      const role = lv.role === 'RES' || lv.role === 'SUP' ? lv.role : 'FLIP';
      roleCounter[role] += 1;
      const code = lv.code || `${rolePrefix[role]}${roleCounter[role]}`;
      return {
        ...lv,
        role,
        code,
        tier: lv.tier === 'S' ? 'S' : 'A',
        viewMode: 'tiered',
        observationOnly: false,
        canEnterFormal: true,
        key: `tiered:${scope}:${code}:${lv.price}`,
      };
    });

  const rawB = showBLevels
    ? (isWatchReplay
      ? (Array.isArray(selectedWatch?.asOfBLevels) ? selectedWatch.asOfBLevels : [])
      : (analysis4h?.tieredLevels4h?.bLevels || []))
    : [];
  const bLevels = rawB
    .filter((lv) => Number.isFinite(lv?.price))
    .map((lv, idx) => {
      const role = lv.role === 'RES' || lv.role === 'SUP' ? lv.role : 'FLIP';
      const code = lv.code || `B${idx + 1}`;
      return {
        ...lv,
        role,
        code,
        tier: 'B',
        firstFormalTime: null,
        viewMode: 'tiered',
        observationOnly: true,
        canEnterFormal: false,
        key: `tiered:${scope}:B:${code}:${lv.price}`,
      };
    });

  return {
    viewMode: 'tiered',
    formalLevels,
    bLevels,
    allDisplayLevels: [...formalLevels, ...bLevels],
  };
}

/**
 * 严格按当前视图模式解析 4H 观察点的共振命中与徽章：
 * - mode === 'v10'（默认）：始终返回 v10 生产口径（hasLevel / hitLevel / nearestLevel / badge），不混用三级编号。
 * - mode === 'tiered'（隔离对照）：严格返回基于波段起点 asOfTieredLevels 计算的 tieredWatch 口径，
 *   绝不沿用 v10 的 hitLevel.code（如 v10 换2 vs 三级 换1）；若缺 tieredWatch 则诚实返回无命中观察态，不回退 v10。
 */
export function resolveWatchView(watch, mode = 'v10') {
  if (!watch) return null;
  const viewMode = mode === 'tiered' ? 'tiered' : 'v10';
  if (viewMode === 'tiered') {
    const tw = watch.tieredWatch;
    if (tw) {
      return {
        viewMode: 'tiered',
        hasLevel: Boolean(tw.hasLevel),
        hitLevel: tw.hitLevel || null,
        nearestLevel: tw.nearestLevel || null,
        badge: tw.badge,
      };
    }
    const isOS = watch.side === 'BULL';
    const rawBadge = isOS ? '超卖' : '超买';
    return {
      viewMode: 'tiered',
      hasLevel: false,
      hitLevel: null,
      nearestLevel: null,
      badge: watch.confirmedAt ? rawBadge : `形成中·${rawBadge}`,
    };
  }
  return {
    viewMode: 'v10',
    hasLevel: Boolean(watch.hasLevel),
    hitLevel: watch.hitLevel || null,
    nearestLevel: watch.nearestLevel || null,
    badge: watch.badge,
  };
}



