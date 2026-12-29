'use strict';
// Pinned Playwright server extension: the real screenshot dispatcher emits only
// an empty sentinel. A protected bitmap never reaches protocol serialization.
const crypto=require('node:crypto');const {Worker}=require('node:worker_threads');const net=require('node:net');const p=require('./compose-protocol.cjs');
const MAX=4*1024*1024,HEX=/^[a-f0-9]{64}$/,GUID=/^(?:page|handle)@[a-f0-9]+$/i;
const keys=(x,n)=>p.onlyKeys(x,n);
function dims(b){if(!Buffer.isBuffer(b)||b.length<33||b.length>MAX||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||b.toString('ascii',12,16)!=='IHDR'||b.readUInt32BE(8)!==13||b[24]!==8||![2,6].includes(b[25])||b[26]||b[27]||b[28])throw Error('VISUAL_IMAGE_INVALID');const width=b.readUInt32BE(16),height=b.readUInt32BE(20);if(!width||!height||width>1920||height>1080)throw Error('VISUAL_IMAGE_LIMIT');return{width,height};}
function compare(actual,baseline,threshold){return new Promise((ok,no)=>{const a=dims(actual),b=dims(baseline);if(a.width!==b.width||a.height!==b.height){no(Error('VISUAL_PROFILE_MISMATCH'));return;}
 const worker=new Worker('/runtime/visual-image-worker.cjs',{workerData:{actual,baseline,pixelThreshold:threshold,metricsOnly:true},resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16,stackSizeMb:4}});let settled=false;const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate().catch(()=>{});error?no(Error(error)):ok(value);};const timer=setTimeout(()=>finish('VISUAL_COMPARE_TIMEOUT'),3000);timer.unref();worker.once('error',()=>finish('VISUAL_COMPARE_ERROR'));worker.once('exit',()=>finish('VISUAL_COMPARE_ERROR'));worker.once('message',m=>{if(!keys(m,['width','height','diffPixels'])||m.width!==a.width||m.height!==a.height||!Number.isSafeInteger(m.diffPixels)||m.diffPixels<0||m.diffPixels>a.width*a.height)return finish('VISUAL_COMPARE_ERROR');finish(null,m);});});}
// Only trusted job code installs this hook; the control lease supplies the
// exact armed dispatcher guid and a single-use comparison callback.
function installVisualDispatch(take,complete,fail,compareFrame){
 if(require('playwright/package.json').version!=='1.61.0')throw Error('version');const {DispatcherConnection}=require('playwright-core/lib/coreBundle').server;const proto=DispatcherConnection.prototype;const dispatch=proto.dispatch;if(typeof dispatch!=='function')throw Error('dispatcher');
 proto.dispatch=async function(message){
  const d=this._dispatcherByGuid?.get(message.guid);
  // Protected jobs must not start another image/trace export route.
  if(['tracingStart','tracingStartChunk','expectScreenshot'].includes(message?.method)||d?._type==='CDPSession'&&message.method==='send'&&['Page.captureScreenshot','Page.startScreencast','Page.printToPDF','Tracing.start'].includes(message.params?.method)){fail();return this.onmessage({id:message.id,error:{error:{name:'Error',message:'VISUAL_CAPTURE_DENIED',stack:''}}});}
  if(message.method!=='screenshot')return dispatch.call(this,message);
  const a=take(message.guid,d?._type);
  if(!a||!['Page','ElementHandle'].includes(d?._type)||typeof d.screenshot!=='function'){fail();return this.onmessage({id:message.id,error:{error:{name:'Error',message:'VISUAL_CAPTURE_DENIED',stack:''}}});}
  const original=d.screenshot;let used=false;
  d.screenshot=async function(...args){if(used)throw Error('VISUAL_CAPTURE_DENIED');used=true;let actual;try{
   const result=await original.apply(this,args);actual=result.binary;const metrics=await compareFrame(actual,a.bytes,a.pixelThreshold);if(Date.now()>=a.expiry||metrics.width!==a.width||metrics.height!==a.height)throw Error('VISUAL_PROFILE_MISMATCH');complete(a.nonce,metrics);return {binary:Buffer.alloc(0)};
  }catch{fail();throw Error('VISUAL_CAPTURE_ERROR');}finally{actual?.fill(0);a.bytes.fill(0);}};
  try{await dispatch.call(this,message);}finally{d.screenshot=original;a.bytes.fill(0);if(!used)fail();}
 };
 return ()=>{proto.dispatch=dispatch;};
}
function setupVisualCapture(job,deadline,token,socketPath){
 const {visualRendererFingerprint}=require('./visual-renderer.cjs');
 let armed=null,completed=null,count=0,active=false,invalid=false;const seen=new Set();const clear=()=>{armed?.bytes.fill(0);armed=null;completed=null;};
 const fail=()=>{clear();invalid=true;active=false;};
 const take=(guid,kind)=>{const a=armed;if(invalid||!a||Date.now()>=a.expiry||a.guid!==guid||a.kind!==kind||active)return null;armed=null;active=true;return a;};
 const complete=(nonce,metrics)=>{if(!invalid)completed={nonce,metrics};active=false;};
 const uninstall=installVisualDispatch(take,complete,fail,compare);
 const control=net.createServer(socket=>{socket.on('error',()=>socket.destroy());void(async()=>{
  const x=await p.readFrame(socket,MAX*2,5000);if(!x||!p.equalHex(x.token,token)||x.job!==job||Date.now()>=deadline)throw Error('auth');
  if(x.kind==='ARM'){
   if(!keys(x,['kind','job','token','nonce','guid','target','ref','sha256','bytes','width','height','renderer','pixelThreshold'])||invalid||armed||completed||active||count>=4||seen.has(x.nonce)||!HEX.test(x.nonce)||!HEX.test(x.sha256)||!HEX.test(x.renderer)||typeof x.guid!=='string'||!GUID.test(x.guid)||!['Page','ElementHandle'].includes(x.target)||!Number.isSafeInteger(x.bytes)||x.bytes<33||x.bytes>MAX||typeof x.ref!=='string'||x.ref.length!==Math.ceil(x.bytes/3)*4||typeof x.pixelThreshold!=='number'||!Number.isFinite(x.pixelThreshold)||x.pixelThreshold<0||x.pixelThreshold>1)throw Error('arm');
   let b=Buffer.from(x.ref,'base64');try{const d=dims(b);if(b.length!==x.bytes||d.width!==x.width||d.height!==x.height||crypto.createHash('sha256').update(b).digest('hex')!==x.sha256||await visualRendererFingerprint()!==x.renderer)throw Error('reference');armed={bytes:b,nonce:x.nonce,guid:x.guid,kind:x.target,width:x.width,height:x.height,pixelThreshold:x.pixelThreshold,expiry:Math.min(deadline,Date.now()+15000)};b=null;count++;seen.add(x.nonce);p.writeFrame(socket,{ok:true});}finally{b?.fill(0);}
  }else if(x.kind==='RESULT'){
   if(!keys(x,['kind','job','token','nonce'])||invalid||active||!completed||completed.nonce!==x.nonce||completed.error)throw Error('result');const r=completed;completed=null;p.writeFrame(socket,{ok:true,...r.metrics});
  }else throw Error('command');socket.end();
 })().catch(()=>{fail();socket.destroy();});});control.maxConnections=1;
 return new Promise((ok,no)=>{control.once('error',no);control.listen(socketPath,()=>ok(()=>{clear();control.close();uninstall();}));});
}
exports.setupVisualCapture=setupVisualCapture;exports.installVisualDispatch=installVisualDispatch;
