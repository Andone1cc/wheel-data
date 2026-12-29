import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {scanLiveForwardTrades,detectMajor4hLevels,detectStableMajor4hLevels,computeTradeStats} from '../src/cryptoQuant.js';
import {scanLiveForwardTrades as baseline} from '../base/src/cryptoQuant.js';
import {writeFileSync} from 'node:fs';
const sym=process.argv[2];
const start=Date.parse('2026-10-01T00:00:00+08:00')/1000,end=Date.parse('2026-12-29T14:15:00+08:00')/1000;
const fmt=t=>new Date((t+28800)*1000).toISOString().slice(5,16);
async function history(bar, sec, since, until) {
  const map = new Map();
  let cursor = until;
  while (cursor > since) {
    let rows;
    for (let i=0; i<6; i++) {
      try {
        const u = new URL('https://www.okx.com/api/v5/market/history-candles');
        u.search = new URLSearchParams({ instId:sym+'-USDT-SWAP', bar, after:String(cursor*1000), limit:'300' });
        const res = await fetch(u, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw Error('HTTP ' + res.status);
        const json = await res.json();
        if (json.code !== '0' || !json.data?.length) throw Error('OKX code ' + json.code + ' at ' + fmt(cursor));
        rows = json.data;
        break;
      } catch (err) {
        console.log('GET', bar, fmt(cursor), err.message);
        if (i === 5) throw err;
        await delay(500 * 2**i);
      }
    }
    let next = cursor;
    for (const row of rows) {
      const [ms,open,high,low,close,volume] = row.map(Number);
      const time = ms/1000;
      assert(time % sec === 0 && low > 0 && low <= Math.min(open,close) && high >= Math.max(open,close));
      next = Math.min(next,time);
      if (time < since || time >= until || row[8] !== '1') continue;
      const b = {time,open,high,low,close,volume};
      if (map.has(time)) assert.deepEqual(map.get(time),b);
      map.set(time,b);
    }
    assert(next < cursor);
    cursor = next;
    await delay(160);
  }
  const bars = [...map.values()].sort((a,b)=>a.time-b.time);
  assert.equal(bars.length, (until-since)/sec, 'missing closed candles: '+bar);
  bars.forEach((b,i)=>assert.equal(b.time,since+i*sec));

  console.log('SERIES',sym,bar,bars.length,fmt(since),fmt(until),createHash('sha256').update(JSON.stringify(bars)).digest('hex'));
  return bars;
}
const tf={};
for(const [iv,d,n] of [['4h',14400,1199],['1h',3600,2699],['15m',900,9299]]){
 const until=Math.floor(end/d)*d;
 tf[iv]=await history(iv==='15m'?iv:iv.toUpperCase(),d,until-d*n,until);
}
if(process.argv.includes('--ui')){
 writeFileSync(process.env.RUNNER_TEMP+'/btc-ui.json',JSON.stringify({at:end,rows:Object.fromEntries(Object.entries(tf).map(([k,v])=>[k,v.slice(k==='4h'?-800:k==='1h'?-420:-900)]))}));
 process.exit(0);
}
const opts={fullHistory:true,nowSec:end,afterTs:start};
const old=baseline(tf,sym,opts),v10=scanLiveForwardTrades(tf,sym,opts),stable=scanLiveForwardTrades(tf,sym,{...opts,levelMode:'stable'});
assert.deepEqual(v10,old,'Production parity '+sym);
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
      ? detectStableMajor4hLevels(closed, closeTs, sym)
      : detectMajor4hLevels(closed, closeTs, sym);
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


const result={sym,parity:true};
for(const [mode,rows] of Object.entries({v10,stable})){
 const summary=list=>{const t=summarizeTrack(list);return [t.total,t.wins,t.losses,t.open,t.totalPnlU,t.maxDdU,t.profitFactor]};
 result[mode]={formal:summary(rows.filter(t=>!t.isCounterProbe)),probe:summary(rows.filter(t=>t.isCounterProbe)),flashes:countFlickers(tf['4h'],start,end,mode)};
 console.log('TRADES',sym,mode,JSON.stringify(rows.map(t=>[fmt(t.ts),t.side,t.isCounterProbe?'P':'T',t.status,t.realizedR,t.riskAcctPct])));
}
console.log('VERIFIED',JSON.stringify(result));
