const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('map.js','utf8'),cut=source.slice(source.indexOf('  var frameTimes = []'),source.indexOf('  function init()'));
function phone(){
  let terrain=null,zoom=10.7,pitch=60,raf=[];
  const c={requestAnimationFrame:f=>raf.push(f),document:{timeline:{currentTime:0}},
    map:{getZoom:()=>zoom,getPitch:()=>pitch,getSource:()=>({}),getTerrain:()=>terrain,setTerrain:t=>{terrain=t}}};
  vm.createContext(c);vm.runInContext(cut,c);vm.runInContext('syncTerrain()',c);
  return{height:()=>terrain?terrain.exaggeration:0,view(z,p){zoom=z;pitch=p;vm.runInContext('syncTerrain()',c);},
    move(frames){vm.runInContext('frameTimes=[]',c);for(const ms of frames){vm.runInContext('timeFrame()',c);c.document.timeline.currentTime+=ms;raf.splice(0).forEach(f=>f(c.document.timeline.currentTime));}
      vm.runInContext('syncTerrain()',c);}};
}
const smooth=Array(20).fill(17);
let p=phone();assert.equal(p.height(),2.2);
for(let i=0;i<5;i++)p.move([...smooth,400,...smooth]);
assert.equal(p.height(),2.2,'one hitch does not flatten the mountains');
p.move(Array(8).fill(180));assert.equal(p.height(),2.2);p.move(smooth);p.move(Array(8).fill(180));assert.equal(p.height(),2.2,'slow moves must follow each other');
p.move(Array(8).fill(180));assert.equal(p.height(),0,'a slow phone gets the flat map');
p=phone();for(const [z,t,h] of [[7,60,3],[9.6,60,2.2],[10.7,60,2.2],[11.5,60,1.8],[12,60,0],[10,0,0]]){p.view(z,t);assert.equal(p.height(),h,`zoom ${z} pitch ${t}`);}
