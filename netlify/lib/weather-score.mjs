const DAY=86400000;
function errors(rows,source,i){
  return rows.flatMap(r=>Number.isFinite(r.forecast[i])&&Number.isFinite(r[source][i])?
    [{at:r.at,error:r[source][i]-r.forecast[i]}]:[]);
}
function mae(values,offset=0){
  return values.length?values.reduce((sum,v)=>sum+Math.abs(v.error-offset),0)/values.length:null;
}
function metric(rows,day,i){
  const values=errors(rows,'ground',i),reference=errors(rows,'power',i);
  const split=day-6*DAY,train=values.filter(v=>v.at<split),test=values.filter(v=>v.at>=split);
  const stats={n:values.length,mae:mae(values),powerN:reference.length,powerMae:mae(reference),offset:0};
  if(train.length<200||test.length<100||new Set(train.map(v=>Math.floor(v.at/DAY))).size<14)return stats;
  const max=i===0?2:4;
  const offset=Math.max(-max,Math.min(max,train.reduce((sum,v)=>sum+v.error,0)/train.length));
  const before=mae(test),after=mae(test,offset);
  let improved=0;
  for(let d=split;d<=day;d+=DAY){
    const part=test.filter(v=>v.at>=d&&v.at<d+DAY);
    if(part.length>=12&&mae(part,offset)<mae(part))improved++;
  }
  stats.validation={before,after,improved,n:test.length};
  if(improved>=5&&before-after>=Math.max(before*.1,i===0?.2:.5))stats.offset=offset;
  return stats;
}
export async function save(store,site,record){
  const {day,model}=record;
  const old=await store.get(site.id,{type:'json'})??[];
  if(old.some(d=>d.day>day))return;
  const days=old.filter(d=>d.day>day-45*DAY&&d.day<day&&d.model===model);
  const prior=old.find(d=>d.day===day&&d.model===model);
  if(prior)record.rows.forEach((r,i)=>{
    const p=prior.rows[i];
    for(const k of ['forecast','ground','power'])r[k]=r[k].map((v,j)=>v??p[k][j]);
    r.imerg??=p.imerg;
  });
  days.push(record);
  const rows=days.flatMap(d=>d.rows),imerg={hit:0,miss:0,falseAlarm:0,dry:0};
  for(const r of rows){
    if(r.imerg===null||!Number.isFinite(r.forecast[2]))continue;
    const wet=r.forecast[2]>=.1;
    imerg[r.imerg?(wet?'hit':'miss'):(wet?'falseAlarm':'dry')]++;
  }
  const summary={...site,day,model,imerg,temp:metric(rows,day,0),wind:metric(rows,day,1)};
  await store.setJSON(site.id,days);
  // One scheduled writer, 20 minutes between stations.
  const index=await store.get('index',{type:'json'})??{};
  index[site.id]=summary;
  await store.setJSON('index',index);
  return summary;
}
