import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Checkbox,Input,Select,Space,Tag,Typography} from 'antd';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import WorkspaceMarkdown from '../components/WorkspaceMarkdown';
import {api,getEnvironments,getBrowserIsolation,getWorkspaceBootstrap,previewWorkspaceBootstrap,confirmWorkspaceBootstrap,getWorkspaceBootstrapHistory,updateProject,updateEnvironment,getProjectDialogue,sendProjectDialogue,revokeProjectDialogue,confirmProjectDialogue,type ProjectDialogue,type ProjectDialogueTurn} from '../api/client';
import {managementIntent,workspacePrivateBrowserOrigins,type ManagementIntent} from '../utils/workspace-management';
import {workspaceClientRequestId,workspaceErrorCode,type WorkspaceBootstrapIntent} from '../utils/ai-workspace';
import type {ProjectSummary} from '../types';
import {SectionCard} from '../design-system';
import WorkspaceCheckRuns from './WorkspaceCheckRuns';
import WorkspaceProjectHistory from './WorkspaceProjectHistory';
const direction={display:'flex',width:'100%',minWidth:0} as const;
type Pending={intent:ManagementIntent;prompt:string;projectId?:string;environmentId?:string;bootstrap?:WorkspaceBootstrapIntent};
export function BootstrapMessages({rows,environmentId}:{rows:WorkspaceBootstrapIntent[];environmentId?:string}){const {t}=useTranslation();return <>{rows.filter(row=>!environmentId||row.kind==='PROJECT_ONLY'||row.result?.environmentId===environmentId).map(row=><div key={row.id} className="wt-workspace-answer"><Space orientation="vertical" size={3}><Typography.Text strong>{row.kind==='PROJECT_ONLY'||row.kind==='PROJECT_BROWSER'?t('aiWorkspace.management.projectCreated',{name:row.projectName}):t('aiWorkspace.management.environmentCreated',{name:row.environmentName})}</Typography.Text>{row.baseUrl&&<Typography.Text type="secondary">{row.baseUrl}</Typography.Text>}{row.browserApproval&&<Tag color="green">{t('aiWorkspace.browserOnboarding.saved')}</Tag>}</Space></div>)}</>;}
export function useWorkspaceManagement({projectId,environmentId,projects,isAdmin,navigate,refresh,attempt,pendingId,persistPending}:{projectId?:string;environmentId?:string;projects?:ProjectSummary[];isAdmin:boolean;navigate:(projectId?:string,environmentId?:string,sessionId?:string,runAfter?:boolean)=>void;refresh:()=>void;attempt:number;pendingId?:string;persistPending:(id?:string)=>void}){
 const {t}=useTranslation();const [pending,setPending]=useState<Pending>();const [busy,setBusy]=useState(false);const [error,setError]=useState<string>();const [reply,setReply]=useState<{projectId?:string;text:string}>();const bypass=useRef<string|undefined>(undefined);const [browserContext,setBrowserContext]=useState<{baseUrl?:string;origins:string[];ready:boolean}>({origins:[],ready:true});const [history,setHistory]=useState<WorkspaceBootstrapIntent[]>([]);
 useEffect(()=>{let active=true;setHistory([]);if(projectId)void getWorkspaceBootstrapHistory(projectId).then(x=>{if(active)setHistory(x)}).catch(()=>{});return()=>{active=false;};},[projectId,attempt]);
 useEffect(()=>{if(!pendingId)setPending(undefined);setError(undefined);setReply(undefined);},[projectId,environmentId,pendingId]);
 useEffect(()=>{let active=true;setBrowserContext({origins:[],ready:!environmentId});if(projectId&&environmentId)void Promise.all([getEnvironments(projectId),getBrowserIsolation(projectId,environmentId).catch(()=>null),api.get('/projects/'+encodeURIComponent(projectId)+'/environments/'+encodeURIComponent(environmentId)+'/private-execution').then(r=>r.data).catch(()=>null)]).then(([envs,iso,privateConfig])=>{if(active)setBrowserContext({baseUrl:envs.find(e=>e.id===environmentId)?.baseUrl??undefined,origins:[...new Set([...(iso?.permissionCurrent?iso.origins:[]),...workspacePrivateBrowserOrigins(privateConfig)])],ready:true})}).catch(()=>{if(active)setBrowserContext({origins:[],ready:true})});return()=>{active=false}},[projectId,environmentId,attempt]);
 useEffect(()=>{if(!pendingId||pending?.bootstrap?.id===pendingId)return;let active=true;setBusy(true);void getWorkspaceBootstrap(pendingId).then(row=>{if(!active)return;if(row.status==='SUCCEEDED'&&row.result){persistPending();navigate(row.result.projectId,row.result.environmentId??undefined,row.result.sessionId??undefined);return;}const intent:ManagementIntent=row.kind==='PROJECT_BROWSER'||row.kind==='PROJECT_ONLY'?{kind:'PROJECT_NEW',name:row.projectName,...(row.baseUrl?{baseUrl:row.baseUrl}:{})}:row.kind==='BROWSER_ACCESS'&&row.baseUrl?{kind:'BROWSER_ACCESS',baseUrl:row.baseUrl,resumePrompt:sessionStorage.getItem('wt-browser-onboarding:'+row.id)??undefined}:{kind:'ENVIRONMENT_NEW',name:row.environmentName,baseUrl:row.baseUrl??undefined};setPending({intent,prompt:row.baseUrl??row.projectName,projectId:row.projectId??projectId,environmentId,bootstrap:row});}).catch(()=>{if(active){setError(t('aiWorkspace.error.PLAN_STALE'));persistPending();}}).finally(()=>{if(active)setBusy(false)});return()=>{active=false};},[pendingId,projectId,environmentId]);
 const currentProject=projects?.find(p=>p.id===projectId),editor=currentProject?.currentUserRole==='OWNER'||currentProject?.currentUserRole==='EDITOR';
 const manage=(text:string):boolean=>{
  let intent=managementIntent(text);if(!intent&&projectId&&bypass.current!==text&&(/(?:найди|найти|обнаруж|locate|discover|find|проверь на сайте)/iu.test(text)||/(?:создай|составь|create|build).{0,80}(?:тест|проверк|check).{0,500}(?:нажм|введ|открой|click|fill|go to)/iu.test(text))&&!/(?:черновик|без исследования|unverified draft|\bSQL\b|\bAPI\b|\bSuite\b)/iu.test(text)){const match=/https?:\/\/[^\s<>"'«»]+/u.exec(text);const target=match?.[0].replace(/[.,;!)]+$/,'')??browserContext.baseUrl;try{if(target&&(!environmentId||browserContext.ready&&!browserContext.origins.includes(new URL(target).origin)))intent={kind:'BROWSER_ACCESS',baseUrl:new URL(new URL(target).origin).href,resumePrompt:text};}catch{/* invalid target remains in the ordinary chat */}}if(bypass.current===text){bypass.current=undefined;return false;}if(!intent)return false;if(busy||pending)return true;setError(undefined);setReply(undefined);
  if(intent.kind==='PROJECT_SELECT'){
   const matches=projects?.filter(p=>p.name.toLocaleLowerCase()===intent.name.toLocaleLowerCase())??[];if(matches.length===1)navigate(matches[0].id);else setError(t('aiWorkspace.management.ambiguousProject'));return true;
  }
  if(intent.kind!=='PROJECT_NEW'&&!projectId){setError(t('aiWorkspace.management.chooseProject'));return true;}
  if(intent.kind==='PROJECT_NEW'&&!isAdmin||intent.kind==='BROWSER_ACCESS'&&currentProject?.currentUserRole!=='OWNER'||['PROJECT_NAME','PROJECT_DESCRIPTION'].includes(intent.kind)&&currentProject?.currentUserRole!=='OWNER'||intent.kind.startsWith('ENVIRONMENT')&&intent.kind!=='ENVIRONMENT_SELECT'&&!editor){setError(t('aiWorkspace.error.FORBIDDEN'));return true;}
  if(intent.kind==='ENVIRONMENT_SELECT'){
   setBusy(true);void getEnvironments(projectId!).then(rows=>{const matches=rows.filter(x=>x.name.toLocaleLowerCase()===intent.name.toLocaleLowerCase());if(matches.length===1)navigate(projectId,matches[0].id);else setError(t('aiWorkspace.management.ambiguousEnvironment'));}).catch(()=>setError(t('aiWorkspace.loadFailed'))).finally(()=>setBusy(false));return true;
  }
  if((intent.kind==='ENVIRONMENT_URL'||intent.kind==='ENVIRONMENT_NAME')&&!environmentId){setError(t('aiWorkspace.chooseEnvironment'));return true;}
  const action={intent,prompt:text,projectId,environmentId};setPending(action);
  if(intent.kind==='PROJECT_NEW'||intent.kind==='ENVIRONMENT_NEW'||intent.kind==='BROWSER_ACCESS'){
   setBusy(true);const input=intent.kind==='PROJECT_NEW'&&intent.baseUrl?{kind:'PROJECT_BROWSER' as const,projectName:intent.name,environmentName:new URL(intent.baseUrl).hostname.slice(0,50),baseUrl:intent.baseUrl,dependencyOrigins:intent.dependencyOrigins??[],clientRequestId:workspaceClientRequestId()}:intent.kind==='PROJECT_NEW'?{kind:'PROJECT_ONLY' as const,projectName:intent.name,clientRequestId:workspaceClientRequestId()}:intent.kind==='BROWSER_ACCESS'?{kind:'BROWSER_ACCESS' as const,projectId:projectId!,environmentName:new URL(intent.baseUrl).hostname.slice(0,50),baseUrl:intent.baseUrl,dependencyOrigins:intent.dependencyOrigins??[],clientRequestId:workspaceClientRequestId()}:{kind:'ENVIRONMENT' as const,projectId:projectId!,environmentName:intent.name,baseUrl:'baseUrl'in intent?intent.baseUrl:undefined,clientRequestId:workspaceClientRequestId()};
   void previewWorkspaceBootstrap(input).then(bootstrap=>{if(intent.kind==='BROWSER_ACCESS'&&intent.resumePrompt)sessionStorage.setItem('wt-browser-onboarding:'+bootstrap.id,intent.resumePrompt);setPending({...action,bootstrap});persistPending(bootstrap.id);}).catch(e=>{setError(t(`aiWorkspace.error.${workspaceErrorCode(e)??'WORKSPACE_UNAVAILABLE'}`));setPending(undefined);}).finally(()=>setBusy(false));
  }return true;
 };
 const confirm=async()=>{if(!pending||busy)return;const {intent,bootstrap}=pending;if(intent.kind!=='PROJECT_NEW'&&(pending.projectId!==projectId||pending.environmentId!==environmentId)){setError(t('aiWorkspace.error.CONTEXT_CHANGED'));setPending(undefined);return;}setBusy(true);setError(undefined);try{
  if(intent.kind==='PROJECT_NEW'||intent.kind==='ENVIRONMENT_NEW'||intent.kind==='BROWSER_ACCESS'){
   if(!bootstrap)throw Error('MISSING_PLAN');const next=await confirmWorkspaceBootstrap(bootstrap.id,bootstrap.planVersion);if(!next.result)throw Error('MISSING_RESULT');if(intent.kind==='BROWSER_ACCESS'&&intent.resumePrompt&&next.result.environmentId)sessionStorage.setItem('wt-browser-resume:'+next.result.projectId+':'+next.result.environmentId,intent.resumePrompt);sessionStorage.removeItem('wt-browser-onboarding:'+bootstrap.id);persistPending();setPending(undefined);refresh();navigate(next.result.projectId,next.result.environmentId??undefined,next.result.sessionId??undefined,intent.kind==='ENVIRONMENT_NEW'&&Boolean(intent.runAfter));
  }else if(intent.kind==='PROJECT_NAME'||intent.kind==='PROJECT_DESCRIPTION'){
   await updateProject(projectId!,intent.kind==='PROJECT_NAME'?{name:intent.name}:{description:intent.name});setReply({projectId,text:t('aiWorkspace.management.saved')});refresh();setPending(undefined);
  }else if(intent.kind==='ENVIRONMENT_NAME'||intent.kind==='ENVIRONMENT_URL'){
   await updateEnvironment(environmentId!,intent.kind==='ENVIRONMENT_NAME'?{name:intent.name}:{baseUrl:'baseUrl'in intent?intent.baseUrl:undefined});setReply({projectId,text:t('aiWorkspace.management.saved')});refresh();setPending(undefined);
  }
 }catch(e){setError(t(`aiWorkspace.error.${workspaceErrorCode(e)??'WORKSPACE_UNAVAILABLE'}`));}finally{setBusy(false);}};
 const card=<>{error&&<Alert showIcon type="error" message={error} closable onClose={()=>setError(undefined)}/>}{reply?.projectId===projectId&&reply&&<Typography.Text>{reply.text}</Typography.Text>}{pending&&<div className="wt-workspace-answer"><Space orientation="vertical" size={6} style={direction}><Typography.Text strong>{pending.prompt}</Typography.Text><Typography.Text>{t('aiWorkspace.management.review')}</Typography.Text><Typography.Text type="secondary">{t('aiWorkspace.management.noNetwork')}</Typography.Text>{pending.bootstrap?.browserApproval&&<Alert showIcon type="warning" message={t('aiWorkspace.browserOnboarding.review')} description={<Space orientation="vertical" size={3}><Typography.Text>{t('aiWorkspace.browserOnboarding.primary')}: {pending.bootstrap.browserApproval.isolation.origins.join(', ')}</Typography.Text><Typography.Text>{t('aiWorkspace.browserOnboarding.dependencies')}: {pending.bootstrap.browserApproval.isolation.dependencyOrigins.join(', ')||'—'}</Typography.Text><Typography.Text>{t('aiWorkspace.browserOnboarding.expiry')}: {new Date(pending.bootstrap.browserApproval.isolation.expiresAt).toLocaleString()}</Typography.Text><Typography.Text>{t('aiWorkspace.browserOnboarding.limits',{budget:pending.bootstrap.browserApproval.isolation.requestBudget,perMinute:pending.bootstrap.browserApproval.scope.originRequestsPerMinute,timeout:pending.bootstrap.browserApproval.isolation.runTimeoutMs/1000})}</Typography.Text><Typography.Text>{t('aiWorkspace.browserOnboarding.readOnly')}</Typography.Text></Space>}/>}<Space wrap><Button type="primary" loading={busy} disabled={busy||(['PROJECT_NEW','ENVIRONMENT_NEW','BROWSER_ACCESS'].includes(pending.intent.kind)&&!pending.bootstrap)} onClick={()=>void confirm()}>{t('aiWorkspace.confirmPlan')}</Button><Button disabled={busy} onClick={()=>{if(pending.bootstrap)sessionStorage.removeItem('wt-browser-onboarding:'+pending.bootstrap.id);persistPending();setPending(undefined);}}>{t('common.cancel')}</Button>{pending.intent.kind==='BROWSER_ACCESS'&&pending.intent.resumePrompt&&<Button disabled={busy} onClick={()=>{bypass.current=pending.intent.kind==='BROWSER_ACCESS'?pending.intent.resumePrompt:undefined;persistPending();setPending(undefined);if(environmentId){if(pending.intent.kind==='BROWSER_ACCESS'&&pending.intent.resumePrompt&&projectId)sessionStorage.setItem('wt-browser-draft:'+projectId,pending.intent.resumePrompt);navigate(projectId);}}}>{t('aiWorkspace.browserOnboarding.unverifiedDraft')}</Button>}</Space></Space></div>}</>;
 return {manage,card,history,busy:busy||!!pending};
}
export function WorkspaceEntry({management,projectId,onRun,runCheckId,onAddEnvironment,onCheckSelected,currentCheckId,environmentId}:{management:ReturnType<typeof useWorkspaceManagement>;projectId?:string;environmentId?:string;onRun?:(id:string)=>void;runCheckId?:string;onAddEnvironment?:()=>void;onCheckSelected?:(id:string)=>void;currentCheckId?:string}){
 const {t}=useTranslation();
 const failedText=(code?:string|null,received=false)=>{
   if(code==='DRAFT_REJECTED'||code==='INVALID_RESPONSE'&&received)return t('aiWorkspace.projectDialogue.draftRejected');
   if(code==='PROVIDER_RATE_LIMIT')return t('aiWorkspace.projectDialogue.providerRateLimit');
   if(code==='PROVIDER_QUOTA')return t('aiWorkspace.projectDialogue.providerQuota');
   if(code==='PROVIDER_AUTH')return t('aiWorkspace.projectDialogue.providerAuth');
   if(code&&['INVALID_URL','DESTINATION_DENIED','KEY_UNAVAILABLE','UNREACHABLE','HTTP_ERROR','RESPONSE_LIMIT','INVALID_RESPONSE','RESPONSE_TRUNCATED','RESPONSE_REFUSED','RESPONSE_EMPTY','MODEL_NOT_AVAILABLE'].includes(code))return t(`aiProvider.error.${code}`,{defaultValue:t('aiWorkspace.projectDialogue.sendFailed')});
   return code?t(`aiWorkspace.error.${code}`,{defaultValue:t('aiWorkspace.projectDialogue.sendFailed')}):t('aiWorkspace.projectDialogue.sendFailed');
 };

 const [prompt,setPrompt]=useState(()=>{if(!projectId)return '';const key='wt-browser-draft:'+projectId;const saved=sessionStorage.getItem(key);if(saved){sessionStorage.removeItem(key);return saved;}return '';}),[hint,setHint]=useState(false),[dialogue,setDialogue]=useState<ProjectDialogue>(),[error,setError]=useState<string>(),[busy,setBusy]=useState(false),[review,setReview]=useState(false),[remember,setRemember]=useState(true);
 const [runBusy,setRunBusy]=useState(false);
 const [runRequest,setRunRequest]=useState<{id:string;turnId:string;key:number}>();
 const runSequence=useRef(0);
 const openRun=(id:string,turnId?:string)=>{if(runBusy)return;const anchor=turnId??[...(dialogue?.turns??[])].reverse().find(x=>x.checkId===id&&x.status==='SUCCEEDED')?.id;if(!anchor)return;onCheckSelected?.(id);setRunBusy(true);setRunRequest({id,turnId:anchor,key:++runSequence.current});};
 const retry=useRef<{prompt:string;key:string;checkId?:string}|undefined>(undefined),thread=useRef<HTMLDivElement>(null),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false};},[]);
 const load=()=>{if(projectId)void getProjectDialogue(projectId).then(d=>{if(alive.current)setDialogue(d);}).catch(()=>{if(alive.current)setError(t('aiWorkspace.loadFailed'));});};
 useEffect(load,[projectId]);
 const pending=dialogue?.turns.some(x=>x.status==='PENDING');
 const latestCheck=[...(dialogue?.turns??[])].reverse().find(x=>x.status==='SUCCEEDED'&&x.checkId)?.checkId;
 useEffect(()=>{if(!currentCheckId&&latestCheck)onCheckSelected?.(latestCheck);},[currentCheckId,latestCheck]);
 useEffect(()=>{if(!pending)return;const id=setInterval(load,2000);return()=>clearInterval(id);},[pending,projectId]);
 useEffect(()=>{if(thread.current)thread.current.scrollTop=thread.current.scrollHeight;},[dialogue?.turns.length,busy,currentCheckId,runRequest]);
 const [providerOverride,setProviderOverride]=useState<string>();
 const provider=providerOverride?dialogue?.providers.find(p=>p.id===providerOverride):dialogue?.provider;
 const consented=Boolean(dialogue?.consented&&provider&&dialogue.provider?.id===provider.id&&dialogue.provider.revision===provider.revision);
 const submit=async(confirmedContext:boolean)=>{
  if(!projectId||!provider||busy||management.busy||!prompt.trim())return;
  const text=prompt.trim();const key=retry.current?.prompt===text&&retry.current?.checkId===currentCheckId?retry.current.key:workspaceClientRequestId();retry.current={prompt:text,key,checkId:currentCheckId};
  setBusy(true);setError(undefined);setReview(false);
  try{
   const turn=await sendProjectDialogue(projectId,{prompt:text,requestKey:key,providerId:provider.id,providerRevision:provider.revision,destination:provider.baseUrl,confirmedContext,rememberContext:remember,selectedCheckId:currentCheckId,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
   if(!alive.current)return;
   setDialogue(d=>d?{...d,provider,consented:confirmedContext?remember:d.consented,turns:[...d.turns.filter(x=>x.id!==turn.id),turn]}:d);
   // A saved error remains visible in history; also retain the input for a user-directed retry.
   if(turn.status!=='FAILED'){setPrompt('');retry.current=undefined;}else{retry.current=undefined;setError(failedText(turn.errorCode,Boolean(turn.answer)));}
   load();
  }catch(e){if(alive.current){setError(t(`aiWorkspace.error.${workspaceErrorCode(e)??'WORKSPACE_UNAVAILABLE'}`));load();}}
  finally{if(alive.current)setBusy(false);}
 };
 const apply=async(turn:ProjectDialogueTurn)=>{
  if(!projectId||!turn.draftVersion||busy||pending)return;
  setBusy(true);setError(undefined);
  try{
   const next=await confirmProjectDialogue(projectId,turn.id,turn.draftVersion);
   if(alive.current){setDialogue(d=>d?{...d,turns:d.turns.map(x=>x.id===next.id?next:x)}:d);if(next.checkId){onCheckSelected?.(next.checkId);if(next.runRequested&&next.draft?.url==='about:blank')onRun?.(next.checkId);}}
   load();
  }catch(e){if(alive.current)setError(t(`aiWorkspace.error.${workspaceErrorCode(e)??'WORKSPACE_UNAVAILABLE'}`));}
  finally{if(alive.current)setBusy(false);}
 };
 const send=()=>{
  if(!prompt.trim()||management.busy||busy||pending)return;
  setHint(false);setError(undefined);
  if(management.manage(prompt)){setReview(false);return;}
  if(!projectId){setHint(true);return;} // Do not discard unsupported text.
  if(currentCheckId&&/^(?:запусти(?:те)? (?:этот )?(?:тест|проверку)|выполни(?:те)? (?:этот )?(?:тест|проверку)|run (?:this )?(?:check|test))[.!?]?$/iu.test(prompt.trim())){if(!runBusy){setPrompt('');openRun(currentCheckId);}return;}
  if(!dialogue){setError(t('common.loading'));return;}
  if(!provider||!dialogue.canSend){setError(t('aiWorkspace.projectDialogue.providerRequired'));return;}
  consented?void submit(false):setReview(true);
 };
 return <SectionCard className="wt-workspace-conversation">
  <Typography.Text>{t(projectId?'aiWorkspace.projectDialogue.entry':'aiWorkspace.projectDialogue.noProject')}</Typography.Text>
  {runCheckId&&<Alert type="info" showIcon message={t('aiWorkspace.projectDialogue.chooseRunEnvironment')} action={onAddEnvironment&&<Button onClick={onAddEnvironment}>{t('aiWorkspace.bootstrapEnvironment')}</Button>}/>}
  <div className="wt-workspace-thread" ref={thread}>
   <BootstrapMessages rows={management.history}/>
   {dialogue?.turns.map(turn=><div key={turn.id} className="wt-workspace-turn">
    <div className="wt-workspace-user"><Typography.Text className="wt-workspace-user-bubble" style={{whiteSpace:'pre-wrap'}}>{turn.prompt}</Typography.Text></div>
    {turn.status==='FAILED'?<Alert type="error" showIcon message={failedText(turn.errorCode,Boolean(turn.answer))} description={t('aiWorkspace.projectDialogue.retained')} action={dialogue.canSend&&<Button size="small" disabled={busy||pending} onClick={()=>{setPrompt(turn.prompt);setError(undefined);setReview(false);retry.current=undefined;}}>{t('aiWorkspace.projectDialogue.retryInput')}</Button>}/>:<div className="wt-workspace-answer"><WorkspaceMarkdown text={turn.answer??(turn.status==='PENDING'?t('common.loading'):t('aiWorkspace.projectDialogue.sendFailed'))}/></div>}
    {turn.draft&&<div className="wt-workspace-plan"><Space orientation="vertical" size={6} style={direction}>
      <Typography.Text strong>{turn.draft.name}</Typography.Text><Typography.Text>{turn.draft.url}</Typography.Text><Tag color="orange">{t('aiWorkspace.discoveryUnverified')}</Tag>
      <Typography.Text type="secondary">{t(turn.status==='SUCCEEDED'?'aiWorkspace.checkRuns.saved':'aiWorkspace.projectDialogue.authoringOnly')}</Typography.Text>
      <ol style={{paddingInlineStart:20,margin:0}}>{turn.draft.steps.map((step,i)=><li key={i}><Typography.Text code>{step.action}</Typography.Text>{' '}{[step.selector,step.value,step.expected].filter(Boolean).join(' · ')}</li>)}</ol>
      {turn.status==='AWAITING_CONFIRMATION'&&<Button type="primary" loading={busy} disabled={pending||!dialogue.canSend} onClick={()=>void apply(turn)}>{t(turn.draft.kind==='CREATE'?'aiWorkspace.projectDialogue.createCheck':'aiWorkspace.projectDialogue.editCheck')}</Button>}
     </Space></div>}
    {turn.checkId&&turn.status==='SUCCEEDED'&&<Space wrap><Link to={'/tests/'+encodeURIComponent(turn.checkId)+'/edit'}>{t('aiWorkspace.projectDialogue.openCheck')}</Link>{onRun&&<Button type={turn.runRequested?'primary':'default'} disabled={busy||pending||runBusy||!dialogue.canSend} onClick={()=>openRun(turn.checkId!,turn.id)}>{t('aiWorkspace.projectDialogue.runCheck')}</Button>}</Space>}
    {projectId&&turn.history&&turn.status==='SUCCEEDED'&&<WorkspaceProjectHistory key={turn.id} projectId={projectId} turnId={turn.id} query={turn.history} latest={turn.id===dialogue.turns.at(-1)?.id}/>}
    {projectId&&runRequest?.turnId===turn.id&&runRequest.id===turn.checkId&&<WorkspaceCheckRuns key={runRequest.id} projectId={projectId} checkId={runRequest.id} request={runRequest.key} canRun={dialogue.canSend} onScopedRun={onRun} preferredEnvironmentId={environmentId} onBusyChange={setRunBusy}/>}
   </div>)}
   {management.card}
  </div>
  <div className="wt-workspace-composer">
   {hint&&<Alert type="info" message={t('aiWorkspace.projectDialogue.noProject')}/>}
   {error&&<Alert type="error" message={error} closable onClose={()=>setError(undefined)}/>}
   {projectId&&!dialogue&&!error&&<Typography.Text type="secondary">{t('common.loading')}</Typography.Text>}
   {dialogue?.canSend&&dialogue.providers.length>0&&<Space wrap><Select aria-label={t('aiWorkspace.projectDialogue.provider')} size="small" value={provider?.id} placeholder={t('aiWorkspace.projectDialogue.provider')} style={{minWidth:180,maxWidth:'100%'}} disabled={busy||pending} options={dialogue.providers.map(p=>({value:p.id,label:p.name+' · '+p.model}))} onChange={id=>{setProviderOverride(id);setReview(false);setError(undefined);retry.current=undefined;}}/>{consented&&<Button size="small" type="link" disabled={busy||pending} onClick={()=>{void revokeProjectDialogue(projectId!).then(load).catch(()=>setError(t('aiWorkspace.loadFailed')));}}>{t('aiWorkspace.projectDialogue.revoke')}</Button>}</Space>}
   {review&&provider&&<Alert type="warning" message={t('aiWorkspace.projectDialogue.consent',{destination:provider.baseUrl})} description={<Space orientation="vertical" size={6}>
    <Checkbox checked={remember} onChange={e=>setRemember(e.target.checked)}>{t('aiWorkspace.projectDialogue.remember')}</Checkbox>
    <Space wrap><Button type="primary" onClick={()=>void submit(true)}>{t('aiWorkspace.projectDialogue.allow')}</Button><Button onClick={()=>setReview(false)}>{t('common.cancel')}</Button></Space>
   </Space>}/>}
   <Input.TextArea aria-label={t('aiWorkspace.taskPrompt')} placeholder={t(projectId?'aiWorkspace.projectDialogue.placeholder':'aiWorkspace.management.placeholder')} value={prompt} maxLength={2000}
    onChange={e=>{setPrompt(e.target.value);setHint(false);setReview(false);}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}
    autoSize={{minRows:2,maxRows:4}} disabled={management.busy||busy||pending}/>
   <Button type="primary" loading={busy} disabled={!prompt.trim()||management.busy||busy||pending} onClick={send}>{t('aiWorkspace.sendMessage')}</Button>
  </div>
 </SectionCard>;
}
