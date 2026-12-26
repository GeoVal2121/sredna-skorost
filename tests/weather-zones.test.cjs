const assert=require('node:assert/strict');
const {test}=require('node:test');
const {sample,windAt}=require('../weather-zones.js');
const {areaPoint}=require('../weather.js');
test('429 fallback covers the entire animation grid and respects snow codes without snow depth',async()=>{
  const {animationGrid,coarseGrid,precipitationKind}=require('../weather-zones.js');
  const handler=(await import('../netlify/functions/weather-zones.mjs?fallback-grid')).default;
  const original=global.fetch, hour=Math.floor(Date.now()/3600000)*3600000;
  let calls=0;
  try{
    global.fetch=async input=>{
      const url=new URL(input);
      if(url.pathname.match(/weather-grid-part$|wide-v1\.bin$/))return new Response(null,{status:404});
      if(url.hostname==='api.open-meteo.com')return new Response(null,{status:429,headers:{'retry-after':'90'}});
      assert.equal(url.hostname,'api.met.no');calls++;
      const coordinates=['lon','lat'].map(k=>Number(url.searchParams.get(k)));
      const timeseries=['snow','rain'].map((symbol_code,i)=>({time:new Date(hour+i*3600000).toISOString(),
        data:{instant:{details:{air_temperature:0,cloud_area_fraction:90,wind_speed:5,wind_from_direction:90}},
          next_1_hours:{summary:{symbol_code},details:{precipitation_amount:.2}}}}));
      return Response.json({geometry:{coordinates},properties:{timeseries}});
    };
    const key='1,15,3',grid=animationGrid(key);
    const r=await handler(new Request('https://local/?view='+key));
    assert.equal(r.status,200);
    const d=await r.json();
    assert.equal(calls,16);assert.equal(d.model,'met_no');assert.deepEqual(d.grid,coarseGrid(grid));
    for(const elapsed of [0,1,2])assert(d.times.includes(hour/1000+(48+elapsed)*3600),'Keep +48h through cached hour changes');
    d.cells[0][6][0]=null;d.cells[0][2][0]=0;
    const px=grid.west+.4*d.grid.step,py=grid.south+.4*d.grid.stepY;
    assert.equal(precipitationKind(d,0,px,py,sample(d,0,px,py)),'snow');
    d.cells[0][6][0]=71;d.cells[0][2][0]=.2;
    for(const x of [grid.west+.001,grid.west+18*grid.step-.001])
      for(const y of [grid.south+.001,grid.south+14*grid.step-.001]){
        assert(Math.abs(windAt(d,0,x,y).speed-18)<.01);
        assert.equal(precipitationKind(d,0,x,y,sample(d,0,x,y)),'snow');
        assert.equal(precipitationKind(d,1,x,y,sample(d,1,x,y)),'rain');
        assert.equal(precipitationKind(d,0,x,y,[0,80,0,null]),null);
        assert.equal(precipitationKind(d,0,x,y,[-17,80,.04,.03]),'snow','Light snow under 0.1 matches the snowflake in the forecast card');
        assert.equal(precipitationKind(d,1,x,y,[0,80,.04,null]),null);
      }
  }finally{global.fetch=original;}
});
test('European animation covers visible bounds, shares a request and rejects unbounded grids',async()=>{
  const {animationKey,animationGrid}=require('../weather-zones.js');
  const handler=(await import('../netlify/functions/weather-zones.mjs?animation')).default;
  const request=k=>new Request('https://local/?view='+k);
  for(const key of ['6,0,0','1,-1,0','0,99,99','0,0,0&area=95,170'])
    assert.equal((await handler(request(key))).status,400);
  // The view the map opens with must be one of the prepared ones.
  const opening=animationKey({getWest:()=>23.5,getSouth:()=>39.7,getEast:()=>27.3,getNorth:()=>45.6});
  assert(animationGrid(opening).step>=1.2);
  const original=global.fetch;
  let calls=0;
  try{
    global.fetch=async url=>{
      if(new URL(url).pathname.match(/weather-grid-part$|wide-v1\.bin$/))return new Response(null,{status:404});
      calls++;
      const time=Array.from({length:63},(_,i)=>Math.floor(Date.now()/3600000)*3600+(i-3)*3600);
      const hourly=Object.fromEntries(url.searchParams.get('hourly').split(',').map(f=>[f,time.map(()=>f==='wind_speed_10m'?20:0)]));
      const size=url.searchParams.get('latitude').split(',').length;
      assert(size<=285);
      return Response.json(Array.from({length:size},()=>({hourly:{...hourly,time}})));
    };
    for(const [w,s,e,n] of [[-36,30,78,87],[-25,35,45,72],[19,37,29,47],[-6,46,7,54],[18,68,31,81]]){
      const key=animationKey({getWest:()=>w,getSouth:()=>s,getEast:()=>e,getNorth:()=>n});
      const before=calls;
      const [a,b]=await Promise.all([handler(request(key)),handler(request(key))]);
      assert.equal(a.status,200);assert.equal(b.status,200);assert(calls-before<=1);
      const d=await a.json();assert.deepEqual(d.grid,animationGrid(key));
      for(const x of [w,(w+e)/2,e])for(const y of [s,(s+n)/2,n])
        assert(Math.abs(windAt(d,51,x,y).speed-20)<.001);
    }
  }finally{global.fetch=original;}
});
test('weather zones interpolate geographic fields and preserve unknown values',()=>{
  assert.deepEqual(areaPoint({type:'Polygon',coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]}),[1,1]);
  const d={grid:{west:22,south:41,cols:2,rows:2,step:1},cells:[0,2,4,6].map(n=>[[n],[n*10],[n/10],[0]])};
  sample(d,0,22.5,41.5).forEach((n,i)=>assert(Math.abs(n-[3,30,.3,0][i])<1e-10));
  assert.equal(sample(d,0,21,41),null);
  d.cells[0][0][0]=null;assert.equal(sample(d,0,22.5,41.5)[0],null);
});
test('fixed forecast endpoint validates upstream, hours and caches complete grid',async()=>{
  const handler=(await import('../netlify/functions/weather-zones.mjs')).default,original=global.fetch;
  const req=new Request('https://local/.netlify/functions/weather-zones');
  assert.equal((await handler(new Request(req.url+'?url=https://evil'))).status,400);
  assert.equal((await handler(new Request(req.url,{method:'POST'}))).status,405);
  let calls=0,bad=true,active=0,peak=0;
  global.fetch=async url=>{
    if(new URL(url).pathname.match(/weather-grid-part$|wide-v1\.bin$/))return new Response(null,{status:404});
    calls++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;assert.equal(url.hostname,'api.open-meteo.com');assert.equal(url.searchParams.get('models'),'icon_eu');assert.equal(url.searchParams.get('latitude').split(',').length,288);
    const time=Array.from({length:63},(_,i)=>Math.floor(Date.now()/3600000)*3600+(i-3)*3600);
    return Response.json(Array.from({length:288},()=>({hourly:{time,temperature_2m:time.map(()=>bad?'wrong':2),cloud_cover:time.map(()=>80),precipitation:time.map(()=>.6),snowfall:time.map(()=>0),wind_speed_10m:time.map(()=>25),wind_direction_10m:time.map(()=>225),weather_code:time.map(()=>61),visibility:time.map(()=>20000),relative_humidity_2m:time.map(()=>90)}})));
  };
  try{
    assert.equal((await handler(req)).status,502);bad=false;
    const before=calls,responses=await Promise.all(Array.from({length:25},()=>handler(req))),r=responses[0];
    assert.equal(calls-before,1,'25 concurrent clients share one upstream request');assert.equal(peak,1,'one upstream request');
    assert(responses.every(r=>r.status===200));assert.match(r.headers.get('Netlify-CDN-Cache-Control'),/public, durable, max-age=/);
    const d=await r.json();assert.equal(d.cells.length,288);assert.equal(d.times.length,63);assert.equal(d.windComponents,'towards-east-north-kmh');assert(Math.abs(windAt(d,0,24,42).speed-25)<.008);assert(Math.abs(windAt(d,0,24,42).towards-45)<1e-8);
    const n=calls;const originalNow=Date.now;Date.now=()=>d.generated+1800000;try{const warm=await handler(req);assert.match(warm.headers.get('Netlify-CDN-Cache-Control'),/max-age=1800$/,'remaining TTL must not reset the age');}finally{Date.now=originalNow;}assert.equal(calls,n,'warm cache avoids repeated multi-location requests');
  }finally{global.fetch=original;}
});


