import { Prisma, type SecurityResult } from '@prisma/client';
import { z } from 'zod';
import { securityRuleCatalog } from './security-rules';

export const findingStatuses = ['DETECTED','CONFIRMED','RESOLVED','FALSE_POSITIVE','RISK_ACCEPTED'] as const;
export type FindingStatus = typeof findingStatuses[number];
export const decisionReasons = ['CONFIRMED_REVIEW','FALSE_POSITIVE_REVIEW','RISK_ACCEPTED_REVIEW','SUCCESSFUL_RECHECK','RETRIAGE'] as const;
export const findingEvents = ['DETECTED','RECURRENCE','REOPENED','RECHECK_PASSED','STATUS_CHANGED'] as const;
export const eventReasons = ['RULE_FAILED','NEW_FAILURE','NEW_FAILURE_AFTER_RESOLUTION','RECHECK_PASSED',...decisionReasons] as const;
export const decisionSchema=z.strictObject({status:z.enum(findingStatuses),reason:z.enum(decisionReasons)}).refine(({status,reason}) =>
  ({DETECTED:'RETRIAGE',CONFIRMED:'CONFIRMED_REVIEW',RESOLVED:'SUCCESSFUL_RECHECK',FALSE_POSITIVE:'FALSE_POSITIVE_REVIEW',RISK_ACCEPTED:'RISK_ACCEPTED_REVIEW'})[status]===reason);
export type FindingDecision = z.infer<typeof decisionSchema>;
// Conservative severity is only prioritization of a passive failed check.
// There is no HIGH/CRITICAL or claim of a confirmed vulnerability.
export function ruleSeverity(ruleId:string):'LOW'|'MEDIUM' {
  return ['https-transport','https-tls-metadata','https-tls-trust','https-tls-protocol','cors-credentials-wildcard','authorization-context'].includes(ruleId)?'MEDIUM':'LOW';
}
function sameFinding(result:SecurityResult|null|undefined, endpointId:string,ruleId:string) {
  return Boolean(result?.endpointId===endpointId&&result.ruleId===ruleId);
}
function observed(result:SecurityResult|null|undefined):result is SecurityResult & {observedAt:Date;runId:string;observationId:string} {
  return Boolean(result?.observedAt&&result.runId&&result.observationId);
}
function newer(a:Date,b:Date|null|undefined) {return !b||a.getTime()>b.getTime();}

/** Write exclusively in the existing offline-analysis transaction. The caller
 * has already passed the exact scope and lock; no additional traffic occurs. */
