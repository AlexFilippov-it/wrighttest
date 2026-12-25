'use strict';
const assert=require('node:assert/strict');
const {launchIsolatedBrowser}=require('/app/backend/dist/src/services/isolated-browser-runtime.js');
assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME,'compose');
const a=String(process.env.WT_COMPOSE_TEST_ORIGINS||'').split(',')[0];assert(a);
(async()=>{const r=await launchIsolatedBrowser({origins:[a],deadlineAt:new Date(Date.now()+45000),requestBudget:5});
 if(process.env.WT_COMPOSE_RESTART_PHASE==='before'){
  const context=await r.browser.newContext();await context.addCookies([{name:'old_job_marker',value:'synthetic',url:a}]);
  console.log('LEASE_READY');await new Promise((ok,no)=>{const t=setTimeout(()=>no(Error('restart did not disconnect lease')),15000);r.browser.once('disconnected',()=>{clearTimeout(t);ok();});});
  assert(!r.browser.isConnected());await assert.rejects(r.close());console.log('old lease disconnected and missing cleanup ACK denied PASS');
 }else if(process.env.WT_COMPOSE_RESTART_PHASE==='after'){
  try{const c=await r.browser.newContext();assert.equal((await c.cookies()).length,0);const page=await c.newPage();const response=await page.goto(a,{timeout:10000});assert.equal(response.status(),200);await c.close();console.log('fresh isolated job after service restart; cookie absent and GET200 PASS');}finally{await r.close();}
 }else {await r.close();throw Error('invalid acceptance phase');}
})().catch(e=>{console.error('Compose restart acceptance failed:',e.name,e.message);process.exit(1);});
