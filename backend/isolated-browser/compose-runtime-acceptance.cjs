'use strict';
// Executed inside the disposable backend container, not bundled in the image.
const assert=require('node:assert/strict');
const {launchIsolatedBrowser}=require('/app/backend/dist/src/services/isolated-browser-runtime.js');
const [a,b]=String(process.env.WT_COMPOSE_TEST_ORIGINS||'').split(',');
assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME,'compose');assert(a&&b&&a!==b);
const deadline=()=>new Date(Date.now()+45000);
async function session(origin,other,checkText){const runtime=await launchIsolatedBrowser({origins:[origin],deadlineAt:deadline(),requestBudget:12});try{
 const context=await runtime.browser.newContext({serviceWorkers:'block'});const page=await context.newPage();
 await context.route('**/*',async r=>{if(new URL(r.request().url()).origin!==origin){await r.abort();return;}const response=await r.fetch({maxRedirects:0,maxRetries:0,timeout:5000});await r.fulfill({response});});
 const response=await page.goto(origin,{timeout:10000});assert.equal(response.status(),200);if(checkText)assert.match(await page.locator('body').innerText(),checkText);
 // The test intentionally bypasses the route guard using the remote context's
 // request client. Only the exact pinned gateway job can reach its fixture.
 let denied=false;try{const bad=await context.request.get(other,{timeout:3000,maxRedirects:0,maxRetries:0});denied=bad.status()===403;}catch{denied=true;}assert(denied,'unapproved cross-fixture request');
 await context.close();console.log('approved route.fetch PASS; cross-origin gateway deny PASS');
 }finally{await runtime.close();}}
(async()=>{await session(a,b,process.env.WT_CI_FIXTURE_TEXT==='1'?/Fixture A/:null);await session(b,a,process.env.WT_CI_FIXTURE_TEXT==='1'?/Fixture B/:null);const ctrl=new AbortController();const runtime=await launchIsolatedBrowser({origins:[a],deadlineAt:deadline(),requestBudget:2,signal:ctrl.signal});ctrl.abort();await runtime.close();console.log('sequential sessions + cancellation cleanup ACK PASS');})().catch(e=>{console.error('Compose isolated runtime acceptance failed:',e.name,e.message);process.exit(1);});
