import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';import path from 'node:path';
import {Prisma} from '@prisma/client';import type {VisualBaselineVersion,VisualCapture} from '@prisma/client';
import prisma from '../prisma';
import {inspectArtifact,openVerifiedArtifact,sealOrdinaryArtifact} from './artifact-provenance';
import {MAX_IMAGE_BYTES,visualPngDimensions} from './visual-image';
import {visualFail,visualProfileSchema,type VisualPendingEvidence,type VisualProfile,type IsolatedVisualReference} from './visual-types';
import {lockedSecurityScope,isCurrentScope} from './security-observations';
import {requireProjectRole} from '../utils/project-access';
import {expandSharedBlockReferences} from './shared-blocks';
import {safeWorkspaceText} from './ai-workspace-policy';
import type {Step} from '../types/step';
const root=()=>path.resolve(process.env.SCREENSHOTS_DIR||'./screenshots');
const MAX_CAPTURE_BYTES=32*1024*1024,MAX_BASELINE_BYTES=64*1024*1024,MAX_VERSIONS=10;
const CAPTURE_TTL=14*86400000;
const idPattern=/^[A-Za-z0-9_-]{1,128}$/;
const filePattern=/^visual-[a-f0-9-]{36}-(?:actual|diff|baseline)\.png$/;
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const stable=(v:unknown):unknown=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,stable(x)])):v;
export const visualDigest=(v:unknown)=>createHash('sha256').update(JSON.stringify(stable(v))).digest('hex');
const sha=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
const actualIndex=(step:number)=>10000+step*3;const diffIndex=(step:number)=>actualIndex(step)+1;const baselineIndex=(step:number)=>actualIndex(step)+2;
export function visualDefinitionDigest(steps:readonly Step[],index:number){
 // Active pointer or explicit same-family version choice does not rewrite the
 // capture definition. Every preceding state-producing step remains bound.
 const prefix=steps.slice(0,index+1).map((s,i)=>i===index?{...s,visual:s.visual?{...s.visual,baselineId:undefined}:undefined}:s);
 return visualDigest(prefix);
}
export function compatibleVisualProfile(a:unknown,b:VisualProfile){const parsed=visualProfileSchema.safeParse(a);return parsed.success&&visualDigest(parsed.data)===visualDigest(b);}
const candidateFile=(name:string)=>filePattern.test(name)&&/(?:-actual|-diff)\.png$/.test(name);
async function deleteFile(filename:string){if(!filePattern.test(filename))return;await fs.unlink(path.join(root(),filename)).catch(()=>{});await fs.unlink(path.join(root(),'.'+filename+'.provenance.json')).catch(()=>{});}
async function storeFile(input:{buffer:Buffer;projectId:string;runId:string;index:number;kind:'actual'|'diff'|'baseline'}){
 visualPngDimensions(input.buffer);await fs.mkdir(root(),{recursive:true});const filename=`visual-${randomUUID()}-${input.kind}.png`;
 const handle=await fs.open(path.join(root(),filename),'wx',0o600);try{await handle.writeFile(input.buffer);await handle.sync();}catch(e){await handle.close().catch(()=>{});await deleteFile(filename);throw e;}finally{await handle.close().catch(()=>{});}
 if(!await sealOrdinaryArtifact(root(),{kind:'screenshot',projectId:input.projectId,runId:input.runId,index:input.index,filename})){await deleteFile(filename);visualFail(422,'VISUAL_ARTIFACT_UNAVAILABLE');}
 return {filename,sha256:sha(input.buffer),bytes:input.buffer.length};
}
async function readFile(file:{filename:string;sha256:string;bytes:number;projectId:string;runId:string;index:number}){
 if(!filePattern.test(file.filename)||!/^[a-f0-9]{64}$/.test(file.sha256)||file.bytes<1||file.bytes>MAX_IMAGE_BYTES)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');
 const read=await openVerifiedArtifact(root(),{kind:'screenshot',projectId:file.projectId,runId:file.runId,index:file.index,filename:file.filename});
 if(read.status!=='verified')visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');
 try{const artifact=(read as Extract<typeof read,{status:'verified'}>).artifact;if(artifact.size!==file.bytes)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');const bytes=await artifact.handle.readFile();if(bytes.length!==file.bytes||sha(bytes)!==file.sha256)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');visualPngDimensions(bytes);return bytes;}finally{await (read as Extract<typeof read,{status:'verified'}>).artifact.handle.close();}
}
export async function readBaselineImage(projectId:string,v:VisualBaselineVersion){return readFile({filename:v.filename,sha256:v.sha256,bytes:v.imageBytes,projectId,runId:v.sourceRunId,index:baselineIndex(v.sourceStepIndex)});}
function readCaptureImage(c:VisualCapture,kind:'actual'|'diff'){
 if(kind==='diff'&&(!c.diffFilename||!c.diffSha256||!c.diffBytes))visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');
 return readFile({filename:kind==='actual'?c.actualFilename:c.diffFilename!,sha256:kind==='actual'?c.actualSha256:c.diffSha256!,bytes:kind==='actual'?c.actualBytes:c.diffBytes!,projectId:c.projectId,runId:c.runId,index:kind==='actual'?actualIndex(c.stepIndex):diffIndex(c.stepIndex)});
}
type Tx=Prisma.TransactionClient;
export async function assertVisualScope(tx:Tx,input:{projectId:string;environmentId:string;origin:string;scopeRevision?:number},lock=false){
 const namespace={projectId:input.projectId,environmentId:input.environmentId};
 const scope=lock?await lockedSecurityScope(tx,namespace):await tx.securityConfiguration.findUnique({where:{projectId_environmentId:namespace}});
 if(!scope||!isCurrentScope(scope)||!scope.origins.includes(input.origin)||(input.scopeRevision!==undefined&&scope.revision!==input.scopeRevision))visualFail(403,'VISUAL_SCOPE_DENIED');return scope!;
}
async function currentCheck(tx:Tx,input:{projectId:string;environmentId:string;checkId:string;stepInstanceId:string}){
 const check=await tx.test.findFirst({where:{id:input.checkId,projectId:input.projectId,OR:[{environmentId:null},{environmentId:input.environmentId}]},select:{id:true,steps:true,useProjectAuthentication:true,device:true}});
 if(!check||!await tx.environment.findFirst({where:{id:input.environmentId,projectId:input.projectId},select:{id:true}}))visualFail(404,'VISUAL_CHECK_NOT_FOUND');
 const raw=Array.isArray(check!.steps)?check!.steps as Array<Record<string,unknown>>:[];
 const ids=[...new Set(raw.flatMap(s=>s.action==='sharedBlockRef'&&typeof s.sharedBlockId==='string'?[s.sharedBlockId]:[]))];
 const blocks=await tx.sharedBlock.findMany({where:{projectId:input.projectId,id:{in:ids}},select:{id:true,name:true,version:true,steps:true}});
 const steps=expandSharedBlockReferences(raw,blocks).steps as Step[];const indexes=steps.map((s,i)=>s.action==='compareScreenshot'&&s.stepInstanceId===input.stepInstanceId?i:-1).filter(i=>i>=0);
 if(indexes.length!==1)visualFail(409,'VISUAL_STEP_NOT_CURRENT');return {steps,index:indexes[0],digest:visualDefinitionDigest(steps,indexes[0]),device:check!.device};
}
async function checkNamespace(tx:Tx,projectId:string,environmentId:string,checkId:string){
 const [check,env]=await Promise.all([tx.test.findFirst({where:{id:checkId,projectId},select:{id:true}}),tx.environment.findFirst({where:{id:environmentId,projectId},select:{id:true}})]);if(!check||!env)visualFail(404,'VISUAL_NOT_FOUND');
}
async function purgeExpired(tx:Tx,projectId:string){
 const stale=await tx.visualCapture.findMany({where:{projectId,expiresAt:{lte:new Date()}},select:{id:true,actualFilename:true,diffFilename:true},take:200});
 if(stale.length)await tx.visualCapture.deleteMany({where:{id:{in:stale.map(x=>x.id)}}});return stale.flatMap(x=>[x.actualFilename,...(x.diffFilename?[x.diffFilename]:[])]);
}
export async function finalizeVisualEvidence(pending:VisualPendingEvidence,eligible:boolean){
 const {scope,profile,result}=pending;const {projectId,environmentId,checkId,runId,stepIndex}=scope;
 if(!eligible||!environmentId){result.imageEvidence='RESTRICTED';result.candidateId=undefined;return;}
 const files:string[]=[];let stale:string[]=[];
 try{
  const id=randomUUID();
  await prisma.$transaction(async tx=>{
   await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} FOR UPDATE`;
   await assertVisualScope(tx,{projectId,environmentId,origin:profile.origin,scopeRevision:profile.scopeRevision},true);
   const run=await tx.testRun.findUnique({where:{id:runId},select:{testId:true,environmentId:true,status:true,runMode:true,executionInvocationId:true,workspaceTaskRef:true,test:{select:{projectId:true}}}});
   if(!run||run.test.projectId!==projectId||run.testId!==checkId||run.environmentId!==environmentId||run.status!=='RUNNING'||run.runMode!=='NORMAL'||run.executionInvocationId||run.workspaceTaskRef)visualFail(403,'VISUAL_EVIDENCE_RESTRICTED');
   stale=await purgeExpired(tx,projectId);
   const count=await tx.visualCapture.count({where:{projectId}});const used=await tx.visualCapture.aggregate({where:{projectId},_sum:{actualBytes:true,diffBytes:true}});
   if(count>=100||(used._sum.actualBytes??0)+(used._sum.diffBytes??0)+pending.actual.length+(pending.diff?.length??0)>MAX_CAPTURE_BYTES)visualFail(409,'VISUAL_CAPTURE_QUOTA');
   const actual=await storeFile({buffer:pending.actual,projectId,runId,index:actualIndex(stepIndex),kind:'actual'});files.push(actual.filename);
   const diff=pending.diff?await storeFile({buffer:pending.diff,projectId,runId,index:diffIndex(stepIndex),kind:'diff'}):undefined;if(diff)files.push(diff.filename);
   await tx.visualCapture.create({data:{id,projectId,environmentId,checkId,stepInstanceId:pending.stepInstanceId,runId,stepIndex,status:result.status,baselineVersionId:result.baselineVersionId,profile:json(profile),diffPixels:result.diffPixels,diffRatio:result.diffRatio,totalPixels:result.totalPixels,actualFilename:actual.filename,actualSha256:actual.sha256,actualBytes:actual.bytes,diffFilename:diff?.filename,diffSha256:diff?.sha256,diffBytes:diff?.bytes,expiresAt:new Date(Date.now()+CAPTURE_TTL)}});
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});
  result.candidateId=id;result.imageEvidence='AVAILABLE';await Promise.all(stale.filter(candidateFile).map(deleteFile));
 }catch{await Promise.all(files.map(deleteFile));result.candidateId=undefined;result.imageEvidence='UNAVAILABLE';}
}
export async function getActiveVisualVersion(scope:{projectId:string;environmentId:string;checkId:string;stepInstanceId:string},pinned?:string){
 const family=await prisma.visualBaseline.findUnique({where:{projectId_environmentId_checkId_stepInstanceId:scope}});
 if(!family){if(pinned)visualFail(409,'VISUAL_BASELINE_NOT_FOUND');return null;}
 const versionId=pinned??family.activeVersionId;if(!versionId)return null;
 const version=await prisma.visualBaselineVersion.findFirst({where:{id:versionId,baselineId:family.id}});if(!version)visualFail(409,'VISUAL_BASELINE_NOT_FOUND');return version!;
}
// Automation can only bind a previously reviewed, verified ordinary reference
// whose exact capture renderer and Check prefix are known. No candidate creation.
export async function bindIsolatedVisualReferences(tx:Tx,input:{projectId:string;environmentId:string;checkId:string;device:string|null;steps:readonly Step[];scopeRevision:number;origins:readonly string[]}):Promise<IsolatedVisualReference[]>{
 const steps=input.steps;const visual=steps.flatMap((step,index)=>step.action==='compareScreenshot'?[{step,index}]:[]);
 if(visual.length>4||new Set(visual.map(v=>v.step.stepInstanceId)).size!==visual.length)visualFail(409,'VISUAL_STEP_NOT_CURRENT');
 const output:IsolatedVisualReference[]=[];
 for(const {step,index} of visual){
  if(!step.stepInstanceId||!step.visual)visualFail(409,'VISUAL_STEP_NOT_CURRENT');
  const key={projectId:input.projectId,environmentId:input.environmentId,checkId:input.checkId,stepInstanceId:step.stepInstanceId!};
  const family=await tx.visualBaseline.findUnique({where:{projectId_environmentId_checkId_stepInstanceId:key}});
  const versionId=step.visual!.baselineId??family?.activeVersionId;if(!family||!versionId)visualFail(409,'VISUAL_BASELINE_NOT_FOUND');
  const v=await tx.visualBaselineVersion.findFirst({where:{id:versionId!,baselineId:family!.id}});if(!v)visualFail(409,'VISUAL_BASELINE_NOT_FOUND');
  const profile=visualProfileSchema.parse(v!.profile);
  if(!profile.rendererFingerprint||profile.scopeRevision!==input.scopeRevision||!input.origins.includes(profile.origin)||profile.device!==input.device||profile.definitionDigest!==visualDefinitionDigest(steps,index)||profile.scope!==step.visual!.scope||profile.selector!==step.selector||visualDigest(profile.masks)!==visualDigest(step.visual!.masks??[])||profile.maxDiffRatio!==step.visual!.maxDiffRatio||profile.pixelThreshold!==step.visual!.pixelThreshold)visualFail(409,'VISUAL_PROFILE_MISMATCH');
  // Positive ordinary provenance and exact immutable metadata. Do not retain
  // any reference bytes in token/schedule binding or model context.
  const source=await tx.testRun.findFirst({where:{id:v!.sourceRunId,testId:input.checkId,environmentId:input.environmentId,runMode:'NORMAL',status:{in:['PASSED','FAILED']},executionInvocationId:null,workspaceTaskRef:null},select:{id:true}});
  if(!source||!/^[a-f0-9]{64}$/.test(v!.sha256)||v!.imageBytes<33||v!.imageBytes>MAX_IMAGE_BYTES||(await inspectArtifact(root(),{kind:'screenshot',projectId:input.projectId,runId:v!.sourceRunId,index:baselineIndex(v!.sourceStepIndex),filename:v!.filename})).status!=='verified')visualFail(409,'VISUAL_IMAGE_UNAVAILABLE');
  output.push({stepInstanceId:step.stepInstanceId!,baselineId:family!.id,baselineVersionId:v!.id,revision:family!.revision,sha256:v!.sha256,imageBytes:v!.imageBytes,profile});
 }
 return output;
}
export async function readBoundVisualReference(key:{projectId:string;environmentId:string;checkId:string;stepInstanceId:string},ref:IsolatedVisualReference,pinned?:string){
 const family=await prisma.visualBaseline.findUnique({where:{projectId_environmentId_checkId_stepInstanceId:key}});
 if(!family||family.id!==ref.baselineId||family.revision!==ref.revision||(pinned??family.activeVersionId)!==ref.baselineVersionId)visualFail(409,'VISUAL_BASELINE_STALE');
 const v=await prisma.visualBaselineVersion.findFirst({where:{id:ref.baselineVersionId,baselineId:family!.id}});
 if(!v||v.sha256!==ref.sha256||v.imageBytes!==ref.imageBytes||!compatibleVisualProfile(v.profile,ref.profile))visualFail(409,'VISUAL_BASELINE_STALE');
 return readBaselineImage(key.projectId,v!);
}
export async function getVisualState(input:{projectId:string;userId:string;environmentId:string;checkId:string;stepInstanceId:string}){
 return prisma.$transaction(async tx=>{
  await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR','VIEWER'],tx);await checkNamespace(tx,input.projectId,input.environmentId,input.checkId);
  const family=await tx.visualBaseline.findUnique({where:{projectId_environmentId_checkId_stepInstanceId:{projectId:input.projectId,environmentId:input.environmentId,checkId:input.checkId,stepInstanceId:input.stepInstanceId}},include:{versions:{orderBy:{version:'desc'}},audit:{orderBy:{createdAt:'desc'},take:30}}});
  const rows=await tx.visualCapture.findMany({where:{projectId:input.projectId,environmentId:input.environmentId,checkId:input.checkId,stepInstanceId:input.stepInstanceId,expiresAt:{gt:new Date()}},orderBy:{createdAt:'desc'},take:20});
  const grant=await tx.securityConfiguration.findUnique({where:{projectId_environmentId:{projectId:input.projectId,environmentId:input.environmentId}}});
  const allowed=(profile:unknown)=>{const parsed=visualProfileSchema.safeParse(profile);return parsed.success&&isCurrentScope(grant)&&grant!.origins.includes(parsed.data.origin);};
  const verified=async(filename:string,runId:string,index:number)=>filePattern.test(filename)&&(await inspectArtifact(root(),{kind:'screenshot',projectId:input.projectId,runId,index,filename})).status==='verified';
  const terminal=await tx.testRun.findMany({where:{id:{in:rows.map(c=>c.runId)},testId:input.checkId,environmentId:input.environmentId,status:{in:['PASSED','FAILED']},runMode:'NORMAL',executionInvocationId:null,workspaceTaskRef:null},select:{id:true}});const terminalIds=new Set(terminal.map(r=>r.id));
  const versions=family?await Promise.all(family.versions.map(async v=>({id:v.id,version:v.version,sha256:v.sha256,profile:v.profile,createdAt:v.createdAt,reason:v.reason,authorId:v.authorId,imageEvidence:!allowed(v.profile)?'RESTRICTED':await verified(v.filename,v.sourceRunId,baselineIndex(v.sourceStepIndex))?'AVAILABLE':'UNAVAILABLE'}))):[];
  const captures=await Promise.all(rows.map(async c=>{const granted=allowed(c.profile)&&terminalIds.has(c.runId);const actual=granted&&await verified(c.actualFilename,c.runId,actualIndex(c.stepIndex));const hasDiff=Boolean(granted&&c.diffFilename&&await verified(c.diffFilename,c.runId,diffIndex(c.stepIndex)));return {id:c.id,runId:c.runId,stepIndex:c.stepIndex,status:c.status,profile:c.profile,diffPixels:c.diffPixels,diffRatio:c.diffRatio,totalPixels:c.totalPixels,baselineVersionId:c.baselineVersionId,expiresAt:c.expiresAt,imageEvidence:!allowed(c.profile)?'RESTRICTED':actual?'AVAILABLE':'UNAVAILABLE',hasDiff};}));
  return {baseline:family?{id:family.id,revision:family.revision,activeVersionId:family.activeVersionId,versions,audit:family.audit.map(a=>({id:a.id,actorId:a.actorId,action:a.action,versionId:a.versionId,previousVersionId:a.previousVersionId,reason:a.reason,createdAt:a.createdAt}))}:null,captures};
 });
}
function reasonCheck(reason:string){if(!reason.trim()||reason.length>300||!safeWorkspaceText(reason,300))visualFail(400,'VISUAL_REASON_REQUIRED');}
export async function approveVisualCapture(input:{projectId:string;userId:string;captureId:string;expectedRevision:number;reason:string}){
 reasonCheck(input.reason);let written:string|undefined;
 try{return await prisma.$transaction(async tx=>{
  const access=await requireProjectRole(input.projectId,input.userId,['OWNER'],tx);await tx.$queryRaw`SELECT id FROM "ProjectMember" WHERE id=${access.member.id} FOR UPDATE`;await requireProjectRole(input.projectId,input.userId,['OWNER'],tx);await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${input.projectId} FOR UPDATE`;
  const c=await tx.visualCapture.findFirst({where:{id:input.captureId,projectId:input.projectId,expiresAt:{gt:new Date()}}});if(!c||!['BASELINE_REQUIRED','FAIL','PASS'].includes(c.status))visualFail(404,'VISUAL_CAPTURE_NOT_FOUND');
  const scope={projectId:c!.projectId,environmentId:c!.environmentId,checkId:c!.checkId,stepInstanceId:c!.stepInstanceId};
  const profile=visualProfileSchema.parse(c!.profile);await assertVisualScope(tx,{...scope,origin:profile.origin,scopeRevision:profile.scopeRevision},true);
  const run=await tx.testRun.findFirst({where:{id:c!.runId,testId:c!.checkId,environmentId:c!.environmentId,status:{in:['PASSED','FAILED']},runMode:'NORMAL',executionInvocationId:null,workspaceTaskRef:null},select:{id:true}});if(!run)visualFail(409,'VISUAL_RUN_NOT_CURRENT');
  const current=await currentCheck(tx,scope);if(current.digest!==profile.definitionDigest||current.device!==profile.device)visualFail(409,'VISUAL_DEFINITION_CHANGED');
  let family=await tx.visualBaseline.findUnique({where:{projectId_environmentId_checkId_stepInstanceId:scope}});
  if((family?.revision??0)!==input.expectedRevision)visualFail(409,'VISUAL_BASELINE_STALE');
  if(!family){if(await tx.visualBaseline.count({where:{projectId:input.projectId}})>=30)visualFail(409,'VISUAL_BASELINE_QUOTA');family=await tx.visualBaseline.create({data:scope});}
  const max=await tx.visualBaselineVersion.aggregate({where:{baselineId:family.id},_max:{version:true},_count:true});const bytes=await tx.visualBaselineVersion.aggregate({where:{baseline:{projectId:input.projectId}},_sum:{imageBytes:true}});
  if(max._count>=MAX_VERSIONS||(bytes._sum.imageBytes??0)+c!.actualBytes>MAX_BASELINE_BYTES)visualFail(409,'VISUAL_BASELINE_QUOTA');
  const buffer=await readCaptureImage(c!,'actual');const image=await storeFile({buffer,projectId:input.projectId,runId:c!.runId,index:baselineIndex(c!.stepIndex),kind:'baseline'});written=image.filename;
  const v=await tx.visualBaselineVersion.create({data:{baselineId:family.id,version:(max._max.version??0)+1,sha256:image.sha256,filename:image.filename,imageBytes:image.bytes,profile:json(profile),sourceRunId:c!.runId,sourceStepIndex:c!.stepIndex,authorId:input.userId,reason:input.reason.trim()}});
  const updated=await tx.visualBaseline.update({where:{id:family.id},data:{activeVersionId:v.id,revision:{increment:1}}});
  await tx.visualBaselineAudit.create({data:{baselineId:family.id,actorId:input.userId,action:'APPROVE',versionId:v.id,previousVersionId:family.activeVersionId,reason:input.reason.trim()}});
  return {baselineId:family.id,versionId:v.id,revision:updated.revision};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});}catch(e){if(written)await deleteFile(written);throw e;}
}
export async function activateVisualVersion(input:{projectId:string;userId:string;baselineId:string;versionId:string;expectedRevision:number;reason:string}){
 reasonCheck(input.reason);return prisma.$transaction(async tx=>{
  const access=await requireProjectRole(input.projectId,input.userId,['OWNER'],tx);await tx.$queryRaw`SELECT id FROM "ProjectMember" WHERE id=${access.member.id} FOR UPDATE`;await requireProjectRole(input.projectId,input.userId,['OWNER'],tx);await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${input.projectId} FOR UPDATE`;
  const b=await tx.visualBaseline.findFirst({where:{id:input.baselineId,projectId:input.projectId}});if(!b)visualFail(404,'VISUAL_BASELINE_NOT_FOUND');if(b!.revision!==input.expectedRevision)visualFail(409,'VISUAL_BASELINE_STALE');
  const v=await tx.visualBaselineVersion.findFirst({where:{id:input.versionId,baselineId:b!.id}});if(!v)visualFail(404,'VISUAL_BASELINE_NOT_FOUND');
  const profile=visualProfileSchema.parse(v!.profile);await assertVisualScope(tx,{projectId:input.projectId,environmentId:b!.environmentId,origin:profile.origin,scopeRevision:profile.scopeRevision},true);
  const current=await currentCheck(tx,b!);if(current.digest!==profile.definitionDigest||current.device!==profile.device)visualFail(409,'VISUAL_DEFINITION_CHANGED');
  await readBaselineImage(input.projectId,v!);const updated=await tx.visualBaseline.update({where:{id:b!.id},data:{activeVersionId:v!.id,revision:{increment:1}}});
  await tx.visualBaselineAudit.create({data:{baselineId:b!.id,actorId:input.userId,action:'ACTIVATE',versionId:v!.id,previousVersionId:b!.activeVersionId,reason:input.reason.trim()}});return {baselineId:b!.id,versionId:v!.id,revision:updated.revision};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function getVisualCaptureImage(input:{projectId:string;userId:string;captureId:string;kind:'actual'|'diff'}){
 return prisma.$transaction(async tx=>{await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR','VIEWER'],tx);const c=await tx.visualCapture.findFirst({where:{id:input.captureId,projectId:input.projectId,expiresAt:{gt:new Date()}}});if(!c)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');await checkNamespace(tx,input.projectId,c!.environmentId,c!.checkId);const profile=visualProfileSchema.parse(c!.profile);await assertVisualScope(tx,{projectId:input.projectId,environmentId:c!.environmentId,origin:profile.origin});const run=await tx.testRun.findFirst({where:{id:c!.runId,testId:c!.checkId,environmentId:c!.environmentId,status:{in:['PASSED','FAILED']},runMode:'NORMAL',executionInvocationId:null,workspaceTaskRef:null},select:{id:true}});if(!run)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');return readCaptureImage(c!,input.kind);});
}
export async function getVisualVersionImage(input:{projectId:string;userId:string;versionId:string}){
 return prisma.$transaction(async tx=>{await requireProjectRole(input.projectId,input.userId,['OWNER','EDITOR','VIEWER'],tx);const v=await tx.visualBaselineVersion.findFirst({where:{id:input.versionId,baseline:{projectId:input.projectId}},include:{baseline:true}});if(!v)visualFail(404,'VISUAL_IMAGE_UNAVAILABLE');await checkNamespace(tx,input.projectId,v!.baseline.environmentId,v!.baseline.checkId);const profile=visualProfileSchema.parse(v!.profile);await assertVisualScope(tx,{projectId:input.projectId,environmentId:v!.baseline.environmentId,origin:profile.origin});return readBaselineImage(input.projectId,v!);});
}

/** Periodic bounded maintenance. Only expired candidate actual/diff records and
 * their own generated artifacts are removed; approved version images never TTL. */
export async function cleanupExpiredVisualCaptures(limit=100){
 const count=Math.max(1,Math.min(200,Math.trunc(limit)||100));
 const stale=await prisma.$transaction(async tx=>{
  const rows=await tx.visualCapture.findMany({where:{expiresAt:{lte:new Date()}},select:{id:true,actualFilename:true,diffFilename:true},orderBy:{expiresAt:'asc'},take:count});
  if(rows.length)await tx.visualCapture.deleteMany({where:{id:{in:rows.map(r=>r.id)},expiresAt:{lte:new Date()}}});return rows;
 });
 await Promise.all(stale.flatMap(r=>[r.actualFilename,...(r.diffFilename?[r.diffFilename]:[])]).filter(candidateFile).map(deleteFile));
 // A process crash between file write and DB commit can leave an orphan.
 // Only scan bounded visual candidate/diff filenames old enough that no active
 // 15-second transaction could own them. Never touch a baseline or legacy file.
 let checked=0,removed=0;try{const dir=await fs.opendir(root());for await(const entry of dir){if(++checked>1000||removed>=count)break;if(!entry.isFile()||!candidateFile(entry.name))continue;const stat=await fs.stat(path.join(root(),entry.name)).catch(()=>null);if(!stat||Date.now()-stat.mtimeMs<3600000)continue;const referenced=await prisma.visualCapture.count({where:{OR:[{actualFilename:entry.name},{diffFilename:entry.name}]}});if(!referenced){await deleteFile(entry.name);removed++;}}}catch{/* optional orphan sweep never fails normal cleanup */}
 return stale.length;
}
