const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
function encode(points) {
  let last = [0, 0], s = '';
  for (const p of points) p.forEach((x, i) => {
    const n = Math.round(x * 1e5); let d = n - last[i]; last[i] = n;
    d = d < 0 ? ~(d << 1) : d << 1;
    while (d >= 32) { s += String.fromCharCode((32 | (d & 31)) + 63); d >>>= 5; }
    s += String.fromCharCode(d + 63);
  });
  return s;
}
(async () => {
  const requests = [], p = [42.50001, 23.2]; let loaded = null;
  // Road geometry lives in the adjacent tile, within 25 m of the position.
  const records = [[90, 60, 0, encode([[42.49999, 23.19], [42.49999, 23.21]])]];
  const context = {AbortSignal,SSWeather:{countryAt:()=> 'bulgaria'},fetch: async url => {
    requests.push(url);
    if(url.startsWith('/.netlify/')) throw Error('offline');
    return {json: async () => url.endsWith('index.json') ? {tiles:['84_46','85_46']} : url.endsWith('84_46.json') ? records : []};
  }};
  vm.createContext(context); vm.runInContext(fs.readFileSync('roadlim.js', 'utf8'), context);
  const api = context.SSRoadLim;
  const ready = () => { loaded = api.feed(p, 90, 80, null, ready); };
  assert.equal(api.feed(p, 90, 80, null, ready), null);
  await new Promise(resolve => setImmediate(resolve));
  assert(requests.includes('lim/84_46.json'), 'index completion must load tiles without another GPS fix');
  assert.equal(loaded, 90, 'loaded limit must appear without another GPS fix, including adjacent tile');
  assert.equal(api.feed(p, 270, 80), 90);
  assert.equal(api.feed(p, 270, 80), 60, 'direction change still requires two fixes');
  assert.equal(api.feed([43, 24], null, 0), 60);
  assert.equal(api.feed([43, 24], null, 0), null, 'unknown road must not invent a limit');
  for (const [cls,settlement,expected] of [['motorway',false,140],['primary',false,90],['secondary',true,50],['primary',null,null]]) {
    const road = () => ({cls,settlement});
    api.feed([43,24],90,80,road);
    assert.equal(api.feed([43,24],90,80,road),expected);
  }
  console.log('PASS road limits: async first fix, adjacent tile, direction confirmation, unknown road');
})().catch(e => { console.error(e); process.exitCode = 1; });

const roadApi=require('../roadlim.js');
const near=[42,23], east=[[42,22.999],[42,23.001]], parallel=east.map(([lat,lon])=>[lat+.0001,lon]);
assert.equal(roadApi.match([{f:140,b:140,g:parallel},{f:null,b:null,g:east}],near,90),null);
assert.equal(roadApi.match([{f:90,b:60,g:east}],near,null),null);

const {test}=require('node:test');
test('regional empty data does not erase Bulgarian limits, explicit unknown overrides legacy data',async()=>{
  for(const [regional,expected] of [[[],60],[[{g:east,f:null,b:null}],null]]){
    const c={AbortSignal,SSWeather:{countryAt:()=> 'bulgaria'},fetch:async url=>({ok:true,json:async()=>
      url.startsWith('/.netlify/')?regional:url.endsWith('index.json')?{tiles:['84_46']}:[[60,60,0,encode(east)]]})};
    vm.runInNewContext(fs.readFileSync('roadlim.js','utf8'),c);
    const feed=()=>c.SSRoadLim.feed(near,90,75,()=>({cls:'motorway'}),feed);
    feed();await new Promise(r=>setImmediate(r));feed();assert.equal(feed(),expected);
  }
});
test('indexed geometry wins over guesses, handles both directions, and clears on stop',async()=>{
  const requests=[];
  const c={AbortSignal,SSWeather:{countryAt:()=> 'bulgaria'},fetch:async url=>{
    requests.push(url);
    return {ok:true,json:async()=>url.endsWith('index.json')?{tiles:['84_46'],schema:2,md5:'v2'}:
      {rows:[[90,60,0,encode(east)],[0,0,0,encode(parallel)]],cells:{42002300:[0,1]}}};
  }};
  vm.runInNewContext(fs.readFileSync('roadlim.js','utf8'),c);
  const feed=(p,h)=>c.SSRoadLim.feed(p,h,70,()=>({cls:'motorway'}));
  assert.equal(feed(near,90),null);
  await new Promise(r=>setImmediate(r));
  assert.equal(feed(near,90),90);
  assert.equal(feed(near,270),90);
  assert.equal(feed(near,270),60);
  c.SSRoadLim.reset();
  assert.equal(feed([42.0001,23],90),null);
  assert.deepEqual(requests,['lim/index.json','lim/84_46.json?v=v2']);
});

