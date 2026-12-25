const test=require('node:test'), assert=require('node:assert/strict');
const {animationGrid}=require('../weather-zones.js');
test('every wide view uses points of one shared lattice and still covers the map',()=>{
  for(let level=0;level<6;level++)for(let x=0;x<70;x++)for(let y=0;y<50;y++){
    const g=animationGrid([level,x,y].join());if(!g)continue;
    for(const n of [(g.west+36)/g.step,(g.south-30)/g.step])assert(n>-1e-6&&Math.abs(n-Math.round(n))<1e-6,[level,x,y,n].join());
  }
  for(const key of ['3,7,0','3,0,5','4,3,0','5,0,0']){
    const g=animationGrid(key);
    if(key==='3,7,0'||key==='4,3,0')assert(g.west+18*g.step>=78,key);
    if(key==='3,0,5'||key==='5,0,0')assert(g.south+(g.rows-1)*g.step>=87,key);
  }
});
test('prepared forecast serves the right point and hour and falls back when missing, damaged or old',async()=>{
  const {packWide,points,skipHours,windowHours,wideForecast}=await import('../netlify/lib/wide-forecast.mjs');
  const {gaussianIndex,variables}=await import('../netlify/lib/ecmwf-files.mjs');
  const value=(name,point,hour)=>name==='temperature_2m'?point%600/10-30:name==='cloud_cover'?hour%100:name==='precipitation'?.04:name==='snowfall_water_equivalent'?0:-3.5;
  const now=Date.now(), current=Math.floor(now/3600000), first=current-3, run=current-8;
  const file=packWide(run,variables.map(name=>points.map(p=>Array.from({length:windowHours},(_,h)=>value(name,p,run+skipHours+h)))));
  const original=global.fetch;let body=null,calls=0;
  try{
    global.fetch=async()=>{calls++;return body?new Response(body):new Response(null,{status:404});};
    await assert.rejects(wideForecast(animationGrid('3,3,0'),now),/404/);
    body=file.buffer.slice(0,1000);await assert.rejects(wideForecast(animationGrid('3,3,0'),now),/size/);
    body=file.buffer;calls=0;
    for(const key of ['2,3,2','2,15,8','3,3,0','3,7,5','4,1,0','5,0,0']){
      const g=animationGrid(key), d=await wideForecast(g,now);
      assert.deepEqual(d.grid,g);assert.equal(d.model,'ecmwf_ifs');assert.equal(d.times[3],(first+3)*3600);
      for(const i of [0,18,19*4+7,g.cols*g.rows-1]){
        const point=gaussianIndex(g.south+Math.floor(i/19)*g.step,g.west+i%19*g.step);
        assert.equal(d.cells[i][0][5],Math.round(value('temperature_2m',point)*100)/100,key+' '+i);
        assert.equal(d.cells[i][1][5],(first+5)%100);assert.equal(d.cells[i][4][5],-12.6);
      }
    }
    assert.equal(calls,1);
    assert.equal(await wideForecast(animationGrid('1,3,3'),now),null);
    await assert.rejects(wideForecast(animationGrid('3,3,0'),now+60*3600000),/Incomplete/);
  }finally{global.fetch=original;}
});
