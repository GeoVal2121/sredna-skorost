const test=require('node:test'), assert=require('node:assert/strict');
const total=6599680, half=1280, dy=180/(2*half+.5);
// Straight walk over the rows of the O1280 grid, independent of the closed formulas in the source.
function pointAt(index){
  let first=0;
  for(let y=0;y<2*half;y++){
    const nx=20+4*Math.min(y,2*half-1-y);
    if(index<first+nx){const lon=(index-first)*360/nx;return [(half-y-1)*dy+dy/2,lon>=180?lon-360:lon];}
    first+=nx;
  }
}
test('ECMWF grid index points at the nearest model cell across Europe and the poles',async()=>{
  const {gaussianIndex}=await import('../netlify/lib/ecmwf-files.mjs');
  for(const [lat,lon] of [[42.7,23.3],[30,-36],[87,78],[41.2,21.6],[0,0],[51.5,-.01],[-33.9,18.4],[60,179.99]]){
    const index=gaussianIndex(lat,lon),[a,b]=pointAt(index),d=Math.abs(b-lon);
    assert(index>=0&&index<total);
    assert(Math.abs(a-lat)<=dy,lat+' '+a);
    assert(Math.min(d,360-d)*Math.cos(lat*Math.PI/180)<.05,lon+' '+b);
  }
});
test('ECMWF files keep hours, units and snow apart, also across a file boundary',async()=>{
  const {ecmwfGrid,ecmwfVariable,gridPoints,gaussianIndex}=await import('../netlify/lib/ecmwf-files.mjs');
  const grid={west:20,south:40,step:2,cols:2,rows:2}, snowy=gaussianIndex(42,22), opened=new Set();
  const openFile=hole=>async url=>{
    const [,name,chunk]=/ecmwf_ifs\/(\w+)\/chunk_(\d+)\.om$/.exec(url);opened.add(chunk);
    return {getDimensions:()=>[1,total,504],dispose(){},read:async({ranges})=>{
      const point=ranges[1].start,hour=+chunk*504+ranges[2].start;
      return Float32Array.from({length:ranges[2].end-ranges[2].start},(_,i)=>{
        if(hole&&name==='cloud_cover'&&i===20)return NaN;
        return {temperature_2m:(hour+i)%100,cloud_cover:90,precipitation:point===snowy?1:0,snowfall_water_equivalent:point===snowy?1:0,wind_u_component_10m:10,wind_v_component_10m:-5}[name];
      });
    }};
  };
  for(const now of [Date.UTC(2026,11,24,1,30),Date.UTC(2026,11,30,12)]){
    opened.clear();
    const d=await ecmwfGrid(grid,(name,first)=>ecmwfVariable(name,gridPoints(grid),first,{openFile:openFile(false)}),now);
    assert.equal(opened.size,now===Date.UTC(2026,11,24,1,30)?2:1);
    assert.equal(d.times.length,63);assert.equal(d.times[3],Math.floor(now/3600000)*3600);assert.equal(d.cells.length,4);
    d.times.forEach((t,h)=>assert.equal(d.cells[0][0][h],t/3600%100));
    assert.deepEqual(d.cells.map(c=>c[3][5]),[0,0,0,.7]);assert.deepEqual(d.cells.map(c=>c[6][5]),[3,3,3,73]);
    assert.equal(d.cells[0][4][5],36);assert.equal(d.cells[0][5][5],-18);assert(d.cells.every(c=>c.length===9));
  }
  await assert.rejects(ecmwfGrid(grid,(name,first)=>ecmwfVariable(name,gridPoints(grid),first,{openFile:openFile(true)})),/Incomplete/);
});
test('a wide view is put together from its parts and the part endpoint accepts only known requests',async()=>{
  const {animationGrid}=require('../weather-zones.js');
  const zonesHandler=(await import('../netlify/functions/weather-zones.mjs?parts')).default;
  const partHandler=(await import('../netlify/functions/weather-grid-part.mjs')).default;
  const first=Math.floor(Date.now()/3600000)-3, part=q=>partHandler(new Request('https://local/x?'+q));
  for(const q of ['view=9,9,9&name=precipitation&first='+first,'view=3,3,0&name=../x&first='+first,'view=3,3,0&name=precipitation&first=5'])assert.equal((await part(q)).status,400);
  const original=global.fetch,asked=[];
  try{
    global.fetch=async url=>{
      const u=new URL(url);asked.push(u.searchParams.get('name'));assert.equal(u.origin,'https://local');assert.equal(u.searchParams.get('view'),'1,3,3');
      return Response.json(Array.from({length:285},()=>new Array(63).fill(1)));
    };
    const response=await zonesHandler(new Request('https://local/?view=1,3,3'));
    assert.equal(response.status,200);
    const d=await response.json();
    assert.equal(d.model,'ecmwf_ifs');assert.equal(asked.length,6);assert.equal(new Set(asked).size,6);assert.deepEqual(d.grid,animationGrid('1,3,3'));
  }finally{global.fetch=original;}
});