test('European boundary prefetch uses the next cell only after crossing',async()=>{
  const requests=[];
  const c={AbortSignal,SSWeather:{countryAt:()=> 'romania'},fetch:async url=>{
    requests.push(url);
    const f=url.endsWith('880,520')?70:50;
    return {ok:true,json:async()=>[{f,b:f,g:[[44.01,26.048],[44.01,26.052]]}]};
  }};
  vm.runInNewContext(fs.readFileSync('roadlim.js','utf8'),c);
  const feed=x=>c.SSRoadLim.feed([44.01,x],90,90);
  feed(26.049);await new Promise(r=>setImmediate(r));
  assert.equal(feed(26.049),70);
  feed(26.051);assert.equal(feed(26.051),50);
  assert.equal(requests.length,2);
});

test('European road jurisdictions independent of weather, including enclaves',()=>{
  const c={};
  for(const name of ['road-countries.js','roadlim.js'])vm.runInNewContext(fs.readFileSync(name,'utf8'),c);
  const places=[["AL",19.82,41.33],
    ["AD",1.52,42.51],
    ["AM",44.51,40.18],
    ["AT",16.37,48.21],
    ["AZ",49.87,40.41],
    ["BY",27.56,53.9],
    ["BE",4.35,50.85],
    ["BA",18.41,43.86],
    ["BG",23.32,42.7],
    ["HR",15.98,45.81],
    ["CY",33.36,35.14],
    ["CZ",14.44,50.08],
    ["DK",12.57,55.68],
    ["EE",24.75,59.44],
    ["FI",24.94,60.17],
    ["FR",2.35,48.86],
    ["GE",44.83,41.72],
    ["DE",13.4,52.52],
    ["GR",22.94,40.64],
    ["HU",19.04,47.5],
    ["IS",-21.94,64.15],
    ["IE",-6.26,53.35],
    ["IT",12.5,41.9],
    ["KZ",51.9,47.1],
    ["XK",21.16,42.66],
    ["LV",24.11,56.95],
    ["LI",9.52,47.14],
    ["LT",25.28,54.69],
    ["LU",6.13,49.61],
    ["MT",14.51,35.9],
    ["MD",28.86,47.01],
    ["MC",7.42,43.74],
    ["ME",19.26,42.44],
    ["NL",4.9,52.37],
    ["MK",21.43,41.99],
    ["NO",10.75,59.91],
    ["PL",21.01,52.23],
    ["PT",-9.14,38.72],
    ["RO",26.1,44.43],
    ["RU",37.62,55.75],
    ["SM",12.45,43.94],
    ["RS",20.46,44.82],
    ["SK",17.11,48.15],
    ["SI",14.51,46.06],
    ["ES",-3.7,40.42],
    ["SE",18.07,59.33],
    ["CH",7.45,46.95],
    ["TR",28.97,41.01],
    ["UA",30.52,50.45],
    ["GB",-0.13,51.51],
    ["VA",12.4534,41.9033]];
  for(const [code,x,y] of places)assert.equal(c.SSRoadLim.countryAt(x,y).slice(0,2),code,code);
  assert.equal(c.SSRoadLim.countryAt(-3.18,51.48),'GB-W');
  assert.equal(c.SSRoadLim.countryAt(4.35,50.85),'BE-C');
  assert.equal(c.SSRoadLim.countryAt(0,0),'');
});
test('local rules for unposted passenger car roads',()=>{
  const limit=roadApi.statutory;
  for(const [area,urban,rural] of [['BG',50,90],['DE',50,100],['RS',50,80],['BE-F',50,70],['BE-W',50,90],['GB-W',32.19,96.56],['AT',50,100],['RU',60,90],['FR',50,80]]) {
    assert.equal(limit(area,'secondary',true),urban);
    assert.equal(limit(area,'secondary',false),rural);
    assert.equal(limit(area,'secondary',null),null);
  }
  assert.equal(limit('BG','motorway',null),140);
  assert.equal(limit('BG','trunk',null,{regime:'BG:expressway'}),120);
  assert.equal(limit('BG','motorway_link',false),null);
  assert.equal(limit('DE','motorway',false),null);
  assert.equal(limit('BE-C','residential',true),30);
  assert.equal(limit('RO','primary',false,{european:true}),100);
  assert.equal(limit('GR','primary',true,{lanes:2}),30);
  assert.equal(limit('GR','primary',true,{lanes:2,one:true}),50);
  assert.equal(limit('ES','primary',true),null);
  assert.equal(limit('LT','primary',false,{surface:'gravel'}),70);
  assert.equal(limit('IE','secondary',false,{ref:'L'}),60);
  assert.equal(limit('DE','primary',true,{regime:'AT:rural'}),null);
});
test('regional endpoint through GPS feed: sign, named regime, conditional and untagged',async()=>{
  const handler=(await import('../netlify/functions/europe-road-limits.mjs')).default;
  const orig=global.fetch;
  try {
    for(const [tags,expected] of [[{maxspeed:'40'},40],[{maxspeed:'RO:urban'},50],[{'maxspeed:conditional':'40 @ wet'},null],[{int_ref:'E 60'},100],[{},90]]){
      global.fetch=async()=>Response.json({elements:[{tags:{highway:'primary',...tags},geometry:[{lat:44.43,lon:26.09},{lat:44.43,lon:26.11}]}]});
      const c={AbortSignal,fetch:url=>handler(new Request('https://local'+url))};
      for(const name of ['road-countries.js','roadlim.js'])vm.runInNewContext(fs.readFileSync(name,'utf8'),c);
      const feed=()=>c.SSRoadLim.feed([44.43,26.1],90,60,()=>({cls:'primary',settlement:false}));
      assert.equal(feed(),null);
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(feed(),expected);
    }
  } finally {global.fetch=orig}
});

