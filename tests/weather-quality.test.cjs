const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reading}=require('../weather-zones.js');
const day=86400000;
test('public anchors, measurement units, missing pixels and preview isolation',async()=>{
  const {default:sites}=await import('../netlify/lib/weather-anchors.mjs');
  assert.equal(new Set(sites.map(s=>s.id)).size,67);
  assert(sites.every(s=>/^[A-Z]{4}$/.test(s.id)&&s.lat>=30&&s.lat<87&&s.lon>=-36&&s.lon<78));
  const {ground,pixel}=await import('../netlify/lib/weather-history.mjs');
  assert.equal(pixel([191,191,191,0]),false);
  assert.equal(pixel([128,128,128,0]),null);
  assert.equal(pixel([25,100,255,255]),true);
  const rows=[{icaoId:'LBSF',obsTime:1000,temp:0,wspd:10}];
  assert.deepEqual(ground(rows,'LBSF',1000000),[0,18.52]);
  assert.deepEqual(ground(rows,'LBSF',0),[null,null]);
  const run=await import('../netlify/functions/weather-evaluate.mjs');
  await run.default(null,{deploy:{context:'deploy-preview',published:false}});
});
test('rolling history, independent holdout, rejected drift and missing observations',async()=>{
  const {save}=await import('../netlify/lib/weather-score.mjs');
  const db={},store={get:async k=>structuredClone(db[k]),setJSON:async(k,v)=>{db[k]=structuredClone(v)}};
  const add=(i,error)=>save(store,{id:'LBSF'},{day:i*day,model:'icon_eu',rows:Array.from({length:24},(_,j)=>({
    at:i*day+j*3600000,ground:[error===null?null:10+error,10],power:[-10,15],forecast:[10,5,0],imerg:j?null:true
  }))});
  for(let i=0;i<20;i++)assert.equal((await add(i,1)).temp.offset,0);
  const good=await add(20,1);
  assert.equal(good.temp.offset,1);assert.equal(good.wind.offset,4);
  assert.equal((await add(20,null)).temp.n,504);
  assert.equal(db.index.LBSF.imerg.miss,21);
  for(let i=21;i<=45;i++)await add(i,i<28?-1:null);
  assert.equal(db.LBSF.length,45);
  assert.equal(db.index.LBSF.temp.offset,0);
  assert.equal(db.index.LBSF.temp.powerN,1080);
  assert.equal(await add(15,1),undefined);
});
test('adjust only near matching station and model at the calibrated lead',()=>{
  const generated=Math.floor(Date.now()/3600000)*3600000,model='icon_eu';
  const d={generated,model,grid:{west:23,south:42,step:1,rows:2,cols:2},windComponents:'towards-east-north-kmh',
    cells:Array.from({length:4},()=>[[9],[0],[0],[0],[0],[4],[0]])};
  const row={lat:42.5,lon:23.5,day:generated-5*day,model,temp:1,wind:-1};
  const read=(extra={},lead=24,near=null)=>reading({...d,times:[generated/1000+lead*3600]},0,[23.5,42.5],null,near,[{...row,...extra}]);
  assert.equal(read().v[0],10);assert.equal(read().w.speed,3);
  assert.equal(read({},0).v[0],9);
  assert.equal(read({},24,{station:{temp:0}}).v[0],0);
  for(const extra of [{temp:3},{lon:24},{day:generated-8*day},{model:'best_match'}])assert.equal(read(extra).v[0],9);
});
