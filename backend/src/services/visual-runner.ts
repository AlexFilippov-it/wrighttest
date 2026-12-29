import type {Page,Locator} from 'playwright';
type BoundingBox={x:number;y:number;width:number;height:number};
import type {Step} from '../types/step';
import prisma from '../prisma';
import {exactOrigin} from './security-scope';
import {resolveLocator} from '../utils/locator';
import {genericSafeLocator} from './ai-workspace-generic-policy';
import {visualConfigSchema,visualProfileSchema,VisualStepError,VisualError,type VisualScope,type VisualRunSummary,type VisualPendingEvidence,type VisualProfile} from './visual-types';
import {assertVisualScope,compatibleVisualProfile,getActiveVisualVersion,readBaselineImage,visualDefinitionDigest,visualDigest,finalizeVisualEvidence as persistVisualEvidence} from './visual-store';
import {hasArtifactSensitiveUrl} from '../utils/run-output-privacy';
import {compareVisualPng,MAX_HEIGHT,MAX_WIDTH,visualPngDimensions} from './visual-image';
export {VisualStepError};
export async function finalizeVisualEvidence(pending:VisualPendingEvidence|VisualPendingEvidence[],eligible:boolean){for(const item of Array.isArray(pending)?pending:[pending]){try{await persistVisualEvidence(item,eligible);}finally{item.actual.fill(0);item.diff?.fill(0);}}}
const MAX_STEPS=4, CAPTURE_TIMEOUT=5000;
const supportedCode=/^VISUAL_[A-Z_]{1,60}$/;
const error=(code:string,evidence:'RESTRICTED'|'UNAVAILABLE'='UNAVAILABLE'):{result:VisualRunSummary}=>({result:{status:'ERROR',code,imageEvidence:evidence}});
function intersect(a:BoundingBox,b:BoundingBox){return Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));}
async function bounded<T>(p:Promise<T>,ms:number):Promise<T>{let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([p,new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(new Error('VISUAL_CAPTURE_TIMEOUT')),ms);timer.unref();})]);}finally{if(timer)clearTimeout(timer);}}
async function unique(page:Page,selector:string){
 if(!genericSafeLocator(selector))throw new Error('VISUAL_LOCATOR_UNSUPPORTED');const locator=resolveLocator(page,selector);
 await locator.waitFor({state:'visible',timeout:CAPTURE_TIMEOUT});if(await locator.count()!==1)throw new Error('VISUAL_LOCATOR_AMBIGUOUS');return locator;
}
function validFrames(page:Page,origins:string[]){return page.frames().every(frame=>{const url=frame.url();if(url==='about:blank')return true;try{return !hasArtifactSensitiveUrl(url)&&origins.includes(exactOrigin(url));}catch{return false;}});}
export async function executeVisualStep(input:{page:Page;step:Step;scope:VisualScope;steps:readonly Step[];eligible:boolean;browserVersion:string;device:string|null}):Promise<{result:VisualRunSummary;pending?:VisualPendingEvidence}>{
 const {page,step,scope,steps}=input;
 // A protected route never calls screenshot, never reads a baseline and never falls back.
 if(!input.eligible||!scope.environmentId)return error('VISUAL_EVIDENCE_RESTRICTED','RESTRICTED');
 const cfg=visualConfigSchema.safeParse(step.visual);if(!cfg.success||step.action!=='compareScreenshot'||!step.stepInstanceId||!scope.stepIndex&&scope.stepIndex!==0)return error('VISUAL_INVALID_CONFIGURATION');
 const visual=cfg.data;const source=steps[scope.stepIndex];
 if(source?.action!=='compareScreenshot'||source.stepInstanceId!==step.stepInstanceId||source.selector!==step.selector||visualDigest(source.visual)!==visualDigest(step.visual)||steps.filter(s=>s.action==='compareScreenshot').length>MAX_STEPS||steps.filter(s=>s.action==='compareScreenshot'&&s.stepInstanceId===step.stepInstanceId).length!==1)return error('VISUAL_STEP_NOT_CURRENT');
 if((visual.scope==='element')!==Boolean(step.selector)||step.selectorCandidates?.length||step.options?.nth!==undefined)return error('VISUAL_INVALID_CONFIGURATION');
 const maskSelectors=visual.masks??[];if(new Set(maskSelectors).size!==maskSelectors.length)return error('VISUAL_INVALID_CONFIGURATION');
 let actual:Buffer|undefined,retain=false;
 try{
  if(hasArtifactSensitiveUrl(page.url()))return error('VISUAL_EVIDENCE_RESTRICTED','RESTRICTED');
  const origin=exactOrigin(page.url());const security=await assertVisualScope(prisma,{projectId:scope.projectId,environmentId:scope.environmentId,origin});
  if(!validFrames(page,security.origins))return error('VISUAL_EVIDENCE_RESTRICTED','RESTRICTED');
  const view=page.viewportSize();if(!view||view.width>MAX_WIDTH||view.height>MAX_HEIGHT||view.width<1||view.height<1)return error('VISUAL_PROFILE_UNSUPPORTED');
  await bounded(page.evaluate(async()=>{await document.fonts.ready;}),3000);
  const dpr=await bounded(page.evaluate(()=>window.devicePixelRatio),1000);
  let target:Locator|undefined;let box:BoundingBox={x:0,y:0,width:view.width,height:view.height};
  if(visual.scope==='element'){
   target=await unique(page,step.selector!);await target.scrollIntoViewIfNeeded({timeout:CAPTURE_TIMEOUT});const bounds=await target.boundingBox({timeout:CAPTURE_TIMEOUT});
   if(!bounds||bounds.width<=0||bounds.height<=0||Math.ceil(bounds.width)>MAX_WIDTH||Math.ceil(bounds.height)>MAX_HEIGHT)return error('VISUAL_IMAGE_LIMIT');box=bounds;
  }
  const masks:Locator[]=[];let totalMaskArea=0;
  for(const s of maskSelectors){const locator=await unique(page,s);const mask=await locator.boundingBox({timeout:CAPTURE_TIMEOUT});if(!mask)return error('VISUAL_MASK_INVALID');const area=intersect(box,mask);if(!area)return error('VISUAL_MASK_OUTSIDE_CAPTURE');totalMaskArea+=area;masks.push(locator);}
  // Prevent a mask from trivially excluding the entire asserted region. Masks
  // are not a confidentiality control; ordinary eligibility is independent.
  if(totalMaskArea>box.width*box.height*.25)return error('VISUAL_MASK_AREA_LIMIT');
  // Scope and frames are rechecked before screenshot, including after scrolling
  // and font readiness, and once more before the bytes can be retained.
  await assertVisualScope(prisma,{projectId:scope.projectId,environmentId:scope.environmentId,origin,scopeRevision:security.revision});
  if(exactOrigin(page.url())!==origin||!validFrames(page,security.origins))return error('VISUAL_EVIDENCE_RESTRICTED','RESTRICTED');
  const key={projectId:scope.projectId,environmentId:scope.environmentId,checkId:scope.checkId,stepInstanceId:step.stepInstanceId};
  const version=await getActiveVisualVersion(key,visual.baselineId);
  const options={type:'png' as const,animations:'disabled' as const,caret:'hide' as const,mask:masks,maskColor:'#000000',timeout:CAPTURE_TIMEOUT,scale:'css' as const};
  actual=target?await target.screenshot(options):await page.screenshot({...options,fullPage:false});
  await assertVisualScope(prisma,{projectId:scope.projectId,environmentId:scope.environmentId,origin,scopeRevision:security.revision});if(exactOrigin(page.url())!==origin||!validFrames(page,security.origins))return error('VISUAL_EVIDENCE_RESTRICTED','RESTRICTED');
  const dimensions=visualPngDimensions(actual);
  const profile:VisualProfile=visualProfileSchema.parse({browser:'chromium',browserVersion:input.browserVersion,platform:process.platform,arch:process.arch,device:input.device,viewportWidth:view.width,viewportHeight:view.height,dpr,width:dimensions.width,height:dimensions.height,scope:visual.scope,selector:step.selector,masks:maskSelectors,maxDiffRatio:visual.maxDiffRatio,pixelThreshold:visual.pixelThreshold,definitionDigest:visualDefinitionDigest(steps,scope.stepIndex),algorithm:'pixelmatch-7.1.0',maskColor:'#000000',origin,scopeRevision:security.revision});
  if(!version){await compareVisualPng(actual);const result:VisualRunSummary={status:'BASELINE_REQUIRED',code:'BASELINE_REQUIRED',profile,imageEvidence:'UNAVAILABLE'};retain=true;return {result,pending:{scope,stepInstanceId:step.stepInstanceId,profile,result,actual}};}
  if(!compatibleVisualProfile(version.profile,profile)){await compareVisualPng(actual);const result:VisualRunSummary={status:'BASELINE_REQUIRED',code:'VISUAL_PROFILE_MISMATCH',baselineVersionId:version.id,profile,imageEvidence:'UNAVAILABLE'};retain=true;return {result,pending:{scope,stepInstanceId:step.stepInstanceId,profile,result,actual}};}
  const baseline=await readBaselineImage(scope.projectId,version);let diff;try{diff=await compareVisualPng(actual,baseline,visual.pixelThreshold);}finally{baseline.fill(0);}
  const totalPixels=profile.width*profile.height,diffPixels=diff.diffPixels!,diffRatio=diffPixels/totalPixels;
  const passed=diffRatio<=visual.maxDiffRatio;
  const result:VisualRunSummary={status:passed?'PASS':'FAIL',code:passed?'VISUAL_MATCH':'VISUAL_MISMATCH',baselineVersionId:version.id,diffPixels,diffRatio,totalPixels,profile,imageEvidence:'UNAVAILABLE'};
  retain=true;return {result,pending:{scope,stepInstanceId:step.stepInstanceId,profile,result,actual,diff:diff.diff}};
 }catch(e){const code=e instanceof Error&&supportedCode.test(e.message)?e.message:'VISUAL_CAPTURE_ERROR';return error(code,code==='VISUAL_SCOPE_DENIED'?'RESTRICTED':'UNAVAILABLE');}finally{if(actual&&!retain)actual.fill(0);}
}
