import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import {apiImportRoutes} from '../src/routes/api-import';
import {markHumanSession} from '../src/utils/human-session';
import {executeHttpRequest} from '../src/services/http-request';
import {VariableContext} from '../src/utils/variable-context';
import type {Step} from '../src/types/step';

test('API import preview/apply is human/project scoped, atomic/idempotent, zero requests until native functional execution', {skip:!process.env.DATABASE_URL,timeout:30000},async t=>{
 const suffix=randomUUID();const users:string[]=[];const projects:string[]=[];const app=Fastify();let hits=0;let posts=0;
 const server=createServer((req,res)=>{hits++;const url=new URL(req.url??'/','http://fixture');if(req.method==='GET'&&url.pathname==='/products'){assert.deepEqual(url.searchParams.getAll('q'),['one','two']);res.writeHead(200,{'content-type':'application/json'});res.end('{"products":[42]}');return;}if(req.method==='POST'&&url.pathname==='/orders'){posts++;let body='';req.on('data',x=>body+=x);req.on('end',()=>{assert.equal(JSON.parse(body).id,42);res.writeHead(201,{'content-type':'application/json'});res.end('{"id":7}');});return;}res.writeHead(404);res.end();});
 const prev={node:process.env.NODE_ENV,loop:process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK};
 process.env.NODE_ENV='test';process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK='1';
 t.after(async()=>{await app.close();server.closeAllConnections();if(server.listening)await new Promise<void>(r=>server.close(()=>r()));if(projects.length)await prisma.project.deleteMany({where:{id:{in:projects}}});if(users.length)await prisma.user.deleteMany({where:{id:{in:users}}});await prisma.$disconnect();if(prev.node===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev.node;if(prev.loop===undefined)delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;else process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK=prev.loop;});
 server.listen(0,'127.0.0.1');await once(server,'listening');const addr=server.address();assert.ok(addr&&typeof addr!=='string');const origin=`http://127.0.0.1:${addr.port}`;
 async function user(role:string){const u=await prisma.user.create({data:{email:`api-import-${role}-${suffix}@example.test`,passwordHash:'synthetic'}});users.push(u.id);return u;}
 const [owner,viewer,outsider]=await Promise.all([user('owner'),user('viewer'),user('outsider')]);
 const p=await prisma.project.create({data:{name:'API import fixture '+suffix}}),foreign=await prisma.project.create({data:{name:'Foreign import '+suffix}});projects.push(p.id,foreign.id);
 const env=await prisma.environment.create({data:{projectId:p.id,name:'Fixture',baseUrl:origin,variables:{ID:42,BASEURL:origin,Q:'one'}}});
 await prisma.projectMember.createMany({data:[{projectId:p.id,userId:owner.id,email:owner.email,role:'OWNER'},{projectId:p.id,userId:viewer.id,email:viewer.email,role:'VIEWER'},{projectId:foreign.id,userId:outsider.id,email:outsider.email,role:'OWNER'}]});
 const principals=[owner,viewer,outsider];app.addHook('preHandler',async(req,reply)=>{const u=principals.find(x=>x.id===req.headers['x-test-user']);if(!u)return reply.code(401).send();const token=req.headers['x-test-token']==='1';req.user={userId:u.id,email:u.email,...(token?{authMethod:'apiToken'}:{})};if(!token)markHumanSession(req);});await app.register(apiImportRoutes);
 const base=`/projects/${p.id}/api-import`;const as=(method:'GET'|'POST',url:string,payload?:unknown,u=owner,token=false)=>app.inject({method,url,payload:payload as Record<string,unknown>,headers:{'x-test-user':u.id,...(token?{'x-test-token':'1'}:{})}});
 const curl={format:'curl',source:`curl '${origin}/products?q=one&q=two'`,environmentId:env.id};
 assert.equal((await as('POST',base+'/preview',curl,viewer)).statusCode,403);assert.equal((await as('POST',base+'/preview',curl,owner,true)).statusCode,403);
 const previewResponse=await as('POST',base+'/preview',curl);assert.equal(previewResponse.statusCode,200,previewResponse.body);const preview=previewResponse.json();assert.equal(preview.operations[0].status,'READY');assert.equal(hits,0);assert.equal(await prisma.test.count({where:{projectId:p.id}}),0);
 const cross=await as('GET',`/projects/${foreign.id}/api-import/${preview.id}`,undefined,outsider);assert.equal(cross.statusCode,404);
 const apply={version:preview.version,operationIds:[preview.operations[0].id],checks:[{operationId:preview.operations[0].id,name:'Imported products',expectedStatus:200}],suiteName:'Imported suite'};
 assert.equal((await as('POST',base+'/'+preview.id+'/apply',{...apply,version:'0'.repeat(64)})).statusCode,409);
 assert.equal((await as('POST',base+'/'+preview.id+'/apply',{...apply,operationIds:['unknown']})).statusCode,400);
 const first=await as('POST',base+'/'+preview.id+'/apply',apply);assert.equal(first.statusCode,200,first.body);const receipt=first.json();
 const replay=await as('POST',base+'/'+preview.id+'/apply',apply);assert.equal(replay.statusCode,200,replay.body);assert.deepEqual(replay.json(),receipt);assert.equal((await as('POST',base+'/'+preview.id+'/apply',{...apply,suiteName:'Other'})).statusCode,409);assert.equal(await prisma.test.count({where:{projectId:p.id}}),1);assert.equal(await prisma.suite.count({where:{projectId:p.id}}),1);assert.equal(hits,0);
 const created=await prisma.test.findUniqueOrThrow({where:{id:receipt.checks[0].checkId}});assert.equal(created.environmentId,env.id);assert.equal(created.useProjectAuthentication,false);const get=await executeHttpRequest((created.steps as unknown as Step[])[0],new VariableContext(),0);assert.equal(get.failed,false);assert.equal(hits,1);
 const openapi={format:'openapi',environmentId:env.id,source:JSON.stringify({
  openapi:'3.1.0',servers:[{url:'https://production.example.test'}],paths:{'/orders':{post:{
   requestBody:{required:true,content:{'application/json':{schema:{type:'object',properties:{id:{type:'integer'}},required:['id']}}}},
   responses:{'201':{content:{'application/json':{schema:{type:'object',properties:{id:{type:'integer'}},required:['id']}}}},'400':{description:'invalid'}}
  }}}
 })};
 const opResp=await as('POST',base+'/preview',openapi);assert.equal(opResp.statusCode,200,opResp.body);const op=opResp.json();assert.equal(op.operations[0].status,'READY');assert.equal(op.operations[0].url,origin+'/orders');
 const opApply={version:op.version,operationIds:[op.operations[0].id],checks:[{operationId:op.operations[0].id,name:'Imported order test',expectedStatus:201,assertSchema:true}]};assert.equal((await as('POST',base+'/'+op.id+'/apply',{...opApply,checks:[{...opApply.checks[0],expectedStatus:200}]})).statusCode,400);
 await prisma.environment.update({where:{id:env.id},data:{baseUrl:'https://different.example.test'}});assert.equal((await as('POST',base+'/'+op.id+'/apply',opApply)).statusCode,409);await prisma.environment.update({where:{id:env.id},data:{baseUrl:origin}});
 const opCreate=await as('POST',base+'/'+op.id+'/apply',opApply);assert.equal(opCreate.statusCode,200,opCreate.body);assert.equal(posts,0);assert.equal(hits,1);
 const order=await prisma.test.findUniqueOrThrow({where:{id:opCreate.json().checks[0].checkId}});const executed=await executeHttpRequest((order.steps as unknown as Step[])[0],new VariableContext({environmentVariables:{ID:42}}),0);assert.equal(executed.failed,false);assert.equal(executed.summary.assertions.length,2);assert.equal(posts,1);assert.equal(hits,2);
 const postmanSource={info:{schema:'https://schema.postman.com/collection/v2.1.0/collection.json'},variable:[{key:'baseUrl',value:'https://unused.example.test'},{key:'q',value:'not-imported'}],item:[{name:'Folder',item:[{request:{method:'GET',url:{raw:'{{baseUrl}}/products',query:[{key:'q',value:'{{q}}'},{key:'q',value:'two'}]}}}]}]};
 const postmanResp=await as('POST',base+'/preview',{format:'postman',environmentId:env.id,source:JSON.stringify(postmanSource)});assert.equal(postmanResp.statusCode,200,postmanResp.body);const postman=postmanResp.json();assert.equal(postman.operations[0].status,'READY');assert.ok(!postmanResp.body.includes('not-imported'));const pmApply={version:postman.version,operationIds:['op-1'],checks:[{operationId:'op-1',name:'Postman products',expectedStatus:200}]};
 const pmCreated=await as('POST',base+'/'+postman.id+'/apply',pmApply);assert.equal(pmCreated.statusCode,200,pmCreated.body);assert.equal(hits,2);const pmCheck=await prisma.test.findUniqueOrThrow({where:{id:pmCreated.json().checks[0].checkId}});const pmRun=await executeHttpRequest((pmCheck.steps as unknown as Step[])[0],new VariableContext({environmentVariables:{BASEURL:origin,Q:'one'}}),0);assert.equal(pmRun.failed,false);assert.equal(hits,3);
 const secret='SYNTHETIC_SECRET_CANARY_'+suffix;const protectedResp=await as('POST',base+'/preview',{format:'curl',environmentId:env.id,source:`curl '${origin}/products?token=${secret}' -H 'Authorization: Bearer ${secret}'`});assert.equal(protectedResp.statusCode,200,protectedResp.body);const protectedPreview=protectedResp.json();assert.equal(protectedPreview.operations[0].status,'NEEDS_CONFIGURATION');assert.ok(!protectedResp.body.includes(secret));const stored=await prisma.apiImportPreview.findUniqueOrThrow({where:{id:protectedPreview.id}});assert.ok(!JSON.stringify(stored).includes(secret));
 assert.equal((await as('POST',base+'/'+protectedPreview.id+'/apply',{version:protectedPreview.version,operationIds:['op-1'],checks:[{operationId:'op-1',expectedStatus:200}]})).statusCode,409);
 const inventory=await as('GET',base+'?environmentId='+env.id);assert.equal(inventory.statusCode,200);assert.ok(!inventory.body.includes(secret));assert.ok(inventory.json().some((x:any)=>x.applied&&x.operations.some((o:any)=>o.checkId===receipt.checks[0].checkId)));assert.equal(hits,3);
});
