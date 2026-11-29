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
  const ctx={};for(const f of ['feed-areas.js','weather-zones.js','weather.js'])load(f,ctx);
  for(const [lon,lat,expected] of [[23.32,42.69,'bulgaria'],[26.10,44.43,'romania'],[-.12,51.5,'united-kingdom'],[13.4,52.51,'germany'],[2.35,48.86,'france'],[0,0,null]])
    assert.equal(ctx.SSWeather.countryAt(lon,lat),expected);
});

test('road tiles preserve mph and variable limits and reject off-grid requests',async()=>{
  const handler=(await import('../netlify/functions/europe-road-limits.mjs')).default;
  const req=q=>new Request('https://local/'+q);
  assert.equal((await handler(req('?tile=0,0'))).status,400);
  const orig=global.fetch;
  try {
    global.fetch=async()=>Response.json({elements:[{geometry:[{lat:51.5,lon:-.12},{lat:51.51,lon:-.12}],tags:{'maxspeed':'30 mph'}},{geometry:[{lat:51.5,lon:-.12},{lat:51.51,lon:-.12}],tags:{maxspeed:'50','maxspeed:conditional':'30 @ rain'}}]});
    const rows=await (await handler(req('?tile=1030,-3'))).json();
    assert.equal(rows.length,1);assert.equal(rows[0].f,48.28);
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
