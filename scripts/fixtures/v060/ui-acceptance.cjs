
const fs=require('node:fs');const path=require('node:path');const cp=require('node:child_process');const http=require('node:http');const {chromium}=require('playwright');const dotenv=require('dotenv');
const e=dotenv.parse(fs.readFileSync('.env.compose-v060'));
const ids=JSON.parse(fs.readFileSync('output/v060-acceptance/private-run-gVI8xr/evidence.json'));
const root=path.resolve('output/v060-acceptance');
const gallery=path.resolve('docs/release/v0.6.0/screenshots');fs.mkdirSync(gallery,{recursive:true});
for(const p of ['run-56MBU7/pass','run-56MBU7/fail','private-run-gVI8xr/suite']){
 cp.execFileSync('allure',['generate',path.join(root,p,'allure-results'),'--clean','-o',path.join(root,p,'allure-report')],{stdio:['ignore','ignore','pipe']});
}
const mimes={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=http.createServer((req,res)=>{try{const p=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));if(!p.startsWith(root+path.sep))throw Error();res.setHeader('content-type',mimes[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).on('error',()=>{res.statusCode=404;res.end();}).pipe(res);}catch{res.statusCode=404;res.end();}});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({viewport:{width:1440,height:900},locale:'en-US',acceptDownloads:true});const page=await context.newPage();page.setDefaultTimeout(20000);
 try{
  const port=server.address().port;
  for(const [label,p]of [['allure-pass','private-run-gVI8xr/suite'],['allure-fail','run-56MBU7/fail']]){
   await page.goto('http://127.0.0.1:'+port+'/'+p+'/allure-report/index.html');await page.locator('.widget').first().waitFor({timeout:15000}).catch(()=>{});await page.screenshot({path:path.join(gallery,label+'.png')});
  }
  if(process.env.ALLURE_ONLY==='1'){console.log('Allure HTML screenshots captured');return;}
  const base='http://127.0.0.1:55170';await page.goto(base+'/login',{waitUntil:'domcontentloaded'});
  await page.locator('input[autocomplete=username]').fill(e.ADMIN_EMAIL);await page.locator('input[type=password]').fill(e.ADMIN_PASSWORD);await page.locator('button[type=submit]').click();await page.waitForURL(u=>!u.pathname.includes('/login'));
  await page.goto(base+'/projects/'+ids.ids.projectId+'/ci');await page.getByText('Configure CI execution',{exact:true}).waitFor();console.log('CI page rendered');await page.getByRole('combobox',{name:'Environment'}).click();await page.locator('.ant-select-item-option-content').filter({hasText:'Private staging'}).first().click();console.log('Environment selected');
  await page.getByRole('combobox',{name:'Check or Suite'}).click();await page.locator('.ant-select-item-option-content').filter({hasText:'Private Browser → API → SQL'}).first().click();console.log('Suite selected');
  await page.getByText('CLI command',{exact:true}).waitFor();await page.getByRole('textbox',{name:'Token name'}).fill('Local CI quality gate');await page.getByRole('textbox',{name:'Token name'}).blur();await page.waitForTimeout(300);await page.screenshot({path:path.join(gallery,'ci-settings.png')});
  if(process.env.SCREENSHOT_ONLY==='1'){await page.getByText('Private execution',{exact:true}).evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));await page.waitForTimeout(300);await page.screenshot({path:path.join(gallery,'private-settings.png')});console.log('CI and private configuration screenshots captured');return;}
  await page.getByRole('textbox',{name:'Token name'}).fill('UI acceptance temporary');
  console.log('CLI snippet visible');await page.getByRole('button',{name:'Create CI token',exact:true}).click();await page.getByText('CI token created',{exact:true}).waitFor();console.log('Token displayed');
  // One-time secret is not printed, copied, or captured in a screenshot.
  await page.getByRole('button',{name:'Done',exact:true}).click();const row=page.getByRole('row').filter({hasText:'UI acceptance temporary'});await row.getByRole('button',{name:'Revoke',exact:true}).click();await page.getByRole('button',{name:'OK',exact:true}).click();await row.getByText('Revoked',{exact:true}).waitFor();
  await page.goto(base+'/projects/'+ids.ids.projectId+'/suite-runs/'+ids.pass.runId);await page.getByRole('button',{name:'Download JUnit'}).waitFor();await page.getByRole('button',{name:'Download JUnit'}).waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Download JUnit')&&!b.disabled));
  await page.screenshot({path:path.join(gallery,'private-suite-run.png')});
  const [j]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download JUnit'}).click()]);await j.saveAs(path.join(root,'ui-junit.xml'));
  const [a]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download Allure results'}).click()]);await a.saveAs(path.join(root,'ui-allure-results.zip'));
  console.log('Chrome UI PASS: CI token form + revoke, run detail, JUnit and Allure zip downloads, 4 screenshots.');
 }finally{await browser.close();server.close();}
})().catch(err=>{console.error('UI test failed:',String(err.message).split('\n')[0],String(err.stack).split('\n').filter(l=>l.includes('ui-acceptance.cjs')).slice(-2).join(' '));process.exitCode=1;server.close();});
