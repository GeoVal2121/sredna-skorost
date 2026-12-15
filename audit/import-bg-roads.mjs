import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {roadLimits,highways} from '../netlify/functions/europe-road-limits.mjs';

// Geofabrik OSM PBF, DenseNodes, стандартна координатна мрежа. Без метаданни за редактори.
const [file,md5,date,out]=process.argv.slice(2);
assert(out && /^\d{4}-\d\d-\d\d$/.test(date));
const bytes=readFileSync(file);
assert.equal(createHash('md5').update(bytes).digest('hex'),md5);
function uint(buf) {
  let n=0, m=1, b;
  do { b=buf[buf.pos++]; if(b===undefined || m>2**63) throw Error('Invalid PBF'); n+=(b&127)*m; m*=128; } while(b&128);
  return n;
}
function delta(buf) {const n=uint(buf); return n%2 ? -(n+1)/2 : n/2}
function fields(buf,visit) {
  buf.pos=0;
  while(buf.pos<buf.length){
    const tag=uint(buf),id=tag>>3;
    if((tag&7)===0) visit(id,uint(buf));
    else {
      assert.equal(tag&7,2);
      const n=uint(buf),part=buf.subarray(buf.pos,buf.pos+n);
      assert.equal(part.length,n);
      part.pos=0; buf.pos+=n; visit(id,part);
    }
  }
}
function unpack(buf){const a=[];fields(buf,(id,v)=>{a[id]=v});return a}
const blocks=[];
let nodeCount=0,wayCount=0,roads=0,withLimit=0,partial=0,segments=0;
function dense(buf) {
  const {1:ids,8:ys,9:xs}=unpack(buf);
  let id=0,x=0,y=0;
  const data=new Float64Array(ids.length*3);
  let i=0;
  while(ids.pos<ids.length){
    id+=delta(ids); y+=delta(ys); x+=delta(xs);
    data[i++]=id;data[i++]=y;data[i++]=x;
  }
  assert(!blocks.length || blocks.at(-1).last<data[0]);
  blocks.push({data,last:id,size:i/3}); nodeCount+=i/3;
}
function node(id){
  let l=0,h=blocks.length;
  while(l<h){const mid=(l+h)>>1;if(blocks[mid].last<id)l=mid+1;else h=mid}
  const {data,size}=blocks[l]; l=0; h=size;
  while(l<h){const mid=(l+h)>>1;if(data[3*mid]<id)l=mid+1;else h=mid}
  assert.equal(data[3*l],id);
  return [Math.round(data[3*l+1]/100),Math.round(data[3*l+2]/100)];
}
function encode(n) {
  n=n<0 ? -2*n-1 : 2*n; let s='';
  while(n>=32){s+=String.fromCharCode((n&31)+95); n>>>=5}
  return s+String.fromCharCode(n+63);
}
const tiles=new Map(),types={},unknown=new Map();
function readWay(buf,strings) {
  wayCount++;
  const {2:keys,3:values,8:refs}=unpack(buf);
  if(!keys||!refs)return;
  const t=Object.create(null);
  while(keys.pos<keys.length)t[strings[uint(keys)]]=strings[uint(values)];
  if(!highways.test(t.highway)||t.area==='yes')return;
  let id=0;const points=[];
  while(refs.pos<refs.length)points.push(node(id+=delta(refs)));
  if(points.length<2)return;
  roads++;
  const {f,b,one,roadClass,reverse}=roadLimits(t);
  if(reverse)points.reverse();
  if(f&&(one||b))withLimit++;
  else if(f||(!one&&b))partial++;
  else if(t.maxspeed)unknown.set(t.maxspeed,(unknown.get(t.maxspeed)||0)+1);
  const type=types[t.highway]??={total:0,tagged:0};type.total++;if(f||(!one&&b))type.tagged++;
  let la=0,lo=0,s='';
  const cells=new Set();
  for(const [y,x] of points){
    if(la===y&&lo===x)continue;
    if(la){
      segments++;
      for(let a=Math.floor((Math.min(la,y)-40)/1000);a<=Math.floor((Math.max(la,y)+40)/1000);a++)
        for(let b=Math.floor((Math.min(lo,x)-55)/1000);b<=Math.floor((Math.max(lo,x)+55)/1000);b++)
          cells.add(a*10000+b);
    }
    s+=encode(y-la)+encode(x-lo);la=y;lo=x;
  }
  const row=[f||0,b||0,Number(one),s];
  if(roadClass && /^(motorway|primary|secondary|tertiary|residential|unclassified)$/.test(roadClass))row.push(roadClass);
  const seen=new Map();
  for(const cell of cells){
    const key=Math.floor(cell/500000)+'_'+Math.floor(cell%10000/50);
    if(!tiles.has(key))tiles.set(key,{rows:[],cells:{}});
    const tile=tiles.get(key);
    if(!seen.has(key))seen.set(key,tile.rows.push(row)-1);
    (tile.cells[cell]??=[]).push(seen.get(key));
  }
}
for(let pos=0;pos<bytes.length;){
  const n=bytes.readUInt32BE(pos);pos+=4;
  const header=unpack(bytes.subarray(pos,pos+n));pos+=n;
  const blob=unpack(bytes.subarray(pos,pos+header[3]));pos+=header[3];
  if(header[1].toString()!=='OSMData')continue;
  const block=blob[1]||inflateSync(blob[3],{maxOutputLength:33554432});
  let strings=[];
  fields(block,(field,val)=>{
    if(field===1)fields(val,(_,s)=>strings.push(s.toString()));
    if(field===2)fields(val,(kind,obj)=>{
      if(kind===1)throw Error('Expected DenseNodes');
      if(kind===2)dense(obj);
      if(kind===3)readWay(obj,strings);
    });
    if(field===17)assert.equal(val,100);
    if(field===19||field===20)assert.equal(val,0);
  });
}
assert(roads>75000 && withLimit>50000);
const index={t:date,step:0.5,schema:2,source:'https://download.geofabrik.de/europe/bulgaria.html',md5,
  license:'© OpenStreetMap contributors, ODbL 1.0',roads,withLimit,partial,segments,tiles:[...tiles.keys()].sort()};
console.log({nodeCount,wayCount,roads,withLimit,partial,segments,types,unknown:[...unknown].sort((a,b)=>b[1]-a[1]).slice(0,20)});
mkdirSync(out,{recursive:true});
for(const [key,rows] of tiles)writeFileSync(out+'/'+key+'.json',JSON.stringify(rows));
writeFileSync(out+'/index.json',JSON.stringify(index));
