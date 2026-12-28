const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),C=require('../core.js');
const tracker=new C.Tracker({points:{},sections:[]});
let t=Date.now();const fix=(speed,seconds=1,acc=5)=>({lat:42,lon:23+(t%100000)/1e8,t:t+=seconds*1000,speed,acc});
for(const v of [0,10,20,30,15,0]){tracker.feed(fix(v));assert.equal(tracker.speed,v*3.6);assert(tracker.speedValid);assert(!tracker.speedEstimated);}
tracker.feed(fix(null));assert(tracker.speedValid&&tracker.speedEstimated);
tracker.feed(fix(null,6));assert(!tracker.speedValid);
tracker.feed(fix(20));assert.equal(tracker.speed,72);assert(tracker.speedValid&&!tracker.speedEstimated);
tracker.feed(fix(null,1,70));assert(!tracker.speedValid);
tracker.reset();tracker.feed(fix(null));assert(!tracker.speedValid,'first position cannot supply speed');
tracker.feed(fix(0));assert(tracker.speedValid);assert.equal(tracker.speed,0);
for (const interval of [250, 3000, 4000]) {
  const car = new C.Tracker({points:{},sections:[]});
  for (let i=0;i<8;i++) {
    car.feed({lat:i*interval/1000*10/111195,lon:0,t:t+i*interval,speed:null,acc:2});
    if (i*interval >= 500) {
      assert(car.speedValid && car.speedEstimated);
      assert.equal(Math.round(car.speed),36);
    }
  }
  car.feed({lat:0,lon:0,t:t+8*interval,speed:0,acc:2});
  assert.equal(car.speed,0); assert(!car.speedEstimated);
}
// A straight motorway with alternating lateral GPS errors used to read 162 at a constant 150.
{
  const sec={fromKey:'start',toKey:'end',L:20,limit:140};
  const car=new C.Tracker({points:{end:{p:[0.18,0],src:'osm'}},sections:[]});
  let metres=0, previous=150;
  for(let second=0;second<=61;second++){
    const current=second===61?132:150;
    if(second)metres+=(current+previous)/7.2;
    car.feed({lat:metres/111195,lon:(second%2?8.5:-8.5)/111195,t:second*1000,speed:current/3.6,acc:10});
    if(!second)car.adopt(sec,0,0,false);
    previous=current;
    if(second>=60){
      assert.equal(Math.round(car.speed),current);
      assert(Math.abs(car.activeState(second*1000).avg-metres*3.6/second)<1e-8);
    }
  }
}
const source=fs.readFileSync('app.js','utf8'),display={};const context={tracker,demoTimer:null,Date,$:()=>display,r0:Math.round};vm.createContext(context);
const line=source.split('\n').find(l=>l.includes('$("spd").textContent = tracker.last'));
tracker.last.t=Date.now();vm.runInContext(line,context);assert.equal(display.textContent,'0');
tracker.last.t=Date.now()-4000;vm.runInContext(line,context);assert.equal(display.textContent,'–');
tracker.last.t=Date.now();tracker.speed=36;tracker.speedEstimated=true;vm.runInContext(line,context);assert.equal(display.textContent,'≈36');
console.log('PASS native speed has no smoothing lag including zero; estimated speed bounded to recent accurate fixes; gap/poor/missing speed and stale display handled');

// Current speed and the section average have independent indicators.
const elements=new Map();
function element(id){
  if(!elements.has(id)){
    const classes=new Set();
    elements.set(id,{style:{},dataset:{},classes,classList:{toggle:(k,on)=>on?classes.add(k):classes.delete(k)}});
  }
  return elements.get(id);
}
let limit=null;
const section={status:'over',sec:{limit:106,L:20,fromKey:'a',toKey:'a'},avg:111,remaining:8};
const field={warnedRoadLimit:null,toast:()=>{},beep:()=>{},say:()=>{},tracker:{speed:131,speedValid:true,last:{t:Date.now()},active:{},cands:[],activeState:()=>section},
  demoTimer:null,$:element,r0:Math.round,model:{points:{a:{src:'osm'}}},cfg:{roadLim:true},
  window:{SSRoadLim:true},SSRoadLim:{feed:()=>limit},fmtMin:()=>'6:37'};
