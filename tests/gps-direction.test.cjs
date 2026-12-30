const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const path = require('node:path'), core = require('../core.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
assert.doesNotMatch(read('map.js'), /(?:source|id): ["']trk["']/, 'GPS updates must not draw a trail behind the arrow');
let now = 0, features = [];
const map = { getZoom:()=>15, getBounds:()=>({contains:()=>true}), isSourceLoaded:()=>false, project: () => ({x:0,y:0}), queryRenderedFeatures: () => features,
  getSource: () => ({setData(){}}) };
class Marker { setLngLat(p){this.p=p;return this} addTo(){return this} setRotation(h){this.h=h;return this} }
const ctx = { SSCore: core, SSApp: { isDark:()=>false, tracker:()=>({speed:36,active:null}) },
  maplibregl:{Marker}, document:{getElementById:()=>({classList:{toggle(){}}})},
  performance:{now:()=>now}, requestAnimationFrame:()=>1, clearTimeout(){}, Date };
ctx.window=ctx; vm.createContext(ctx);
vm.runInContext(read('map.js').replace('  init();', `
  map = testMap; ready = true; carEl = {style:{}};
  window.qa = {onFix, updateHeading, animPos, roadSnap, forwardPath, along, moveRouteFront, setRoute,
    state:()=>({heading,hasHeading,anim}),
    reset:()=>{heading=0;hasHeading=false;headingAnchor=null;anim.to=null;},
    route:(line)=>{routeLine=line;routeHead=null;routeFrom=0;}};`), Object.assign(ctx,{testMap:map}));
const q=ctx.qa, base=[42,23];
const east=m=>[42,23+m/(111320*Math.cos(42*Math.PI/180))];
const fix=(m,extra={})=>({lat:east(m)[0],lon:east(m)[1],t:Date.now()+m*1000,acc:3,speed:1,heading:null,...extra});
const near=(a,b)=>assert(Math.abs(a-b)<0.1,`${a} != ${b}`);
q.updateHeading(fix(0));for(let m=2;m<=10;m+=2)q.updateHeading(fix(m));
near(q.state().heading,90); assert(q.state().hasHeading,'small movements accumulate');
q.updateHeading(fix(12,{heading:270,speed:0})); near(q.state().heading,90);
q.updateHeading(fix(14,{heading:270,speed:10,acc:80}));near(q.state().heading,90);
q.updateHeading(fix(16,{heading:270,speed:10}));near(q.state().heading,270);
function road(line){return {sourceLayer:'transportation',properties:{class:'primary'},geometry:{type:'LineString',coordinates:line.map(p=>[p[1],p[0]])}}}
features=[road([east(-100),east(100)])];q.reset();
q.onFix({...fix(0,{heading:95,speed:10}),lat:42+5/111320},null);
near(q.state().heading,90);assert(core.dist(q.state().anim.to,base)<0.1,'arrow snaps to road, not only trail');
const sidewalk={...fix(0,{heading:90,speed:1}),lat:42+12/111320};
q.onFix(sidewalk,base);
assert(core.dist(q.state().anim.to,[sidewalk.lat,sidewalk.lon])<0.1,'walking stays on GPS beside the road');
assert.equal(q.state().anim.v,1,'walking prediction uses measured speed');
q.onFix({...sidewalk,speed:10},base);
assert(core.dist(q.state().anim.to,[sidewalk.lat,sidewalk.lon])<0.1,'accurate fix cannot jump to a parallel road or route');
q.onFix({...sidewalk,speed:null},null);
assert.equal(q.state().anim.v,0,'unknown GPS speed cannot project an old driving speed');
q.reset();q.onFix(fix(0,{heading:270,speed:10}),null);near(q.state().heading,270);
assert(q.state().anim.path[1][1]<23,'reverse travel follows reverse geometry');
assert.equal(q.roadSnap(base,0),null,'perpendicular road rejected');
q.reset();q.onFix(fix(0,{heading:90,speed:10,acc:80}),null);
assert.equal(q.state().anim.v,0);assert.equal(q.state().anim.path,null);
features=[];q.route([east(-100),east(100)]);q.reset();
q.onFix(fix(0,{heading:270,speed:10}),base);
assert.equal(q.state().anim.path,null,'opposite route cannot force travel direction');
q.reset();q.onFix(fix(0,{heading:90,speed:10}),base);
assert(q.state().anim.path,'confirmed route follows its geometry');
const early=q.animPos(2000),late=q.animPos(60000);
assert(core.dist(early.p,late.p)<0.01,'no fabricated 60-second tunnel motion');
near(core.dist(base,late.p),0); // One fix cannot establish steady travel.
const sample=q.state().anim.sampleTime;
now=1000;
q.onFix(fix(10,{heading:90,speed:10,t:sample+1000}),east(10));
assert(core.dist(q.animPos(now+400).p,q.animPos(now+500).p)>0.1,'steady travel should still interpolate between the measured fixes');
near(core.dist(east(10),q.animPos(now+3000).p),3.5);
now+=1000;
q.onFix(fix(15,{heading:90,speed:0,t:sample+2000}),null);
near(core.dist(east(15),q.animPos(now+2000).p),0);
// A 1 Hz motorway feed used to freeze for 450 ms and leave the route behind.
const drawn = {};
map.getSource = id => ({setData(data){drawn[id]=data.geometry.coordinates;}});
q.reset();
q.setRoute(Array.from({length:120},(_,i)=>east(i*10)),false);
for(let i=0;i<3;i++){
  now=3000+i*1000;
  const m=i*40;
  q.onFix(fix(m,{heading:90,speed:40,t:sample+now}),east(m));
  const pos=q.animPos(now+900).p;
  if(i) assert(core.dist(q.animPos(now+700).p,pos)>6,'arrow keeps moving late in the GPS interval');
  q.moveRouteFront(pos,now+900);
  assert(core.dist(pos,drawn['route-front'][0].slice().reverse())<0.1);
  assert.deepEqual(drawn['route-front'].at(-1),drawn.route[0]);
}
now+=1000;
q.onFix({...fix(120,{heading:90,speed:40,t:sample+now}),lat:42+25/111320},east(120));
q.moveRouteFront(q.animPos(now+1000).p,now+1000);
near(core.dist(east(120),drawn['route-front'][0].slice().reverse()),0);
q.setRoute(null,false);
assert.equal(drawn['route-front'].length,0);
assert.equal(drawn.route.length,0);
now=0;
q.reset();q.onFix(fix(0,{heading:90,speed:10}),null);
assert.equal(q.state().anim.path,null,'stale route ignored when off route');
q.reset();q.onFix(fix(0,{heading:90,speed:131/3.6}),null);
assert(core.dist(q.animPos(1500).p,base)<0.1,'without confirmed road geometry, a motorway-speed marker must stay at the GPS fix');
features=[road([east(-50),east(50)]),road([[42+8/111320,23],[42+10/111320,east(50)[1]]])];
const candidate=q.roadSnap([42+7/111320,23],90,5);
assert(candidate && core.dist(candidate.pt,[42+7/111320,23])<=5);
const corner=[base,east(5),[42+30/111320,east(5)[1]]];
near(q.along(corner,10).h,0);near(q.along([base,base,east(10)],0).h,90);
// GPS that strays between buildings must not move a car to the parallel street, during the drive or at a light.
const street=road([east(-300),east(300)]),parallel=road([[42+16/111320,east(-300)[1]],[42+16/111320,east(300)[1]]]);
features=[street,parallel];q.reset();now=100000;
const drive=(m,off,extra)=>{now+=1000;q.onFix({...fix(m,{heading:90,speed:10,t:sample+now,...extra}),lat:42+off/111320},null);return q.state().anim.to;};
for(let i=0;i<4;i++)drive(i*10,0);
assert(core.dist(drive(40,11),east(40))<0.1,'a stray fix keeps the car on its street');
assert(core.dist(drive(40,11,{heading:null,speed:0}),east(40))<0.1,'waiting at a light keeps the car on its street');
assert(core.dist(drive(50,16),[42+16/111320,east(50)[1]])<0.1,'a fix on the other street moves the car there');
now+=61000;
assert(core.dist(drive(60,12,{speed:1}),[42+12/111320,east(60)[1]])<0.1,'a walk after the drive stays on GPS');
// A new fix beyond a bend must not pull the marker diagonally across the corner.
features=[road(corner)];q.reset();now=0;
q.onFix(fix(0,{heading:90,speed:5}),null);
now=500;
q.onFix({...fix(5,{heading:0,speed:5}),lat:42+4/111320},null);
for(let ms=0;ms<=400;ms+=16){
  const pos=q.animPos(now+ms).p;
  const offRoad=Math.min(Math.abs(pos[0]-42)*111320,core.dist(pos,[pos[0],east(5)[1]]));
  assert(offRoad<0.1,'marker cuts across bend: '+offRoad);
}
ctx.SSApp.tracker=()=>({speedValid:true,speedEstimated:true,speed:36,active:null});
q.reset();q.onFix(fix(0,{heading:90,speed:10}),null);
q.onFix(fix(1,{speed:null}),null);
assert.equal(q.state().anim.v,10,'continue smoothly with speed derived from fresh GPS positions');
// Exercise the shared GPS ingress: rejected fixes must reach none of its consumers.
const app=read('app.js'), gps={}, feeds=[];
const ingress={steady:new core.Steady(),lastFix:null,lastRecv:0,demoTimer:null,tracker:{last:null,feed:f=>{feeds.push(f);return[]},speed:0},
  $:()=>gps,SSCore:core,r0:Math.round,Date,cfg:{cams:false},onEvent(){},render(){},roadLimit(){},showCam(){},recover(){},saveAct(){},store:{get(){},set(){}},window:{}};
vm.createContext(ingress);vm.runInContext(app.slice(app.indexOf('  function onFix(fix)'),app.indexOf('  function start(resumed)')),ingress);
for(const bad of [{t:Date.now()-3500},{acc:200},{acc:NaN},{lat:NaN},{lon:181},{t:Date.now()-10000}]) ingress.onFix({...fix(0),...bad});
assert.equal(feeds.length,0);ingress.onFix(fix(0));assert.equal(feeds.length,1);
ingress.tracker.last={p:base,t:Date.now()};ingress.lastFix=fix(0);
ingress.onFix(fix(0,{t:ingress.tracker.last.t}));assert.equal(feeds.length,1);
ingress.onFix(fix(5000,{t:ingress.tracker.last.t+1000}));assert.equal(feeds.length,1);
// With the phone at rest, jitter must not reach the tracker or the displayed GPS position.
ingress.tracker.last=null;ingress.lastFix=null;
const restTime=Date.now();
for(const [i,m,v] of [[0,0,0],[1,2,0.2],[2,-2,null]]){
  ingress.onFix(fix(m,{speed:v,t:restTime+i*1000}));
  assert.equal(feeds.at(-1).speed,0);assert.equal(feeds.at(-1).lon,base[1]);
}
ingress.onFix(fix(4,{speed:1,t:restTime+3000}));
assert.equal(feeds.at(-1).lon,east(4)[1]);assert.equal(feeds.at(-1).speed,1);
// A stationary phone can converge away from the first fix without changing its accuracy estimate.
const rest=(i,m,acc=12,speed=0)=>{
  ingress.onFix(fix(m,{speed,acc,t:restTime+4000+i*1000}));
  return feeds.at(-1);
};
rest(0,0);
for(const [i,m] of [[1,-8],[2,8],[3,8.5]]) near(core.dist(base,[42,rest(i,m).lon]),0);
const corrected=rest(4,8,12,null);
near(core.dist(east(8),[42,corrected.lon]),0);
assert.equal(corrected.speed,0);
near(core.dist(east(8),[42,rest(5,45,65).lon]),0);
near(core.dist(east(10),[42,rest(6,10,3).lon]),0);
assert.equal(rest(7,14,3,1.4).lon,east(14)[1]);
// The arrow: noise, weak fixes and single strays must not throw it around, yet it must keep up with real travel.
{
  const at=(x,y)=>({lat:42+y/111320,lon:east(x)[1]}), off=(f,x,y=0)=>core.dist([f.lat,f.lon],[at(x,y).lat,at(x,y).lon]);
  let s=new core.Steady(),f;
  for(let i=0;i<30;i++)f=s.feed({...at(i%2?6:-6,i%3?-4:4),t:i*1000,acc:5,speed:0.2,heading:null});
  assert(off(f,0)<3,'a phone at rest settles in the middle of its noise: '+off(f,0));
  f=s.feed({...at(60,40),t:30000,acc:45,speed:null,heading:null});
  assert(off(f,0)<4,'a weak fix does not throw the arrow away: '+off(f,0));
  s=new core.Steady();
  for(let i=0;i<20;i++)f=s.feed({...at(i*25,0),t:i*1000,acc:4,speed:25,heading:90});
  assert(off(f,475)<1,'no lag at 90 km/h: '+off(f,475));
  f=s.feed({...at(500,60),t:20000,acc:45,speed:null,heading:null});
  assert(off(f,500)<3,'a weak fix on the move keeps the course: '+off(f,500));
  f=s.feed({...at(525,14),t:21000,acc:4,speed:25,heading:90});
  assert(off(f,525)<8,'a stray fix is softened: '+off(f,525));
  for(let i=0;i<4;i++)f=s.feed({...at(2000+i*25,300),t:22000+i*1000,acc:4,speed:25,heading:90});
  assert(off(f,2075,300)<1,'a lasting change of place is accepted: '+off(f,2075,300));
  for(let i=0;i<10;i++)f=s.feed({...at(2075,300+i*10),t:26000+i*1000,acc:4,speed:10,heading:0});
  assert(off(f,2075,390)<4,'a sharp turn is followed: '+off(f,2075,390));
  f=s.feed({...at(0,0),t:60000,acc:4,speed:0,heading:null});
  assert(off(f,0)<0.1,'after a break it starts afresh');
}
// Preview routes and weak fixes must not supply navigation snapping.
const nav = read('nav.js'), nc = {route:{},active:false,Number};
vm.createContext(nc);vm.runInContext(nav.slice(nav.indexOf('  function onFix(fix)'),nav.indexOf('  function icon(n)')),nc);
assert.equal(nc.onFix(fix(0)),null);nc.active=true;
assert.equal(nc.onFix(fix(0,{acc:80})),null);
// Accelerated demo timestamps cannot poison the next real GPS session.
let resets=0;
const dc={demoTimer:1,clearInterval(){},tracker:{reset(){resets++}},lastFix:fix(0),window:{},render(){},Date,
  clearRoadWarning(){}, $:()=>({classList:{remove(){}}})};
vm.createContext(dc);vm.runInContext(app.slice(app.indexOf('  function stopDemo()'),app.indexOf('  // ---------- връзки')),dc);
dc.stopDemo();assert.equal(resets,1);assert.equal(dc.lastFix,null);assert.equal(dc.demoTimer,null);
console.log('PASS GPS: accumulated course, stopped/poor accuracy, road alignment both directions, intersections, route mismatch, bounded prediction, invalid/stale/jumping fixes');
