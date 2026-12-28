import {parseDocument,visit,isMap,isScalar} from 'yaml';
import {OpBuilder,MAX_OPERATIONS,MAX_SOURCE_BYTES,inspect,record,list,str,method,safeName,opId,SENSITIVE,METHODS,validateHeaders,safeSourceLabel} from './common';
import {invalid} from './types';
import type {ApiImportAuth,ApiImportField,ApiImportOperation,ApiImportResponse} from './types';
import {validateJsonSchemaContract} from '../json-schema-contract';
const DOC_KEYS=new Set(['title','description','examples','example','default','externalDocs','deprecated','xml']);
function parse(source:string){
 if(Buffer.byteLength(source)>MAX_SOURCE_BYTES)invalid('IMPORT_SIZE_LIMIT');let value:unknown;
 try{
  const doc=parseDocument(source,{schema:'core',uniqueKeys:true,strict:true,merge:false,customTags:[]});
  if(doc.errors.length||doc.warnings.length)invalid('OPENAPI_INVALID_YAML');
  visit(doc,{Alias(){invalid('OPENAPI_YAML_ALIAS_UNSUPPORTED');},Map(_key,node){if(isMap(node)&&node.tag&&node.tag!=='tag:yaml.org,2002:map')invalid('OPENAPI_YAML_TAG_UNSUPPORTED');for(const pair of node.items)if(isScalar(pair.key)&&pair.key.value==='<<')invalid('OPENAPI_YAML_MERGE_UNSUPPORTED');},Scalar(_key,node){if(node.tag)invalid('OPENAPI_YAML_TAG_UNSUPPORTED');},Seq(_key,node){if(node.tag)invalid('OPENAPI_YAML_TAG_UNSUPPORTED');}});
  value=doc.toJS({maxAliasCount:0});
 }catch(e){if(e instanceof Error&&e.name==='Error'&&'statusCode' in e)throw e;invalid('OPENAPI_INVALID_YAML');}
 inspect(value);return record(value);
}
function rejectRemote(value:unknown){if(!value||typeof value!=='object')return;for(const [k,v] of Object.entries(value)){if(k==='$ref'&&(typeof v!=='string'||!v.startsWith('#/')))invalid('OPENAPI_EXTERNAL_REF_UNSUPPORTED');rejectRemote(v);}}
function pointer(root:Record<string,unknown>,ref:string):unknown{
 if(!ref.startsWith('#/')||ref.length>512)invalid('OPENAPI_EXTERNAL_REF_UNSUPPORTED');let node:unknown=root;
 for(const raw of ref.slice(2).split('/')){let key:string;try{key=decodeURIComponent(raw).replace(/~1/g,'/').replace(/~0/g,'~');}catch{invalid('OPENAPI_INVALID_REF');}if(['__proto__','constructor','prototype'].includes(key!))invalid('OPENAPI_INVALID_REF');const r=record(node);if(!Object.hasOwn(r,key!))invalid('OPENAPI_REF_NOT_FOUND');node=r[key!];}
 return node;
}
function deref(root:Record<string,unknown>,value:unknown,chain:string[]=[]):Record<string,unknown>{
 const r=record(value);if(!Object.hasOwn(r,'$ref'))return r;const ref=str(r.$ref);if(chain.includes(ref)||chain.length>=16)invalid('OPENAPI_REF_CYCLE_OR_LIMIT');
 // Sibling constraints must not silently disappear.
 if(Object.keys(r).some(k=>!['$ref','summary','description'].includes(k)))invalid('OPENAPI_REF_SIBLINGS_UNSUPPORTED');return deref(root,pointer(root,ref),[...chain,ref]);
}
function contract(root:Record<string,unknown>,value:unknown,is30:boolean,chain:string[]=[],budget={n:0},sensitive=false):Record<string,unknown>{
 if(++budget.n>3000||chain.length>16||!value||typeof value!=='object'||Array.isArray(value))invalid('OPENAPI_SCHEMA_COMPLEXITY_OR_TYPE');
 const r=record(value);if(Object.hasOwn(r,'$ref')){
  const ref=str(r.$ref);if(chain.includes(ref)||Object.keys(r).some(k=>!['$ref','description','summary'].includes(k)))invalid('OPENAPI_SCHEMA_REF_UNSUPPORTED');
  return contract(root,pointer(root,ref),is30,[...chain,ref],budget,sensitive);
 }
 const out:Record<string,unknown>={};
 for(const [k,v] of Object.entries(r)){
  if(DOC_KEYS.has(k))continue;
  if(k==='nullable'&&is30){if(v===true){if(typeof r.type!=='string')invalid('OPENAPI_NULLABLE_TYPE_REQUIRED');out.type=[r.type,'null'];}else if(v!==false)invalid('OPENAPI_NULLABLE_INVALID');continue;}
  if(is30&&k==='type'&&r.nullable===true){continue;}
  if(is30&&(k==='exclusiveMinimum'||k==='exclusiveMaximum')&&typeof v==='boolean'){
   if(v){const alt=k==='exclusiveMinimum'?'minimum':'maximum';if(typeof r[alt]!=='number')invalid('OPENAPI_EXCLUSIVE_BOUND_INVALID');out[k]=r[alt];}continue;
  }
  if(is30&&k==='minimum'&&r.exclusiveMinimum===true||is30&&k==='maximum'&&r.exclusiveMaximum===true)continue;
  if(['properties','patternProperties','$defs','definitions','dependentSchemas'].includes(k)){
   if(k==='patternProperties')invalid('OPENAPI_SCHEMA_PATTERN_PROPERTIES_UNSUPPORTED');
   out[k]=Object.fromEntries(Object.entries(record(v)).map(([name,schema])=>[name,contract(root,schema,is30,chain,budget,sensitive||SENSITIVE.test(name))]));
  }else if(['items','additionalProperties','not','if','then','else','contains','propertyNames','unevaluatedProperties'].includes(k)&&typeof v==='object'&&v!==null)out[k]=contract(root,v,is30,chain,budget,sensitive);
  else if(['allOf','anyOf','oneOf','prefixItems'].includes(k))out[k]=list(v).map(s=>contract(root,s,is30,chain,budget,sensitive));
  else if(k==='pattern'&&sensitive)invalid('OPENAPI_SENSITIVE_SCHEMA_LITERAL');
  else if(['enum','const'].includes(k)&&(sensitive||/\b(?:sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/.test(JSON.stringify(v))))invalid('OPENAPI_SENSITIVE_SCHEMA_LITERAL');
  else {if(typeof v==='string'&&/\b(?:sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/.test(v))invalid('OPENAPI_SENSITIVE_SCHEMA_LITERAL');out[k]=v;}
 }
 return out;
}
function requestAuth(root:Record<string,unknown>,raw:unknown,b:OpBuilder):ApiImportAuth|undefined{
 if(raw===undefined||Array.isArray(raw)&&raw.length===0)return {type:'none'};
 const options=list(raw);if(options.length!==1){b.issue('OPENAPI_SECURITY_ALTERNATIVES_UNSUPPORTED');return;}
 const names=Object.keys(record(options[0]));if(!names.length)return {type:'none'};
 if(names.length!==1){b.issue('OPENAPI_SECURITY_COMBINATION_UNSUPPORTED');return;}
 const scheme=deref(root,record(record(root.components).securitySchemes)[names[0]]),type=str(scheme.type),s=str(scheme.scheme).toLowerCase();
 if(type==='http'&&s==='bearer')return {type:'bearer',token:b.ref('BEARER_TOKEN',true,'CREDENTIAL')};
 if(type==='http'&&s==='basic')return {type:'basic',username:b.ref('BASIC_USERNAME',true,'CREDENTIAL'),password:b.ref('BASIC_PASSWORD',true,'CREDENTIAL')};
 if(type==='apiKey'&&scheme.in==='header'&&typeof scheme.name==='string'&&scheme.name.length<=256&&!/[\r\n]/.test(scheme.name))return {type:'apiKey',apiKeyName:scheme.name,apiKeyValue:b.ref(scheme.name,true,'CREDENTIAL'),apiKeyLocation:'header'};
 if(type==='apiKey'&&scheme.in==='query'&&typeof scheme.name==='string'){b.issue('OPENAPI_QUERY_API_KEY_REQUIRES_MANUAL_CONFIGURATION');return;}
 b.issue('OPENAPI_AUTH_UNSUPPORTED');return;
}
export function parseOpenApi(source:string):ApiImportOperation[]{
 const root=parse(source);rejectRemote(root);const v=str(root.openapi),is30=/^3\.0\.\d+$/.test(v);if(!is30&&!/^3\.1\.\d+$/.test(v))invalid('OPENAPI_3X_REQUIRED');
 const out:ApiImportOperation[]=[];let totalSchemas=0;
 for(const [path,pathRaw] of Object.entries(record(root.paths))){
  if(!path.startsWith('/')||/[?#\r\n\x00]/.test(path)||path.length>2048||path.split('/').some(s=>s==='.'||s==='..'))invalid('OPENAPI_PATH_INVALID');const p=deref(root,pathRaw);
  for(const [methodKey,raw] of Object.entries(p)){
   if(!(METHODS as readonly string[]).includes(methodKey.toUpperCase()))continue;
   if(out.length>=MAX_OPERATIONS)invalid('IMPORT_OPERATION_LIMIT');const op=record(raw),ix=out.length,b=new OpBuilder(opId(ix)),m=method(methodKey);
   const servers=list(op.servers??p.servers??root.servers),server=record(servers[0]);let base=str(server.url);let relativePrefix='';
   if(servers.length===1&&base.startsWith('/')&&!base.startsWith('//')&&!/[{}?#]/.test(base))relativePrefix=base.replace(/\/$/,'');
   if(servers.length!==1||!base||!/^https?:\/\//i.test(base)||/[{}?#]/.test(base)){base=b.ref('BASE_URL',false,'OPENAPI_SERVER_SELECTION')+relativePrefix;b.issue('OPENAPI_SELECT_ENVIRONMENT_BASE_URL',false);}
   const params=new Map<string,Record<string,unknown>>();
   for(const rawParam of [...list(p.parameters),...list(op.parameters)]){const param=deref(root,rawParam);params.set(str(param.in)+'/'+str(param.name),param);}
   let targetPath=path;const queryParams:ApiImportField[]=[],headers:ApiImportField[]=[];
   for(const param of params.values()){
    const name=str(param.name),loc=str(param.in),required=param.required===true||loc==='path';
    if(!name||name.length>256||param.content||param.style&&!['form','simple'].includes(str(param.style))||param.explode===false&&record(param.schema).type==='array'){b.issue('OPENAPI_PARAMETER_SERIALIZATION_UNSUPPORTED');continue;}
    if(!required){b.issue('OPENAPI_OPTIONAL_PARAMETERS_NOT_IMPORTED',false);continue;}
    if(['array','object'].includes(str(record(param.schema).type))){b.issue('OPENAPI_COMPLEX_PARAMETER_UNSUPPORTED');continue;}
    const ref=b.ref(name,SENSITIVE.test(name),'OPENAPI_PARAMETER');
    if(loc==='path'){if(!targetPath.includes('{'+name+'}'))b.issue('OPENAPI_PATH_PARAMETER_MISMATCH');targetPath=targetPath.split('{'+name+'}').join(ref);}
    else if(loc==='query')queryParams.push(b.field(name,ref));else if(loc==='header')headers.push(b.field(name,ref));else b.issue('OPENAPI_PARAMETER_LOCATION_UNSUPPORTED');
   }
   if(/[{}]/.test(targetPath.replace(/\{\{[A-Z][A-Z0-9_]*\}\}/g,'')))b.issue('OPENAPI_UNRESOLVED_PATH_PARAMETER');
   const safePath=b.path(targetPath);const safeRelativePrefix=b.path(relativePrefix);if(relativePrefix)base=b.ref('BASE_URL',false,'OPENAPI_SERVER_SELECTION')+safeRelativePrefix;
   const u=b.url(base.replace(/\/$/,'')+safePath);u.queryParams.push(...queryParams);
   const auth=requestAuth(root,op.security??root.security,b);
   let body;const req=deref(root,op.requestBody);if(Object.keys(req).length){
    const media=record(req.content);const jsonMedia=Object.entries(media).filter(([key])=>/^application\/(?:[^;]+\+)?json$/.test(key));const json=jsonMedia.length===1?jsonMedia[0]:undefined;if(jsonMedia.length>1)b.issue('OPENAPI_REQUEST_MEDIA_AMBIGUOUS');
    if(json){const content=record(json[1]);const schema=deref(root,content.schema);const example=content.example;
     // Do not infer request bodies from single observed/sample values; use variable placeholders for required data.
     if(schema.type==='object'&&schema.properties&&Array.isArray(schema.required)){
      const val=Object.fromEntries(list(schema.required).map(n=>{const key=str(n);if(!key||!Object.hasOwn(record(schema.properties),key)){b.issue('OPENAPI_REQUEST_SCHEMA_UNSUPPORTED');return [key,null];}return [key,b.ref(key,SENSITIVE.test(key),'OPENAPI_REQUEST_BODY_FIELD')];}));body={type:'json' as const,value:JSON.stringify(val)};
     }else if(example&&typeof example==='object'&&!Array.isArray(example)){b.issue('OPENAPI_EXAMPLE_REQUIRES_MANUAL_DATA',false);body={type:'json' as const,value:JSON.stringify(Object.fromEntries(Object.keys(record(example)).map(key=>[key,b.ref(key,SENSITIVE.test(key),'OPENAPI_REQUEST_BODY_FIELD')])))};}
     else {b.issue('OPENAPI_REQUEST_BODY_REQUIRES_MANUAL_CONFIGURATION');}
     headers.push(b.field('Content-Type',json[0]));
    }else if(req.required===true)b.issue('OPENAPI_REQUEST_MEDIA_UNSUPPORTED');else b.issue('OPENAPI_OPTIONAL_BODY_NOT_IMPORTED',false);
   }
   const declaredResponses:ApiImportResponse[]=[];
   for(const [code,responseRaw] of Object.entries(record(op.responses))){
    if(declaredResponses.length>=20){b.issue('OPENAPI_RESPONSE_LIMIT');break;}
    const status=/^[1-5]\d\d$/.test(code)?Number(code):null,response=deref(root,responseRaw),media=record(response.content);
    const jsonMedia=Object.entries(media).filter(([key])=>/^application\/(?:[^;]+\+)?json$/.test(key));const json=jsonMedia.length===1?jsonMedia[0]:undefined;
    const r:ApiImportResponse={status,supported:status!==null,diagnostics:status===null?['OPENAPI_RESPONSE_STATUS_NOT_EXACT']:[],...(json?{contentType:json[0]}:{})};
    if(jsonMedia.length>1){r.supported=false;r.diagnostics.push('OPENAPI_RESPONSE_MEDIA_AMBIGUOUS');}
    if(json&&record(json[1]).schema!==undefined){try{if(++totalSchemas>100)invalid('OPENAPI_RESPONSE_SCHEMA_LIMIT');const schema=contract(root,record(json[1]).schema,is30);const dialect=is30?'draft-07':'2020-12';validateJsonSchemaContract(schema,dialect);r.schema=schema;r.dialect=dialect;}catch{r.supported=false;r.diagnostics.push('OPENAPI_RESPONSE_SCHEMA_UNSUPPORTED');}}
    declaredResponses.push(r);
   }
   if(!declaredResponses.length)b.issue('OPENAPI_RESPONSES_REQUIRED');validateHeaders(b,headers,auth);
   const sourceOperationId=safeSourceLabel(str(op.operationId));const tags=list(op.tags).map(v=>safeSourceLabel(str(v))).filter((v):v is string=>Boolean(v)).slice(0,10);
   out.push(b.finish({name:safeName(m,u.url,ix),method:m,...u,headers,body,auth,declaredResponses,openApiPath:safeRelativePrefix+safePath,...(sourceOperationId?{sourceOperationId}:{}),...(tags.length?{tags}:{})}));
  }
 }
 if(!out.length)invalid('OPENAPI_NO_OPERATIONS');return out;
}
