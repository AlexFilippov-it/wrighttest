import {z} from 'zod';
import {StepSchema} from '../schemas/test.schema';
import {WorkspaceError,safeWorkspaceText} from './ai-workspace-policy';
import {genericOperationSchema,type GenericOperation} from './ai-workspace-generic-policy';

const scalar=z.union([z.string().max(2000),z.number().finite(),z.boolean(),z.null()]);
const nullable=z.string().max(2000).nullable();
const assertion=z.strictObject({type:z.enum(['statusEquals','responseTimeLessThan','headerExists','headerEquals','headerContains','jsonPathExists','jsonPathEquals','jsonPathContains','jsonPathType','jsonArrayLength','textContains','textEquals']),path:nullable,name:nullable,expected:scalar,expectedType:z.enum(['string','number','boolean','object','array','null']).nullable()});
const http=z.strictObject({method:z.enum(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']),url:z.string().min(1).max(1024),bodyJson:z.string().max(20000).nullable(),assertions:z.array(assertion).min(1).max(30),captures:z.array(z.strictObject({path:z.string().min(1).max(256),saveAs:z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/)})).max(12)});
const sql=z.strictObject({connectionId:z.string().max(200),query:z.string().min(1).max(4000),parameters:z.array(z.strictObject({name:z.string().min(1).max(100),value:scalar})).max(20),assertionType:z.enum(['rowCountEquals','rowCountGreaterThan','columnEquals','columnContains','columnNotNull','empty','notEmpty']),expected:nullable,column:nullable,rowIndex:z.number().int().min(0).nullable()});
export const apiSqlAuthoringSchema=z.strictObject({name:z.string().max(200),run:z.boolean(),passive:z.boolean(),http:http.nullable(),sql:sql.nullable(),question:nullable,explanation:z.string().min(1).max(500)});

export function singleApiSqlIntent(prompt:string){
 // Explicit new API / SQL Check with one method/URL or named SELECT.
 if(!/^(?:создай|подготовь|составь|create|prepare|build)\s/iu.test(prompt)||/(?:объедин[\p{L}]*|собер[\p{L}]*|suite|набор[\p{L}]*)/iu.test(prompt)&&!/(?:не\s+запускай\s+до\s+объединения\s+в\s+набор|пока\s+без\s+запуска)/iu.test(prompt))return null;
 const http=/^(?:создай|подготовь|составь|create|prepare|build)\s+(?:нов[\p{L}]*\s+|отдельн[\p{L}]*\s+|new\s+|separate\s+)*(?:api|http)[-\s]?(?:проверк[\p{L}]*|тест[\p{L}]*|check|test)/iu.test(prompt);
 const sql=/^(?:создай|подготовь|составь|create|prepare|build)\s+(?:нов[\p{L}]*\s+|отдельн[\p{L}]*\s+|new\s+|separate\s+)*(?:sql|mysql)[-\s]?(?:проверк[\p{L}]*|тест[\p{L}]*|check|test)/iu.test(prompt);
 return http&&!sql?'HTTP':sql&&!http?'SQL':null;
}
export function compileApiSqlAuthoring(raw:z.infer<typeof apiSqlAuthoringSchema>,kind:'HTTP'|'SQL',request:string,connections:readonly {id:string;name:string}[]):{operation:GenericOperation,explanation:string}{
 const explanation=safeWorkspaceText(raw.explanation,500);if(!explanation)throw new WorkspaceError(400,'INVALID_RESPONSE');
 if(raw.question){if(raw.http||raw.sql)throw new WorkspaceError(400,'INVALID_RESPONSE');return {operation:genericOperationSchema.parse({kind:'CLARIFY',question:raw.question}),explanation};}
 if(!safeWorkspaceText(raw.name,200)||Boolean(raw.http)===Boolean(raw.sql)||Boolean(raw.http)!==(kind==='HTTP'))throw new WorkspaceError(400,'INVALID_RESPONSE');
 try{
  const explicitNoRun=/(?:без\s+запуск[\p{L}]*|не\s+(?:запуска[\p{L}]*|выполня[\p{L}]*|запусти|выполни)|no\s+run|do\s+not\s+(?:run|execute))/iu.test(request);
  if(raw.run&&explicitNoRun||!raw.run&&raw.passive)throw Error();
  let step;
  if(raw.http){
   const h=raw.http;
   if(!request.includes(h.url)||!new RegExp('\\b'+h.method+'\\b','i').test(request))throw Error();
   const assertions=h.assertions.map(a=>{
    const v:Record<string,unknown>={type:a.type};if(a.path!==null)v.path=a.path;if(a.name!==null)v.name=a.name;if(a.expected!==null)v.expected=a.expected;if(a.expectedType!==null)v.expectedType=a.expectedType;
    const required:Record<string,string[]>={statusEquals:['expected'],responseTimeLessThan:['expected'],headerExists:['name'],headerEquals:['name','expected'],headerContains:['name','expected'],jsonPathExists:['path'],jsonPathEquals:['path','expected'],jsonPathContains:['path','expected'],jsonPathType:['path','expectedType'],jsonArrayLength:['path','expected'],textContains:['expected'],textEquals:['expected']};
    if(required[a.type].length!==Object.keys(v).length-1||!required[a.type].every(f=>f in v))throw Error();return v;
   });
   step=StepSchema.parse({action:'httpRequest',http:{method:h.method,url:h.url,body:h.bodyJson===null?{type:'none'}:{type:'json',value:h.bodyJson},followRedirects:false,auth:{type:'none'},assertions,capture:h.captures.map(c=>({source:'jsonPath',path:c.path,saveAs:c.saveAs}))}});
  }else{
   const q=raw.sql!;
   const selected=connections.filter(c=>c.id===q.connectionId||c.name===q.connectionId&&request.includes(c.name));
   if(selected.length!==1||new Set(q.parameters.map(p=>p.name)).size!==q.parameters.length)throw Error();
   step=StepSchema.parse({action:'assertDatabaseResult',databaseConnectionId:selected[0].id,sql:q.query.trim().replace(/;$/, ""),parameters:Object.fromEntries(q.parameters.map(p=>[p.name,p.value])),assertion:{type:q.assertionType,...(q.expected===null?{}:{expected:q.expected}),...(q.column===null?{}:{column:q.column}),...(q.rowIndex===null?{}:{rowIndex:q.rowIndex})}});
  }
  return {operation:genericOperationSchema.parse({kind:'CREATE_CHECK',name:raw.name,url:'about:blank',steps:[step],run:raw.run,passive:raw.passive}),explanation};
 }catch{throw new WorkspaceError(400,'INVALID_RESPONSE');}
}

/** A name-exact already-created Suite rerun is a routine deterministic command.
 * Do not substitute check IDs or infer ambiguous names. Extra work uses the AI planner. */
export function localExistingSuiteRun(prompt:string,suites:readonly {id:string;name:string}[]):GenericOperation|null{
 const m=/^(?:запусти|выполни|run|execute)\s+(?:один раз\s+|once\s+)?(?:уже созданный\s+|существующий\s+|existing\s+)?(?:suite|набор)\s+[«"']([^»"'\n]{1,200})[»"'](?:\s+(?:один раз|последовательно|once|sequentially))*\s*[.!]?(?:\s*Не создавай новых проверок или наборов[.!]?)?(?:\s*Покажи результат(?: всех(?:\s+[\p{L}]+)?\s+проверок)?[.!]?)?$/iu.exec(prompt.trim());
 if(!m){
   // A precise, explicitly identified synthetic execution command does not
   // need a second model call. The native binder still validates every
   // mutation against method/path, exact grant, and confirmation.
   const exact=/^(?:run|execute)\s+(?:existing\s+)?suite\s+[«"'']([^»"'\n]{1,200})[»"']\s+with\s+suite\s+id\s+([A-Za-z0-9_-]{1,128})\s+on\s+the\s+authorized\s+isolated\s+synthetic\s+staging\s+environment\.\s+i\s+explicitly\s+approve\s+exactly\s+one\s+(?:POST|PUT|PATCH|DELETE)\s+\/[A-Za-z0-9_./-]{0,1023}\.\s+do\s+not\s+retry\s+or\s+repeat\s+writes\.\s+no\s+passive\s+analysis\s+now\.?$/iu.exec(prompt.trim());
   if(!exact)return null;
   const identified=suites.filter(s=>s.name===exact[1]&&s.id===exact[2]);
   return identified.length===1?{kind:'RUN_SUITE',suiteId:identified[0].id,passive:false}:null;
 }
 const matches=suites.filter(s=>s.name===m[1]);
 return matches.length===1?{kind:'RUN_SUITE',suiteId:matches[0].id,passive:false}:null;
}
