import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import ipaddr from 'ipaddr.js';
import { chromium, type Browser,type Page,type ElementHandle,type Locator } from 'playwright';
import type {IsolatedVisualReference,IsolatedVisualMetrics} from './visual-types';
import {composeBrowserAvailable,launchComposeBrowser} from './isolated-browser-compose';
import {IsolatedBrowserLaunchError} from './isolated-browser-lifecycle';

const exec = promisify(execFile);
const IMAGE = 'wrighttest-isolated-browser:1.61.0-v2';
const IMAGE_LABEL = 'io.wrighttest.isolated-browser.runtime';
const FIXTURE_LABEL = 'io.wrighttest.isolated-fixture';
const OWN_LABEL = 'io.wrighttest.isolated-browser.job';
type Net = {Name:string; Id:string; Internal:boolean; Driver:string; EnableIPv6:boolean; Options:Record<string,string>; Labels:Record<string,string>; Containers:Record<string,{Name:string;IPv4Address:string}>|null};
type Container = {Id:string;Config:{Labels:Record<string,string>};NetworkSettings:{Networks:Record<string,{IPAddress:string}>}};
type Pin = {origin:string;address:string};
export type IsolatedBrowserOptions = {origins:string[];deadlineAt:Date;requestBudget:number;signal?:AbortSignal;privatePins?:Pin[]};
export type VisualCaptureOptions={type:'png';animations:'disabled';caret:'hide';mask:Locator[];maskColor:'#000000';timeout:number;scale:'css'};
export type IsolatedVisualCompare=(page:Page,target:ElementHandle|undefined,options:VisualCaptureOptions,ref:IsolatedVisualReference,baseline:Buffer)=>Promise<IsolatedVisualMetrics>;
export type IsolatedBrowser = {browser:Browser;close:()=>Promise<void>;compareVisual?:IsolatedVisualCompare};
const error = (stage?:string) => new Error('Isolated Browser unavailable or denied'+(stage?' ('+stage+')':'')+'; no fallback is permitted.');
const safeEnv = () => {
  const keys=['PATH','HOME','USER','DOCKER_CONFIG','DOCKER_CONTEXT','DOCKER_HOST','DOCKER_CERT_PATH','DOCKER_TLS_VERIFY'];
  return Object.fromEntries(keys.flatMap(k=>typeof process.env[k]==='string'?[[k,process.env[k]!]]:[]));
};
async function docker(args:string[],timeout=12000) {
  try {return (await exec('docker',args,{timeout,killSignal:'SIGKILL',maxBuffer:1024*1024,env:safeEnv()})).stdout.trim();}
  catch {throw error();}
}
async function inspectNetwork(name:string):Promise<Net> {
  const [result]=JSON.parse(await docker(['network','inspect',name]));
  if(!result||result.Name!==name)throw error();return result;
}
async function inspectContainer(id:string):Promise<Container> {
  const [result]=JSON.parse(await docker(['container','inspect',id]));if(!result)throw error();return result;
}
function isIsolatedNetwork(network:Net){
  return network.Driver==='bridge'&&network.Internal===true&&!network.EnableIPv6&&network.Options?.['com.docker.network.bridge.gateway_mode_ipv4']==='isolated';
}
function publicAddress(address:string) {
  if(!ipaddr.isValid(address))return false;
  const ip=ipaddr.process(address);
  return ip.range()==='unicast';
}
function requirePublicHostname(origin:string) {
  const u=new URL(origin);
  if(u.origin!==origin||u.protocol!=='https:'||u.port||u.username||u.password||ipaddr.isValid(u.hostname)||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$/i.test(u.hostname)||
    /\.(?:local|localhost|internal|test|invalid|example|home|lan|arpa)$/i.test(u.hostname))throw error();
  return u.hostname;
}
export function isolatedBrowserAvailable(){
  return process.env.WRIGHTTEST_ISOLATED_BROWSER_ENABLED==='1' && (process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME==='compose'?composeBrowserAvailable():process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME==='host'||(process.env.NODE_ENV==='test'&&!process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME));
}
function activeTestNetwork(){
  const network=process.env.WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK;
  if(!network)return undefined;
  if(process.env.NODE_ENV!=='test'||!/^wt-isobrowser-fixture-[a-zA-Z0-9_-]{1,60}$/.test(network))throw error();
  return network;
}
async function pinOrigins(origins:string[],fixture?:Net):Promise<Pin[]>{
  if(!Array.isArray(origins)||!origins.length||origins.length>64||new Set(origins).size!==origins.length)throw error();
  return Promise.all(origins.map(async origin=>{
    if(typeof origin!=='string'||origin.length>1024)throw error();
    const u=new URL(origin);
    if(u.origin!==origin||u.username||u.password)throw error();
    if(fixture){
      if(!(u.protocol==='http:'||u.protocol==='https:'&&!u.port)||!net.isIPv4(u.hostname)||ipaddr.parse(u.hostname).range()!=='private')throw error();
      const entry=Object.entries(fixture.Containers??{}).find(([,v])=>v.IPv4Address.split('/')[0]===u.hostname);
      if(!entry)throw error();
      const container=await inspectContainer(entry[0]);
      if(container.Config.Labels?.[FIXTURE_LABEL]!=='1'||container.NetworkSettings.Networks[fixture.Name]?.IPAddress!==u.hostname)throw error();
      return {origin,address:u.hostname};
    }
    const hostname=requirePublicHostname(origin);
    const records=await lookup(hostname,{all:true,verbatim:true});
    if(!records.length||records.some(r=>!publicAddress(r.address)))throw error();
    const address=records.find(r=>r.family===4)?.address;
    if(!address||!net.isIPv4(address))throw error();
    return {origin,address};
  }));
}

