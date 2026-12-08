const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const nav = require('../navcore.js');
const route = nav.buildRoute({geometry:{coordinates:[[23,42],[23.01,42]]},duration:60,
  legs:[{steps:['fork','roundabout','turn','arrive'].map((type,i)=>({
    maneuver:{location:[23,42],type,modifier:'right',exit:3},name:'A2',duration:10,distance:200
  }))}]}, {});
assert.deepEqual(route.steps.map(s=>s.english),['keep right onto A2','at the roundabout, take exit 3 onto A2','turn right onto A2','arrive at your destination']);
assert.equal(nav.distSpeech(302,true),'300 meters');
const app = fs.readFileSync('app.js','utf8'), spoken=[];
const zira={name:'Zira',lang:'en-US'}, bg={name:'Ivan',lang:'bg-BG'};
const ctx={cfg:{voice:true,voiceName:'english'},document:{hidden:false},$:()=>({}),SSNavCore:nav,
  SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},speechSynthesis:{getVoices:()=>[bg,zira],cancel(){},speak:u=>spoken.push(u)},ac:null};
ctx.window=ctx; vm.createContext(ctx);
vm.runInContext(app.slice(app.indexOf('  function hasBg'),app.indexOf('  // ---------- стационарни камери')),ctx);
const sec={from:'Чурек',to:'Горни Богров',L:20,limit:140};
ctx.onEvent({type:'enter',sec});
ctx.onEvent({type:'over',sec,avg:145,rec:113});
ctx.onEvent({type:'back',sec});
assert.match(spoken[0].text,/Churek.*140/);
assert.match(spoken[1].text,/5 kilometers per hour over the limit.*slow down.*113/);
assert.match(spoken[2].text,/back within the limit/);
assert(spoken.every(u=>u.voice===zira && u.lang==='en-US' && !/[А-Яа-я]/.test(u.text)));
ctx.cfg.voiceName=bg.name;ctx.onEvent({type:'enter',sec});
assert.match(spoken.at(-1).text,/Навлизате/);
console.log('PASS English voice selection, turns, roundabout, speed zone, excess, recovery and Bulgarian');
const wx=fs.readFileSync('weather.js','utf8'),now=Date.now(),selected=Math.floor(now/3600000)*3600000;
const warnings=[],part={now,selected,enabled:true,document:{hidden:false},api:{},fetched:now,
  hour:t=>Math.floor(t/3600000)*3600000,warningDisplayKey:p=>p.title,
  root:{SSApp:{cfg:{voice:true},say:(bg,urgent,en)=>warnings.push(en)},SSWeatherZones:{drivingRisks:()=>[],contains:(g,point)=>point[0]===23}}};
vm.createContext(part);
vm.runInContext(wx.slice(wx.indexOf('  var drivingWarnings'),wx.indexOf('  function updateWarnings')),part);
part.drivingWarnings.push({geometry:{},properties:{title:'Силен вятър',english:'Strong winds',start:now-60000,end:now+3600000}});
part.api.announceAt([22,42]);assert.equal(warnings.length,0);
part.lastDrivingCheck=0;part.api.announceAt([23,42]);part.lastDrivingCheck=0;part.api.announceAt([23,42]);
assert.deepEqual(warnings,['Caution. Strong winds.']);
const phoneVoice={name:'Phone English',lang:'en_US'};
ctx.speechSynthesis.getVoices=()=>[phoneVoice];
ctx.cfg.voiceName=phoneVoice.name;ctx.loadVoices();
ctx.onEvent({type:'enter',sec});
assert.equal(spoken.at(-1).lang,'en-US');
assert.match(spoken.at(-1).text,/The average speed limit is 140 kilometers per hour/);
ctx.say('140 км/ч',false,'Road speed limit: 140 km/h.');
assert.match(spoken.at(-1).text,/140\s+kilometers per hour/);
assert(!spoken.at(-1).text.includes('/'));
const count=spoken.length;ctx.say('140 км/ч',false);assert.equal(spoken.length,count);
delete ctx.cfg.voiceName;
delete ctx.cfg.voiceLang;
for (const available of [[], [phoneVoice]]) {
  ctx.speechSynthesis.getVoices=()=>available;
  ctx.loadVoices();
  ctx.onEvent({type:'enter',sec});
  assert.equal(spoken.at(-1).lang,'en-US');
  assert.match(spoken.at(-1).text,/Entering an average speed zone.*140 kilometers per hour/);
}
