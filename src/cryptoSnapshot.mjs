// The timestamp belongs to the bars that were actually replaced, never the last HTTP response.
const seconds = { '4h': 14400, '1h': 3600, '15m': 900, '5m': 300 };
export function mergeKlines(previous = {}, incoming, deep = false) {
  const timeframes = { ...previous.timeframes };
  const fetchedAtByTf = { ...previous.fetchedAtByTf };
  const errors = { ...previous.errors, ...incoming.errors };
  let updated = false;
  for (const [iv, rows] of Object.entries(incoming.timeframes || {})) {
    if (!rows?.length || !seconds[iv]) continue;
    const stamp = incoming.fetchedAtByTf?.[iv];
    const old = timeframes[iv] || [];
    if (!Number.isFinite(Date.parse(stamp)) || Date.parse(stamp) < Date.parse(fetchedAtByTf[iv])
      || old.at(-1)?.time > rows.at(-1).time) continue;
    // Keep only contiguous, previously closed history. Never promote a partial tail.
    const oldMs = Date.parse(fetchedAtByTf[iv]);
    const prefix = old.filter(b => b.time < rows[0].time && (b.time + seconds[iv]) * 1000 <= oldMs);
    timeframes[iv] = prefix.at(-1)?.time + seconds[iv] === rows[0].time
      ? prefix.concat(rows).slice(-Math.max(old.length, rows.length)) : rows;
    fetchedAtByTf[iv] = stamp;
    if (!incoming.errors?.[iv]) delete errors[iv];
    updated = true;
  }
  return { ...previous, ...(updated ? incoming : {}), timeframes, fetchedAtByTf, errors,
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
