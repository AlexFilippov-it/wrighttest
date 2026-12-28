
const fs=require('node:fs');const crypto=require('node:crypto');const cp=require('node:child_process');const path=require('node:path');
const dotenv=require('dotenv');const e=dotenv.parse(fs.readFileSync('.env.compose-v060'));
const testName='wrighttest-v060-compose';
const reader=crypto.randomBytes(18).toString('hex');
const sql="CREATE ROLE fixture_reader LOGIN PASSWORD '"+reader+"' NOSUPERUSER NOCREATEDB NOCREATEROLE; CREATE TABLE fixture (id integer primary key, price integer not null); INSERT INTO fixture VALUES (42,15000); GRANT CONNECT ON DATABASE fixture TO fixture_reader; GRANT USAGE ON SCHEMA public TO fixture_reader; GRANT SELECT ON fixture TO fixture_reader;";
cp.execFileSync('docker',['exec','-i',testName+'-private-sql-1','psql','-v','ON_ERROR_STOP=1','-U','postgres','-d','fixture'],{input:sql,stdio:['pipe','ignore','pipe']});
const script=fs.readFileSync('scripts/fixtures/v060/seed.cjs','utf8');
const ids=JSON.parse(cp.execFileSync('docker',['exec','-i',testName+'-backend-1','node','-e',script],{input:JSON.stringify({email:e.ADMIN_EMAIL,cookie:e.WT_FIXTURE_COOKIE,reader}),encoding:'utf8'}).trim().split('\n').at(-1));
const base='http://127.0.0.1:55171';
async function req(method,url,body,token){
 const r=await fetch(base+url,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await r.json();if(!r.ok)throw Error(method+' '+url+' HTTP '+r.status+' '+(data.error||data.code||''));return data;
}
(async()=>{
 const login=await req('POST','/auth/login',{email:e.ADMIN_EMAIL,password:e.ADMIN_PASSWORD});
 const root='/projects/'+ids.projectId+'/ci-tokens';
 const make=async (kind,targetId)=>req('POST',root,{projectId:ids.projectId,environmentId:ids.environmentId,kind,targetId,name:'Private fixture CI',expiresInDays:1},login.token);
 async function run(kind,target,token,dir){
   const cmd=['cli/dist/index.js','run',kind,'--project',ids.projectId,'--environment',ids.environmentId,'--'+kind,target,'--allow-http-loopback','--timeout','120','--idempotency-key','private-'+crypto.randomUUID(),'--report-dir',dir,'--json'];
   let out='',exit=0;try{out=await new Promise((resolve,reject)=>cp.execFile(process.execPath,cmd,{env:{...process.env,WRIGHTTEST_URL:base,WRIGHTTEST_TOKEN:token},timeout:150000},(err,stdout)=>err?reject(Object.assign(err,{stdout})):resolve(stdout)))}catch(err){out=err.stdout;exit=err.code||2;}
   const summary=JSON.parse(out);console.log(JSON.stringify({exit,verdict:summary.verdict,counts:summary.counts,runId:summary.runId,executionId:summary.executionId}));return {exit,summary};
 }
 const folder=fs.mkdtempSync('output/v060-acceptance/private-run-');const t=await make('suite',ids.suiteId);
 const result=await run('suite',ids.suiteId,t.token,path.join(folder,'suite'));
 const neg=await make('check',ids.negativeId);const n=await run('check',ids.negativeId,neg.token,path.join(folder,'denied'));
 fs.writeFileSync(path.join(folder,'evidence.json'),JSON.stringify({ids,pass:{exit:result.exit,runId:result.summary.runId,verdict:result.summary.verdict,counts:result.summary.counts},negative:{exit:n.exit,runId:n.summary.runId,verdict:n.summary.verdict}},null,2));
 console.log('Evidence '+folder);
 if(result.exit!==0||result.summary.counts.passed!==3||n.exit!==2)process.exitCode=1;
})().catch(e=>{console.error('Acceptance failed',String(e.message).slice(0,200));process.exitCode=1;});
