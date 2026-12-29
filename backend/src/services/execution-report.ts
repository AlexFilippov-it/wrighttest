
import { createHash } from 'node:crypto';
import type { ExecutionInvocation, TestRun, Prisma } from '@prisma/client';
import {safeWorkspaceText} from './ai-workspace-policy';
import {sanitizeRunDiagnostic} from '../utils/run-output-privacy';
import { requireProjectRole } from '../utils/project-access';
import prisma from '../prisma';
const terminal = new Set(['PASSED','FAILED','CANCELLED']);
const stepTypes=new Set(['goto','click','fill','press','keyboardPress','selectOption','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','waitForSelector','executeSql','assertDatabaseResult','generateData','captureValue','httpRequest','sharedBlockRef','compareScreenshot','accessibilityAudit','uploadFile','downloadAssert']);
type Verdict='PASS'|'FAIL'|'ERROR'|'PENDING';
type ResultStatus='passed'|'failed'|'broken'|'skipped';
type SafeStep={name:string;status:ResultStatus;durationMs:number;start?:number;stop?:number;quality?:Record<string,unknown>};
type SafeCheck={id:string;runId:string|null;order:number;dataCaseIndex:number|null;name:string;status:ResultStatus;failureKind?:string;start:number|null;stop:number|null;durationMs:number;steps:SafeStep[]};
const numeric=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.trunc(v):0;
const sha=(v:string)=>createHash('sha256').update(v).digest('hex');
const obj=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const code=(v:unknown)=>typeof v==='string'&&/^(?:VISUAL_|VIZ_|BASELINE_|A11Y_|FILE_)[A-Z0-9_]{1,60}$/.test(v)?v:null;
function qualityFacts(step:Record<string,unknown>):Record<string,unknown>|undefined{
 const vis=obj(step.visual),a11y=obj(step.accessibility),file=obj(step.file);
 if(vis)return {kind:'visual',code:code(vis.code),...(typeof vis.baselineVersionId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(vis.baselineVersionId)?{baselineVersionId:vis.baselineVersionId}:{}),status:['PASS','FAIL','ERROR','BASELINE_REQUIRED'].includes(String(vis.status))?vis.status:'ERROR',diffPixels:numeric(vis.diffPixels),totalPixels:numeric(vis.totalPixels),...(typeof vis.diffRatio==='number'&&Number.isFinite(vis.diffRatio)&&vis.diffRatio>=0&&vis.diffRatio<=1?{diffRatio:vis.diffRatio}:{}),imageEvidence:'RESTRICTED'};
 if(a11y){const safeRules=(items:unknown)=>Array.isArray(items)?items.slice(0,100).flatMap(item=>{const x=obj(item);return x&&typeof x.id==='string'&&/^[a-z0-9-]{1,64}$/.test(x.id)?[{id:x.id,count:numeric(x.count),impact:['minor','moderate','serious','critical'].includes(String(x.impact))?x.impact:null}]:[]}):[];return {kind:'accessibility',code:code(a11y.code),blockingViolationCount:numeric(a11y.blockingViolationCount),violations:safeRules(a11y.violations),incomplete:safeRules(a11y.incomplete)};}
 if(file)return {kind:file.kind==='UPLOAD'?'upload':'download',code:code(file.code),sizeBytes:numeric(file.sizeBytes),...(typeof file.filenameMatched==='boolean'?{filenameMatched:file.filenameMatched}:{}),...(typeof file.hashMatched==='boolean'?{hashMatched:file.hashMatched}:{}),mime:'NOT_VERIFIED'};
 return undefined;
}
function qualityMessage(steps:SafeStep[],status:ResultStatus){const failed=steps.find(s=>s.status!=='passed'&&s.quality);return failed?.quality?`${statusMessage(status)} ${JSON.stringify(failed.quality).slice(0,2000)}`:statusMessage(status);}

