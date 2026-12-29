#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, rmdir, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const version='1.0.1';
type Verdict='PASS'|'FAIL'|'ERROR'|'PENDING';
type Summary={apiVersion:number;executionId:string;runId:string|null;status:string;verdict:Verdict;runUrl:string|null;counts:{total:number;passed:number;failed:number;broken:number;skipped:number};checks:Array<{name:string;status:string}>};
class CliError extends Error{constructor(public code:number,message:string){super(message);}}
const args=process.argv.slice(2);
const help=`wrighttest ${version}
  wrighttest run check --project ID --environment ID --check ID [--case INDEX] [--wait] [--report-dir DIR]
  wrighttest run suite --project ID --environment ID --suite ID [--wait] [--report-dir DIR]
  wrighttest status --run EXECUTION_ID
  wrighttest cancel --run EXECUTION_ID
  wrighttest report --run EXECUTION_ID --output DIR
  WRIGHTTEST_URL: server API base (include /api if used by the reverse proxy)
  WRIGHTTEST_TOKEN: scoped CI token via masked secret; never pass it in arguments.
  --timeout 900 --network-timeout 15 --commit SHA --ref REF --idempotency-key KEY
  --provider github|gitlab|other --pipeline ID --job ID --job-url URL
  --async launches but returns 2, not a quality gate.
  --allow-http-loopback explicitly permits local fixture HTTP only.
  --json machine-readable result on stdout, other messages on stderr.
`;
function invalid(message:string):never{throw new CliError(3,message);}
function envBase(allowHttp:boolean){
  let base:URL;
  try{base=new URL(process.env.WRIGHTTEST_URL??'');}catch{return invalid('Configure WRIGHTTEST_URL with the server API base.');}
  if(base.username||base.password||base.search||base.hash||!(base.protocol==='https:'||allowHttp&&base.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(base.hostname)))invalid('HTTPS is required; HTTP is allowed only for explicitly selected loopback fixtures.');
  return base.href.replace(/\/+$/,'');
}
function number(raw:string|undefined,def:number,low:number,high:number){const n=raw===undefined?def:Number(raw);if(!Number.isSafeInteger(n)||n<low||n>high)invalid('Invalid timeout or case index.');return n;}
function required(raw:string|undefined,label:string){if(!raw||!/^[A-Za-z0-9_-]{1,128}$/.test(raw))invalid('Specify a valid '+label+'.');return raw;}
function summary(value:unknown):Summary{
  const v=value as Partial<Summary>;
  if(!v||v.apiVersion!==1||typeof v.executionId!=='string'||!['PASS','FAIL','ERROR','PENDING'].includes(v.verdict??'')||!v.counts||!Array.isArray(v.checks))throw new CliError(2,'Server returned an incompatible execution result.');
  return v as Summary;
}
const pause=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
let currentId:string|undefined;
let invocationKey:string|undefined;
let interrupted=false;
process.on('SIGINT',()=>{interrupted=true;});
process.on('SIGTERM',()=>{interrupted=true;});
async function main(){
  if(args.includes('--version')){console.log(version);return 0;}
  if(args.length===0||args.includes('--help')||args[0]==='help'){console.log(help);return 0;}
  let parsed;
  try{parsed=parseArgs({args,allowPositionals:true,strict:true,options:{
    project:{type:'string'},environment:{type:'string'},suite:{type:'string'},check:{type:'string'},case:{type:'string'},wait:{type:'boolean'},async:{type:'boolean'},timeout:{type:'string'},'network-timeout':{type:'string'},commit:{type:'string'},ref:{type:'string'},
    'idempotency-key':{type:'string'},'report-dir':{type:'string'},run:{type:'string'},output:{type:'string'},provider:{type:'string'},pipeline:{type:'string'},job:{type:'string'},'job-url':{type:'string'},'allow-http-loopback':{type:'boolean'},json:{type:'boolean'}}});}catch{return invalid('Unknown or invalid arguments. See --help.');}
  const {values:v,positionals:p}=parsed;
  const [cmd,kind]=p;
  if(!['run','status','report','cancel'].includes(cmd)||cmd==='run'&&(!['check','suite'].includes(kind)||p.length!==2)||cmd!=='run'&&p.length!==1)invalid('Expected run check, run suite, status, cancel or report.');
  if(v.wait&&v.async)invalid('--wait and --async are mutually exclusive.');
  const base=envBase(!!v['allow-http-loopback']);
  const token=process.env.WRIGHTTEST_TOKEN;
  if(!token||!/^wtc_[A-Za-z0-9_-]{30,}$/.test(token))invalid('Set a scoped WRIGHTTEST_TOKEN in the environment.');
  const timeout=number(v.timeout,900,1,86400)*1000,netTimeout=number(v['network-timeout'],15,1,120)*1000;
  let deadline=Date.now()+timeout;
  async function request(path:string,body?:object):Promise<unknown>{
    for(let i=0;i<3;i++){
      if(interrupted||Date.now()>=deadline)throw new CliError(2,'Wait interrupted or timeout reached.');
      try{
        const r=await fetch(base+'/v1/executions'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'manual',signal:AbortSignal.timeout(Math.max(1,Math.min(netTimeout,deadline-Date.now())))});
        if(r.status>=300&&r.status<400)throw new CliError(2,'Redirect refused; check the configured API base.');
        if(r.status===429||r.status>=500){if(i<2){await pause(300*(i+1));continue;}throw new CliError(2,'Server unavailable (HTTP '+r.status+').');}
        if(!r.ok){
          if(r.status===409&&body&&i<2){const data=await r.json().catch(()=>({}));if(data.error==='RETRY_SAME_KEY'){await pause(500*(i+1));continue;}}
          throw new CliError(2,'Server rejected the operation (HTTP '+r.status+').');
        }
        const text=await r.text();if(text.length>16*1024*1024)throw new CliError(2,'Response exceeds the size limit.');
        try{return JSON.parse(text);}catch{throw new CliError(2,'Invalid server response.');}
      }catch(e){if(e instanceof CliError)throw e;if(i===2)throw new CliError(2,'Network request failed.');await pause(300*(i+1));}
    }
    throw new CliError(2,'Request retry limit reached.');
  }
  async function exportReport(id:string,destination:string){
    const bundle=await request('/'+encodeURIComponent(id)+'/report') as {apiVersion:number;files:Record<string,string>};
    if(bundle.apiVersion!==1||!bundle.files||typeof bundle.files['summary.json']!=='string'||typeof bundle.files['junit.xml']!=='string')throw new CliError(2,'Invalid report manifest.');
    const entries=Object.entries(bundle.files);
    if(entries.length>500||entries.some(([name,data])=>!(/^summary\.json$|^junit\.xml$|^allure-results\/[0-9a-f-]{36}-result\.json$/.test(name))||typeof data!=='string')||entries.reduce((n,[,data])=>n+Buffer.byteLength(data),0)>16*1024*1024)throw new CliError(2,'Unsafe or oversized report manifest.');
    const output=resolve(destination);let temp:string|undefined;
    try{
      await mkdir(dirname(output),{recursive:true,mode:0o700});
      try{const info=await lstat(output);if(!info.isDirectory()||info.isSymbolicLink()||(await readdir(output)).length)throw new CliError(2,'Report directory must be new or empty.');await rmdir(output);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
      temp=await mkdtemp(join(dirname(output),'.wrighttest-report-'));
      await mkdir(join(temp,'allure-results'),{mode:0o700});
      for(const [name,data]of entries)await writeFile(join(temp,name),data,{flag:'wx',mode:0o600});
      await rename(temp,output);temp=undefined;
      console.error('Reports saved: '+output);
    }catch(e){if(e instanceof CliError)throw e;throw new CliError(2,'Unable to write the report directory.');}
    finally{if(temp)await rm(temp,{recursive:true,force:true});}
  }
  const compatible=await request('/version') as {apiVersion:number,version:string};
  if(compatible.apiVersion!==1||!/^(?:0\.(?:6|7|8|9)\.|1\.0\.)/.test(compatible.version))throw new CliError(2,'Incompatible server; WrightTest v0.6.x, v0.7.x, v0.8.x, v0.9.x or v1.0.x API is required.');
  let s:Summary;let waitFailure=false;
  if(cmd==='run'){
    const project=required(v.project,'project ID'),environment=required(v.environment,'environment ID'),target=required(kind==='suite'?v.suite:v.check,kind+' ID');
    const key=v['idempotency-key']??randomUUID();invocationKey=key;
    if(!/^[A-Za-z0-9_.:/@+-]{8,200}$/.test(key))invalid('Invalid idempotency key.');
    if(v.case!==undefined&&kind!=='check')invalid('A Suite uses stored data case mappings.');
    if(v.provider&&!['github','gitlab','other'].includes(v.provider))invalid('Invalid provider.');
    const metadata={source:v.provider?'CI':'CLI',...(v.provider?{provider:v.provider}:{}),...(v.commit?{commit:v.commit}:{}),...(v.ref?{ref:v.ref}:{}),...(v.pipeline?{pipelineId:v.pipeline}:{}),...(v.job?{jobId:v.job}:{}),...(v['job-url']?{jobUrl:v['job-url']}:{})};
    s=summary(await request('',{projectId:project,environmentId:environment,kind,targetId:target,...(v.case!==undefined?{dataCaseIndex:number(v.case,0,0,99)}:{}),idempotencyKey:key,metadata}));
    currentId=s.executionId;console.error('Execution: '+currentId+'; native run: '+(s.runId??'unavailable'));
    if(!v.async){
      let prior='';
      while(s.verdict==='PENDING'){
        if(prior!==s.status){console.error(s.status);prior=s.status;}
        await pause(1000);try{s=summary(await request('/'+encodeURIComponent(currentId)));}catch{waitFailure=true;console.error('Waiting interrupted or unavailable; the native run may still be active. Resume with --run '+currentId);break;}
      }
    }
  }else{
    currentId=required(v.run,'execution ID');
    if(cmd==='cancel'){await request('/'+encodeURIComponent(currentId)+'/cancel',{});console.error('Cancellation requested: '+currentId);return 2;}
    s=summary(await request('/'+encodeURIComponent(currentId)));
  }
  let exportFailed=false;
  const dest=cmd==='report'?v.output:v['report-dir'];
  if(cmd==='report'&&!dest)invalid('Specify --output.');
  if(dest){
    deadline=Date.now()+netTimeout*3;
    try{await exportReport(s.executionId,dest);}catch(e){exportFailed=true;console.error(e instanceof CliError?e.message:'Report failed.');}
  }
  if(v.json)console.log(JSON.stringify({...s,reportFailed:exportFailed,waitInterrupted:waitFailure}));
  else{
    console.log(s.verdict+' | '+s.counts.passed+'/'+s.counts.total+' passed; '+s.counts.failed+' failed, '+s.counts.broken+' broken, '+s.counts.skipped+' skipped');
    for(const c of s.checks)console.log(c.name+': '+c.status);
    if(s.runUrl)console.log('Run URL: '+s.runUrl);
  }
  if(exportFailed||waitFailure||s.verdict==='PENDING'||v.async)return 2;
  return s.verdict==='PASS'?0:s.verdict==='FAIL'?1:2;
}
main().then(code=>{process.exitCode=code;}).catch(e=>{
  console.error(e instanceof CliError?e.message:'Unexpected CLI failure.');
  if(currentId)console.error('Resume with --run '+currentId);
  else if(invocationKey)console.error('Retry with the same --idempotency-key '+invocationKey);
  process.exitCode=e instanceof CliError?e.code:2;
});
