const points = new Map();
const agent = 'SrednaSkorost/1.0 github.com/GeoVal2121/sredna-skorost';

async function point(lon,lat) {
  const key=lat+','+lon;
  let entry=points.get(key);
  if(entry?.pending)return entry.pending;
  if(entry?.expires>Date.now())return entry.data;
  if(!entry){
    if(points.size>=256){
      const idle=[...points].find(([,e])=>!e.pending);
      if(idle)points.delete(idle[0]);
    }
    entry={};points.set(key,entry);
  }
  entry.pending=(async()=>{
    const headers={'User-Agent':agent};
    if(entry.modified)headers['If-Modified-Since']=entry.modified;
    const r=await fetch('https://api.met.no/weatherapi/locationforecast/2.0/compact?lat='+lat+'&lon='+lon,{headers,signal:AbortSignal.timeout(6000)});
    if(r.status!==304){
      if(!r.ok)throw Error('MET Norway '+r.status);
      const d=await r.json();
      const p=d.geometry?.coordinates,series=d.properties?.timeseries;
      if(!p||Math.abs(p[0]-lon)>.001||Math.abs(p[1]-lat)>.001||!Array.isArray(series))throw Error('Invalid point forecast');
      entry.data=new Map(series.map(s=>[Date.parse(s.time)/1000,s.data]));
      entry.modified=r.headers.get('last-modified');
    }
    entry.expires=Date.parse(r.headers.get('expires'))||Date.now()+600000;
    return entry.data;
  })().finally(()=>{entry.pending=null;});
  return entry.pending;
}

function fields(data){
  const instant=data?.instant?.details,period=data?.next_1_hours;
  const symbol=period?.summary?.symbol_code||'';
  const speed=instant?.wind_speed, angle=instant?.wind_from_direction*Math.PI/180;
  const precipitation=period?.details?.precipitation_amount;
  return [instant?.air_temperature,instant?.cloud_area_fraction,precipitation,
    precipitation===0?0:null,-speed*3.6*Math.sin(angle),-speed*3.6*Math.cos(angle),
    /snow|sleet/.test(symbol)?71:/rain/.test(symbol)?61:null,null,instant?.relative_humidity
  ].map(v=>Number.isFinite(v)?v:null);
}

export async function localForecast(west,south){
  const step=.25, grid={west,south,step,cols:2,rows:2};
  const series=await Promise.all([[west,south],[west+step,south],[west,south+step],[west+step,south+step]].map(([x,y])=>point(x,y)));
  const now=Date.now(),start=Math.floor(now/3600000)*3600;
  const times=Array.from({length:49},(_,i)=>start+i*3600);
  const cells=series.map(series=>{
    const hours=times.map(t=>fields(series.get(t)));
    if(hours[0].slice(0,3).some(v=>v===null))throw Error('No current local forecast');
    return hours[0].map((_,f)=>hours.map(row=>row[f]));
  });
  return {model:'met_no',grid,times,cells,generated:now,windComponents:'towards-east-north-kmh'};
}