const isAssertion=(r:Pick<TestRun,'failureKind'|'stepResults'>)=>{
 if(r.failureKind==='ASSERTION')return true;
 if(r.failureKind)return false;
 return Array.isArray(r.stepResults)&&r.stepResults.some(x=>x&&typeof x==='object'&&!Array.isArray(x)&&(
   (x.http&&typeof x.http==='object'&&!Array.isArray(x.http)&&Array.isArray(x.http.assertions)&&x.http.assertions.some(a=>a&&typeof a==='object'&&!Array.isArray(a)&&a.passed===false))||
   (x.database&&typeof x.database==='object'&&!Array.isArray(x.database)&&x.database.assertion&&typeof x.database.assertion==='object'&&!Array.isArray(x.database.assertion)&&x.database.assertion.passed===false)));
};
function safeCheck(run:TestRun|undefined,testId:string,order:number,dataCaseIndex:number|null):SafeCheck {
 const label=(run as (TestRun & {test?:{name?:string}})|undefined)?.test?.name;
 const name=label&&safeWorkspaceText(label,100)&&sanitizeRunDiagnostic(label)===label&&!/@|(?:wt[msc]_|sk-)|\d{9,}/i.test(label)?label:'Check '+testId;
 if(!run)return {id:testId,runId:null,order,dataCaseIndex,name,status:'skipped',start:null,stop:null,durationMs:0,steps:[]};
 const steps:SafeStep[]=Array.isArray(run.stepResults)?run.stepResults.slice(0,200).flatMap((raw,index)=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw))return [];
   const step=raw as Record<string,unknown>, action=typeof step.action==='string'&&stepTypes.has(step.action)?step.action:'step';
   const status:ResultStatus=step.status==='passed'?'passed':step.status==='failed'&&isAssertion(run)?'failed':'broken';
   const quality=qualityFacts(step);return [{name:(index+1)+'. '+action,status,durationMs:numeric(step.durationMs),...(quality?{quality}:{}),...(typeof step.startedAt==='number'&&typeof step.finishedAt==='number'&&step.finishedAt>=step.startedAt?{start:step.startedAt,stop:step.finishedAt}:{})}];
 }):[];
 const full=run.status==='PASSED'&&run.finishedAt!==null&&run.totalSteps!==null&&run.totalSteps>0&&steps.length===run.totalSteps&&steps.every(s=>s.status==='passed');
 const status:ResultStatus=full?'passed':run.status==='FAILED'&&isAssertion(run)?'failed':run.status==='PENDING'?'skipped':'broken';
 return {id:testId,runId:run.id,order,dataCaseIndex:run.dataCaseIndex,name,status,
  ...(status==='failed'?{failureKind:'ASSERTION'}:status==='broken'?{failureKind:run.failureKind==='UNCERTAIN'?'UNCERTAIN':'INFRASTRUCTURE'}:{}),
  start:run.startedAt.getTime(),stop:run.finishedAt?.getTime()??null,durationMs:numeric(run.durationMs),steps};
}
export function parentVerdict(status:string,checks:SafeCheck[]):Verdict{
 if(!terminal.has(status))return 'PENDING';
 if(status==='PASSED'&&checks.length>0&&checks.every(c=>c.status==='passed'))return 'PASS';
 if(status==='FAILED'&&checks.some(c=>c.status==='failed')&&!checks.some(c=>c.status==='broken'))return 'FAIL';
 return 'ERROR';
}
function runUrl(path:string){
 const supplied=process.env.FRONTEND_URL;
 if(!supplied)return path;
 try{const u=new URL(supplied);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)return path;return new URL(path,u.origin).href;}catch{return path;}
}
type ReportIdentity=Pick<ExecutionInvocation,'id'|'kind'|'projectId'|'environmentId'|'targetId'|'createdAt'|'metadata'>;
export async function getExecutionSummary(inv:ExecutionInvocation){
 const suite=inv.kind==='suite'?await prisma.suiteRun.findUnique({where:{executionInvocationId:inv.id},include:{testRuns:{orderBy:{suiteOrder:'asc'},include:{test:{select:{projectId:true,name:true}}}}}}):null;
 const single=inv.kind==='check'?await prisma.testRun.findUnique({where:{executionInvocationId:inv.id},include:{test:{select:{projectId:true,name:true}}}}):null;
 if(suite&&(suite.projectId!==inv.projectId||suite.environmentId!==inv.environmentId||suite.suiteId!==inv.targetId||suite.testRuns.some(r=>r.environmentId!==inv.environmentId||r.test.projectId!==inv.projectId)))throw new Error('Invalid run binding.');
 if(single&&(single.test.projectId!==inv.projectId||single.environmentId!==inv.environmentId||single.testId!==inv.targetId))throw new Error('Invalid run binding.');
 const result=summarize(inv,suite,single);
 if(!inv.cancelledAt)return result;
 const checks=result.checks.every(c=>c.status==='passed')?[...result.checks,{id:'cancelled-gate',runId:null,order:result.checks.length,dataCaseIndex:null,name:'Execution cancelled',status:'broken' as const,failureKind:'CANCELLED',start:null,stop:null,durationMs:0,steps:[]}]:result.checks;
 return {...result,checks,counts:{total:checks.length,passed:checks.filter(c=>c.status==='passed').length,failed:checks.filter(c=>c.status==='failed').length,broken:checks.filter(c=>c.status==='broken').length,skipped:checks.filter(c=>c.status==='skipped').length},status:'CANCELLED',verdict:'ERROR' as const};
}
type SuiteReportRow=Prisma.SuiteRunGetPayload<{include:{testRuns:{include:{test:{select:{projectId:true,name:true}}}}}}> ;
type CheckReportRow=Prisma.TestRunGetPayload<{include:{test:{select:{projectId:true,name:true}}}}> ;
function summarize(inv:ReportIdentity,suite:SuiteReportRow|null,single:CheckReportRow|null){
 let checks:SafeCheck[]=[];
 if(suite){
  const cfg=suite.configSnapshot as {orderedTestIds?:string[];dataCaseIndexes?:Record<string,number>};
  const ids=Array.isArray(cfg.orderedTestIds)?cfg.orderedTestIds:[];checks=ids.map((testId,order)=>safeCheck(suite.testRuns.find(r=>r.suiteOrder===order&&r.testId===testId),testId,order,cfg.dataCaseIndexes?.[testId]??null));
 }else if(single)checks=[safeCheck(single,single.testId,0,single.dataCaseIndex)];
 const status=suite?.status??single?.status??'FAILED';
 if(terminal.has(status)&&!checks.length)checks=[{id:inv.targetId,runId:null,order:0,dataCaseIndex:null,name:'Unavailable native run',status:'broken',failureKind:'INFRASTRUCTURE',start:null,stop:null,durationMs:0,steps:[]}];
 const verdict=parentVerdict(status,checks);
 const native=suite?.id??single?.id??null;
 return {apiVersion:1,executionId:inv.id,projectId:inv.projectId,environmentId:inv.environmentId,kind:inv.kind,targetId:inv.targetId,runId:native,status,verdict,
  // This is caller-supplied metadata, not proof of the deployed version.
  ciMetadata:inv.metadata,buildIdentity:'CLIENT_METADATA',runUrl:native?runUrl(suite?'/projects/'+inv.projectId+'/suite-runs/'+native:'/runs/'+native):null,
  createdAt:inv.createdAt.toISOString(),startedAt:(suite?.startedAt??single?.startedAt)?.toISOString()??null,finishedAt:(suite?.finishedAt??single?.finishedAt)?.toISOString()??null,
  counts:{total:checks.length,passed:checks.filter(c=>c.status==='passed').length,failed:checks.filter(c=>c.status==='failed').length,broken:checks.filter(c=>c.status==='broken').length,skipped:checks.filter(c=>c.status==='skipped').length},
  checks,artifactPolicy:'Structured results only; raw screenshots, traces, DOM, credentials, bind values and responses are not included.'};
}
export async function getNativeSummary(kind:'suite'|'check',id:string,actor:string){
 const suite=kind==='suite'?await prisma.suiteRun.findUnique({where:{id},include:{testRuns:{orderBy:{suiteOrder:'asc'},include:{test:{select:{projectId:true,name:true}}}}}}):null;
 const single=kind==='check'?await prisma.testRun.findUnique({where:{id},include:{test:{select:{projectId:true,name:true}}}}):null;
 const projectId=suite?.projectId??single?.test.projectId;if(!projectId)throw Object.assign(new Error('Run not found'),{statusCode:404});
 await requireProjectRole(projectId,actor,['OWNER','EDITOR','VIEWER']);
 const environmentId=suite?.environmentId??single?.environmentId??null;
 if(environmentId&&!await prisma.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}}))throw Object.assign(new Error('Run not found'),{statusCode:404});
 if(suite?.testRuns.some(r=>r.test.projectId!==projectId||r.environmentId!==environmentId))throw Object.assign(new Error('Run not found'),{statusCode:404});
 const executionId=suite?.executionInvocationId??single?.executionInvocationId;
 if(executionId){const inv=await prisma.executionInvocation.findUnique({where:{id:executionId}});if(inv&&inv.projectId===projectId&&inv.environmentId===environmentId)return getExecutionSummary(inv);}
 return summarize({id:'native-'+id,kind,projectId,environmentId:environmentId??'default',targetId:suite?.suiteId??single?.testId??id,createdAt:suite?.createdAt??single!.startedAt,metadata:{source:suite?.executionSource??single?.executionSource??'NATIVE_RUN'}},suite,single);
}
export type ExecutionSummary=Awaited<ReturnType<typeof getExecutionSummary>>;
function xml(s:unknown){return String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));}
function uuid(identity:string){const h=sha(identity);return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);}
const statusMessage=(status:ResultStatus)=>status==='failed'?'A recorded assertion failed. Sensitive expected/actual values omitted.':status==='skipped'?'Required check did not start or complete.':'Execution incomplete or infrastructure error; raw diagnostics omitted.';
export function buildExecutionFiles(summary:ExecutionSummary){
 const files:Record<string,string>={'summary.json':JSON.stringify(summary,null,2)};
 const tests=summary.checks.length;
 const testcases=summary.checks.map(c=>{
   const name=xml(c.name+' [case '+(c.dataCaseIndex??'default')+', order '+c.order+']');
   const type=c.status==='failed'?'failure':c.status==='broken'?'error':c.status==='skipped'?'skipped':null;
   const body=type?'<'+type+' message="'+xml(qualityMessage(c.steps,c.status))+'"/>' :'';
   return '<testcase classname="'+xml(summary.projectId+'.'+summary.environmentId)+'" name="'+name+'" time="'+(c.durationMs/1000).toFixed(3)+'">'+body+'</testcase>';
 }).join('');
 const counts=summary.counts;
 files['junit.xml']='<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="WrightTest" tests="'+tests+'" failures="'+counts.failed+'" errors="'+counts.broken+'" skipped="'+counts.skipped+'" time="'+(summary.checks.reduce((n,c)=>n+c.durationMs,0)/1000).toFixed(3)+'"><properties><property name="runUrl" value="'+xml(summary.runUrl)+'"/><property name="environmentId" value="'+xml(summary.environmentId)+'"/></properties>'+testcases+'</testsuite></testsuites>';
 for(const c of summary.checks){
   const historyId=sha([summary.projectId,summary.environmentId,c.id,c.dataCaseIndex??'default',c.order].join(':'));
   const unique=uuid(summary.executionId+':'+c.order);
   const payload={uuid:unique,historyId,testCaseId:historyId,name:c.name,fullName:summary.projectId+'.'+summary.environmentId+'.'+c.id+'.'+(c.dataCaseIndex??'default')+'.'+c.order,status:c.status,stage:'finished',
     ...(c.status==='passed'?{}:{statusDetails:{message:qualityMessage(c.steps,c.status)}}),
     ...(c.start===null?{}:{start:c.start}),...(c.stop===null?{}:{stop:c.stop}),
     steps:c.steps.map(s=>({name:s.name,status:s.status,stage:'finished',...(s.start===undefined?{}:{start:s.start,stop:s.stop}),...(s.quality?{parameters:[{name:'quality',value:JSON.stringify(s.quality).slice(0,2000)}]}:{}),...(s.status==='passed'?{}:{statusDetails:{message:s.quality?`${statusMessage(s.status)} ${JSON.stringify(s.quality).slice(0,2000)}`:statusMessage(s.status)}})})),
     labels:[{name:'suite',value:'WrightTest '+summary.targetId},{name:'host',value:summary.environmentId},{name:'framework',value:'WrightTest'}],
     links:summary.runUrl?[{name:'WrightTest run',url:summary.runUrl,type:'custom'}]:[],
     parameters:[{name:'environment',value:summary.environmentId},{name:'case',value:String(c.dataCaseIndex??'default')}]};
   files['allure-results/'+unique+'-result.json']=JSON.stringify(payload,null,2);
 }
 return {apiVersion:1,verdict:summary.verdict,files};
}
