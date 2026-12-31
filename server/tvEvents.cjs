// Private display feed. No imports from the scanner, trade archive or notification system.
const { timingSafeEqual } = require('node:crypto');
const senders = new Set(['52.89.214.238','34.212.75.30','54.218.53.128','52.32.178.7']);
const types = new Set(['volatility', 'divergence', 'extreme', 'sample']);
const frames = new Set(['5','15','60','240']);
const fields = new Set(['channel','exchange','symbol','interval','version','kind','barTime','firedAt','value']);
const day = 86400;
const ttl = 32 * day;
const validFeed = f => f.exchange === 'BINANCE' && f.symbol === 'BTCUSDT.P' && frames.has(f.interval);
function timestamp(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s)) return NaN;
  const ms = Date.parse(s);
  return Number.isFinite(ms) && new Date(ms).toISOString() === s.replace('Z','.000Z') ? ms/1000 : NaN;
}

function normalize(body, now) {
  if (!validFeed(body) || !types.has(body.kind) || body.version !== '0822' ||
      Object.keys(body).some(k => !fields.has(k))) return null;
  const { exchange, symbol, interval, version, kind } = body;
  const barTime = timestamp(body.barTime);
  const firedAt = timestamp(body.firedAt);
  const duration = Number(interval) * 60;
  const closeTs = barTime + duration;
  // Only bar-close alerts. Tolerate limited transport delay and minor clock skew.
  if (!Number.isFinite(barTime) || !Number.isFinite(firedAt) || barTime % duration ||
      closeTs > now || firedAt < closeTs || firedAt > now + 5 || now - closeTs > 180) return null;
  let value = null;
  if (body.value != null) {
    if (!['string','number'].includes(typeof body.value) ||
        !/^-?\d+(?:\.\d+)?$/.test(String(body.value))) return null;
    value = Number(body.value);
    if (!Number.isFinite(value) || Math.abs(value) > 50) return null;
  }
  if (kind === 'sample' && value === null) return null;
  return {exchange,symbol,interval,version,kind,barTime,firedAt,receivedAt:now,
    firstSeenAt:Math.max(now,firedAt),direction:'unknown',value};
}

function key(f, date) {
  return ['wheel_tv_display','v1','0822',f.exchange,f.symbol,f.interval,date].join(':');
}
async function commands(env, path, list) {
  const response = await fetch(env.UPSTASH_REDIS_REST_URL.replace(/\/$/,'') + path,{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(1750),
    headers: { 'Content-Type':'application/json', Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN },
    body:JSON.stringify(list)
  });
  if (!response.ok) throw Error('store');
  const data = await response.json();
  if (!Array.isArray(data) || data.length !== list.length || data.some(d=>!d || d.error || !('result' in d))) throw Error('store');
  return data.map(d=>d.result);
}
async function append(env, e) {
  const bucket = key(e,Math.floor(e.barTime/day));
  // Atomic first-write wins, even when TradingView retries or two functions race.
  const [added,expire] = await commands(env,'/multi-exec',[
    ['HSETNX',bucket,e.barTime+':'+e.kind,JSON.stringify(e)],['EXPIRE',bucket,ttl]
  ]);
  if (![0,1].includes(added) || expire !== 1) throw Error('write');
  return added;
}
async function read(env,feed,now) {
  const lookback = 2 * day;
  const buckets = [0,1,2].map(i=>['HVALS',key(feed,Math.floor(now/day)-i)]);
  const rows = await commands(env,'/pipeline',buckets);
  return rows.flat().map(s=>JSON.parse(s))
    .filter(e=>e.barTime>=now-lookback && e.firstSeenAt<=now && e.exchange===feed.exchange &&
      e.symbol===feed.symbol && e.interval===feed.interval && e.version==='0822' && types.has(e.kind))
    .sort((a,b)=>a.barTime-b.barTime || a.kind.localeCompare(b.kind));
}
const channelOk = s=>typeof s==='string' && /^[0-9a-f]{32}$/.test(s);
async function tvEvents(req,res,requirePassword,readRequestBody) {
  const env = process.env;
  const now = Math.floor(Date.now()/1000);
  res.setHeader('Cache-Control','private, no-store');
  res.removeHeader('Access-Control-Allow-Origin');
  const fail = (code,error)=>res.status(code).json({error});
  if (!['GET','POST'].includes(req.method)) return fail(405,'method');
  if (req.method==='GET' && !requirePassword()) return;
  if (env.VERCEL!=='1' || env.VERCEL_ENV!=='production' || !channelOk(env.TV_CHANNEL_ID) ||
      !env.ACCESS_PASSWORD || env.ACCESS_PASSWORD==='local' ||
      !env.UPSTASH_REDIS_REST_URL?.startsWith('https://') || !env.UPSTASH_REDIS_REST_TOKEN) return fail(503,'not_configured');
  if (req.method==='GET') {
    const params = new URL(req.url,'https://localhost').searchParams;
    const feed = Object.fromEntries(params);
    if (!validFeed(feed) || params.size!==3) return fail(400,'unsupported_feed');
    try { return res.status(200).json({events:await read(env,feed,now),asOf:now,lookbackSeconds:2*day}); }
    catch { return fail(503,'store_unavailable'); }
  }
  // Vercel-managed origin IP only. Never use arbitrary X-Forwarded-For or a caller claim.
  if (!senders.has(req.headers['x-vercel-forwarded-for']) || req.url.includes('?')) return fail(403,'denied');
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')) return fail(415,'json_required');
  let data;
  try {
    if (Number(req.headers['content-length'])>2048) return fail(413,'too_large');
    const body = req.body ?? await readRequestBody(req,2048);
    const text = Buffer.isBuffer(body) ? body.toString('utf8') : typeof body==='string' ? body : JSON.stringify(body);
    if (Buffer.byteLength(text)>2048) return fail(413,'too_large');
    data = JSON.parse(text);
  } catch (err) { return fail(err.statusCode===413 ? 413 : 400,'invalid_json'); }
  if (!channelOk(data?.channel) || !timingSafeEqual(Buffer.from(data.channel),Buffer.from(env.TV_CHANNEL_ID))) return fail(403,'denied');
  const event = normalize(data,now);
  if (!event) return fail(422,'invalid_event');
  try {
    const added = await append(env,event);
    return res.status(200).json({accepted:true, duplicate:!added});
  } catch {return fail(503,'store_unavailable');}
}
module.exports = {tvEvents,normalize};
