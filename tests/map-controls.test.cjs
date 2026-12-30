const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../map.js'),'utf8');
let click,pitch=0,pitchChanged;
const compass={dataset:{},setAttribute(k,v){this[k]=v},addEventListener(type,fn,capture){assert.equal(type,'click');assert.equal(capture,true);click=fn}};
const ctx={App:{cfg:{headUp:true}},map:{getContainer:()=>({querySelector:()=>compass}),getPitch:()=>pitch,on:(name,fn)=>{assert.equal(name,'pitch');pitchChanged=fn},easeTo:opts=>{pitch=opts.pitch;pitchChanged()}}};
vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('  var selectedPitch'),source.indexOf('  var geoCache')),ctx);
vm.runInContext(source.slice(source.indexOf('    // The existing compass'),source.indexOf('    // без интернет/плочки')),ctx);
assert.equal(compass.dataset.view,'3D');
const event={preventDefault(){},stopImmediatePropagation(){}};
click(event);assert.equal(pitch,60);assert.equal(compass.dataset.view,'2D');assert.equal(ctx.targetPitch(),60);
click(event);assert.equal(pitch,0);assert.equal(compass.dataset.view,'3D');assert.equal(ctx.targetPitch(),0);
ctx.App.cfg.headUp=false;assert.equal(ctx.targetPitch(),0);
assert(source.includes('pitch: targetPitch()'));assert(source.includes('(targetPitch() - map.getPitch())'));
console.log('PASS: 3D/2D label, toggle, selected pitch respected by following and recentering');

vm.runInContext(source.slice(source.indexOf('  var wideRoute'),source.indexOf('  function init()')),ctx);
const originalWidth=['interpolate',['linear'],['zoom'],10,3,20,18];
const motorway={id:'road_motorway','source-layer':'transportation',paint:{'line-width':originalWidth}};
ctx.roadWidths=[ctx.roadWidth3D(motorway)];
const widths={};
ctx.map.getLayer=()=>true;
ctx.map.setPaintProperty=(id,key,value)=>{widths[id]=value};
pitch=60;
ctx.updateRouteWidth();
assert(widths.road_motorway.at(-3)>widths['route-case'].at(-3),'3D route fits inside the carriageway at zoom 17');
assert.deepEqual(widths.route,widths['route-front']);
pitch=0;
ctx.updateRouteWidth();
assert.deepEqual(widths.road_motorway,originalWidth);
assert.equal(widths.route,7);

// Keep the base road until the curved geometry loads, and restore it in 2D.
let zoom=16.8;
ctx.bendLayers=[motorway];
ctx.bendSource='openmaptiles';
ctx.map.getZoom=()=>zoom;
ctx.wideRoute=true;
const loaded={type:'sourcedata',sourceId:'bend-roads',isSourceLoaded:true,tile:{state:'loaded'}};
ctx.refreshBends(loaded);
assert.equal(ctx.bendsVisible,false);
ctx.bendCenter={};
ctx.refreshBends(loaded);
assert.equal(widths.road_motorway,0);
assert.equal(widths['bend-road_motorway'],1);
zoom=14;
ctx.refreshBends();
assert.equal(widths.road_motorway,1);
assert.equal(widths['bend-road_motorway'],0);
ctx.wideRoute=false;
ctx.bendSource=null;

// Full follow camera: slow travel and stop use the same interpolated course as the arrow.
let camera, stopped=0, zooming=false;
Object.assign(ctx,{follow:true,touching:false,hasHeading:true,car:{setLngLat(){return this},setRotation(){}},carEl:{style:{}},
  anim:{to:[42,23],lastFix:0},animPos:()=>({p:[42,23],h:90,t:1}),performance:{now:()=>0},
  requestAnimationFrame:()=>1,raf:null,camBearing:null,window:{},userZoom:false});
ctx.App.tracker=()=>({speed:6});
ctx.map={getCanvas:()=>({clientHeight:750}),getPitch:()=>0,getZoom:()=>15,isZooming:()=>zooming,getBearing:()=>30,
  getCenter:()=>({lat:42,lng:23}),getPadding:()=>({top:0,bottom:0}),
  jumpTo:o=>camera=o,stop:()=>stopped++};
