// Run in a separate process. Both time and the Upstash transport are local test doubles.
const assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const api = require('./api/data.js');
const now = Date.parse('2026-12-30T00:00:10Z') / 1000;
Date.now = () => now*1000;
const secret = require('node:crypto').randomBytes(16).toString('hex');
Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'production',ACCESS_PASSWORD:'test-only-user',
  UPSTASH_REDIS_REST_TOKEN:'test-only-store',UPSTASH_REDIS_REST_URL:'https://store.invalid',TV_CHANNEL_ID:secret});
const buckets = new Map();
let calls = 0;
global.fetch = async (url,init)=>{
  calls++;
  const list = JSON.parse(init.body);
  assert.equal(url,'https://store.invalid/'+(list[0][0]==='HVALS'?'pipeline':'multi-exec'));
  assert.equal(init.headers.Authorization,'Bearer test-only-store');
  assert.ok(!init.body.includes(secret));
  return {ok:true,json:async()=>list.map(([cmd,key,id,value])=>{
    assert.ok(key.startsWith('wheel_tv_display:v1:0822:BINANCE:BTCUSDT.P:'));
    if(cmd==='HVALS') return {result:[...(buckets.get(key)||new Map()).values()]};
    if(cmd==='EXPIRE'){assert.equal(id,32*86400);return {result:1};}
    assert.equal(cmd,'HSETNX');
    if (!buckets.has(key)) buckets.set(key,new Map());
    const map = buckets.get(key);
    if(map.has(id))return {result:0};
    map.set(id,value);return {result:1};
  })};
};
const data = {symbol:'BTCUSDT.P',exchange:'BINANCE',interval:'15',version:'0822',kind:'volatility',
  channel:secret,barTime:'2026-12-29T23:45:00Z',firedAt:'2026-12-30T00:00:01Z'};
const path='/api/tv-events';
const query='?symbol=BTCUSDT.P&interval=15&exchange=BINANCE';
const auth={authorization:'Bearer test-only-user'};
const from={'x-vercel-forwarded-for':'52.89.214.238','content-type':'application/json'};
async function request(method,url,headers,body,status,stream=false) {
  const req=Readable.from(stream?[Buffer.from(JSON.stringify(body))]:[]);
  Object.assign(req,{method,url,headers,body:stream?undefined:body});
  const response = {headers:{},setHeader(k,v){this.headers[k]=v;},removeHeader(k){delete this.headers[k];},
    status(n){this.code=n;return this;},json(o){this.data=o;}};
  await api(req,response);
  assert.equal(response.code,status);
  assert.equal(response.headers['Cache-Control'],'private, no-store');
  assert.ok(!JSON.stringify(response.data).includes(secret));
  return response.data;
}
const put=(change={},code=200,headers=from,stream=false)=>request('POST',path,headers,{...data,...change},code,stream);
(async()=>{
  await request('GET',path+query,{},undefined,401);
  await request('GET',path+query+'&symbol=BTCUSDT.P',auth,undefined,400);
  await request('POST',path+'?cronSymbol=MO',from,data,403);
  await put({},403,{'x-forwarded-for':'52.89.214.238'});
  await put({},403,{...from,'x-vercel-forwarded-for':'127.0.0.1'});
  await put({},415,{...from,'content-type':'text/plain'});
  await put({channel:'0'.repeat(32)},403);
  await put({value:'0'.repeat(2400)},413);
  await request('POST',path,from,'{',400);
  process.env.VERCEL_ENV='preview'; await put({},503); process.env.VERCEL_ENV='production';
  for (const bad of [{barTime:'2026-12-30T00:00:00Z'},{barTime:'2026-12-29T23:44:00Z'},
     {barTime:'2026-12-29T23:30:00Z'},{firedAt:'2026-12-29T23:59:59Z'},
     {firedAt:'2026-12-30T00:01:00Z'},{value:'{{plot_0}}'},{value:51},{value:''},{value:false},
     {interval:'1'},{exchange:'OKX'},{symbol:'BTCUSDT'},{kind:'trade'},{version:'0112'},{kind:'sample'},
     {direction:'LONG'},{action:'notify'}]) await put(bad,422);
  assert.equal(calls,0);
  assert.equal((await put({},200,from,true)).duplicate,false);
  assert.equal((await put()).duplicate,true);
  await put({kind:'divergence'});
  await put({kind:'sample',value:'-40.2'});
  await put({kind:'sample',value:1});
  await put({kind:'extreme',value:0});
  const get=async q=>(await request('GET',path+q,auth,undefined,200)).events;
  const events=await get(query);
  assert.equal(events.length,4);
  assert.ok(events.every(r=>r.direction==='unknown' && r.firstSeenAt===now && r.receivedAt===now));
  assert.equal(events.find(r=>r.kind==='sample').value,-40.2);
  assert.equal(events.find(r=>r.kind==='extreme').value,0);
  for(const interval of [5,60,240]){
    const q=query.replace('interval=15','interval='+interval);
    assert.deepEqual(await get(q),[]);
    await put({interval:String(interval),barTime:new Date((now-10-interval*60)*1000).toISOString().replace('.000','')});
    assert.equal((await get(q)).length,1);
  }
  global.fetch=async()=>{throw Error('sensitive internal test detail');};
  assert.deepEqual(await put({},503),{error:'store_unavailable'});
  console.log('PASS · synthetic TV POST + private GET · auth, shape, closed bars, dedup, source, four frames, storage failure');
})().catch(e=>{console.error(e);process.exitCode=1;});
