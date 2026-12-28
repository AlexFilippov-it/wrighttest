import type {BrowserApiObservation} from './browser-api-observations';
import type {ApiImportOperation} from './api-import/types';
import {discoveryReadOnlyRequest} from './smart-discovery-policy';
export function observationOperations(runId:string,observations:BrowserApiObservation[]):ApiImportOperation[] {
 return observations.map(item=>{
  const diagnostics:string[]=[];
  if(item.originKind==='DEPENDENCY')diagnostics.push('DEPENDENCY_READ_ONLY');
  if(item.path.includes('{value}'))diagnostics.push('PATH_VALUES_NOT_OBSERVED');
  if(item.queryUnsupported)diagnostics.push('QUERY_NAMES_UNSUPPORTED');
  if(!['GET','POST'].includes(item.method))diagnostics.push('METHOD_NOT_SUPPORTED');
  if(item.status===null)diagnostics.push('RESPONSE_UNAVAILABLE');
  if(item.method==='GET'&&(!discoveryReadOnlyRequest(item.origin+item.path,'GET')||/(?:^|\/)(?:login|auth)(?:\/|$)/i.test(item.path)))diagnostics.push('POTENTIAL_MUTATING_GET');
  const bodyVariable='OBSERVED_BODY_'+item.id.slice(4);
  const post=item.method==='POST';
  if(post&&!item.requestContentType)diagnostics.push('REQUEST_CONTENT_TYPE_UNKNOWN');
  const unsupported=diagnostics.length>0;
  if(post)diagnostics.push('BODY_NOT_COLLECTED');
  const queryCounts=new Map<string,number>(),queryOrdinals=new Map<string,number>();
  for(const field of item.queryNames)queryCounts.set(field.key,(queryCounts.get(field.key)??0)+1);
  const variables:ApiImportOperation['variables']=[];
  const queryParams=item.queryNames.map(field=>{
   const ordinal=(queryOrdinals.get(field.key)??0)+1;queryOrdinals.set(field.key,ordinal);
   const name='OBS_'+field.key.toUpperCase()+((queryCounts.get(field.key)??0)>1?'_'+ordinal:'');
   variables.push({name,secret:field.secret,reason:'QUERY_VALUE_NOT_OBSERVED'});
   return {key:field.key,value:'{{'+name+'}}',enabled:true,...(field.secret?{secret:true}:{})};
  });
  if(queryParams.length)diagnostics.push('QUERY_VALUES_NOT_OBSERVED');
  if(post)variables.push({name:bodyVariable,secret:true,reason:'REQUEST_BODY_NOT_OBSERVED'});
  return {
    id:item.id,name:'Observed '+item.method+' '+item.path,method:item.method,url:item.origin+item.path,
    status:unsupported?'UNSUPPORTED':variables.length?'NEEDS_CONFIGURATION':'READY',
    headers:post&&item.requestContentType?[{key:'Content-Type',value:item.requestContentType,enabled:true}]:[],queryParams,body:post?{type:'text',value:'{{'+bodyVariable+'}}'}:{type:'none'},auth:{type:'none'},
    variables,
    declaredResponses:[],observedStatus:item.status,sourceRunId:runId,sourceObservationId:item.id,diagnostics
  };
 });
}
