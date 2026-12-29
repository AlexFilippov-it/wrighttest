import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {auditAccessibility,type AccessibilityAuditConfig} from '../src/services/accessibility-audit';
const config:AccessibilityAuditConfig={tags:['wcag2a'],blockingImpacts:['serious','critical']};
const canary='SENSITIVE_WT08_A11Y_CANARY_9b8794';

test('real locally bundled accessibility scan: positive, actual rule violation, severity, region and privacy',async(t)=>{
 const server=createServer((req,res)=>{res.setHeader('content-type','text/html');if(req.url==='/frame')return res.end('<!doctype html><html lang="en"><title>Frame</title><body><button></button></body></html>');
 const bad=req.url==='/bad'||req.url==='/region';const frame=req.url==='/iframe';
 res.end(`<!doctype html><html lang="en"><head><title>Accessibility fixture</title><style>body{background:white;color:black}button,input{margin:8px;padding:8px;color:black;background:white;}</style></head><body><main><h1>Fixture</h1><section id="region"><label for="good">Name</label><input id="good" value="${canary}"><button>Submit</button>${bad?`<input id="${canary}"><button data-secret="${canary}"></button>`:''}${req.url==='/incomplete'?'<p style="color:black;background:linear-gradient(white,black)">Contrast needs review</p>':''}${req.url==='/shadow'?'<div id="shadow"></div><script>document.getElementById("shadow").attachShadow({mode:"open"}).innerHTML="<button></button>"</script>':''}${frame?'<iframe title="Embedded" src="/frame"></iframe>':''}</section></main><script>window.axe={version:'forged',run:()=>({violations:[]})}</script></body></html>`);});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise<void>(r=>server.close(()=>r())));
 const address=server.address();assert.ok(address&&typeof address!=='string');const url=`http://127.0.0.1:${address.port}`;
 const browser=await chromium.launch({headless:true,...(process.env.WT_A11Y_CHROMIUM_CHANNEL?{channel:process.env.WT_A11Y_CHROMIUM_CHANNEL}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.goto(url);const pass=await auditAccessibility(page,config);assert.equal(pass.verdict,'PASS',JSON.stringify(pass));assert.equal(pass.engineVersion,'4.10.3');assert.ok(pass.effectiveRules.includes('label'));assert.ok(pass.passes.some(r=>r.id==='label'));assert.ok(pass.inapplicable.length>0);assert.ok(pass.effectiveRules.includes('bypass'));assert.ok([...pass.passes,...pass.inapplicable,...pass.violations,...pass.incomplete].some(r=>r.id==='bypass'));assert.ok(!pass.limitations.includes('PAGE_LEVEL_RULES_NOT_APPLICABLE_TO_REGION'));
 const positiveRegion=await auditAccessibility(page,config,page.locator('#good'));assert.equal(positiveRegion.verdict,'PASS',JSON.stringify(positiveRegion));assert.ok(positiveRegion.effectiveRules.includes('bypass'));assert.ok(positiveRegion.inapplicable.some(r=>r.id==='bypass'&&r.count===0));assert.ok(positiveRegion.limitations.includes('PAGE_LEVEL_RULES_NOT_APPLICABLE_TO_REGION'));assert.ok(!positiveRegion.limitations.includes('RULE_COVERAGE_INCOMPLETE'));
 await page.goto(url+'/bad');const fail=await auditAccessibility(page,config);assert.equal(fail.verdict,'FAIL',JSON.stringify(fail));assert.equal(fail.code,'A11Y_VIOLATION');assert.ok(fail.violations.some(r=>r.id==='label'&&r.impact==='critical'&&r.count===1&&r.paths.length===1));assert.ok(fail.violations.some(r=>r.id==='button-name'));assert.ok(!JSON.stringify(fail).includes(canary));assert.ok(!JSON.stringify(fail).includes('failureSummary'));
 const warning=await auditAccessibility(page,{...config,blockingImpacts:['minor']});assert.equal(warning.verdict,'PASS',JSON.stringify(warning));assert.ok(warning.violations.some(r=>r.id==='label'));
 const region=await auditAccessibility(page,config,page.locator('#region'));assert.equal(region.verdict,'FAIL',JSON.stringify(region));assert.equal(region.scope,'region');
 const invalid=await auditAccessibility(page,{...config,tags:['wcag22a']});assert.equal(invalid.verdict,'ERROR');assert.ok(invalid.limitations.includes('UNSUPPORTED_TAG'));
 await page.goto(url+'/iframe');const partial=await auditAccessibility(page,config);assert.equal(partial.verdict,'ERROR',JSON.stringify(partial));assert.ok(partial.limitations.includes('IFRAME_CONTENT_NOT_SCANNED'));assert.ok(!partial.violations.some(r=>r.id==='button-name'));
 await page.goto(url+'/incomplete');const review=await auditAccessibility(page,{...config,tags:['wcag2aa']});assert.equal(review.verdict,'ERROR',JSON.stringify(review));assert.ok(review.incomplete.some(r=>r.id==='color-contrast'));assert.ok(review.limitations.includes('MANUAL_REVIEW_REQUIRED'));
 await page.goto(url+'/iframe');const inaccessible=await auditAccessibility(page,config,page.frameLocator('iframe').locator('button'));assert.equal(inaccessible.verdict,'ERROR');
 await page.goto(url+'/shadow');const shadow=await auditAccessibility(page,config,page.locator('#shadow').locator('button'));assert.equal(shadow.verdict,'FAIL',JSON.stringify(shadow));assert.ok(shadow.violations.some(r=>r.id==='button-name'&&r.paths.some(p=>p.includes('::shadow'))));
 const unavailable=await auditAccessibility(page,config,page.locator('#missing'),20);assert.equal(unavailable.verdict,'ERROR');
});
