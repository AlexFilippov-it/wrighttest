import { analyzeSecurityRuleIds } from './security-rules';

export const aiDirections=['ANALYSIS','REMEDIATION','COVERAGE'] as const;
export type AiDirection=typeof aiDirections[number];
export const aiObservationStates=['NEW','SAME','NONE'] as const;
export type AiObservationState=typeof aiObservationStates[number];
export type AiEvidenceStatus='PASS'|'FAIL'|'NOT_TESTED'|'N/A';
export type AiCandidate={
  id:string;
  endpointId:string;
  ruleId:string;
  direction:AiDirection;
  latestStatus:AiEvidenceStatus|null;
  observedAt:string|null;
  evidenceCode:string;
  observationState:AiObservationState;
};
export type AiCandidateBasis=Pick<AiCandidate,'endpointId'|'ruleId'> & {observationId:string;observedAt:string};
export type AiCandidateInput={
  endpointId:string;
  observation?:{id:string;metadata:unknown;observedAt:Date};
  latestResults:readonly {ruleId:string;status:AiEvidenceStatus;observationId:string|null;observedAt:string|null;evidenceCode?:string}[];
  findings:readonly {ruleId:string;status:string;lastDetectedAt?:string}[];
};

/** Evaluate existing sanitized metadata in memory, without persisting outcomes
 * or creating Checks. The deterministic policy, not provider text, decides
 * which existing observations are eligible for a reviewable passive plan. */
export function buildAiCandidates(inputs:readonly AiCandidateInput[],ruleIds:readonly string[]) {
  const candidates:AiCandidate[]=[];
  const basis:AiCandidateBasis[]=[];
  for(const input of inputs){
    const results=new Map(input.latestResults.map(result=>[result.ruleId,result]));
    const findings=new Map(input.findings.map(finding=>[finding.ruleId,finding]));
    const observedAt=input.observation?.observedAt.toISOString()??null;
    for(const evaluated of analyzeSecurityRuleIds(input.observation?.metadata,ruleIds,input.observation?.observedAt)){
      const previous=results.get(evaluated.ruleId);
      const finding=findings.get(evaluated.ruleId),findingStatus=finding?.status;
      const open=findingStatus==='DETECTED'||findingStatus==='CONFIRMED';
      if(findingStatus==='FALSE_POSITIVE'||findingStatus==='RISK_ACCEPTED')continue;
      let direction:AiDirection;
      if(open||(!findingStatus&&previous?.status==='FAIL')){
        // A known mismatch calls for remediation and a later recheck, never
        // applying the same passive rule to the same stored evidence again.
        direction='REMEDIATION';
      }else if(evaluated.status==='N/A'){
        continue;
      }else if(evaluated.status==='NOT_TESTED'){
        direction='COVERAGE';
      }else if(input.observation&&(previous?.observationId!==input.observation.id||previous.observedAt!==observedAt)){
        // No result for this specific observation; older PASS does not count
        // as a result for fresh evidence. Closed findings stay closed unless
        // a genuinely new applicable observation is explicitly reviewed.
        if(previous?.status==='FAIL')continue;
        direction='ANALYSIS';
      }else{
        continue;
      }
      const reference=direction==='REMEDIATION'?(finding?.lastDetectedAt??previous?.observedAt):previous?.observedAt;
      const observationState:AiObservationState=!observedAt?'NONE':!reference||observedAt>reference?'NEW':'SAME';
      const candidate={id:'c'+(candidates.length+1),endpointId:input.endpointId,ruleId:evaluated.ruleId,direction,
        latestStatus:previous?.status??null,observedAt,observationState,evidenceCode:direction==='REMEDIATION'&&observationState!=='NEW'&&previous?.status==='FAIL'
          ? previous.evidenceCode??'KNOWN_MISMATCH':evaluated.evidence.code};
      candidates.push(candidate);
      if(direction==='ANALYSIS'&&input.observation)basis.push({endpointId:input.endpointId,ruleId:evaluated.ruleId,observationId:input.observation.id,observedAt:input.observation.observedAt.toISOString()});
    }
  }
  return {candidates,basis};
}

export const aiPairKey=(endpointId:string,ruleId:string)=>endpointId+':'+ruleId;
