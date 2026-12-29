import type {AiWorkspaceProjectTurn,Test} from '@prisma/client';
import {StepSchema} from '../schemas/test.schema';
import {safeWorkspaceText} from './ai-workspace-policy';
import {genericSafeLocator} from './ai-workspace-generic-policy';
export type ProjectDialogueHistory=Pick<AiWorkspaceProjectTurn,'prompt'|'answer'|'providerId'|'providerRevision'|'destination'>;
export type ProjectDialogueDestination={id:string;revision:number;baseUrl:string};
function currentDialogueCheck(current?:Test){
 if(!current||!safeWorkspaceText(current.name,200))return null;
 const parsed=StepSchema.array().safeParse(current.steps);if(!parsed.success||parsed.data.length>40)return null;
 const safeUrl=(value:unknown)=>{if(typeof value!=='string'||!safeWorkspaceText(value,1024))return undefined;if(value==='about:blank')return value;try{const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)return undefined;return u.href;}catch{return undefined;}};
 // A model edits by index against the immutable native Check. Preserve
 // metadata needed to locate the step, never copy stored inputs or expected
 // application values to a provider. A secret-marked step is metadata only.
 const steps=parsed.data.map((s,index)=>({index,action:s.action,...(s.secret?{secret:true,redacted:true}:{...(s.selector&&genericSafeLocator(s.selector)&&safeWorkspaceText(s.selector,256)&&!/password|passwd|secret|token|key|auth|credential|cookie/i.test(s.selector)?{selector:s.selector}:{}),...(s.action==='goto'&&safeUrl(s.value)?{value:safeUrl(s.value)}:{}),...(s.action==='press'&&s.value==='Enter'?{value:'Enter'}:{}),...(s.value!==undefined&&s.action!=='goto'&&s.action!=='press'?{valueRedacted:true}:{}),...(s.expected!==undefined?{expectedRedacted:true}:{}),...(s.options?{options:{exact:s.options.exact,timeout:s.options.timeout,nth:s.options.nth}}:{})})}));
 return {id:current.id,name:current.name,...(safeUrl(current.url)?{url:safeUrl(current.url)}:{}),steps};
}
export function projectDialogueContext(history: ProjectDialogueHistory[], prompt:string,current?:Test,destination?:ProjectDialogueDestination) {
  const limit=18000;
  const recent: {question:string;answer:string}[]=[];
  let size=prompt.length;
  for (const turn of [...history].reverse()) {
    if (!destination||turn.providerId!==destination.id||turn.providerRevision!==destination.revision||turn.destination!==destination.baseUrl||!turn.answer || !safeWorkspaceText(turn.prompt,2000) || !safeWorkspaceText(turn.answer,6000)) continue;
    size+=turn.prompt.length+turn.answer.length;
    if (size>limit) break;
    recent.unshift({question:turn.prompt,answer:turn.answer});
  }
  return {history:recent,request:prompt,currentCheck:currentDialogueCheck(current)};
}
