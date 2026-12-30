// Обновява eu-cameras/ от свежи точки highway=speed_camera (OpenStreetMap) и официалния списък на Франция.
// node audit/merge-eu-cameras.cjs <папка с юг_запад_север_изток.json от Overpass> <radars-fixes-en-france.csv>
// Само в свалените клетки изчезналите от OpenStreetMap камери се махат. Останалите клетки не се пипат.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),dir=path.join(root,'eu-cameras'),[boxDir,french]=process.argv.slice(2);
const ctx={};for(const f of ['road-countries.js','roadlim.js'])vm.runInNewContext(fs.readFileSync(path.join(root,f),'utf8'),ctx);
const country=(y,x)=>ctx.SSRoadLim.countryAt(x,y).slice(0,2);
const meters=(a,b)=>Math.hypot((a[0]-b[0])*111320,(a[1]-b[1])*111320*Math.cos(a[0]*Math.PI/180));
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const index=read(path.join(dir,'index.json')),old=index.tiles.flatMap(k=>read(path.join(dir,k+'.json')));
const known=new Set(old.map(c=>c[5])),boxes=[],fresh=new Map();let date='9'; // нови точки само в Европа, без България
for(const f of fs.readdirSync(boxDir)){
  const m=/^(-?[\d.]+)_(-?[\d.]+)_(-?[\d.]+)_(-?[\d.]+)\.json$/.exec(f);if(!m)continue;
  const d=read(path.join(boxDir,f));assert(!d.remark);
  boxes.push(m.slice(1).map(Number));if(d.osm3s.timestamp_osm_base<date)date=d.osm3s.timestamp_osm_base;
  for(const e of d.elements)if(e.tags.disused!=='yes'&&(known.has(e.id)||!['','BG'].includes(country(e.lat,e.lon)))){
    const s=/^(\d+)\s*(mph|km\/h)?$/.exec(e.tags.maxspeed||''),v=s&&!e.tags['maxspeed:conditional']?Math.round(s[1]*(s[2]==='mph'?1.609344:1)*100)/100:null;
    fresh.set(e.id,[+e.lat.toFixed(6),+e.lon.toFixed(6),v>0&&v<=160?v:null,e.tags['addr:city']||'',e.tags.name||'OpenStreetMap',e.id]);
  }
}
const covered=c=>boxes.some(([s,w,n,e])=>c[0]>=s&&c[0]<=n&&c[1]>=w&&c[1]<=e);
const kept=old.filter(c=>!covered(c)&&!fresh.has(c[5]));
const added=[...fresh.values()].filter(c=>!known.has(c[5])),removed=old.filter(c=>covered(c)&&!fresh.has(c[5])&&typeof c[5]==='number');
const rows=[...kept,...fresh.values()];
// ETD, ETF, ETT, ETU мерят моментна скорост. Средната скорост, светофарите и жп прелезите са други типове.
let official=0;
for(const line of fs.readFileSync(french,'latin1').trim().split(/\r?\n/).slice(1)){
  const [id,type,,limit,lat,lon]=line.split(';'),p=[+lat,+lon];
  if(!/^ET[DFTU]$/.test(type)||country(...p)!=='FR'||rows.some(c=>Math.abs(c[0]-p[0])<.005&&meters(p,c)<400))continue;
  rows.push([+p[0].toFixed(6),+p[1].toFixed(6),+limit||null,'','Ministère de l’Intérieur','FR'+id]);official++;
}
const tiles=new Map();for(const c of rows){const k=Math.floor(c[0]/4)+'_'+Math.floor(c[1]/4);if(!tiles.has(k))tiles.set(k,[]);tiles.get(k).push(c)}
const overview=read(path.join(dir,'overview.geojson')),cell=(y,x)=>Math.floor(y*4)+','+Math.floor(x*4),at=new Map();
const all=[...rows,...require('../cameras.js')];for(const c of all)if(!at.has(cell(c[0],c[1])))at.set(cell(c[0],c[1]),[c[1],c[0]]);
const live=new Set(all.map(c=>c[1]+','+c[0]));
const border=overview.features.filter(f=>f.properties.border&&live.has(f.geometry.coordinates+''));
overview.features=[...at.values()].map(p=>({type:'Feature',geometry:{type:'Point',coordinates:p},properties:{border:false}})).concat(border);
const stats={};for(const [n,l] of [['added',added],['removed',removed]]){stats[n]={total:l.length};for(const c of l){const k=country(c[0],c[1])||'?';stats[n][k]=(stats[n][k]||0)+1}}
console.log({boxes:boxes.length,before:old.length,after:rows.length,official,date},JSON.stringify(stats));
if(process.env.DRY)process.exit();
for(const k of index.tiles)if(!tiles.has(k))fs.writeFileSync(path.join(dir,k+'.json'),'[]');
for(const [k,l] of tiles)fs.writeFileSync(path.join(dir,k+'.json'),JSON.stringify(l));
fs.writeFileSync(path.join(dir,'overview.geojson'),JSON.stringify(overview));
fs.writeFileSync(path.join(dir,'index.json'),JSON.stringify({date,source:'© OpenStreetMap contributors · ODbL-1.0; Ministère de l’Intérieur (FR), Licence Ouverte 2.0',tiles:[...new Set([...index.tiles,...tiles.keys()])].sort()}));
