import {createHmac,randomBytes} from 'node:crypto';
import {lstatSync} from 'node:fs';
import net from 'node:net';
import {chromium,type Browser} from 'playwright';
import type {IsolatedBrowser,IsolatedBrowserOptions,IsolatedVisualCompare} from './isolated-browser-runtime';
import {IsolatedBrowserLaunchError,closeIsolationContacts,type IsolatedLaunchStage} from './isolated-browser-lifecycle';

type Pin={origin:string;address:string};
const GATEWAY='/run/wt-gateway-control/control.sock';
const CONTROLLER='/run/wt-browser-control/control.sock';
const TOKEN=/^[a-f0-9]{64}$/;
const error=()=>new Error('Isolated Browser Compose runtime unavailable or denied; no fallback is permitted.');
function isSocket(path:string){try{return lstatSync(path).isSocket();}catch{return false;}}
export function composeBrowserAvailable(){return TOKEN.test(process.env.WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET??'')&&isSocket(GATEWAY)&&isSocket(CONTROLLER);}
function connect(path:string,deadline:number,signal?:AbortSignal):Promise<net.Socket>{return new Promise((resolve,reject)=>{
 if(!isSocket(path)||signal?.aborted||deadline<=Date.now()){reject(error());return;}
 const s=net.createConnection(path);const timer=setTimeout(()=>fail(),Math.min(5000,deadline-Date.now()));timer.unref();
 const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',fail);s.removeListener('error',fail);};
 const fail=()=>{clean();s.destroy();reject(error());};
 signal?.addEventListener('abort',fail,{once:true});s.once('error',fail);s.once('connect',()=>{clean();s.on('error',()=>s.destroy());resolve(s);});
});}
function call(socket:net.Socket,payload:unknown,deadline:number,signal?:AbortSignal):Promise<Record<string,unknown>>{return new Promise((resolve,reject)=>{
 let data=Buffer.alloc(0);const timer=setTimeout(()=>finish(error()),Math.max(1,Math.min(35000,deadline-Date.now())));timer.unref();
 const abort=()=>finish(error());const onClose=()=>finish(error());const onData=(c:Buffer)=>{if(data.length+c.length>32768){finish(error());return;}data=Buffer.concat([data,c]);const n=data.indexOf(10);if(n<0)return;if(n!==data.length-1){finish(error());return;}try{const x=JSON.parse(data.subarray(0,n).toString('utf8'));if(x?.ok!==true||typeof x!=='object')throw error();finish(undefined,x);}catch{finish(error());}};
 const finish=(e?:Error,x?:Record<string,unknown>)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);socket.removeListener('close',onClose);socket.removeListener('data',onData);if(e){socket.destroy();reject(e);}else resolve(x!);};
 socket.once('close',onClose);socket.on('data',onData);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted||socket.destroyed){finish(error());return;}if(payload!==undefined)socket.write(JSON.stringify(payload)+'\n');
});}
function closeLease(socket:net.Socket|undefined):Promise<void>{if(!socket)return Promise.resolve();if(socket.destroyed)return Promise.reject(error());return new Promise((resolve,reject)=>{
 let data='';const timer=setTimeout(()=>done(false),6000);timer.unref();const onData=(c:Buffer)=>{data+=c.toString('utf8');if(data.length>128)done(false);};const onEnd=()=>done(data==='{"closed":true}\n');const onClose=()=>done(data==='{"closed":true}\n');
 const done=(ok:boolean)=>{clearTimeout(timer);socket.removeListener('data',onData);socket.removeListener('end',onEnd);socket.removeListener('close',onClose);socket.destroy();ok?resolve():reject(error());};socket.on('data',onData);socket.once('end',onEnd);socket.once('close',onClose);socket.end();
});}
export async function launchComposeBrowser(options:IsolatedBrowserOptions,pins:Pin[]):Promise<IsolatedBrowser>{
 if(!composeBrowserAvailable()||options.signal?.aborted)throw new IsolatedBrowserLaunchError('UNAVAILABLE',true);
 const deadline=options.deadlineAt.getTime(),job=randomBytes(16).toString('hex'),wsPath=randomBytes(32).toString('hex');
 let gateway:net.Socket|undefined,controller:net.Socket|undefined,browser:Browser|undefined;let timer:NodeJS.Timeout|undefined;let closing:Promise<void>|undefined;let aborted=false;let gatewayMayOwn=false,controllerMayOwn=false;let stage:IsolatedLaunchStage='CONTROLLER_CONNECT';
 const abort=()=>{aborted=true;void close().catch(()=>{});};const close=()=>closing??=(async()=>{if(timer)clearTimeout(timer);options.signal?.removeEventListener('abort',abort);const cleaned=await closeIsolationContacts([{mayOwnJob:gatewayMayOwn,disconnect:()=>gateway?.destroy(),acknowledgedClose:()=>gateway?closeLease(gateway):Promise.reject(error())},{mayOwnJob:controllerMayOwn,disconnect:()=>controller?.destroy(),acknowledgedClose:()=>controller?closeLease(controller):Promise.reject(error())}]);if(browser?.isConnected())await browser.close().catch(()=>{});if(!cleaned)throw error();})();
 const guard=()=>{if(aborted||options.signal?.aborted||deadline<=Date.now()||gateway?.destroyed||controller?.destroyed)throw error();};
 try{options.signal?.addEventListener('abort',abort,{once:true});timer=setTimeout(abort,Math.max(1,deadline-Date.now()));timer.unref();
  controller=await connect(CONTROLLER,deadline,options.signal);controller.once('close',abort);guard();const browserChallenge=await call(controller,undefined,deadline,options.signal);guard();if(Object.keys(browserChallenge).sort().join(',')!=='challenge,ok'||typeof browserChallenge.challenge!=='string'||!TOKEN.test(browserChallenge.challenge))throw error();stage='GATEWAY_CONNECT';gateway=await connect(GATEWAY,deadline,options.signal);gateway.once('close',abort);guard();const challenge=await call(gateway,undefined,deadline,options.signal);guard();if(Object.keys(challenge).sort().join(',')!=='challenge,ok'||typeof challenge.challenge!=='string'||!TOKEN.test(challenge.challenge))throw error();const payload={audience:'wrighttest-isolated-gateway-v1',challenge:challenge.challenge,browserChallenge:browserChallenge.challenge,job,deadline,wsPath,budget:options.requestBudget,targets:pins};const mac=createHmac('sha256',Buffer.from(process.env.WRIGHTTEST_ISOLATED_BROWSER_GATEWAY_SECRET!,'hex')).update(JSON.stringify(payload)).digest('hex');stage='GATEWAY_LEASE';gatewayMayOwn=true;const response=await call(gateway,{payload,mac},deadline,options.signal);guard();
  if(Object.keys(response).sort().join(',')!=='ok,signature'||typeof response.signature!=='string'||! /^[A-Za-z0-9_-]{86}$/.test(response.signature))throw error();
  stage='BROWSER_LEASE';controllerMayOwn=true;const ready=await call(controller,{job,deadline,wsPath,signature:response.signature},deadline,options.signal);guard();if(Object.keys(ready).join(',')!=='ok')throw error();
  const path=`/run/wt-browser-control/${job}.sock`;if(!isSocket(path))throw error();
  // Pinned Playwright 1.61 supports ws+unix. No local or network TCP relay.
  stage='PLAYWRIGHT_CONNECT';browser=await chromium.connect(`ws+unix://${path}:/${wsPath}`,{timeout:Math.min(15000,Math.max(1,deadline-Date.now()))});guard();browser.once('disconnected',abort);
  const compareVisual:IsolatedVisualCompare=async(page,target,opts,ref,baseline)=>{
   guard();const guid=(target??page as unknown as {_guid:string}) as unknown as {_guid?:string};const nonce=randomBytes(32).toString('hex');const path=`/run/wt-browser-control/${job}.visual.sock`;
   if(!guid._guid||!ref.profile.rendererFingerprint)throw error();
   const command=async(payload:Record<string,unknown>)=>{let socket:net.Socket|undefined;try{socket=await connect(path,deadline,options.signal);const r=await call(socket,{...payload,job,token:wsPath,nonce},deadline,options.signal);guard();return r;}finally{socket?.destroy();}};
   try{
    const ready=await command({kind:'ARM',guid:guid._guid,target:target?'ElementHandle':'Page',ref:baseline.toString('base64'),sha256:ref.sha256,bytes:ref.imageBytes,width:ref.profile.width,height:ref.profile.height,renderer:ref.profile.rendererFingerprint,pixelThreshold:ref.profile.pixelThreshold});if(Object.keys(ready).join(',')!=='ok')throw error();
    const sentinel=target?await target.screenshot(opts):await page.screenshot({...opts,fullPage:false});try{if(sentinel.length!==0)throw error();}finally{sentinel.fill(0);}
    const r=await command({kind:'RESULT'});if(Object.keys(r).sort().join(',')!=='diffPixels,height,ok,width'||r.width!==ref.profile.width||r.height!==ref.profile.height||!Number.isSafeInteger(r.diffPixels)||Number(r.diffPixels)<0||Number(r.diffPixels)>Number(r.width)*Number(r.height))throw error();
    return {width:Number(r.width),height:Number(r.height),diffPixels:Number(r.diffPixels)};
   }catch{abort();throw error();}
  };
  return{browser,close,compareVisual};
 }catch{let verified=false;try{await close();verified=true;}catch{/* Uncertain peer cleanup must remain fenced. */}gateway?.destroy();controller?.destroy();if(browser?.isConnected())await browser.close().catch(()=>{});throw new IsolatedBrowserLaunchError(stage,verified);}
}
