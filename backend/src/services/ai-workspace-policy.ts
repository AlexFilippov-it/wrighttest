
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {tool} from 'ai';
import { CreateTestSchema } from '../schemas/test.schema';
import {exactOrigin} from './security-scope';
import {normalizeObservedEndpoint} from './security-endpoints';
import {genericWorkflowSchema,genericPlanSchema} from './ai-workspace-generic-policy';

export class WorkspaceError extends Error {
  constructor(public readonly statusCode:number,public readonly code:string){super(code);}
}
export const workspaceActive=['PLANNING','AWAITING_CONFIRMATION','RUNNING','WAITING_RUN'] as const;
export const workspaceRunning=['PLANNING','RUNNING','WAITING_RUN'] as const;
export const workspaceId=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const workspaceLanguage=z.enum(['ru','en']);
const shopTime=z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const shopCheckoutInputSchema=z.strictObject({kind:z.literal('SHOP_CHECKOUT'),connectionId:workspaceId,dailyTime:shopTime,timezone:z.literal('Europe/Moscow')});
export const shopFollowupInputSchema=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('SHOP_RERUN'),sourceTaskId:workspaceId}),
  z.strictObject({kind:z.literal('SHOP_RESCHEDULE'),sourceTaskId:workspaceId,dailyTime:shopTime,timezone:z.literal('Europe/Moscow')})
]);
export const workspaceJobSchema=z.strictObject({
  prompt:z.string().trim().min(1).max(2000), targetUrl:z.string().min(1).max(1024).optional(),
  expectedStatus:z.number().int().min(100).max(599).optional(),
  language:workspaceLanguage,providerId:workspaceId,providerRevision:z.number().int().positive(),
  confirmedContext:z.boolean(),rememberContext:z.boolean().optional(),clientRequestId:workspaceId.optional(),
  workflow:z.union([shopCheckoutInputSchema,shopFollowupInputSchema,z.lazy(()=>genericWorkflowSchema)]).optional(),
});
const sensitive=/\b(?:wts_|wtm_|sk-)[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9_.-]{16,}|(?:password|passwd|secret|api[_-]?key|token|authorization|cookie)\s*[:=]\s*\S+/i;
export const safeWorkspaceText=(x:unknown,max:number):string|null=>{
  if(typeof x!=='string'||x.length>max||sensitive.test(x)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(x))return null;
  return x;
};
export function exactWorkspaceTarget(raw:string):string {
  try {
    exactOrigin(raw);
    const parsed=new URL(raw);
    // The first Workspace version intentionally does not handle credentials,
    // query strings, percent-encoded paths, URL templates, opaque tokens, or fragments.
    if(parsed.username||parsed.password||/[?#%{}\\]/.test(raw)||parsed.search||parsed.hash||/\/(?:\.|\.\.)(?:\/|$)/.test(raw))throw Error();
    if(!/^\/(?:[A-Za-z0-9_.-]{1,64}\/)*[A-Za-z0-9_.-]{0,64}$/.test(parsed.pathname)||
       parsed.pathname.split('/').filter(Boolean).length>20||
       parsed.pathname.split('/').some(s=>s.length>24&&/^[A-Za-z0-9_-]+$/.test(s)))throw Error();
    if(/(?:password|passwd|secret|token|api[-_]?key|credential|authorization|cookie)/i.test(parsed.pathname))throw Error();
    if(parsed.href.length>1024)throw Error();
    return parsed.href;
  } catch {throw new WorkspaceError(400,'INVALID_TARGET');}
}
export function normalizeWorkspaceTask(input:z.infer<typeof workspaceJobSchema>) {
  const prompt=safeWorkspaceText(input.prompt,2000);
  if(!prompt)throw new WorkspaceError(400,'INVALID_PROMPT');
  const found=[...prompt.matchAll(/https?:\/\/[^\s<>"'«»]+/g)].map(m=>m[0].replace(/[.,;!)]+$/,''));
  const targets=[...new Set(found)];
  const intent=prompt.replace(/https?:\/\/[^\s<>"'«»]+/g,' ');
  // This version supports only explicit ordinary page/HTTP availability tasks.
  // Never reinterpret another action (write, scan, SQL, shell) as a GET.
  if(!/(провер|доступн|HTTP|статус|check|availability|status|response|ответ)/i.test(intent)||
    /\b(?:POST|PUT|PATCH|DELETE|SQL|pentest|scan|exploit|bruteforce|shell|curl|command|browser|order|checkout|cart|suite|schedule|payment)\b|(?:пентест|сканировани|брутфорс|взлом|выполни\s+команд|браузер|заказ|корзин|оформлен|расписани|оплат)/i.test(intent))
    throw new WorkspaceError(400,'UNSUPPORTED_TASK');
  if(targets.length>1)throw new WorkspaceError(400,'INVALID_TARGET');
  const raw=input.targetUrl??targets[0];
  if(!raw)throw new WorkspaceError(400,'TARGET_REQUIRED');
  const targetUrl=exactWorkspaceTarget(raw);
  if(targets.length&&exactWorkspaceTarget(targets[0])!==targetUrl)throw new WorkspaceError(400,'INVALID_TARGET');
  // If the natural-language prompt explicitly names HTTP status, honor it.
  const mentioned=[...new Set([...prompt.matchAll(/\bHTTP\s*([1-5]\d\d)\b/gi)].map(x=>Number(x[1])))];
  if(mentioned.length>1||mentioned.length&&input.expectedStatus!==undefined&&mentioned[0]!==input.expectedStatus)throw new WorkspaceError(400,'INVALID_STATUS');
  const expectedStatus=input.expectedStatus??mentioned[0]??200;
  return {prompt,targetUrl,expectedStatus};
}
export function workspaceStep(url:string,expectedStatus:number,timeoutMs:number) {
  return {action:'httpRequest' as const,http:{method:'GET' as const,url,followRedirects:false,
    auth:{type:'none' as const},assertions:[{type:'statusEquals' as const,expected:expectedStatus}],
    timeoutMs,headers:[],queryParams:[],capture:[],body:{type:'none' as const}}};
}
export function workspaceCheckInput(projectId:string,environmentId:string,targetUrl:string,expectedStatus:number,timeoutMs:number) {
  const value=CreateTestSchema.parse({name:'AI Workspace HTTP Check',url:targetUrl,
    steps:[workspaceStep(targetUrl,expectedStatus,timeoutMs)],testData:[],environmentId,useProjectAuthentication:false});
  return {...value,projectId,environmentId};
}
// Canonicalize the exact JSON representation written to Prisma. In
// particular Date values must be ISO strings, not empty enumerable objects;
// undefined object fields disappear and undefined array slots are null.
const stable=(value:unknown):unknown=>value instanceof Date?value.toJSON():Array.isArray(value)?Array.from(value,v=>v===undefined?null:stable(v)):
  value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,stable(v)])):value;
const equal=(a:unknown,b:unknown)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
export function exactWorkspaceCheck(check:{projectId:string;environmentId:string|null;url:string;steps:unknown;testData:unknown;useProjectAuthentication:boolean},
  projectId:string,environmentId:string,targetUrl:string,status:number,timeoutMs:number) {
  return check.projectId===projectId&&check.environmentId===environmentId&&check.url===targetUrl&&!check.useProjectAuthentication&&
    equal(check.testData,[])&&equal(check.steps,[workspaceStep(targetUrl,status,timeoutMs)]);
}
export const workspaceHttpPlanSchema=z.strictObject({targetUrl:z.string().max(1024),expectedStatus:z.number().int().min(100).max(599),
  checkId:workspaceId.nullable(),timeoutMs:z.number().int().min(100).max(30000),
  steps:z.array(z.strictObject({kind:z.enum(['CREATE_CHECK','USE_CHECK','RUN_CHECK','PASSIVE_ANALYSIS','REPORT']),title:z.string().max(100)})).length(4),
  explanation:z.string().max(500),
});
const shopCommon={connectionId:workspaceId,connectionRevision:z.string(),dailyTime:shopTime,timezone:z.literal('Europe/Moscow'),productName:z.literal('Лампа Тест'),price:z.literal(3200)};
const shopLineage={sourceTaskId:workspaceId,sourcePlanVersion:z.string().regex(/^[a-f0-9]{64}$/),suiteId:workspaceId,checkIds:z.array(workspaceId).length(4),scheduleId:workspaceId.nullable(),previousScheduleTaskId:workspaceId.nullable(),previousCron:z.string().nullable()};
export const workspaceShopPlanSchema=z.strictObject({
  targetUrl:z.string().max(1024),expectedStatus:z.literal(200),checkId:z.null(),timeoutMs:z.number().int().min(100).max(30000),
  explanation:z.string().max(500), workflow:z.discriminatedUnion('kind',[
    z.strictObject({kind:z.literal('SHOP_CHECKOUT'),...shopCommon}),
    z.strictObject({kind:z.literal('SHOP_RERUN'),...shopCommon,...shopLineage}),
    z.strictObject({kind:z.literal('SHOP_RESCHEDULE'),...shopCommon,...shopLineage,scheduleId:workspaceId,previousScheduleTaskId:workspaceId,previousCron:z.string()})
  ]),
  checks:z.array(z.strictObject({kind:z.enum(['BROWSER','HTTP_PRODUCT','HTTP_ORDER','SQL']),name:z.string(),assertions:z.array(z.string())})).length(4),
  steps:z.array(z.strictObject({kind:z.enum(['CREATE_BROWSER_CHECK','CREATE_HTTP_CHECKS','CREATE_SQL_CHECK','CREATE_SUITE','RUN_SUITE','PASSIVE_ANALYSIS','CREATE_SCHEDULE','UPDATE_SCHEDULE','REPORT']),title:z.string()})).min(2).max(8)
});
export const workspacePlanSchema=z.union([workspaceHttpPlanSchema,workspaceShopPlanSchema,z.lazy(()=>genericPlanSchema)]);
export type WorkspacePlan=z.infer<typeof workspacePlanSchema>;
export type WorkspaceShopPlan=z.infer<typeof workspaceShopPlanSchema>;
export const isShopPlan=(plan:WorkspacePlan):plan is WorkspaceShopPlan=>'workflow' in plan;
// Store the same representation that is approved and hashed, with a second
// schema check after JSON normalization. Details are server-derived; this is
// not a mechanism to accept client/model-supplied arbitrary details.
export function workspacePlanJson<T extends WorkspacePlan>(plan:T):T {
  return workspacePlanSchema.parse(JSON.parse(JSON.stringify(stable(plan)))) as T;
}
export const workspacePlanVersion=(id:string,revision:number,providerId:string,providerRevision:number,plan:WorkspacePlan)=>
  createHash('sha256').update(JSON.stringify(stable({id,revision,providerId,providerRevision,plan}))).digest('hex');
export function makeWorkspacePlan(targetUrl:string,expectedStatus:number,timeoutMs:number,checkId:string|null,language:'ru'|'en',explanation:string):WorkspacePlan {
  return workspaceHttpPlanSchema.parse({targetUrl,expectedStatus,timeoutMs,checkId,explanation,
    steps:[
      {kind:checkId?'USE_CHECK':'CREATE_CHECK',title:language==='ru'?(checkId?'Использовать существующую проверку':'Создать обычную HTTP-проверку'):(checkId?'Use existing Check':'Create ordinary HTTP Check')},
      {kind:'RUN_CHECK',title:language==='ru'?'Запустить согласованную проверку':'Run the approved Check'},
      {kind:'PASSIVE_ANALYSIS',title:language==='ru'?'Проанализировать сохранённое наблюдение':'Analyze the stored observation'},
      {kind:'REPORT',title:language==='ru'?'Подготовить отчёт':'Prepare report'},
    ]});
}
export function safeTargetLabel(targetUrl:string){
  const u=new URL(targetUrl);
  return normalizeObservedEndpoint({origin:u.origin,method:'GET',path:u.pathname},[]);
}
// Typed descriptions only. These SDK tools have no execute callback and are
// never exposed to an autonomous model loop; orchestration requires a signed
// in human-approved immutable plan and server-side authorization.
const namespace=z.strictObject({projectId:workspaceId,environmentId:workspaceId});
export const workspaceOperationRegistry={
  project:tool({description:'Read the approved project summary',inputSchema:namespace}),
  environments:tool({description:'Read permitted environments',inputSchema:z.strictObject({projectId:workspaceId})}),
  checks:tool({description:'Read projected ordinary Checks',inputSchema:namespace}),
  prepareCheck:tool({description:'Prepare one ordinary GET check and expected HTTP status',inputSchema:namespace.extend({url:z.string().url(),expectedStatus:z.number().int().min(100).max(599)})}),
  createCheck:tool({description:'Create only the approved ordinary Check',inputSchema:namespace.extend({planVersion:z.string().length(64)})}),
  runCheck:tool({description:'Run only the approved Check',inputSchema:namespace.extend({checkId:workspaceId,planVersion:z.string().length(64)})}),
  runResult:tool({description:'Read safe result of the approved ordinary run',inputSchema:namespace.extend({runId:workspaceId})}),
  endpoints:tool({description:'Read scoped endpoint catalog',inputSchema:namespace}),
  rules:tool({description:'Read passive rule catalog',inputSchema:namespace}),
  passiveAnalysis:tool({description:'Analyze only already stored observation for the approved run',inputSchema:namespace.extend({runId:workspaceId,planVersion:z.string().length(64)})}),
  findings:tool({description:'Read safe applicable results and findings',inputSchema:namespace.extend({runId:workspaceId})}),
};
