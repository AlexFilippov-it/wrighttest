
const fs=require('node:fs');const p=require('/app/backend/dist/src/prisma.js').default;const {authStateStorage}=require('/app/backend/dist/src/services/auth-state-storage.js');const {encryptDatabasePassword}=require('/app/backend/dist/src/services/database-connections.js');const {saveDatabaseBinding}=require('/app/backend/dist/src/services/database-bindings.js');const {savePrivateConfiguration}=require('/app/backend/dist/src/services/private-execution.js');
const input=JSON.parse(fs.readFileSync(0,'utf8'));
(async()=>{const owner=await p.user.findUniqueOrThrow({where:{email:input.email}});const proj=await p.project.create({data:{name:'v0.6 private synthetic staging'}});await p.projectMember.create({data:{projectId:proj.id,userId:owner.id,email:owner.email,role:'OWNER'}});
 const browser='https://private.wt-fixture.test:8443', api='http://10.201.60.3:8080';
 const env=await p.environment.create({data:{projectId:proj.id,name:'Private staging',baseUrl:browser,variables:{EXPECTED_PRICE:'15000'}}});
 const scExpiry=new Date(Date.now()+3600000);
 await p.securityConfiguration.create({data:{projectId:proj.id,environmentId:env.id,enabled:true,collectTraffic:true,origins:[browser,api],expiresAt:scExpiry,updatedById:owner.id,requestBudget:60,projectRequestsPerMinute:120,originRequestsPerMinute:60,requestTimeoutMs:15000,runTimeoutMs:90000}});
 const db=await p.databaseConnection.create({data:{projectId:proj.id,name:'Private read-only fixture',provider:'POSTGRESQL',host:'10.201.60.4',port:5432,database:'fixture',username:'fixture_reader',encryptedCredentials:encryptDatabasePassword(input.reader),accessMode:'READ_ONLY',ssl:false}});
 await saveDatabaseBinding(proj.id,env.id,owner.id,{logicalName:'orders-db',connectionId:db.id});
 await savePrivateConfiguration(proj.id,env.id,owner.id,{enabled:true,origins:[browser,api],connectionIds:[db.id],allowSavedAuthentication:true,expiresAt:new Date(Date.now()+3500000).toISOString(),revision:0});
 const [b,h,s,auth]=await Promise.all([
 p.test.create({data:{projectId:proj.id,name:'Authenticated browser',url:browser,useProjectAuthentication:true,steps:[{action:'goto',value:browser+'/'},{action:'assertText',selector:'h1',expected:'Authorized fixture',options:{exact:true}},{action:'captureValue',selector:'.item',captureSource:'count',saveAs:'ITEM_COUNT'}]}}),
 p.test.create({data:{projectId:proj.id,name:'Internal API',url:api,useProjectAuthentication:false,steps:[{action:'httpRequest',http:{method:'GET',url:api+'/api?count={{ITEM_COUNT}}',assertions:[{type:'jsonPathEquals',path:'$.id',expected:42}],capture:[{source:'jsonPath',path:'$.id',saveAs:'ITEM_ID'}]}}]}}),
 p.test.create({data:{projectId:proj.id,name:'Internal SQL',url:'about:blank',useProjectAuthentication:false,steps:[{action:'assertDatabaseResult',databaseConnectionName:'orders-db',sql:'SELECT price FROM fixture WHERE id = :id',parameters:{id:'{{ITEM_ID}}'},assertion:{type:'columnEquals',column:'price',expected:'{{EXPECTED_PRICE}}'}}]}}),
 p.test.create({data:{projectId:proj.id,name:'Fixture auth reference',url:browser,useProjectAuthentication:false,steps:[{action:'goto',value:browser+'/'},{action:'assertVisible',selector:'h1'}]}})
 ]);
 const storageKey=await authStateStorage.save(proj.id,env.id,{cookies:[{name:'wt_fixture_session',value:input.cookie,domain:'private.wt-fixture.test',path:'/',expires:-1,httpOnly:true,secure:true,sameSite:'Lax'}],origins:[]});
 await p.projectAuthState.create({data:{projectId:proj.id,environmentId:env.id,authCheckId:auth.id,enabled:true,status:'AVAILABLE',storageKey,refreshedAt:new Date()}});
 const ids=[b.id,h.id,s.id];const suite=await p.suite.create({data:{projectId:proj.id,name:'Private Browser → API → SQL',testIds:ids,executionMode:'SEQUENTIAL',executionConfig:{orderedTestIds:ids,mappings:[{sourceTestId:b.id,targetTestId:h.id,outputVariable:'ITEM_COUNT',targetVariable:'ITEM_COUNT',required:true,expectedType:'number'},{sourceTestId:h.id,targetTestId:s.id,outputVariable:'ITEM_ID',targetVariable:'ITEM_ID',required:true,expectedType:'number'}],dataCaseIndexes:{}}}});
 const negative=await p.test.create({data:{projectId:proj.id,name:'Block unapproved redirect',url:api,useProjectAuthentication:false,steps:[{action:'httpRequest',http:{method:'GET',url:api+'/redirect',assertions:[{type:'statusEquals',expected:200}]}}]}});
 console.log(JSON.stringify({projectId:proj.id,environmentId:env.id,suiteId:suite.id,negativeId:negative.id,browserCheckId:b.id}));
})().catch(e=>{console.error('seed failure',e.name,String(e.message).split('\n')[0]);process.exitCode=1;}).finally(()=>p.$disconnect());
