import {execute} from '../lib/report-store.mjs';
export const config={schedule:'*/15 * * * *'};
export default async function(request,context){
  if(context.deploy?.published&&context.deploy.context==='production'&&process.env.REPORTS_SECRET_KEY)await execute({action:'cleanup'});
}
