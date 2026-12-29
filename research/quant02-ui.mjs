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
 for(const w of [1440,375,393]){ const mobile=w<500;
  const viewport=mobile?{width:w,height:w===375?812:852}:{width:1440,height:960};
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
      {symbol:'BTC',price:rows['15m'].at(-1).close,timeframes:rows,fetchedAt:stamp,fetchedAtByTf:Object.fromEntries(Object.keys(rows).map(k=>[k,stamp]))}:
      {trades:[],updatedAt:stamp,alerts:[],openTrades:[],bySymbol:{}};
    return route.fulfill({json});
  });
  const tab=name=>page.getByRole('tab',{name,exact:true});
  const selected=async name=>assert.equal(await tab(name).getAttribute('aria-selected'),'true');
  for(const theme of ['dark','light']){
    await page.goto(origin+(mobile?'/m.html?symbol=BTC':entry+'?theme='+theme));
    if(mobile&&theme==='light')await page.getByLabel('切换浅色').click();
    const grid=page.locator('.crypto-nb-grid'),bar=page.locator('.crypto-nearest-bar');
    await grid.waitFor().catch(async e=>{console.log('VIEW', (await page.locator('body').innerText()).slice(0,900));throw e});
    console.log('LIVE',w,theme,await bar.textContent(),await page.locator('.cw-pill').allTextContents());
    await page.locator('.crypto-nb-slot.is-below').click();
    assert.match(await page.locator('.crypto-lv-popover').textContent(),/触发中心线/);
    await page.getByRole('button',{name:'关闭关键位详情'}).click();
    for(const [dt,price] of [['12-16','42520'],['12-24','49823'],['12-25','50968.4']]){
      await page.locator('.cw-pill').filter({hasText:dt}).first().click();
      await page.locator('.crypto-nb-replay-head').waitFor();
      const data=(await bar.textContent()).replaceAll(',','');
      console.log('SNAPSHOT',dt,data);
      assert.ok(data.includes(price));
      if(dt==='12-25'){
        assert.match((await page.locator('.crypto-nb-chip.is-near').first().textContent()).replaceAll(',',''),/50968\.4/);
        await page.locator('.crypto-watch-card').getByRole('button',{name:/切到 1H/}).click();
        const banner=page.locator('.crypto-watch-banner');
        await banner.locator('button.active').filter({hasText:'1H'}).waitFor();
        await banner.getByRole('button',{name:'15m',exact:true}).click();
        await banner.locator('button.active').filter({hasText:'15m'}).waitFor();
        assert.ok((await bar.textContent()).replaceAll(',','').includes(price));
      }
      await bar.locator('.crypto-nb-live-btn').click();
      await grid.waitFor();
    }
    assert.equal(await page.locator('.crypto-buff-row').count(),5);
    const width=await page.evaluate(()=>document.documentElement.scrollWidth);
    console.log('UI_CHECK',w,theme,width,errors.length);
    assert.ok(width<=w);
    assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
    assert.deepEqual(errors,[]);
  }
  await page.close();
 }
}finally{await browser.close();await server.close()}
