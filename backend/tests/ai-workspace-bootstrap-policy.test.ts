import test from 'node:test';
import assert from 'node:assert/strict';
import {bootstrapPreviewSchema,bootstrapConfirmSchema,bootstrapPlanVersion,sameBootstrapIntent,validBootstrapApproval} from '../src/services/ai-workspace-bootstrap-policy';

test('bootstrap preview accepts only explicit human project or environment metadata',()=>{
 const valid={kind:'PROJECT',projectName:' Test project ',environmentName:' Local ',clientRequestId:'req-1'};
 assert.deepEqual(bootstrapPreviewSchema.parse(valid),{...valid,projectName:'Test project',environmentName:'Local'});
 for(const field of [{origins:['http://example.test']},{providerId:'model'},{variables:{PASSWORD:'x'}},{confirmed:true},{ownerId:'another'},{projectId:'other'}])
  assert.equal(bootstrapPreviewSchema.safeParse({...valid,...field}).success,false);
 assert.equal(bootstrapPreviewSchema.safeParse({...valid,projectName:'   '}).success,false);
 assert.equal(bootstrapPreviewSchema.safeParse({...valid,environmentName:'a\nb'}).success,false);
 const environment={kind:'ENVIRONMENT',projectId:'existing',environmentName:'Empty local',clientRequestId:'req-2'};
 assert.equal(bootstrapPreviewSchema.safeParse(environment).success,true);
 assert.equal(bootstrapPreviewSchema.safeParse({...environment,kind:'PROJECT'}).success,false);
 assert.equal(bootstrapConfirmSchema.safeParse({planVersion:'a'.repeat(64),confirmed:false}).success,false);
 assert.equal(bootstrapConfirmSchema.safeParse({planVersion:'a'.repeat(64),confirmed:true,environmentName:'new'}).success,false);
});

test('bootstrap plan approval binds all immutable resource names, actor, identity and expiry',()=>{
 const approval={id:'intent-a',actorId:'alice',requestKey:'key-2',kind:'PROJECT',projectId:null,projectName:'Demo',environmentName:'Local',expiresAt:new Date('2027-01-01T10:00:00Z')};
 const planVersion=bootstrapPlanVersion(approval);
 const now=new Date('2027-01-01T09:00:00Z');
 const plan={...approval,planVersion,status:'AWAITING_CONFIRMATION'};
 assert(validBootstrapApproval(plan,planVersion,now));
 for(const altered of [{actorId:'bob'},{requestKey:'other'},{id:'other'},{kind:'ENVIRONMENT'},{projectId:'other'},{projectName:'Different'},{environmentName:'Different'},{expiresAt:new Date('2027-01-01T11:00:00Z')}])
  assert(!validBootstrapApproval({...plan,...altered},planVersion,now));
 assert(!validBootstrapApproval(plan,planVersion,new Date('2027-01-01T11:00:00Z')));
 assert(validBootstrapApproval({...plan,status:'SUCCEEDED'},planVersion,new Date('2027-01-01T11:00:00Z')));
 assert(sameBootstrapIntent(plan,{kind:'PROJECT',projectName:'Demo',environmentName:'Local',clientRequestId:'key-2'}));
 assert(!sameBootstrapIntent(plan,{kind:'PROJECT',projectName:'Demo',environmentName:'Other',clientRequestId:'key-2'}));
 assert(!sameBootstrapIntent(plan,{kind:'ENVIRONMENT',projectId:'x',environmentName:'Local',clientRequestId:'key-2'}));
});

test('V2 browser preview exact public origin, no embedded auth/query, and binding is canonical',()=>{
 const input={kind:'PROJECT_BROWSER',projectName:'LogicRadar',environmentName:'logicradar.app',baseUrl:'https://logicradar.app/',dependencyOrigins:[],clientRequestId:'req-v2'};
 assert.equal(bootstrapPreviewSchema.safeParse(input).success,true);for(const baseUrl of ['http://logicradar.app/','https://user:pass@logicradar.app/','https://logicradar.app/?token=abc','http://127.0.0.1:8080/'])assert.equal(bootstrapPreviewSchema.safeParse({...input,baseUrl}).success,false);
 const p={id:'i',actorId:'u',requestKey:'r',kind:'PROJECT_BROWSER',projectId:null,projectName:'Logic',environmentName:'logicradar.app',baseUrl:input.baseUrl,expiresAt:new Date('2027-01-01T10:00:00Z'),browserApproval:{scopeRevision:1,isolationRevision:1,scope:{origins:['https://logicradar.app'],budget:180}}};const v=bootstrapPlanVersion(p);assert.equal(v,bootstrapPlanVersion({...p,browserApproval:{scope:{budget:180,origins:['https://logicradar.app']},isolationRevision:1,scopeRevision:1}}));assert.notEqual(v,bootstrapPlanVersion({...p,browserApproval:{...p.browserApproval,scopeRevision:2}}));
});
test('owner preview reuses existing valid env/scope, explicit dependencies only widen named origins at future approval',async()=>{
 const {buildBrowserApproval}=await import('../src/services/workspace-browser-onboarding');const now=new Date('2027-01-01T09:00:00Z'),expiresAt=new Date('2027-01-01T11:00:00Z');const cfg={enabled:true,collectTraffic:true,origins:['https://logicradar.app'],expiresAt,requestBudget:180,requestTimeoutMs:12000,runTimeoutMs:180000,projectRequestsPerMinute:120,originRequestsPerMinute:60,projectConcurrency:1,originConcurrency:1,revision:7};const iso={enabled:true,origins:['https://logicradar.app'],dependencyOrigins:[],expiresAt,requestBudget:120,requestTimeoutMs:8000,runTimeoutMs:120000,maxConcurrency:1,allowSavedAuthentication:false,revision:3};const tx={environment:{findMany:async()=>[{id:'e',baseUrl:'https://logicradar.app/',updatedAt:now}]},securityConfiguration:{findUnique:async()=>cfg},browserIsolationConfiguration:{findUnique:async()=>iso}} as any;
 const reuse=await buildBrowserApproval(tx,'p','https://logicradar.app/',[],now);assert.equal(reuse.environmentId,'e');assert.equal(reuse.scopeWrite,false);assert.equal(reuse.isolationWrite,false);assert.equal(reuse.scopeRevision,7);assert.equal(reuse.isolationRevision,3);
 const add=await buildBrowserApproval(tx,'p','https://logicradar.app/',['https://assets.logicradar.app'],now);assert.equal(add.scopeWrite,true);assert.equal(add.isolationWrite,true);assert.deepEqual(add.scope.origins,['https://logicradar.app','https://assets.logicradar.app']);assert.deepEqual(add.isolation.dependencyOrigins,['https://assets.logicradar.app']);assert.equal(add.scope.requestBudget,180);assert.equal(add.isolation.requestBudget,120);assert.equal(add.scopeRevision,8);assert.equal(add.isolationRevision,4);assert.deepEqual(cfg.origins,['https://logicradar.app']);
});
