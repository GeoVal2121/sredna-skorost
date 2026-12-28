const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const root=__dirname+'/../',read=f=>fs.readFileSync(root+f);
test('Every script and stylesheet in the page carries the release or its content hash',()=>{
  const release=JSON.parse(read('version.json')).v,html=read('index.html').toString();
  const files=[...html.matchAll(/<(?:script[^>]* src|link rel="stylesheet" href)="([^"?]+)(?:\?v=([^"]+))?"/g)];
  assert(files.length>20);
  for(const [,file,v] of files)
    if(v!==release)assert.equal(v,crypto.createHash('sha256').update(read(file)).digest('hex').slice(0,12),file);
});
test('The service worker leaves limits, cameras, forecasts and the version to the network',()=>{
  const on={},base='https://sredna-skorost.netlify.app/';
  vm.runInNewContext(read('sw.js').toString(),{URL,self:{location:base+'sw.js',addEventListener:(k,f)=>{on[k]=f;}},caches:{match:async()=>1,open:async()=>({})},fetch:async()=>new Response(),setTimeout});
  const handled=(url,extra)=>{let r=false;on.fetch({request:{url,method:'GET',mode:'cors',...extra},respondWith(){r=true;},waitUntil(){}});return r;};
  for(const u of ['version.json?t=1','lim/index.json','lim/84_46.json?v=v2','eu-cameras/overview.geojson','average-europe.geojson','.netlify/functions/weather-zones?view=2,7,2','.netlify/functions/europe-road-limits?tile=1'])assert(!handled(base+u),u);
  assert(!handled('https://photon.komoot.io/api/?q=x'));assert(!handled(base+'app.js?v=1',{method:'POST'}));
  assert(handled(base+'app.js?v=1'));assert(handled(base+'?v=1',{mode:'navigate'}));assert(handled('https://tiles.openfreemap.org/planet'));assert(handled('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/6/36/23.png'));
});
test('The stored page opens without waiting for the network, except for a new release',async()=>{
  const on={},base='https://sredna-skorost.netlify.app/',stored={stored:true};
  vm.runInNewContext(read('sw.js').toString(),{URL,self:{location:base+'sw.js',addEventListener:(k,f)=>{on[k]=f;}},caches:{match:async()=>stored,open:async()=>({})},fetch:()=>new Promise(()=>{})});
  const open=url=>{let answer;on.fetch({request:{url,method:'GET',mode:'navigate'},respondWith(r){answer=r;},waitUntil(){}});return Promise.race([answer,new Promise(r=>setTimeout(r,50,'waiting'))]);};
  assert.equal(await open(base),stored);assert.equal(await open(base+'?v=2'),'waiting');
});
