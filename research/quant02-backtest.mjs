#!/usr/bin/env node
/**
 * QUANT-02 同源逐根回测与样例核对复跑脚本（只读公开行情，不写生产存储、不触发推送）
 *
 * 用法：
 *   1) 读取本地已下载的公开 OKX BTC 快照：
 *      node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant02-backtest.mjs --input /path/to/btc_okx_oct_dec_2026.json
 *   2) 直接从公开 OKX API 拉取至 /tmp 并复跑（可选 --out 保存快照）：
 *      node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant02-backtest.mjs --fetch --out /tmp/btc_okx_snapshot.json
 *
 * 可选参数：
 *   --start 2026-10-01T00:00:00+08:00   回测起始时间（默认 2026-10-01 00:00 UTC+8）
 *   --end   2026-12-29T14:15:00+08:00   回测截止时间（默认取快照内 15m 末根收盘或指定上限）
 */
import fs from 'node:fs';
import {
  analyzeSingleTimeframe,
  computeTradeStats,
  detect4hWatchSignals,
  detectMajor4hLevels,
  detectStableMajor4hLevels,
  inspectClosedSetup,
  scanLiveForwardTrades,
} from '../src/cryptoQuant.js';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--fetch') out.fetch = true;
    else if (a === '--input') out.input = argv[++i];
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--start') out.start = argv[++i];
    else if (a === '--end') out.end = argv[++i];
  }
  return out;
}

