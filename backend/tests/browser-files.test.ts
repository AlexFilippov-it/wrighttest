import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readdir} from 'node:fs/promises';
import prisma from '../src/prisma';
import {launchChromium} from '../src/utils/browser';
import {BrowserFileError,MAX_FIXTURE_BYTES,MAX_DOWNLOAD_BYTES,safeFileName,parseFileFixture,browserDownloadSchema,browserUploadSchema,
 browserFileNetworkLaunchArgs,registerBrowserFileFixture,listBrowserFileFixtures,revokeBrowserFileFixture,expireBrowserFileFixtures,createBrowserUploadApproval,assertBrowserFileRunPolicy,
 attachBrowserFileRequestGuard,createBrowserFileDirectory,removeBrowserFileDirectory,runBrowserUpload,runBrowserDownload} from '../src/services/browser-files';
import type {Step} from '../src/types/step';
const payload=Buffer.from('WrightTest synthetic fixture only\n');
const digest=createHash('sha256').update(payload).digest('hex');
const input={name:'fixture.txt',mediaType:'text/plain',contentBase64:payload.toString('base64'),synthetic:true,expiresInDays:1};

test('file inputs reject traversal, device names, unsafe type, noncanonical base64 and excessive bytes',()=>{
 for(const bad of ['../test.txt','/tmp/x','a\\b.txt','CON.txt','test..txt','x.','X:abc','secret-token.txt','a\u202eb.txt'])assert(!safeFileName(bad),bad);
 assert(safeFileName('fixture 01.txt'));assert.equal(parseFileFixture(input).sha256,digest);
 for(const bad of [{...input,synthetic:false},{...input,contentBase64:'a==='},{...input,contentBase64:Buffer.alloc(MAX_FIXTURE_BYTES+1,65).toString('base64')},{...input,name:'sample.exe'},{...input,mediaType:'application/json',name:'sample.json'}])assert.throws(()=>parseFileFixture(bad),BrowserFileError);
 assert(!browserUploadSchema.safeParse({assetId:'abc',mutationUrl:'http://example.test/x?anything=1'}).success);
 assert(!browserUploadSchema.safeParse({assetId:'abc',path:'/tmp/x'}).success);
 assert(!browserDownloadSchema.safeParse({filename:'../unsafe.txt'}).success);
 assert(!browserDownloadSchema.safeParse({filename:'fixture.txt',maxBytes:MAX_DOWNLOAD_BYTES+1}).success);
 assert(!browserDownloadSchema.safeParse({filename:'fixture.txt',minBytes:20,maxBytes:1}).success);
 assert(browserDownloadSchema.safeParse({filename:'fixture.txt',sha256:digest}).success);
});