test('wind wraps north correctly, calm has zero speed and null remains unknown',()=>{
 const d={windComponents:'towards-east-north-kmh',grid:{west:22,south:41,cols:2,rows:2,step:1},cells:[359,1,359,1].map(deg=>[[0],[0],[0],[0],[-20*Math.sin(deg*Math.PI/180)],[-20*Math.cos(deg*Math.PI/180)]])};
 assert(Math.abs(windAt(d,0,22.5,41.5).towards-180)<1e-8);
 assert.equal(windAt(d,0,20,40),null);
 d.cells[0][4][0]=null;assert.equal(windAt(d,0,22.5,41.5),null);
 d.cells.forEach(c=>{c[4][0]=0;c[5][0]=0;});assert.equal(windAt(d,0,22.5,41.5).speed,0);
});

test('thermometer and regional phenomena preserve model categories',()=>{
 const {thermometer,conditions}=require('../weather-zones.js');
 assert.equal(thermometer(null),null);assert(thermometer(-8).level<thermometer(8).level);assert(thermometer(8).level<thermometer(30).level);
 const d={model:'icon_eu',grid:{west:22,south:41,cols:2,rows:2,step:1},cells:Array.from({length:4},()=>[[-8],[100],[0],[0],[0],[0],[45],[800],[98]])};
 assert.deepEqual(conditions(d,0,22.5,41.5).map(c=>c.kind),['fog']);
 d.cells.forEach(c=>c[6][0]=66);assert.deepEqual(conditions(d,0,22.5,41.5).map(c=>c.kind),['ice']);
 d.cells.forEach(c=>c[6][0]=73);assert.deepEqual(conditions(d,0,22.5,41.5).map(c=>c.kind),[],'No snow without any precipitation, as on the map');
 d.cells.forEach(c=>c[2][0]=.04);assert.deepEqual(conditions(d,0,22.5,41.5).map(c=>c.kind),['snow']);
 assert.deepEqual(conditions(d,0,10,10),[]);
});

