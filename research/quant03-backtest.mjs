#!/usr/bin/env node
/**
 * QUANT-03 七标的（BTC/ETH/SOL/HYPE/BNB/XAU/XAG）同源逐根回测与实盘样例核对脚本
 * 只读公开行情（OKX history-candles 已收盘 K 线），不写生产存储、不触发推送。
 *
 * 用法：
 *   1) 读取已下载的 7 标的快照目录（内含 BTC.json ... XAG.json）：
 *      node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant03-backtest.mjs --dir /path/to/okx_7sym
 *   2) 直接从公开 OKX API 拉取 7 标的至指定目录并复跑：
 *      node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON research/quant03-backtest.mjs --fetch --dir /tmp/okx_7sym
 *
 * 可选参数：
 *   --symbols BTC,ETH,SOL,HYPE,BNB,XAU,XAG
 *   --start   2026-10-01T00:00:00+08:00
 *   --end     2026-12-29T18:45:00+08:00
 *   --json-out /tmp/quant03_report.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  analyzeSingleTimeframe,
  buildTiered4hHistory,
  computeTradeStats,
  detect4hWatchSignals,
  detectMajor4hLevels,
  detectTiered4hLevels,
  extractRaw4hLevelCandidates,
  inspectClosedSetup,
  scanLiveForwardTrades,
} from '../src/cryptoQuant.js';

const DEFAULT_SYMBOLS = ['BTC', 'ETH', 'SOL', 'HYPE', 'BNB', 'XAU', 'XAG'];

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--fetch') out.fetch = true;
    else if (a === '--dir') out.dir = argv[++i];
    else if (a === '--symbols') out.symbols = argv[++i];
    else if (a === '--start') out.start = argv[++i];
    else if (a === '--end') out.end = argv[++i];
    else if (a === '--json-out') out.jsonOut = argv[++i];
  }
  return out;
}

function fmtUtc8(sec) {
  if (!Number.isFinite(sec)) return '—';
  const d = new Date((sec + 8 * 3600) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function fetchOkxBars(sym, bar, targetCount, endMs) {
  const instId = `${sym}-USDT-SWAP`;
  const out = new Map();
  let after = String(endMs);
  for (let page = 0; page < 140 && out.size < targetCount; page += 1) {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=${bar}&limit=300&after=${after}`;
    const res = await fetch(url);
    const json = await res.json();
    const rows = Array.isArray(json?.data) ? json.data : [];
    if (!rows.length) break;
    let oldest = Infinity;
    for (const r of rows) {
      const tsMs = Number(r[0]);
      if (r[8] !== '1') continue; // 严格仅取已收盘 K 线
      const t = Math.floor(tsMs / 1000);
      out.set(t, { time: t, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] });
      if (tsMs < oldest) oldest = tsMs;
    }
    if (!Number.isFinite(oldest) || String(oldest) === after) break;
    after = String(oldest);
    await new Promise((r) => setTimeout(r, 100));
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}

async function loadSymbolData(sym, dir, doFetch, endMs) {
  const file = path.join(dir, `${sym}.json`);
  if (!doFetch && fs.existsSync(file)) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  if (!doFetch) {
    throw new Error(`找不到 ${file}，请传入正确 --dir 或启用 --fetch`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const b4 = await fetchOkxBars(sym, '4H', 1500, endMs);
  const b1 = await fetchOkxBars(sym, '1H', 3000, endMs);
  const b15 = await fetchOkxBars(sym, '15m', 9600, endMs);
  const payload = {
    symbol: sym,
    instId: `${sym}-USDT-SWAP`,
    source: 'OKX public history-candles (confirm=1)',
    fetchedAt: new Date().toISOString(),
    '4h': b4,
    '1h': b1,
    '15m': b15,
  };
  fs.writeFileSync(file, JSON.stringify(payload));
  return payload;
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
    total: stats.total,
    closed: stats.closed,
    open: stats.open,
    wins: stats.wins,
    losses: stats.losses,
    be: stats.be,
    winRatePct: stats.winRatePct,
    profitFactor: stats.profitFactor,
    totalR: stats.totalR,
    totalPnlU: stats.totalPnlU,
    grossWinU: Number(grossWinU.toFixed(2)),
    grossLossU: Number(grossLossU.toFixed(2)),
    maxDdU: Number(maxDdU.toFixed(2)),
  };
}

function analyze4hQuality(bars4h, sym, startTs, endTs) {
  const closed = bars4h.filter((b) => b.time + 14400 <= endTs);
  const tol = 0.005;
  const hasPrice = (list, p) => (list || []).some((x) => Math.abs(x.price - p) / p <= tol);

  const isRoleMislabel = (lv) => (
    ((lv.highCount || 0) >= 1 && (lv.lowCount || 0) === 0 && lv.role === 'SUP')
    || ((lv.lowCount || 0) >= 1 && (lv.highCount || 0) === 0 && lv.role === 'RES')
  );

  const fullHist = buildTiered4hHistory(closed, Infinity, sym);
  const octHist = buildTiered4hHistory(closed, Infinity, sym, { originCloseTs: startTs });
  const hist800 = buildTiered4hHistory(closed.slice(-800), Infinity, sym);
  const hist600 = buildTiered4hHistory(closed.slice(-600), Infinity, sym);

  const stateSig = (st) => (st?.formalLevels || [])
    .map((l) => `${l.code}:${l.tier}:${l.role}:${l.price}:${l.firstFormalTime}:${l.firstCandidateTime}`)
    .join('|');
  const last31 = closed.slice(-31);
  let diffOct31 = 0;
  let diff800_31 = 0;
  let diff600_31 = 0;
  for (const bar of last31) {
    const cts = bar.time + 14400;
    const base = stateSig(fullHist.byCloseTs.get(cts));
    if (stateSig(octHist.byCloseTs.get(cts)) !== base) diffOct31 += 1;
    if (stateSig(hist800.byCloseTs.get(cts)) !== base) diff800_31 += 1;
    if (stateSig(hist600.byCloseTs.get(cts)) !== base) diff600_31 += 1;
  }

  let prev2V10 = null;
  let prev1V10 = null;
  let prev2Tier = null;
  let prev1Tier = null;

  let v10Flickers = 0;
  let tierFlickers = 0;
  let v10RoleMislab = 0;
  let tierRoleMislab = 0;
  let v10NearMiss = 0;
  let tierFormalNearMiss = 0;
  let tierWithBNearMiss = 0;
  let v10FarSlotsSum = 0;
  let tierFarSlotsSum = 0;
  let barsEvaluated = 0;
  const confirmDelaysH = [];
  const formalDelaysH = [];

  for (let i = 40; i < closed.length; i += 1) {
    const closeTs = closed[i].time + 14400;
    if (closeTs < startTs) continue;
    const slice = closed.slice(0, i + 1);
    const spot = closed[i].close;
    const raw = extractRaw4hLevelCandidates(slice, sym);
    const v10 = detectMajor4hLevels(slice, closeTs, sym);
    const tiered = fullHist.byCloseTs.get(closeTs) || { formalLevels: [], bLevels: [] };
    const tf = tiered.formalLevels;
    const tb = tiered.bLevels;

    barsEvaluated += 1;

    // 1) 单根闪动（ON -> OFF -> ON）
    if (prev2V10 && prev1V10) {
      for (const lv of prev2V10) {
        if (!hasPrice(prev1V10, lv.price) && hasPrice(v10, lv.price)) v10Flickers += 1;
      }
    }
    if (prev2Tier && prev1Tier) {
      for (const lv of prev2Tier) {
        if (!hasPrice(prev1Tier, lv.price) && hasPrice(tf, lv.price)) tierFlickers += 1;
      }
    }
    prev2V10 = prev1V10;
    prev1V10 = v10;
    prev2Tier = prev1Tier;
    prev1Tier = tf;

    // 2) 纯高被标 SUP / 纯低被标 RES 的角色错误
    v10RoleMislab += v10.filter(isRoleMislabel).length;
    tierRoleMislab += [...tf, ...tb].filter(isRoleMislabel).length;

    // 3) 近现价（≤3%）强多触点（≥3 触、非穿烂）遗漏统计
    const strongNear = (raw?.scored || []).filter(
      (c) => Math.abs(c.price - spot) / spot <= 0.03 && c.touchCount >= 3 && c.bodyCross <= 2
    );
    for (const c of strongNear) {
      if (!hasPrice(v10, c.price)) v10NearMiss += 1;
      if (!hasPrice(tf, c.price)) {
        tierFormalNearMiss += 1;
        if (!hasPrice(tb, c.price)) tierWithBNearMiss += 1;
      }
    }

    // 4) 远端非极值（>12%）占槽均值
    v10FarSlotsSum += v10.filter((l) => !l.isRangeExtreme && Math.abs(l.price - spot) / spot > 0.12).length;
    tierFarSlotsSum += tf.filter((l) => !l.isRangeExtreme && Math.abs(l.price - spot) / spot > 0.12).length;

    // 5) 候选确认延迟（firstCandidateTime - refTouch.time）与正式入选延迟（firstFormalTime - refTouch.time）
    for (const lv of tf) {
      if (!lv.touches?.length) continue;
      const sortedT = [...lv.touches].sort((a, b) => a.time - b.time);
      const refTouch = lv.touches.length >= 2 ? sortedT[1] : sortedT[0];
      if (!Number.isFinite(refTouch?.time)) continue;
      if (Number.isFinite(lv.firstCandidateTime) && lv.firstCandidateTime >= refTouch.time) {
        confirmDelaysH.push((lv.firstCandidateTime - refTouch.time) / 3600);
      }
      if (Number.isFinite(lv.firstFormalTime) && lv.firstFormalTime >= refTouch.time) {
        formalDelaysH.push((lv.firstFormalTime - refTouch.time) / 3600);
      }
    }
  }

  const statsOf = (arr) => {
    arr.sort((a, b) => a - b);
    return {
      avg: arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(1)) : 0,
      p50: arr.length ? Number(arr[Math.floor(arr.length * 0.5)].toFixed(1)) : 0,
      p90: arr.length ? Number(arr[Math.floor(arr.length * 0.9)].toFixed(1)) : 0,
    };
  };

  return {
    barsEvaluated,
    v10Flickers,
    tierFlickers,
    v10RoleMislab,
    tierRoleMislab,
    v10NearMiss,
    tierFormalNearMiss,
    tierWithBNearMiss,
    v10AvgFarSlots: barsEvaluated ? Number((v10FarSlotsSum / barsEvaluated).toFixed(2)) : 0,
    tierAvgFarSlots: barsEvaluated ? Number((tierFarSlotsSum / barsEvaluated).toFixed(2)) : 0,
    confirmDelayH: statsOf(confirmDelaysH),
    formalEntryDelayH: statsOf(formalDelaysH),
    originDriftLast31: { octVsFull: diffOct31, win800VsFull: diff800_31, win600VsFull: diff600_31 },
  };
}

function diffTrades(v10Trades, tierTrades) {
  const keyOf = (t) => `${t.ts}:${t.side}:${t.isCounterProbe ? 'P' : 'F'}`;
  const vMap = new Map(v10Trades.map((t) => [keyOf(t), t]));
  const tMap = new Map(tierTrades.map((t) => [keyOf(t), t]));
  const onlyTier = [];
  const onlyV10 = [];
  const fmt = (t) => ({
    id: t.id,
    time: fmtUtc8(t.ts),
    side: t.side,
    track: t.isCounterProbe ? 'probe' : 'formal',
    level: t.keyLevelPrice ?? null,
    levelLabel: t.keyLevelLabel ?? '',
    status: t.status,
    realizedR: t.realizedR,
    riskPct: t.riskAcctPct,
  });
  for (const [k, t] of tMap) {
    if (!vMap.has(k)) onlyTier.push(fmt(t));
  }
  for (const [k, t] of vMap) {
    if (!tMap.has(k)) onlyV10.push(fmt(t));
  }
  return { onlyTier, onlyV10 };
}

export function inspectNamedCases(datasets, endTsCap = Math.floor(Date.parse('2026-12-29T18:45:00+08:00') / 1000)) {
  const cases = {};
  const capTs = Number.isFinite(endTsCap)
    ? endTsCap
    : Math.floor(Date.parse('2026-12-29T18:45:00+08:00') / 1000);
  const caseCutoff = (iso) => Math.min(Math.floor(Date.parse(iso) / 1000), capTs);
  const closed4hUpTo = (bars4, limitTs) => (bars4 || []).filter((bar) => bar.time + 14400 <= limitTs);
  const closed1hUpTo = (bars1, limitTs) => (bars1 || []).filter((bar) => bar.time + 3600 <= limitTs);
  const closed15mUpTo = (bars15, limitTs) => (bars15 || []).filter((bar) => bar.time + 900 <= limitTs);

  // 1) BTC 48697.1667 on 12/29 04:00, 08:00, 12:00, 16:00 + 10:15 15m low 48676.5
  if (datasets.BTC) {
    const b = datasets.BTC;
    const timeline = [];
    for (const hh of ['04:00', '08:00', '12:00', '16:00']) {
      const ts = caseCutoff(`2026-12-29T${hh}:00+08:00`);
      const c4 = closed4hUpTo(b['4h'], ts);
      if (c4.length < 40) {
        timeline.push({ closeTime: `2026-12-29 ${hh}`, verifiable: false, reason: 'insufficient_closed_4h_bars' });
        continue;
      }
      const v10 = detectMajor4hLevels(c4, ts, 'BTC');
      const tr = detectTiered4hLevels(c4, ts, 'BTC');
      const hitV = v10.find((l) => Math.abs(l.price - 48697.1667) < 5);
      const hitT = tr.formalLevels.find((l) => Math.abs(l.price - 48697.1667) < 5);
      timeline.push({
        closeTime: `2026-12-29 ${hh}`,
        verifiable: true,
        lastClosed4hCloseUtc8: fmtUtc8(c4[c4.length - 1].time + 14400),
        v10Has48697: Boolean(hitV),
        v10Count: v10.length,
        tieredHas48697: Boolean(hitT),
        tieredTier: hitT?.tier || null,
        tieredStatus: hitT?.stability?.status || null,
        tieredFirstVisible: hitT ? fmtUtc8(hitT.firstVisibleTime) : null,
      });
    }
    const ts1015 = caseCutoff('2026-12-29T10:15:00+08:00');
    const b1015 = {
      '4h': closed4hUpTo(b['4h'], ts1015),
      '1h': closed1hUpTo(b['1h'], ts1015),
      '15m': closed15mUpTo(b['15m'], ts1015),
    };
    const setup1015 = inspectClosedSetup(b1015, 'BTC', ts1015);
    const bar1000 = b1015['15m'].find((x) => x.time === Math.floor(Date.parse('2026-12-29T10:00:00+08:00') / 1000));
    cases.btc48697 = {
      timeline,
      bar1000: bar1000 ? { open: bar1000.open, low: bar1000.low, close: bar1000.close } : null,
      v10ZonesAt1015: setup1015.zones,
      tieredZonesAt1015: setup1015.tieredZones,
      v10CandidateAt1015: Boolean(setup1015.candidate),
      tieredCandidateAt1015: Boolean(setup1015.tieredCandidate),
    };

    // BTC historical watch replay: 12/16 20:00, 12/24 20:00, 12/25 16:00（同时输出 v10 与三级独立共振口径）
    const watchCutoff = caseCutoff('2026-12-29T16:00:00+08:00');
    const bWatch4h = closed4hUpTo(b['4h'], watchCutoff);
    const an4 = analyzeSingleTimeframe(bWatch4h, '4h', { nowSec: watchCutoff, includeTiered: true });
    const watches = an4?.watchSignals4h || [];
    const pickWatch = (iso) => {
      const target = Math.floor(Date.parse(iso) / 1000);
      const w = watches.find((x) => x.time === target || x.startTime === target);
      if (!w) return null;
      return {
        id: w.id,
        startTime: fmtUtc8(w.startTime),
        peakTime: fmtUtc8(w.time),
        confirmedAt: fmtUtc8(w.confirmedAt),
        price: w.price,
        badge: w.badge,
        hitLevel: w.hitLevel,
        nearestLevel: w.nearestLevel,
        tieredWatch: w.tieredWatch,
        asOfEma200: w.asOfEma200 ? Number(w.asOfEma200.toFixed(2)) : null,
        asOfEma200Time: fmtUtc8(w.asOfEma200Time),
        asOfLevelsCount: w.asOfLevels?.length || 0,
        asOfTieredLevelsCount: w.asOfTieredLevels?.length || 0,
        asOfBLevelsCount: w.asOfBLevels?.length || 0,
      };
    };
    cases.btcHistoricalReplay = {
      cutoffUtc8: fmtUtc8(watchCutoff),
      '12/16 20:00': pickWatch('2026-12-16T20:00:00+08:00'),
      '12/24 20:00': pickWatch('2026-12-24T20:00:00+08:00'),
      '12/25 16:00': pickWatch('2026-12-25T16:00:00+08:00'),
    };
  }

  // 2) SOL 60.365（严格截止至已收盘 4H <= min(2026-12-29 16:00 UTC+8, endTsCap)，严禁传 Infinity 引入未收盘 4H）
  if (datasets.SOL) {
    const solCutoff = caseCutoff('2026-12-29T16:00:00+08:00');
    const s = closed4hUpTo(datasets.SOL['4h'], solCutoff);
    if (s.length < 40) {
      cases.sol60365 = { verifiable: false, cutoffUtc8: fmtUtc8(solCutoff), reason: 'insufficient_closed_4h_bars' };
    } else {
      const v10 = detectMajor4hLevels(s, solCutoff, 'SOL');
      const tr = detectTiered4hLevels(s, solCutoff, 'SOL');
      const formalMatch = tr.formalLevels.find((l) => Math.abs(l.price - 60.365) < 0.2) || null;
      const bMatch = tr.bLevels.find((l) => Math.abs(l.price - 60.365) < 0.2) || null;
      cases.sol60365 = {
        verifiable: true,
        cutoffUtc8: fmtUtc8(solCutoff),
        lastClosed4hOpenUtc8: fmtUtc8(s[s.length - 1].time),
        lastClosed4hCloseUtc8: fmtUtc8(s[s.length - 1].time + 14400),
        v10Has60365: v10.some((l) => Math.abs(l.price - 60.365) < 0.2),
        v10Far6986: v10.some((l) => Math.abs(l.price - 69.8633) < 0.2),
        tieredFormalMatch: formalMatch ? {
          code: formalMatch.code,
          tier: formalMatch.tier,
          role: formalMatch.role,
          kind: formalMatch.kind,
          flipStatus: formalMatch.flipStatus,
          price: formalMatch.price,
          bandLow: formalMatch.bandLow,
          bandHigh: formalMatch.bandHigh,
          firstFormalTime: formalMatch.firstFormalTime,
          firstCandidateTime: formalMatch.firstCandidateTime,
        } : null,
        tieredBMatch: bMatch ? {
          code: bMatch.code,
          tier: bMatch.tier,
          role: bMatch.role,
          price: bMatch.price,
          dropReason: bMatch.dropReason,
        } : null,
        tieredFarCount: tr.formalLevels.filter((l) => !l.isRangeExtreme && l.distSpot > 0.12).length,
      };
    }
  }

  // 3) XAU 3586.27（严格截止至已收盘 4H <= min(2026-12-29 16:00 UTC+8, endTsCap)）
  if (datasets.XAU) {
    const xauCutoff = caseCutoff('2026-12-29T16:00:00+08:00');
    const x = closed4hUpTo(datasets.XAU['4h'], xauCutoff);
    if (x.length < 40) {
      cases.xau3586 = { verifiable: false, cutoffUtc8: fmtUtc8(xauCutoff), reason: 'insufficient_closed_4h_bars' };
    } else {
      const v10 = detectMajor4hLevels(x, xauCutoff, 'XAU');
      const tr = detectTiered4hLevels(x, xauCutoff, 'XAU');
      const hitB = tr.bLevels.find((l) => Math.abs(l.price - 3586.2667) < 2);
      const hitF = tr.formalLevels.find((l) => Math.abs(l.price - 3586.2667) < 2);
      cases.xau3586 = {
        verifiable: true,
        cutoffUtc8: fmtUtc8(xauCutoff),
        lastClosed4hOpenUtc8: fmtUtc8(x[x.length - 1].time),
        lastClosed4hCloseUtc8: fmtUtc8(x[x.length - 1].time + 14400),
        v10Has3586: v10.some((l) => Math.abs(l.price - 3586.2667) < 2),
        tieredFormalHas3628: tr.formalLevels.some((l) => Math.abs(l.price - 3628.1857) < 2),
        tieredFormalMatch: hitF ? {
          code: hitF.code,
          tier: hitF.tier,
          role: hitF.role,
          price: hitF.price,
          firstFormalTime: hitF.firstFormalTime,
          firstCandidateTime: hitF.firstCandidateTime,
        } : null,
        tieredBMatch: hitB ? {
          code: hitB.code,
          tier: hitB.tier,
          role: hitB.role,
          price: hitB.price,
          bandLow: hitB.bandLow,
          bandHigh: hitB.bandHigh,
          touchCount: hitB.touchCount,
          dropReason: hitB.dropReason,
          observationOnly: hitB.observationOnly,
          firstFormalTime: hitB.firstFormalTime,
          firstCandidateTime: hitB.firstCandidateTime,
        } : null,
      };
    }
  }

  // 4) HYPE 68.0615（每时间点均严格受 capTs 约束）
  if (datasets.HYPE) {
    const h = datasets.HYPE['4h'];
    const snaps = [];
    for (const hh of ['00:00', '04:00', '16:00']) {
      const ts = caseCutoff(`2026-12-29T${hh}:00+08:00`);
      const ch = closed4hUpTo(h, ts);
      if (ch.length < 40) {
        snaps.push({ closeTime: `2026-12-29 ${hh}`, verifiable: false, reason: 'insufficient_closed_4h_bars' });
        continue;
      }
      const v10 = detectMajor4hLevels(ch, ts, 'HYPE').find((l) => Math.abs(l.price - 68.0615) < 0.2);
      const tr = detectTiered4hLevels(ch, ts, 'HYPE');
      const tf = tr.formalLevels.find((l) => Math.abs(l.price - 68.0615) < 0.2);
      const tb = tr.bLevels.find((l) => Math.abs(l.price - 68.0615) < 0.2);
      const tl = tf || tb;
      snaps.push({
        closeTime: `2026-12-29 ${hh}`,
        verifiable: true,
        lastClosed4hCloseUtc8: fmtUtc8(ch[ch.length - 1].time + 14400),
        v10: v10 ? { role: v10.role, kind: v10.kind, highCount: v10.highCount, lowCount: v10.lowCount } : null,
        tiered: tl ? { code: tl.code, tier: tl.tier, role: tl.role, kind: tl.kind, flipStatus: tl.flipStatus, dropReason: tl.dropReason || null } : null,
      });
    }
    cases.hype6806 = snaps;
  }

  // 5) XAG 43.0817（严格截止至已收盘 4H <= min(2026-12-29 16:00 UTC+8, endTsCap)）
  if (datasets.XAG) {
    const xagCutoff = caseCutoff('2026-12-29T16:00:00+08:00');
    const g = closed4hUpTo(datasets.XAG['4h'], xagCutoff);
    if (g.length < 40) {
      cases.xag4308 = { verifiable: false, cutoffUtc8: fmtUtc8(xagCutoff), reason: 'insufficient_closed_4h_bars' };
    } else {
      const tr = detectTiered4hLevels(g, xagCutoff, 'XAG');
      const lv = tr.formalLevels.find((l) => Math.abs(l.price - 43.0817) < 0.1);
      cases.xag4308 = lv ? {
        verifiable: true,
        cutoffUtc8: fmtUtc8(xagCutoff),
        lastClosed4hOpenUtc8: fmtUtc8(g[g.length - 1].time),
        lastClosed4hCloseUtc8: fmtUtc8(g[g.length - 1].time + 14400),
        code: lv.code,
        tier: lv.tier,
        role: lv.role,
        flipStatus: lv.flipStatus,
        price: lv.price,
        bandLow: lv.bandLow,
        bandHigh: lv.bandHigh,
        bandWidthPct: lv.bandWidthPct,
        centerToBandLowPct: lv.centerToBandLowPct,
        centerToBandHighPct: lv.centerToBandHighPct,
        touchCount: lv.touchCount,
        firstFormalTime: lv.firstFormalTime,
        firstCandidateTime: lv.firstCandidateTime,
        firstVisible: fmtUtc8(lv.firstVisibleTime),
      } : {
        verifiable: true,
        cutoffUtc8: fmtUtc8(xagCutoff),
        lastClosed4hOpenUtc8: fmtUtc8(g[g.length - 1].time),
        lastClosed4hCloseUtc8: fmtUtc8(g[g.length - 1].time + 14400),
        matched: false,
      };
    }
  }

  return cases;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dir = args.dir || '/tmp/okx_7sym';
  const symbols = (args.symbols ? args.symbols.split(',') : DEFAULT_SYMBOLS).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const startTs = Math.floor(Date.parse(args.start || '2026-10-01T00:00:00+08:00') / 1000);
  const endMs = args.end ? Date.parse(args.end) : Date.parse('2026-12-29T18:45:00+08:00');
  const endTsCap = Math.floor(endMs / 1000);

  const datasets = {};
  const perSymbol = {};
  const allV10Formal = [];
  const allV10Probe = [];
  const allTierFormal = [];
  const allTierProbe = [];

  for (const sym of symbols) {
    const t0 = Date.now();
    const data = await loadSymbolData(sym, dir, Boolean(args.fetch), endMs);

    const c4 = data['4h'].filter((b) => b.time + 14400 <= endTsCap);
    const c1 = data['1h'].filter((b) => b.time + 3600 <= endTsCap);
    const c15 = data['15m'].filter((b) => b.time + 900 <= endTsCap);
    const last15Close = c15.length ? c15[c15.length - 1].time + 900 : endTsCap;
    const tf = { '4h': c4, '1h': c1, '15m': c15 };
    // 严格仅将已收盘且受 endTsCap 截断的数据写入 datasets，彻底隔绝未收盘 K 线流入样例检查
    datasets[sym] = tf;

    const quality = analyze4hQuality(c4, sym, startTs, last15Close);
    const scanOptsBase = {
      afterTs: startTs - 1,
      probeAfterTs: startTs - 1,
      fullHistory: true,
      nowSec: last15Close,
      idPrefix: 'T',
      probeIdPrefix: 'TP',
    };
    const v10Trades = scanLiveForwardTrades(tf, sym, { ...scanOptsBase, levelMode: 'v10' });
    const tierTrades = scanLiveForwardTrades(tf, sym, { ...scanOptsBase, levelMode: 'tiered' });

    const v10F = v10Trades.filter((t) => !t.isCounterProbe);
    const v10P = v10Trades.filter((t) => Boolean(t.isCounterProbe));
    const tierF = tierTrades.filter((t) => !t.isCounterProbe);
    const tierP = tierTrades.filter((t) => Boolean(t.isCounterProbe));

    allV10Formal.push(...v10F);
    allV10Probe.push(...v10P);
    allTierFormal.push(...tierF);
    allTierProbe.push(...tierP);

    perSymbol[sym] = {
      coverage: {
        bars4h: c4.length,
        bars1h: c1.length,
        bars15m: c15.length,
        firstOpen4hUtc8: c4.length ? fmtUtc8(c4[0].time) : null,
        lastClose4hUtc8: c4.length ? fmtUtc8(c4[c4.length - 1].time + 14400) : null,
        firstOpen1hUtc8: c1.length ? fmtUtc8(c1[0].time) : null,
        lastClose1hUtc8: c1.length ? fmtUtc8(c1[c1.length - 1].time + 3600) : null,
        firstOpen15mUtc8: c15.length ? fmtUtc8(c15[0].time) : null,
        lastClose15mUtc8: c15.length ? fmtUtc8(c15[c15.length - 1].time + 900) : null,
        startUtc8: fmtUtc8(startTs),
        endUtc8: fmtUtc8(last15Close),
      },
      quality,
      v10: { total: summarizeTrack(v10Trades), formal: summarizeTrack(v10F), probe: summarizeTrack(v10P) },
      tiered: { total: summarizeTrack(tierTrades), formal: summarizeTrack(tierF), probe: summarizeTrack(tierP) },
      diffs: diffTrades(v10Trades, tierTrades),
      elapsedMs: Date.now() - t0,
    };
    console.log(
      `[${sym}] ${((Date.now() - t0) / 1000).toFixed(1)}s | bars 4h=${c4.length} 1h=${c1.length} 15m=${c15.length}`
      + ` | flicker ${quality.v10Flickers}->${quality.tierFlickers} | roleErr ${quality.v10RoleMislab}->${quality.tierRoleMislab} | nearMiss ${quality.v10NearMiss}->F:${quality.tierFormalNearMiss}/F+B:${quality.tierWithBNearMiss}`
      + ` | Formal ${v10F.length}(${perSymbol[sym].v10.formal.totalPnlU}U PF ${perSymbol[sym].v10.formal.profitFactor})->${tierF.length}(${perSymbol[sym].tiered.formal.totalPnlU}U PF ${perSymbol[sym].tiered.formal.profitFactor})`
      + ` | Probe ${v10P.length}(${perSymbol[sym].v10.probe.totalPnlU}U)->${tierP.length}(${perSymbol[sym].tiered.probe.totalPnlU}U)`
    );
  }

  const aggregateQuality = Object.values(perSymbol).reduce((acc, s) => {
    acc.barsEvaluated += s.quality.barsEvaluated;
    acc.v10Flickers += s.quality.v10Flickers;
    acc.tierFlickers += s.quality.tierFlickers;
    acc.v10RoleMislab += s.quality.v10RoleMislab;
    acc.tierRoleMislab += s.quality.tierRoleMislab;
    acc.v10NearMiss += s.quality.v10NearMiss;
    acc.tierFormalNearMiss += s.quality.tierFormalNearMiss;
    acc.tierWithBNearMiss += s.quality.tierWithBNearMiss;
    return acc;
  }, {
    barsEvaluated: 0,
    v10Flickers: 0,
    tierFlickers: 0,
    v10RoleMislab: 0,
    tierRoleMislab: 0,
    v10NearMiss: 0,
    tierFormalNearMiss: 0,
    tierWithBNearMiss: 0,
  });

  const report = {
    generatedAt: new Date().toISOString(),
    window: { startUtc8: fmtUtc8(startTs), endCapUtc8: fmtUtc8(endTsCap) },
    symbols,
    aggregate: {
      quality: aggregateQuality,
      v10: { total: summarizeTrack([...allV10Formal, ...allV10Probe]), formal: summarizeTrack(allV10Formal), probe: summarizeTrack(allV10Probe) },
      tiered: { total: summarizeTrack([...allTierFormal, ...allTierProbe]), formal: summarizeTrack(allTierFormal), probe: summarizeTrack(allTierProbe) },
    },
    perSymbol,
    namedCases: inspectNamedCases(datasets, endTsCap),
  };

  console.log('\n=== 7-SYMBOL AGGREGATE ===');
  console.log('Quality:', JSON.stringify(report.aggregate.quality));
  console.log('V10 Formal:   ', JSON.stringify(report.aggregate.v10.formal));
  console.log('Tiered Formal:', JSON.stringify(report.aggregate.tiered.formal));
  console.log('V10 Probe:    ', JSON.stringify(report.aggregate.v10.probe));
  console.log('Tiered Probe: ', JSON.stringify(report.aggregate.tiered.probe));

  if (args.jsonOut) {
    fs.writeFileSync(args.jsonOut, JSON.stringify(report, null, 2));
    console.log(`\nSaved JSON report -> ${args.jsonOut}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
