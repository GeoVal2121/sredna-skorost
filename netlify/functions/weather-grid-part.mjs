import zones from '../../weather-zones.js';
import {ecmwfVariable,gridPoints,variables} from '../lib/ecmwf-files.mjs';
// One variable of one fixed view. weather-zones asks for all of them at once and puts them together.
export default async function handler(request){
  const params=new URL(request.url).searchParams, grid=zones.animationGrid(params.get('view')||'');
  const name=params.get('name'), first=Number(params.get('first')), current=Math.floor(Date.now()/3600000)-3;
  if(request.method!=='GET'||!grid||!variables.includes(name)||!Number.isInteger(first)||Math.abs(first-current)>1)return new Response(null,{status:400});
  try{
    return Response.json(await ecmwfVariable(name,gridPoints(grid),first),{headers:{'Netlify-CDN-Cache-Control':'public, durable, max-age=3600','Netlify-Vary':'query=view|name|first','X-Content-Type-Options':'nosniff'}});
  }catch(error){
    console.warn('ECMWF file failed:',name,error.message);
    return new Response(null,{status:502,headers:{'Cache-Control':'no-store'}});
  }
}