test('scoped immutable asset and real ordinary Chromium upload/download, policy denial, metadata and cleanup', {timeout:90000},async t=>{
 const previousNode=process.env.NODE_ENV,previousFlag=process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
 process.env.NODE_ENV='test';process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK='1';
 t.after(()=>{if(previousNode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previousNode;if(previousFlag===undefined)delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;else process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK=previousFlag;});
 const user=await prisma.user.create({data:{email:'fixture-'+randomUUID()+'@example.test',passwordHash:'synthetic'}});
 const other=await prisma.user.create({data:{email:'fixture-'+randomUUID()+'@example.test',passwordHash:'synthetic'}});
 const project=await prisma.project.create({data:{name:'Synthetic file fixtures'}});
 const project2=await prisma.project.create({data:{name:'Other project'}});
 await prisma.projectMember.create({data:{projectId:project.id,userId:user.id,email:user.email,role:'OWNER'}});
 await prisma.projectMember.create({data:{projectId:project2.id,userId:other.id,email:other.email,role:'OWNER'}});
 let uploadCount=0,otherCount=0,received=Buffer.alloc(0);
 const server=createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<input id="file" type="file"><button id="submit">Upload</button><div id="status"></div><a id="download" href="/download">Download specification</a><script>document.getElementById("submit").onclick=async()=>{const f=document.getElementById("file").files[0]; const r=await fetch("/upload",{method:"POST",body:f});document.getElementById("status").textContent=await r.text();}</script>');return;}
  if(req.url==='/upload'&&req.method==='POST'){uploadCount++;const chunks=[];for await(const chunk of req)chunks.push(chunk);received=Buffer.concat(chunks);res.end('Uploaded '+received.length);return;}
  if(req.url==='/redirect'){res.statusCode=302;res.setHeader('location','/unexpected');res.end();return;}
  if(req.url==='/unexpected'){otherCount++;res.end('should never be fetched');return;}
  if(req.url==='/download'||req.url==='/unsafe'||req.url==='/large'||req.url==='/chunked'||req.url==='/slow'){
   res.setHeader('content-type','application/octet-stream');res.setHeader('content-disposition','attachment; filename="'+(req.url==='/unsafe'?'../bad.txt':'fixture.txt')+'"');
   if(req.url==='/large'){res.setHeader('content-length',MAX_DOWNLOAD_BYTES+1);res.end(Buffer.alloc(MAX_DOWNLOAD_BYTES+1));return;}
   if(req.url==='/chunked'){res.write(payload);res.end();return;}
   if(req.url==='/slow'){res.setHeader('content-length',payload.length);res.write(payload.subarray(0,1));const timer=setTimeout(()=>res.end(payload.subarray(1)),5000);res.on('close',()=>clearTimeout(timer));return;}
   res.setHeader('content-length',payload.length);res.end(payload);return;
  }
  res.statusCode=404;res.end();
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const address=server.address();assert(address&&typeof address!=='string');const origin='http://127.0.0.1:'+address.port;
 const env=await prisma.environment.create({data:{projectId:project.id,name:'Synthetic',baseUrl:origin}});
 const env2=await prisma.environment.create({data:{projectId:project2.id,name:'Other',baseUrl:origin}});
 const ns={projectId:project.id,environmentId:env.id},ns2={projectId:project2.id,environmentId:env2.id};
 for(const [namespace,owner] of [[ns,user],[ns2,other]] as const)await prisma.securityConfiguration.create({data:{...namespace,enabled:true,origins:[origin],expiresAt:new Date(Date.now()+3600000),updatedById:owner.id,requestBudget:50,requestTimeoutMs:5000}});
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await prisma.project.deleteMany({where:{id:{in:[project.id,project2.id]}}});await prisma.user.deleteMany({where:{id:{in:[user.id,other.id]}}});});
 const asset=await registerBrowserFileFixture(ns,user.id,input);
 const otherAsset=await registerBrowserFileFixture(ns2,other.id,input);
 assert.equal(asset.sha256,digest);assert(!('content'in asset));
 assert.equal((await listBrowserFileFixtures(ns)).length,1);assert(!('content'in (await listBrowserFileFixtures(ns))[0]));
 await assert.rejects(registerBrowserFileFixture(ns,other.id,input));
 const upload:Step={action:'uploadFile',selector:'#file',upload:{assetId:asset.id,mutationUrl:origin+'/upload'}};
 const download:Step={action:'downloadAssert',selector:'#download',download:{filename:'fixture.txt',sha256:digest,minBytes:1,maxBytes:100}};
 const steps:Step[]=[{action:'goto',value:origin+'/'},upload,{action:'click',selector:'#submit'},download];
 const plan={...ns,steps};
 const approval=await createBrowserUploadApproval(plan);
 await assert.rejects(assertBrowserFileRunPolicy({...plan,protectedRuntime:false}),/FILE_UPLOAD_APPROVAL_REQUIRED/);
 await assert.rejects(assertBrowserFileRunPolicy({...plan,steps:[...steps,{action:'assertVisible',selector:'#status'}],approval,protectedRuntime:false}),/FILE_UPLOAD_APPROVAL_REQUIRED/);
 await assert.rejects(assertBrowserFileRunPolicy({...plan,approval,protectedRuntime:true}),/FILE_PROTECTED_UNSUPPORTED/);
 await assert.rejects(createBrowserUploadApproval({...ns,steps:[{...upload,upload:{assetId:otherAsset.id}}]}),/FILE_FIXTURE_UNAVAILABLE/);
 assert.equal(uploadCount,0);
 async function withPage(runSteps:Step[],fn:(page:any,policy:any,guard:any)=>Promise<void>,providedApproval?:unknown,signal?:AbortSignal){
  const policy=await assertBrowserFileRunPolicy({...ns,steps:runSteps,approval:providedApproval,protectedRuntime:false});assert(policy);
  const args=await browserFileNetworkLaunchArgs(policy.origins);const downloadsPath=await createBrowserFileDirectory();const browser=await launchChromium({downloadsPath,args});let guard:Awaited<ReturnType<typeof attachBrowserFileRequestGuard>>|undefined;
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});const page=await context.newPage();
  try{guard=await attachBrowserFileRequestGuard({browser,context,page,policy,downloadsPath,signal});await page.goto(origin+'/');await fn(page,policy,guard);}
  finally{await guard?.dispose();await context.close().catch(()=>undefined);await browser.close();await removeBrowserFileDirectory(downloadsPath);}
  await assert.rejects(readdir(downloadsPath));
 }
 await withPage(steps,async(page,policy,guard)=>{
  const up=await runBrowserUpload(page,upload,policy,guard);assert.equal(up.verdict,'PASS');assert.equal(up.assetId,asset.id);
  await page.locator('#submit').click();await page.locator('#status').getByText('Uploaded '+payload.length).waitFor();
  const dl=await runBrowserDownload(page,download,policy,guard);assert.deepEqual(dl,{kind:'DOWNLOAD',verdict:'PASS',code:'FILE_ASSERTION_MATCH',mime:'NOT_VERIFIED',sizeBytes:payload.length,filenameMatched:true,hashMatched:true});
  guard.assertHealthy(true);
 },approval);
 assert.equal(uploadCount,1);assert.deepEqual(received,payload);
 const wrong:Step={...download,download:{...download.download!,sha256:'0'.repeat(64)}};
 await withPage([wrong],async(page,policy,guard)=>{await assert.rejects(runBrowserDownload(page,wrong,policy,guard),e=>e instanceof BrowserFileError&&e.wrighttestAssertion&&e.file?.hashMatched===false);});
 for(const route of ['/large','/chunked','/redirect','/unsafe']){
  await withPage([download],async(page,policy,guard)=>{
   // Chromium normalizes suggested names from ordinary Content-Disposition,
   // so unsafe raw response names must be detected before consuming the file.
   await page.locator('#download').evaluate((a:HTMLAnchorElement,path:string)=>a.href=path,route);
   await assert.rejects(runBrowserDownload(page,download,policy,guard),e=>e instanceof BrowserFileError&&e.file?.verdict==='ERROR');
  });
 }
 const slow:Step={...download,options:{timeout:600}};
 await withPage([slow],async(page,policy,guard)=>{await page.locator('#download').evaluate((a:HTMLAnchorElement)=>a.href='/slow');await assert.rejects(runBrowserDownload(page,slow,policy,guard),e=>e instanceof BrowserFileError&&e.file?.verdict==='ERROR');});
 const controller=new AbortController();
 await withPage([download],async(page,policy,guard)=>{await page.locator('#download').evaluate((a:HTMLAnchorElement)=>a.href='/slow');const timer=setTimeout(()=>controller.abort(),300);try{await assert.rejects(runBrowserDownload(page,download,policy,guard),e=>e instanceof BrowserFileError&&e.file?.verdict==='ERROR');}finally{clearTimeout(timer);}},undefined,controller.signal);
 assert.equal(otherCount,0);assert.equal(uploadCount,1);
 // A formerly ordinary scoped target becoming protected cannot fall back.
 await prisma.browserIsolationConfiguration.create({data:{...ns,enabled:true,origins:[origin],expiresAt:new Date(Date.now()+3600000),updatedById:user.id}});
 await assert.rejects(assertBrowserFileRunPolicy({...plan,protectedRuntime:false,approval}),/FILE_PROTECTED_UNSUPPORTED/);
 await prisma.browserIsolationConfiguration.delete({where:{projectId_environmentId:ns}});
 await prisma.securityConfiguration.update({where:{projectId_environmentId:ns},data:{revision:{increment:1}}});
 await assert.rejects(assertBrowserFileRunPolicy({...plan,protectedRuntime:false,approval}),/FILE_UPLOAD_APPROVAL_REQUIRED/);
 await revokeBrowserFileFixture(ns,user.id,asset.id);
 await assert.rejects(assertBrowserFileRunPolicy({...plan,protectedRuntime:false,approval}),/FILE_FIXTURE_UNAVAILABLE/);
 assert.equal((await listBrowserFileFixtures(ns)).length,0);
 assert.equal((await prisma.browserFileFixture.findUniqueOrThrow({where:{id:asset.id}})).content,null);
 await prisma.browserFileFixture.update({where:{id:otherAsset.id},data:{expiresAt:new Date(Date.now()-1000)}});
 await expireBrowserFileFixtures();assert.equal((await prisma.browserFileFixture.findUniqueOrThrow({where:{id:otherAsset.id}})).content,null);
});
test.after(async()=>{await prisma.$disconnect();});
