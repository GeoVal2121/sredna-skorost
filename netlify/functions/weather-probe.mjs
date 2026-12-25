// Temporary: timing of the open files from a deploy preview. Remove before merging.
import zones from '../../weather-zones.js';
import {ecmwfGrid} from '../lib/ecmwf-files.mjs';
export default async function(request){
  const url=new URL(request.url),q=url.searchParams;
  if(url.hostname==='sredna-skorost.netlify.app')return new Response(null,{status:404});
  const started=Date.now(),cpu=process.cpuUsage(),out={};
  const native=globalThis.fetch;let requests=0;globalThis.fetch=(...a)=>{requests++;return native(...a);};
  const work=ecmwfGrid(zones.animationGrid(q.get('view')||'3,3,0'),{parallel:Number(q.get('p'))||64}).then(d=>{
    out.ok=true;out.at_21_41=zones.sample(d,3,21.4,42);out.wet=d.cells.filter(c=>c[2][3]>=.1).length;out.snow=d.cells.filter(c=>c[6][3]>=71).length;
  },e=>{out.error=e.message;});
  await Promise.race([work,new Promise(r=>setTimeout(()=>{out.stopped=true;r();},(Number(q.get('s'))||9)*1000))]);
  globalThis.fetch=native;const c=process.cpuUsage(cpu);
  return Response.json({ms:Date.now()-started,cpuMs:Math.round((c.user+c.system)/1000),requests,...out},{headers:{'Cache-Control':'no-store'}});
}
