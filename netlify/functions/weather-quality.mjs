import {getStore} from '@netlify/blobs';
export default async function(){
  try{
    const index=await getStore('weather-quality-v1').get('index',{type:'json'})??{};
    const rows=Object.values(index).filter(s=>Date.now()-s.day<7*86400000&&(s.temp.offset||s.wind.offset))
      .map(s=>({lat:s.lat,lon:s.lon,model:s.model,day:s.day,temp:s.temp.offset,wind:s.wind.offset}));
    return Response.json(rows,{headers:{'Cache-Control':'public, max-age=3600','Netlify-CDN-Cache-Control':'public, durable, s-maxage=3600'}});
  }catch{return Response.json([],{status:503});}
}