test('regional fallback respects polygon holes and unknown condition',()=>{
 const {contains,condition}=require('../weather-zones.js');
 const ring=[[0,0],[4,0],[4,4],[0,4],[0,0]],hole=[[1,1],[3,1],[3,3],[1,3],[1,1]];
 assert(contains({type:'Polygon',coordinates:[ring,hole]},[.5,.5]));
 assert(!contains({type:'Polygon',coordinates:[ring,hole]},[2,2]));
 assert(!contains({type:'MultiPolygon',coordinates:[[ring]]},[5,5]));
 const d={grid:{west:22,south:41,cols:2,rows:2,step:1},cells:Array.from({length:4},()=>[[null],[null],[null],[null],[null],[null],[null]])};
 assert.equal(condition(d,0,[22.5,41.5]).text,'Няма данни за облачността');
});

test('allocation-free interpolation matches the original numeric formula and reuses output',()=>{
 const d={grid:{west:22,south:41,cols:2,rows:2,step:1},cells:[[-8,70,.1],[12,100,3],[5,60,.6],[-2,90,2]].map(c=>c.map(n=>[n]))};
 const out=[];
 for(let y=0;y<=10;y++)for(let x=0;x<=10;x++){
  const dx=x/10,dy=y/10,w=[(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy];
  assert.equal(sample(d,0,22+dx,41+dy,[0,1,2],out),out);
  out.forEach((n,f)=>assert(Math.abs(n-d.cells.reduce((v,c,i)=>v+c[f][0]*w[i],0))<1e-10));
 }
 d.cells[0][1][0]=null;assert.equal(sample(d,0,22.5,41.5,[0,1,2],out)[1],null);
});

test('municipal risks preserve actual boundaries and require a local forecast signal',()=>{
 const {riskZones,contains}=require('../weather-zones.js');
 const municipalities=JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname,'../weather-municipalities.geojson'),'utf8'));
 assert.equal(municipalities.features.length,265);
 const kostenets=municipalities.features.find(f=>f.properties.name==='Kostenets');assert(kostenets);assert(contains(kostenets.geometry,[23.85,42.30]));
 const fixture=require('../audit/weather-zone-fixture.cjs'),d=fixture(),evidence=fixture.risks('?ids='+kostenets.properties.id).municipalities[0];
 d.cells.forEach(c=>c[6]=d.times.map(()=>0));const local={[kostenets.properties.id]:evidence};
 assert.equal(riskZones(d,0,municipalities).features.length,0,'cold temperature is not ice');
 d.cells[kostenets.properties.cells[0]][6][0]=45;d.cells[kostenets.properties.cells[0]][6][1]=66;
 evidence.points.forEach(p=>Object.values(p.models).forEach(m=>{m.weather_code[4]=66;}));
 for(const [h,kind] of [[0,'fog'],[1,'ice']]){
  const fc=riskZones(d,h,municipalities,local),f=fc.features.find(f=>f.properties.municipality==='Kostenets');assert.equal(f.properties.kind,kind);assert.deepEqual(f.geometry,kostenets.geometry);assert.equal(fc.features.length,1,'neighbouring municipalities need their own local evidence');
  fc.features.forEach(f=>{const source=municipalities.features.find(m=>m.properties.name===f.properties.municipality);assert(source.properties.cells.includes(kostenets.properties.cells[0]));assert.deepEqual(f.geometry,source.geometry);});
 }
 assert.equal(riskZones(d,0,null).features.length,0,'missing boundaries never fall back to grid tiles');
 assert.equal(riskZones({...d,grid:{...d.grid,step:.5}},0,municipalities).features.length,0,'mapping must match forecast grid');
 d.cells[kostenets.properties.cells[0]][6][0]=48;evidence.points.forEach(p=>Object.values(p.models).forEach(m=>{m.weather_code[3]=48;m.temperature_2m[3]=-2;}));assert.deepEqual(riskZones(d,0,municipalities,local).features.map(f=>f.properties.kind),['fog','ice']);
 assert.equal(riskZones(d,0,municipalities).features.length,0,'coarse signal alone never paints a municipality');
 for(const p of evidence.points)for(const m of Object.values(p.models)){m.weather_code[3]=45;m.visibility[3]=11900;}
 assert.equal(riskZones(d,0,municipalities,local).features.length,0,'audit case: fog code with 11.9 km visibility is not fog evidence');
 for(const p of evidence.points)p.models.icon_eu.visibility[3]=840;
 let f=riskZones(d,0,municipalities,local).features[0];assert(f.properties.disagreement);assert.equal(f.properties.visibility,840);
 evidence.points[1].models.icon_eu.visibility[3]=null;evidence.points[2].models.icon_eu.visibility[3]=20000;
 assert.equal(riskZones(d,0,municipalities,local).features.length,0,'one point cannot activate a whole municipality');
 evidence.points[1].models.gfs_global.visibility[3]=840;
 assert.equal(riskZones(d,0,municipalities,local).features.length,0,'do not pool one positive point from each model');
 evidence.points[1].models.icon_eu.visibility[3]=840;evidence.generated=Date.now()-7200001;
 assert.equal(riskZones(d,0,municipalities,local).features.length,0,'stale local evidence never paints a hazard');
 municipalities.features.forEach(f=>{assert(f.properties.cells.length);f.properties.cells.forEach(i=>assert(Number.isInteger(i)&&i>=0&&i<288));});
});