test('statutory fallback in empty local cells and immediate priority of a mapped sign',async()=>{
  const c={AbortSignal,SSWeather:{countryAt:()=> 'bulgaria'},fetch:async url=>({ok:true,json:async()=>
    url.endsWith('index.json')?{tiles:['84_46'],schema:2,md5:'test'}:
      {rows:[[40,40,0,encode(east)]],cells:{42002300:[0]}}})};
  vm.runInNewContext(fs.readFileSync('roadlim.js','utf8'),c);
  const feed=p=>c.SSRoadLim.feed(p,90,60,()=>({cls:'secondary',settlement:true}));
  feed([42.02,23]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(feed([42.02,23]),50);
  assert.equal(feed(near),40);
});
test('failed regional lookup uses recognised road and settlement',async()=>{
  const c={AbortSignal,fetch:async()=>({ok:false})};
  for(const name of ['road-countries.js','roadlim.js'])vm.runInNewContext(fs.readFileSync(name,'utf8'),c);
  let speed;
  const refresh=()=>{speed=c.SSRoadLim.feed([48.21,16.37],90,60,()=>({cls:'secondary',settlement:true}),refresh)};
  refresh();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(speed,50);
});

test('road signed only for the other direction uses the general rule, a road without data stays unknown',()=>{
  const general=cls=>roadApi.statutory('BG',cls,false);
  assert.equal(roadApi.match([{f:null,b:70,g:east}],near,90,general),90);
  assert.equal(roadApi.match([{f:null,b:70,g:east}],near,270,general),70);
  assert.equal(roadApi.match([{f:null,b:null,g:east}],near,90,general),null);
  assert.equal(roadApi.match([{f:70,b:null,one:true,g:east}],near,270,general),undefined);
});
