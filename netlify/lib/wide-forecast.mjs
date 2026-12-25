// Wide map views prepared ahead: all points of the 1.2, 2.4, 4.8 and 6.4 degree views in one small file.
// scripts/wide-forecast.mjs writes the file in GitHub Actions; the branch weather-data keeps only the latest one.
import {ecmwfGrid,gridPoints,variables} from './ecmwf-files.mjs';
const file='https://raw.githubusercontent.com/GeoVal2121/sredna-skorost/weather-data/wide-v1.bin';
const lattices=[{west:-36,south:30,step:1.2,cols:97,rows:49},{west:-36,south:30,step:6.4,cols:19,rows:10}];
export const points=lattices.flatMap(gridPoints);
const offsets=[0,lattices[0].cols*lattices[0].rows];
// A run appears about 6.5 hours after its start; 90 hours last until several later runs were missed.
export const skipHours=3, windowHours=90;
const missing=-32768, header=2, size=header+points.length*windowHours*variables.length;
// Hundredths in 16 bits, variable by variable, point by point. The first four bytes are the run in hours since 1970.
export function packWide(run,values){
  const out=new Int16Array(size);new Int32Array(out.buffer,0,1)[0]=run;
  let at=header;
  for(const variable of values)for(const point of variable)for(const n of point)out[at++]=n===null?missing:Math.round(n*100);
  if(at!==size)throw Error('Wide forecast size '+at);
  return out;
}
let memory;
async function load(now){
  if(memory&&now-memory.read<300000)return memory;
  const response=await fetch(file,{signal:AbortSignal.timeout(5000)});
  if(!response.ok){await response.body?.cancel();throw Error('Prepared forecast '+response.status);}
  const data=new Int16Array(await response.arrayBuffer());
  if(data.length!==size)throw Error('Prepared forecast size '+data.length);
  return memory={read:now,run:new Int32Array(data.buffer,0,1)[0],data};
}
// null: the view is closer than the prepared points.
export async function wideForecast(grid,now=Date.now()){
  const which=lattices.findIndex(l=>grid.step/l.step>.99&&Math.abs(grid.step/l.step-Math.round(grid.step/l.step))<1e-6);
  if(which<0)return null;
  const lattice=lattices[which], every=Math.round(grid.step/lattice.step);
  const x0=Math.round((grid.west-lattice.west)/lattice.step), y0=Math.round((grid.south-lattice.south)/lattice.step);
  if(x0<0||y0<0||x0+(grid.cols-1)*every>=lattice.cols||y0+(grid.rows-1)*every>=lattice.rows)return null;
  const {run,data}=await load(now);
  return ecmwfGrid(grid,async(name,first)=>{
    const start=header+variables.indexOf(name)*points.length*windowHours, shift=first-run-skipHours;
    return Array.from({length:grid.cols*grid.rows},(_,i)=>{
      const point=offsets[which]+(y0+Math.floor(i/grid.cols)*every)*lattice.cols+x0+i%grid.cols*every;
      return Array.from({length:63},(_,h)=>{
        const hour=h+shift, value=hour<0||hour>=windowHours?missing:data[start+point*windowHours+hour];
        return value===missing?null:value/100;
      });
    });
  },now);
}
