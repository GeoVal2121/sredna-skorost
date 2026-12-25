import zones from '../../weather-zones.js';
import {localForecast,gridForecast} from '../lib/met-forecast.mjs';
import {ecmwfGrid} from '../lib/ecmwf-files.mjs';
import {wideForecast} from '../lib/wide-forecast.mjs';
// Fixed regional grid: no route, device location, API key or arbitrary proxy URL.
const bulgaria = {west:22, south:41.1, step:0.3, cols:24, rows:12};
const fields = ['temperature_2m','cloud_cover','precipitation','snowfall','wind_speed_10m','wind_direction_10m','weather_code','visibility','relative_humidity_2m'];
const regions = new Map();
let limitedUntil=0;
// Two attempts share a deadline shorter than the client's 25-second timeout.
async function fetchForecast(url,budget=17000) {
  const deadline=Date.now()+budget;
  for(let attempt=0;;attempt++){
    let delay=250, retryable=true;
    try {
      const timeout=Math.min(attempt ? 20000 : 10000,deadline-Date.now());
      const response=await fetch(url,{signal:AbortSignal.timeout(Math.max(1,timeout)),redirect:'error'});
      if(!response.ok){
        if(response.status===429){
          const retry=response.headers.get('retry-after');
          const until=retry && /^\d+$/.test(retry)?Date.now()+1000*Number(retry):Date.parse(retry);
          limitedUntil=Number.isFinite(until)&&until>Date.now()?until:Date.now()+60000;
          retryable=false;await response.body?.cancel();throw new Error('Open-Meteo rate limit');
        }
        retryable=[408,500,502,503,504].includes(response.status);
        const after=response.headers.get('retry-after');
        if(after!==null){
          const wait=/^\d+$/.test(after)?Number(after)*1000:Date.parse(after)-Date.now();
          if(Number.isFinite(wait))delay=Math.max(delay,wait);
        }
        await response.body?.cancel();
        throw new Error('Upstream status '+response.status);
      }
      if(!/json/i.test(response.headers.get('content-type')||''))throw new Error('Expected upstream JSON');
      return await response.json();
    }catch(error){
      if(attempt || !retryable || Date.now()+delay+1000>=deadline)throw error;
      await new Promise(resolve=>setTimeout(resolve,delay));
    }
  }
}
export default async function handler(request) {
  if (request.method !== 'GET') return new Response('Method not allowed',{status:405});
  const params=new URL(request.url).searchParams;
  const area=params.get('area');params.delete('area');
  const query=params.size?'?'+decodeURIComponent(params.toString()):'';

  const tile = /^\?tile=(-?\d{1,2}),([0-9]{2})$/.exec(query);
  const view=query.startsWith('?view=')&&area===null?zones.animationGrid(query.slice(6)):null;
  let grid = view || bulgaria;
  if (tile && +tile[1] >= -36 && +tile[1] <= 72 && +tile[1] % 6 === 0 && +tile[2] >= 30 && +tile[2] <= 84 && +tile[2] % 3 === 0) {
    grid = {west:+tile[1]-.3, south:+tile[2]-.3, step:.3, cols:23, rows:13};
  } else if (!view && query && !['?v=3','?v=4','?v=5'].includes(query)) return new Response('No parameters supported',{status:400});
  let west,south;
  if(area!==null){
    if(!/^-?\d{1,3},\d{2,3}$/.test(area))return new Response(null,{status:400});
    [west,south]=area.split(',').map(n=>Number(n)/4);
    if(west<Math.floor(grid.west*4)/4 || west>grid.west+(grid.cols-1)*grid.step ||
       south<Math.floor(grid.south*4)/4 || south>grid.south+(grid.rows-1)*grid.step)return new Response(null,{status:400});
  }
  const key = grid === bulgaria ? 'bg' : query;
  if (!regions.has(key)) {
    if (regions.size >= 8) {
      const idle = [...regions].find(([,entry]) => !entry.pending);
      if (!idle) return new Response('Busy',{status:503});
      regions.delete(idle[0]);
    }
    regions.set(key,{});
  }
  const entry = regions.get(key);
  const model = grid === bulgaria ? 'icon_eu' : 'best_match';
  try {
    if (!entry.cached || Date.now()-entry.cached.generated>3600000) {
      if(area!==null && limitedUntil>Date.now())throw Error('Open-Meteo cooldown');
      if(!entry.pending)entry.pending=(async()=>{
      // Wide views come prepared; closer ones read the open files, which have no call limit. The API is the last choice.
      if(view){
        try{
          const ready=await wideForecast(grid);
          if(ready)return ready;
        }catch(error){console.warn('Prepared forecast failed:',key,error.message);}
        const signal=AbortSignal.timeout(7500);
        try{
          return await ecmwfGrid(grid,async(name,first)=>{
            const part=await fetch(new URL('/.netlify/functions/weather-grid-part?'+new URLSearchParams({view:query.slice(6),name,first}),request.url),{signal});
            if(!part.ok)throw Error(name+' '+part.status);
            return part.json();
          });
        }catch(error){console.warn('ECMWF files failed:',key,error.message);}
        if(limitedUntil>Date.now())throw Error('Open-Meteo cooldown');
      }
      const points=Array.from({length:grid.cols*grid.rows},(_,i)=>[
        (grid.south+Math.floor(i/grid.cols)*grid.step).toFixed(2),
        (grid.west+i%grid.cols*grid.step).toFixed(2)]);
      const url=new URL('https://api.open-meteo.com/v1/forecast');
      url.search=new URLSearchParams({latitude:points.map(p=>p[0]).join(','),longitude:points.map(p=>p[1]).join(','),hourly:fields.join(','),models:model,forecast_hours:'60',past_hours:'3',timezone:'GMT',timeformat:'unixtime',wind_speed_unit:'kmh'});
      const requestedHour=Math.floor(Date.now()/3600000)*3600;
      const results=await fetchForecast(url,view?5000:17000);
      if(!Array.isArray(results)||results.length!==points.length)throw new Error('Incomplete grid');
      const times=results[0].hourly?.time;
      if (!Array.isArray(times) || times.length!==63 || times.some((t,i)=>!Number.isInteger(t)||i&&t-times[i-1]!==3600) || (times[3]!==requestedHour && Math.abs(times[3]*1000-Date.now())>3600000)) throw new Error('Invalid times');
      const cells=results.map(p=>{
        if (JSON.stringify(p.hourly?.time)!==JSON.stringify(times)) throw new Error('Mismatched hours');
        const values=fields.map(f=>{
          const a=p.hourly[f];
          if (!Array.isArray(a)||a.length!==times.length||a.some(v=>v!==null&&(!Number.isFinite(v)||v < (f==='temperature_2m'?-100:0)||v>(['cloud_cover','relative_humidity_2m'].includes(f)?100:f==='visibility'?200000:f==='temperature_2m'?70:f==='wind_direction_10m'?360:f==='wind_speed_10m'?500:1000)))) throw new Error('Invalid values');
          if(f==='weather_code'&&a.some(v=>v!==null&&![0,1,2,3,45,48,51,53,55,56,57,61,63,65,66,67,71,73,75,77,80,81,82,85,86,95,96,99].includes(v))) throw new Error('Invalid weather code');
          return a;
        });
        // Round components to 0.01 km/h (vector error <0.008 km/h), avoiding long JSON decimals.
        // Interpolate vectors, not compass angles (359° and 1° are neighbours).
        const speed=values[4],direction=values[5];
        values[4]=speed.map((v,i)=>v===null||direction[i]===null?null:Math.round(-v*Math.sin(direction[i]*Math.PI/180)*100)/100);
        values[5]=speed.map((v,i)=>v===null||direction[i]===null?null:Math.round(-v*Math.cos(direction[i]*Math.PI/180)*100)/100);
        return values;
      });
      return {grid,times,cells,model,windComponents:'towards-east-north-kmh',generated:Date.now()};
      })().finally(()=>{entry.pending=undefined;});
      entry.cached=await entry.pending;
    }
    const cached=entry.cached;
    const ttl=Math.max(1,Math.floor((cached.generated+3600000-Date.now())/1000));
    return Response.json(cached,{headers:{'Cache-Control':'public, max-age='+Math.min(60,ttl),'Netlify-CDN-Cache-Control':'public, durable, max-age='+ttl,'Netlify-Vary':'query=tile|v|area|view','X-Content-Type-Options':'nosniff'}});
  } catch(error) {
    console.warn('Regional forecast refresh failed:',key,error.name,error.message);
    if(entry.cached && Date.now()-entry.cached.generated<7200000){
      return Response.json(entry.cached,{headers:{'Cache-Control':'no-store'}});
    }
    if(view||area!==null){
      try{
        const forecast=view?await gridForecast(zones.coarseGrid(view)):await localForecast(west,south);
        return Response.json(forecast,{headers:{'Cache-Control':'public, max-age=60','Netlify-CDN-Cache-Control':'public, durable, max-age=300','Netlify-Vary':'query=tile|v|area|view'}});
      }catch(e){console.warn('Local forecast unavailable:',e.message);}
    }
    return new Response('Regional forecast unavailable',{status:502,headers:{'Cache-Control':'no-store'}});
  }
}
