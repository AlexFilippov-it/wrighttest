import '../src/setup-playwright-env';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import http from 'node:http';
import {once} from 'node:events';
import {browserObservationOrigins,projectBrowserRequest,createBrowserObservationCollector} from '../src/services/browser-api-observations';

const canary='SENSITIVE_CANARY_Q553948';
test('projection normalizes path values, discards unapproved origins/assets and never retains query values',()=>{
 const origins=browserObservationOrigins(['https://fixture.test/home'],['https://assets.test']);
 const input={method:'GET',resourceType:'fetch',stepIndex:2,now:Date.now(),ordinal:1};
 const row=projectBrowserRequest({...input,url:'https://fixture.test/api/products/'+canary+'?token='+canary},origins);
 assert(row);assert.equal(row.path,'/api/products/{value}');assert.equal(row.hasQuery,true);
 assert.deepEqual(row.queryNames,[{key:'token',secret:true}]);assert.equal(row.queryUnsupported,false);
 const unknown=projectBrowserRequest({...input,url:'https://fixture.test/api/products?'+canary+'=x'},origins);assert(unknown?.queryUnsupported);assert.deepEqual(unknown.queryNames,[]);assert(!JSON.stringify(unknown).includes(canary));
 const repeated=projectBrowserRequest({...input,url:'https://fixture.test/api/products?q=lamp&q=desk&access_token='+canary},origins);assert.deepEqual(repeated?.queryNames,[{key:'q',secret:false},{key:'q',secret:false},{key:'access_token',secret:true}]);assert(!JSON.stringify(repeated).includes('lamp'));
 assert(projectBrowserRequest({...input,url:'https://fixture.test/api/products?action=delete'},origins)?.queryUnsupported);
 assert.equal(JSON.stringify(row).includes(canary),false);
 assert.equal(projectBrowserRequest({...input,url:'https://fixture.test/analytics?x=1'},origins),null);
 assert.equal(projectBrowserRequest({...input,url:'https://unapproved.test/api/products'},origins),null);
 assert.equal(projectBrowserRequest({...input,url:'https://fixture.test/script.js'},origins),null);
 const dependency=projectBrowserRequest({...input,url:'https://assets.test/api/products'},origins);
 assert.equal(dependency?.originKind,'DEPENDENCY');
 const second=browserObservationOrigins(['https://fixture.test'],[],['https://secondary.test']);
 assert.equal(projectBrowserRequest({...input,url:'https://secondary.test/api/products'},second)?.originKind,'SECONDARY');
 assert.equal(projectBrowserRequest({...input,url:'https://secondary.test/api/products'},origins),null);
 assert.equal(projectBrowserRequest({...input,url:'https://user:secret@fixture.test/api/products'},origins),null);
});
test('real Browser metadata observations reflect one existing synthetic GET and one POST without replay or secrets',async()=>{
 const seen:string[]=[];
 const server=http.createServer((req,res)=>{
  const path=new URL(req.url!,'http://127.0.0.1').pathname;
  seen.push(req.method+' '+path);
  if(path==='/'){
   res.setHeader('content-type','text/html');res.end('<!doctype html><button id="submit">Run</button>');return;
  }
  res.setHeader('content-type','application/json; charset=utf-8');
  res.setHeader('set-cookie','fixture_secret='+canary+'; HttpOnly');
  if(req.method==='POST')res.writeHead(201);
  req.resume();req.on('end',()=>res.end(JSON.stringify({secret:canary,price:3200})));
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert(address&&typeof address==='object');
 const origin='http://127.0.0.1:'+address.port;
 const browser=await chromium.launch();
 try{
  const context=await browser.newContext();
  try{
   let step=1;
   const collector=createBrowserObservationCollector(context,browserObservationOrigins([origin]),()=>step);
   const page=await context.newPage();await page.goto(origin);
   step=2;
   await page.evaluate(async({secret})=>{
    const a=await fetch('/api/products?q=lamp&access_token='+secret,{headers:{Authorization:'Bearer '+secret}});await a.json();
    const b=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:secret})});await b.json();
   },{secret:canary});
   const result=await collector.finish(false);
   assert.equal(result.state,'AVAILABLE');
   assert.equal(result.entries.length,2);
   assert.deepEqual(result.entries.map(x=>[x.method,x.path,x.status,x.stepIndex,x.contentType,x.requestContentType,x.hasQuery,x.bodyRequired]),[
    ['GET','/api/products',200,2,'application/json',null,true,false],['POST','/api/orders',201,2,'application/json','application/json',false,true]
   ]);
   assert(!JSON.stringify(result).includes(canary));assert(!JSON.stringify(result).includes('lamp'));assert.deepEqual(result.entries[0].queryNames,[{key:'q',secret:false},{key:'access_token',secret:true}]);
   assert.deepEqual(seen.filter(x=>x.startsWith('GET /api/')||x.startsWith('POST /api/')),['GET /api/products','POST /api/orders']);
  }finally{await context.close()}
 }finally{await browser.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('draft conversion keeps observed evidence separate from expected assertions and blocks unknown request semantics',async()=>{
 const {observationOperations}=await import('../src/services/browser-api-observation-import');
 const base={id:'obs-1',endpointId:'0'.repeat(32),method:'GET' as const,origin:'https://fixture.test',path:'/api/products',resourceType:'fetch' as const,originKind:'PRIMARY' as const,stepIndex:2,status:200,contentType:'application/json' as const,requestContentType:null,observedAt:new Date().toISOString(),durationMs:12,hasQuery:false,queryNames:[],queryUnsupported:false,bodyRequired:false};
 const [get,post,unknownQuery,unknownPath,dependency,unknownPost,unsafeGet,knownQuery]=observationOperations('run-id',[
  base,{...base,id:'obs-2',method:'POST',path:'/api/orders',status:201,requestContentType:'application/json',bodyRequired:true},
  {...base,id:'obs-3',hasQuery:true,queryUnsupported:true},{...base,id:'obs-4',path:'/api/products/{value}'},
  {...base,id:'obs-5',originKind:'DEPENDENCY'},{...base,id:'obs-6',method:'POST',bodyRequired:true},
  {...base,id:'obs-7',path:'/api/logout'},{...base,id:'obs-8',hasQuery:true,queryNames:[{key:'q',secret:false},{key:'access_token',secret:true}]}
 ]);
 assert.equal(get.status,'READY');assert.equal(get.observedStatus,200);assert.deepEqual(get.declaredResponses,[]);
 assert.equal(post.status,'NEEDS_CONFIGURATION');assert.equal(post.observedStatus,201);assert.deepEqual(post.declaredResponses,[]);
 assert.deepEqual(post.headers,[{key:'Content-Type',value:'application/json',enabled:true}]);assert(post.variables[0].secret);assert.match(post.body!.value!,/^\{\{OBSERVED_BODY_\d+\}\}$/);
 for(const op of [unknownQuery,unknownPath,dependency,unknownPost,unsafeGet])assert.equal(op.status,'UNSUPPORTED');
 assert.equal(knownQuery.status,'NEEDS_CONFIGURATION');assert.deepEqual(knownQuery.queryParams,[{key:'q',value:'{{OBS_Q}}',enabled:true},{key:'access_token',value:'{{OBS_ACCESS_TOKEN}}',enabled:true,secret:true}]);assert.equal(knownQuery.variables.find(v=>v.name==='OBS_ACCESS_TOKEN')?.secret,true);
});
