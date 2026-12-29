import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileQualityAuthoring,qualityAuthoringIntent,qualityResultBrief,requestedQualityActions,requiresOrdinaryQuality,validateQualityAuthoredSteps,type QualityInventory} from '../src/services/ai-workspace-quality';
import {applyInteractiveEdits} from '../src/services/ai-workspace-interactive-policy';
import {genericOperationSchema} from '../src/services/ai-workspace-generic-policy';
import type {Step} from '../src/types/step';
const sha='a'.repeat(64);
const inventory:QualityInventory={fixtures:[{id:'asset-known',name:'specification.txt',mediaType:'text/plain',sizeBytes:89,sha256:sha}],baselines:[],capabilities:{compareScreenshot:'ORDINARY_HUMAN_ONLY',accessibilityAudit:'AUTHORIZED_BROWSER',uploadFile:'ORDINARY_HUMAN_ONLY',downloadAssert:'ORDINARY_HUMAN_ONLY'}};
const createPrompt='Create a browser check that opens https://fixture.example/product, verifies the heading #heading with text Sample lamp, compares #product-details against a visual baseline masking #product-timestamp and runs an accessibility audit in #product-details, save without running.';
const visual:Step={action:'compareScreenshot',selector:'#product-details',visual:{scope:'element',masks:['#product-timestamp'],maxDiffRatio:0,pixelThreshold:0.1}};
const audit:Step={action:'accessibilityAudit',selector:'#product-details',accessibility:{tags:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'],blockingImpacts:['serious','critical']}};
const create=()=>genericOperationSchema.parse({kind:'CREATE_DRAFT',name:'Product quality',url:'https://fixture.example/product',steps:[{action:'goto',value:'https://fixture.example/product'},{action:'assertText',selector:'#heading',expected:'Sample lamp'},visual,audit]});
test('quality intent is narrow and handles RU/EN, deterministic visual ID and protected capability',()=>{
 assert(qualityAuthoringIntent(createPrompt));assert(qualityAuthoringIntent('Добавь шаг: проверка доступности элемента #details'));assert(!qualityAuthoringIntent('How does accessibility audit work?'));assert(!qualityAuthoringIntent('Run the saved visual check'));
 assert.deepEqual(requestedQualityActions(createPrompt),['compareScreenshot','accessibilityAudit']);const first=compileQualityAuthoring(create(),createPrompt,inventory,'task-1'),second=compileQualityAuthoring(create(),createPrompt,inventory,'task-1');assert.deepEqual(first,second);assert(first.kind==='CREATE_DRAFT');assert.match(first.steps[2].stepInstanceId??'',/^visual-[a-f0-9]{32}$/);assert.equal(first.steps[2].visual?.baselineId,undefined);assert(requiresOrdinaryQuality(first.steps));assert(!requiresOrdinaryQuality([audit]));
});
test('reject guessed masks, automatic baseline, loosened thresholds, downgraded a11y',()=>{
 assert.throws(()=>validateQualityAuthoredSteps([{...visual,visual:{...visual.visual!,masks:['#guessed']}}],createPrompt,inventory));
 assert.throws(()=>validateQualityAuthoredSteps([{...visual,visual:{...visual.visual!,baselineId:'baseline-guessed'}}],createPrompt,inventory));
 assert.throws(()=>validateQualityAuthoredSteps([{...visual,visual:{...visual.visual!,maxDiffRatio:0.9}}],createPrompt,inventory));
 assert.throws(()=>validateQualityAuthoredSteps([{...audit,accessibility:{...audit.accessibility!,blockingImpacts:['critical']}}],createPrompt,inventory));
});
test('download insert validates immutable expected filename/hash and preserves all previous steps',()=>{
 const old=[{action:'goto',value:'https://fixture.example/product'} as Step,{action:'assertVisible',selector:'#product-details'} as Step];
 const d={action:'downloadAssert',selector:'role=button[name="Download specification"]',download:{filename:'specification.txt',sha256:sha}} as Step;
 const prompt='Insert a download verification after step 2: click Download specification and verify the expected fixture filename specification.txt and SHA-256.';
 const operation=genericOperationSchema.parse({kind:'EDIT_DRAFT',checkId:'check-existing',edits:[{kind:'INSERT',index:2,steps:[d]}]});
 const compiled=compileQualityAuthoring(operation,prompt,inventory,'task-2','check-existing');assert(compiled.kind==='EDIT_DRAFT');assert.deepEqual(applyInteractiveEdits(old,compiled,[prompt],true),[...old,d]);assert.deepEqual(old,[{action:'goto',value:'https://fixture.example/product'},{action:'assertVisible',selector:'#product-details'}]);
 const misindexed=genericOperationSchema.parse({kind:'EDIT_DRAFT',checkId:'check-existing',edits:[{kind:'INSERT',index:3,steps:[d]}]});const rebound=compileQualityAuthoring(misindexed,prompt,inventory,'task-2','check-existing');assert(rebound.kind==='EDIT_DRAFT'&&rebound.edits[0].kind==='INSERT');assert.equal(rebound.edits[0].index,2);
 assert.throws(()=>validateQualityAuthoredSteps([{...d,download:{...d.download!,sha256:'b'.repeat(64)}}],prompt,inventory));assert.throws(()=>compileQualityAuthoring(operation,prompt,inventory,'task-2','different-check'));
});
test('upload must reference a live in-scope fixture explicitly named by human; no raw host paths',()=>{
 const prompt='Create an upload check for input #specification-file using specification.txt with exact POST https://fixture.example/upload';
 const step={action:'uploadFile',selector:'#specification-file',upload:{assetId:'asset-known',mutationUrl:'https://fixture.example/upload'}} as Step;
 validateQualityAuthoredSteps([step],prompt,inventory);assert.throws(()=>validateQualityAuthoredSteps([{...step,upload:{assetId:'cross-project'}}],prompt,inventory));assert.throws(()=>validateQualityAuthoredSteps([{...step,upload:{assetId:'asset-known',mutationUrl:'https://other.example/upload'}}],prompt,inventory));
 assert.throws(()=>validateQualityAuthoredSteps([step],'Create an upload check #specification-file with unknown.txt',inventory));
});
test('reports expose only bounded metrics and enums to model, no raw image/DOM/path/secret',()=>{
 const raw={action:'compareScreenshot',visual:{status:'FAIL',diffPixels:12,diffRatio:0.4,totalPixels:30,imageEvidence:'RESTRICTED',profile:{selector:'token-SECRET'},actualFilename:'private.png'}};const brief=qualityResultBrief(raw);assert.deepEqual(brief,{visual:{status:'FAIL',diffPixels:12,diffRatio:0.4,totalPixels:30,imageEvidence:'RESTRICTED'}});
 const a=qualityResultBrief({action:'accessibilityAudit',accessibility:{verdict:'ERROR',blockingViolationCount:0,violations:[],passes:[{html:'SECRET'}],incomplete:[{paths:['SECRET']}],inapplicable:[]}});assert.deepEqual(a,{accessibility:{verdict:'ERROR',blockingViolationCount:0,violationRules:0,passes:1,incomplete:1,inapplicable:0}});
});
test('quality authoring permits exactly one human-described submit after an explicitly scoped synthetic upload',()=>{
 const request='Create a browser upload check opens https://fixture.example/upload, upload specification.txt in #file with POST https://fixture.example/upload, click #submit and assert visible text "Specification accepted".';
 const step={action:'uploadFile',selector:'#file',upload:{assetId:'asset-known',mutationUrl:'https://fixture.example/upload'}};
 const make=(steps:unknown[])=>genericOperationSchema.parse({kind:'CREATE_DRAFT',name:'Upload',url:'https://fixture.example/upload',steps});
 const pre={action:'goto',value:'https://fixture.example/upload'},click={action:'click',selector:'#submit'},assertVisible={action:'assertVisible',selector:'text="Specification accepted"'};
 const plan=compileQualityAuthoring(make([pre,step,click,assertVisible]),request,inventory,'upload-task');assert.equal(plan.kind,'CREATE_DRAFT');
 assert.throws(()=>compileQualityAuthoring(make([pre,click,step,assertVisible]),request,inventory,'upload-task'));
 assert.throws(()=>compileQualityAuthoring(make([pre,step,click,click,assertVisible]),request,inventory,'upload-task'));
 assert.throws(()=>compileQualityAuthoring(make([pre,{...step,upload:{assetId:'asset-known'}},click,assertVisible]),request,inventory,'upload-task'));
});
test('an incidental number or same-name fixture does not authorize threshold relaxation or ambiguous file reference',()=>{
 assert.throws(()=>validateQualityAuthoredSteps([{...visual,visual:{...visual.visual!,maxDiffRatio:1}}],createPrompt+' Step 1.',inventory));
 assert.throws(()=>validateQualityAuthoredSteps([{...audit,accessibility:{...audit.accessibility!,tags:['wcag2a']}}],createPrompt,inventory));
 const duplicate={...inventory,fixtures:[...inventory.fixtures,{...inventory.fixtures[0],id:'asset-other',sha256:'f'.repeat(64)}]};
 const step={action:'uploadFile',selector:'#file',upload:{assetId:'asset-known'}} as Step;
 assert.throws(()=>validateQualityAuthoredSteps([step],'Create upload check #file specification.txt',duplicate));validateQualityAuthoredSteps([step],'Create upload check #file specification.txt asset-known',duplicate);
});
test('literal human insertion position is authoritative in English and Russian; ambiguous/out-of-bounds positions fail closed',()=>{
 const old=[{action:'goto',value:'https://fixture.example/product'} as Step,{action:'assertVisible',selector:'#product-details'} as Step];
 const d={action:'downloadAssert',selector:'#download',download:{filename:'specification.txt',sha256:sha}} as Step;
 const op=(index:number)=>genericOperationSchema.parse({kind:'EDIT_DRAFT',checkId:'check-existing',edits:[{kind:'INSERT',index,steps:[d]}]});
 const en='Insert a download verification after step 1 with #download and expected filename specification.txt SHA-256 '+sha;
 const ru='Вставь проверку скачивания файла после шага 1: #download, имя specification.txt, хэш '+sha;
 for(const prompt of [en,ru]){const compiled=compileQualityAuthoring(op(2),prompt,inventory,'position-task','check-existing');assert(compiled.kind==='EDIT_DRAFT'&&compiled.edits[0].kind==='INSERT');assert.equal(compiled.edits[0].index,1);assert.deepEqual(applyInteractiveEdits(old,compiled,[prompt],true),[old[0],d,old[1]]);}
 assert.throws(()=>compileQualityAuthoring(op(1),en+' or after step 2',inventory,'position-task','check-existing'));
 const outside=compileQualityAuthoring(op(1),en.replace('step 1','step 99'),inventory,'position-task','check-existing');assert(outside.kind==='EDIT_DRAFT');assert.throws(()=>applyInteractiveEdits(old,outside,[en],true));
 assert.throws(()=>compileQualityAuthoring(op(1),en.replace('step 1','step 0'),inventory,'position-task','check-existing'));
});

test('referencing existing quality actions as insertion anchors does not request duplicate checks',()=>{
 const prompt='Insert exactly one download verification after step 3, between the third existing step compareScreenshot and fourth existing step accessibilityAudit. Use #download and expected filename specification.txt SHA-256 '+sha;
 assert.deepEqual(requestedQualityActions(prompt),['downloadAssert']);
 assert.deepEqual(requestedQualityActions('Insert download verification before existing accessibility audit'),['downloadAssert']);
 assert.deepEqual(requestedQualityActions('Add an accessibility audit after existing visual comparison'),['accessibilityAudit']);
 assert.deepEqual(requestedQualityActions(createPrompt),['compareScreenshot','accessibilityAudit']);
});
