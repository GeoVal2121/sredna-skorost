// NASA FIRMS VIIRS 375 m. Thermal anomalies, not confirmed wildfires.
const hour = 3600000;
export function detections(csv, now) {
  const [header,...lines] = csv.trim().split(/\r?\n/);
  if (!header.startsWith('latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,')) throw Error('Unexpected FIRMS format');
  const points=[];
  for (const line of lines) {
    const [y,x,,,,date,time,sat,confidence]=line.split(',');
    if (!(+y>=34 && +y<=82 && +x>=-26 && +x<=88) || !/^\d{4}$/.test(time) ||
        !['N20','N21'].includes(sat) || !['nominal','high'].includes(confidence)) continue;
    const t=Date.parse(date+'T'+time.slice(0,2)+':'+time.slice(2)+'Z');
    if (t<=now && now-t<6*hour) points.push([+y,+x,t,sat,confidence]);
  }
  return points;
}

export function supported(points) {
  // Nominal detections need a second satellite within 1 km. Remove regional overlaps.
  const unique=[...new Map(points.map(p=>[p.slice(0,4).join(','),p])).values()];
  return unique.filter(([y,x,,sat,level])=>level==='high' || unique.some(([lat,lon,,other])=>
    sat!==other && Math.abs(y-lat)<0.009 && Math.hypot(y-lat,(x-lon)*Math.cos(y*Math.PI/180))*111320<=1000
  )).map(p=>p.slice(0,3));
}

export default async function handler(request) {
  if (request.method!=='GET') return new Response(null,{status:405});
  const now=Date.now();
  const feeds=await Promise.allSettled(['Europe','Russia_Asia'].flatMap(region=>[1,2].map(async id=>{
    const url='https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-'+(19+id)+'-viirs-c2/csv/J'+id+'_VIIRS_C2_'+region+'_24h.csv';
    const res=await fetch(url,{signal:AbortSignal.timeout(12000)});
    if (!res.ok) throw Error('FIRMS unavailable');
    return detections(await res.text(),now);
  })));
  const ok=feeds.filter(f=>f.status==='fulfilled');
  if (!ok.length) return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  return Response.json(supported(ok.flatMap(f=>f.value)),{headers:{
    'Cache-Control':'public, max-age=300',
    'Netlify-CDN-Cache-Control':'public, durable, max-age=900'
  }});
}
