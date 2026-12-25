import type { Prisma, SecurityObservation } from '@prisma/client';
import { analyzeSecurityRuleIds } from './security-rules';
import { integrateFindingResult } from './security-findings';

/** Existing deterministic offline analysis shared by the human catalog and
 * the reviewed plan Apply action. No network or new runtime capability. */
export async function persistOfflineAnalysis(tx:Prisma.TransactionClient,
  selected:readonly {endpointId:string;observation?:SecurityObservation;ruleIds:readonly string[]}[],actorId:string) {
  const data=selected.flatMap(endpoint=>analyzeSecurityRuleIds(endpoint.observation?.metadata,endpoint.ruleIds,endpoint.observation?.observedAt).map(result=>({
    endpointId:endpoint.endpointId,runId:endpoint.observation?.runId??null,observationId:endpoint.observation?.id??null,
    observedAt:endpoint.observation?.observedAt??null,...result,
  })));
  const results=await tx.securityResult.createManyAndReturn({data});
  for(const result of results)await integrateFindingResult(tx,result,actorId);
  return results;
}