test('fog and ice risk keep unknowns and cold/dry separate from supported signals',()=>{
 const {fogSignal,hazardSignal}=require('../weather-zones.js');
 assert.equal(fogSignal(45,1000,99),false);assert.equal(fogSignal(45,999,99),true);assert.equal(fogSignal(45,null,99),null);assert.equal(fogSignal(61,400,99),false);assert.equal(fogSignal(45,400,60),false);
 const m={weather_code:[0,0,0,0],visibility:[20000,20000,20000,20000],relative_humidity_2m:[80,80,80,80],temperature_2m:[2,2,1,-2],precipitation:[0,0,0,0]};
 assert.equal(hazardSignal(m,3,'ice'),false);m.precipitation[1]=.5;assert.equal(hazardSignal(m,3,'ice'),'refreezing');m.temperature_2m[3]=null;assert.equal(hazardSignal(m,3,'ice'),null);
 m.weather_code[3]=48;m.temperature_2m[3]=4;assert.equal(hazardSignal(m,3,'ice'),false);
});


test('overview condition changes with forecast hour: sun, partial cloud, cloud, rain, snow',()=>{
 const {condition}=require('../weather-zones.js');
 const fields=[[17,16,15,12,0],[0,40,90,90,90],[0,0,0,1,1],[0,0,0,0,.2],[0,0,0,0,0],[0,0,0,0,0],[0,2,3,61,73]];
 const d={grid:{west:22,south:41,cols:2,rows:2,step:1},cells:Array.from({length:4},()=>fields)};
 assert.deepEqual([0,1,2,3,4].map(h=>condition(d,h,[22.5,41.5]).icon),['sun','partly-cloudy','cloud','cloud-rain','snowflake']);
});


