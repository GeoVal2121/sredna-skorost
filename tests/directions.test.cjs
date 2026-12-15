const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const C=require('../core.js'),D=require('../data.js'),G=require('../geometry.js'),DG=require('../direction-geometry.js');
const source=fs.readFileSync('map.js','utf8'),model=C.buildModel(D,{});
const ctx={App:{model:()=>model},SSCore:C,SS_GEO:G,SS_DIRECTION_GEO:DG,geoCache:{}};ctx.window=ctx;vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('  function sectionsGeo'),source.indexOf('  var measureKeys')),ctx);
const features=ctx.sectionsGeo('24r').features;
const bend=[[25,42],[25.001,42],[25.002,42.0002]];
const curve=ctx.smoothBends(bend);
assert(curve.length>bend.length);
assert.deepEqual([curve[0],curve.at(-1)],[bend[0],bend[2]]);
assert(C.dist(curve[(curve.length-1)/2].slice().reverse(),[42,25.001])<=1);
const junction=[[25,42],[25.001,42],[25.001,42.001]];
assert.deepEqual(Array.from(ctx.smoothBends(junction)),junction);
// The moving front and the rest of the route must draw the same spline at their seam.
const road=[[25,42],[25.0015,42],[25.003,42.00011],[25.0045,42.00033],[25.012,42.002]];
const front=ctx.smoothBends(road.slice(0,3),null,road[3]);
const tail=ctx.smoothBends(road.slice(2),road[1]);
assert.deepEqual(front.at(-1),tail[0]);
assert.deepEqual(front.concat(tail.slice(1)),ctx.smoothBends(road));
const angle=(a,b)=>Math.atan2(b[1]-a[1],(b[0]-a[0])*Math.cos(42*Math.PI/180));
assert(Math.abs(angle(front.at(-2),front.at(-1))-angle(tail[0],tail[1]))<Math.PI/180);
// Long straights at both ends must ease into the turn without a sudden change in heading.
const transition=[[25,42],[25.008,42],[25.009,42.00008],[25.017,42.00136]];
for(const path of [transition,transition.slice().reverse()]){
  const line=ctx.smoothBends(path);
  const bearings=line.slice(1).map((b,i)=>angle(line[i],b));
  const turns=bearings.slice(1).map((h,i)=>Math.abs(((h-bearings[i])*180/Math.PI+540)%360-180));
  assert(turns[0]<0.15 && turns.at(-1)<0.15);
  assert(Math.max(...turns)<1);
}
assert.equal(features.length,model.sections.length);assert.equal(features.length,86);
assert.equal(features.filter(f=>f.properties.act).length,1);
for(const s of model.sections){const f=features.find(f=>f.properties.id===s.id);assert.equal(f.properties.up,+s.upcoming);assert.equal(f.properties.limit,s.limit);assert.equal(f.properties.L,s.L);}
assert.equal(features.find(f=>f.properties.id==='24f').properties.up,1);
assert.equal(features.find(f=>f.properties.id==='24r').properties.up,0);
assert.equal(Object.keys(DG).length,52);
for(let i=0;i<26;i++){
 const f=C.decodePolyline(DG[i+'f']),r=C.decodePolyline(DG[i+'r']);assert.notDeepEqual(f,r.slice().reverse());
 const row=D.sections[i],a=D.points[row[0]+':'+row[1]],b=D.points[row[0]+':'+row[3]];
 for(const [line,start,end] of [[f,a,b],[r,b,a]]){assert(C.dist(line[0],start)<41);assert(C.dist(line.at(-1),end)<41);}
}
for(let i=26;i<43;i++) assert.deepEqual(features.find(f=>f.properties.id===i+'f').geometry.coordinates,features.find(f=>f.properties.id===i+'r').geometry.coordinates.slice().reverse());
assert.equal(ctx.sectionsGeo(null).features.filter(f=>f.properties.act).length,0);
console.log('PASS 86 directions, 52 distinct carriageways, endpoints, statuses, active direction and shared-road reversal');
