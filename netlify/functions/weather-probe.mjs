// Temporary: timing of the open files from a deploy preview. Remove before merging.
export default async function(request){
  if(process.env.CONTEXT==='production'||new URL(request.url).hostname==='sredna-skorost.netlify.app')return new Response(null,{status:404});
  const started=Date.now(),log=[],mark=(...a)=>log.push([Date.now()-started,...a].join(' '));
  mark('region',process.env.AWS_REGION,'memory',process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE,'node',process.version);
  const work=(async()=>{
    const {OmFileReader,OmHttpBackend,OmDataType}=await import('@openmeteo/file-reader');mark('module');
    const n=Math.min(285,Number(new URL(request.url).searchParams.get('n'))||20),hour=Math.floor(Date.now()/3600000),chunk=Math.floor(hour/504);
    const r=await OmFileReader.create(new OmHttpBackend({url:'https://openmeteo.s3.amazonaws.com/data/ecmwf_ifs/temperature_2m/chunk_'+chunk+'.om',eTagValidation:true,retries:1,timeoutMs:6000}));
    const dims=r.getDimensions();mark('open',dims,'chunks',r.getChunkDimensions(),'type',r.dataType());
    let done=0;
    await Promise.all(Array.from({length:n},(_,i)=>r.read({type:OmDataType.FloatArray,prefetch:false,ranges:[...(dims.length===3?[{start:0,end:1}]:[]),{start:1500000+i*2000,end:1500001+i*2000},{start:hour%504,end:hour%504+3}]}).then(d=>{done++;if(i<3)mark('value',Array.from(d,v=>v.toFixed(1)));})));
    mark('read',done);
  })().catch(e=>mark('ERROR',e.name,e.message,String(e.stack).split('\n').slice(1,4).join('|')));
  await Promise.race([work,new Promise(r=>setTimeout(()=>{mark('stopped at 8 s');r();},8000))]);
  return Response.json({log},{headers:{'Cache-Control':'no-store'}});
}
