const assert=require('node:assert/strict'),C=require('../core.js');
const cam=[42.01,23,60,'Град','път'],M=111195;
// Driving north past the camera: metres = distance still to go (negative after it), side = metres to the west.
function drive(speed,metres,side=8,heading=0,w=new C.CamWatch([cam])){
  let t=0;return metres.map(m=>{const ev=w.feed({p:[cam[0]-m/M,cam[1]-side/M/Math.cos(.733)],t:t+=1000,speed,heading});
    return{ev:ev.map(e=>e.type),d:w.ahead&&Math.round(w.ahead.dist)};});
}
for(const speed of [50,130]){
  const r=drive(speed,[900,820,790,400,100,20,-20,-60]);
  assert.deepEqual(r.map(x=>x.d!=null),[false,false,true,true,true,true,false,false],'shown from 800 m until the camera is passed at '+speed);
  assert.equal(r.flatMap(x=>x.ev).filter(e=>e==='cam').length,1,'announced once');
  assert.deepEqual(r[2].ev,['cam'],'the voice comes together with the icon');
}
assert(drive(50,[700,600],8,180).every(x=>x.d==null),'a camera behind is not shown');
// A bend turns the car 55 degrees away: the shown camera stays, a new one does not appear; a turn-off removes it.
const w=new C.CamWatch([cam]);
drive(50,[500],8,0,w);assert(drive(50,[450],8,55,w)[0].d);assert.equal(drive(50,[400],8,90,w)[0].d,null);
assert.equal(drive(50,[450],8,55)[0].d,null);
// The nearest of two.
const two=new C.CamWatch([[42.013,23,null],cam]);drive(50,[300],8,0,two);assert.equal(two.ahead.cam,cam);
