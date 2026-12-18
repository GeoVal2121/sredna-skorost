const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{test}=require('node:test');
const core=require('../core.js');
const load=(name,context)=>vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),context);

test('European section geometry, gates, length and direction agree for every tracked relation',()=>{
  const ctx={};load('data.js',ctx);load('eu-tracks.js',ctx);
  const geom={}, bg=core.buildModel(ctx.SS_DATA,{}).sections;
  core.addEuropeanSections(ctx.SS_DATA,ctx.SS_EU_TRACKS,geom);
  const model=core.buildModel(ctx.SS_DATA,{});
  assert.deepEqual(model.sections.slice(0,bg.length),bg);
  assert.equal(new Set(model.sections.map(s=>s.id)).size,model.sections.length);
  for(const s of model.sections.slice(bg.length)){
    const points=core.decodePolyline(geom[s.id]);
    assert(core.dist(points[0],model.points[s.fromKey].p)<1);
    assert(core.dist(points.at(-1),model.points[s.toKey].p)<1);
    const length=points.reduce((n,p,i)=>i?n+core.dist(points[i-1],p):0,0);
    assert(Math.abs(length-s.L*1000)<Math.max(5,length*.01));
    assert.equal(core.measureSections(model,[s.fromKey,s.toKey]).total,s.L);
  }
});

test('national warning feeds change across borders',()=>{
  const ctx={};for(const f of ['road-countries.js','roadlim.js','feed-areas.js','weather-zones.js','weather.js'])load(f,ctx);
  for(const [lon,lat,expected] of [[23.32,42.69,'bulgaria'],[26.10,44.43,'romania'],[-.12,51.5,'united-kingdom'],[13.4,52.51,'germany'],[2.35,48.86,'france'],[0,0,null]])
    assert.equal(ctx.SSWeather.countryAt(lon,lat),expected);
  for(const [lon,lat,feed] of [[33.38,35.19,'cyprus'],[12.57,55.68,'denmark'],[-9.14,38.72,'portugal'],[20.46,44.82,'serbia'],[18.07,59.33,'sweden']])
    assert.equal(ctx.SSWeather.warningFeed(ctx.SSWeather.countryAt(lon,lat)),feed);
  for(const [lon,lat,country] of [[19.82,41.33,'albania'],[12.4534,41.9033,'vatican'],[7.42,43.74,'monaco']]){
    assert.equal(ctx.SSWeather.countryAt(lon,lat),country);
    assert.equal(ctx.SSWeather.warningFeed(country),null);
  }
});

test('road tiles preserve mph and variable limits and reject off-grid requests',async()=>{
  const handler=(await import('../netlify/functions/europe-road-limits.mjs')).default;
  const req=q=>new Request('https://local/'+q);
  assert.equal((await handler(req('?tile=0,0'))).status,400);
  const orig=global.fetch;
  try {
    global.fetch=async()=>Response.json({elements:[{geometry:[{lat:51.5,lon:-.12},{lat:51.51,lon:-.12}],tags:{'maxspeed':'30 mph'}},{geometry:[{lat:51.5,lon:-.12},{lat:51.51,lon:-.12}],tags:{maxspeed:'50','maxspeed:conditional':'30 @ rain'}}]});
    const rows=await (await handler(req('?tile=1030,-3'))).json();
    assert.equal(rows.length,2);assert.equal(rows[0].f,48.28);assert.equal(rows[1].f,null);
    const cases=[
      [{'zone:maxspeed':'DE:30'},30,30],
      [{maxspeed:'90','maxspeed:motorcar:forward':'60'},60,90],
      [{maxspeed:'signals'},null,null],
      [{maxspeed:'80','maxspeed:forward:conditional':'50 @ wet'},null,80]
    ];
    global.fetch=async()=>Response.json({elements:cases.map(([tags])=>({tags,geometry:[{lat:51,lon:1},{lat:51,lon:1.01}]}))});
    const limits=await (await handler(req('?tile=1030,-3'))).json();
    assert.deepEqual(limits.map(w=>[w.f,w.b]),cases.map(c=>c.slice(1)));
  } finally {global.fetch=orig;}
});

test('country overview preserves camera positions in Monaco and Liechtenstein',()=>{
  const dir=path.join(__dirname,'..','eu-cameras');
  const overview=JSON.parse(fs.readFileSync(path.join(dir,'overview.geojson'))).features;
  for(const [west,south,east,north] of [[7.41,43.72,7.45,43.76],[9.47,47.04,9.64,47.28]]){
    const visible=overview.filter(f=>{
      const [lon,lat]=f.geometry.coordinates;
      return f.properties.border && lon>=west && lon<=east && lat>=south && lat<=north;
    });
    assert(visible.length);
    for(const f of visible){
      const [lon,lat]=f.geometry.coordinates;
      const tile=Math.floor(lat/4)+'_'+Math.floor(lon/4)+'.json';
      assert(JSON.parse(fs.readFileSync(path.join(dir,tile))).some(c=>c[0]===lat&&c[1]===lon));
    }
  }
});

