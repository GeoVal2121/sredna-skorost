import png from 'pngjs';
import zones from '../../weather-zones.js';

const iso=t=>new Date(t).toISOString().slice(0,19)+'Z';
const key=t=>iso(t).replace(/\D/g,'').slice(0,10);
const valid=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max?x:null;
async function get(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(14500),redirect:'error'});
  if(!r.ok)throw Error('HTTP '+r.status);
  return r;
}
const json=async(url,args)=>(await get(url+'?'+new URLSearchParams(args))).json();

export function pixel([r,g,b,a]){
  if(a===0 && r===191 && g===191 && b===191)return false;
  return a===255 && !(r===g&&g===b)?true:null;
}
async function imerg({lon,lat},t){
  const x=(lon+180)/9,y=(90-lat)/9;
  const r=await get('https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/IMERG_Precipitation_Rate_30min/default/'+iso(t)+'/2km/5/'+Math.floor(y)+'/'+Math.floor(x)+'.png');
  if(Date.parse(r.headers.get('layer-time-actual'))!==t)throw Error('IMERG time');
  const buf=Buffer.from(await r.arrayBuffer());
  if(buf.length>2000000||buf.readUInt32BE(16)!==512||buf.readUInt32BE(20)!==512)throw Error('IMERG size');
  const i=4*(512*Math.floor(y%1*512)+Math.floor(x%1*512));
  return pixel(png.PNG.sync.read(buf).data.subarray(i,i+4));
}

const fields=['temperature_2m','wind_speed_10m','wind_direction_10m','precipitation'].map(f=>f+'_previous_day1');
async function previous({lat,lon},day,model){
  const bg=model==='icon_eu',origin=(v,start)=>start+.3*Math.floor((v-start)/.3);
  const west=origin(lon,bg?22:0),south=origin(lat,bg?41.1:0);
  const date=iso(day).slice(0,10);
  const points=[0,1,2,3].map(i=>[(west+.3*(i%2)).toFixed(2),(south+.3*Math.floor(i/2)).toFixed(2)]);
  const rows=await json('https://previous-runs-api.open-meteo.com/v1/forecast',{
    longitude:points.map(p=>p[0]),latitude:points.map(p=>p[1]),hourly:fields,models:model,
    start_date:date,end_date:date,timezone:'GMT',wind_speed_unit:'kmh',timeformat:'unixtime'
  });
  if(rows.length!==4)throw Error('forecast grid');
  const cells=rows.map((row,i)=>{
    const h=row.hourly;
    if((row.location_id??0)!==i||h.time.length!==24||h.time.some((v,j)=>v!==day/1000+3600*j)||
      fields.some((f,j)=>row.hourly_units[f]!==['°C','km/h','°','mm'][j]||h[f].length!==24))throw Error('forecast units/time');
    const [temp,speed,dir,mm]=fields.map(f=>h[f]);
    const vector=fn=>speed.map((s,k)=>valid(s,0,500)===null||valid(dir[k],0,360)===null?null:Math.round(-100*s*fn(dir[k]*Math.PI/180))/100);
    return [temp.map(v=>valid(v,-100,70)),mm.map(v=>valid(v,0,1000)),[],[],vector(Math.sin),vector(Math.cos)];
  });
  const d={grid:{west,south,cols:2,rows:2,step:.3},cells,windComponents:'towards-east-north-kmh'};
  return Array.from({length:24},(_,h)=>{
    const [temp,mm]=zones.sample(d,h,lon,lat,[0,1]);
    return [temp,zones.windAt(d,h,lon,lat)?.speed??null,mm];
  });
}
export function ground(rows,id,t){
  const obs=rows.filter(r=>r.icaoId===id&&Number.isFinite(r.obsTime)&&Math.abs(r.obsTime*1000-t)<=900000)
    .sort((a,b)=>Math.abs(a.obsTime*1000-t)-Math.abs(b.obsTime*1000-t))[0];
  return [valid(obs?.temp,-100,70),valid(obs?.wspd,0,250)===null?null:obs.wspd*1.852];
}
export async function collect(site,day){
  const {id,lat,lon}=site,model=id.startsWith('LB')?'icon_eu':'best_match';
  const date=key(day).slice(0,8),slot=day/86400000%24,t=day+slot*3600000;
  const results=await Promise.allSettled([
    previous(site,day,model),
    json('https://aviationweather.gov/api/data/metar',{ids:id,format:'json',date:iso(day+86400000),hours:25}),
    json('https://power.larc.nasa.gov/api/temporal/hourly/point',{parameters:'T2M,WS10M',community:'RE',longitude:lon,latitude:lat,start:date,end:date,format:'JSON','time-standard':'UTC'}),
    imerg(site,t-3600000),imerg(site,t-1800000)
  ]);
  const [forecast,reports,nasa,a,b]=results.map(r=>r.value);
  const power=nasa?.header?.time_standard==='UTC'?nasa.properties?.parameter:null;
  const wet=a===true||b===true?true:a===false&&b===false?false:null;
  const rows=Array.from({length:24},(_,i)=>{
    const at=day+i*3600000,k=key(at),speed=valid(power?.WS10M?.[k],0,140);
    return {at,forecast:forecast?.[i]??[null,null,null],ground:ground(Array.isArray(reports)?reports:[],id,at),
      power:[valid(power?.T2M?.[k],-100,70),speed===null?null:speed*3.6],imerg:i===slot?wet:null};
  });
  return {day,model,rows,failed:results.flatMap((r,i)=>r.status==='rejected'?[['forecast','METAR','POWER','IMERG1','IMERG2'][i]]:[])};
}
