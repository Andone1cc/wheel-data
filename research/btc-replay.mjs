// Isolated public-market replay. No exchange credentials, production endpoints or persistence.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { detect15mPattern, inspectClosedSetup, calcEMA, calcOscillator, detectMajor4hLevels, scanLiveForwardTrades } from '../src/cryptoQuant.js';
import { CAUSAL_ARCHIVE_BY_SYMBOL } from '../src/cryptoCausalArchive.js';

import { scanLiveForwardTrades as baseline } from '../src/cryptoQuant.before.js';
import { shadowFirstWeight } from '../src/cryptoSnapshot.mjs';
// Against PR #3 b5fe55327ec2f0f401d3559aaed4fa3b19fad6ce and baseline ea3d72153a8e89c44bbfd23647584a1251cab0ed.
const utc8 = s => Date.parse('2026-' + s + ':00+08:00') / 1000;
const fmt = t => new Date((t+28800)*1000).toISOString().slice(5,16).replace('T',' ');
const earlier = process.argv.includes('--q3');
const start = utc8(earlier?'07-01T00:00':'10-01T00:00'), end = utc8(earlier?'10-01T00:00':'12-28T16:00'), event = utc8('12-25T16:00');
const months=earlier?['07','08','09']:['10','11','12'];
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
if(!earlier){
snap(c4,14400,event-10*86400,end);
snap(c1,3600,event-12*3600,event+32*3600);
snap(c15,900,event-6*3600,event+20*3600);
for(const close of [event,event+14400,event+28800]) {
  const lv=detectMajor4hLevels(c4,close,'BTC');
  log('LEVELS',[fmt(close),lv.map(l=>[l.kind,l.price,l.touchCount,l.hasMatureTouch,l.touches.map(t=>fmt(t.time))])]);
}
}
const trades=scanLiveForwardTrades(frames,'BTC',{nowSec:end,afterTs:start-1,fullHistory:true,archive:true});
const control=baseline(frames,'BTC',{nowSec:end,afterTs:start-1,fullHistory:true,archive:true});
assert.deepEqual(trades,control,'unexpected v10 trade change');
log('PARITY',[earlier?'Q3':'Q4',trades.length,control.length]);
for(const t of trades)log('TRADE',[t.dt,t.side,t.keyLevelLabel,t.isCounterProbe?'P':'T',t.signals,t.tfTable[1].pos,t.entry,t.sl,t.t1,t.t2,t.status,t.realizedR,t.tranches.map(k=>[k.tag,k.dt,k.entry,k.w,k.r,k.res,k.closed])]);
if(!earlier){
const prior=CAUSAL_ARCHIVE_BY_SYMBOL.BTC;
const matches=prior.filter(a=>trades.some(t=>a.ts===t.ts&&a.side===t.side&&a.entry===t.entry&&a.realizedR===t.realizedR));
log('MATCH',[matches.length,prior.length,prior.filter(t=>!matches.includes(t)).map(t=>t.id)]);

assert.equal(matches.length,prior.length);
}

const ema = (bars,n=21)=>new Map(calcEMA(bars,n).map(x=>[x.time,x.value]));
const e4=ema(c4), slow4=ema(c4,200), e1=ema(c1), e15=ema(c15);
const closedAt=(bars,sec,t)=>bars[Math.floor((t-bars[0].time)/sec)-1];
const levelsCache=new Map();
function levelsAt(ts){
  const t=Math.floor(ts/14400)*14400;
  if(!levelsCache.has(t)) levelsCache.set(t,detectMajor4hLevels(c4.filter(b=>b.time+14400<=t),t,'BTC').filter(x=>x.hasMatureTouch));
  return levelsCache.get(t);
}
if(!earlier){
let raw=[];
for(let t=event;t<=event+20*3600;t+=900){
  const snap=inspectClosedSetup(frames,'BTC',t);
  assert(!snap.reason,snap.reason);
  const p=snap.tf15.pattern15m, m=p?.doubleTop;
  if(t===event+5*3600+900){
    log('OBSERVE',[fmt(t),snap.zones,snap.candidate?.side]);
    assert.ok(snap.zones.some(z=>z.zone==='WATCH' && z.side==='SHORT' && z.rightGap>.008));
    assert.equal(snap.candidate,null);
  }
  if(snap.candidate) raw.push([fmt(t),snap.candidate.side]);
  if(t<=event+6*3600 && (p?.emaCross?.barsAgo===0||t===event||m)){
    log('CHECK',[fmt(t),m&&[m.h1.price,m.trough.price,m.h2.price],p?.emaCross?.side,p?.emaCross?.barsAgo,snap.candidate?.side]);
  }
}
log('RAW',[raw.length,raw]);
}

