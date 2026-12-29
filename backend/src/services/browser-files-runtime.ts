import type {Browser,BrowserContext,CDPSession,Download,Locator,Page} from 'playwright';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Step} from '../types/step';
import {parseSmartLocator,resolveSmartLocator,smartLocatorCount} from '../utils/smart-locator';
import {BrowserFileError,MAX_DOWNLOAD_BYTES,assertBrowserFileScope,browserDownloadSchema,browserUploadSchema,loadBrowserFileFixture,safeFileName,type BrowserFileRunPolicy,type FileStepResult} from './browser-files';

const dirs=new Set<string>();
export async function createBrowserFileDirectory(){const d=await mkdtemp(join(tmpdir(),'wrighttest-file-run-'));dirs.add(d);return d;}
export async function removeBrowserFileDirectory(d:string){if(dirs.delete(d))await rm(d,{recursive:true,force:true});}
type Input={browser:Browser;context:BrowserContext;page:Page;policy:BrowserFileRunPolicy;downloadsPath:string;signal?:AbortSignal};
type EventHeader={name:string;value:string};
type Paused={requestId:string;networkId?:string;request:{url:string;method:string};frameId?:string;responseStatusCode?:number;responseErrorReason?:string;responseHeaders?:EventHeader[]};
type DownloadBegin={guid:string;url:string;suggestedFilename:string;frameId:string};
type DownloadProgress={guid:string;receivedBytes:number;totalBytes:number;state:string};
const readOnly=new Set(['GET','HEAD','OPTIONS']);
const sleep=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
function result(kind:'UPLOAD'|'DOWNLOAD',verdict:'PASS'|'FAIL'|'ERROR',code:string,details:Partial<FileStepResult>={}):FileStepResult{return {kind,verdict,code,mime:'NOT_VERIFIED',...details};}
function failure(kind:'UPLOAD'|'DOWNLOAD',code:string,verdict:'FAIL'|'ERROR'='ERROR',details:Partial<FileStepResult>={}):never{throw new BrowserFileError(code,409,result(kind,verdict,code,details));}
function status(e:unknown,kind:'UPLOAD'|'DOWNLOAD'):never{
 if(e instanceof BrowserFileError&&e.file)throw e;
 failure(kind,e instanceof BrowserFileError?e.code:'FILE_OPERATION_UNAVAILABLE');
}
function getHeader(h:EventHeader[]|undefined,name:string){const values=(h??[]).filter(v=>v.name.toLowerCase()===name);return values.length===1?values[0].value:undefined;}
function allowedLength(headers:EventHeader[]|undefined):number|null{
 // A download must be an uncompressed, non-chunked, finite response. No streaming
 // ambiguity or attacker-controlled decompression expands the browser temp file.
 const raw=getHeader(headers,'content-length'),enc=getHeader(headers,'content-encoding');
 if((headers??[]).some(h=>h.name.toLowerCase()==='transfer-encoding')||(headers??[]).filter(h=>h.name.toLowerCase()==='content-encoding').length>1||enc&&enc.toLowerCase()!=='identity'||!raw||!/^\d{1,8}$/.test(raw))return null;
 const n=Number(raw);return Number.isSafeInteger(n)&&n>=0&&n<=MAX_DOWNLOAD_BYTES?n:null;
}
export class BrowserFileRequestGuard {
 private browserSession?:CDPSession;
 private pageSession?:CDPSession;
 private contextId?:string;
 private frameId?:string;
 private error?:string;
 private count=0;
 private uploadArmed=false;
 private mutationConsumed=false;
 private downloadActive=false;
 private downloadUrl?:string;
 private downloadGuid?:string;
 private approvedDownloadUrl?:string;
 private approvedDownloadLength?:number;
 private completedDownloadBytes?:number;
 private cancelPoll?:ReturnType<typeof setInterval>;
 private disposed=false;
 constructor(private input:Input){}
 private blocked(code='FILE_SCOPE_DENIED'){this.error??=code;}
 private async cancel(guid?:string){if(guid&&this.browserSession&&this.contextId)await this.browserSession.send('Browser.cancelDownload',{guid,browserContextId:this.contextId}).catch(()=>undefined);}
 private async urlAllowed(url:string){if(this.disposed||this.input.signal?.aborted)throw new BrowserFileError('FILE_CANCELLED',409);await assertBrowserFileScope(this.input.policy,url);}
 private onPause=async(event:Paused)=>{
  const session=this.pageSession!;
  try{
   if(event.responseErrorReason){await session.send('Fetch.continueRequest',{requestId:event.requestId});return;}
   await this.urlAllowed(event.request.url);
   if(event.frameId&&event.frameId!==this.frameId)throw new BrowserFileError('FILE_FRAME_UNSUPPORTED',409);
   const method=event.request.method;
   if(event.responseStatusCode===undefined){
    if(++this.count>this.input.policy.requestBudget)throw new BrowserFileError('FILE_REQUEST_LIMIT',409);
    if(!readOnly.has(method)){
     if(method!=='POST'||!this.uploadArmed||this.downloadActive||this.mutationConsumed||event.request.url!==this.input.policy.upload?.mutationUrl)throw new BrowserFileError('FILE_MUTATION_DENIED',409);
     this.mutationConsumed=true;
    }
   }else{
    if(event.responseStatusCode>=300&&event.responseStatusCode<400&&event.responseStatusCode!==304)throw new BrowserFileError('FILE_REDIRECT_DENIED',409);
    const disposition=getHeader(event.responseHeaders,'content-disposition');
    if(this.downloadActive&&(event.responseHeaders??[]).filter(h=>h.name.toLowerCase()==='content-disposition').length>1)throw new BrowserFileError('FILE_UNSAFE_FILENAME',409);
    const attachment=!!disposition&&/^attachment(?:;|$)/i.test(disposition.trim());
    if(attachment){
     const m=/^attachment\s*;\s*filename\s*=\s*(?:"([^"]+)"|([A-Za-z0-9._-]+))\s*$/i.exec(disposition!.trim());
     if(!m||!safeFileName(m[1]??m[2]))throw new BrowserFileError('FILE_UNSAFE_FILENAME',409);
    }
    if(this.downloadActive&&disposition&&!attachment&&/filename/i.test(disposition))throw new BrowserFileError('FILE_UNSAFE_FILENAME',409);
    if(attachment&&!this.downloadActive)throw new BrowserFileError('FILE_UNEXPECTED_DOWNLOAD',409);
    if(this.downloadActive&&method==='GET'&&(attachment||event.request.url===this.downloadUrl)){
     const length=allowedLength(event.responseHeaders);
     if(event.responseStatusCode!==200||length===null)throw new BrowserFileError('FILE_DOWNLOAD_LIMIT_OR_HEADERS',409);
     if(this.approvedDownloadUrl)throw new BrowserFileError('FILE_UNEXPECTED_DOWNLOAD',409);
     this.approvedDownloadUrl=event.request.url;this.approvedDownloadLength=length;
    }
   }
   await session.send('Fetch.continueRequest',{requestId:event.requestId});
  }catch(e){this.blocked(e instanceof BrowserFileError?e.code:'FILE_SCOPE_DENIED');await session.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'}).catch(()=>undefined);}
 };
 private onBegin=async(e:DownloadBegin)=>{
  if(!this.downloadActive||this.downloadGuid||e.url!==this.approvedDownloadUrl||e.frameId!==this.frameId||!safeFileName(e.suggestedFilename)){
   this.blocked(!safeFileName(e.suggestedFilename)?'FILE_UNSAFE_FILENAME':'FILE_UNEXPECTED_DOWNLOAD');await this.cancel(e.guid);return;
  }
  this.downloadGuid=e.guid;
  try{await this.urlAllowed(e.url);}catch{this.blocked();await this.cancel(e.guid);}
 };
 private onProgress=async(e:DownloadProgress)=>{
  if(e.guid!==this.downloadGuid)return;
  if(e.receivedBytes>MAX_DOWNLOAD_BYTES||e.totalBytes>MAX_DOWNLOAD_BYTES||(this.approvedDownloadLength!==undefined&&e.receivedBytes>this.approvedDownloadLength)){
   this.blocked('FILE_DOWNLOAD_LIMIT_OR_HEADERS');await this.cancel(e.guid);return;
  }
  if(e.state==='completed')this.completedDownloadBytes=e.receivedBytes;
  if(e.state==='canceled')this.blocked('FILE_DOWNLOAD_CANCELLED');
 };
 async attach(){
  if(!dirs.has(this.input.downloadsPath)||this.input.signal?.aborted)throw new BrowserFileError('FILE_RUNTIME_UNAVAILABLE',409);
  await assertBrowserFileScope(this.input.policy);
  const {browser,context,page,downloadsPath}=this.input;
  page.setDefaultTimeout(this.input.policy.timeoutMs);page.setDefaultNavigationTimeout(this.input.policy.timeoutMs);
  // All file-bearing ordinary runs use one Chromium page, no popups, workers,
  // frames, WebSockets, redirects or unapproved origins. No second runner.
  this.browserSession=await browser.newBrowserCDPSession();this.pageSession=await context.newCDPSession(page);
  const {targetInfo}=await this.pageSession.send('Target.getTargetInfo') as {targetInfo:{browserContextId?:string}};
  const {frameTree}=await this.pageSession.send('Page.getFrameTree') as {frameTree:{frame:{id:string}}};
  this.contextId=targetInfo.browserContextId;this.frameId=frameTree.frame.id;
  if(!this.contextId||!this.frameId)throw new BrowserFileError('FILE_RUNTIME_UNAVAILABLE',409);
  this.browserSession.on('Browser.downloadWillBegin',this.onBegin);
  this.browserSession.on('Browser.downloadProgress',this.onProgress);
  await this.browserSession.send('Browser.setDownloadBehavior',{behavior:'allowAndName',browserContextId:this.contextId,downloadPath:downloadsPath,eventsEnabled:true});
  await context.routeWebSocket('**/*',ws=>{this.blocked('FILE_WEBSOCKET_DENIED');void ws.close();});
  context.on('page',popup=>{if(popup!==page){this.blocked('FILE_POPUP_DENIED');void popup.close().catch(()=>undefined);}});
  await context.route('**/*',async route=>{
   try{
    const req=route.request();
    if(req.redirectedFrom()||req.frame()!==page.mainFrame())throw new BrowserFileError('FILE_FRAME_OR_REDIRECT_DENIED',409);
    await this.urlAllowed(req.url());
    if(!readOnly.has(req.method())&&!(this.uploadArmed&&!this.downloadActive&&this.mutationConsumed&&req.method()==='POST'&&req.url()===this.input.policy.upload?.mutationUrl))throw new BrowserFileError('FILE_MUTATION_DENIED',409);
    await route.continue();
   }catch(e){this.blocked(e instanceof BrowserFileError?e.code:'FILE_SCOPE_DENIED');await route.abort().catch(()=>undefined);}
  });
  this.pageSession.on('Fetch.requestPaused',this.onPause);
  await this.pageSession.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'},{urlPattern:'*',requestStage:'Response'}]});
  this.cancelPoll=setInterval(()=>{
   if(this.disposed)return;
   void assertBrowserFileScope(this.input.policy).catch(()=>{this.blocked('FILE_SCOPE_DENIED');void this.cancel(this.downloadGuid);void this.input.context.close().catch(()=>undefined);});
   if(this.input.signal?.aborted){this.blocked('FILE_CANCELLED');void this.cancel(this.downloadGuid);void this.input.context.close().catch(()=>undefined);}
  },500);this.cancelPoll.unref();
 }
 armUpload(){this.assertHealthy();if(this.uploadArmed)throw new BrowserFileError('FILE_ACTION_LIMIT',409);this.uploadArmed=true;}
 startDownload(url?:string){this.assertHealthy();if(this.downloadActive||this.downloadGuid)throw new BrowserFileError('FILE_ACTION_LIMIT',409);this.downloadActive=true;this.downloadUrl=url;}
 async stopDownload(){this.downloadActive=false;await this.cancel(this.downloadGuid);}
 assertHealthy(final=false){if(this.error)throw new BrowserFileError(this.error,409);if(this.input.signal?.aborted||this.disposed)throw new BrowserFileError('FILE_CANCELLED',409);if(final&&this.input.policy.upload?.mutationUrl&&!this.mutationConsumed)throw new BrowserFileError('FILE_UPLOAD_REQUEST_NOT_OBSERVED',409);}
 async verifyCompleted(size:number){
  // The download event is not itself proof of a completed transfer; wait for
  // the CDP browser-level terminal accounting event, with a small fixed bound.
  for(let i=0;i<10&&this.completedDownloadBytes===undefined&&!this.error;i++)await sleep(25);
  this.assertHealthy();
  if(!this.downloadGuid||this.completedDownloadBytes!==size||this.approvedDownloadLength!==size)throw new BrowserFileError('FILE_DOWNLOAD_LENGTH_UNVERIFIED',409);
 }
 async dispose(){
  this.disposed=true;if(this.cancelPoll)clearInterval(this.cancelPoll);
  await this.cancel(this.downloadGuid);
  if(this.pageSession){this.pageSession.off('Fetch.requestPaused',this.onPause);await this.pageSession.send('Fetch.disable').catch(()=>undefined);await this.pageSession.detach().catch(()=>undefined);}
  if(this.browserSession){this.browserSession.off('Browser.downloadWillBegin',this.onBegin);this.browserSession.off('Browser.downloadProgress',this.onProgress);await this.browserSession.detach().catch(()=>undefined);}
 }
}
export async function attachBrowserFileRequestGuard(input:Input){
 const guard=new BrowserFileRequestGuard(input);try{await guard.attach();return guard;}catch(e){await guard.dispose();throw e instanceof BrowserFileError?e:new BrowserFileError('FILE_RUNTIME_UNAVAILABLE',409);}
}
function safeFileLocator(page:Page,selector:string):{locator:Locator;count:()=>Promise<number>}{
 const smart=parseSmartLocator(selector);
 if(smart&&!smart.frames?.length){return {locator:resolveSmartLocator(page,smart),count:()=>smartLocatorCount(page,smart)};}
 // Explicit CSS only, no legacy page-expression evaluator, chained selector
 // engines, XPath, regex JS, arbitrary Playwright script or iframe context.
 if(typeof selector!=='string'||selector.length>300||selector.startsWith('page.')||selector.includes('>>')||!/^[-A-Za-z0-9_#.[\]="' :>]+$/.test(selector)||!selector.trim())throw new BrowserFileError('FILE_LOCATOR_UNSUPPORTED',409);
 const l=page.locator(selector);return {locator:l,count:()=>l.count()};
}
async function unique(page:Page,step:Step,timeout:number){
 if(!step.selector||step.options?.nth!==undefined)throw new BrowserFileError('FILE_LOCATOR_INVALID',409);
 const {locator,count}=safeFileLocator(page,step.selector);
 await locator.waitFor({state:'attached',timeout});if(await count()!==1)throw new BrowserFileError('FILE_LOCATOR_AMBIGUOUS',409);
 return locator;
}
function stepTimeout(step:Step,policy:BrowserFileRunPolicy){return Math.max(1,Math.min(step.options?.timeout??10000,policy.timeoutMs,policy.deadlineAt.getTime()-Date.now()));}
export async function runBrowserUpload(page:Page,step:Step,policy:BrowserFileRunPolicy,guard:BrowserFileRequestGuard):Promise<FileStepResult>{
 try{
  guard.assertHealthy();await assertBrowserFileScope(policy,page.url());const parsed=browserUploadSchema.safeParse(step.upload);if(!parsed.success)failure('UPLOAD','FILE_FIXTURE_INVALID');
  const timeout=stepTimeout(step,policy),locator=await unique(page,step,timeout);
  const input=await locator.evaluate(node=>node instanceof HTMLInputElement&&node.type==='file'&&!node.disabled&&!node.multiple);
  if(!input)failure('UPLOAD','FILE_INPUT_UNSUPPORTED');
  const file=await loadBrowserFileFixture(policy,parsed.data.assetId);
  guard.armUpload();
  try{await locator.setInputFiles({name:file.name,mimeType:file.mimeType,buffer:file.buffer},{timeout});}
  finally{file.buffer.fill(0);}
  guard.assertHealthy();
  return result('UPLOAD','PASS','FILE_INPUT_ASSIGNED',{assetId:parsed.data.assetId,sizeBytes:file.sizeBytes});
 }catch(e){return status(e,'UPLOAD');}
}
export async function runBrowserDownload(page:Page,step:Step,policy:BrowserFileRunPolicy,guard:BrowserFileRequestGuard):Promise<FileStepResult>{
 let download:Download|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 try{
  guard.assertHealthy();await assertBrowserFileScope(policy,page.url());
  const parsed=browserDownloadSchema.safeParse(step.download);if(!parsed.success)failure('DOWNLOAD','FILE_ASSERTION_INVALID');
  const config=parsed.data,timeout=stepTimeout(step,policy),locator=await unique(page,step,timeout);
  // Only actual anchored download or an attachment returned by a bounded
  // network response to a real button. Blob/data/inline generated files denied.
  const anchored=await locator.evaluate(node=>{const a=node.closest('a[href]');return a instanceof HTMLAnchorElement?{href:a.href,download:a.getAttribute('download')}:null;});
  const link=anchored?.href;
  if(anchored?.download&&!safeFileName(anchored.download))failure('DOWNLOAD','FILE_UNSAFE_FILENAME');
  if(link)await assertBrowserFileScope(policy,link);
  guard.startDownload(link??undefined);
  const operation=async()=>{
   const waiting=page.waitForEvent('download',{timeout}).then(d=>{download=d;return d;});
   // Register listener BEFORE the authorized click; catch both failures.
   const [d]=await Promise.all([waiting,locator.click({timeout})]);
   const reason=await d.failure();if(reason)failure('DOWNLOAD','FILE_DOWNLOAD_UNAVAILABLE');
   if(!safeFileName(d.suggestedFilename()))failure('DOWNLOAD','FILE_UNSAFE_FILENAME');
   const stream=await d.createReadStream(),hasher=createHash('sha256');let size=0;
   try{for await(const chunk of stream){const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;if(size>MAX_DOWNLOAD_BYTES)failure('DOWNLOAD','FILE_DOWNLOAD_LIMIT_OR_HEADERS');hasher.update(bytes);}}
   finally{stream.destroy();}
   await guard.verifyCompleted(size);
   const filenameMatched=d.suggestedFilename()===config.filename;
   const hashMatched=config.sha256===undefined?undefined:hasher.digest('hex')===config.sha256;
   const details={sizeBytes:size,filenameMatched,...(hashMatched===undefined?{}:{hashMatched})};
   if(!filenameMatched||hashMatched===false||size<(config.minBytes??1)||size>(config.maxBytes??MAX_DOWNLOAD_BYTES))failure('DOWNLOAD','FILE_ASSERTION','FAIL',details);
   return result('DOWNLOAD','PASS','FILE_ASSERTION_MATCH',details);
  };
  return await Promise.race([operation(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new BrowserFileError('FILE_DOWNLOAD_TIMEOUT',409)),timeout);})]);
 }catch(e){try{guard.assertHealthy();}catch(blocked){return status(blocked,'DOWNLOAD');}return status(e,'DOWNLOAD');}
 finally{if(timer)clearTimeout(timer);await guard.stopDownload();if(download){await download.cancel().catch(()=>undefined);await download.delete().catch(()=>undefined);}}
}