function fmtUtc8(sec) {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function fetchOkxBars(bar, targetCount, endMs) {
  const out = new Map();
  let after = String(endMs);
  for (let page = 0; page < 120 && out.size < targetCount; page += 1) {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT-SWAP&bar=${bar}&limit=300&after=${after}`;
    const res = await fetch(url);
    const json = await res.json();
    const rows = Array.isArray(json?.data) ? json.data : [];
    if (!rows.length) break;
    let oldest = Infinity;
    for (const r of rows) {
      const tsMs = Number(r[0]);
      if (r[8] !== '1') continue; // 仅取已收盘 K 线
      const t = Math.floor(tsMs / 1000);
      out.set(t, { time: t, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] });
      if (tsMs < oldest) oldest = tsMs;
    }
    if (!Number.isFinite(oldest) || String(oldest) === after) break;
    after = String(oldest);
    await new Promise((r) => setTimeout(r, 120));
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

async function loadDataset(args) {
  if (args.input) {
    const raw = JSON.parse(fs.readFileSync(args.input, 'utf8'));
    const tf = raw.timeframes || raw;
    return { source: raw.source || args.input, fetchedAt: raw.fetchedAt || '', tf };
  }
  if (args.fetch) {
    const endMs = args.end ? Date.parse(args.end) : Date.parse('2026-12-29T14:15:00+08:00');
    const [b4, b1, b15] = await Promise.all([
      fetchOkxBars('4H', 1200, endMs),
      fetchOkxBars('1H', 2700, endMs),
      fetchOkxBars('15m', 9300, endMs),
    ]);
    const payload = { source: 'OKX BTC-USDT-SWAP public history-candles', fetchedAt: new Date().toISOString(), '4h': b4, '1h': b1, '15m': b15 };
    if (args.out) fs.writeFileSync(args.out, JSON.stringify(payload));
    return { source: payload.source, fetchedAt: payload.fetchedAt, tf: payload };
  }
  throw new Error('请指定 --input <snapshot.json> 或 --fetch');
}

function summarizeTrack(trades) {
  const stats = computeTradeStats(trades);
  let grossWinU = 0;
  let grossLossU = 0;
  let eq = 0;
  let peak = 0;
  let maxDdU = 0;
  const sorted = [...trades].sort((a, b) => (a.exitTs || a.ts) - (b.exitTs || b.ts));
  for (const t of sorted) {
    const riskPct = Number(t.riskAcctPct);
    const unitU = Number.isFinite(riskPct) && riskPct > 0 ? 10 * riskPct : 5;
    const pnlU = (Number(t.realizedR) || 0) * unitU;
    if (t.status !== 'OPEN' && t.status !== 'OPEN_T1') {
      if (pnlU > 0) grossWinU += pnlU;
      else grossLossU += Math.abs(pnlU);
    }
    eq += pnlU;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDdU) maxDdU = peak - eq;
  }
  return {
    ...stats,
    grossWinU: Number(grossWinU.toFixed(2)),
    grossLossU: Number(grossLossU.toFixed(2)),
    maxDdU: Number(maxDdU.toFixed(2)),
  };
}

function countFlickers(bars4h, startTs, endTs, mode) {
  const closed = bars4h.filter((b) => b.time + 14400 <= endTs);
  let prev2 = null;
  let prev1 = null;
  let flickers = 0;
  const hasNear = (list, price) => list.some((lv) => Math.abs(lv.price - price) / price <= 0.004);
  for (let i = 40; i < closed.length; i += 1) {
    const closeTs = closed[i].time + 14400;
    if (closeTs < startTs) continue;
    const cur = mode === 'stable'
      ? detectStableMajor4hLevels(closed, closeTs, 'BTC')
      : detectMajor4hLevels(closed, closeTs, 'BTC');
    if (prev2 && prev1) {
      for (const lv of prev2) {
        if (!hasNear(prev1, lv.price) && hasNear(cur, lv.price)) flickers += 1;
      }
    }
    prev2 = prev1;
    prev1 = cur;
  }
  return flickers;
}

function tradeKey(t) {
  return `${t.ts}|${t.side}|${t.isCounterProbe ? 'PROBE' : 'FORMAL'}`;
}

function formatTradeLine(t) {
  const riskPct = Number(t.riskAcctPct);
  const unitU = Number.isFinite(riskPct) && riskPct > 0 ? 10 * riskPct : 5;
  const pnlU = ((Number(t.realizedR) || 0) * unitU).toFixed(2);
  const track = t.isCounterProbe ? '观察轨0.2%' : `正式(${t.sizingTag || `${riskPct}%`})`;
  const levelText = t.keyPos || t.levelLabel || t.keyLevel || '—';
  return `${fmtUtc8(t.ts)} ${t.side} ${track} | ${levelText} | ${t.status} ${t.realizedR >= 0 ? '+' : ''}${t.realizedR}R (${Number(pnlU) >= 0 ? '+' : ''}${pnlU}U)`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { source, fetchedAt, tf } = await loadDataset(args);
  const b4 = tf['4h'] || [];
  const b1 = tf['1h'] || [];
  const b15 = tf['15m'] || [];

  const startIso = args.start || '2026-10-01T00:00:00+08:00';
  const startTs = Math.floor(Date.parse(startIso) / 1000);
  const last15CloseTs = b15.length ? b15[b15.length - 1].time + 900 : 0;
  const endTs = args.end ? Math.min(last15CloseTs, Math.floor(Date.parse(args.end) / 1000)) : last15CloseTs;

  const frames = {
    '4h': b4.filter((b) => b.time + 14400 <= endTs),
    '1h': b1.filter((b) => b.time + 3600 <= endTs),
    '15m': b15.filter((b) => b.time + 900 <= endTs),
  };

  console.log('=== QUANT-02 BTC 同源逐根回测参数 ===');
  console.log({
    source,
    fetchedAt,
    symbol: 'BTC',
    windowUtc8: `${fmtUtc8(startTs)} -> ${fmtUtc8(endTs)}`,
    bars4h: `${frames['4h'].length} (${fmtUtc8(frames['4h'][0]?.time)} -> ${fmtUtc8(frames['4h'].at(-1)?.time)} open)`,
    bars1h: `${frames['1h'].length} (${fmtUtc8(frames['1h'][0]?.time)} -> ${fmtUtc8(frames['1h'].at(-1)?.time)} open)`,
    bars15m: `${frames['15m'].length} (${fmtUtc8(frames['15m'][0]?.time)} -> ${fmtUtc8(frames['15m'].at(-1)?.time)} open)`,
    stableReplayBars: 48,
  });

  const v10Trades = scanLiveForwardTrades(frames, 'BTC', { afterTs: startTs, nowSec: endTs, fullHistory: true, levelMode: 'v10' });
  const stableTrades = scanLiveForwardTrades(frames, 'BTC', { afterTs: startTs, nowSec: endTs, fullHistory: true, levelMode: 'stable' });

  const v10Flickers = countFlickers(frames['4h'], startTs, endTs, 'v10');
  const stableFlickers = countFlickers(frames['4h'], startTs, endTs, 'stable');

  const split = (list) => ({
    total: summarizeTrack(list),
    formal: summarizeTrack(list.filter((t) => !t.isCounterProbe)),
    probe: summarizeTrack(list.filter((t) => t.isCounterProbe)),
  });

  const v10Stats = split(v10Trades);
  const stableStats = split(stableTrades);

  console.log('\n=== 4H 关键位单根闪烁次数 (ON -> OFF -> ON) ===');
  console.log({ v10Flickers, stableFlickers, reductionPct: Number((((v10Flickers - stableFlickers) / v10Flickers) * 100).toFixed(1)) });

  console.log('\n=== computeTradeStats 实测汇总 ===');
  console.table([
    { plan: 'v10 合计', ...v10Stats.total },
    { plan: 'v10 正式', ...v10Stats.formal },
    { plan: 'v10 观察0.2%', ...v10Stats.probe },
    { plan: 'stable 合计', ...stableStats.total },
    { plan: 'stable 正式', ...stableStats.formal },
    { plan: 'stable 观察0.2%', ...stableStats.probe },
  ].map((r) => ({
    方案: r.plan,
    笔数: r.total,
    已平: r.closed,
    胜负: `${r.wins}W/${r.losses}L`,
    胜率: `${r.winRatePct}%`,
    总盈U: r.grossWinU,
    总亏U: r.grossLossU,
    净盈亏U: r.totalPnlU,
    PF: r.profitFactor,
    最大回撤U: r.maxDdU,
  })));

  const v10Map = new Map(v10Trades.map((t) => [tradeKey(t), t]));
  const stMap = new Map(stableTrades.map((t) => [tradeKey(t), t]));
  console.log('\n=== 逐笔差异（v10 有 / stable 无）===');
  for (const [k, t] of v10Map) {
    if (!stMap.has(k)) console.log(' -', formatTradeLine(t));
  }
  console.log('=== 逐笔差异（stable 有 / v10 无）===');
  for (const [k, t] of stMap) {
    if (!v10Map.has(k)) console.log(' +', formatTradeLine(t));
  }

  console.log('\n=== 2026-12-29 BTC 48697.2 与 10:00 15m 核对 ===');
  for (const iso of ['2026-12-29T04:00:00+08:00', '2026-12-29T08:00:00+08:00', '2026-12-29T12:00:00+08:00']) {
    const ts = Math.floor(Date.parse(iso) / 1000);
    const l10 = detectMajor4hLevels(frames['4h'], ts, 'BTC');
    const lst = detectStableMajor4hLevels(frames['4h'], ts, 'BTC');
    console.log(iso, {
      v10Has48697: l10.some((l) => Math.abs(l.price - 48697.2) < 5),
      stableHas48697: lst.some((l) => Math.abs(l.price - 48697.2) < 5),
      v10: l10.map((l) => `${l.role}:${l.price}`),
      stable: lst.map((l) => `${l.role}:${l.price}`),
    });
  }
  const ts1015 = Math.floor(Date.parse('2026-12-29T10:15:00+08:00') / 1000);
  const setup1015 = inspectClosedSetup(frames, 'BTC', ts1015);
  console.log('2026-12-29 10:15 closed setup:', {
    v10Candidate: setup1015.candidate ? setup1015.candidate.side : null,
    v10Zones: setup1015.zones,
    stableCandidate: setup1015.stableCandidate ? setup1015.stableCandidate.side : null,
    stableZones: setup1015.stableZones,
  });

  console.log('\n=== 历史 4H 观察回归样例（12/16, 12/24, 12/25）===');
  const tf4Full = analyzeSingleTimeframe(frames['4h'], '4h', { nowSec: endTs });
  const watches = detect4hWatchSignals(frames['4h'], tf4Full.osc, tf4Full.ema200, null, endTs);
  for (const iso of ['2026-12-16T20:00:00+08:00', '2026-12-24T20:00:00+08:00', '2026-12-25T16:00:00+08:00']) {
    const t = Math.floor(Date.parse(iso) / 1000);
    const w = watches.find((x) => x.time === t);
    console.log(iso, w ? {
      badge: w.badge,
      startTime: fmtUtc8(w.startTime),
      confirmedAt: fmtUtc8(w.confirmedAt),
      price: w.price,
      asOfEma200: w.asOfEma200 ? Number(w.asOfEma200.toFixed(2)) : null,
      asOfEma200Time: fmtUtc8(w.asOfEma200Time),
      ema200BeforeStart: w.asOfEma200Time != null ? (w.asOfEma200Time + 14400 <= w.startTime) : null,
      hitLevel: w.hitLevel,
      nearestLevel: w.nearestLevel,
    } : 'NOT FOUND');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
