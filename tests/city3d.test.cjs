const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const root=__dirname+'/../',city=require(root+'city3d.js'),earcut=require(root+'lib/earcut-3.0.2.min.js').default;
// Малка плочка в истинския формат на картата: един слой „building“.
const varint=n=>{const o=[];do{o.push(n%128+(n>127?128:0));n=Math.floor(n/128);}while(n);return o;};
const field=(n,wire,body)=>[...varint(n*8+wire),...(wire===2?varint(body.length):[]),...body];
const zig=n=>n<0?-2*n-1:2*n,word=s=>[...Buffer.from(s)];
function tile(buildings){
  const keys=['render_height','render_min_height','hide_3d','colour'],values=[],layer=[...field(1,2,word('building')),...field(15,0,varint(2))];
  for(const {tags,rings} of buildings){
    const t=Object.entries(tags).flatMap(([k,v])=>{values.push(typeof v==='string'?field(1,2,word(v)):v===true?field(7,0,[1]):field(5,0,varint(v)));return [...varint(keys.indexOf(k)),...varint(values.length-1)];});
    let x=0,y=0;const g=rings.flatMap(r=>[9,...r.flatMap(([a,b],i)=>{const m=[...(i===1?varint((r.length-1)*8+2):[]),...varint(zig(a-x)),...varint(zig(b-y))];x=a;y=b;return m;}),15]);
    layer.push(...field(2,2,[...field(2,2,t),...field(3,0,[3]),...field(4,2,g)]));
  }
  for(const k of keys)layer.push(...field(3,2,word(k)));
  for(const v of values)layer.push(...field(4,2,v));
  layer.push(...field(5,0,varint(4096)));
  return new Uint8Array(field(3,2,layer));
}
const box=(x,y,w,h=w)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],Y=6040;
function points(made){const s=new Int16Array(made.buffer),b=new Uint8Array(made.buffer),out=[];for(let i=0;i<made.count;i++)out.push({x:s[i*12]/20,y:s[i*12+1]/20,z:s[i*12+2]/20,layer:b[i*24+20],tint:[...b.slice(i*24+16,i*24+19)]});return out;}
const make=list=>points(city.buildTile(tile(list),Y,earcut));
test('A building keeps its outline and height from the map',()=>{
  const p=make([{tags:{render_height:30},rings:[box(2048,2048,100)]}]),k=city.tileMetres(Y)/16384/4096,walls=p.filter(v=>v.layer<200);
  assert.equal(p.length%3,0);assert(walls.length>0);
  assert.equal(Math.min(...walls.map(v=>v.z)),0);assert.equal(Math.max(...walls.map(v=>v.z)),30);
  assert(Math.abs(Math.max(...walls.map(v=>v.x))-100*k)<.1);assert(Math.abs(Math.min(...walls.map(v=>v.y))+100*k)<.1);
});
test('Hidden buildings are skipped and mapped colours are kept',()=>{
  assert.equal(make([{tags:{render_height:30,hide_3d:true},rings:[box(100,100,50)]}]).length,0);
  assert(make([{tags:{render_height:7,colour:'#d3c2b0'},rings:[box(100,100,50)]}]).some(v=>v.tint.join()==='211,194,176'));
});
test('A small house gets a pitched roof, a courtyard stays open',()=>{
  const house=make([{tags:{render_height:7},rings:[box(100,100,24,30)]}]);
  assert(house.some(v=>v.layer===201&&v.z>8));
  const yard=make([{tags:{render_height:18},rings:[box(1000,1000,200),[[1050,1050],[1050,1150],[1150,1150],[1150,1050]]]}]),k=city.tileMetres(Y)/16384/4096;
  const roof=yard.filter(v=>v.layer===202);let sum=0;
  for(let i=0;i<roof.length;i+=3){const [a,b,c]=roof.slice(i,i+3);sum+=Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/2;}
  assert(Math.abs(sum-(200*200-100*100)*k*k)<30,sum);
});
test('Two tiles share a building at their edge without a wall between them',()=>{
  const left=make([{tags:{render_height:30},rings:[box(4040,500,112,80)]}]),right=make([{tags:{render_height:30},rings:[box(-56,500,112,80)]}]);
  const half=city.tileMetres(Y)/16384/2,look=l=>[...new Set(l.filter(v=>v.layer<200).map(v=>v.layer))].join();
  assert(Math.max(...left.map(v=>v.x))<=half+.06);assert(Math.min(...right.map(v=>v.x))>=-half-.06);assert.equal(look(left),look(right));
  for(const l of [left,right])for(let i=0;i<l.length;i+=3){const t=l.slice(i,i+3);if(t.every(v=>Math.abs(Math.abs(v.x)-half)<.06))assert.fail('wall on the edge');}
});
test('The setting starts off and its files are named in the page',()=>{
  const app=fs.readFileSync(root+'app.js','utf8'),html=fs.readFileSync(root+'index.html','utf8'),v=JSON.parse(fs.readFileSync(root+'version.json')).v;
  assert(app.includes('city3d: false'));assert(html.includes('id="city3d"'));assert(html.includes(`rel="late" href="city3d.js?v=${v}"`));
  for(let i=0;i<14;i++)assert(fs.existsSync(root+`lib/city/${i}.webp`));
});