const sleep=(duration:number)=>new Promise<void>(resolve=>setTimeout(resolve,duration));
async function waitReady(name:string,deadline:number,signal?:AbortSignal){
  while(Date.now()<deadline&&!signal?.aborted){
    const text=await docker(['logs','--tail','5',name],1000).catch(()=>'');
    const line=text.split('\n').find(s=>s==='READY'||/^READY [0-9]{1,5} \/[a-zA-Z0-9_-]+$/.test(s));
    if(line)return line;
    await sleep(100);
  }
  throw error();
}

// No gateway port or browser control port is published. A single trusted
// local WebSocket client is connected via docker exec stdio to the remote
// Playwright control server bound to the container's own loopback.
async function startControlRelay(name:string,port:string) {
  let child:ChildProcess|undefined;
  const sockets=new Set<net.Socket>();
  let used=false;let failed=false;
  const server=net.createServer(socket=>{
    if(used||failed){socket.destroy();return;}
    used=true;sockets.add(socket);
    socket.once('close',()=>{sockets.delete(socket);child?.kill('SIGTERM');});
    child=spawn('docker',['exec','-i',name,'node','/runtime/relay.cjs',port],{stdio:['pipe','pipe','ignore'],env:safeEnv()});
    child.once('error',()=>socket.destroy());
    child.once('exit',()=>socket.destroy());
    child.stdin!.on('error',()=>socket.destroy());socket.on('error',()=>child?.kill('SIGTERM'));
    socket.pipe(child.stdin!);child.stdout!.pipe(socket);
    server.close();
  });
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());
  });
  const a=server.address();if(!a||typeof a==='string')throw error();
  return {port:a.port,close:()=>{failed=true;for(const socket of sockets)socket.destroy();server.close();child?.kill('SIGTERM');}};
}

/**
 * Operator-host Docker runner, explicitly enabled. Containers contain only
 * Playwright code and browsers, no host files, Docker socket or backend store
 * credentials. Docker's isolated internal bridge has neither a host gateway
 * nor external route. Only a trusted, IPv4 forwarding-disabled proxy is
 * attached to egress, and it opens sockets solely to independently pinned
 * approved destinations. No automatic alternate execution path exists.
 */
