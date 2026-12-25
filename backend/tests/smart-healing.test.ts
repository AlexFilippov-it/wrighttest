import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import type {Test} from '@prisma/client';
import type {Step} from '../src/types/step';
import {encodeSmartLocator} from '../src/utils/smart-locator';
import {collectSmartHealingBaseline,collectSmartHealingObservation,healingAnchors,healingPrefixSafe,healingClickSafe,parseSmartHealingObservation} from '../src/services/smart-healing';
import {resolveLocator} from '../src/utils/locator';
import {repairEligible,failedStepFacts,applyLocatorPatch,checkRevision,repairVersion,diagnosticsDigest,buildModelDiagnosticContext,validateDiagnosticHypothesis,type DiagnosticRun} from '../src/services/ai-workspace-diagnostics';
import {encryptRunVariablesSnapshot} from '../src/services/project-variable-crypto';
const old=encodeSmartLocator({target:{kind:'testId',value:'old-price'}}),replacement=encodeSmartLocator({target:{kind:'testId',value:'new-price'}}),anchor=encodeSmartLocator({target:{kind:'role',role:'button',name:'Показать цену'}});const step:Step={action:'click',selector:old,elementText:'Показать цену',elementTag:'smart-role:button'};
const origin='https://fixture.test';const steps:Step[]=[{action:'goto',value:origin+'/heal'},step,{action:'assertText',selector:'#status',expected:'1280 ₽'}];const now=Date.now();const scope={projectId:'project',environmentId:'environment',checkId:'check',stepIndex:1,scopeRevision:4,isolationRevision:7};
const prev={...scope,runId:'previous'},source={...scope,runId:'failed'};
const observed={version:2,source:'LIVE_ISOLATED_FAILED_STEP',provenance:source,selector:old,anchor,snapshotId:'70c79549-0cc8-4378-80bf-7b6f58987bfd',observedAt:now-1000,oldCount:0,scopeRevision:4,candidates:[{id:'candidate-1',selector:replacement,kind:'smart',evidence:'EXACT_PREVIOUS_SEMANTIC_ANCHOR_CURRENT_UNIQUE'}]};
const check={id:'check',projectId:'project',environmentId:'environment',name:'Healing',url:origin+'/heal',device:null,steps,testData:[],useProjectAuthentication:false,createdAt:new Date(now-30000),updatedAt:new Date(now-30000)} as Test;
const snap=encryptRunVariablesSnapshot({projectVariables:{},environmentVariables:{},testDataVariables:{},secretNames:[]});const runBase={testId:'check',runMode:'NORMAL',environmentId:'environment',stepsSnapshot:{steps,groups:[]},error:null,dataCaseIndex:null,dataCaseName:null,variablesSnapshot:snap};
const passed={...runBase,id:'previous',status:'PASSED',startedAt:new Date(now-10000),stepResults:[{index:1,status:'passed',smartHealingBaseline:{version:2,source:'LIVE_ISOLATED_BEFORE_STEP',provenance:prev,selector:old,anchor,observedAt:now-9500}}]} as DiagnosticRun;
const failed={...runBase,id:'failed',status:'FAILED',startedAt:new Date(now-2000),stepResults:[{index:1,status:'failed',error:'Smart locator is missing or ambiguous. Rediscover before editing the Check.',locatorRepairObservation:observed}]} as DiagnosticRun;
test('V2 repair requires same exact Check/input/env/scope/isolated provenance and recent failed snapshot plus successful semantic baseline',()=>{
 const facts=failedStepFacts(failed)!;assert.equal(facts.errorCode,'SELECTOR_MISSING');assert.equal(repairEligible(check,failed,passed,4,facts,7,now),true);
 assert.equal(repairEligible(check,failed,passed,4,facts,8,now),false);assert.equal(repairEligible(check,failed,passed,5,facts,7,now),false);assert.equal(repairEligible(check,failed,passed,4,facts,7,now+16*60_000),false);
 assert.equal(repairEligible(check,failed,{...passed,stepResults:[{index:1,status:'passed'}]},4,facts,7,now),false);
 assert.equal(repairEligible(check,failed,passed,4,{...facts,healing:{...facts.healing!,provenance:{...source,runId:'foreign'}}},7,now),false);
 const context=buildModelDiagnosticContext(facts,true,false,0,true);const payload=JSON.stringify(context);assert(!payload.includes('old-price'));assert(!payload.includes('new-price'));assert(!payload.includes('Показать цену'));assert(payload.includes('candidate-1'));
 assert.equal(validateDiagnosticHypothesis({category:'LOCATOR_CHANGE',confidence:'HIGH',explanation:'Repair',proposedCandidateId:'candidate-2'},context,'en').proposedCandidateId,null);
 const changed=applyLocatorPatch(steps,1,old,replacement);assert.deepEqual(changed,[steps[0],{...step,selector:replacement},steps[2]]);assert.deepEqual(applyLocatorPatch(changed,1,replacement,old),steps);
 assert.throws(()=>applyLocatorPatch(steps,1,old,encodeSmartLocator({scope:{kind:'container',tag:'article',text:'Other'},target:{kind:'testId',value:'new-price'}})));
 const row={id:'repair',checkId:'check',projectId:'project',environmentId:'environment',actorId:'owner',sourceRunId:'failed',stepIndex:1,before:old,after:replacement,beforeVersion:checkRevision(check),appliedVersion:null,status:'PROPOSED',scopeRevision:4,expiresAt:new Date(now+10000),evidenceDigest:diagnosticsDigest(observed)};assert.notEqual(repairVersion(row),repairVersion({...row,evidenceDigest:'0'.repeat(64)}));
 assert.equal(parseSmartHealingObservation({...observed,extra:'raw page'}),null);
});
test('V2 safe prefix excludes known mutating GET, terminal controls, SQL and stale arbitrary TestID metadata',()=>{
 assert(healingPrefixSafe(steps,1,check.url));assert(!healingPrefixSafe([{action:'goto',value:origin+'/cart-add/item?add-to-cart=1'},step],1,check.url));assert(!healingPrefixSafe([{action:'click',selector:'#add-to-cart'},step],1,check.url));assert(!healingPrefixSafe([{action:'executeSql'} as Step,step],1,check.url));assert.deepEqual(healingAnchors({action:'click',selector:old}),[]);
});
test('real Chrome passive observation: exact unique semantic candidate, no action/requests during collect; ambiguous/deleted/forged metadata rejected',async()=>{
 const browser=await chromium.launch({executablePath:process.env.WT_SMART_CHROMIUM??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});try{const page=await browser.newPage();let requests=0;let html='';await page.route(origin+'/**',async route=>{requests++;await route.fulfill({contentType:'text/html; charset=utf-8',body:html})});
 const show=async(body:string)=>{html=body;await page.goto(origin+'/heal');};
 await show('<button data-testid="old-price">Показать цену</button>');const b=await collectSmartHealingBaseline(page,step,prev);assert.equal(b?.anchor,anchor);assert.equal(await collectSmartHealingBaseline(page,{...step,elementText:'Посторонняя кнопка'},prev),undefined);
 await show('<button data-testid="new-price" onclick="fetch(\'/mutate\')">Показать цену</button>');const before=requests;const h=await collectSmartHealingObservation(page,step,source,origin);assert.equal(h?.candidates[0].selector,replacement);assert.equal(requests,before);assert.equal(h?.anchor,anchor);
 await show('<button data-testid="new-price-a">Показать цену</button><button data-testid="new-price-b">Показать цену</button>');assert.equal(await collectSmartHealingObservation(page,step,source,origin),undefined);
 await show('<button data-testid="unrelated">Другая кнопка</button>');assert.equal(await collectSmartHealingObservation(page,step,source,origin),undefined);
 await show('<button id="terminal">В корзину</button>');assert.equal(await healingClickSafe(page,{action:'click',selector:'#terminal'},resolveLocator),false);
 }finally{await browser.close()}
});
