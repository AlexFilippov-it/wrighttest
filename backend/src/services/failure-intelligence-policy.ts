import {createHash} from 'node:crypto';
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const values=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const int=(v:unknown,max=1_000_000_000)=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=max?v:undefined;
const enumValue=(v:unknown,list:readonly string[])=>typeof v==='string'&&list.includes(v)?v:undefined;
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
export const failureDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
export const failureSources=['MANUAL','AI','CI','SCHEDULE','UNKNOWN'] as const;
export const failureCategories=['APPLICATION','TEST','INFRASTRUCTURE','PERMISSION','UNKNOWN'] as const;
export const failureStates=['OPEN','ACKNOWLEDGED','RESOLVED'] as const;
export type FailureSource=typeof failureSources[number];
export type FailureCategory=typeof failureCategories[number];
export type FailureState=typeof failureStates[number];
export type RunVerdict='PASS'|'FAIL'|'ERROR'|'CANCELLED';
export function actualRunVerdict(r:{status:string;failureKind?:string|null;suiteRun?:{status:string}|null;cancelled?:boolean}):RunVerdict|null{
 if(r.status!=='PASSED'&&r.status!=='FAILED')return null;
 if(r.cancelled||r.suiteRun?.status==='CANCELLED')return 'CANCELLED';
 return r.status==='PASSED'?'PASS':r.failureKind==='ASSERTION'?'FAIL':'ERROR';
}
const actions=['goto','click','fill','press','keyboardPress','selectOption','assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount','waitForSelector','executeSql','assertDatabaseResult','generateData','captureValue','httpRequest','sharedBlockRef','compareScreenshot','accessibilityAudit','uploadFile','downloadAssert'] as const;
const browserAssertions=['assertVisible','assertHidden','assertText','assertValue','assertURL','assertTitle','assertChecked','assertCount'] as const;
const httpAssertions=['statusEquals','statusIn','responseTimeLessThan','headerExists','headerEquals','headerContains','jsonPathExists','jsonPathEquals','jsonPathContains','jsonPathType','jsonArrayLength','textContains','textEquals','jsonSchema','jsonSchemaValid'] as const;
const sqlAssertions=['rowCountEquals','rowCountGreaterThan','empty','notEmpty','columnEquals','columnContains','columnNotNull','affectedRowsEquals'] as const;
const knownCodes=['A11Y_SCAN_ERROR','A11Y_SCOPE_DENIED','A11Y_VIOLATION','QUALITY_SCOPE_REQUIRED','QUALITY_SCOPE_DENIED','QUALITY_PROTECTED_RUNTIME_REQUIRED','VISUAL_MISMATCH','VISUAL_BASELINE_REQUIRED','VISUAL_PROFILE_MISMATCH','BASELINE_REQUIRED','FILE_ASSERTION','FILE_PROTECTED_UNSUPPORTED','FILE_SCOPE_DENIED','FILE_UPLOAD_APPROVAL_REQUIRED','FILE_UPLOAD_CONFIRMATION_REQUIRED','FILE_FIXTURE_UNAVAILABLE','FILE_DOWNLOAD_TIMEOUT','FILE_DOWNLOAD_LIMIT_OR_HEADERS','FILE_UNSAFE_FILENAME','FILE_RUNTIME_UNAVAILABLE','HTTP_SECURITY','HTTP_TIMEOUT','HTTP_NETWORK','HTTP_CONFIGURATION'] as const;
// Trusted local catalog identifiers, not a regex over arbitrary observed labels.
import axe from 'axe-core';
const axeRuleIds=new Set(axe.getRules().map(r=>r.ruleId));
export type FailureClassification={stepIndex:number|null;code:string;category:FailureCategory;confidence:'HYPOTHESIS'|'UNKNOWN';facts:Record<string,unknown>;signature:Record<string,unknown>;known:boolean};
export function classifyFailure(stepResults:unknown,verdict:RunVerdict):FailureClassification{
 const step=values(stepResults).map(object).find(s=>s.status==='failed');
 const action=enumValue(step?.action,actions);const stepIndex=int(step?.index,199)??null;
 const facts:Record<string,unknown>={...(action?{action}:{}),outcome:verdict};const signature:Record<string,unknown>={...facts};
 let code='UNKNOWN_FAILURE',category:FailureCategory='UNKNOWN',known=false;
 if(verdict==='FAIL'&&step&&action){
  if(action==='accessibilityAudit'){
   const a=object(step.accessibility);const rules=values(a.violations).map(object).filter(r=>typeof r.id==='string'&&axeRuleIds.has(r.id)&&enumValue(r.impact,['minor','moderate','serious','critical'])).map(r=>({id:r.id as string,impact:r.impact as string,count:int(r.count,6000)??0})).sort((a,b)=>a.id.localeCompare(b.id));
   if(a.verdict==='FAIL'&&a.code==='A11Y_VIOLATION'&&rules.length&&rules.length<=200){code='A11Y_VIOLATION';category='APPLICATION';known=true;facts.rules=rules;signature.rules=rules.map(({id,impact})=>({id,impact}));}
  }else if(action==='compareScreenshot'){
   const v=object(step.visual);if(v.status==='FAIL'&&typeof v.baselineVersionId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v.baselineVersionId)){code='VISUAL_MISMATCH';category='APPLICATION';known=true;facts.baselineVersionId=v.baselineVersionId;signature.baselineVersionId=v.baselineVersionId;const diff=int(v.diffPixels);if(diff!==undefined)facts.diffPixels=diff;const total=int(v.totalPixels);if(total!==undefined)facts.totalPixels=total;}
  }else if(action==='httpRequest'){
   const h=object(step.http);const assertions=values(h.assertions).map(object).flatMap((a,index)=>{const type=enumValue(a.type,httpAssertions);return type&&a.passed===false&&index<100?[{type,index}]:[]});const status=int(h.status,599);
   if(assertions.length){code='HTTP_ASSERTION';category='APPLICATION';known=true;facts.assertions=assertions;signature.assertions=assertions;if(status!==undefined&&status>=100){facts.httpStatus=status;signature.httpStatus=status;}}
  }else if(action==='assertDatabaseResult'||action==='executeSql'){
   const a=object(object(step.database).assertion),type=enumValue(a.type,sqlAssertions);if(type&&a.passed===false){code='SQL_ASSERTION';category='APPLICATION';known=true;facts.assertionKind=type;signature.assertionKind=type;}
  }else if(action==='downloadAssert'){
   const f=object(step.file);if(f.verdict==='FAIL'&&f.code==='FILE_ASSERTION'){code='FILE_ASSERTION';category='APPLICATION';known=true;for(const k of ['filenameMatched','hashMatched'])if(typeof f[k]==='boolean'){facts[k]=f[k];signature[k]=f[k];}}
  }else if(browserAssertions.includes(action as typeof browserAssertions[number])){code='BROWSER_ASSERTION';category='UNKNOWN';known=true;facts.assertionKind=action;signature.assertionKind=action;}
 }else if(verdict==='ERROR'&&step){
  const typed=enumValue(object(step.accessibility).code,knownCodes)??enumValue(object(step.visual).code,knownCodes)??enumValue(object(step.file).code,knownCodes)??enumValue(step.error,knownCodes);
  if(typed){code=typed;known=true;category=/SCOPE|SECURITY|APPROVAL|PROTECTED|CONFIGURATION|BASELINE|FIXTURE/.test(typed)?'PERMISSION':'INFRASTRUCTURE';}
 }
 return {stepIndex,code,category,confidence:category==='UNKNOWN'?'UNKNOWN':'HYPOTHESIS',facts,signature,known:known&&stepIndex!==null};
}
export function fingerprintFailure(input:{projectId:string;environmentId:string|null;checkId:string;comparisonKey:string|null;runId:string;classification:FailureClassification}){
 const c=input.classification;return failureDigest({v:1,projectId:input.projectId,environmentId:input.environmentId,checkId:input.checkId,comparisonKey:input.comparisonKey,stepIndex:c.stepIndex,code:c.code,signature:c.signature,...(!input.comparisonKey||!c.known?{unknownRunId:input.runId}:{})});
}
export type FlakeAttempt={runId:string;outcome:'PASS'|'FAIL';finishedAt:Date|string};
export function potentialFlake(attempts:FlakeAttempt[],excludedCount=0){
 const sample=attempts.slice(0,20).reverse();let switches=0;for(let i=1;i<sample.length;i++)if(sample[i].outcome!==sample[i-1].outcome)switches++;
 const passCount=sample.filter(x=>x.outcome==='PASS').length,failCount=sample.length-passCount;
 return {potentiallyFlaky:sample.length>=4&&passCount>0&&failCount>0&&switches>=2,attempts:sample,passCount,failCount,switches,excludedCount,windowDays:30,maxAttempts:20};
}
