const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8'),cut=(a,b)=>{const i=app.indexOf(a),j=app.indexOf(b,i);assert(i>0&&j>i,a);return app.slice(i,j);};
test('A beep after a phone call resumes the sound first and is dropped when it comes too late',async()=>{
  let tones=0,now=0,open;const node={connect(){},frequency:{},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},start(){tones++;},stop(){}};
  const ac={state:'interrupted',currentTime:0,createOscillator:()=>node,createGain:()=>node,resume:()=>new Promise(r=>open=()=>{ac.state='running';r();})};
  const c=vm.createContext({ac,cfg:{beep:true},watchId:1,document:{addEventListener(){}},Date:{now:()=>now}});
  vm.runInContext(cut('  function resumeAudio()','  function say('),c);
  c.beep(2);assert.equal(tones,0);open();await new Promise(setImmediate);assert.equal(tones,2);
  ac.state='interrupted';c.beep(2);now=5000;open();await new Promise(setImmediate);assert.equal(tones,2);
  c.beep(1);assert.equal(tones,3);
});
test('The screen stays awake when the phone takes the lock back, and is freed after Stop',async()=>{
  const locks=[],lock=()=>{const l={on:null,released:false,addEventListener(_,f){this.on=f;},release(){this.released=true;this.on?.();}};locks.push(l);return l;};
  const c=vm.createContext({wake:null,watchId:1,demoTimer:null,document:{hidden:false},navigator:{wakeLock:{request:async()=>lock()}}});
  vm.runInContext(cut('  function keepAwake()','  // без фонов режим'),c);
  c.keepAwake();await new Promise(setImmediate);locks[0].release();await new Promise(setImmediate);assert.equal(locks.length,2);
  vm.runInContext('watchId=null;'+cut('if (wake) { var held','    $("go").textContent = "Старт"'),c);await new Promise(setImmediate);
  assert(locks[1].released);assert.equal(locks.length,2);
  c.keepAwake();await new Promise(setImmediate);assert(locks[2].released);assert.equal(c.wake,null);
});
test('GPS that went silent is asked for again every 15 seconds, not before the first position',()=>{
  let tick,now=0,watches=0,cleared=0;const el=()=>({});
  const c=vm.createContext({watchId:7,lastFix:null,watchedAt:0,$:el,clearRoadWarning(){},setInterval:f=>{tick=f;},Date:{now:()=>now},navigator:{geolocation:{clearWatch(){cleared++;}}},watchGps(){watches++;c.watchedAt=now;}});
  vm.runInContext(cut('  setInterval(function () {\n    if (watchId != null && lastFix','  // ---------- отсечка без'),c);
  now=60000;tick();assert.equal(watches,0);
  c.lastFix={t:60000};now=70000;tick();assert.equal(watches,0);now=76000;tick();assert.equal(watches,1);
  now=77000;tick();now=90000;tick();assert.equal(watches,1);now=92000;tick();assert.equal(watches,2);assert.equal(cleared,2);
});
test('A refused location is tried once more, then tracking stops and the guide opens',()=>{
  const els={},$=id=>els[id]??={open:false,showModal(){this.open=true;}},watches=[],timers=[];let stops=0;
  const c=vm.createContext({$,watchId:null,Date,Number,store:{set(){}},onFix(){},setTimeout:f=>timers.push(f),navigator:{userAgent:'iPhone',geolocation:{clearWatch(){},watchPosition(ok,bad){watches.push(bad);return watches.length;}}},stop(){stops++;c.watchId=null;}});
  vm.runInContext(cut('  var watchedAt = 0;','  function stop()'),c);
  c.watchGps();watches[0]({code:1});assert.equal(stops,0);timers.shift()();assert.equal(watches.length,2);
  watches[0]({code:1});assert.equal(stops,0);
  watches[1]({code:1});assert.equal(stops,1);assert(els.gpsHelp.open);assert.equal(els.gpsHelpIos.hidden,false);assert.equal(els.gps.textContent,'GPS: отказан');
  c.watchGps();watches[2]({code:1});c.watchId=null;timers.shift()();assert.equal(watches.length,3);
  c.watchGps();watches[3]({code:3});assert.equal(stops,1);
});
test('Sound in silent mode is off by default and changes only the audio session of the phone',()=>{
  assert.match(app,/silentSound: false/);
  const cfg={silentSound:false},navigator={audioSession:{type:'auto'}},c=vm.createContext({cfg,navigator});
  vm.runInContext(cut('  var ac = null;','  function unlockAudio()'),c);
  c.applySilentSound();assert.equal(navigator.audioSession.type,'auto');
  cfg.silentSound=true;c.applySilentSound();assert.equal(navigator.audioSession.type,'playback');
  delete navigator.audioSession;c.applySilentSound();
});