test('Bulgarian fixed cameras use the same overview grid as the European tiles',()=>{
  const rows=require('../cameras.js');
  const cells=new Set(JSON.parse(fs.readFileSync(path.join(__dirname,'../eu-cameras/overview.geojson'))).features.map(f=>{
    const [lon,lat]=f.geometry.coordinates;
    return Math.floor(lat*4)+','+Math.floor(lon*4);
  }));
  for(const [lat,lon] of rows) assert(cells.has(Math.floor(lat*4)+','+Math.floor(lon*4)));
});

test('Italian Tutor catalogue preserves direction, grouped OSM matches and vehicle-specific limits',()=>{
  const catalogue=JSON.parse(fs.readFileSync(path.join(__dirname,'../italy-tutor.geojson'),'utf8'));
  const sections=catalogue.features.map(f=>f.properties);
  assert.equal(new Set(sections.map(s=>[s.road,s.entry,s.exit].join('|'))).size,204);
  assert.equal(sections.filter(s=>s.groupOsm).length,6);
  assert.equal(new Set(sections.filter(s=>s.groupOsm).map(s=>s.groupOsm)).size,2);
  assert.equal(sections.filter(s=>s.osm).length,3);
  assert.equal(sections.filter(s=>s.lightLimit!=null).length,8);
  assert(sections.every(s=>s.lightLimit==null || (s.road==='A56'&&s.lightLimit===80&&s.limitSource==='naples')));
  const ctx={};load('data.js',ctx);load('eu-tracks.js',ctx);
  const geom={};core.addEuropeanSections(ctx.SS_DATA,ctx.SS_EU_TRACKS,geom);
  const model=core.buildModel(ctx.SS_DATA,{}),t=new core.Tracker(model,{margin:3});
  const tracks=model.sections.filter(s=>s.roadName.includes('Tutor'));
  assert.equal(tracks.length,2);
  for(const s of tracks){
    assert.equal(s.limit,null);
    assert.equal(s.roadName,'A26 · Tutor · Италия');
    t.active={sec:s,t0:0,odo0:t.odo-1000};
    const state=t.activeState(30000);
    assert(state.avg>110);assert.equal(state.status,'ok');assert.equal(state.rec,null);
    const ev=[];t.pass(s.toKey,{t:60000},ev);
    assert(ev.some(e=>e.type==='finish'&&e.avg>110&&!e.over));
  }
});

test('road limit provider retries 429 once and uses the same directional parser as the local import',async()=>{
  const {default:handler,roadLimits}=await import('../netlify/functions/europe-road-limits.mjs');
  const tags={highway:'primary',oneway:'-1','maxspeed:forward':'60','maxspeed:backward':'90'};
  assert.equal(roadLimits({'maxspeed:type':'BG:rural'}).f,90);
  assert.equal(roadLimits({maxspeed:'BG:urban'}).f,50);
  assert.equal(roadLimits({maxspeed:'BG:living_street'}).f,20);
  assert.equal(roadLimits({maxspeed:'90','maxspeed:variable':'yes'}).f,null);
  assert.equal(roadLimits({maxspeed:'90','maxspeed:forward:motorcar:conditional':'50 @ wet'}).f,null);
  const orig=global.fetch;
  try {
    let calls=0;
    global.fetch=async()=>++calls===1?new Response(null,{status:429,headers:{'retry-after':'0'}}):
      Response.json({elements:[{tags,geometry:[{lat:42,lon:24},{lat:42,lon:25}]}]});
    const rows=await (await handler(new Request('https://local/?tile=840,480'))).json();
    assert.equal(calls,2);
    assert.deepEqual(rows,[{f:90,b:60,one:true,g:[[42,25],[42,24]]}]);
  } finally {global.fetch=orig}
});

test('all trackable European directions agree with map limits, including unconfirmed sections',()=>{
  const ctx={};load('eu-tracks.js',ctx);
  const tracks=new Map(ctx.SS_EU_TRACKS.map(row=>['relation/'+row[0],row[4]]));
  const checked=new Set();
  for(const {properties:p} of JSON.parse(fs.readFileSync(path.join(__dirname,'../average-europe.geojson'))).features){
    if(!tracks.has(p.osm))continue;
    assert.equal(p.limitKmh??null,tracks.get(p.osm),p.osm);
    checked.add(p.osm);
  }
  assert.equal(checked.size,tracks.size);
});
