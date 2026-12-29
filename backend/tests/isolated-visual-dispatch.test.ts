import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {chromium} from 'playwright';import {visualPngDimensions,compareVisualPng} from '../src/services/visual-image';
const {installVisualDispatch}=require('../isolated-browser/visual-capture.cjs') as {installVisualDispatch:(take:(guid:string,kind:string)=>any,complete:(nonce:string,metrics:any)=>void,fail:()=>void,compare:(actual:Buffer,baseline:Buffer,threshold:number)=>Promise<any>)=>()=>void};
test('pinned real Playwright server returns only empty sentinel for armed Page/ElementHandle and denies unarmed or replay',async t=>{
 const configured=process.env.PLAYWRIGHT_EXECUTABLE_PATH;const candidates=[configured,chromium.executablePath(),'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter((x):x is string=>!!x&&fs.existsSync(x));
 assert.ok(candidates.length,'Install pinned browser or set PLAYWRIGHT_EXECUTABLE_PATH');
 const server=await chromium.launchServer({executablePath:candidates[0],headless:true});t.after(()=>server.close());const browser=await chromium.connect(server.wsEndpoint());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:160,height:100}});await page.setContent('<style>body{margin:0}#panel{width:80px;height:40px;background:#a00}</style><div id="panel"></div>');const panel=await page.locator('#panel').elementHandle();assert.ok(panel);
 const sourcePage=await page.screenshot(),sourceElement=await panel!.screenshot();let arm:any,result:any,denied=0,raw:Buffer|undefined;
 const uninstall=installVisualDispatch((guid,kind)=>{if(!arm||arm.guid!==guid||arm.kind!==kind)return null;const item=arm;arm=null;return item;},(nonce,metrics)=>{result={nonce,...metrics};},()=>{denied++;arm=null;},async(actual,baseline,threshold)=>{raw=actual;const r=await compareVisualPng(actual,baseline,threshold);r.diff?.fill(0);return {width:r.width,height:r.height,diffPixels:r.diffPixels};});t.after(uninstall);
 const setArm=(target:any,kind:string,baseline:Buffer)=>{arm={guid:target._guid,kind,nonce:kind,bytes:Buffer.from(baseline),...visualPngDimensions(baseline),pixelThreshold:.1,expiry:Date.now()+10000};};
 await assert.rejects(page.screenshot());assert.equal(denied,1);
 setArm(page,'Page',sourcePage);assert.equal((await page.screenshot()).length,0);assert.deepEqual(result,{nonce:'Page',width:160,height:100,diffPixels:0});assert.ok(raw?.every(b=>b===0));
 await assert.rejects(page.screenshot());assert.equal(denied,2);
 await page.locator('#panel').evaluate(e=>(e as HTMLElement).style.background='#00a');setArm(panel,'ElementHandle',sourceElement);assert.equal((await panel!.screenshot()).length,0);assert.equal(result.nonce,'ElementHandle');assert.equal(result.diffPixels,3200);assert.ok(raw?.every(b=>b===0));
 setArm(page,'Page',sourcePage);await assert.rejects(panel!.screenshot());assert.equal(denied,3);
});
