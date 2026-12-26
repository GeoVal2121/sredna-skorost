const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const version = process.env.EXPECTED_RELEASE || require('../version.json').v;
const live = process.argv.includes('--live');
const stripStyles = process.argv.includes('--without-weather-styles');
const site = 'https://sredna-skorost.netlify.app';
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

// Exercise the real reload logic with the shell and app.js of the preceding release.
function previousRelease() {
  for (const rev of git('log', process.env.RELEASE_REF || 'HEAD', '--format=%H', '--', 'version.json').trim().split(/\s+/)) {
    if (JSON.parse(git('show', rev + ':version.json')).v !== version)
      return { html: git('show', rev + ':index.html'), app: git('show', rev + ':app.js') };
  }
  throw Error('Previous version missing from Git history');
}

async function startServer() {
  const types = { '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.html':'text/html', '.json':'application/json' };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!file.startsWith(root + path.sep)) throw Error('Outside project');
      const body = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  return server;
}

function forecast() {
  const hour = Math.floor(Date.now()/3600000)*3600;
  const times = Array.from({length:50},(_,i)=>hour+(i-1)*3600);
  return { model:'icon_eu', generated:Date.now(), times, windComponents:'towards-east-north-kmh',
    grid:{west:22,south:41.1,step:0.3,cols:24,rows:12},
    cells:Array(288).fill([-1,90,0,1,2,0,71,10000,70].map((n,f)=>times.map((_,i)=>
      i===47?[6,90,2,0,2,0,61,10000,70][f]:i===48?[6,20,0,0,2,0,0,10000,70][f]:n))) };
}

async function checkLayout(page,dark,wind) {
  const box = selector => page.locator(selector).boundingBox();
  if (!live) assert(await page.locator('#weatherMenu').isVisible(),'Layers stay open in both themes');
  const glass=await page.evaluate(()=>{
    const panel=document.querySelector('#weatherPanel');
    return [getComputedStyle(panel,'::before'),getComputedStyle(document.querySelector('#weatherMenu'))]
      .map(style=>[style.backgroundImage,style.backdropFilter]);
  });
  assert.deepEqual(glass[0],glass[1],'Both weather bars use the same glass');
  assert.match(glass[0][0],/linear-gradient/);
  assert.match(glass[0][1],/blur\(2px\)/);
  const panel = await box('#weatherPanel'), start = await box('#go');
  assert(panel && start && panel.y > 422 && panel.y+panel.height <= start.y && start.y-panel.y-panel.height < 50,
    'Weather panel must be immediately above Start');
  for (const [selector,visible] of [['#weatherToggle svg',!dark],['#weatherToggle img',dark],['#themeToggle span',!dark],['#themeToggle img',dark]])
    assert.equal(await page.locator(selector).isVisible(),visible,selector);
  if (wind) {
    const arrow = page.locator('#streetForecast small svg');
    await arrow.waitFor({state:'visible',timeout:15000});
    const {width,height} = await arrow.boundingBox();
    assert(width>=14 && height>=14 && width<=30 && height<=30,'Wind arrow must remain compact');
  }
}