export async function launchIsolatedBrowser(options:IsolatedBrowserOptions):Promise<IsolatedBrowser>{
  if(!isolatedBrowserAvailable()||options.signal?.aborted)throw new IsolatedBrowserLaunchError('UNAVAILABLE',true);
  const deadline=options.deadlineAt.getTime();
  if(!Number.isSafeInteger(deadline)||deadline-Date.now()<2000||deadline-Date.now()>900000||
    !Number.isSafeInteger(options.requestBudget)||options.requestBudget<1||options.requestBudget>10000)throw new IsolatedBrowserLaunchError('POLICY',true);
  if(options.privatePins?.length&&process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME!=='compose')throw new IsolatedBrowserLaunchError('POLICY',true);
  if(process.env.WRIGHTTEST_ISOLATED_BROWSER_RUNTIME==='compose'){
    let pins:Pin[];
    try{
    const fixture=process.env.WT_COMPOSE_TEST_ORIGINS;
    if(fixture&&process.env.NODE_ENV!=='test')throw error();
    if(fixture){
      const allowed=new Set(fixture.split(','));
      if(!options.origins.length||options.origins.length>64||new Set(options.origins).size!==options.origins.length)throw error();
      pins=options.origins.map(origin=>{const u=new URL(origin);if(!allowed.has(origin)||u.origin!==origin||u.username||u.password||!net.isIPv4(u.hostname)||ipaddr.parse(u.hostname).range()!=='private'||!(u.protocol==='http:'||u.protocol==='https:'&&!u.port))throw error();return{origin,address:u.hostname};});
    }else if(options.privatePins?.length){
      const priv=options.privatePins;if(priv.some(p=>!options.origins.includes(p.origin)||!net.isIPv4(p.address)||ipaddr.parse(p.address).range()!=='private'||new URL(p.origin).protocol!=='https:')||new Set(priv.map(p=>p.origin)).size!==priv.length)throw error();
      const publicOrigins=options.origins.filter(o=>!priv.some(p=>p.origin===o));
      pins=[...priv,...(publicOrigins.length?await pinOrigins(publicOrigins):[])];
    }else pins=await pinOrigins(options.origins);
    }catch{throw new IsolatedBrowserLaunchError('POLICY',true);}
    // Do not classify an unknown post-submit launch exception as a verified
    // pre-launch policy error. Worker retains its lease unless the runtime
    // explicitly proves cleanup.
    return launchComposeBrowser(options,pins);
  }
  const id=randomUUID().replace(/-/g,'');
  const prefix='wt-isobrowser-'+id;
  const ingress=prefix+'-private',egress=prefix+'-egress',gateway=prefix+'-proxy',runner=prefix+'-browser';
  const resources={ingress:false,egress:false,gateway:false,runner:false};
  let localVerified=false;
  let browser:Browser|undefined;let relay:Awaited<ReturnType<typeof startControlRelay>>|undefined;
  let closing:Promise<void>|undefined;
  let timer:NodeJS.Timeout|undefined;let aborted=false;let stage='local-runtime';
  const abort=()=>{aborted=true;void close().catch(()=>{});};
  const guard=()=>{if(aborted||options.signal?.aborted||Date.now()>=deadline)throw error();};
  const close=()=>closing??=(async()=>{
    if(timer)clearTimeout(timer);options.signal?.removeEventListener('abort',abort);
    relay?.close();
    if(!localVerified)return;
    // Force removal of exactly this job's containers first to terminate
    // pending requests on cancellation, even if a remote browser is stuck.
    const label=OWN_LABEL+'='+id;
    const listContainers=()=>docker(['container','ls','-a','--filter','label='+label,'--format','{{.ID}}'],5000);
    const listNetworks=()=>docker(['network','ls','--filter','label='+label,'--format','{{.ID}}'],5000);
    const containers=(await listContainers()).split('\n').filter(Boolean);
    if(containers.some(x=>!/^[a-f0-9]{12,64}$/.test(x)))throw error('cleanup-unverified');
    for(const container of containers)await docker(['container','rm','-f',container],5000).catch(()=>{});
    if(browser?.isConnected())await browser.close().catch(()=>{});
    const networks=(await listNetworks()).split('\n').filter(Boolean);
    if(networks.some(x=>!/^[a-f0-9]{12,64}$/.test(x)))throw error('cleanup-unverified');
    for(const network of networks)await docker(['network','rm',network],5000).catch(()=>{});
    if(await listContainers()||await listNetworks())throw error('cleanup-unverified');
  })();
  try{
    const context=await docker(['context','show']);
    const endpoint=await docker(['context','inspect',context,'--format','{{.Endpoints.docker.Host}}']);
    if(!/^unix:\/\/\/[^\s]+$/.test(endpoint)||process.env.DOCKER_HOST&&!/^unix:\/\/\/[^\s]+$/.test(process.env.DOCKER_HOST))throw error();
    localVerified=true;stage='image';
    // Reject image substitution; the provisioner builds this fixed-tag image
    // from the exact official image and the repository's locked dependencies.
    const [image]=JSON.parse(await docker(['image','inspect',IMAGE]));
    if(image?.Config?.Labels?.[IMAGE_LABEL]!=='1.61.0-v2'||!/^sha256:[a-f0-9]{64}$/.test(image.Id))throw error();
    stage='fixture-pin';
    const fixtureName=activeTestNetwork();
    const fixture=fixtureName?await inspectNetwork(fixtureName):undefined;
    if(fixture&&(!isIsolatedNetwork(fixture)||fixture.Labels?.[FIXTURE_LABEL]!=='1'))throw error();
    const pins=await pinOrigins(options.origins,fixture);
    guard();
    const label=OWN_LABEL+'='+id;
    const base=['--rm','--label',label,'--label','io.wrighttest.isolated-browser.deadline='+deadline,'--pull','never','--read-only','--cap-drop','ALL',
      '--security-opt','no-new-privileges','--user','1000:1000','--pids-limit','192','--sysctl','net.ipv4.ip_forward=0',
      '--sysctl','net.ipv6.conf.all.disable_ipv6=1','--dns','127.0.0.1','--tmpfs','/tmp:rw,noexec,nosuid,nodev,size=256m',
      '--shm-size','256m','--init','--log-driver','local','--log-opt','max-size=1m','--log-opt','max-file=2'];
    // Resource intent is recorded before launching: Docker can complete a
    // command just before its client times out. All names are job-unique.
    stage='private-network';resources.ingress=true;
    await docker(['network','create','--driver','bridge','--internal','--label',label,'--opt','com.docker.network.bridge.gateway_mode_ipv4=isolated',ingress]);
    if(!isIsolatedNetwork(await inspectNetwork(ingress)))throw error();guard();
    if(!fixture){
      resources.egress=true;
      await docker(['network','create','--driver','bridge','--label',label,'--opt','com.docker.network.bridge.enable_icc=false',egress]);guard();
    }
    stage='gateway-start';resources.gateway=true;
    await docker(['run','-d','--name',gateway,'--network',ingress,...base,'--memory','128m','--cpus','0.5',
      '-e','WT_PROXY_CONFIG='+Buffer.from(JSON.stringify({targets:pins,deadline,budget:options.requestBudget,test:!!fixture})).toString('base64url'),
      image.Id,'/runtime/proxy.cjs']);
    await waitReady(gateway,Math.min(deadline,Date.now()+10000),options.signal);guard();
    const gw=await inspectContainer(gateway);
    const ip=gw.NetworkSettings.Networks[ingress]?.IPAddress;
    if(!net.isIPv4(ip)||Object.keys(gw.NetworkSettings.Networks).length!==1)throw error();
    stage='gateway-attach';await docker(['network','connect',fixtureName??egress,gateway]);guard();
    const gwAfter=await inspectContainer(gateway);
    if(Object.keys(gwAfter.NetworkSettings.Networks).sort().join(',')!==[fixtureName??egress,ingress].sort().join(','))throw error();
    stage='browser-start';resources.runner=true;
    const seccomp=[resolve(process.cwd(),'isolated-browser/compose-seccomp.json'),resolve(process.cwd(),'backend/isolated-browser/compose-seccomp.json')].find(existsSync);if(!seccomp)throw error('sandbox-profile');
    await docker(['run','-d','--name',runner,'--network',ingress,...base,'--security-opt','seccomp='+seccomp,'--memory','768m','--cpus','1.5',
      '-e','WT_BROWSER_DEADLINE='+deadline,'-e','WT_BROWSER_PROXY='+ip,image.Id,'/runtime/browser.cjs']);
    const runnerInfo=await inspectContainer(runner);
    if(Object.keys(runnerInfo.NetworkSettings.Networks).join(',')!==ingress)throw error();
    stage='browser-ready';const ready=await waitReady(runner,Math.min(deadline,Date.now()+25000),options.signal);guard();
    const [,port,path]=ready.split(' ');
    if(!port||!path)throw error();
    stage='control-connect';relay=await startControlRelay(runner,port);
    browser=await chromium.connect('ws://127.0.0.1:'+relay.port+path,{timeout:Math.min(15000,Math.max(1,deadline-Date.now()))});
    guard();
    options.signal?.addEventListener('abort',abort,{once:true});
    timer=setTimeout(abort,Math.max(1,deadline-Date.now()));timer.unref();
    browser.on('disconnected',()=>{void close().catch(()=>{});});
    if(options.signal?.aborted)throw error();
    return {browser,close};
  }catch{let verified=false;try{await close();verified=true;}catch{/* Keep the project fence on uncertain cleanup. */}throw new IsolatedBrowserLaunchError('HOST_RUNTIME',verified);}
}