test('hourly warmer uses the canonical shared route and rejects failed refreshes',async()=>{
 const {default:warm,config}=await import('../netlify/functions/weather-cache-warm.mjs');
 assert.equal(config.schedule,'7 * * * *');const original=global.fetch;
 try{global.fetch=async url=>{assert.equal(url,'https://sredna-skorost.netlify.app/.netlify/functions/weather-zones?v=5');return Response.json({generated:Date.now()});};await warm();
 global.fetch=async()=>new Response('Unavailable',{status:502});await assert.rejects(warm(),/502/);
 global.fetch=async()=>Response.json({generated:Date.now()-7200000});await assert.rejects(warm(),/not fresh/);
 }finally{global.fetch=original;}
});
test('current GPS precipitation uses observed wet and dry cells, with silent forecast fallback',()=>{
 const {radarCell,condition}=require('../weather-zones.js');
 const t=Date.UTC(2026,11,5,12),now=t+20*60000,p=[23.325,42.685];
 const tile={west:23,south:42,time:t+5*60000,cells:'-'.repeat(10000)};
 const set=c=>{tile.cells='-'.repeat(6832)+c+'-'.repeat(3167);};
 const d={grid:{west:23,south:42,step:1,rows:2,cols:2},cells:Array.from({length:4},()=>[[9],[90],[3],[0],[0],[0],[61]])};
 const icon=(pt=p,at=t,n=now)=>condition(d,0,p,radarCell(tile,pt,at,n)).icon;
 assert.equal(icon(),'cloud-rain');
 set('0');assert.equal(icon(),'cloud');
 for(const args of [[p,t+3600000,now],[p,t,t+35*60000],[[24,43],t,now]])assert.equal(icon(...args),'cloud-rain');
 set('1');d.cells.forEach(c=>c[2][0]=0);assert.equal(icon(),'cloud-rain');
 d.cells.forEach(c=>c[6][0]=73);assert.equal(icon(),'snowflake');
 assert.equal(radarCell(tile,p,t,t),null);
});
test('cold European tiles recover on a shared retry and expire the fallback after two hours',async()=>{
  const handler=(await import('../netlify/functions/weather-zones.mjs')).default;
  const originalFetch=global.fetch, originalNow=Date.now, start=Date.now(); let clock=start;
  Date.now=()=>clock;
  try {
    for(const tile of ['18,39','0,48']){
      clock=start;
      const req=new Request('https://local/?tile='+tile);let calls=0;
      global.fetch=async url=>{
        if(++calls===1)return new Response(null,{status:503});
        const time=Array.from({length:63},(_,i)=>Math.floor(clock/3600000)*3600+(i-3)*3600);
        const hourly=Object.fromEntries(url.searchParams.get('hourly').split(',').map(f=>[f,time.map(()=>0)]));
        return Response.json(Array.from({length:299},()=>({hourly:{...hourly,time}})));
      };
      const replies=await Promise.all([handler(req),handler(req)]);
      assert.equal(calls,2);assert(replies.every(r=>r.status===200));
      const d=await replies[0].json();assert.equal(d.grid.west,Number(tile.split(',')[0])-.3);
      global.fetch=async()=>new Response(null,{status:429,headers:{'retry-after':'120'}});
      clock=start+3700000;const fallback=await handler(req);
      assert.equal(fallback.status,200);assert.equal((await fallback.json()).generated,start);
      clock=start+7200000;assert.equal((await handler(req)).status,502);
    }
  }finally{global.fetch=originalFetch;Date.now=originalNow;}
});

