import {fromArrayBuffer} from 'geotiff';
import proj4 from 'proj4';

const interval = 15 * 60000;
const maxAge = 30 * 60000;
const stores = [
  'https://object-store.os-api.cci1.ecmwf.int/openradar-24h-backup',
  'https://s3.waw3-1.cloudferro.com/openradar-24h'
];
let frame, pending, nextCheck = 0;

async function readFrame(time) {
  const iso = new Date(time).toISOString();
  const stamp = iso.slice(0,16).replace(/[-:]/g,'');
  const key = iso.slice(0,10).replaceAll('-','/')+'/OPERA/COMP/OPERA@'+stamp+'@0@RATE.tiff';
  for (const store of stores) {
    try {
      const r = await fetch(store+'/'+key,{signal:AbortSignal.timeout(4500)});
      if (!r.ok) continue;
      const image = await (await fromArrayBuffer(await r.arrayBuffer())).getImage();
      const meta = await image.getGDALMetadata(0), geo = image.getGeoKeys();
      if (meta.DESCRIPTION !== 'RATE' || geo.ProjCoordTransGeoKey !== 10 || !image.pixelIsArea()) continue;
      const header=await image.getGDALMetadata();
      if(header.date+'T'+header.time.slice(0,4)!==stamp) continue;
      const projection = proj4('EPSG:4326', '+proj=laea +lat_0='+geo.ProjCenterLatGeoKey+
        ' +lon_0='+geo.ProjCenterLongGeoKey+' +x_0='+geo.ProjFalseEastingGeoKey+
        ' +y_0='+geo.ProjFalseNorthingGeoKey+' +ellps=WGS84 +units=m');
      const [x0,y0] = image.getOrigin(), [dx,dy] = image.getResolution();
      const width=image.getWidth(), height=image.getHeight();
      const [rates,quality] = await image.readRasters({samples:[0,1]});
      const nodata=image.getGDALNoData(), nanIsDry=String(meta.undetect).toLowerCase()==='nan';
      return {time, at(lon,lat) {
        const [x,y]=projection.forward([lon,lat]);
        const col=Math.floor((x-x0)/dx), row=Math.floor((y-y0)/dy);
        if (!(col>=0 && col<width && row>=0 && row<height)) return '-';
        const i=row*width+col, rate=rates[i];
        if (!(quality[i]>0) || rate===nodata) return '-';
        if (nanIsDry && Number.isNaN(rate)) return '0';
        return Number.isFinite(rate) && rate>=0 ? (rate>0?'1':'0') : '-';
      }};
    } catch { /* Try the other official mirror. */ }
  }
}

async function latest(now) {
  if (now>=nextCheck && !pending) {
    nextCheck=now+120000;
    pending=(async()=>{
      for(let t=Math.floor(now/interval)*interval; now-t<maxAge && (!frame || t>frame.time); t-=interval){
        const fresh=await readFrame(t);
        if(fresh){frame=fresh;break;}
      }
    })().finally(()=>{pending=null;});
  }
  await pending;
  return frame && Date.now()-frame.time<maxAge ? frame : null;
}

export default async function handler(request) {
  const match=/^\?tile=(-?\d{1,2}),(\d{2})$/.exec(new URL(request.url).search);
  if(request.method!=='GET'||!match) return new Response(null,{status:400});
  const west=Number(match[1]),south=Number(match[2]);
  if(west< -36 || west>=78 || south<30 || south>=87) return new Response(null,{status:400});
  const observation=await latest(Date.now());
  const headers={'Netlify-CDN-Cache-Control':'public, s-maxage=120','Cache-Control':'public, max-age=60','Netlify-Vary':'query=tile'};
  if(!observation) return new Response(null,{status:204,headers});
  // Share one degree tile between nearby drivers. No GPS coordinates leave the app.
  let cells='';
  for(let y=0;y<100;y++) for(let x=0;x<100;x++)
    cells+=observation.at(west+(x+.5)/100,south+(y+.5)/100);
  return Response.json({west,south,time:observation.time,cells},{headers});
}
