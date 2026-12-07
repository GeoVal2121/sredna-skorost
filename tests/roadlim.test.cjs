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