test('Minsk regional response remains valid across the hour boundary',async()=>{
  const handler=(await import('../netlify/functions/weather-zones.mjs?hour-change')).default;
  const originalNow=Date.now,originalFetch=global.fetch;
  const hour=Math.floor(Date.now()/3600000)*3600000;
  let clock=hour-1500,calls=0;
  try{
    Date.now=()=>clock;
    global.fetch=async url=>{
      if(url.pathname.match(/weather-grid-part$|wide-v1\.bin$/))return new Response(null,{status:404});
      calls++;assert.equal(url.hostname,'api.open-meteo.com');
      const time=Array.from({length:63},(_,i)=>hour/1000+(i-4)*3600);
      const hourly=Object.fromEntries(url.searchParams.get('hourly').split(',').map(f=>[f,time.map(()=>0)]));
      clock=hour+3500;
      return Response.json(Array.from({length:299},()=>({hourly:{time,...hourly}})));
    };
    const r=await handler(new Request('https://local/?tile=24,51&area=110,215'));
    assert.equal(r.status,200);assert.equal((await r.json()).model,'best_match');assert.equal(calls,1);
  }finally{Date.now=originalNow;global.fetch=originalFetch;}
});

test('one snowy point of the emergency grid does not paint a whole region',()=>{
  const {animationGrid,coarseGrid,dropSparsePrecipitation,precipitationKind,sample}=require('../weather-zones.js');
  const make=key=>({model:'met_no',grid:coarseGrid(animationGrid(key)),cells:Array.from({length:16},()=>[[0],[50],[1],[null],[0],[0],[71],[null],[80]])});
  const wide=make('3,2,0'),near=make('0,33,8');
  assert.equal(precipitationKind(wide,0,12.5,41.9,sample(wide,0,12.5,41.9)),'snow');
  assert.equal(dropSparsePrecipitation(wide),true);
  const rome=sample(wide,0,12.5,41.9);
  assert.equal(precipitationKind(wide,0,12.5,41.9,rome),null);assert.equal(rome[0],0);assert.equal(rome[1],50);
  assert.equal(dropSparsePrecipitation(near),false);assert.equal(near.cells[0][2][0],1);
});
