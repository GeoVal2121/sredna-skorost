// Usage: node scripts/wide-forecast.mjs <output file> [previous file]
// Writes nothing when the previous file already holds the latest ECMWF run.
import {readFile,writeFile} from 'node:fs/promises';
import {ecmwfVariable,source,variables} from '../netlify/lib/ecmwf-files.mjs';
import {packWide,points,skipHours,windowHours} from '../netlify/lib/wide-forecast.mjs';
const [output,previous]=process.argv.slice(2);
const response=await fetch(source+'static/meta.json',{signal:AbortSignal.timeout(20000)});
if(!response.ok)throw Error('ECMWF run '+response.status);
const run=(await response.json()).last_run_initialisation_time/3600;
if(!Number.isInteger(run)||Math.abs(run*3600000-Date.now())>48*3600000)throw Error('Unexpected ECMWF run '+run);
const old=previous&&await readFile(previous).catch(()=>null);
if(old&&old.readInt32LE(0)===run){console.log('Already prepared: run',new Date(run*3600000).toISOString());process.exit(0);}
const started=Date.now(), values=[];
for(const name of variables){
  const rows=await ecmwfVariable(name,points,run+skipHours,{hoursCount:windowHours,parallel:128});
  const holes=rows.flat().filter(n=>n===null).length;
  // Precipitation has no value for the first hour of a run, so a few holes are normal; a half-written file is not.
  if(holes>rows.length*windowHours/50)throw Error(name+': '+holes+' missing values');
  values.push(rows);console.log(name,rows.length,'points',holes,'missing',Date.now()-started,'ms');
}
await writeFile(output,Buffer.from(packWide(run,values).buffer));
console.log('Prepared run',new Date(run*3600000).toISOString());
