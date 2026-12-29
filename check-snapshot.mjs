import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { levelZone, closedLevelZones } from './src/cryptoQuant.js';
import { mergeKlines, snapshotTime, shadowFirstWeight } from './src/cryptoSnapshot.mjs';

const base = Date.parse('2026-12-28T12:00:00+08:00');
const sec = { '4h': 14400, '1h': 3600, '15m': 900, '5m': 300 };
const primary = ['4h','1h','15m'];
function payload(keys, ms, price) {
  return {
    timeframes: Object.fromEntries(keys.map(iv => [iv, [{time: Math.floor(ms/1000/sec[iv])*sec[iv],close:price}]])),
    fetchedAtByTf: Object.fromEntries(keys.map(iv => [iv, new Date(ms).toISOString()])),
    fetchedAt: new Date(ms).toISOString(),
  };
}
for (const edge of [base, base+3600000, base+900000]) {
  const old = mergeKlines({},payload(primary,edge-10000,105),true);
  const lazy = mergeKlines(old,payload(['5m'],edge+5000,101));
  const partial = mergeKlines(lazy,payload(['4h','1h'],edge+5000,100));
  for(const item of [old,lazy,partial]) assert.ok(snapshotTime(item,edge+5000)<edge/1000);
  const clean = mergeKlines(partial,payload(primary,edge+5000,100));
  const late = mergeKlines(clean,payload(primary,edge-10000,105));
  assert.equal(late.timeframes['15m'].at(-1).close,100);
  assert.equal(snapshotTime(late,edge+5000),edge/1000+5);
  if(edge===base) assert.ok(snapshotTime(mergeKlines(old,payload(['15m'],edge+5000,100)),edge+5000)<edge/1000);
}
assert.equal(snapshotTime({}),0);
assert.equal(levelZone(.0035,true),'TEST');
assert.equal(levelZone(.003501,true),'WATCH');
assert.equal(levelZone(.0065,true),'WATCH');
assert.equal(levelZone(.006501,true),null);
assert.equal(levelZone(-.0065,true),'TEST');
assert.equal(levelZone(-.003,false),null);
const top = { doubleTop: { h1: { time: 0, price: 50686 }, h2: { time: 7200, price: 50409.4 } } };
const near = closedLevelZones([{time:9000,close:49651.6,low:49555,high:50250}],top,
  ts=>[{price:50968.4, role:'RES',hasMatureTouch:ts===0}]);
assert.equal(near.length,1);
assert.equal(near[0].zone,'WATCH');
assert.ok(near[0].rightGap>.008);
const lows = [{time:900,low:100.5,high:102,close:101}];
const supp = ()=>[{role:'SUP',price:100,hasMatureTouch:true}];
assert.equal(closedLevelZones(lows,null,supp)[0].zone,'WATCH');
assert.deepEqual(closedLevelZones([{...lows[0],low:99.7,close:99.9}],null,supp),[]);
const first = {side:'SHORT',isTrend:true,entry:100};
assert.equal(shadowFirstWeight(first,101),.25);
assert.equal(shadowFirstWeight(first,99),.125);
assert.equal(shadowFirstWeight({...first,isCounterProbe:true},101),null);
assert.equal(shadowFirstWeight({...first,bAlready:true},101),null);
assert.equal(shadowFirstWeight({...first,isTrend:false},101),.125);

// Only the two functions under test run with a fake clock, exchange and storage.
const api = readFileSync(new URL('./api/data.js',import.meta.url),'utf8');
const extract = name => {
  const start = api.indexOf('async function '+name+'(');
  const end = api.indexOf('\n}',start);
  assert.ok(start>=0 && end>start);
  return api.slice(start,end+2);
};
let ms=base-10000, calls=0, missing=false, delayed=false, saved=0, observed;
const fakeFetch = async url => {
  calls++;
  const u = new URL(url), iv = u.searchParams.get('bar').toLowerCase();
  const step=sec[iv]*1000;
  const after=Number(u.searchParams.get('after')) || (Math.floor(ms/step)+1)*step;
  const n=Number(u.searchParams.get('limit'));
  const rows=Array.from({length:n},(_,i)=>{
    const t=after-(i+1)*step;
    const partial=t+step>ms || (delayed && t+step===base);
    return [t,100,105,99,partial?105:100,3,0,0,partial?'0':'1'];
  });
  const data=missing && u.pathname.includes('history') && n===300 && after===base-299*step ? [] : rows;
  return {ok:true,json:async()=>({code:'0',data})};
};
const context = vm.createContext({
  Date:class extends Date { static now(){return ms;} },
  AbortSignal,fetch:fakeFetch,BROWSER_USER_AGENT:'unit-test',setTimeout:fn=>fn(),
  loadCryptoEngine:async()=>({buildSymbolTradeRecords:frames=>{observed=frames;return {liveTrades:[]};}}),
  writeCryptoTrades:async()=>{saved++},detectAndNotifyTradeEvents:async()=>{},
});
const {fetchBars,sync}=vm.runInContext(extract('fetchCryptoKlineInterval')+'\n'+extract('runCryptoTradeSync')+
  '\n({fetchBars:fetchCryptoKlineInterval,sync:runCryptoTradeSync})',context);
await sync('BTC',{trades:[]});
ms=base+5000;
const before=calls;
await sync('BTC',{trades:[]});
assert.equal(calls-before,3,'refresh latest pages only');
for (const iv of primary) {
  assert.equal(observed[iv].at(-1).time,base/1000-sec[iv]);
  assert.equal(observed[iv].at(-1).close,100);
}
delayed=true;
await assert.rejects(sync('ETH',{trades:[]}),/收盘尚未确认/);
assert.equal(saved,2);
delayed=false;
missing=true;
const gap=await fetchBars('SOL','4h',601,true);
assert.equal(gap.candles.length,300);
assert.ok(gap.incomplete);
await assert.rejects(sync('SOL',{trades:[]}),/历史缺页/);
assert.equal(saved,2);
console.log('OK：5m 局部加载、乱序响应、整点缓存、确认延迟、断页拒写、双顶观察和首仓试算');
