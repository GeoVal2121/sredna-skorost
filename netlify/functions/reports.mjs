import {createHmac} from 'node:crypto';
import {execute} from '../lib/report-store.mjs';

export async function handle(request,context,run=execute){
  const reply=(status,data={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
  if(request.method!=='POST')return reply(405);
  if(request.headers.get('origin')!==new URL(request.url).origin)return reply(403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return reply(415);
  const text=await request.text();
  if(text.length>512)return reply(413);
  let body;
  try{body=JSON.parse(text);}catch{return reply(400);}
  const {action,lat,lon,kind,heading,id,token}=body||{};
  if(!['list','add','yes','no'].includes(action)||!Number.isFinite(lat)||!Number.isFinite(lon)||
    lat<30||lat>87||lon< -36||lon>78)return reply(400);
  const args={action,x:lon,y:lat};
  if(action!=='list'){
    const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
    if(!uuid.test(token))return reply(400);
    if(action==='add'){
      if(!['police','incident','camera'].includes(kind)||
        !(heading===null||Number.isInteger(heading)&&heading>=0&&heading<360))return reply(400);
      args.category=kind;args.direction=heading;
    }else{
      if(!uuid.test(id))return reply(400);
      args.target=id;
    }
    const salt=process.env.REPORTS_HASH_KEY;
    if(!context.ip||!salt||salt.length<32)return reply(503);
    const hash=s=>createHmac('sha256',salt).update(s).digest('hex');
    args.voter=hash('vote:'+token);
    args.source_key=hash('rate:'+context.ip);
  }
  try{
    const result=await run(args);
    return reply(result.error==='rate'?429:result.error?409:200,result);
  }catch{return reply(503);}
}
export default (request,context)=>handle(request,context);
