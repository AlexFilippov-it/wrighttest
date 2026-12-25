
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiCandidates } from '../src/services/security-ai-candidates';
import { securityAiAdvicePrompt, securityAiAdviceResponseSchema, validateSecurityAiAdvice, storedSecurityAiOutputSchema } from '../src/services/security-ai-output';

const ruleIds=['https-transport','headers-nosniff','headers-csp','contract-status','contract-json-assertions'];
const when=new Date('2026-01-02T00:00:00.000Z');
const metadata={scheme:'http',status:200,contentType:'json',headers:{xContentTypeOptions:true},contract:{passed:true,expectedStatus:200}};
const observation={id:'observation-one',metadata,observedAt:when};
const result=(ruleId:string,status:'PASS'|'FAIL'|'NOT_TESTED'|'N/A',observedAt:string|null=when.toISOString())=>({
  ruleId,status,observedAt,observationId:'observation-one',evidenceCode:status==='FAIL'?'HTTP_OBSERVED':undefined,
});

test('direction is decided from the actual rule and observation, not provider text',()=>{
 const values=buildAiCandidates([{
   endpointId:'first',observation,latestResults:[result('https-transport','FAIL'),result('headers-nosniff','PASS')],
   findings:[{ruleId:'https-transport',status:'CONFIRMED',lastDetectedAt:when.toISOString()}],
 }],ruleIds);
 const pairs=Object.fromEntries(values.candidates.map(c=>[c.ruleId,c]));
 assert.equal(pairs['https-transport'].direction,'REMEDIATION');
 assert.equal(pairs['https-transport'].observationState,'SAME');
 assert.equal(pairs['contract-status'].direction,'ANALYSIS');
 assert.equal(pairs['contract-json-assertions'].direction,'COVERAGE');
 assert.equal(pairs['headers-csp'],undefined,'JSON response is not applicable to CSP presence');
 assert.equal(pairs['headers-nosniff'],undefined,'already assessed on the same saved evidence');
 assert.deepEqual(values.basis,[{endpointId:'first',ruleId:'contract-status',observationId:'observation-one',observedAt:when.toISOString()}]);
 assert(!JSON.stringify(values.candidates).includes('observation-one'),'private IDs absent from provider candidates');
});

test('later observations, terminal finding status and unavailable evidence are distinguished',()=>{
 const newTime=new Date('2026-01-03T00:00:00.000Z');
 const first=buildAiCandidates([{
   endpointId:'first',observation:{...observation,observedAt:newTime},
   latestResults:[result('https-transport','FAIL'),result('headers-nosniff','PASS'),result('contract-status','PASS')],
   findings:[{ruleId:'https-transport',status:'DETECTED',lastDetectedAt:when.toISOString()},{ruleId:'headers-nosniff',status:'RISK_ACCEPTED'}],
 }],ruleIds);
 assert.equal(first.candidates.find(c=>c.ruleId==='https-transport')?.observationState,'NEW');
 assert.equal(first.candidates.find(c=>c.ruleId==='https-transport')?.direction,'REMEDIATION');
 assert.equal(first.candidates.find(c=>c.ruleId==='headers-nosniff'),undefined);
 assert.equal(first.candidates.find(c=>c.ruleId==='contract-status')?.direction,'ANALYSIS','in-place observation updates have a later receipt time');
 const missing=buildAiCandidates([{endpointId:'manual',latestResults:[],findings:[]}],ruleIds);
 assert.equal(missing.basis.length,0);
 assert(missing.candidates.every(c=>c.direction==='COVERAGE'&&c.observationState==='NONE'));
 const terminal=buildAiCandidates([{endpointId:'first',observation,latestResults:[result('https-transport','FAIL')],
  findings:[{ruleId:'https-transport',status:'RESOLVED',lastDetectedAt:when.toISOString()}]}],['https-transport']);
 assert.equal(terminal.candidates.length,0);
});

