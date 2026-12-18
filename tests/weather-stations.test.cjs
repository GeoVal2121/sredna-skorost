const {test}=require('node:test');
const assert=require('node:assert/strict');
const {stationAt,reading}=require('../weather-zones.js');
const hour=Date.UTC(2026,11,15,17),now=hour+20*60000,p=[23.414,42.694];
const header='raw_text,station_id,observation_time,latitude,longitude,temp_c,wind_dir_degrees,wind_speed_kt,visibility_statute_mi,no_signal,wx_string,sky_cover,sky_cover,elevation_m';
const row='"METAR LBSF 151700Z AUTO 28008KT 9999 BKN034 NOSIG",LBSF,2026-12-15T17:00:00Z,42.694,23.414,0,280,8,6+,TRUE,,FEW,BKN,531';
const grid={grid:{west:23,south:42,step:1,rows:2,cols:2},windComponents:'towards-east-north-kmh',
  cells:Array.from({length:4},()=>[[9],[0],[3],[0],[0],[4],[61]])};
test('NOAA observations preserve zero, convert direction and units, ignore unavailable values',async()=>{
  const {parseMetars}=await import('../netlify/functions/weather-stations.mjs');
  const read=r=>parseMetars(header+'\n'+r,now)[0];
  const s=read(row);
  assert.equal(s.temp,0);assert.equal(s.wind.towards,100);assert.equal(s.wind.speed,14.816);
  assert.equal(s.visibility,9656);assert(s.minimum);assert.equal(s.cloud,2);
  assert.equal(read(row.replace('0,280,8','0,VRB,8')).wind.towards,null);
  assert.equal(read(row.replace('0,280,8',',,')).wind,null);
  assert.equal(read(row.replace('0,280,8',',,')).temp,null);
  assert.equal(read(row.replace('TRUE,,','TRUE,-SHSN,')).precip,'snow');
  assert.equal(read(row.replace('TRUE,,','TRUE,FZRA,')).precip,'ice');
  assert.equal(read(row.replace('TRUE,,','TRUE,VCSH,')).precip,null);
  assert(read(row.replace('TRUE,,','TRUE,FG,')).fog);
  assert.equal(read(row.replace('NOSIG','TEMPO CAVOK')).dry,false);
  assert.equal(read(row.replace('T17:','T15:')),undefined);
  assert.equal(read(row.replace('T17:','T18:')),undefined);
});
test('local weather respects altitude, distance, current hour, freshness and radar priority',async()=>{
  const {parseMetars}=await import('../netlify/functions/weather-stations.mjs');
  const rows=parseMetars(header+'\n'+row,now);
  const at=(pt=p,alt=550,h=hour,n=now)=>stationAt(rows,pt,alt,h,n);
  assert.equal(at(p,800),null);
  assert.equal(at([24,43]),null);
  assert.equal(at(p,550,hour+3600000),null);
  assert.equal(at(p,550,hour,hour+3600000),null);
  assert.equal(at([23.414,42.78],null),null);
  assert.equal(at([23.414,42.78]).local,false);
  assert.equal(at(p,550,hour,hour+1800000).local,false);
  const local=at(),obs=local.station;
  const read=(wet,match=local)=>reading(grid,0,p,wet,match);
  assert.equal(read(false).c.icon,'cloud');
  assert.equal(read(null).v[0],0);assert.equal(read(null).w.towards,100);
  assert.equal(read(null,null).v[0],9);assert.equal(read(null,null).w.speed,4);
  obs.dry=true;assert.equal(read(null).c.icon,'cloud');assert.equal(read(true).c.icon,'cloud-rain');
  obs.dry=false;obs.precip='snow';
  assert.equal(read(null).c.icon,'snowflake');assert.equal(read(false).c.icon,'cloud');
  assert.equal(read(null,at([23.414,42.78])).c.icon,'cloud-rain');
  obs.precip=null;obs.fog=true;assert.equal(read(false).c.icon,'mist');
});
test('concurrent clients share one NOAA download, no location is forwarded',async()=>{
  const {default:handler}=await import('../netlify/functions/weather-stations.mjs');
  const original=global.fetch,clock=Date.now,urls=[];
  try{
    Date.now=()=>now;
    global.fetch=async url=>{urls.push(url);return new Response(require('node:zlib').gzipSync(header+'\n'+row));};
    const responses=await Promise.all([1,2,3].map(()=>handler(new Request('https://local/weather-stations'))));
    for(const res of responses)assert.equal((await res.json())[0].id,'LBSF');
    assert.deepEqual(urls,['https://aviationweather.gov/data/cache/metars.cache.csv.gz']);
    global.fetch=async()=>new Response(null,{status:503});
    Date.now=()=>now+3600000;
    assert.equal((await handler(new Request('https://local/weather-stations'))).status,503);
  }finally{global.fetch=original;Date.now=clock;}
});
