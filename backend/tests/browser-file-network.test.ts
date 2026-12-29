import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {lookup} from 'node:dns/promises';
import {browserFileNetworkLaunchArgs} from '../src/services/browser-files';
import {launchChromium} from '../src/utils/browser';
const resolver=(records:Array<{address:string;family:number}>)=> (async()=>records) as unknown as typeof lookup;
const denied=/FILE_NETWORK_DESTINATION_DENIED/;
test('ordinary file network pins public addresses and denies local, mixed and cloud metadata aliases',async()=>{
 const env={NODE_ENV:'production'};
 const origin='https://fixture.example';
 const args=await browserFileNetworkLaunchArgs([origin],resolver([{address:'203.0.113.1',family:4}]),env).catch(()=>null);
 assert.equal(args,null); // documentation range is not a public target
 const valid=await browserFileNetworkLaunchArgs([origin],resolver([{address:'8.8.8.8',family:4}]),env);
 assert.ok(valid.includes('--host-resolver-rules=MAP fixture.example 8.8.8.8, MAP * ~NOTFOUND'));
 assert.ok(valid.includes('--no-proxy-server'));
 for(const address of ['127.0.0.1','10.200.1.3','169.254.169.254','168.63.129.16','::ffff:168.63.129.16']){
  await assert.rejects(browserFileNetworkLaunchArgs([origin],resolver([{address,family:address.includes(':')?6:4}]),env),denied);
  await assert.rejects(browserFileNetworkLaunchArgs([origin],resolver([{address:'8.8.8.8',family:4},{address,family:address.includes(':')?6:4}]),env),denied);
 }
 await assert.rejects(browserFileNetworkLaunchArgs(['http://10.207.70.3:8080'],resolver([]),env),denied);
 const privateOrigin='https://qa-fixture.example:8443';
 const operator={...env,WRIGHTTEST_PRIVATE_TARGETS:JSON.stringify({web:[{origin:privateOrigin,addresses:['10.207.70.3']}],sql:[]})};
 const pinned=await browserFileNetworkLaunchArgs([privateOrigin],resolver([{address:'10.207.70.3',family:4}]),operator);
 assert.ok(pinned.includes('--host-resolver-rules=MAP qa-fixture.example 10.207.70.3, MAP * ~NOTFOUND'));
 await assert.rejects(browserFileNetworkLaunchArgs(['https://qa-fixture.example:8444'],resolver([{address:'10.207.70.3',family:4}]),operator),denied);
 await assert.rejects(browserFileNetworkLaunchArgs([privateOrigin],resolver([{address:'10.207.70.3',family:4},{address:'10.207.70.4',family:4}]),operator),denied);
});
test('real chromium resolves literal synthetic loopback only with explicit test permission',async()=>{
 const oldNode=process.env.NODE_ENV,oldFlag=process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;
 process.env.NODE_ENV='test';process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK='1';
 let hits=0;
 const server=createServer((req,res)=>{hits++;res.setHeader('content-type','text/html');res.end('<title>File fixture</title>');});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser:Awaited<ReturnType<typeof launchChromium>>|undefined;
 try{
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  await assert.rejects(browserFileNetworkLaunchArgs(['http://alias.example:'+address.port],resolver([{address:'127.0.0.1',family:4}])),denied);
  const args=await browserFileNetworkLaunchArgs([origin]);
  browser=await launchChromium({args});
  const page=await browser.newPage();
  assert.equal((await page.goto(origin))?.status(),200);
  assert.equal(await page.title(),'File fixture');
  assert.ok(hits>=1);
  const before=hits;
  await assert.rejects(page.goto('http://unmapped-fixture.invalid:'+address.port,{timeout:3000}));
  assert.equal(hits,before);
 }finally{
  await browser?.close();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(oldNode===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldNode;
  if(oldFlag===undefined)delete process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK;else process.env.WRIGHTTEST_HTTP_TEST_ALLOW_LOOPBACK=oldFlag;
 }
});
