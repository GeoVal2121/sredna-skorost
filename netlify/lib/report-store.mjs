export async function execute(args){
  const url=process.env.REPORTS_SUPABASE_URL, key=process.env.REPORTS_SECRET_KEY;
  if(!url||!key||!key.startsWith('sb_secret_')||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url))throw Error('Reports unavailable');
  const response=await fetch(new URL('/rest/v1/rpc/road_reports',url),{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
    headers:{apikey:key,'Content-Type':'application/json'},
    body:JSON.stringify({x:null,y:null,category:null,direction:null,target:null,voter:null,source_key:null,...args})
  });
  if(!response.ok)throw Error('Report storage failed');
  return response.json();
}
