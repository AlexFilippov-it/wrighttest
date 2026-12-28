import {OpBuilder,MAX_OPERATIONS,contentType,method,safeName,opId,list,record,str,parseJson,SENSITIVE,varName,validateHeaders} from './common';
import type {ApiImportAuth,ApiImportField,ApiImportOperation} from './types';
import {invalid} from './types';
type Var={alias:string;secret:boolean;value?:string};type Scope=Map<string,Var>;
function scoped(parent:Scope,raw:unknown,scope:string):Scope{
 const result=new Map(parent);
 for(const row of list(raw)){
  const r=record(row),name=str(r.key||r.id);if(!name||r.disabled===true)continue;
  const secret=SENSITIVE.test(name)||r.type==='secret';
  // Scoped references do not retain literal collection/credential values.
  const alias=varName(scope==='ROOT'?name:`${scope}_${name}`);
  result.set(name,{alias,secret});
 }
 return result;
}
function substitute(value:string,scope:Scope,b:OpBuilder){return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(_,name:string)=>{
 if(name.startsWith('$')){b.issue('POSTMAN_DYNAMIC_VARIABLE');return b.ref('DYNAMIC',true,'DYNAMIC_VARIABLE');}
 const found=scope.get(name);return b.ref(found?.alias??name,found?.secret??SENSITIVE.test(name),found?'POSTMAN_SCOPED_VARIABLE':'POSTMAN_UNBOUND_VARIABLE');
});}
function authOf(value:unknown,b:OpBuilder,scope:Scope):ApiImportAuth|undefined{
 const r=record(value),kind=str(r.type);if(!kind||kind==='inherit')return;
 if(kind==='noauth')return {type:'none'};
 const args=new Map(list(r[kind]).map(v=>{const x=record(v);return [str(x.key),str(x.value)] as const;}));
 const cred=(key:string,name:string)=>{const raw=args.get(key)??'',m=raw.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);const found=m&&scope.get(m[1]);return b.ref(found?found.alias:m?m[1]:name,true,'CREDENTIAL');};
 if(kind==='bearer')return {type:'bearer',token:cred('token','BEARER_TOKEN')};
 if(kind==='basic')return {type:'basic',username:cred('username','BASIC_USERNAME'),password:cred('password','BASIC_PASSWORD')};
 if(kind==='apikey'){
  const key=args.get('key')??'';if(args.get('in')!=='header'||!key||key.includes('{{')||key.length>256||/[\r\n]/.test(key)){b.issue('POSTMAN_API_KEY_LOCATION_UNSUPPORTED');return;}
  return {type:'apiKey',apiKeyName:key,apiKeyValue:cred('value','API_KEY'),apiKeyLocation:'header'};
 }
 b.issue('POSTMAN_AUTH_UNSUPPORTED');return;
}
export function parsePostman(source:string):ApiImportOperation[]{
 const root=record(parseJson(source));const schema=str(record(root.info).schema);
 if(!/^https?:\/\/schema\.getpostman\.com\/json\/collection\/v2\.1\.0\/collection\.json$/.test(schema)&&!/^https?:\/\/schema\.postman\.com\/collection\/v2\.1\.0(?:\/collection\.json)?\/?$/.test(schema))invalid('POSTMAN_V21_REQUIRED');
 const out:ApiImportOperation[]=[];
 const walk=(items:unknown,scope:Scope,auth:unknown,scripts:boolean,depth:number,scopePath:string)=>{
  if(depth>12)invalid('POSTMAN_FOLDER_DEPTH');
  for(const [idx,raw] of list(items).entries()){
   const item=record(raw),path=scopePath+'_'+(idx+1),local=scoped(scope,item.variable,'S'+path),script=scripts||list(item.event).some(e=>Boolean(record(e).script));
   const inherited=item.auth!==undefined&&item.auth!==null?item.auth:auth;
   if(Array.isArray(item.item)){walk(item.item,local,inherited,script,depth+1,path);continue;}
   if(out.length>=MAX_OPERATIONS)invalid('IMPORT_OPERATION_LIMIT');
   const request=record(item.request),index=out.length,b=new OpBuilder(opId(index));
   if(script||list(request.event).length)b.issue('POSTMAN_SCRIPTS_NOT_EXECUTED');
   if(!Object.keys(request).length){b.issue('POSTMAN_REQUEST_UNSUPPORTED');out.push(b.finish({name:'Unsupported request '+(index+1),method:'GET',url:'{{BASE_URL}}'}));continue;}
   const rqScope=scoped(local,request.variable,'R'+path);
   const subst=(v:unknown)=>substitute(str(v),rqScope,b);
   let m;try{m=method(request.method);}catch{m='GET' as const;b.issue('POSTMAN_METHOD_UNSUPPORTED');}
   const urlObj=record(request.url);let rawUrl=typeof request.url==='string'?request.url:str(urlObj.raw);
   if(!rawUrl&&Object.keys(urlObj).length){const protocol=str(urlObj.protocol)||'https';const host=list(urlObj.host).map(str).join('.');const pathParts=list(urlObj.path).map(str);rawUrl=protocol+'://'+host+(urlObj.port?':'+str(urlObj.port):'')+'/'+pathParts.join('/');}
   // Structured query is authoritative (disabled rows omitted; repeats preserved).
   if(Array.isArray(urlObj.query))rawUrl=rawUrl.split('?')[0];
   for(const v of list(urlObj.variable)){
    const n=str(record(v).key);if(!n||!/^[A-Za-z0-9_-]+$/.test(n))continue;
    rawUrl=rawUrl.replace(new RegExp(':'+n+'(?=/|$|\\?)','g'),b.ref('PATH_'+n,false,'PATH_PARAMETER'));
   }
   const u=b.url(subst(rawUrl));
   if(Array.isArray(urlObj.query))for(const raw of urlObj.query){const p=record(raw);if(p.disabled===true)continue;u.queryParams.push(b.field(str(p.key),subst(p.value)));}
   const headers:ApiImportField[]=[];for(const raw of list(request.header)){const h=record(raw);if(h.disabled===true)continue;const key=str(h.key);headers.push(b.field(key,subst(h.value),!/^(?:accept|content-type|accept-language|cache-control|pragma|user-agent)$/i.test(key)));}
   const reqAuth=request.auth!==undefined&&request.auth!==null?request.auth:inherited;
   const a=authOf(reqAuth,b,rqScope);const body=record(request.body);let nativeBody;
   if(body.mode==='raw'){
    const lang=str(record(record(body.options).raw).language),ct=contentType(headers),value=subst(body.raw);
    // Untyped raw strings remain a separate secret variable. No arbitrary script or body is stored.
    if(lang==='json'||/application\/(?:[^;]+\+)?json\b/.test(ct))nativeBody=b.body(value,'json');
    else nativeBody=b.body(value,'text');
   }else if(body.mode==='urlencoded')nativeBody={type:'form-urlencoded' as const,fields:list(body.urlencoded).flatMap(raw=>{const x=record(raw);if(x.disabled===true)return [];if(x.type==='file'){b.issue('POSTMAN_FILE_BODY_UNSUPPORTED');return []; }return [b.field(str(x.key),subst(x.value))];})};
   else if(body.mode)b.issue('POSTMAN_BODY_MODE_UNSUPPORTED');
   validateHeaders(b,headers,a);if(u.queryParams.length>100||headers.length>100)b.issue('FIELD_LIMIT');
   out.push(b.finish({name:safeName(m,u.url,index),method:m,...u,headers,body:nativeBody,auth:a}));
  }
 };
 walk(root.item,scoped(new Map(),root.variable,'ROOT'),root.auth,list(root.event).some(e=>Boolean(record(e).script)),0,'');
 if(!out.length)invalid('POSTMAN_NO_REQUESTS');return out;
}