// Units are planned risk per full setup, not percent equity. Exit price is the final half after T1.
function account(id,d,legs,sl,t1){
  const t=legs[0].ts+900, done=legs.every(x=>x.closed);
  let gross=0,turn=0;
  if(done) for(const x of legs){
    const ex=x.hitT1?(t1+x.exitPrice)/2:x.exitPrice;
    const risk=d*(x.entry-sl);
    assert(risk>0 && Number.isFinite(ex) && x.exitTs>x.ts);
    gross+=x.w*d*(ex-x.entry)/risk;
    turn+=x.w*(x.entry+ex)/risk;
  }
  return {id,t,d,legs,done,until:done?Math.max(...legs.map(x=>x.exitTs))+900:Infinity,
    gross,net:bp=>gross-turn*bp/10000};
}
const formal=trades.filter(x=>!x.isCounterProbe);
function overlay(list,threshold=null){
  const out=[];
  for(const t of list){
    const d=t.side==='LONG'?1:-1, legs=[];
    for(const x of t.tranches){
      if(threshold!==null){
        const h=closedAt(c1,3600,x.ts+900);
        if(x.tag==='A' && (t.regime!=='4H 顺势'||d*(x.entry-e1.get(h.time))<=0)) continue;
        if(x.tag==='C'&&!legs.length) continue;
        if(d*(t.t2-x.entry)/Math.abs(x.entry-t.sl)<threshold) continue;
      }
      legs.push(x);
    }
    if(legs.length) out.push(account('base',d,legs,t.sl,t.t1));
  }
  return out;
}
const base=overlay(formal), filtered=overlay(formal,1.6);
function report(name,arr,detail=false){
  const closed=arr.filter(x=>x.done).sort((a,b)=>a.until-b.until);
  const sum=f=>rnd(closed.reduce((s,x)=>s+f(x),0));
  let eq=0,hi=0,dd=0;
  for(const x of closed){
    eq+=x.net(5);hi=Math.max(hi,eq);dd=Math.max(dd,hi-eq);
  }
  log('RESULT',[name,closed.length,arr.length-closed.length,closed.filter(x=>x.net(5)>0).length,
    sum(x=>x.gross),...[5,7,10].map(bp=>sum(x=>x.net(bp))),rnd(dd),
    ...months.map(m=>sum(x=>fmt(x.t).startsWith(m)?x.net(5):0))]);
  if(detail)for(const x of arr) log('LEG',[name,fmt(x.t),x.d,x.legs.map(k=>[k.tag,k.entry]),x.done?fmt(x.until):null,x.done?rnd(x.net(5)):null]);
}
report('v10',base,true);
const reduced=formal.map(t=>({...t,tranches:t.tranches.map(x=>{
  if(x.tag!=='A')return x;
  const h=closedAt(c1,3600,x.ts+900);
  const w=shadowFirstWeight({side:t.side,isTrend:t.regime==='4H 顺势',entry:x.entry},e1.get(h.time));
  assert.ok(w===.125 || w===.25);
  return {...x,w};
})}));
report('shadow A',overlay(reduced),true);
report('probe',overlay(trades.filter(t=>t.isCounterProbe)));
report('A',filtered,true);
for(const rr of [1.4,1.8]) report('A'+rr,overlay(formal,rr));