async function scenario(browser,base,upgrade) {
  const context = await browser.newContext({ viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'light',serviceWorkers:'block' });
  try {
    const page = await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // Start the light -> dark -> light checks consistently even after sunset.
    await page.addInitScript(() => {
      if (!localStorage.getItem('ss_cfg')) localStorage.setItem('ss_cfg',JSON.stringify({theme:'light'}));
    });
    const network = await context.newCDPSession(page);
    await network.send('Network.enable');
    await network.send('Network.emulateNetworkConditions',{offline:false,latency:120,downloadThroughput:750000,uploadThroughput:250000});
    await page.route('https://tiles.openfreemap.org/styles/**',r=>r.fulfill({json:{version:8,sources:{},layers:[{id:'background',type:'background'}]}}));
    if(!live&&!upgrade)await page.route('**/map.js?*',async r=>{
      const response=await r.fetch();
      await r.fulfill({response,body:(await response.text()).replace('SSWeather.mount(map);','SSWeather.mount(window.testMap=map);')});
    });
    let releaseForecast;
    const pending = new Promise(resolve=>{releaseForecast=resolve});
    await page.route('**/.netlify/functions/**',async r=>{
      if (new URL(r.request().url()).pathname.endsWith('/weather-zones')) {
        await pending;
        const url=new URL(r.request().url());
        if(url.searchParams.has('tile')||url.searchParams.has('view'))return r.fulfill({json:require('./weather-zone-fixture.cjs')(url.search)});
        return r.fulfill({json:forecast()});
      }
      return r.fulfill({status:503,body:'Fixture: service unavailable'});
    });
    try {
      if (upgrade) {
        const previous=previousRelease();
        await page.route(base+'/',r=>r.fulfill({contentType:'text/html',body:previous.html}),{times:1});
        await page.route('**/app.js?*',r=>r.fulfill({contentType:'text/javascript',body:previous.app}),{times:1});
      }
      if (stripStyles) await page.route('**/?*',async r=>{
        const response=await r.fetch();
        await r.fulfill({response,body:(await response.text()).replace(/<style id="weather-styles">[\s\S]*?<\/style>/,'')});
      });
      await page.goto(base+(upgrade?'/':'/?v='+version),{waitUntil:'domcontentloaded'});
      if(upgrade) await page.waitForURL(url=>url.searchParams.get('v')===version);
      await page.locator('#introOk').click();
      await page.locator('#weatherToggle').click();
      await checkLayout(page,false,false);
      await page.locator('#themeToggle').click();
      await checkLayout(page,true,false);
      releaseForecast();
      await checkLayout(page,true,true);
      await page.locator('#themeToggle').click();
      await checkLayout(page,false,true);
      if (!live && !upgrade && process.argv.includes('--stations')) {
        const [lat,lon]=await page.evaluate(()=>SSApp.mapCenter());
        await page.route('**/.netlify/functions/weather-stations',r=>r.fulfill({json:[
          {lat,lon,t:Date.now(),id:'TEST',temp:16,wind:{speed:12,towards:120},precip:'rain'}
        ]}));
        await page.evaluate(([lat,lon])=>{SSApp.weatherPosition=()=>[lon,lat];},[lat,lon]);
        const dock=page.locator('#streetForecast');
        await dock.getByRole('button',{name:/16°C/}).waitFor({timeout:15000});
        assert.match(await dock.textContent(),/12 км\/ч/);
        await page.locator('#weatherHour').press('ArrowRight');
        await dock.getByRole('button',{name:/-1°C/}).waitFor({timeout:10000});
        await page.locator('#weatherNow').click();
        await dock.getByRole('button',{name:/16°C/}).waitFor({timeout:10000});
        console.log('PASS current GPS station / forecast hour / now');
      }
      if (!live && !upgrade) {
        await page.evaluate(()=>{
          const entry=i=>'<entry><cap:geocode><valueName>EMMA_ID</valueName><value>PL1213</value></cap:geocode><link type="application/cap+xml" href="https://feeds.meteoalarm.org/api/v1/warnings/feeds-poland/00000000-0000-0000-0000-'+String(i).padStart(12,'0')+'"/></entry>';
          const xml='<feed xmlns="http://www.w3.org/2005/Atom" xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2"><updated>'+new Date().toISOString()+'</updated>'+Array.from({length:200},(_,i)=>entry(i)).join('')+'</feed>';
          const f=SSWeather.feed(xml,Date.now(),'poland');
          if(f.ids.length!==200||!f.codes.get(f.ids[199]).has('PL1213'))throw Error('Large warning feed lost areas');
        });
        await page.setViewportSize({width:360,height:640});
        // Particles are drawn on one canvas; its data attributes count them by kind.
        const fx=()=>page.evaluate(()=>(()=>{const c=document.querySelector('canvas.weather-fx'),n=k=>Number(c?.dataset[k]||0);return {w:n('w'),rain:n('rain'),snow:n('snow')};})());
        await page.waitForFunction(()=>(()=>{const c=document.querySelector('canvas.weather-fx'),n=k=>Number(c?.dataset[k]||0);return {w:n('w'),rain:n('rain'),snow:n('snow')};})().w>0,null,{timeout:5000});
        await page.locator('#themeToggle').click();
        const toggle=page.locator('#weatherToggle'), menu=page.locator('#weatherMenu');
        for (const layer of ['temperature','precip','wind','cloud','risk','overview']) {
          assert(await menu.isVisible());
          const rect=await menu.boundingBox(), panel=await page.locator('#weatherPanel').boundingBox();
          assert(rect && rect.y+rect.height<=panel.y && rect.width<=390);
          assert(rect.height<=44 && rect.width<panel.width && panel.height<=72);
          for(const icon of await menu.locator('svg').all()){
            const r=await icon.boundingBox();
            assert(r.height===15 && Math.abs(r.y+14.5-rect.y-rect.height/2)<1,'Centered icon and label');
          }
          for(const ctl of ['.side','.spdw']) {
            const r=await page.locator(ctl).boundingBox();
            assert(r.y+r.height<=rect.y,ctl+' overlaps weather menu');
          }
          assert.equal(await menu.locator('button').count(),6);
          assert.equal(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
          await menu.locator('[data-layer="'+layer+'"]').click();
          assert(await menu.isVisible());
          assert.equal(await menu.locator('[aria-checked=true]').getAttribute('data-layer'),layer);
          assert.deepEqual(await page.evaluate(()=>[
            testMap.getPaintProperty('weather-zones','raster-opacity'),
            testMap.getPaintProperty('weather-risk-fill','fill-opacity'),
            testMap.getPaintProperty('weather-warning-fill','fill-opacity')
          ]),[1,.36,['overview','risk'].includes(layer)?.23:0],layer+' mobile contrast');
          assert(await page.locator('#streetForecast button').isVisible(),layer+' local forecast');
          if(layer==='overview'){
            assert((await fx()).w>=9,'Mobile wind coverage');
            const warnings=page.locator('#streetWarnings .street-warning');
            await page.evaluate(()=>{
              const original=SSWeatherZones.drivingRisks, gps=SSApp.weatherPosition;
              window.restoreWeather=()=>{SSWeatherZones.drivingRisks=original;SSApp.weatherPosition=gps;SSWeather.refreshPosition();};
              SSWeatherZones.drivingRisks=point=>point[0]>25?[{properties:{kind:'fog'}}]:[];
              SSApp.weatherPosition=()=>[26,43];
              SSWeather.refreshPosition();
            });
            await warnings.waitFor({state:'visible',timeout:3000});
            assert.match(await warnings.innerText(),/мъгла/i);
            const zone=page.locator('#weatherZone');
            for(const outside of [false,true]){
              await page.evaluate(()=>{
                const original=SSWeather.zoneDetails;
                SSWeather.zoneDetails=()=>[{title:'Мъгла',area:'Велико Търново',level:2,end:Date.now()+3600000}];
                const point=Array.from({length:20},(_,i)=>testMap.project([25.4+i*.1,42.7]))
                  .find(pt=>!testMap.queryRenderedFeatures(pt).some(f=>/pts-hit|secs|cams|camera|tutor|average/.test(f.layer.id)));
                try{testMap.fire('click',{point,lngLat:testMap.unproject(point),originalEvent:{target:testMap.getCanvas()}});}
                finally{SSWeather.zoneDetails=original;}
              });
              assert.match(await zone.innerText(),/Мъгла - Велико Търново\s+До /);
              const size=await zone.boundingBox();
              assert(size.width<=235&&size.height<=56,JSON.stringify(size));
              if(outside)await page.mouse.click(10,12);
              else await zone.getByRole('button',{name:'Затвори'}).click();
              assert(await zone.isHidden());
            }
            await page.evaluate(()=>{SSApp.weatherPosition=()=>[24,43];SSWeather.refreshPosition();});
            await warnings.waitFor({state:'detached',timeout:3000});
            await page.evaluate(()=>window.restoreWeather());
          }
          const counts=await fx();
          assert.equal(counts.w>0,layer!=='precip',layer+' wind');
          assert.equal(counts.snow>0,layer!=='wind',layer+' snow');
        }
        await toggle.click();assert(await menu.isHidden());
        assert(await page.locator('#weatherPanel').isHidden());
        assert(await page.locator('#streetWeather').isHidden());
        assert.equal(await toggle.getAttribute('aria-pressed'),'false');
        assert.deepEqual(await fx(),{w:0,rain:0,snow:0});
        await toggle.click();assert(await menu.isVisible());
        assert.equal(await menu.locator('[aria-checked=true]').getAttribute('data-layer'),'overview');
        assert.equal(await page.locator('#weatherHour').inputValue(),'0');
        await page.keyboard.press('Escape');
        assert(await page.locator('#weatherPanel').isHidden());
        await toggle.click();
        await page.waitForFunction(()=>(()=>{const c=document.querySelector('canvas.weather-fx'),n=k=>Number(c?.dataset[k]||0);return {w:n('w'),rain:n('rain'),snow:n('snow')};})().snow>0,null,{timeout:5000});
        await page.mouse.click(130,330);
        await page.getByText('Прогноза за точката',{exact:false}).waitFor({timeout:5000});
        const pointDialog=page.locator('#weatherZone');
        assert(await pointDialog.evaluate(el=>el.matches(':modal')&&el.scrollWidth<=el.clientWidth));
        await pointDialog.getByRole('button',{name:'Затвори'}).click();
        await page.locator('#streetForecast button').click();
        assert(await pointDialog.isVisible());
        await page.mouse.click(10,12);
        assert(await pointDialog.isHidden());
        await page.locator('#weatherPlay').click();
        const playing=await fx();
        assert(playing.w+playing.rain+playing.snow>0,'Playback must keep the particles');
        assert.equal(await page.locator('#weatherHour').inputValue(),'1');
        assert(await menu.isVisible());
        for(const layer of ['temperature','precip','wind','cloud','risk','overview']){
          await menu.locator('[data-layer="'+layer+'"]').click();
          const hour=await page.locator('#weatherHour').inputValue();
          await page.waitForFunction(h=>document.querySelector('#weatherHour').value!==h,hour,{timeout:5000});
          assert(await page.locator('#streetForecast button').isVisible(),layer+' playback');
        }
        await page.locator('#weatherPlay').click();
        await page.locator('#weatherNow').click();
        assert.equal(await page.locator('#weatherHour').inputValue(),'0');
        await page.evaluate(()=>testMap.jumpTo({center:[25,42.6],zoom:10}));
        for(const [hour,kind] of [[0,'snow'],[46,'rain'],[47,null]]){
          await page.locator('#weatherHour').evaluate((s,h)=>{s.value=h;s.dispatchEvent(new Event('input'));},hour);
          await page.waitForFunction(k=>{
            const c=(()=>{const c=document.querySelector('canvas.weather-fx'),n=k=>Number(c?.dataset[k]||0);return {w:n('w'),rain:n('rain'),snow:n('snow')};})(),other=k==='rain'?'snow':'rain';
            return k?c[k]>=12&&c[other]===0:c.rain+c.snow===0;
          },kind,{timeout:5000});
        }
        await page.locator('#weatherNow').click();
        for(const center of [[26.1,44.43],[22.94,40.64],[2.35,48.86],[18.07,59.33]]){
          await page.evaluate(center=>window.testMap.jumpTo({center,zoom:6}),center);
          await page.waitForFunction(()=>{
            const m=window.testMap,s=m.getSource('weather-zones'),b=m.getBounds();
            if(!s||s.getCanvas().width!==240)return false;
            const [nw,ne,se]=s.coordinates;
            return nw[0]<=b.getWest()&&ne[0]>=b.getEast()&&nw[1]>=b.getNorth()&&se[1]<=b.getSouth()
              &&(()=>{const c=document.querySelector('canvas.weather-fx'),n=k=>Number(c?.dataset[k]||0);return {w:n('w'),rain:n('rain'),snow:n('snow')};})().w>=4;
          },null,{timeout:10000});
          // Read the rendered map, not the forecast texture waiting to be uploaded.
          const frame=()=>page.evaluate(()=>new Promise(resolve=>{
            const map=window.testMap,gl=map.getCanvas().getContext('webgl2');
            map.once('render',()=>{
              const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
              gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
              resolve(pixels.reduce((hash,v)=>Math.imul(hash^v,16777619),2166136261));
            });
            map.triggerRepaint();
          }));
          for(const layer of ['temperature','precip','wind','cloud','risk','overview']){
            await menu.locator('[data-layer="'+layer+'"]').click();
            const before=await frame();
            await page.locator('#weatherHour').press('ArrowRight');
            if(layer==='risk'){
              assert(await page.evaluate(()=>window.testMap.getLayoutProperty('weather-zones','visibility')==='none'&&!!window.testMap.getLayer('weather-risk-fill')));
            }else assert(before!==await frame(),'Forecast must change '+layer+' '+center);
          }
        }
        // Open-Meteo limit reached: a small pan must keep the last full field; a far jump must not invent precipitation.
        await menu.locator('[data-layer="overview"]').click();
        await page.locator('#weatherNow').click();
        const emergency=async r=>{
          const url=new URL(r.request().url()),key=url.searchParams.get('view');
          if(!key)return r.fulfill({status:502,body:'Fixture: limit reached'});
          const {animationGrid,coarseGrid}=require('../weather-zones.js');
          const start=Math.floor(Date.now()/3600000)*3600,times=Array.from({length:51},(_,i)=>start+i*3600);
          const cell=()=>[0,50,1,null,10,10,71,null,80].map(v=>times.map(()=>v));
          return r.fulfill({json:{model:'met_no',grid:coarseGrid(animationGrid(key)),times,cells:Array.from({length:16},cell),generated:Date.now(),windComponents:'towards-east-north-kmh'}});
        };
        const wideJump=async center=>{
          const seen=page.waitForResponse(r=>r.url().includes('view='),{timeout:30000});
          await page.evaluate(center=>testMap.jumpTo({center,zoom:4}),center);
          await (await seen).finished();await page.waitForTimeout(1500);
        };
        const corners=()=>page.evaluate(()=>JSON.stringify(testMap.getSource('weather-zones').coordinates));
        await wideJump([14,48]);
        const fullField=await corners(),wet=await fx();
        assert(wet.rain+wet.snow>0,'Full grid shows precipitation');
        await page.route('**/.netlify/functions/weather-zones?*',emergency);
        await wideJump([22,48]);
        assert.equal(await corners(),fullField,'A small pan keeps the last full field');
        const kept=await fx();assert(kept.rain+kept.snow>0,'A small pan keeps precipitation');
        await wideJump([66,62]);
        const far=await fx();
        assert(far.w>0,'Emergency wind stays');assert.equal(far.rain+far.snow,0,'Emergency grid draws no precipitation');
        await page.unroute('**/.netlify/functions/weather-zones?*',emergency);
        console.log('PASS weather field through pans and the Open-Meteo limit');
        await page.setViewportSize({width:1100,height:800});
        await page.waitForFunction(()=>testMap.getPaintProperty('weather-zones','raster-opacity')===.72);
        await page.setViewportSize({width:740,height:360});
        await page.waitForFunction(()=>testMap.getPaintProperty('weather-zones','raster-opacity')===1);
        await page.setViewportSize({width:360,height:640});
        console.log('PASS European animated weather fields and mobile contrast');
        await page.locator('#weatherClose').click();
        assert(await page.locator('#weatherPanel').isHidden());
        assert.deepEqual(await fx(),{w:0,rain:0,snow:0});
        console.log('PASS six weather layers, play, pause, now and close');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS mobile layout, delayed forecast, wind and both themes:',upgrade?'upgrade':'fresh load');
    } finally {releaseForecast();}
  } finally {await context.close();}
}

(async()=>{
  let server,browser;
  try {
    if (!live) server=await startServer();
    const base=live?site:'http://127.0.0.1:'+server.address().port;
    if(live){
      let ready=false;
      for(let i=0;i<36;i++){
        const response=await fetch(base+'/version.json?t='+Date.now(),{signal:AbortSignal.timeout(10000)});
        if(response.ok && (await response.json()).v===version){ready=true;break;}
        await delay(5000);
      }
      assert(ready,'Netlify has not served expected release '+version);
    }
    browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
    await scenario(browser,base,false);
    await scenario(browser,base,true);
  } finally {if(browser)await browser.close();if(server)server.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