vm.createContext(field);
vm.runInContext(source.slice(source.indexOf('  function render(t)'),source.indexOf('  function renderList()'))+
  source.slice(source.indexOf('  function roadLimit('),source.indexOf('  // ---------- позиция')),field);
for(limit of [140,100,null]){
  field.render(Date.now());field.roadLimit({t:Date.now()},true);
  assert.deepEqual([...element('spdBox').classes],limit===100?['limover']:[]);
  assert.equal(element('aAvg').textContent,111);assert.equal(element('act').className,'card over');
}

const churek=C.buildModel(require('../data.js')).sections.filter(s=>
  [s.from,s.to].includes('Чурек') && [s.from,s.to].includes('Горни Богров'));
assert.equal(churek.length,2);
for(const sec of churek){
  assert.equal(sec.limit,140);
  tracker.active={sec,t0:0,odo0:0};
  tracker.odo=111000/60;
  const state=tracker.activeState(60000);
  assert.equal(Math.round(state.avg),111);
  assert.equal(state.status,'ok');
  assert(state.rec>111 && state.rec<=140);
}
assert(!fs.readFileSync('index.html','utf8').includes('id="res"'));
assert(!source.includes('store.get("last"'));
Object.assign(section.sec,{limit:140,roadName:'АМ „Тракия“',from:'Вакарел',to:'Ихтиман'});
Object.assign(section,{rec:139,predicted:144});
for(const average of [127,140,146,140,127]){
  section.avg=average;
  field.render(Date.now());
  assert.equal(element('aRec').textContent,average>140?139:'–');
  assert.equal(element('aRecCell').className,average>140?'cell slow':'cell');
  assert.equal(element('aAvg').textContent,average);
}
// A compliant section average cannot mask instantaneous overspeed.
section.avg=139;
limit=140;
for(const speed of [155,140]){
  field.tracker.speed=speed;
  field.render(Date.now());
  field.roadLimit({t:Date.now()});
  assert.equal(element('spdBox').classes.has('limover'),speed>140);
}
const html=fs.readFileSync('index.html','utf8');
assert(!html.includes('data-average'));
assert.match(html,/\.spd\.limover\{animation:speed-warning-pulse/);
field.tracker.speed=131;
const words=[];
Object.assign(field,{warnedRoadLimit:null,beep:()=>{},say:text=>words.push(text)});
section.sec.limit=140;
section.status='ok';
for(limit of [140,90]){
  words.length=0;
  field.render(Date.now());
  for(let i=0;i<2;i++)field.roadLimit({t:Date.now()},false);
  assert.equal(element('spdBox').classes.has('limover'),limit===90);
  assert.equal(element('act').className,'card');
  assert.equal(element('aName').textContent,'АМ „Тракия“ · Вакарел → Ихтиман');
  assert.equal(words.length,limit===90?1:0);
  if(words.length)assert.match(words[0],/90/);
}
vm.runInContext(source.slice(source.indexOf('  function onEvent'),source.indexOf('  function onCam')),field);
words.length=0;
field.onEvent({type:'over',sec:section.sec,avg:145,rec:113});
assert.match(words[0],/лимит за средната скорост 140/);
assert.match(words[0],/Препоръчителна средна скорост до края 113/);
section.sec.limit=null;
field.render(Date.now());
assert.equal(element('aName').textContent,'АМ „Тракия“ · Вакарел → Ихтиман');
assert.equal(element('aRec').textContent,'–');
words.length=0;
field.onEvent({type:'enter',sec:section.sec});
assert.doesNotMatch(words[0],/лимит|ограничение|препоръчителна/i);

limit=90;
field.warnedRoadLimit=null;
const messages=[];
field.toast=text=>messages.push(text);
words.length=0;
for(const speed of [90,91,92,91,90,91]){
  field.tracker.speed=speed;
  field.roadLimit({t:Date.now()});
  assert.equal(element('spdBox').classes.has('limover'),speed>90);
}
assert.equal(messages.length,0,'speeding must not cover the map with a text box');
assert.equal(words.length,2);
assert.match(words[0],/91.*90/);
field.roadLimit({t:Date.now()-4000});
assert(!element('spdBox').classes.has('limover'));
