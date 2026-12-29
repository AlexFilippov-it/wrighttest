import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Col, Descriptions, Input, Modal, Popconfirm, Progress, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  cancelWorkspaceTask, confirmWorkspaceTask, createWorkspaceSession, getEnvironments, getProjects, getSecurityEndpoints, getSecurityRules,
  getWorkspaceContext, getWorkspaceSession, getWorkspaceSessions, getWorkspaceTask, startWorkspaceTask, updateWorkspaceSession,
  previewWorkspaceBootstrap, getWorkspaceBootstrap, confirmWorkspaceBootstrap, revokeWorkspaceConsent, bindProjectDialogueCheck, getTest
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import WorkspaceDiagnostics from './WorkspaceDiagnostics';
import { workspaceWantsFailureDiagnosis } from '../utils/workspace-diagnostics';
import WorkspaceMarkdown from '../components/WorkspaceMarkdown';
import WorkspacePlanningDraftPanel from './WorkspacePlanningDraft';
import RecurringScheduleControl from './RecurringScheduleControl';
import PrivateExecutionPanel from './PrivateExecutionPanel';
import WorkspaceScheduleActivation from './WorkspaceScheduleActivation';
import { workspaceCanConfirmPlan, workspaceHasPlanningDraft, workspacePlanningDraft } from '../utils/workspace-planning';
import { EmptyState, ErrorState, LoadingState, PageHeader, SectionCard, StatusBadge } from '../design-system';
import type { Environment, ProjectSummary, Step } from '../types';
import { aiInterfaceLanguage, destinationKind } from '../utils/ai-providers';
import { safeEvidence, type SecurityAnalysisResult, type SecurityEndpoint, type SecurityRule } from '../utils/security-catalog';
import { localizeSecurityRule } from '../utils/security-rule-localization';
import {
  workspaceClientRequestId, workspaceDialogueLanguage, workspaceDialogTitle, workspaceTaskHasSecurity, workspaceTaskNeedsClarification, workspaceLatestTask, workspaceMergeSession, workspaceConfirmationStale, workspaceErrorCode, workspaceProvider, workspaceTaskActive, workspaceTaskLinks, workspaceTaskPolling, workspaceStepSummary,
  type ShopWorkspaceKind, type WorkspaceBootstrapIntent, type WorkspaceContext, type WorkspaceReport, type WorkspaceSession, type WorkspaceSessionDetail, type WorkspaceTask, type GenericWorkspaceOperation
} from '../utils/ai-workspace';

import {useWorkspaceManagement,WorkspaceEntry,BootstrapMessages} from './WorkspaceManagement';
import './AiWorkspacePage.css';

const vertical = { display: 'flex', width: '100%', minWidth: 0 } as const;
const wrapText = { overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } as const;
const MAX_PROMPT = 2000;

export default function AiWorkspacePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { isSystemAdmin } = useAuth();
  const [privateSettings,setPrivateSettings]=useState(false);
  const [bootstrapMode, setBootstrapMode] = useState<'PROJECT' | 'ENVIRONMENT'>();
  const bootstrapId = params.get('bootstrapId') ?? undefined;
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [projectError, setProjectError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestedProject = params.get('projectId');
  const projectId = projects?.some(project => project.id === requestedProject) ? requestedProject! : undefined;

  useEffect(() => {
    let current = true;
    setProjectError(false); setProjects(undefined);
    void getProjects().then(rows => { if (current) setProjects(rows); }).catch(() => { if (current) setProjectError(true); });
    return () => { current = false; };
  }, [attempt]);

  const projectView=params.get('view')==='project';
  const currentProject = projects?.find(project => project.id === projectId);
  const canCreateEnvironment = currentProject?.currentUserRole === 'OWNER' || currentProject?.currentUserRole === 'EDITOR';
  const chooseProject = (id?: string) => setParams(id?{projectId:id}:{});
  const management=useWorkspaceManagement({projectId,environmentId:params.get('environmentId')??undefined,projects,isAdmin:isSystemAdmin,navigate:(pid,eid,sid,runAfter)=>setParams({...(pid?{projectId:pid}:{}),...(eid?{environmentId:eid}:{}),...(sid?{sessionId:sid}:{}),...(pid===projectId&&params.get('currentProjectCheckId')?{currentProjectCheckId:params.get('currentProjectCheckId')!}:{}),...(pid===projectId&&(params.get('continueCheckId')||(runAfter&&params.get('currentProjectCheckId')))?{continueCheckId:(params.get('continueCheckId')??params.get('currentProjectCheckId'))!}:{})}),refresh:()=>setAttempt(n=>n+1),attempt,pendingId:params.get('managementBootstrapId')??undefined,persistPending:id=>setParams(current=>{const next=new URLSearchParams(current);if(id)next.set('managementBootstrapId',id);else next.delete('managementBootstrapId');return next;},{replace:true})});
  const persistIntent = (id?: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set('bootstrapId', id); else next.delete('bootstrapId');
    setParams(next, { replace: true });
  };
  const bootstrapComplete = (result: NonNullable<WorkspaceBootstrapIntent['result']>) => {
    setBootstrapMode(undefined); setAttempt(n => n + 1);
    setParams({ projectId: result.projectId, ...(result.environmentId?{environmentId:result.environmentId}:{}), ...(result.sessionId?{sessionId:result.sessionId}:{}), ...(projectId===result.projectId&&params.get('continueCheckId')?{continueCheckId:params.get('continueCheckId')!}:{}), ...(projectId===result.projectId&&params.get('currentProjectCheckId')?{currentProjectCheckId:params.get('currentProjectCheckId')!}:{}) }, { replace: true });
  };
  return <Space orientation="vertical" size={16} style={vertical}>
    <PageHeader title={t('aiWorkspace.title')} description={t('aiWorkspace.description')} actions={<Space wrap>
      {isSystemAdmin && <Button onClick={() => setBootstrapMode('PROJECT')}>{t('aiWorkspace.bootstrapProject')}</Button>}
      {canCreateEnvironment && <Button onClick={() => setBootstrapMode('ENVIRONMENT')}>{t('aiWorkspace.bootstrapEnvironment')}</Button>}
      {currentProject?.currentUserRole==='OWNER'&&projectId&&params.get('environmentId')&&<Button onClick={()=>setPrivateSettings(true)}>{t('ci.privateTitle')}</Button>}
    </Space>} />
    <Modal open={privateSettings} width={760} title={t('ci.privateTitle')} footer={null} onCancel={()=>setPrivateSettings(false)}>{privateSettings&&projectId&&params.get('environmentId')&&<PrivateExecutionPanel projectId={projectId} environmentId={params.get('environmentId')!}/>}</Modal>
    {projectError ? <ErrorState title={t('aiWorkspace.loadFailed')} onRetry={() => setAttempt(n => n + 1)} retryLabel={t('common.tryAgain')} />
      : !projects ? <LoadingState rows={3} label={t('common.loading')} />
      : !projects.length ? <WorkspaceEntry key={projectId??'no-project'} management={management} projectId={projectId} environmentId={params.get('environmentId')??undefined} runCheckId={params.get('continueCheckId')??undefined} onRun={projectId?id=>setParams({projectId,...(params.get('environmentId')?{environmentId:params.get('environmentId')!}:{}),currentProjectCheckId:id,continueCheckId:id}):undefined} currentCheckId={params.get('currentProjectCheckId')??undefined} onCheckSelected={projectId?id=>setParams(current=>{const next=new URLSearchParams(current);next.set('currentProjectCheckId',id);next.delete('continueCheckId');return next;},{replace:true}):undefined} onAddEnvironment={canCreateEnvironment?()=>setBootstrapMode('ENVIRONMENT'):undefined}/>
      : <>
        <SectionCard className="wt-workspace-context">
          <Row gutter={[8, 8]} align="bottom">
            <Col xs={12} md={12}>
              <Space orientation="vertical" size={6} style={vertical}>
                <Typography.Text strong>{t('aiWorkspace.project')}</Typography.Text>
                <Select aria-label={t('aiWorkspace.project')} showSearch={{ optionFilterProp: 'label' }} style={{ width: '100%' }}
                  value={projectId} allowClear options={projects.map(project => ({ value: project.id, label: project.name }))} onChange={chooseProject}
                  placeholder={t('nav.selectProject')} />
              </Space>
            </Col>
            <Col xs={12} md={12}>
              {projectId && <EnvironmentPicker key={projectId + ':' + attempt} projectId={projectId} />}
            </Col>
          </Row>
        </SectionCard>
        {projectId&&params.get('environmentId')&&<Space wrap><Button type={projectView?'primary':'default'} onClick={()=>setParams(current=>{const next=new URLSearchParams(current);next.set('view','project');next.delete('continueCheckId');return next;})}>{t('aiWorkspace.checkRuns.projectDialogue')}</Button><Button type={!projectView?'primary':'default'} onClick={()=>setParams(current=>{const next=new URLSearchParams(current);next.delete('view');return next;})}>{t('aiWorkspace.checkRuns.scopedTasks')}</Button></Space>}
        {projectId && params.get('environmentId') && !projectView ? <WorkspaceScope key={projectId} projectId={projectId} projectName={projects.find(p => p.id === projectId)?.name ?? ''} management={management}/> : <WorkspaceEntry key={projectId??'no-project'} management={management} projectId={projectId} environmentId={params.get('environmentId')??undefined} runCheckId={params.get('continueCheckId')??undefined} onRun={projectId?id=>setParams({projectId,...(params.get('environmentId')?{environmentId:params.get('environmentId')!}:{}),currentProjectCheckId:id,continueCheckId:id}):undefined} currentCheckId={params.get('currentProjectCheckId')??undefined} onCheckSelected={projectId?id=>setParams(current=>{const next=new URLSearchParams(current);next.set('currentProjectCheckId',id);next.delete('continueCheckId');return next;},{replace:true}):undefined} onAddEnvironment={canCreateEnvironment?()=>setBootstrapMode('ENVIRONMENT'):undefined}/>}
      </>}
    {(bootstrapMode || bootstrapId) && <BootstrapDialog kind={bootstrapMode} persistedId={bootstrapId} project={currentProject}
      onPersist={persistIntent} onClose={() => { setBootstrapMode(undefined); persistIntent(); }} onComplete={bootstrapComplete} />}
  </Space>;
}

