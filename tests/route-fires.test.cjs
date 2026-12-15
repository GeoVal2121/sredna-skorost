const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'), NC=require('../navcore.js');

test('FIRMS rejects stale, future, weak and duplicate satellite observations',async()=>{
  const {detections,supported}=await import('../netlify/functions/route-fires.mjs');
  const header='latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version';
  const rows=['0600,N20,high','1201,N21,high','0900,N20,low','0900,N20,nominal','0900,N20,nominal'];
  const parse=()=>detections([header,...rows.map(r=>'42,23,310,0.5,0.5,2026-12-15,'+r+',2.0NRT')].join('\n'),Date.parse('2026-12-15T12:00Z'));
  assert.equal(parse().length,2);
  assert.deepEqual(supported(parse()),[]);
  rows.push('1000,N21,nominal');
  assert.equal(supported(parse()).length,2);
  assert.equal(supported([[42,23,1,'N20','high']]).length,1);
});

test('only fresh signals ahead beside the active route appear, with no route in the request',async()=>{
  const src=fs.readFileSync(require.resolve('../nav.js'),'utf8'),label={},requests=[];
  const line=[[42,23],[42.05,23],[42.2,23]],cum=NC.cum(line);
  const ctx={NC,route:{line,cum,total:cum.at(-1),steps:[],duration:1000},active:true,
    $:()=>label,clearTimeout(){},setTimeout(){},AbortSignal,fetch:async(url,options)=>{
      requests.push([url,options.body]);
      return Response.json([[42.03,23.001,Date.now()],[42.13,23,Date.now()],[42.06,23.05,Date.now()],[42.07,23,Date.now()-21600001]]);
    }};
  vm.runInNewContext(src.slice(src.indexOf('  var fires='),src.indexOf('  function onFix(fix)')),ctx);
  const at=y=>ctx.checkFires(NC.progress(ctx.route,[y,23]));
  at(42);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(label.hidden,false);
  assert.match(label.textContent,/Възможен пожар/);
  at(42.031);
  assert.equal(label.hidden,true);
  at(42.05);
  assert.equal(label.hidden,false);
  ctx.checkFires({off:100});
  assert.equal(label.hidden,true);
  assert.deepEqual(requests,[['/.netlify/functions/route-fires',undefined]]);
});
