import {createHash} from 'node:crypto';
import {z} from 'zod';
import {normalizeBrowserIsolationOrigin} from './browser-isolation-settings';
import {discoveryReadOnlyRequest} from './smart-discovery-policy';

const identity=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const name=(max:number)=>z.string().trim().min(1).max(max).refine(value=>!/[\u0000-\u001f\u007f]/.test(value));
const baseUrl=z.string().max(1024).url().refine(value=>{try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}}).optional();
const browserUrl=z.string().max(1024).url().refine(value=>{try{const u=new URL(value);return !u.username&&!u.password&&!u.search&&!u.hash&&discoveryReadOnlyRequest(u.href,'GET')&&normalizeBrowserIsolationOrigin(u.origin)===u.origin;}catch{return false;}});
const dependencies=z.array(z.string().max(512)).max(8).default([]);
export const bootstrapPreviewSchema=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('PROJECT_BROWSER'),projectName:name(100),environmentName:name(50),baseUrl:browserUrl,dependencyOrigins:dependencies,clientRequestId:identity}),
  z.strictObject({kind:z.literal('BROWSER_ACCESS'),projectId:identity,environmentName:name(50),baseUrl:browserUrl,dependencyOrigins:dependencies,clientRequestId:identity}),
  z.strictObject({kind:z.literal('PROJECT_ONLY'),projectName:name(100),clientRequestId:identity}),
  z.strictObject({kind:z.literal('PROJECT'),projectName:name(100),environmentName:name(50),clientRequestId:identity}),
  z.strictObject({kind:z.literal('ENVIRONMENT'),projectId:identity,environmentName:name(50),baseUrl,clientRequestId:identity}),
]);
export const bootstrapConfirmSchema=z.strictObject({planVersion:z.string().regex(/^[a-f0-9]{64}$/),confirmed:z.literal(true)});
export const bootstrapIntentId=identity;
export type BootstrapPreview=z.infer<typeof bootstrapPreviewSchema>;
type BootstrapPlan={id:string;actorId:string;requestKey:string;kind:string;projectId:string|null;projectName:string;environmentName:string;baseUrl?:string|null;browserApproval?:unknown;expiresAt:Date};
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
export function bootstrapPlanVersion(plan:BootstrapPlan){
  return createHash('sha256').update(JSON.stringify([
    'WORKSPACE_BOOTSTRAP_V1',plan.id,plan.actorId,plan.requestKey,plan.kind,plan.projectId,plan.projectName,
    plan.environmentName,plan.expiresAt.toISOString(),...(plan.baseUrl?[plan.baseUrl]:[]),
    // No implicit model, credentials, origins, configuration or execution.
    ...(plan.browserApproval?['explicit-owner-browser-v2',stable(plan.browserApproval)]:['empty-environment','security-off']), 'bind-human-session',
  ])).digest('hex');
}
export function sameBootstrapIntent(plan:BootstrapPlan,input:BootstrapPreview){
  return plan.kind===input.kind&&plan.environmentName===('environmentName'in input?input.environmentName:'')&&(plan.baseUrl??null)===('baseUrl'in input?input.baseUrl??null:null)&&
    (input.kind==='PROJECT'||input.kind==='PROJECT_ONLY'||input.kind==='PROJECT_BROWSER'?plan.projectId===null&&plan.projectName===input.projectName:plan.projectId===input.projectId)&&(!('dependencyOrigins'in input)||JSON.stringify((plan.browserApproval as {requestedDependencies?:string[]}|null)?.requestedDependencies??[])===JSON.stringify(input.dependencyOrigins.map(x=>normalizeBrowserIsolationOrigin(x))));
}
export function validBootstrapApproval(plan:BootstrapPlan&{planVersion:string;status:string},provided:string,now=new Date()){
  return plan.planVersion===provided&&bootstrapPlanVersion(plan)===provided&&
    (plan.status==='SUCCEEDED'||plan.status==='AWAITING_CONFIRMATION'&&plan.expiresAt>now);
}
