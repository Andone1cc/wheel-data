// Isolated public-market replay. No exchange credentials, production endpoints or persistence.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { calcEMA, calcOscillator, detectMajor4hLevels, scanLiveForwardTrades, detect15mPattern } from '../src/cryptoQuant.js';
import { CAUSAL_ARCHIVE_BY_SYMBOL } from '../src/cryptoCausalArchive.js';

const utc8 = s => Date.parse('2026-' + s + ':00+08:00') / 1000;
const fmt = t => new Date((t+28800)*1000).toISOString().slice(5,16).replace('T',' ');
const start = utc8('10-01T00:00'), end = utc8('12-28T16:00'), event = utc8('12-25T16:00');
const log = (k, a) => console.log(k, JSON.stringify(a));
const rnd = n => +n.toFixed(3);
async function history(bar, sec, since, until) {
  const map = new Map();
  let cursor = until;
  while (cursor > since) {
    let rows;
    for (let i=0; i<4; i++) {
      try {
        const u = new URL('https://www.okx.com/api/v5/market/history-candles');
        u.search = new URLSearchParams({ instId:'BTC-USDT-SWAP', bar, after:String(cursor*1000), limit:'300' });
        const res = await fetch(u, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw Error('HTTP ' + res.status);
        const json = await res.json();
        if (json.code !== '0' || !json.data?.length) throw Error('OKX code ' + json.code + ' at ' + fmt(cursor));
        rows = json.data;
        break;
      } catch (err) {
        console.log('GET', bar, fmt(cursor), err.message);
        if (i === 3) throw err;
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
  log('DATA',[bar,bars.length,fmt(bars[0].time),fmt(bars.at(-1).time),createHash('sha256').update(JSON.stringify(bars)).digest('hex')]);
  return bars;
}
const c4 = await history('4H',14400,start-600*14400,end);
const c1 = await history('1H',3600,start-260*3600,end);
const c15 = await history('15m',900,start-260*900,end);
function crossCheck(rows,sec) {
  let maxDelta=0;
  for(const b of rows.filter(b=>b.time>=start)) {
    const i=(b.time-c15[0].time)/900, w=c15.slice(i,i+sec/900);
    const delta=Math.max(Math.abs(w[0].open-b.open),Math.abs(w.at(-1).close-b.close),
      Math.abs(Math.max(...w.map(x=>x.high))-b.high),Math.abs(Math.min(...w.map(x=>x.low))-b.low));
    maxDelta=Math.max(maxDelta,delta);
  }
  log('AGGREGATE',[sec,maxDelta]);
  assert(maxDelta < 0.11);
}
crossCheck(c4,14400);crossCheck(c1,3600);
const frames={'4h':c4,'1h':c1,'15m':c15};
function snap(bars,sec,from,to) {
  const e21=new Map(calcEMA(bars,21).map(x=>[x.time,x.value]));
  const e200=new Map(calcEMA(bars,200).map(x=>[x.time,x.value]));
  const osc=new Map(calcOscillator(bars).map(x=>[x.time,x]));
  for(const b of bars.filter(b=>b.time>=from&&b.time<to)){
    const o=osc.get(b.time);
    log('BAR'+sec,[fmt(b.time),b.open,b.high,b.low,b.close,rnd(e21.get(b.time)),rnd(e200.get(b.time)),o.rsi,o.value]);
  }
}
snap(c4,14400,event-10*86400,end);
snap(c1,3600,event-12*3600,event+32*3600);
snap(c15,900,event-6*3600,event+20*3600);
for(const close of [event,event+14400,event+28800]) {
  const lv=detectMajor4hLevels(c4,close,'BTC');
  log('LEVELS',[fmt(close),lv.map(l=>[l.kind,l.price,l.touchCount,l.hasMatureTouch,l.touches.map(t=>fmt(t.time))])]);
}
const trades=scanLiveForwardTrades(frames,'BTC',{nowSec:end,afterTs:start-1,fullHistory:true,archive:true});
for(const t of trades)log('TRADE',[t.dt,t.side,t.keyLevelLabel,t.isCounterProbe?'P':'T',t.signals,t.tfTable[1].pos,t.entry,t.sl,t.t1,t.t2,t.status,t.realizedR,t.tranches.map(k=>[k.tag,k.dt,k.entry,k.w,k.r,k.res,k.closed])]);
const prior=CAUSAL_ARCHIVE_BY_SYMBOL.BTC;
const matches=prior.filter(a=>trades.some(t=>a.ts===t.ts&&a.side===t.side&&a.entry===t.entry&&a.realizedR===t.realizedR));
log('MATCH',[matches.length,prior.length,prior.filter(t=>!matches.includes(t)).map(t=>t.id)]);
