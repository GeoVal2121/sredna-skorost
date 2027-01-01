const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const root=__dirname+'/../',read=f=>fs.readFileSync(root+f,'utf8'),source=read('sofia3d.js'),files=['city.json','trees.json','near.webp','far.webp'];
test('The layer starts off and nothing of it is in the page until it is asked for',()=>{
  const app=read('app.js'),html=read('index.html'),v=JSON.parse(read('version.json')).v;
  assert(app.includes('sofia3d: false'));assert(html.includes('type="checkbox" id="sofia3d"'));
  assert(html.includes(`rel="late" href="sofia3d.js?v=${v}"`));assert(!/<script[^>]+sofia3d/.test(html));
  assert.match(read('map.js'),/if \(App\.cfg\.sofia3d\) setSofia\(true\)/);
});
test('The stored files carry their own hash, because lib is cached for a year',()=>{
  const hash=crypto.createHash('sha256').update(Buffer.concat(files.map(f=>fs.readFileSync(root+'lib/sofia/'+f)))).digest('hex').slice(0,12);
  assert(source.includes(`'?v=${hash}'`));
});
test('The worker builds the centre from the stored data',async()=>{
  let made;const self={},c=vm.createContext({self,Math,Float32Array,Uint32Array,importScripts:()=>{self.earcut=require(root+'lib/earcut-3.0.2.min.js');},
    fetch:async u=>({ok:true,json:async()=>JSON.parse(read('lib/sofia/'+u))}),postMessage:m=>{made=m;}});
  vm.runInContext(source,c);await self.onmessage({data:{earcut:'',city:'city.json',trees:'trees.json'}});
  assert.equal(made.error,undefined);assert(made.solid>1e5&&made.solid<made.ind.length);
  const count=made.all.length/12;assert(Number.isInteger(count));let bad=0,low=0;
  for(const i of made.ind)if(i>=count)bad++;
  for(let i=0;i<made.all.length;i++)if(!Number.isFinite(made.all[i]))bad++;
  for(let i=2;i<made.all.length;i+=12)if(made.all[i]<-5||made.all[i]>130)low++;
  assert.equal(bad,0);assert.equal(low,0);
});