vm.runInContext(source.slice(source.indexOf('  function pad()'),source.indexOf('  var ROADS =')),ctx);
ctx.map.getVerticalFieldOfView=()=>36.86989765;
ctx.selectedPitch=60;
assert.equal(ctx.pad().top,397);
ctx.selectedPitch=0;
assert.equal(ctx.pad().top,375);
ctx.App.cfg.headUp=true;ctx.frame();assert.equal(camera.bearing,90,'slow travel must point forward');
ctx.animPos=()=>({p:[42.001,23],h:180,t:1});ctx.frame();assert.equal(camera.bearing,180,'turn follows arrow without extra camera lag');
ctx.App.tracker=()=>({speed:0});ctx.frame();assert.equal(camera.bearing,180,'stop preserves reliable heading');
ctx.App.cfg.headUp=false;ctx.frame();assert.equal(camera.bearing,0,'explicit north-up remains available');
ctx.App.cfg.headUp=true;ctx.hasHeading=false;ctx.frame();assert.equal(camera.bearing,30,'unknown heading must not invent north');
ctx.hasHeading=true;
vm.runInContext(source.slice(source.indexOf('  function recenter()'),source.indexOf('  function refresh()')),ctx);
ctx.recenter();assert.equal(stopped,1);ctx.frame();assert.equal(camera.bearing,180,'recenter cannot leave follow locked behind moveend');
console.log('PASS: forward camera at low speed, turns, stop, north-up, unknown bearing, recenter resume');
const settledMap=Object.assign({},ctx.map,{
  getCenter:()=>({lat:camera.center[1],lng:camera.center[0]}),
  getBearing:()=>camera.bearing,getPadding:()=>camera.padding,
  jumpTo(){assert.fail('settled camera must not trigger another map movement')}
});
const originalMap=ctx.map;
ctx.map=settledMap;ctx.frame();ctx.map=originalMap;

ctx.SSCore=require('../core.js');
const street=[42.66,23.28];
ctx.updateSettlement(true,street);ctx.updateSettlement(true,street);ctx.frame();assert.equal(camera.zoom,undefined);
ctx.updateSettlement(true,street);ctx.frame();assert(camera.zoom>15,'entering a settlement zooms in without a route');
ctx.map.getZoom=()=>18;
ctx.frame();assert.equal(camera.zoom,undefined,'a closer city view stays close');
ctx.map.getZoom=()=>17;
for(let i=0;i<20;i++) ctx.updateSettlement(false,[street[0]+(i%2)*0.00005,street[1]]);
ctx.frame();assert.equal(camera.zoom,undefined,'stationary fixes with GPS drift cannot trigger zoom out');
ctx.updateSettlement(null);ctx.updateSettlement(false,street);ctx.updateSettlement(false,[42.661,23.28]);
ctx.frame();assert.equal(camera.zoom,undefined,'missing data resets exit confirmation');
ctx.updateSettlement(false,[42.662,23.28]);ctx.frame();assert(camera.zoom<17,'leaving zooms out');
ctx.userZoom=true;ctx.frame();assert.equal(camera.zoom,undefined,'manual zoom takes priority');
zooming=true;camera=null;ctx.frame();assert.equal(camera,null,'following waits for the zoom buttons');zooming=false;
assert(!/refollow/.test(source),'a map moved by hand stays there');

vm.runInContext(source.slice(source.indexOf('  function roadAt('),source.indexOf('  function setRoute(')),ctx);
ctx.ready=true;ctx.offline=false;ctx.userZoom=false;
ctx.map.project=()=>({x:50,y:50});
const feature=(sourceLayer,kind)=>({sourceLayer,properties:{class:kind}});
let surroundings=[];
ctx.map.queryRenderedFeatures=box=>box[0][0]===44?[feature('transportation','minor')]:surroundings;
ctx.App.tracker=()=>({speed:5});
ctx.window.SSNav=ctx.SSNav={active:()=>true};
ctx.inSettlement=null;ctx.updateSettlement(null);ctx.map.getZoom=()=>18;
for(let i=0;i<180;i++){
  const position=[street[0]+i*0.000012,street[1]];
  ctx.updateSettlement(ctx.roadAt(position).settlement,position);
  ctx.frame();assert.equal(camera.zoom,undefined,'walking along an unclassified city street keeps the close zoom');
}
surroundings=[feature('landcover','farmland')];
assert.equal(ctx.roadAt(street).settlement,false);
surroundings.push(feature('landuse','residential'));
assert.equal(ctx.roadAt(street).settlement,true);

{ // the area for the general limit comes from the map data, because the style draws no residential zones up close
  const homes={properties:{class:'residential'},geometry:{type:'Polygon',coordinates:[[[23.27,42.65],[23.29,42.65],[23.29,42.67],[23.27,42.67],[23.27,42.65]]]}};
  let loaded=true;
  surroundings=[];ctx.map.getZoom=()=>17;ctx.map.getBounds=()=>({contains:()=>true});
  ctx.map.querySourceFeatures=()=>[homes];ctx.map.isSourceLoaded=()=>loaded;
  const area=p=>ctx.roadArea(p).settlement;
  assert.equal(area(street),true,'inside a residential zone that is not drawn');
  assert.equal(area([42.68,23.28]),false,'open road outside it');
  const station=[[23.2795,42.6795],[23.2800,42.6795],[23.2800,42.6800],[23.2795,42.6800],[23.2795,42.6795]]; // 0.2 ha
  ctx.map.querySourceFeatures=()=>[{properties:{class:'commercial'},geometry:{type:'Polygon',coordinates:[station]}}];
  assert.equal(area([42.6798,23.2798]),false,'a petrol station by the road is not a town');
  loaded=false;ctx.map.queryRenderedFeatures=()=>[];ctx.map.querySourceFeatures=()=>[];
  assert.equal(area([42.682,23.28]),false,'the last answer bridges a short loading gap');
  assert.equal(area([42.70,23.28]),null,'but not a long one');
}