// New entries: first neckline break after two confirmed pivots. Later bars are only used in settle().
function settle({i,d,sl,entry,tag='flip',w=.5}){
  const r=d*(entry-sl), t1=entry+1.5*d*r, t2=entry+2*d*r;
  assert(r>0);
  const leg={tag,entry,ts:c15[i].time,w,closed:false,hitT1:false};
  for(let j=i+1;j<c15.length;j++){
    const b=c15[j], stop=leg.hitT1?entry:sl;
    const worst=d===1?b.low:b.high, best=d===1?b.high:b.low;
    if(d*(worst-stop)<=0){
      leg.exitPrice=stop;
    }else{
      if(d*(best-t1)>=0) leg.hitT1=true;
      if(d*(best-t2)<0)continue;
      leg.exitPrice=t2;
    }
    leg.closed=true;leg.exitTs=b.time;break;
  }
  return account(tag,d,[leg],sl,t1);
}
function pivots(rows,i,d,width,n){
  const val=b=>d===1?b.low:b.high, pts=[];
  for(let j=i-width;j>=Math.max(width,i-n)&&pts.length<2;j--){
    if(rows.slice(j-width,j+width+1).every((b,k)=>k===width||d*(val(b)-val(rows[j]))>0))pts.unshift(j);
  }
  return pts;
}
const near=[], flips=[], engineNear=[];
for(let i=260;i<c15.length;i++){
  const b=c15[i], t=b.time+900, entry=b.close;
  const h4=closedAt(c4,14400,t), h1=closedAt(c1,3600,t);
  const d=entry>slow4.get(h4.time)?1:-1;
  if(d*(e4.get(h4.time)-slow4.get(h4.time))<=0||d*(entry-e15.get(b.time))<=0)continue;
  // The existing engine can see broader swings than the two most recent 2+2 pivots.
  // Keep both definitions distinct. Reconstruct the exact 260-bar window for the engine.
  if(d*(c15[i-1].close-e15.get(c15[i-1].time))<=0){
    const w=c15.slice(i-259,i+1);
    const pattern=detect15mPattern(w,calcEMA(w,21),calcOscillator(w));
    const pat=d===1?pattern.doubleBottom:pattern.doubleTop;
    if(pat && pattern.emaCross?.barsAgo===0 && pattern.emaCross?.side===(d===1?'LONG':'SHORT')){
      const left=d===1?pat.l1:pat.h1, right=d===1?pat.l2:pat.h2;
      const neck=(d===1?pat.peak:pat.trough).price;
      const ext=d===1?Math.min(left.price,right.price):Math.max(left.price,right.price);
      const sl=ext*(1-d*.003), risk=d*(entry-sl);
      const lv=levelsAt(left.time).filter(l=>d*(entry-l.price)>0)
        .sort((u,v)=>Math.abs(u.price-ext)-Math.abs(v.price-ext))[0];
      const opp=levelsAt(t).map(l=>d*(l.price-entry)).filter(x=>x>0);
      if(lv && opp.length && risk/entry>=.004 && risk/entry<=.065 &&
        Math.abs(ext/lv.price-1)<=.0065 && Math.abs(right.price/lv.price-1)<=.012 &&
        d*(entry-neck)>0 && i-(right.time-c15[0].time)/900<=6 &&
        w.slice(right.index,-1).every(x=>d*(x.close-neck)<=0)){
          engineNear.push({i,d,sl,entry,neck,lv,room:Math.min(...opp)/risk,tag:'engineBreak'});
      }
    }
  }
  const [a,z]=pivots(c15,i,d,2,30);
  if(z==null||z-a<4||z-a>23||i-z>6)continue;
  const p=c15[a], q=c15[z], val=x=>d===1?x.low:x.high;
  if([p,q].some(x=>d*(x.close-e15.get(x.time))>0))continue;
  const mid=c15.slice(a+1,z), neck=d===1?Math.max(...mid.map(x=>x.high)):Math.min(...mid.map(x=>x.low));
  if(d*(entry-neck)<=0||c15.slice(z,i).some(x=>d*(x.close-neck)>0))continue;
  if(Math.abs(val(q)/val(p)-1)>.01||d*(neck-val(q))/val(q)<.0055)continue;
  const ext=d===1?Math.min(val(p),val(q)):Math.max(val(p),val(q));
  const lines=levelsAt(p.time);
  const lv=lines.filter(l=>d*(entry-l.price)>0).sort((u,v)=>Math.abs(u.price-ext)-Math.abs(v.price-ext))[0];
  if(!lv)continue;
  const gap=d*(ext/lv.price-1), shoulder=Math.abs(val(q)/lv.price-1);
  const sl=ext*(1-d*.003), risk=d*(entry-sl);
  const opp=levelsAt(t).map(x=>d*(x.price-entry)).filter(x=>x>0);
  const room=Math.min(...opp)/risk;
  const hi=(h1.time-c1[0].time)/3600;
  const [u,v]=pivots(c1,hi,d,2,48);
  const aligned=d*(h1.close-e1.get(h1.time))>0||(v!=null&&d*(val(c1[v])-val(c1[u]))>0);
  const flip=lv.isFlip||(d===1?lv.highCount>0:lv.lowCount>0);
  if(Math.abs(gap)<=.01 && shoulder<=.015 && t>=event && t<=event+2*86400)
    log('WATCH',[fmt(t),entry,ext,val(q),neck,lv.price,rnd(100*gap),rnd(100*shoulder),aligned,flip,rnd(room)]);
  if(risk/entry<.004||risk/entry>.065||!opp.length)continue;
  const setup={i,d,sl,entry,neck,lv,aligned,room,flip,gap,shoulder};
  if(gap>=-.0065 && gap<=.0065 && shoulder<=.012) near.push(setup);
  if(gap>=-.0065&&gap<=.0035&&shoulder<=.008&&aligned&&flip&&room>=1.6)flips.push(setup);
}
// Entry after a close back through neckline on retest; require 1H EMA loss before retest.
function retest(s){
  const {i,d,sl,neck}=s;
  for(let k=i+1;k<=Math.min(i+48,c15.length-1);k++){
    const b=c15[k], t=b.time+900, h=closedAt(c1,3600,b.time);
    const adverse=d===1?b.low:b.high;
    if(d*(adverse-sl)<=0)break;
    if(d*(h.close-e1.get(h.time))<=0||d*(adverse-neck)>0||d*(b.close-neck)<=0) continue;
    const risk=d*(b.close-sl);
    const opp=levelsAt(t).map(x=>d*(x.price-b.close)).filter(x=>x>0);
    if(risk/b.close<.004||risk/b.close>.065||!opp.length||Math.min(...opp)<1.6*risk)continue;
    return {...s,i:k,entry:b.close,tag:'retest'};
  }
}
function combine(core,setups){
  const all=[...core,...setups.map(settle)].sort((a,b)=>a.t-b.t);
  const out=[];let next=0;
  for(const x of all)if(x.t>=next){
    out.push(x); next=Math.max(x.t+72000,x.until);
  }
  return out;
}
report('B only',combine([],flips),true);
report('v10+B',combine(base,flips));
report('C',combine(filtered,flips),true);
const retries=near.map(retest).filter(Boolean);
report('near break',combine([],near),true);
report('near retest',combine([],retries),true);
report('A+retest',combine(filtered,retries));
log('COUNT',[flips.length,near.length,retries.length]);
const engineRetests=engineNear.map(retest).filter(Boolean);
report('engine break',combine([],engineNear),true);
report('engine break with room',combine([],engineNear.filter(s=>s.room>=1.6)));
report('engine retest',combine([],engineRetests),true);
report('A+engine retest',combine(filtered,engineRetests));
for(const s of engineNear.filter(x=>c15[x.i].time>=event&&c15[x.i].time<event+86400)){
  const alt=retest(s);
  log('CASE',[fmt(c15[s.i].time+900),s.lv.price,s.room]);
  for(const b of c15.slice(s.i+1,s.i+49)){
    const h=closedAt(c1,3600,b.time);
    if(s.d*((s.d===1?b.low:b.high)-s.neck)>0)continue;
    const opp=levelsAt(b.time+900).map(x=>s.d*(x.price-b.close)).filter(x=>x>0);
    log('RETEST',[fmt(b.time+900),b.close,h.close,rnd(e1.get(h.time)),rnd(Math.min(...opp)/(s.d*(b.close-s.sl)))]);
  }
  for(const q of [s,alt].filter(Boolean)){
    const x=settle(q), r=q.d*(q.entry-q.sl);
    log('EVENT',[q.tag||'break',fmt(x.t),q.entry,q.sl,q.neck,q.entry+q.d*1.5*r,q.entry+q.d*2*r,x.legs[0].hitT1,x.done?fmt(x.until):null,x.done?rnd(x.net(5)):null]);
  }
}

if (!earlier && process.env.GITHUB_ACTIONS) {
  const {writeFileSync}=await import('node:fs');
  const at=event+5*3600+900;
  const rows=Object.fromEntries(Object.entries(frames).map(([iv,arr])=>[iv,arr.filter(x=>x.time+({'4h':14400,'1h':3600,'15m':900})[iv]<=at).slice(-900)]));
  writeFileSync(process.env.RUNNER_TEMP+'/btc-ui.json', JSON.stringify({at,rows}));
}
