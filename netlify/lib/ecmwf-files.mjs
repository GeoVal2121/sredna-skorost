// ECMWF IFS (~9 km, hourly) from the open files behind Open-Meteo: no API key and no API call limit.
// https://github.com/open-meteo/open-data (CC BY 4.0)
import {OmFileReader,OmHttpBackend,OmDataType} from '@openmeteo/file-reader';
export const source='https://openmeteo.s3.amazonaws.com/data/ecmwf_ifs/';
const chunkHours=504, hoursBack=3, hoursTotal=63;
export const variables=['temperature_2m','cloud_cover','precipitation','snowfall_water_equivalent','wind_u_component_10m','wind_v_component_10m'];
// O1280 reduced Gaussian grid: 2560 rows, 20 points at the poles, four more in each row towards the equator.
const half=1280, total=4*half*(half+9), dy=180/(2*half+.5);
export function gaussianIndex(lat,lon){
  let best=null;
  const guess=Math.floor(half-1-(lat-dy/2)/dy);
  for(let y=Math.max(0,guess);y<=Math.min(2*half-1,guess+1);y++){
    const mirrored=2*half-y, nx=y<half?20+4*y:20+4*(mirrored-1);
    const first=y<half?2*y*y+18*y:total-(2*mirrored*mirrored+18*mirrored);
    const x=(Math.round(lon*nx/360)%nx+nx)%nx;
    const dLat=(half-y-1)*dy+dy/2-lat, dLon=((x*360/nx-lon+540)%360+360)%360-180;
    const distance=dLat*dLat+dLon*dLon;
    if(!best||distance<best.distance)best={distance,index:first+x};
  }
  return best.index;
}
// Simple WMO code: enough to tell snow, rain and cloud apart on the wide map.
export function weatherCode(cloud,precipitation,snow){
  if(precipitation===null||snow===null||cloud===null)return null;
  if(precipitation>=.1&&snow>=precipitation/2)return precipitation>=2.5?75:precipitation>=1?73:71;
  if(precipitation>=.1)return precipitation>=7.5?65:precipitation>=2.5?63:61;
  return cloud>=80?3:cloud>=45?2:cloud>=15?1:0;
}
function limiter(max){
  let active=0;const waiting=[];
  return async task=>{
    if(active>=max)await new Promise(resolve=>waiting.push(resolve));
    active++;
    try{return await task();}finally{active--;waiting.shift()?.();}
  };
}
const open=url=>OmFileReader.create(new OmHttpBackend({url,eTagValidation:true,retries:2,timeoutMs:6000}));
// One variable for every point of the grid: a full view needs thousands of small reads, more than one function call can finish.
export const gridPoints=grid=>Array.from({length:grid.cols*grid.rows},(_,i)=>
  gaussianIndex(grid.south+Math.floor(i/grid.cols)*(grid.stepY||grid.step),grid.west+i%grid.cols*grid.step));
export async function ecmwfVariable(name,points,first,{hoursCount=hoursTotal,openFile=open,parallel=48}={}){
  const values=points.map(()=>new Array(hoursCount).fill(null)), run=limiter(parallel), jobs=[];
  for(let chunk=Math.floor(first/chunkHours);chunk<=Math.floor((first+hoursCount-1)/chunkHours);chunk++){
    const from=Math.max(first,chunk*chunkHours), to=Math.min(first+hoursCount,(chunk+1)*chunkHours);
    jobs.push((async()=>{
      const reader=await openFile(source+name+'/chunk_'+chunk+'.om');
      const dims=reader.getDimensions(), hours=dims.at(-1), width=dims.at(-2);
      if(dims.slice(0,-1).reduce((a,b)=>a*b,1)!==total||hours!==chunkHours)throw Error('Unexpected file shape '+dims);
      await Promise.all(points.map((index,p)=>run(async()=>{
        const ranges=dims.length===3?[Math.floor(index/width),index%width]:[index];
        const data=await reader.read({type:OmDataType.FloatArray,prefetch:false,
          ranges:[...ranges.map(start=>({start,end:start+1})),{start:from-chunk*chunkHours,end:to-chunk*chunkHours}]});
        data.forEach((value,i)=>{if(Number.isFinite(value))values[p][from-first+i]=Math.round(value*100)/100;});
      })));
      reader.dispose();
    })());
  }
  await Promise.all(jobs);
  return values;
}
export async function ecmwfGrid(grid,load,now=Date.now()){
  const first=Math.floor(now/3600000)-hoursBack, times=Array.from({length:hoursTotal},(_,i)=>(first+i)*3600);
  const loaded=await Promise.all(variables.map(name=>load(name,first))), size=grid.cols*grid.rows;
  if(loaded.some(v=>!Array.isArray(v)||v.length!==size||v.some(a=>!Array.isArray(a)||a.length!==hoursTotal||a.some(n=>n!==null&&!Number.isFinite(n)))))throw Error('Invalid ECMWF data');
  const round=n=>n===null?null:Math.round(n*100)/100;
  const cells=Array.from({length:size},(_,p)=>loaded.map(v=>v[p])).map(([temperature,cloud,precipitation,snow,u,v])=>[
    temperature,cloud,precipitation,
    snow.map(n=>n===null?null:round(n*.7)), // mm of water to cm of snow, as Open-Meteo does
    u.map(n=>n===null?null:round(n*3.6)),v.map(n=>n===null?null:round(n*3.6)),
    precipitation.map((n,i)=>weatherCode(cloud[i],n,snow[i])),
    times.map(()=>null),times.map(()=>null)
  ]);
  // The map needs now and the next 48 hours everywhere; a half-written file must not pass.
  if(cells.some(c=>c.slice(0,6).some(a=>a.slice(hoursBack,hoursBack+49).some(n=>n===null))))throw Error('Incomplete ECMWF data');
  return {grid,times,cells,model:'ecmwf_ifs',windComponents:'towards-east-north-kmh',generated:now};
}