function BootstrapDialog({ kind, persistedId, project, onPersist, onClose, onComplete }: {
  kind?: 'PROJECT' | 'ENVIRONMENT'; persistedId?: string; project?: ProjectSummary;
  onPersist: (id?: string) => void; onClose: () => void; onComplete: (result: NonNullable<WorkspaceBootstrapIntent['result']>) => void;
}) {
  const { t, i18n } = useTranslation();
  const [projectName, setProjectName] = useState('');
  const [environmentName, setEnvironmentName] = useState('');
  const [intent, setIntent] = useState<WorkspaceBootstrapIntent>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const requestId = useRef(workspaceClientRequestId());
  const resolvedId = intent?.id ?? persistedId;
  useEffect(() => {
    if (!persistedId || intent?.id === persistedId) return;
    let active = true;
    setBusy(true); setFailure(undefined);
    void getWorkspaceBootstrap(persistedId).then(next => {
      if (active) setIntent(next);
    }).catch(error => { if (active) setFailure(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [persistedId, intent?.id]);
  const failed = (error: unknown) => setFailure(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE');
  const currentKind = intent?.kind ?? kind;
  const ready = Boolean(currentKind && environmentName.trim() && (currentKind === 'PROJECT' ? projectName.trim() : project?.id));
  const expired = intent && Date.parse(intent.expiresAt) <= Date.now();
  const prepare = async () => {
    if (busy || !ready || !currentKind) return;
    setBusy(true); setFailure(undefined);
    try {
      const next = await previewWorkspaceBootstrap({
        ...(currentKind === 'PROJECT' ? { kind: 'PROJECT', projectName: projectName.trim() } : { kind: 'ENVIRONMENT', projectId: project!.id }),
        environmentName: environmentName.trim(), clientRequestId: requestId.current,
      });
      setIntent(next); onPersist(next.id);
    } catch (error) { failed(error); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!intent || busy || expired) return;
    setBusy(true); setFailure(undefined);
    try {
      const next = await confirmWorkspaceBootstrap(intent.id, intent.planVersion);
      setIntent(next);
      if (next.status === 'SUCCEEDED' && next.result) onComplete(next.result);
    } catch (error) { failed(error); }
    finally { setBusy(false); }
  };
  const edit = () => {
    if (busy) return;
    const nextProject = intent?.projectName ?? projectName;
    const nextEnvironment = intent?.environmentName ?? environmentName;
    // The pending intent is deliberately abandoned, never confirmed automatically.
    if (!kind) { onClose(); return; }
    setIntent(undefined); onPersist(); setProjectName(nextProject); setEnvironmentName(nextEnvironment); requestId.current = workspaceClientRequestId(); setFailure(undefined);
  };
  return <Modal open title={t(currentKind === 'ENVIRONMENT' ? 'aiWorkspace.bootstrapEnvironment' : 'aiWorkspace.bootstrapProject')} onCancel={() => !busy && onClose()}
    footer={<Space wrap>
      <Button disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
      {intent?.status === 'SUCCEEDED' && intent.result
        ? <Button type="primary" onClick={() => onComplete(intent.result!)}>{t('aiWorkspace.openCreatedWorkspace')}</Button>
        : intent ? <><Button disabled={busy} onClick={edit}>{t('aiWorkspace.bootstrapEdit')}</Button>
          <Button type="primary" loading={busy} disabled={Boolean(expired)} onClick={() => void confirm()}>{t('aiWorkspace.bootstrapConfirm')}</Button></>
        : <Button type="primary" loading={busy} disabled={!ready || Boolean(resolvedId)} onClick={() => void prepare()}>{t('aiWorkspace.preparePlan')}</Button>}
    </Space>}>
    <Space orientation="vertical" size={12} style={vertical}>
      <Alert type="info" showIcon message={t('aiWorkspace.bootstrapSafety')} />
      {failure && <Alert showIcon type="error" message={t(`aiWorkspace.error.${failure}`)} />}
      {intent ? <>
        <Descriptions size="small" column={1} items={[
          { key: 'project', label: t('aiWorkspace.project'), children: intent.projectName },
          { key: 'environment', label: t('security.environment'), children: intent.environmentName },
          { key: 'expiry', label: t('aiWorkspace.bootstrapExpires'), children: new Date(intent.expiresAt).toLocaleString(i18n.language) }
        ]} />
        {intent.status === 'SUCCEEDED' ? <Alert type="success" message={t('aiWorkspace.bootstrapDone')} /> : expired
          ? <Alert type="warning" message={t('aiWorkspace.error.PLAN_STALE')} />
          : <Alert type="warning" message={t('aiWorkspace.bootstrapReview')} />}
      </> : resolvedId ? <Typography.Text type="secondary">{busy ? t('common.loading') : t('aiWorkspace.bootstrapRecovery')}</Typography.Text> : <>
        {currentKind === 'PROJECT' ? <Space orientation="vertical" size={4} style={vertical}><Typography.Text>{t('aiWorkspace.project')}</Typography.Text>
          <Input aria-label={t('aiWorkspace.project')} value={projectName} maxLength={100} disabled={busy}
            onChange={event => { setProjectName(event.target.value); requestId.current = workspaceClientRequestId(); }} /></Space> : <Typography.Text strong>{project?.name}</Typography.Text>}
        <Space orientation="vertical" size={4} style={vertical}><Typography.Text>{t('security.environment')}</Typography.Text>
          <Input aria-label={t('security.environment')} value={environmentName} maxLength={50} disabled={busy}
            onChange={event => { setEnvironmentName(event.target.value); requestId.current = workspaceClientRequestId(); }} /></Space>
      </>}
    </Space>
  </Modal>;
}

function EnvironmentPicker({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState<Environment[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requested = params.get('environmentId');
  useEffect(() => {
    let active = true;
    setFailed(false);
    void getEnvironments(projectId).then(rows => { if (active) setItems(rows); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, attempt]);
  const selected = items?.some(item => item.id === requested) ? requested! : undefined;
  return <Space orientation="vertical" size={6} style={vertical}>
    <Typography.Text strong>{t('security.environment')}</Typography.Text>
    {failed ? <Button onClick={() => setAttempt(n => n + 1)}>{t('common.tryAgain')}</Button> : <Select
      aria-label={t('security.environment')} loading={!items} allowClear value={selected} style={{ width: '100%' }}
      options={items?.map(item => ({ value: item.id, label: item.name }))}
      onChange={environmentId => setParams({ projectId, ...(environmentId?{environmentId}:{}), ...(environmentId&&!params.get('continueCheckId')&&(params.get('view')==='project'||(!requested&&params.get('currentProjectCheckId')))?{view:'project'}:{}), ...(params.get('continueCheckId')?{continueCheckId:params.get('continueCheckId')!}:{}), ...(params.get('currentProjectCheckId')?{currentProjectCheckId:params.get('currentProjectCheckId')!}:{}) })}
      placeholder={t('aiWorkspace.projectDialogue.optionalEnvironment')} notFoundContent={t('security.emptyTitle')} />}
  </Space>;
}

type ManagementProps={management:ReturnType<typeof useWorkspaceManagement>};
function WorkspaceScope({ projectId, projectName,management }: { projectId: string; projectName: string }&ManagementProps) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const environmentId = params.get('environmentId');
  if (!environmentId || params.get('projectId') !== projectId) return <SectionCard><EmptyState title={t('aiWorkspace.chooseEnvironment')} /></SectionCard>;
  return <ScopedWorkspace key={projectId + ':' + environmentId} projectId={projectId} environmentId={environmentId} projectName={projectName} management={management} />;
}

function ScopedWorkspace({ projectId, environmentId, projectName,management }: { projectId: string; environmentId: string; projectName: string }&ManagementProps) {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const sessionId = params.get('sessionId');
  const taskId = params.get('taskId');
  const [context, setContext] = useState<WorkspaceContext>();
  const [sessions, setSessions] = useState<WorkspaceSession[]>();
  const [detail, setDetail] = useState<WorkspaceSessionDetail>();
  const [rules, setRules] = useState<SecurityRule[]>([]);
  const [endpoints, setEndpoints] = useState<SecurityEndpoint[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [pollError, setPollError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [newOverride, setNewOverride] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(()=>{const key='wt-browser-resume:'+projectId+':'+environmentId;const saved=sessionStorage.getItem(key);if(saved){sessionStorage.removeItem(key);return saved;}return params.get('continueCheckId')?'Run check '+params.get('continueCheckId'):'';});
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(new Set());
  const [diagnosisRequest, setDiagnosisRequest] = useState<{id:string; prompt:string; runId?:string; sessionId:string|null}>();
  const composerRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const focusComposer = () => composerRef.current?.querySelector('textarea')?.focus();
  const [lastError, setLastError] = useState<string>();
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState<{ prompt: string; providerId: string; revision: number; requestId: string; language: 'ru' | 'en'; sessionId: string | null }>();
  const [rememberContext,setRememberContext]=useState(true);
  const [busy, setBusy] = useState(false);
  const retryId = useRef<{ prompt: string; sessionId: string | null; id: string } | undefined>(undefined);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const setLocation = (nextSessionId?: string, nextTaskId?: string) =>
    setParams({ projectId, environmentId, ...(nextSessionId ? { sessionId: nextSessionId } : { new: '1' }), ...(nextTaskId ? { taskId: nextTaskId } : {}) }, { replace: true });

  useEffect(() => {
    let active = true;
    setLoadError(false);
    void Promise.all([getWorkspaceContext(projectId, environmentId), getWorkspaceSessions(projectId, environmentId)]).then(([ctx, rows]) => {
      if (active) { setContext(ctx); setSessions(rows); }
    }).catch(() => { if (active) setLoadError(true); });
    void getSecurityRules(projectId, environmentId).then(rows => { if (active) setRules(rows); }).catch(() => undefined);
    void getSecurityEndpoints(projectId, environmentId).then(rows => { if (active) setEndpoints(rows); }).catch(() => undefined);
    return () => { active = false; };
  }, [projectId, environmentId, attempt]);

  useEffect(() => {
    if (!sessionId && params.get('new') !== '1' && sessions?.length) {
      setParams({ projectId, environmentId, sessionId: sessions[0].id, ...(params.get('continueCheckId')?{continueCheckId:params.get('continueCheckId')!}:{}), ...(params.get('currentProjectCheckId')?{currentProjectCheckId:params.get('currentProjectCheckId')!}:{}) }, { replace: true });
    }
  }, [sessionId, params, sessions, projectId, environmentId, setParams]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setDetailError(false);
    if (!sessionId) { setDetail(undefined); return; }
    void getWorkspaceSession(projectId, environmentId, sessionId, controller.signal).then(value => {
      if (active) setDetail(current => workspaceMergeSession(current,value));
    }).catch(() => { if (active) setDetailError(true); });
    return () => { active = false; controller.abort(); };
  }, [projectId, environmentId, sessionId, attempt]);

  const currentDetail = detail?.session.id === sessionId ? detail : undefined;
  const session = currentDetail?.session;
  const tasks = useMemo(() => [...(currentDetail?.tasks ?? [])].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)), [currentDetail]);
  const selectedTask = tasks.find(task => task.id === taskId) ?? tasks.at(-1);
  const latestTask = tasks.at(-1);
  useEffect(()=>{const frame=requestAnimationFrame(()=>{const thread=threadRef.current;if(thread)thread.scrollTop=thread.scrollHeight;});return()=>cancelAnimationFrame(frame);},[latestTask?.id,latestTask?.status,sessionId,management.history.length,management.busy,Boolean(context),Boolean(sessions),detailError]);
  const toggleTask = (id: string) => setExpandedTasks(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const activeTask = tasks.find(task => workspaceTaskActive(task.status));
  const pollingTask = tasks.find(task => workspaceTaskPolling(task.status));
  const providerId = (session ? session.providerId : newOverride)??(!context?.provider&&context?.providers.length===1?context.providers[0].id:null);
  const provider = workspaceProvider(context, providerId);
  const labels = useMemo(() => new Map(rules.map(rule => [rule.id, localizeSecurityRule(rule, t).title])), [rules, t]);

  const endpointLabels = useMemo(() => new Map(endpoints.map(endpoint => [endpoint.id, endpoint.method + ' ' + endpoint.origin + endpoint.path])), [endpoints]);

  const replaceTask = useCallback((next: WorkspaceTask) => {
    setDetail(current => {
      if (!current || current.session.id !== next.sessionId) return current;
      const exists = current.tasks.some(task => task.id === next.id);
      return { ...current, tasks: exists ? current.tasks.map(task => task.id === next.id ? workspaceLatestTask(task,next) : task) : [...current.tasks, next] };
    });
  }, []);

  useEffect(() => {
    if (!pollingTask?.id) return;
    const controller = new AbortController();
    let active = true;
    let timer: number | undefined;
    const task = pollingTask.id;
    const poll = async () => {
      let delay = 1800;
      try {
        const next = await getWorkspaceTask(projectId, environmentId, task, controller.signal);
        if (!active) return;
        replaceTask(next); setPollError(false);
        if (!workspaceTaskPolling(next.status)) { setAttempt(n => n + 1); return; }
      } catch {
        if (!active) return;
        setPollError(true); delay = 5000;
      }
      if (active) timer = window.setTimeout(() => void poll(), delay);
    };
    void poll();
    return () => { active = false; controller.abort(); if (timer !== undefined) window.clearTimeout(timer); };
  }, [pollingTask?.id, projectId, environmentId, replaceTask, attempt]);

  const resetDraft = () => {
    setDiagnosisRequest(undefined);
    setConsent(undefined); setPrompt(''); setLastError(undefined); retryId.current = undefined;
  };
  const newDialog = () => {
    setLocation(); resetDraft(); setNewOverride(null); setExpandedTasks(new Set());
  };
  const openDialog = (id: string) => {
    setLocation(id); resetDraft(); setExpandedTasks(new Set());
  };
  const changeProvider = async (value: string) => {
    const next = value || null;
    setConsent(undefined);
    if (!session) { setNewOverride(next); return; }
    if (busy || activeTask || !context?.canManage) return;
    setBusy(true);
    try {
      const updated = await updateWorkspaceSession(projectId, environmentId, session.id, next);
      if (alive.current) setDetail(current => current?.session.id === updated.id ? { ...current, session: updated } : current);
    } catch { message.error(t('aiWorkspace.providerChangeFailed')); }
    finally { if (alive.current) setBusy(false); }
  };
  const savedConsent=Boolean(provider&&session?.contextConsent&&session.contextConsent.providerId===provider.id&&session.contextConsent.providerRevision===provider.revision&&session.contextConsent.destination===provider.baseUrl&&session.contextConsent.scopeRevision===(context?.scope.revision??0));
  const ready = Boolean(context?.canManage && prompt.trim() && prompt.trim().length <= MAX_PROMPT && (!sessionId || currentDetail) && !activeTask && !busy&&!management.busy);
  const revokeConsent=async()=>{if(!session||busy||activeTask)return;setBusy(true);try{const updated=await revokeWorkspaceConsent(projectId,environmentId,session.id);setDetail(row=>row?{...row,session:updated}:row);setConsent(undefined);}catch(e){setLastError(workspaceErrorCode(e)??'WORKSPACE_UNAVAILABLE');}finally{setBusy(false);}};
  const previewTask = () => {
    if (!ready) return;
    const text = prompt.trim();
    if(management.manage(text)){setConsent(undefined);setLastError(undefined);return;}
    if(workspaceWantsFailureDiagnosis(text) && /(?:locator|self.heal|repair|локатор|самовосстанов)/iu.test(text)) {
      // Only select the immediately preceding concrete failure in this dialogue.
      // If there is no such run, the protected panel asks for an explicit choice.
      const previousRun = [...tasks].reverse().find(task => task.runId && task.report?.functionalStatus !== 'NOT_RUN');
      const failedRun = previousRun?.report?.functionalStatus === 'FAILED' ? previousRun.runId ?? undefined : undefined;
      setDiagnosisRequest({id:workspaceClientRequestId(),prompt:text,runId:failedRun,sessionId});
      setPrompt(''); setConsent(undefined); setLastError(undefined); retryId.current=undefined;
      return;
    }
    if(!provider){setLastError('CONSENT_REQUIRED');return;}
    const id = retryId.current?.prompt === text && retryId.current.sessionId === sessionId ? retryId.current.id : workspaceClientRequestId();
    retryId.current = { prompt: text, sessionId, id };
    setLastError(undefined);
    const draft={ prompt: text, providerId: provider.id, revision: provider.revision, requestId: id, sessionId, language: workspaceDialogueLanguage(text,aiInterfaceLanguage(i18n.resolvedLanguage ?? i18n.language)) };
    if(savedConsent)void sendTask(draft,true);else setConsent(draft);
  };
  const sendTask = async (consentDraft=consent,reuse=false) => {
    const consent=consentDraft;
    if (busy || !consent || consent.sessionId !== sessionId || !provider || provider.id !== consent.providerId || provider.revision !== consent.revision || !context?.canManage || activeTask) return;
    setBusy(true);
    try {
      const continuation=params.get('continueCheckId')??params.get('currentProjectCheckId');
      if(continuation&&/(?:запус|выполн|run|execute)/iu.test(consent.prompt)){
        // Relative project-only drafts need a one-time Environment URL binding.
        // Already bound or authenticated Checks are not project-only drafts.
        const check=await getTest(continuation);
        if(check.projectId===projectId&&!check.environmentId&&!check.useProjectAuthentication&&check.url==='about:blank')await bindProjectDialogueCheck(projectId,continuation,environmentId);
      }
      let targetSession = session;
      if(targetSession&&!targetSession.providerId&&!context.provider&&providerId){
        targetSession=await updateWorkspaceSession(projectId,environmentId,targetSession.id,providerId);
        if(alive.current)setDetail(d=>d?{...d,session:targetSession!}:d);
      }
      if (!targetSession) {
        targetSession = await createWorkspaceSession(projectId, environmentId, providerId, workspaceDialogTitle(consent.prompt));
        if (!alive.current) return;
        setDetail({ session: targetSession, tasks: [] });
        setSessions(rows => [targetSession!, ...(rows ?? []).filter(row => row.id !== targetSession!.id)]);
        setLocation(targetSession.id);
        retryId.current = { prompt: consent.prompt, sessionId: targetSession.id, id: consent.requestId };
      }
      const task = await startWorkspaceTask(projectId, environmentId, targetSession.id, {
        prompt: consent.prompt, providerId: consent.providerId, providerRevision: consent.revision,
        language: consent.language, clientRequestId: consent.requestId, confirmedContext: !reuse, rememberContext: !reuse&&rememberContext,
        workflow: { kind: 'GENERIC', ...(continuation?{targetCheckId:continuation}:{}) }
      });
      if (!alive.current) return;
      replaceTask(task); setLocation(targetSession.id, task.id);
      setPrompt(''); setConsent(undefined); setLastError(undefined); retryId.current = undefined; setAttempt(n => n + 1);
    } catch (error) {
      const code = workspaceErrorCode(error);
      message.error(code ? t(`aiWorkspace.error.${code}`) : t('aiWorkspace.taskStartFailed'));
      if (alive.current) { setLastError(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); setConsent(undefined); setAttempt(n => n + 1); }
    } finally { if (alive.current) setBusy(false); }
  };
  const act = async (task: WorkspaceTask, kind: 'confirm' | 'cancel') => {
    if (busy || !context?.canManage || task.sessionId !== sessionId || kind === 'confirm' && (!workspaceCanConfirmPlan(task) || workspaceConfirmationStale(actionErrors[task.id]))) return;
    setBusy(true);
    try {
      const next = kind === 'confirm'
        ? await confirmWorkspaceTask(projectId, environmentId, task.id, task.planVersion!)
        : await cancelWorkspaceTask(projectId, environmentId, task.id);
      if (alive.current) { replaceTask(next); setActionErrors(current => {const copy = {...current}; delete copy[task.id]; return copy;}); setAttempt(n => n + 1); }
    } catch (error) {
      const code = workspaceErrorCode(error) ?? (kind === 'confirm' ? 'CONFIRM_FAILED' : 'CANCEL_FAILED');
      if (alive.current) { setActionErrors(current => ({...current,[task.id]:code})); setAttempt(n => n + 1); }
    } finally { if (alive.current) setBusy(false); }
  };
  if (loadError) return <ErrorState title={t('aiWorkspace.loadFailed')} onRetry={() => setAttempt(n => n + 1)} retryLabel={t('common.tryAgain')} />;
  if (!context || !sessions) return <LoadingState rows={4} label={t('common.loading')} />;
  const dialogTitle = (item: WorkspaceSession) => item.title === 'AI Workspace' && item.id === sessionId && tasks[0] ? workspaceDialogTitle(tasks[0].prompt) : item.title || t('aiWorkspace.newDialog');
  return <Row className="wt-workspace-layout" gutter={[12, 12]} align="top">
    <Col xs={24} lg={0}><div className="wt-workspace-mobile-dialogs"><Select aria-label={t('aiWorkspace.history')} value={sessionId ?? ''} disabled={busy} options={[{value:'',label:t('aiWorkspace.newDialog')},...sessions.map(item=>({value:item.id,label:dialogTitle(item)}))]} onChange={id=>id ? openDialog(id) : newDialog()} style={{flex:1,minWidth:0}} /><Button type="primary" disabled={busy || !context.canManage} onClick={newDialog}>{t('aiWorkspace.newDialog')}</Button></div></Col>
    <Col xs={0} lg={7}>
      <SectionCard size="small" title={t('aiWorkspace.history')} className="wt-workspace-sidebar" extra={<Button type="primary" size="small" disabled={busy || !context.canManage} onClick={newDialog}>{t('aiWorkspace.newDialog')}</Button>}>
        {!sessions.length ? <EmptyState title={t('aiWorkspace.noDialogs')} /> : <Space orientation="vertical" size={6} style={{ display: 'flex' }}>
          {sessions.map(item => <Button key={item.id} block type={sessionId === item.id ? 'default' : 'text'} disabled={busy}
            onClick={() => openDialog(item.id)} style={{ height: 'auto', padding: '7px 8px', textAlign: 'start', whiteSpace: 'normal', justifyContent: 'start' }}>
            <Space orientation="vertical" size={1} align="start">
              <Typography.Text strong={sessionId === item.id} style={wrapText}>{dialogTitle(item)}</Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{new Date(item.updatedAt).toLocaleString(i18n.language)}</Typography.Text>
            </Space>
          </Button>)}
        </Space>}
      </SectionCard>
    </Col>
    <Col xs={24} lg={17} className="wt-workspace-main">
      <Space orientation="vertical" size={12} style={vertical}>
        {detailError && <Alert showIcon type="error" message={t('aiWorkspace.dialogFailed')} action={<Button onClick={() => setAttempt(n => n + 1)}>{t('common.tryAgain')}</Button>} />}
        {pollError && <Alert showIcon type="warning" message={t('aiWorkspace.pollFailed')} action={<Button onClick={() => setAttempt(n => n + 1)}>{t('security.refresh')}</Button>} />}
        {sessionId && !currentDetail && !detailError ? <LoadingState rows={3} label={t('common.loading')} /> : !detailError && <>
          <SectionCard size="small" className="wt-workspace-conversation" title={session ? dialogTitle(session) : t('aiWorkspace.newDialog')}>
            <div ref={threadRef} className="wt-workspace-thread">
              <BootstrapMessages rows={management.history} environmentId={environmentId}/>
              {management.card}
              {!tasks.length && <Typography.Text type="secondary">{t('aiWorkspace.genericSupportedWorkflow')}</Typography.Text>}
              {tasks.map(task => {
                const expanded = task.id === selectedTask?.id || task.id === latestTask?.id || workspaceTaskActive(task.status) || expandedTasks.has(task.id);
                return <article className="wt-workspace-turn" key={task.id}>
                  <div className="wt-workspace-user"><Typography.Text type="secondary" className="wt-workspace-message-meta">{new Date(task.createdAt).toLocaleString(i18n.language)}</Typography.Text><div className="wt-workspace-user-bubble" style={wrapText}>{task.prompt}</div></div>
                  {expanded ? <TaskCard task={task} projectId={projectId} environmentId={environmentId} labels={labels} endpointLabels={endpointLabels} canManage={context.canManage}
                    connectionName={context.shopFixture?.connections.find(row => row.id === task.plan?.workflow?.connectionId)?.name} actionError={actionErrors[task.id]} busy={busy} onConfirm={() => void act(task, 'confirm')} onCancel={() => void act(task, 'cancel')}
                    onCollapse={task.id !== selectedTask?.id && task.id !== latestTask?.id && !workspaceTaskActive(task.status) ? () => toggleTask(task.id) : undefined} />
                    : <div className="wt-workspace-summary"><Space wrap size={6}>{workspaceTaskNeedsClarification(task) ? <Tag color="default">{t('aiWorkspace.needsClarification')}</Tag> : <StatusBadge status={task.status} label={t(`aiWorkspace.status.${task.status}`)} />}{!workspaceTaskNeedsClarification(task) && task.plan?.operation?.kind && <Typography.Text>{t(`aiWorkspace.operation.${task.plan.operation.kind}`,{defaultValue:task.plan.operation.kind})}</Typography.Text>}</Space><Button type="link" size="small" onClick={() => toggleTask(task.id)}>{t('aiWorkspace.showResult')}</Button></div>}
                </article>;
              })}
            </div>
            <div ref={composerRef} className="wt-workspace-composer">
              {currentDetail?.currentCheck&&<Typography.Text type="secondary" style={wrapText}>{t('aiWorkspace.currentCheck')}: <Link to={'/tests/'+encodeURIComponent(currentDetail.currentCheck.id)+'/edit'}>{currentDetail.currentCheck.name}</Link> · {currentDetail.currentCheck.stepCount}</Typography.Text>}
              {provider ? <details className="wt-workspace-model"><summary><Typography.Text type="secondary" style={wrapText}>{provider.name} · {provider.model}</Typography.Text> <Typography.Text type="secondary">{t('aiWorkspace.modelSettings')}</Typography.Text></summary>
                <Space wrap size={4}><Tag color={providerId ? 'gold' : 'blue'}>{t(providerId ? 'aiWorkspace.sessionOverride' : 'aiProvider.source.DEFAULT')}</Tag><Tag>{t(`aiProvider.destination.${destinationKind(provider.baseUrl)}`)}</Tag></Space>
                {context.canManage && <Select aria-label={t('aiWorkspace.dialogModel')} value={providerId ?? ''} onChange={value => void changeProvider(value)} disabled={busy || Boolean(activeTask)} options={[{ value: '', label: t('aiProvider.inheritDefault') }, ...context.providers.map(row => ({ value: row.id, label: row.name + ' · ' + row.model }))]} style={{ width:'100%',marginTop:6 }} />}
              </details> : <><Alert showIcon type="warning" message={t('aiWorkspace.noModel')} />{context.canManage && <Select aria-label={t('aiWorkspace.dialogModel')} value={providerId ?? ''} onChange={value => void changeProvider(value)} disabled={busy || Boolean(activeTask)} options={[{ value: '', label: t('aiProvider.inheritDefault') }, ...context.providers.map(row => ({ value: row.id, label: row.name + ' · ' + row.model }))]} style={{width:'100%'}} />}</>}
              {!context.scope.active && <Space wrap size={4}><Typography.Text type="secondary">{t('aiWorkspace.scopeInactive')}</Typography.Text><Link to={'/projects/'+encodeURIComponent(projectId)+'/security?environmentId='+encodeURIComponent(environmentId)}>{t('security.configuration')}</Link></Space>}
              {!context.canManage && <Alert type="info" showIcon message={t('aiWorkspace.readOnly')} />}
              {context.canManage && <>
                {lastError && <Alert showIcon type="error" message={t(`aiWorkspace.error.${lastError}`)} closable onClose={() => setLastError(undefined)} />}
                <Input.TextArea aria-label={t('aiWorkspace.taskPrompt')} placeholder={t(tasks.length ? 'aiWorkspace.continuePrompt' : 'aiWorkspace.genericPrompt')} autoSize={{minRows:2,maxRows:6}}
                  value={prompt} maxLength={MAX_PROMPT} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();previewTask();}}} onChange={event => {
                    const value = event.target.value; setPrompt(value); setConsent(undefined); setLastError(undefined); retryId.current = undefined;
                  }} disabled={busy || Boolean(activeTask)} />
      {consent && provider && <div className="wt-workspace-answer"><Space orientation="vertical" size={8} style={vertical}>
        <Alert type="info" showIcon message={t('aiWorkspace.contextConsentSummary')} />
        <details><summary>{t('aiWorkspace.contextConsentDetails')}</summary><Typography.Paragraph style={{margin:0,...wrapText}}>{t('aiWorkspace.genericContextConsent')}<br/>{t('aiWorkspace.genericReportConsent')}<br/>{t('aiWorkspace.draftModelBudget')}</Typography.Paragraph></details>
        <Descriptions size="small" column={1} items={[
          { key: 'project', label: t('aiWorkspace.project'), children: projectName },
          { key: 'model', label: t('aiProvider.model'), children: provider.name + ' · ' + provider.model },
          { key: 'destination', label: t('aiProvider.baseUrl'), children: <span style={wrapText}>{provider.baseUrl}</span> },
        ]} />
        {context.contextPreview && <Typography.Text type="secondary">{t('aiWorkspace.contextCounts', {
          checks: context.contextPreview.checksCount ?? 0, endpoints: context.contextPreview.endpointsCount ?? 0, rules: context.contextPreview.rulesCount ?? 0,
        })}</Typography.Text>}
        {context.scope.origins.length > 0 && <Typography.Text type="secondary" style={wrapText}>{t('aiWorkspace.scopeOrigins')}: {context.scope.origins.join(', ')}</Typography.Text>}
        {provider.baseUrl.startsWith('http:') && <Alert type="warning" message={t('aiProvider.httpWarning')} />}
        <Checkbox checked={rememberContext} onChange={e=>setRememberContext(e.target.checked)}>{t('aiWorkspace.rememberContext')}</Checkbox><Space wrap><Button type="primary" loading={busy} onClick={()=>void sendTask()} disabled={consent.sessionId!==sessionId||provider.id!==consent.providerId||provider.revision!==consent.revision}>{t('aiWorkspace.sendContext')}</Button><Button disabled={busy} onClick={()=>setConsent(undefined)}>{t('common.cancel')}</Button></Space>
      </Space></div>}

                <Space wrap><Button type="primary" onClick={previewTask} disabled={!ready}>{t('aiWorkspace.sendMessage')}</Button>{savedConsent&&<Button type="link" size="small" disabled={busy||!!activeTask} onClick={()=>void revokeConsent()}>{t('aiWorkspace.revokeContext')}</Button>}
                  {activeTask && <Typography.Text type="secondary">{t('aiWorkspace.activeTaskHint')}</Typography.Text>}</Space>
              </>}
            </div>
          </SectionCard>
          <WorkspaceDiagnostics projectId={projectId} environmentId={environmentId} canManage={context.canManage} scopeActive={context.scope.active && !busy && !activeTask} sessionId={sessionId} chatRequest={diagnosisRequest?.sessionId===sessionId?diagnosisRequest:undefined}
            onPrepareRerun={(checkId, dataCaseIndex) => { if (busy || activeTask) return; setConsent(undefined); setLastError(undefined); retryId.current = undefined; setPrompt(t('aiWorkspace.diagnosis.rerunPrompt', { checkId }) + (dataCaseIndex == null ? '' : ' ' + t('aiWorkspace.diagnosis.rerunDataCase', { dataCaseIndex }))); focusComposer(); }} />
        </>}
      </Space>
    </Col>

  </Row>;
}

function TaskCard({ task, projectId, environmentId, labels, endpointLabels, canManage, connectionName, busy, onConfirm, onCancel, onCollapse, actionError }: {
  task: WorkspaceTask; projectId: string; environmentId: string; labels: Map<string, string>; endpointLabels: Map<string, string>;
  canManage: boolean; connectionName?: string; actionError?: string; busy: boolean; onConfirm: () => void; onCancel: () => void; onCollapse?: () => void;
}) {
  const { t } = useTranslation();
  const counts = task.steps.filter(step => ['SUCCEEDED', 'FAILED', 'SKIPPED'].includes(step.status)).length;
  const links = workspaceTaskLinks(task, projectId, environmentId);
  const showSecurity = workspaceTaskHasSecurity(task);
  const genericResult = task.report?.genericResult;
  const resultRows = planRecords(genericResult?.runs);
  const validId = (value:unknown):value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
  const shownCheckLinks = new Set([...resultRows.map(row=>row.checkId),...planRecords(genericResult?.checks).map(row=>row.id)].filter(validId).map(id=>'/tests/'+encodeURIComponent(id)+'/edit'));
  const shownRunLinks = new Set(resultRows.map(row=>row.id).filter(validId).map(id=>'/runs/'+encodeURIComponent(id)));
  const checkLink = links.check && !shownCheckLinks.has(links.check) ? links.check : undefined;
  const runLink = links.run && !shownRunLinks.has(links.run) ? links.run : undefined;
  const moreChecks = links.checks?.filter(link=>!shownCheckLinks.has(link.href));
  const moreRuns = links.runs?.filter(link=>!shownRunLinks.has(link.href));
  const scheduleLink = links.schedule && !(validId(genericResult?.scheduleId) && links.schedule === '/schedules/'+encodeURIComponent(genericResult.scheduleId)+'/history') ? links.schedule : undefined;
  if(task.plan?.operation?.kind==='ANSWER'&&task.report)return <div className="wt-workspace-answer"><WorkspaceMarkdown text={task.report.summary}/></div>;
  const pending = task.status === 'AWAITING_CONFIRMATION';
  const draft = workspacePlanningDraft(task);
  const canConfirm = workspaceCanConfirmPlan(task);
  const createdScheduleId = task.report?.links.projectId===projectId && task.report.links.environmentId===environmentId && ((task.plan?.operation?.kind==='CREATE_WORKFLOW' && task.plan.operation.schedule)||task.plan?.operation?.kind==='CREATE_SCHEDULE') && validId(task.scheduleId ?? task.report.links.scheduleId ?? task.report.scheduleId) ? String(task.scheduleId ?? task.report.links.scheduleId ?? task.report.scheduleId) : undefined;
  return <div className="wt-workspace-answer">
    <Space orientation="vertical" size={8} style={vertical}>
      <Space wrap size={6}>{workspaceTaskNeedsClarification(task) ? <Tag color="default">{t('aiWorkspace.needsClarification')}</Tag> : <StatusBadge status={task.status} tone={task.status === 'PARTIAL' ? 'warning' : 'info'} label={t(`aiWorkspace.status.${task.status}`)} />}<Typography.Text type="secondary" style={{fontSize:12}}>{task.modelCalls===0&&task.status!=='PLANNING'?t('aiWorkspace.localOperation'):task.providerName+' · '+task.model}</Typography.Text>{onCollapse && <Button size="small" type="link" onClick={onCollapse}>{t('aiWorkspace.hideResult')}</Button>}</Space>
      {canManage && workspaceTaskActive(task.status) && <Popconfirm title={t('aiWorkspace.cancelConfirm')} onConfirm={onCancel} okText={t('aiWorkspace.stop')} cancelText={t('common.cancel')}>
        <Button danger disabled={busy}>{t('aiWorkspace.stop')}</Button>
      </Popconfirm>}
      {draft && <WorkspacePlanningDraftPanel draft={draft} expanded={workspaceTaskActive(task.status) || draft.phase !== 'READY'} />}
      {workspaceHasPlanningDraft(task) && !draft && <Alert showIcon type="error" message={t('aiWorkspace.draftUnavailable')} />}
      {(task.plan?.operation?.kind === 'CLARIFY' || draft?.question) && <div className="wt-workspace-exact-step"><Typography.Text strong>{t('aiWorkspace.needsClarification')}</Typography.Text><Typography.Paragraph style={{...wrapText,margin:'4px 0'}}>{draft?.question || task.plan?.operation?.question}</Typography.Paragraph></div>}
      {task.plan && task.plan.operation?.kind !== 'CLARIFY' && <details className="wt-workspace-plan" key={task.id + ':' + pending} open={pending || !task.report && task.status !== 'CANCELLED' && task.status !== 'FAILED'}>
        <summary>{t('aiWorkspace.plan')} {task.plan.operation && <Tag>{t(`aiWorkspace.operation.${task.plan.operation.kind}`, {defaultValue:task.plan.operation.kind})}</Tag>}</summary>
        {task.plan.operation ? <GenericPlan operation={task.plan.operation} details={task.plan.details} projectId={projectId} /> : <Descriptions column={1} size="small" items={[
          { key: 'target', label: t('aiWorkspace.target'), children: <span style={wrapText}>{(task.plan.workflow ? '' : 'GET ') + task.plan.targetUrl}</span> },
          ...(task.plan.workflow ? [
            { key: 'workflow', label: t('aiWorkspace.workflowType'), children: t(task.plan.workflow.kind === 'SHOP_CHECKOUT' ? 'aiWorkspace.workflowShop' : task.plan.workflow.kind === 'SHOP_RERUN' ? 'aiWorkspace.workflowRerun' : 'aiWorkspace.workflowReschedule') },
            { key: 'product', label: t('aiWorkspace.shopProduct'), children: task.plan.workflow.productName },
            { key: 'price', label: t('aiWorkspace.shopExpectedPrice'), children: t('aiWorkspace.shopPriceValue', { price: task.plan.workflow.price }) },
            { key: 'connection', label: t('aiWorkspace.shopConnection'), children: connectionName ?? task.plan.workflow.connectionId },
            ...(task.plan.workflow.kind === 'SHOP_RESCHEDULE' && task.plan.workflow.previousCron ? [{ key: 'previousCron', label: t('aiWorkspace.previousSchedule'), children: task.plan.workflow.previousCron + ' · ' + task.plan.workflow.timezone }] : []),
            ...(task.plan.workflow.kind !== 'SHOP_RERUN' ? [{ key: 'schedule', label: t('aiWorkspace.shopDailyTime'), children: task.plan.workflow.dailyTime + ' · ' + task.plan.workflow.timezone }] : []),
            ...(task.plan.workflow.suiteId ? [{ key: 'suite', label: t('aiWorkspace.linkedSuite'), children: <Link to={'/projects/' + encodeURIComponent(projectId) + '/suites?suiteId=' + encodeURIComponent(task.plan.workflow.suiteId)}>{t('aiWorkspace.openSuite')}</Link> }] : []),
            ...(task.plan.workflow.scheduleId ? [{ key: 'existingSchedule', label: t('aiWorkspace.existingSchedule'), children: <Link to={'/schedules/' + encodeURIComponent(task.plan.workflow.scheduleId) + '/history'}>{t('aiWorkspace.openSchedule')}</Link> }] : []),
          ] : [{ key: 'status', label: t('aiWorkspace.expectedStatus'), children: task.plan.expectedStatus }]),
          ...(typeof task.plan.timeoutMs === 'number' ? [{ key: 'timeout', label: t('aiWorkspace.planTimeout'), children: t('aiWorkspace.durationMs', { ms: task.plan.timeoutMs }) }] : []),
        ]} />}
        {task.plan.explanation && <div><Typography.Text strong>{t('aiWorkspace.planExplanation')}</Typography.Text><WorkspaceMarkdown text={task.plan.explanation}/></div>}
        {!task.plan.operation && <Typography.Text type="secondary">{t(task.plan.workflow?.kind === 'SHOP_CHECKOUT' ? 'aiWorkspace.shopSupportedWorkflow' : task.plan.workflow?.kind === 'SHOP_RERUN' ? 'aiWorkspace.rerunHint' : task.plan.workflow?.kind === 'SHOP_RESCHEDULE' ? 'aiWorkspace.rescheduleHint' : 'aiWorkspace.supportedWorkflow')}</Typography.Text>}
        {task.plan.workflow?.kind !== 'SHOP_RESCHEDULE' && task.plan.checks && task.plan.checks.length > 0 && <SectionCard title={t('aiWorkspace.plannedChecks')}>
          <Space orientation="vertical" size={12} style={vertical}>
            {task.plan.checks.map((check, index) => <div key={check.kind + index}>
              <Space wrap><Tag color="blue">{t(`aiWorkspace.checkKind.${check.kind}`)}</Tag><Typography.Text strong style={wrapText}>{check.name}</Typography.Text></Space>
              <ul style={{ margin: '4px 0 0', paddingInlineStart: 20 }}>{check.assertions.map((assertion, position) => <li key={position} style={wrapText}>{assertion}</li>)}</ul>
            </div>)}
          </Space>
        </SectionCard>}
        <div className="wt-workspace-steps">{task.plan.steps.map((step, index) => {
          const status = task.steps[index]?.kind === step.kind ? task.steps[index].status : task.steps.find(row => row.kind === step.kind)?.status;
          return <Space wrap key={step.kind + index}>
            <Typography.Text>{index + 1}. {t(`aiWorkspace.step.${step.kind}`)}</Typography.Text>
            {status && <StatusBadge status={status} label={t(`aiWorkspace.stepStatus.${status}`)} />}
          </Space>;
        })}</div>
      </details>}
      {actionError && workspaceTaskActive(task.status) && <Alert showIcon type="error" message={actionError === 'CONFIRM_FAILED' ? t('aiWorkspace.confirmFailed') : actionError === 'CANCEL_FAILED' ? t('aiWorkspace.cancelFailed') : t(`aiWorkspace.error.${actionError}`)} description={workspaceConfirmationStale(actionError) ? t('aiWorkspace.stalePlanAction') : undefined} /> }
      {pending && !canConfirm && <Alert showIcon type="warning" message={t('aiWorkspace.draftApprovalBlocked')} />}
      {pending && canConfirm && <Alert showIcon type="warning" message={t(task.plan?.operation ? 'aiWorkspace.genericPlanConsent' : task.plan?.workflow?.kind === 'SHOP_CHECKOUT' ? 'aiWorkspace.shopPlanConsent' : task.plan?.workflow?.kind === 'SHOP_RERUN' ? 'aiWorkspace.rerunPlanConsent' : task.plan?.workflow?.kind === 'SHOP_RESCHEDULE' ? 'aiWorkspace.reschedulePlanConsent' : 'aiWorkspace.planConsentHint')}
        action={canManage && task.plan?.operation && <Button type="primary" onClick={onConfirm} disabled={busy || !canConfirm || workspaceConfirmationStale(actionError)}>{t('aiWorkspace.confirmPlan')}</Button>} />}
      {workspaceTaskActive(task.status) && task.steps.length > 0 && <Progress percent={Math.round(100 * counts / task.steps.length)} showInfo={false} status={task.status === 'FAILED' ? 'exception' : undefined} />}
      {task.errorCode && <Alert type="warning" showIcon message={workspaceErrorCode(task.errorCode) ? t(`aiWorkspace.error.${task.errorCode}`) : t('aiWorkspace.taskError')}
        {...(/^[A-Z0-9_]{1,60}$/.test(task.errorCode) ? { description: task.errorCode } : {})} />}
      {task.report?.genericResult?.trialOnly===true&&<Alert type="info" message={t('aiWorkspace.trialOnly')}/>}
      {task.report && task.plan?.operation?.kind !== 'CLARIFY' && <ReportCard report={task.report} showSecurity={showSecurity} kind={task.plan?.workflow?.kind} labels={labels} endpointLabels={endpointLabels} />}
      {createdScheduleId && <><RecurringScheduleControl key={'recurring-'+createdScheduleId} scheduleId={createdScheduleId} canManage={canManage}/><WorkspaceScheduleActivation key={createdScheduleId} scheduleId={createdScheduleId} canManage={canManage} /></>}
      {(checkLink || runLink || links.suite || links.suiteRun || scheduleLink || moreChecks?.length || moreRuns?.length || showSecurity) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px' }}>
        {checkLink && <Link to={checkLink}>{t('aiWorkspace.openCheck')}</Link>}
        {runLink && <Link to={runLink}>{t('aiWorkspace.openRun')}</Link>}
        {moreChecks?.map((row, index) => <Link key={row.href + index} to={row.href}>{t('aiWorkspace.openNamedCheck', { name: row.label })}</Link>)}
        {moreRuns?.map((row, index) => <Link key={row.href + index} to={row.href}>{t('aiWorkspace.openNamedRun', { name: row.label })}</Link>)}
        {links.suite && <Link to={links.suite}>{t('aiWorkspace.openSuite')}</Link>}
        {links.suiteRun && <Link to={links.suiteRun}>{t('aiWorkspace.openSuiteRun')}</Link>}
        {scheduleLink && <Link to={scheduleLink}>{t('aiWorkspace.openSchedule')}</Link>}
        {showSecurity && <Link to={links.security}>{t('aiWorkspace.openSecurity')}</Link>}
      </div>}
    </Space>
  </div>;
}

function ReportCard({ report, kind, labels, endpointLabels, showSecurity }: { report: WorkspaceReport; kind?: ShopWorkspaceKind; labels: Map<string, string>; endpointLabels: Map<string, string>; showSecurity: boolean }) {
  const { t } = useTranslation();
  const redundantSummary = report.genericResult && ['Фактические результаты операции WrightTest. Они не являются доказательством уязвимости.', 'Factual WrightTest operation results. These do not establish vulnerabilities.'].includes(report.summary);
  return <div className="wt-workspace-report">
    <Space orientation="vertical" size={8} style={vertical}>
      <Typography.Text strong>{t('aiWorkspace.genericResult')}</Typography.Text>
      {!redundantSummary && <WorkspaceMarkdown text={report.summary}/>}
      {report.functionalStatus !== 'NOT_RUN' && <Row gutter={[12, 4]}>
        <Col xs={24} sm={12} xl={8} style={{ minWidth: 0 }}>
          <Space orientation="vertical" size={4} style={vertical}>
            <Typography.Text type="secondary" style={wrapText}>{t('aiWorkspace.functionalStatus')}</Typography.Text>
            <div><StatusBadge status={report.functionalStatus} label={t(`suiteRun.status.${report.functionalStatus}`,{defaultValue:report.functionalStatus})} /></div>
          </Space>
        </Col>
        {!report.genericResult && !report.checks?.length && report.functionalStatus !== 'NOT_RUN' && <Col xs={24} sm={12} xl={8} style={{ minWidth: 0 }}>
          <Space orientation="vertical" size={4} style={vertical}>
            <Typography.Text type="secondary" style={wrapText}>{t('aiWorkspace.actualStatus')}</Typography.Text>
            <Typography.Text strong>{report.httpStatus ?? '—'}</Typography.Text>
          </Space>
        </Col>}
        <Col xs={24} sm={12} xl={8} style={{ minWidth: 0 }}>
          <Space orientation="vertical" size={4} style={vertical}>
            <Typography.Text type="secondary" style={wrapText}>{t('aiWorkspace.duration')}</Typography.Text>
            <Typography.Text strong>{typeof report.durationMs === 'number' ? t('aiWorkspace.durationMs', { ms: report.durationMs }) : '—'}</Typography.Text>
          </Space>
        </Col>
      </Row>}
      {report.genericResult && <GenericResult result={report.genericResult} singleRunSummary={report.functionalStatus !== 'NOT_RUN'} projectId={report.links.projectId} environmentId={report.links.environmentId} />}
      {report.checks && report.checks.length > 0 && <>
        <Typography.Text strong>{t('aiWorkspace.checkOutcomes')}</Typography.Text>
        <Table size="small" pagination={false} scroll={{ x: 360 }} dataSource={report.checks} rowKey="checkId" columns={[
          { title: t('aiWorkspace.checkName'), render: (_, row) => <Typography.Text style={wrapText}>{row.name}</Typography.Text> },
          { title: t('security.resultStatus'), render: (_, row) => <StatusBadge status={row.status} label={row.status} /> },
          { title: t('aiWorkspace.duration'), render: (_, row) => typeof row.durationMs === 'number' ? t('aiWorkspace.durationMs', { ms: row.durationMs }) : '—' },
        ]} />
        {report.orderId && <Typography.Text style={wrapText}>{t('aiWorkspace.shopOrderResult')}: {report.orderId}</Typography.Text>}
      </>}
      {kind !== 'SHOP_RERUN' && report.scheduleId && report.cron && report.timezone && <Typography.Text type="secondary">{t(kind === 'SHOP_RESCHEDULE' ? 'aiWorkspace.updatedSchedule' : 'aiWorkspace.createdSchedule')}: {report.cron} · {report.timezone}</Typography.Text>}
      {report.functionalStatus === 'NOT_RUN' && <Typography.Text type="secondary">{t('aiWorkspace.noNewRun')}</Typography.Text>}
      {showSecurity && <><Typography.Text strong>{t('aiWorkspace.passiveResults')}</Typography.Text>
      <Typography.Text type="secondary">{t('aiWorkspace.resultsHint')}</Typography.Text>
      {report.passiveResults.length > 0 && <Typography.Text type="secondary">{t('aiWorkspace.outcomeCounts', {
        pass: report.passiveResults.filter(item => item.status === 'PASS').length,
        fail: report.passiveResults.filter(item => item.status === 'FAIL').length,
        unavailable: report.passiveResults.filter(item => item.status === 'NOT_TESTED').length,
        na: report.passiveResults.filter(item => item.status === 'N/A').length,
      })}</Typography.Text>}
      {report.passiveResults.length ? <Table size="small" pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 450 }}
        dataSource={report.passiveResults} rowKey={row => (row.endpointId ?? '') + ':' + row.ruleId} columns={[
          ...(report.passiveResults.some(row => row.endpointId) ? [{ title: t('aiWorkspace.resultEndpoint'), render: (_: unknown, row: WorkspaceReport['passiveResults'][number]) => <Typography.Text style={wrapText}>{(row.endpointId && endpointLabels.get(row.endpointId)) || (row.endpointId ? t('aiProvider.endpointUnavailable', { id: row.endpointId }) : '—')}</Typography.Text> }] : []),
          { title: t('security.rule'), render: (_, row) => labels.get(row.ruleId) ?? row.ruleId },
          { title: t('security.resultStatus'), render: (_, row) => <Tag color={row.status === 'PASS' ? 'success' : row.status === 'FAIL' ? 'error' : 'default'}>{row.status}</Tag> },
          { title: t('security.evidence'), render: (_, row) => {
            const value = row.evidence;
            const evidence = value && typeof value === 'object' && !Array.isArray(value) ? safeEvidence(value as SecurityAnalysisResult['evidence']) : null;
            return evidence?.code ? t(`security.evidenceCode.${evidence.code}`) : '—';
          } },
        ]} /> : <Typography.Text type="secondary">{t('aiWorkspace.noPassiveResults')}</Typography.Text>}
      {report.findings && <>
        <Typography.Text strong>{t('aiWorkspace.findings')}</Typography.Text>
        {report.findings.length > 0 ? <Table size="small" rowKey={row => (row.endpointId ?? '') + ':' + row.ruleId} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 450 }}
          dataSource={report.findings} columns={[
            ...(report.findings.some(row => row.endpointId) ? [{ title: t('aiWorkspace.resultEndpoint'), render: (_: unknown, row: NonNullable<WorkspaceReport['findings']>[number]) => <Typography.Text style={wrapText}>{(row.endpointId && endpointLabels.get(row.endpointId)) || (row.endpointId ? t('aiProvider.endpointUnavailable', { id: row.endpointId }) : '—')}</Typography.Text> }] : []),
            { title: t('security.rule'), render: (_, row) => labels.get(row.ruleId) ?? row.ruleId },
            { title: t('security.resultStatus'), render: (_, row) => <Tag>{t(`security.findingStatus.${row.status}`)}</Tag> },
            { title: t('security.severityLabel'), render: (_, row) => t(`security.severity.${row.severity}`) },
          ]} /> : <Typography.Text type="secondary">{t('aiWorkspace.noFindings')}</Typography.Text>}
      </>}
      </>}
      {report.recommendations.length > 0 && <>
        <Typography.Text strong>{t('aiProvider.recommendations')}</Typography.Text>
        <ul style={{ margin: 0, paddingInlineStart: 20 }}>{report.genericResult?.kind==='PASSIVE_ANALYSIS'?[...new Set(report.passiveResults.filter(r=>r.status==='FAIL').map(r=>r.ruleId))].map(id=><li key={id} style={wrapText}>{t(`security.rules.${id}.remediation`,{defaultValue:labels.get(id)??id})}</li>):report.recommendations.map((text, index) => <li key={index} style={wrapText}>{text}</li>)}</ul>
      </>}
    </Space>
  </div>;
}


// The server supplies the immutable, scoped plan. Do not infer fields from the user prompt,
// or collapse the approved operation into summaries that conceal assertions.
function PlanJson({ value }: { value: unknown }) {
  return <pre style={{ margin: '4px 0', padding: 10, border: '1px solid var(--ant-color-border-secondary, #ddd)', borderRadius: 6, maxWidth: '100%', maxHeight: 420, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12 }}>{JSON.stringify(value, null, 2)}</pre>;
}
function TypedSteps({ steps }: { steps: Step[] }) {
  const { t } = useTranslation();
  return <Space orientation="vertical" size={4} style={vertical}>{steps.map((step, index) => {
    const summary = workspaceStepSummary(step);
    return <div key={index} className="wt-workspace-exact-step">
      <Space wrap><Typography.Text type="secondary">{index + 1}.</Typography.Text><Tag color={step.action.startsWith('assert') || ['compareScreenshot','accessibilityAudit','downloadAssert'].includes(step.action) || summary.assertions.length ? 'blue' : 'default'}>{t(`step.action.${step.action}`, { defaultValue: step.action })}</Tag></Space>
      {summary.target && <Typography.Paragraph code style={{ ...wrapText, margin: '4px 0' }}>{summary.target}</Typography.Paragraph>}
      {summary.value !== undefined && <Typography.Paragraph style={{ ...wrapText, margin: '4px 0' }}>{t('aiWorkspace.stepValue')}: <Typography.Text code>{summary.value}</Typography.Text></Typography.Paragraph>}
      {summary.expected !== undefined && <Typography.Paragraph style={{ ...wrapText, margin: '4px 0' }}>{t('aiWorkspace.diagnosis.expected')}: <Typography.Text code>{summary.expected}</Typography.Text></Typography.Paragraph>}
      {step.visual&&<Typography.Paragraph style={{...wrapText,margin:'4px 0'}}>{t('quality.captureScope')}: {t(step.visual.scope==='viewport'?'quality.viewport':'quality.element')} · {t('quality.diffRatioPercent')}: {step.visual.maxDiffRatio*100}% · {t('quality.pixelThreshold')}: {step.visual.pixelThreshold} · {t('quality.maskSelectors')}: {step.visual.masks?.join(', ')||'—'} · {step.visual.baselineId?t('quality.pinnedBaseline')+': '+step.visual.baselineId:t('quality.useActiveBaseline')}</Typography.Paragraph>}
      {step.accessibility&&<Typography.Paragraph style={{...wrapText,margin:'4px 0'}}>{t('quality.ruleTags')}: {step.accessibility.tags.join(', ')} · {t('quality.blockingImpacts')}: {step.accessibility.blockingImpacts.map(impact=>t(`quality.impact.${impact}`)).join(', ')}</Typography.Paragraph>}
      {step.upload&&<Alert type="warning" showIcon message={t('quality.uploadWarning')} description={<Typography.Text style={wrapText}>{t('quality.fixture')}: {step.upload.assetId}</Typography.Text>}/>}
      {step.download&&<Typography.Paragraph style={{...wrapText,margin:'4px 0'}}>{t('quality.expectedFilename')}: {step.download.filename} · {t('quality.sha256')}: {step.download.sha256??t('quality.notVerified')} · {t('quality.minBytes')}: {step.download.minBytes??1} · {t('quality.maxBytes')}: {step.download.maxBytes??1048576}</Typography.Paragraph>}
      {summary.assertions.length > 0 && <><Typography.Text strong>{t('step.assertions')}</Typography.Text><ul style={{ margin: '4px 0', paddingInlineStart: 20 }}>{summary.assertions.map((assertion, position) => <li key={position} style={wrapText}>{assertion}</li>)}</ul></>}
      {summary.captures.length > 0 && <Space wrap><Typography.Text type="secondary">{t('aiWorkspace.stepCaptures')}</Typography.Text>{summary.captures.map(name => <Tag key={name}>{name}</Tag>)}</Space>}
      <details style={{ marginTop: 2 }}><summary style={{ cursor: 'pointer' }}>{t('aiWorkspace.exactParameters')}</summary><PlanJson value={step} /></details>
    </div>;
  })}</Space>;
}
const planRecords = (value: unknown) => Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row)) : [];
const planRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function GenericPlan({ operation, details, projectId }: { operation: GenericWorkspaceOperation; details?: Record<string, unknown>; projectId: string }) {
  const { t } = useTranslation();
  const { kind, steps, appendSteps, httpAssertions, replaceHttpAssertion } = operation;
  const before = planRecord(details?.before); const after = planRecord(details?.after);
  const check = planRecord(details?.check); const suite = planRecord(details?.suite);
  const approvedChecks = planRecords(details?.checks);
  const browserOrigins = Array.isArray(details?.browserOrigins) ? details.browserOrigins.filter((v): v is string => typeof v === 'string') : [];
  const httpOrigins = Array.isArray(details?.httpOrigins) ? details.httpOrigins.filter((v): v is string => typeof v === 'string') : [];
  const browserRequests = planRecords(details?.browserRequests);
  const isolated = planRecord(details?.browserIsolation);
  const isolationPolicies=planRecords(isolated.policies);
  const dependencyOrigins=[...new Set(isolationPolicies.flatMap(row=>Array.isArray(row.dependencyOrigins)?row.dependencyOrigins.filter((v):v is string=>typeof v==='string'):[]))];
  const yesNo = (value: boolean) => t(value ? 'aiWorkspace.yes' : 'aiWorkspace.no');
  const renderExisting = (row: Record<string, unknown>) => <div style={{ borderInlineStart: '2px solid var(--ant-color-border-secondary, #ddd)', paddingInlineStart: 10 }}>
    {!!row.name && <Typography.Text strong style={wrapText}>{String(row.name)}</Typography.Text>}
    {planRecords(row.steps).map((step, index) => <div key={index}><Typography.Text>{index + 1}. {t(`step.action.${step.action}`, {defaultValue:String(step.action)})}</Typography.Text> {step.method != null && <Tag>{String(step.method)}</Tag>}{Array.isArray(step.assertionTypes) && step.assertionTypes.map((value, i) => <Tag key={i}>{String(value)}</Tag>)}</div>)}
  </div>;
  return <Space orientation="vertical" size={10} style={vertical}>
    {(operation.checkId || operation.suiteId || operation.scheduleId || operation.testId || operation.runIds?.length) && <Space wrap>
      {operation.testId && <Link to={'/tests/' + encodeURIComponent(operation.testId) + '/edit'}>{t('aiWorkspace.openCheck')}</Link>}
      {operation.checkId && <Link to={'/tests/' + encodeURIComponent(operation.checkId) + '/edit'}>{t('aiWorkspace.openCheck')}</Link>}
      {operation.suiteId && <Link to={'/projects/' + encodeURIComponent(projectId) + '/suites?suiteId=' + encodeURIComponent(operation.suiteId)}>{t('aiWorkspace.openSuite')}</Link>}
      {operation.scheduleId && <Link to={'/schedules/' + encodeURIComponent(operation.scheduleId) + '/history'}>{t('aiWorkspace.openSchedule')}</Link>}
      {operation.runIds?.map((id, i) => <Link key={id} to={'/runs/' + encodeURIComponent(id)}>{t('aiWorkspace.openRun')} {i + 1}</Link>)}
    </Space>}
    {kind==='CREATE_MONITOR'&&<div className="wt-workspace-exact-step"><Alert type="info" showIcon message={t('continuous.disabledDraftHint')}/><Typography.Text strong>{t('continuous.monitorTarget')}: {operation.targetKind==='suite'?t('continuous.suite'):t('project.check')}</Typography.Text><Typography.Paragraph>{t('continuous.everyMinutes',{count:operation.intervalMinutes??15})} · {operation.timezone}</Typography.Paragraph><Typography.Paragraph>{t('continuous.failureThreshold')}: {operation.failureThreshold} · {t('continuous.recoveryThreshold')}: {operation.recoveryThreshold}</Typography.Paragraph><Typography.Text>{t('continuous.destinations')}: {planRecords(after.destinations).map(d=>String(d.name??d.id)).join(', ')||'—'}</Typography.Text><PlanJson value={after}/></div>}
    <Descriptions column={1} size="small" items={[
      ...(operation.name || check.name || suite.name ? [{ key:'name',label:t('aiWorkspace.checkName'),children:String(operation.name ?? check.name ?? suite.name) }] : []),
      ...(operation.url ? [{key:'url',label:t('aiWorkspace.target'),children:<Typography.Text style={wrapText}>{operation.url}</Typography.Text>}] : []),
      ...(typeof operation.run === 'boolean' ? [{key:'run',label:t('aiWorkspace.executeNow'),children:yesNo(operation.run)}] : []),
      ...(typeof operation.passive === 'boolean' ? [{key:'passive',label:t('aiWorkspace.operation.PASSIVE_ANALYSIS'),children:yesNo(operation.passive)}] : []),
      ...(operation.dataCaseIndex !== undefined ? [{key:'case',label:t('capture.results.dataCase'),children:operation.dataCaseIndex}] : []),
      ...(operation.variableName ? [{key:'variable',label:t('capture.results.name'),children:operation.variableName}] : []),
      ...(operation.hours !== undefined ? [{key:'hours',label:t('aiWorkspace.historyHours'),children:operation.hours}] : []),
      ...(operation.status ? [{key:'status',label:t('security.resultStatus'),children:t(`suiteRun.status.${operation.status}`,{defaultValue:operation.status})}] : []),
      ...(operation.endpointIds ? [{key:'endpointCount',label:t('aiWorkspace.resultEndpoint'),children:operation.endpointIds.length}] : []),
      ...(operation.ruleIds ? [{key:'ruleCount',label:t('security.rule'),children:operation.ruleIds.length}] : []),
      ...(operation.cron ? [{key:'cron',label:t('aiWorkspace.createdSchedule'),children:<Typography.Text code>{operation.cron} · {operation.timezone}</Typography.Text>}] : []),
    ]} />
    {(browserOrigins.length > 0 || httpOrigins.length > 0 || browserRequests.length > 0) && <div className="wt-workspace-network"><Typography.Text strong>{t('aiWorkspace.approvedNetwork')}</Typography.Text>
      <Space orientation="vertical" size={6} style={vertical}>
        {isolated.mode==='ISOLATED'&&<><Alert showIcon type="info" message={t('aiWorkspace.isolatedBrowserPlan')} description={t('aiWorkspace.isolatedBrowserPlanHint')}/>
          {isolationPolicies.some(p=>p.allowSavedAuthentication===true)&&<Tag color="blue">{t('aiWorkspace.isolatedBrowserSavedAuth')}</Tag>}
          {!!dependencyOrigins.length&&<div><Typography.Text strong>{t('aiWorkspace.isolatedBrowserDependencies')}</Typography.Text>{dependencyOrigins.map(origin=><Typography.Paragraph key={origin} style={{...wrapText,margin:'2px 0'}}>{origin}</Typography.Paragraph>)}</div>}</>}
        {browserOrigins.length > 0 && <div><Typography.Text strong>{t('aiWorkspace.browserOrigins')}</Typography.Text>{browserOrigins.map(origin => <Typography.Paragraph key={origin} style={{ ...wrapText, margin:'2px 0' }}>{origin}</Typography.Paragraph>)}</div>}
        {httpOrigins.length > 0 && <div><Typography.Text strong>{t('aiWorkspace.httpOrigins')}</Typography.Text>{httpOrigins.map(origin => <Typography.Paragraph key={origin} style={{ ...wrapText, margin:'2px 0' }}>{origin}</Typography.Paragraph>)}</div>}
        {browserRequests.length > 0 && <div><Typography.Text strong>{t('aiWorkspace.browserRequests')}</Typography.Text>{browserRequests.map((request,index) => <Typography.Paragraph key={index} code style={{...wrapText,margin:'2px 0'}}>{String(request.method)} {String(request.url)}</Typography.Paragraph>)}</div>}
      </Space>
    </div>}
    {kind === 'CREATE_WORKFLOW' && <><Typography.Text strong>{t('aiWorkspace.plannedChecks')} · {operation.checks?.length ?? 0}</Typography.Text>{operation.checks?.map((check,index)=><details key={check.key} open className="wt-workspace-plan-check"><summary><Typography.Text strong>{index+1}. {check.name}</Typography.Text> <Tag>{check.steps.length}</Tag></summary><Typography.Text style={wrapText}>{check.url}</Typography.Text><TypedSteps steps={check.steps}/></details>)}
      {!!operation.mappings?.length && <><Typography.Text strong>{t('aiWorkspace.workflowMappings')}</Typography.Text>{operation.mappings.map((mapping,index)=><div key={index} style={wrapText}><Typography.Text code>{mapping.sourceKey}: {mapping.outputVariable}</Typography.Text> → <Typography.Text code>{mapping.targetKey}: {mapping.targetVariable}</Typography.Text> · {t(mapping.required ? 'aiWorkspace.mappingRequired' : 'aiWorkspace.mappingOptional')}</div>)}</>}
      {operation.schedule && <div className="wt-workspace-network"><Typography.Text strong>{operation.schedule.name}</Typography.Text><Typography.Paragraph style={{margin:0,...wrapText}}>{operation.schedule.cron} · {operation.schedule.timezone}</Typography.Paragraph><Tag color="gold">{t('aiWorkspace.scheduleDraft')}</Tag></div>}
    </>}
    {kind === 'CREATE_SCHEDULE' && <Alert showIcon type="info" message={t('aiWorkspace.scheduleDraft')} />}
    {kind === 'RUN_SUITE' && details && Boolean(details.nativeSideEffects) && <Alert showIcon type={details.nativeSideEffects==='SYNTHETIC_ISOLATED'?'warning':'info'} message={details.nativeSideEffects==='SYNTHETIC_ISOLATED'?t('apiImport.syntheticRunNotice'):t('apiImport.nativeRunNotice')} description={planRecords(details.approvedHttpMutations).map((r,index)=><div key={index}><Typography.Text code>{String(r.method)} {String(r.origin)}{String(r.path)}</Typography.Text></div>)}/>}
    {kind === 'CREATE_WORKFLOW' && details && Boolean(details.importPreviewId) && <Alert showIcon type="info" message={t('apiImport.importedPlanNotice')}/>}

    {steps && <><Typography.Text strong>{t('aiWorkspace.typedSteps')} · {steps.length}</Typography.Text><TypedSteps steps={steps} /></>}
    {appendSteps && <><Typography.Text strong>{t('aiWorkspace.newSteps')} · {appendSteps.length}</Typography.Text><TypedSteps steps={appendSteps} /></>}
    {httpAssertions && <><Typography.Text strong>{t('aiWorkspace.addedAssertions')}</Typography.Text>{httpAssertions.map(change => <div key={change.stepIndex}><Typography.Text strong>{t('step.numberedTitle', { number: change.stepIndex + 1 })}</Typography.Text><ul style={{ margin: '4px 0', paddingInlineStart: 20 }}>{change.assertions.map((assertion, index) => <li key={index} style={wrapText}>{[assertion.type, assertion.name ?? assertion.path, assertion.expectedType ?? (assertion.expected === undefined ? undefined : JSON.stringify(assertion.expected))].filter(value => value != null && value !== '').join(' · ')}</li>)}</ul></div>)}</>}
    {replaceHttpAssertion && <><Typography.Text strong>{t('aiWorkspace.replacedAssertion', { step: replaceHttpAssertion.stepIndex + 1, assertion: replaceHttpAssertion.assertionIndex + 1 })}</Typography.Text><Typography.Text code style={wrapText}>{JSON.stringify(replaceHttpAssertion.expected)}</Typography.Text></>}
    {!!details?.discovery && typeof details.discovery==='object' && <Alert showIcon type={(details.discovery as Record<string,unknown>).status==='CONFIRMED'?'success':'warning'} message={t((details.discovery as Record<string,unknown>).status==='CONFIRMED'?'aiWorkspace.discoveryConfirmed':(details.discovery as Record<string,unknown>).automaticApprovalId?'aiWorkspace.discoveryAuthorized':'aiWorkspace.discoveryUnverified')} description={t((details.discovery as Record<string,unknown>).status==='CONFIRMED'?'aiWorkspace.discoveryConfirmedDescription':(details.discovery as Record<string,unknown>).automaticApprovalId?'aiWorkspace.discoveryAuthorizedDescription':'aiWorkspace.discoveryApprovalDescription')}/>}
    {kind==='DISCOVERY_EDIT'&&Array.isArray(details?.insertedSteps)&&<><Typography.Text strong>{t('aiWorkspace.discoveryInsert')} {Number(details.insertAt)+1}</Typography.Text><TypedSteps steps={details.insertedSteps as Step[]}/></>}
    {kind==='CREATE_DRAFT'&&!details?.discovery&&<Tag color="orange">{t('aiWorkspace.discoveryUnverified')}</Tag>}
    {kind === 'EDIT_DRAFT' && <><Typography.Text strong>{t('aiWorkspace.existingCheckSummary')}</Typography.Text>{renderExisting(before)}{typeof after.stepCount==='number'&&<Typography.Text>{t('aiWorkspace.after')} · {after.stepCount}</Typography.Text>}</>}
    {details?.trialOnly===true&&<Alert type="info" message={t('aiWorkspace.trialOnly')}/>}
    {kind === 'VIEW_CHECK' && Object.keys(check).length>0&&<>{renderExisting(check)}{Array.isArray(details?.visibleSteps)&&<TypedSteps steps={details.visibleSteps as Step[]}/>}</>}
    {kind==='EDIT_DRAFT'&&operation.edits?.map((edit,index)=><div className="wt-workspace-exact-step" key={index}><Typography.Text strong>{edit.kind==='APPEND'?t('aiWorkspace.edit.APPEND'):edit.kind==='INSERT'?t('aiWorkspace.edit.INSERT'):edit.kind==='MOVE'?t('aiWorkspace.edit.MOVE'):edit.kind==='REMOVE'?t('aiWorkspace.edit.REMOVE'):t('aiWorkspace.edit.PATCH')} {edit.index===undefined?'':edit.index+1}{edit.from===undefined?'':(edit.from+1)+' → '+((edit.to??0)+1)}</Typography.Text>{edit.steps&&<TypedSteps steps={edit.steps}/>}{edit.patch&&<Typography.Paragraph style={{...wrapText,margin:0}}>{Object.entries(edit.patch).map(([k,v])=>k+': '+JSON.stringify(v)).join(' · ')}</Typography.Paragraph>}</div>)}
    {kind === 'EDIT_CHECK' && <><Typography.Text type="secondary">{t('aiWorkspace.existingCheckSummary')}</Typography.Text>{renderExisting(before)}{typeof after.stepCount === 'number' && <Typography.Text>{t('aiWorkspace.after')} · {t('aiWorkspace.typedSteps')} {after.stepCount}</Typography.Text>}{after.name && before.name !== after.name ? <Typography.Text style={wrapText}>{t('aiWorkspace.after')}: {String(after.name)}</Typography.Text> : null}</>}
    {kind === 'RESCHEDULE' && <><Alert showIcon type="info" message={t('aiWorkspace.scheduleExecutionNotice')} /><Row gutter={[12,12]}><Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.before')}</Typography.Text><Typography.Paragraph style={wrapText}>{String(before.cron ?? '—')} · {String(before.timezone ?? '—')}</Typography.Paragraph></Col><Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.after')}</Typography.Text><Typography.Paragraph style={wrapText}>{String(after.cron ?? '—')} · {String(after.timezone ?? '—')}</Typography.Paragraph></Col></Row></>}
    {kind === 'RUN_CHECK' && Object.keys(check).length > 0 && <><Typography.Text type="secondary">{t('aiWorkspace.existingCheckSummary')}</Typography.Text>{renderExisting(check)}</>}
    {(kind === 'RUN_SUITE'||kind === 'CREATE_SUITE') && approvedChecks.length > 0 && <><Typography.Text strong>{t('aiWorkspace.plannedChecks')} · {approvedChecks.length}</Typography.Text>{approvedChecks.map((row,index)=><div key={index}>{renderExisting(row)}</div>)}</>}
    {kind==='CREATE_SUITE' && planRecords(details?.mappings).length>0 && <><Typography.Text strong>{t('aiWorkspace.workflowMappings')}</Typography.Text>{planRecords(details?.mappings).map((m,index)=><div key={index} style={wrapText}><Typography.Text code>{String(approvedChecks.find(r=>r.id===m.sourceTestId)?.name??m.sourceTestId)}: {String(m.outputVariable)}</Typography.Text> → <Typography.Text code>{String(approvedChecks.find(r=>r.id===m.targetTestId)?.name??m.targetTestId)}: {String(m.targetVariable)}</Typography.Text> · {t(m.required?'aiWorkspace.mappingRequired':'aiWorkspace.mappingOptional')}</div>)}</>}

    {Array.isArray(details?.expandedActions) && steps?.some(step => step.action==='sharedBlockRef') && <><Typography.Text strong>{t('aiWorkspace.expandedSteps')}</Typography.Text><Space wrap>{details.expandedActions.map((action,index) => <Tag key={index}>{index+1}. {t(`step.action.${action}`,{defaultValue:String(action)})}</Tag>)}</Space></>}
    <details><summary style={{ cursor:'pointer' }}>{t('aiWorkspace.exactParameters')}</summary><PlanJson value={{ operation, details }} /></details>
  </Space>;
}
function GenericResult({ result, projectId, environmentId, singleRunSummary }: { result: Record<string, unknown>; projectId: string; environmentId: string; singleRunSummary:boolean }) {
  const { t, i18n } = useTranslation();
  const records = (value: unknown) => Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object' && !Array.isArray(row)) : [];
  const runs = records(result.runs), checks = records(result.checks), blocks = records(result.sharedBlocks), endpoints = records(result.endpoints);
  const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
  const str = (value: unknown) => value == null ? '—' : typeof value === 'string' ? value : JSON.stringify(value);
  const listedChecks = new Set(checks.map(check=>id(check.id)).filter(Boolean));
  const showRunMetrics = !singleRunSummary || runs.length !== 1;
  const projectBase = '/projects/' + encodeURIComponent(projectId);
  const security = projectBase + '/security?environmentId=' + encodeURIComponent(environmentId);
  const observed=planRecord(result.observed), hypothesis=planRecord(result.hypothesis), lastPass=planRecord(observed.lastComparablePass);
  return <Space orientation="vertical" size={10} style={vertical}>
    {['ANALYZE_FAILURE','FAILURE_TRENDS','DRAFT_ISSUE'].includes(String(result.kind))&&<SectionCard title={t('continuous.failureTitle')}><Alert showIcon type="info" message={t('continuous.observationsNotCause')}/><Typography.Text strong>{t('continuous.observedFacts')}</Typography.Text><PlanJson value={observed}/>{id(observed.runId)&&<Link to={'/runs/'+encodeURIComponent(id(observed.runId)!)}>{t('continuous.openRun')}</Link>}{id(lastPass.runId)&&<Link to={'/runs/'+encodeURIComponent(id(lastPass.runId)!)}>{t('continuous.lastComparablePass')}</Link>}{Object.keys(hypothesis).length>0&&<><Typography.Text strong>{t('continuous.hypothesis')}</Typography.Text><PlanJson value={hypothesis}/></>}{result.unknown!==undefined&&<><Typography.Text strong>{t('continuous.unknown')}</Typography.Text><PlanJson value={result.unknown}/></>}{result.nextSafeAction!==undefined&&<><Typography.Text strong>{t('continuous.nextSafeAction')}</Typography.Text><PlanJson value={result.nextSafeAction}/></>}{result.kind==='DRAFT_ISSUE'&&<><Alert type="warning" message={t('continuous.previewNoEgress')}/><PlanJson value={result.issueDraft}/></>}</SectionCard>}
    {result.kind==='CREATE_MONITOR'&&<><Alert showIcon type="info" message={t('continuous.disabledDraftHint')}/><Link to={projectBase+'/schedules?monitorId='+encodeURIComponent(id(result.monitorId)??'')}>{t('continuous.allMonitors')}</Link></>}

    {result.kind === 'COMPARE_RUNS' && runs.length === 2 && <SectionCard title={t('aiWorkspace.operation.COMPARE_RUNS')}>
      <Row gutter={[12,12]}>{runs.map((run,index)=><Col key={index} xs={24} sm={12}><Space orientation="vertical" size={4} style={vertical}><Typography.Text strong>{t('aiWorkspace.comparedRun',{number:index+1})}</Typography.Text><StatusBadge status={String(run.status ?? '')} label={t(`suiteRun.status.${run.status}`,{defaultValue:str(run.status)})} /><Typography.Text>{typeof run.durationMs === 'number' ? t('aiWorkspace.durationMs',{ms:run.durationMs}) : '—'}</Typography.Text></Space></Col>)}</Row>
      {typeof runs[0].durationMs === 'number' && typeof runs[1].durationMs === 'number' && <Typography.Text type="secondary">{t('aiWorkspace.durationDifference',{ms:runs[1].durationMs-runs[0].durationMs})}</Typography.Text>}
    </SectionCard>}
    {Array.isArray(result.runs) && <>
      <Typography.Text type="secondary">{t('aiWorkspace.runCount', { count: runs.length })}</Typography.Text>
      {runs.map((run, index) => <div className="wt-workspace-run" key={id(run.id) ?? index}><Space wrap>{showRunMetrics && <StatusBadge status={String(run.status ?? '')} label={t(`suiteRun.status.${String(run.status)}`,{defaultValue:str(run.status)})} />}<Typography.Text>{run.startedAt ? new Date(String(run.startedAt)).toLocaleString(i18n.language) : '—'}</Typography.Text></Space>
        <Space orientation="vertical" size={4} style={vertical}>
          <Space wrap>{id(run.id) && <Link to={'/runs/' + encodeURIComponent(id(run.id)!)}>{t('aiWorkspace.openRun')}</Link>}{id(run.checkId) && !listedChecks.has(id(run.checkId)) && <Link to={'/tests/' + encodeURIComponent(id(run.checkId)!) + '/edit'}>{t('aiWorkspace.openCheck')}</Link>}
            {showRunMetrics && typeof run.durationMs === 'number' && <Typography.Text type="secondary">{t('aiWorkspace.durationMs', { ms: run.durationMs })}</Typography.Text>}
          </Space>
          {!!records(run.steps).length && <details><summary>{t('aiWorkspace.runSteps',{ count:records(run.steps).length })}</summary>{records(run.steps).map((step, position) => <div key={position} style={{ borderInlineStart: '2px solid var(--ant-color-border-secondary, #ddd)', paddingInlineStart: 8 }}>
            <Space wrap><Typography.Text>{typeof step.index === 'number' ? step.index + 1 : position + 1}. {t(`step.action.${step.action}`, { defaultValue: str(step.action) })}</Typography.Text><Tag color={step.passed === false || step.status === 'failed' ? 'error' : step.passed === true || step.status === 'passed' ? 'success' : 'default'}>{str(step.status ?? (step.passed === true ? 'PASS' : step.passed === false ? 'FAIL' : '—'))}</Tag>{typeof step.httpStatus === 'number' && <Tag>{t('aiWorkspace.httpStatus', { status: step.httpStatus })}</Tag>}</Space>
            {!!records(step.assertions).length && <ul style={{ margin: '4px 0', paddingInlineStart: 16 }}>{records(step.assertions).map((assertion, idx) => <li key={idx} style={wrapText}>{str(assertion.type)} · {assertion.passed === true ? 'PASS' : assertion.passed === false ? 'FAIL' : '—'}</li>)}</ul>}
          </div>)}</details>}
        </Space>
      </div>)}
    </>}
    {Array.isArray(result.checks) && <><Typography.Text strong>{t('aiWorkspace.plannedChecks')} · {checks.length}</Typography.Text>{checks.map((check, idx) => <div key={id(check.id) ?? idx}>{id(check.id) ? <Link to={'/tests/' + encodeURIComponent(id(check.id)!) + '/edit'}>{str(check.name)}</Link> : str(check.name)}</div>)}</>}
    {Array.isArray(result.sharedBlocks) && <><Typography.Text strong>{t('step.action.sharedBlockRef')} · {blocks.length}</Typography.Text>{blocks.map((block, idx) => <div key={id(block.id) ?? idx}>{str(block.name)}</div>)}<Link to={projectBase + '/shared-blocks'}>{t('aiWorkspace.openSharedBlocks')}</Link></>}
    {Array.isArray(result.endpoints) && <><Typography.Text strong>{t('aiWorkspace.resultEndpoint')} · {endpoints.length}</Typography.Text>{endpoints.map((endpoint, idx) => <Typography.Text key={id(endpoint.id) ?? idx} style={wrapText}>{str(endpoint.method)} {str(endpoint.origin)}{str(endpoint.path)}</Typography.Text>)}<Link to={security}>{t('aiWorkspace.openSecurity')}</Link></>}
    {id(result.scheduleId) && <Space wrap><Link to={'/schedules/' + encodeURIComponent(id(result.scheduleId)!) + '/history'}>{t('aiWorkspace.openSchedule')}</Link>{result.kind === 'CREATE_WORKFLOW' || result.kind === 'CREATE_SCHEDULE' ? <Tag color="gold">{t('aiWorkspace.scheduleCreatedDisabled')}</Tag> : null}</Space>}
    {(result.before !== undefined || result.after !== undefined) && <Row gutter={[12, 12]}><Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.before')}</Typography.Text><PlanJson value={result.before} /></Col><Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.after')}</Typography.Text><PlanJson value={result.after} /></Col></Row>}
    {typeof result.resultCount === 'number' && <Typography.Text>{t('aiWorkspace.resultCount', { count: result.resultCount })}</Typography.Text>}
    <details><summary style={{ cursor: 'pointer' }}>{t('aiWorkspace.exactResult')}</summary><PlanJson value={result} /></details>
  </Space>;
}
