// Local only. Pass the entry file of @electric-sql/pglite as argv[2].
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {handle} from '../netlify/functions/reports.mjs';
const {PGlite}=await import(pathToFileURL(process.argv[2]));
const db=new PGlite();
process.env.REPORTS_HASH_KEY=randomUUID();
const run=async a=>(await db.query('select public.road_reports($1,$2,$3,$4,$5,$6,$7,$8) as result',
  [a.action,a.x,a.y,a.category,a.direction,a.target,a.voter,a.source_key].map(v=>v??null))).rows[0].result;
const send=async (action,token,extra={})=>{
  const r=await handle(new Request('https://test.local/reports',{method:'POST',
    headers:{origin:'https://test.local','Content-Type':'application/json'},
    body:JSON.stringify({action,token,lat:42.7,lon:23.3,heading:90,kind:'incident',...extra})}),{ip:'192.0.2.1'},run);
  return [r.status,await r.json()];
};
try{
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(readFileSync(new URL('../database/reports.sql',import.meta.url),'utf8'));
  for(const role of ['anon','authenticated','service_role']){
    const [access]=(await db.query(`select
      has_function_privilege($1, 'public.road_reports(text,double precision,double precision,text,integer,uuid,text,text)', 'EXECUTE') as rpc,
      has_schema_privilege($1, 'road', 'USAGE') as direct`,[role])).rows;
    assert.deepEqual(access,{rpc:role==='service_role',direct:false},role);
  }
  await db.exec('set role service_role');
  assert.deepEqual(await run({action:'list',x:23.3,y:42.7}),[]);
  await db.exec('reset role');
  const a=randomUUID(),b=randomUUID();
  assert.equal((await send('cleanup',a))[0],400);
  assert.equal((await send('add',a,{kind:'bogus'}))[0],400);
  assert.equal((await send('add',a))[0],200);
  assert.equal((await send('add',a))[0],409);
  assert.equal((await send('add',b,{lon:23.3002}))[0],200);
  const rows=(await send('list'))[1];
  assert.equal(rows.length,1);
  assert.deepEqual(Object.keys(rows[0]).sort(),['expires','heading','id','kind','lat','lon']);
  const id=rows[0].id;
  assert.equal((await send('yes',randomUUID(),{id,lat:42.8}))[0],409);
  assert.equal((await send('yes',randomUUID(),{id}))[0],200);
  assert.equal((await send('no',a,{id}))[0],409);
  for(let i=0;i<2;i++)assert.equal((await send('no',randomUUID(),{id}))[0],200);
  assert.deepEqual(await send('list'),[200,[]]);
  for(const heading of [80,260])assert.equal((await send('add',a,{heading,kind:'camera'}))[0],200);
  assert.equal((await send('list'))[1].length,2);
  assert.equal((await send('add',b,{kind:'police'}))[0],200);
  assert.deepEqual(await send('list',b,{lat:43.9}),[200,[]]);
  await db.exec("update road.reports set expires=now()-interval '1 minute'");
  assert.deepEqual(await send('list'),[200,[]]);
  await run({action:'cleanup'});
  assert.equal((await db.query('select * from road.votes')).rows.length,0);
  for(let i=0;i<20;i++)await send('add',a);
  assert.equal((await send('add',a))[0],429);
  console.log('PASS PostgreSQL reports API, voting, distance, direction, duplicate, expiry, throttle');
}finally{await db.close();}
