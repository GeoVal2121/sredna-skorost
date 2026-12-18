import {getStore} from '@netlify/blobs';
import sites from '../lib/weather-anchors.mjs';
import {collect} from '../lib/weather-history.mjs';
import {save} from '../lib/weather-score.mjs';

export const config={schedule:'11,31,51 * * * *'};
export default async function(request,context){
  const now=new Date(),site=sites[now.getUTCHours()*3+Math.floor(now.getUTCMinutes()/20)];
  if(!site||!context?.deploy?.published||context.deploy.context!=='production')return;
  const day=(Math.floor(now.getTime()/86400000)-5)*86400000;
  const record=await collect(site,day);
  const stats=await save(getStore('weather-quality-v1'),site,record);
  console.log(site.id,record.failed,stats?.temp.n,stats?.wind.n);
}