test('v2 advice binds IDs, groups rules, and only ANALYSIS enters the passive plan',()=>{
 const values=buildAiCandidates([{
   endpointId:'first',observation,latestResults:[result('https-transport','FAIL')],findings:[],
 }],ruleIds);
 const proposal=values.candidates.map(c=>({candidateId:c.id,priority:'MEDIUM',rationale:'Review saved evidence.',
  action:'Review the recorded ordinary check.',draft:c.direction==='COVERAGE'?{goal:'Collect ordinary result',expectedResult:'Capture allowed metadata'}:null}));
 const value=validateSecurityAiAdvice(JSON.stringify({summary:'Synthetic review',advice:[...proposal,proposal[0]]}),values.candidates,
   [{id:'first',method:'GET',origin:'http://127.0.0.1:8000',path:'/api/{value}'}]);
 assert.equal(value.advice?.length,values.candidates.length);
 assert.deepEqual(value.plan.items.map(i=>i.ruleIds),[['headers-nosniff','contract-status']]);
 assert.equal(value.advice?.find(i=>i.direction==='COVERAGE')?.draft?.expectedResult,'Capture allowed metadata');
 assert.equal(value.advice?.find(i=>i.direction==='REMEDIATION')?.observationState,'SAME');
 assert.equal(value.advice?.[0].path,'/api/{value}');
 assert(storedSecurityAiOutputSchema.safeParse({...value,observationBasis:values.basis}).success);
 assert.deepEqual(validateSecurityAiAdvice('{"summary":"Nothing material","advice":[]}',values.candidates).plan.items,[]);
 assert.match(securityAiAdvicePrompt('ru'),/Russian/);
 assert.match(securityAiAdvicePrompt('en'),/English/);
 assert.throws(()=>validateSecurityAiAdvice(JSON.stringify({summary:'Synthetic review',advice:[{...proposal[0],candidateId:'elsewhere'}]}),values.candidates),{code:'PLAN_UNKNOWN_CANDIDATE'});
 assert.throws(()=>validateSecurityAiAdvice(JSON.stringify({summary:'Synthetic review',advice:[{...proposal[0],direction:'ANALYSIS'}]}),values.candidates),{code:'PLAN_SCHEMA_INVALID'});
 assert.throws(()=>validateSecurityAiAdvice(JSON.stringify({summary:'Synthetic review',advice:[{...proposal[0],draft:{goal:'Invalid for direction',expectedResult:'No'}}]}),values.candidates),{code:'PLAN_CATEGORY_MISMATCH'});
 assert.throws(()=>validateSecurityAiAdvice(JSON.stringify({summary:'Synthetic review',advice:[{...proposal[0],action:'wts_1234567890123456'}]}),values.candidates),{code:'PLAN_SENSITIVE'});
 const schema=securityAiAdviceResponseSchema(values.candidates);
 const shape=schema.properties.advice as {items:{anyOf:Array<{properties:{candidateId:{enum:string[]};draft:{type:string}}}>}};
 const byDraft=Object.fromEntries(shape.items.anyOf.map(branch=>[branch.properties.draft.type,branch.properties.candidateId.enum]));
 assert.deepEqual(byDraft.object,values.candidates.filter(c=>c.direction==='COVERAGE').map(c=>c.id));
 assert.deepEqual(byDraft.null,values.candidates.filter(c=>c.direction!=='COVERAGE').map(c=>c.id));
 const onlyCoverage=securityAiAdviceResponseSchema(values.candidates.filter(c=>c.direction==='COVERAGE'));
 assert(!JSON.stringify(onlyCoverage).includes('anyOf'));
 assert(!JSON.stringify(securityAiAdviceResponseSchema([])).includes('"enum":[]'));
 assert(!JSON.stringify(schema).includes('observation-one'));
});

test('human-facing v2 text expands only exact known candidate labels, while plan IDs and bounds stay authoritative',()=>{
 const values=buildAiCandidates([{endpointId:'first',observation,latestResults:[result('https-transport','FAIL')],findings:[]}],ruleIds);
 const analysis=values.candidates.find(c=>c.direction==='ANALYSIS')!;
 const coverage=values.candidates.find(c=>c.direction==='COVERAGE')!;
 const labels=[{id:'first',method:'GET',origin:'http://127.0.0.1:8000',path:'/api/{value}'}];
 const textFor=(id:string)=>'Review '+id+'.';
 const raw=JSON.stringify({
  summary:'Check '+analysis.id+' and '+coverage.id+'; unknown c999 and abc1 stay intact.',
  advice:[
   {candidateId:analysis.id,priority:'MEDIUM',rationale:textFor(analysis.id),action:analysis.id.repeat(200),draft:null},
   {candidateId:coverage.id,priority:'LOW',rationale:textFor(coverage.id),action:textFor(coverage.id),draft:{goal:textFor(coverage.id),expectedResult:textFor(coverage.id)}},
  ],
 });
 const normalized=validateSecurityAiAdvice(raw,values.candidates,labels);
 const label=(c:typeof analysis)=>'GET /api/{value} · '+c.ruleId;
 assert.equal(normalized.summary,'Check '+label(analysis)+' and '+label(coverage)+'; unknown c999 and abc1 stay intact.');
 assert.equal(normalized.advice?.[0].rationale,textFor(label(analysis)));
 assert(normalized.advice![0].action.length<=500);
 assert.equal(normalized.advice?.[1].draft?.goal,textFor(label(coverage)));
 assert.equal(normalized.advice?.[1].draft?.expectedResult,textFor(label(coverage)));
 assert.deepEqual(normalized.plan.items.map(i=>[i.endpointId,i.ruleIds]),[['first',[analysis.ruleId]]]);
 assert.equal(normalized.plan.items[0].rationale,textFor(label(analysis)));
 assert.match(securityAiAdvicePrompt('ru'),/human-facing/);
 const repeated=validateSecurityAiAdvice(JSON.stringify({summary:(analysis.id+' ').repeat(200),advice:[]}),values.candidates,labels);
 assert(repeated.summary.length<=2000);assert(repeated.summary.endsWith('…'));
});
