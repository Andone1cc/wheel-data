// Isolated component smoke tests with a fixed time and public replay. All API calls are mocked.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import { chromium } from 'playwright-core';
import {createServer} from 'vite';
const {at,rows}=JSON.parse(readFileSync(process.env.RUNNER_TEMP+'/btc-ui.json','utf8'));
const stamp=new Date(at*1000+5000).toISOString();
const entry='/research/smoke.html';
writeFileSync('.'+entry,'<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/research/smoke.jsx"></script></html>');
writeFileSync('research/smoke.jsx',`import React from 'react';
import {createRoot} from 'react-dom/client';
import Panel from '../src/CryptoKlinePanel.jsx';
import '../src/styles.css';
const theme=new URLSearchParams(location.search).get('theme');
document.documentElement.dataset.theme=theme;
createRoot(document.getElementById('root')).render(<Panel active theme={theme} initialSymbol="BTC" />);`);
const server=await createServer({configFile:false,optimizeDeps:{entries:['research/smoke.html','m.html']},server:{host:'127.0.0.1',port:5189,strictPort:true,open:false}});
await server.listen();
const origin='http://127.0.0.1:5189';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
 for(const mobile of [false,true]){
  const viewport=mobile?{width:393,height:852}:{width:1440,height:960};
  const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  const errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>{console.log('UI ERROR',e.message);errors.push(e.message)});
  await page.clock.setFixedTime(new Date(stamp));
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(!u.pathname.startsWith('/api/'))return route.continue();
    const json=u.pathname.endsWith('crypto-klines')?
      {symbol:'BTC',price:49651.6,timeframes:rows,fetchedAt:stamp,fetchedAtByTf:Object.fromEntries(Object.keys(rows).map(k=>[k,stamp]))}:
      {trades:[],updatedAt:stamp,alerts:[],openTrades:[],bySymbol:{}};
    return route.fulfill({json});
  });
  const tab=name=>page.getByRole('tab',{name,exact:true});
  const selected=async name=>assert.equal(await tab(name).getAttribute('aria-selected'),'true');
  for(const theme of ['dark','light']){
    await page.goto(origin+(mobile?'/m.html?symbol=BTC':entry+'?theme='+theme));
    if(mobile&&theme==='light')await page.getByLabel('切换浅色').click();
    await page.locator('[aria-label="4H 关键位观察区"]').getByText(/4H 观察区/).first().waitFor().catch(async e=>{console.log('UI_VIEW', (await page.locator('body').innerText()).slice(-1100));throw e});
    await selected('正式 6');
    await tab('观察 7').click();await selected('观察 7');
    await tab('正式 6').click();await selected('正式 6');
    await page.getByRole('button',{name:'宽档',exact:true}).click();
    await page.getByText(/宽档仅预览止损和目标价/).waitFor();
    await page.getByRole('button',{name:'主档SL',exact:true}).click();
    const width=await page.evaluate(()=>document.documentElement.scrollWidth);
    console.log('UI_CHECK',mobile?'mobile':'desktop',theme,viewport.width,width,errors.length);
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
    assert.deepEqual(errors,[]);
  }
  if(mobile){
    await page.goto(origin+'/m.html?symbol=BTC&trade=P01');
    await page.locator('aside[aria-label="开单详情 P01"]').waitFor();
    await selected('观察 7');console.log('UI_LINK P01 OK');
  }
  await page.close();
 }
}finally{await browser.close();await server.close()}