export async function integrateFindingResult(tx:Prisma.TransactionClient,result:SecurityResult,actorId:string) {
  if(!observed(result)||!securityRuleCatalog.some(rule=>rule.id===result.ruleId&&rule.category===result.category))return;
  const {endpointId,ruleId,runId,observedAt} = result;
  const existing=await tx.securityFinding.findUnique({where:{endpointId_ruleId:{endpointId,ruleId}},include:{lastResult:true,latestPassResult:true}});
  if(!existing) {
    if(result.status!=='FAIL')return;
    const finding=await tx.securityFinding.create({data:{endpointId,ruleId,severity:ruleSeverity(ruleId),status:'DETECTED',
      firstDetectedAt:observedAt,lastDetectedAt:observedAt,lastFailRunId:runId,lastResultId:result.id,lastFailResultId:result.id}});
    await tx.securityFindingEvent.create({data:{findingId:finding.id,type:'DETECTED',toStatus:'DETECTED',reason:'RULE_FAILED',
      resultId:result.id,actorId,failRunId:runId,occurredAt:observedAt}});
    return;
  }
  // Old observations and repeated analysis of the same timestamp are not new
  // events. Do not let stale failure re-analysis reopen a later rechecked item.
  if(!newer(observedAt,existing.lastResult?.observedAt))return;
  if(result.status==='FAIL') {
    const seen=await tx.securityFindingEvent.findUnique({where:{findingId_failRunId:{findingId:existing.id,failRunId:runId}},select:{id:true}});
    if(seen) {
      // Same run can emit newer metadata before it finishes. It is still
      // the same occurrence and never reopens a resolved finding.
      await tx.securityFinding.update({where:{id:existing.id},data:{lastResultId:result.id,
        ...(existing.status!=='RESOLVED'&&newer(observedAt,existing.lastDetectedAt)?{lastDetectedAt:observedAt,lastFailResultId:result.id,lastFailRunId:runId}:{})}});
      return;
    }
    const reopen=existing.status==='RESOLVED';
    const toStatus=reopen?'DETECTED':existing.status;
    await tx.securityFinding.update({where:{id:existing.id},data:{status:toStatus,lastDetectedAt:observedAt,
      occurrences:{increment:1},lastFailRunId:runId,lastFailResultId:result.id,lastResultId:result.id}});
    await tx.securityFindingEvent.create({data:{findingId:existing.id,type:reopen?'REOPENED':'RECURRENCE',
      fromStatus:existing.status,toStatus,reason:reopen?'NEW_FAILURE_AFTER_RESOLUTION':'NEW_FAILURE',
      resultId:result.id,actorId,failRunId:runId,occurredAt:observedAt}});
    return;
  }
  if(result.status==='PASS'&&runId!==existing.lastFailRunId&&newer(observedAt,existing.lastDetectedAt)) {
    const already=existing.latestPassResult?.runId===runId;
    await tx.securityFinding.update({where:{id:existing.id},data:{lastResultId:result.id,latestPassResultId:result.id}});
    if(!already)await tx.securityFindingEvent.create({data:{findingId:existing.id,type:'RECHECK_PASSED',fromStatus:existing.status,
      toStatus:existing.status,reason:'RECHECK_PASSED',resultId:result.id,actorId,occurredAt:observedAt}});
    return;
  }
  // Missing/inapplicable data cannot resolve or reopen a finding.
  await tx.securityFinding.update({where:{id:existing.id},data:{lastResultId:result.id}});
}

export function eligibleRecheck(finding:{
  endpointId:string;ruleId:string;lastFailRunId:string;lastDetectedAt:Date;
  latestPassResult:SecurityResult|null;lastResult:SecurityResult|null;
}) {
  const pass=finding.latestPassResult;
  if(!observed(pass)||pass.status!=='PASS'||!sameFinding(pass,finding.endpointId,finding.ruleId)||
    pass.runId===finding.lastFailRunId||!newer(pass.observedAt,finding.lastDetectedAt))return null;
  if(sameFinding(finding.lastResult,finding.endpointId,finding.ruleId)&&finding.lastResult?.status==='FAIL'&&
    finding.lastResult.observedAt&&newer(finding.lastResult.observedAt,pass.observedAt))return null;
  return pass;
}

export class FindingConflict extends Error {statusCode=409;constructor(){super('Finding decision is not available');}}
export async function decideFinding(tx:Prisma.TransactionClient,ns:{projectId:string;environmentId:string},id:string,decision:FindingDecision,actorId:string) {
  await tx.$queryRaw`SELECT f."id" FROM "SecurityFinding" f JOIN "SecurityEndpoint" e ON e."id"=f."endpointId"
    WHERE f."id"=${id} AND e."projectId"=${ns.projectId} AND e."environmentId"=${ns.environmentId} FOR UPDATE OF f`;
  const finding=await tx.securityFinding.findFirst({where:{id,endpoint:ns},include:{lastResult:true,latestPassResult:true,lastFailResult:true}});
  if(!finding)return null;
  if(finding.status===decision.status||(finding.status==='RESOLVED'&&decision.status!=='DETECTED'))throw new FindingConflict();
  let resultId=finding.lastFailResultId;
  if(decision.status==='RESOLVED'){
    const pass=eligibleRecheck(finding);
    if(!pass)throw new FindingConflict();
    resultId=pass.id;
  }
  await tx.securityFinding.update({where:{id},data:{status:decision.status}});
  await tx.securityFindingEvent.create({data:{findingId:id,type:'STATUS_CHANGED',fromStatus:finding.status,toStatus:decision.status,
    reason:decision.reason,actorId,resultId,occurredAt:new Date()}});
  return id;
}
