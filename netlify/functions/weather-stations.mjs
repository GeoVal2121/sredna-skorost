import {gunzipSync} from 'node:zlib';

const source='https://aviationweather.gov/data/cache/metars.cache.csv.gz';
const number=s=>s && Number.isFinite(+s)?+s:null;

// NOAA quotes the raw report (which can contain commas). Use only decoded fields.
export function parseMetars(csv,now){
  const [header,...lines]=csv.trim().split(/\r?\n/);
  const keys=header.split(','), sky=keys.indexOf('sky_cover');
  if(keys[0]!=='raw_text'||sky<0||!['station_id','observation_time','latitude','longitude','temp_c','wind_speed_kt','wind_dir_degrees','wx_string','elevation_m','visibility_statute_mi'].every(k=>keys.includes(k)))throw Error('Unknown METAR format');
  const stations=new Map();
  for(const line of lines){
    const end=line.startsWith('"')?line.lastIndexOf('",')+1:line.indexOf(',');
    if(end<=0)continue;
    const fields=line.slice(end).split(',');
    if(fields.length!==keys.length)continue;
    const get=k=>fields[keys.indexOf(k)],id=get('station_id'),t=Date.parse(get('observation_time'));
    const lat=number(get('latitude')),lon=number(get('longitude'));
    if(!id||!(t<=now&&now-t<3600000)||stations.get(id)?.t>=t||
       lat===null||lon===null||lat<30||lat>87||lon< -36||lon>88||/\bNIL\b/.test(line.slice(0,end)))continue;
    const temp=number(get('temp_c')),kt=number(get('wind_speed_kt')),dir=number(get('wind_dir_degrees'));
    const wind=kt!==null&&kt>=0&&kt<=200?{speed:kt*1.852,towards:kt>0&&dir>0&&dir<=360?(dir+180)%360:null}:null;
    const wx=get('present_weather_sensor_off')==='TRUE'?'':get('wx_string');
    const groups=wx.split(/\s+/).filter(g=>!g.startsWith('VC'));
    const precip=groups.some(g=>/FZ(RA|DZ)|PL/.test(g))?'ice':
      groups.some(g=>/SN|SG/.test(g))?'snow':groups.some(g=>/RA|DZ|GR|GS|UP/.test(g))?'rain':null;
    const vis=get('visibility_statute_mi'),mi=number(vis.replace(/\+$/,''));
    const covers=fields.filter((v,i)=>keys[i]==='sky_cover'&&['SKC','CLR','FEW','SCT','BKN','OVC'].includes(v));
    stations.set(id,{id,t,lat,lon,elevation:number(get('elevation_m')),temp:temp!==null&&temp>=-90&&temp<=60?temp:null,wind,
      precip,dry:!precip && /\bCAVOK\b/.test(line.slice(0,end).split(/\b(?:TEMPO|BECMG|RMK)\b/)[0]),
      fog:groups.some(g=>/FG$/.test(g)),visibility:mi!==null&&mi>=0?Math.round(mi*1609.344):null,
      minimum:vis.endsWith('+'),cloud:covers.length?Math.max(...covers.map(v=>({SKC:0,CLR:0,FEW:1,SCT:1,BKN:2,OVC:2})[v])):null});
  }
  return [...stations.values()];
}

let pending,cache,until=0;
async function load(){
  const res=await fetch(source,{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'SrednaSkorost/1.0 (+https://sredna-skorost.netlify.app/)'}});
  if(!res.ok)throw Error('NOAA unavailable');
  const bytes=Buffer.from(await res.arrayBuffer());
  const csv=bytes[0]===31?gunzipSync(bytes,{maxOutputLength:8000000}):bytes;
  const rows=parseMetars(csv.toString('utf8'),Date.now());
  if(!rows.length)throw Error('No current observations');
  cache=rows;until=Date.now()+300000;
}

export default async function handler(request){
  if(request.method!=='GET')return new Response(null,{status:405});
  if(Date.now()>=until){
    pending??=load().finally(()=>{pending=null;});
    try{await pending;}catch{until=Date.now()+60000;}
  }
  const rows=cache?.filter(s=>Date.now()-s.t<3600000);
  if(!rows?.length)return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  return Response.json(rows,{headers:{'Cache-Control':'public, max-age=60','Netlify-CDN-Cache-Control':'public, durable, max-age=300'}});
}