function audioPage(audioSession={type:'auto'}) {
  const events={},els={},$=id=>els[id]??={classList:{add(){},remove(){}}};
  const listen=(name,fn)=>{events[name]=fn;};
  const ac={state:'suspended',async resume(){this.state='running';},suspend(){this.state='suspended';}};
  const c=vm.createContext({
    $,cfg:{silentSound:true},watchId:null,demoTimer:null,wake:null,tracker:{},events,
    navigator:{audioSession,geolocation:{watchPosition(){return 0;},clearWatch(){}}},
    window:{AudioContext:function(){return ac;},isSecureContext:true,addEventListener:listen},
    document:{visibilityState:'visible',addEventListener:listen},store:{set(){}},
    onFix(){},clearRoadWarning(){},stopDemo(){},applyTheme(){},loadRoadCountries(){},followTravel(){}
  });
  vm.runInContext(cut('  var ac = null;','  function say(')+
    cut('  function start(resumed)','  // тъмен режим')+
    cut('  $("silentSound").onchange','  $("beep").onchange'),c);
  return c;
}
test('Stop releases playback without changing the saved preference; a new start reapplies it',()=>{
  const c=audioPage(),s=c.navigator.audioSession;
  c.start();assert.equal(s.type,'playback');
  c.stop();assert.equal(s.type,'auto');assert.equal(c.cfg.silentSound,true);
  assert.equal(c.ac.state,'suspended');
  c.start();assert.equal(s.type,'playback');
  c.$('silentSound').onchange.call({checked:false});assert.equal(s.type,'auto');
  c.stop();c.start();assert.equal(s.type,'auto');
});
test('Background and pagehide release playback even during a call; only active GPS restarts',()=>{
  const c=audioPage(),s=c.navigator.audioSession;
  c.start();c.ac.state='interrupted';
  c.document.visibilityState='hidden';c.events.visibilitychange();assert.equal(s.type,'auto');
  c.events.pagehide();assert.equal(s.type,'auto');
  c.document.visibilityState='visible';c.events.visibilitychange();
  assert.equal(s.type,'playback');assert.equal(c.ac.state,'running');
  c.stop();c.events.pagehide();c.events.visibilitychange();
  assert.equal(c.watchId,null);assert.equal(s.type,'auto');
});
test('Touch after a call resumes active tracking audio but cannot undo Stop',()=>{
  const c=audioPage(),s=c.navigator.audioSession;
  c.start();c.ac.state='interrupted';c.events.touchend();
  assert.equal(c.ac.state,'running');assert.equal(s.type,'playback');
  c.stop();c.events.touchend();
  assert.equal(c.ac.state,'suspended');assert.equal(s.type,'auto');
});
test('Repeated unlock and hush restore the original mode once, even without GPS',()=>{
  const c=audioPage({type:'ambient'}),s=c.navigator.audioSession;
  c.unlockAudio();c.unlockAudio();assert.equal(s.type,'playback');
  c.hush();assert.equal(s.type,'ambient');
  c.unlockAudio();c.events.pagehide();assert.equal(s.type,'ambient');
  s.type='playback';c.hush();assert.equal(s.type,'playback');
});
test('Missing or restricted audioSession does not prevent starting and stopping',()=>{
  for(const session of [null,{get type(){return 'auto';},set type(value){throw Error('blocked');}}]){
    const c=audioPage(session);
    c.start();assert.equal(c.ac.state,'running');
    c.stop();assert.equal(c.ac.state,'suspended');assert.equal(c.cfg.silentSound,true);
  }
});
