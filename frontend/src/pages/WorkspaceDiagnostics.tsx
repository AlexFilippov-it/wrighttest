import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Col, Descriptions, Modal, Popconfirm, Row, Select, Space, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { analyzeWorkspaceDiagnostic, getWorkspaceDiagnostic, getWorkspaceFailedRuns, mutateWorkspaceRepair } from '../api/client';
import { EmptyState, SectionCard, StatusBadge } from '../design-system';
import { workspaceErrorCode } from '../utils/ai-workspace';
import { diagnosticCategoryKey, diagnosticFactTextKey, diagnosticErrorTextKey, type DiagnosticAnalysis, type DiagnosticFacts, type DiagnosticPreview, type DiagnosticRepair, type DiagnosticRepairResult, type DiagnosticRun } from '../utils/workspace-diagnostics';

const vertical = { display: 'flex', width: '100%', minWidth: 0 } as const;
const wrap = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;
const renderValue = (value: unknown) => value == null ? '—' : typeof value === 'string' ? value : JSON.stringify(value);
function LocatorDiff({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation();
  return <Row gutter={[12, 12]}>
    <Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.before')}</Typography.Text><Typography.Paragraph code style={{ ...wrap, margin: '6px 0' }}>{before}</Typography.Paragraph></Col>
    <Col xs={24} md={12}><Typography.Text strong>{t('aiWorkspace.after')}</Typography.Text><Typography.Paragraph code style={{ ...wrap, margin: '6px 0' }}>{after}</Typography.Paragraph></Col>
  </Row>;
}
function Facts({ facts }: { facts: DiagnosticFacts }) {
  const { t, i18n } = useTranslation();
  const step = facts.failedStep;
  const fact = (value: unknown) => {
    const key = diagnosticFactTextKey(value);
    return key ? t(`aiWorkspace.diagnosis.fact.${key}`) : renderValue(value);
  };
  const errorKey = diagnosticErrorTextKey(step?.errorCode);
  return <Space orientation="vertical" size={8} style={vertical}>
    <Typography.Title level={5} style={{ margin: 0 }}>{t('aiWorkspace.diagnosis.facts')}</Typography.Title>
    <Space wrap><StatusBadge status={facts.status} label={t(`suiteRun.status.${facts.status}`, { defaultValue: facts.status })} /><Link to={'/tests/' + encodeURIComponent(facts.checkId) + '/edit'}>{facts.checkName}</Link><Link to={'/runs/' + encodeURIComponent(facts.runId)}>{t('aiWorkspace.openRun')}</Link></Space>
    {step?.evidenceSource === 'LIVE_ISOLATED_V2' && <Alert showIcon type={step.candidates.length ? 'info' : 'warning'} message={t('aiWorkspace.diagnosis.smartHealingEvidence')} description={<>{t(step.candidates.length ? 'aiWorkspace.diagnosis.smartHealingCurrent' : 'aiWorkspace.diagnosis.smartHealingUnavailable')}{step.observedAt && <div>{new Date(step.observedAt).toLocaleString(i18n.language)}</div>}</>} /> }
    {facts.changedSinceRun && <Alert type="info" message={t('aiWorkspace.diagnosis.changedSinceRun')} />}
    <Descriptions column={1} size="small" items={[
      { key: 'dataCase', label: t('capture.results.dataCase'), children: facts.dataCaseIndex ?? '—' },
      ...(facts.checkUpdatedAt ? [{ key: 'checkUpdatedAt', label: t('aiWorkspace.diagnosis.checkUpdatedAt'), children: new Date(facts.checkUpdatedAt).toLocaleString(i18n.language) }] : []),
      { key: 'started', label: t('aiWorkspace.diagnosis.started'), children: new Date(facts.startedAt).toLocaleString(i18n.language) },
      { key: 'previous', label: t('aiWorkspace.diagnosis.previousSuccess'), children: facts.previousSuccess ? <Link to={'/runs/' + encodeURIComponent(facts.previousSuccess.runId)}>{new Date(facts.previousSuccess.startedAt).toLocaleString(i18n.language)}</Link> : t('aiWorkspace.diagnosis.unavailable') },
      ...(step ? [
        { key: 'step', label: t('aiWorkspace.diagnosis.failedStep'), children: `${step.index + 1} · ${t(`step.action.${step.action}`, { defaultValue: step.action })}` },
        { key: 'error', label: t('aiWorkspace.diagnosis.error'), children: <span style={wrap}>{[step.errorCode, errorKey ? t(`aiWorkspace.diagnosis.factError.${errorKey}`) : step.errorMessage].filter(Boolean).join(' · ') || '—'}</span> },
        { key: 'expected', label: t('aiWorkspace.diagnosis.expected'), children: <span style={wrap}>{fact(step.expected)}</span> },
        { key: 'actual', label: t('aiWorkspace.diagnosis.actual'), children: <span style={wrap}>{fact(step.actual)}</span> },
        { key: 'locator', label: t('aiWorkspace.diagnosis.locator'), children: <span style={wrap}>{step.locator ?? '—'}</span> },
        ...(step.oldCount == null ? [] : [{ key: 'oldCount', label: t('aiWorkspace.diagnosis.oldCount'), children: step.oldCount }]),
      ] : []),
    ]} />
    {!!step?.candidates?.length && <><Typography.Text strong>{t('aiWorkspace.diagnosis.candidates')}</Typography.Text>
      {step.candidates.map(item => <div key={item.id}><Tag>{item.kind}</Tag><Typography.Text code style={wrap}>{item.selector}</Typography.Text><Typography.Paragraph type="secondary" style={{ ...wrap, margin: 0 }}>{fact(item.evidence)}</Typography.Paragraph></div>)}
    </>}
    {facts.environmentEvidence && <Space orientation="vertical" size={4} style={vertical}>
      <Typography.Text strong>{t('aiWorkspace.diagnosis.environmentEvidence')}</Typography.Text>
      {Object.entries(facts.environmentEvidence).map(([key, observed]) => <Space key={key} wrap><Tag color={observed ? 'success' : 'default'}>{t(observed ? 'aiWorkspace.diagnosis.observed' : 'aiWorkspace.diagnosis.notEstablished')}</Tag><Typography.Text>{t(`aiWorkspace.diagnosis.environment.${key}`, {defaultValue:key})}</Typography.Text></Space>)}
    </Space>}
    {!!facts.limits?.length && <details><summary style={{cursor:'pointer'}}>{t('aiWorkspace.diagnosis.limits')}</summary><ul style={{ margin: '6px 0', paddingInlineStart: 18 }}>{facts.limits.map((value, index) => <li key={index} style={wrap}>{fact(value)}</li>)}</ul></details>}
  </Space>;
}
export default function WorkspaceDiagnostics({ projectId, environmentId, canManage, scopeActive, sessionId, chatRequest, onPrepareRerun }: {
  projectId: string; environmentId: string; canManage: boolean; scopeActive: boolean; sessionId?: string | null; chatRequest?: { id: string; prompt: string; runId?: string }; onPrepareRerun: (checkId: string, dataCaseIndex?: number | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<DiagnosticRun[]>();
  const [runId, setRunId] = useState<string>();
  const [preview, setPreview] = useState<DiagnosticPreview>();
  const [analysis, setAnalysis] = useState<DiagnosticAnalysis>();
  const [repairResult, setRepairResult] = useState<DiagnosticRepairResult>();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!chatRequest) return;
    setOpen(true); setRunId(chatRequest.runId); setConsent(false); setRefresh(n => n+1);
    const frame = requestAnimationFrame(() => panel.current?.scrollIntoView({block:'start',behavior:'smooth'}));
    return () => cancelAnimationFrame(frame);
  }, [chatRequest?.id]);
  useEffect(() => { setOpen(false); setRunId(undefined); setPreview(undefined); setAnalysis(undefined); setRepairResult(undefined); setConsent(false); }, [projectId, environmentId, sessionId]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(undefined);
    void getWorkspaceFailedRuns(projectId, environmentId).then(list => { if (live) setRuns(list); }).catch(error => { if (live) setError(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); });
    return () => { live = false; };
  }, [open, projectId, environmentId, refresh]);
  useEffect(() => {
    if (!open || !runId) return;
    const generation = ++request.current;
    setPreview(undefined); setAnalysis(undefined); setRepairResult(undefined); setError(undefined); setConsent(false); setBusy(true);
    void getWorkspaceDiagnostic(projectId, environmentId, runId, sessionId).then(value => {
      if (request.current === generation) setPreview(value);
    }).catch(error => { if (request.current === generation) setError(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); }).finally(() => { if (request.current === generation) setBusy(false); });
    return () => { ++request.current; };
  }, [open, runId, projectId, environmentId, sessionId, refresh]);
  const analyze = async () => {
    if (!preview?.provider || !runId || busy || !canManage || !consent) return;
    const generation = request.current;
    setBusy(true); setError(undefined); setConsent(false); setAnalysis(undefined); setRepairResult(undefined);
    try {
      const next = await analyzeWorkspaceDiagnostic(projectId, environmentId, runId, { contextVersion: preview.contextVersion, providerId: preview.provider.id, providerRevision: preview.provider.revision, confirmed: true, language: i18n.language.startsWith('ru') ? 'ru-RU' : 'en', ...(sessionId ? { sessionId } : {}) });
      if (request.current === generation) setAnalysis(next);
    } catch (error) { if (request.current === generation) setError(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); }
    finally { if (request.current === generation) setBusy(false); }
  };
  const repair = async (item: Pick<DiagnosticRepair, 'id' | 'version'>, action: 'confirm' | 'rollback') => {
    if (busy || !canManage || (action === 'confirm' && !preview?.canRepair)) return;
    const generation = request.current;
    setBusy(true); setError(undefined);
    try {
      const result = await mutateWorkspaceRepair(projectId, environmentId, item.id, action, item.version);
      if (request.current !== generation) return;
      setRepairResult(result);
      if (runId) { const updated = await getWorkspaceDiagnostic(projectId, environmentId, runId, sessionId); if (request.current === generation) setPreview(updated); }
    } catch (error) { if (request.current === generation) setError(workspaceErrorCode(error) ?? 'WORKSPACE_UNAVAILABLE'); }
    finally { if (request.current === generation) setBusy(false); }
  };
  const proposal = analysis?.proposal;
  const facts = preview?.facts;
  const history = facts?.history ?? [];
  return <div ref={panel}><SectionCard size="small" className="wt-workspace-diagnostics" title={t('aiWorkspace.diagnosis.title')} extra={<Button disabled={busy} onClick={() => setOpen(value => !value)}>{t(open ? 'aiWorkspace.diagnosis.close' : 'aiWorkspace.diagnosis.open')}</Button>}>
    {!open ? <Typography.Text type="secondary">{t('aiWorkspace.diagnosis.hint')}</Typography.Text> : <Space orientation="vertical" size={12} style={vertical}>
      {chatRequest && <div className="wt-workspace-user"><div className="wt-workspace-user-bubble" style={wrap}>{chatRequest.prompt}</div></div>}
      {chatRequest && !chatRequest.runId && <Alert showIcon type="info" message={t('aiWorkspace.diagnosis.pickRun')} />}
      <Space wrap><Typography.Text strong>{t('aiWorkspace.diagnosis.failedRuns')}</Typography.Text><Button size="small" disabled={busy} onClick={() => setRefresh(n => n + 1)}>{t('security.refresh')}</Button></Space>
      <Select aria-label={t('aiWorkspace.diagnosis.failedRuns')} showSearch={{ optionFilterProp: 'label' }} disabled={busy} loading={!runs} value={runId}
        allowClear options={runs?.map(run => ({ value: run.runId, label: `${run.checkName} · ${new Date(run.startedAt).toLocaleString(i18n.language)}` }))}
        style={{ width: '100%' }} onChange={id => setRunId(id)} placeholder={t('aiWorkspace.diagnosis.pickRun')} />
      {runs?.length === 0 && <EmptyState title={t('aiWorkspace.diagnosis.noRuns')} />}
      {error && <Alert type="error" showIcon message={t('aiWorkspace.diagnosis.requestFailed')} description={<>{t(`aiWorkspace.error.${error}`)} · {error}</>} />}
      {facts && <><Facts facts={facts} />
        <Space wrap><Button type="primary" disabled={busy || !canManage || !preview?.provider || preview.canAnalyze === false} loading={busy} onClick={() => setConsent(true)}>{t('aiWorkspace.diagnosis.analyze')}</Button>
          {preview?.provider && <Typography.Text type="secondary">{preview.provider.name} · {preview.provider.model}</Typography.Text>}</Space>
      </>}
      {analysis && <SectionCard size="small" title={t('aiWorkspace.diagnosis.hypothesis')}>
        <Space orientation="vertical" size={8} style={vertical}>
          <Alert type="info" showIcon message={t('aiWorkspace.diagnosis.hypothesisHint')} />
          <Space wrap><Tag color="gold">{t(`aiWorkspace.diagnosis.category.${diagnosticCategoryKey(analysis.diagnosis.category)}`)}</Tag><Typography.Text type="secondary">{t('aiWorkspace.diagnosis.confidence')}: {t(`security.ai.priority.${analysis.diagnosis.confidence}`, { defaultValue: String(analysis.diagnosis.confidence) })}</Typography.Text></Space>
          <Typography.Paragraph style={{ ...wrap, margin: 0 }}>{analysis.diagnosis.explanation}</Typography.Paragraph>
          {proposal ? <><Typography.Text strong>{t('aiWorkspace.diagnosis.proposal')}</Typography.Text><LocatorDiff before={proposal.before} after={proposal.after} />
            <Alert type="warning" message={t('aiWorkspace.diagnosis.locatorOnly')} />
            {repairResult?.id !== proposal.id && <Popconfirm title={t('aiWorkspace.diagnosis.confirmRepair')} onConfirm={() => void repair(proposal, 'confirm')} okText={t('aiWorkspace.confirmPlan')} cancelText={t('common.cancel')}>
              <Button type="primary" disabled={busy || !canManage || !preview?.canRepair}>{t('aiWorkspace.diagnosis.apply')}</Button>
            </Popconfirm>}
          </> : <Typography.Text type="secondary">{t('aiWorkspace.diagnosis.noProposal')}</Typography.Text>}
        </Space>
      </SectionCard>}
      {repairResult && <Alert showIcon type="success" message={t('aiWorkspace.diagnosis.repairStatus', { status: t(`aiWorkspace.diagnosis.repairState.${repairResult.status}`, {defaultValue:repairResult.status}) })} description={<Space wrap>
        <Link to={'/tests/' + encodeURIComponent(repairResult.checkId) + '/edit'}>{t('aiWorkspace.openCheck')}</Link>
        {repairResult.runId && <Link to={'/runs/' + encodeURIComponent(repairResult.runId)}>{t('aiWorkspace.openRun')}</Link>}
        {!repairResult.runId && <Button disabled={!scopeActive || !canManage || busy} onClick={() => onPrepareRerun(repairResult.checkId, facts?.dataCaseIndex)}>{t('aiWorkspace.diagnosis.prepareRerun')}</Button>}
        {repairResult.version && repairResult.status !== 'ROLLED_BACK' && <Popconfirm title={t('aiWorkspace.diagnosis.confirmRollback')} onConfirm={() => void repair({ id: repairResult.id, version: repairResult.version! }, 'rollback')}><Button disabled={busy || !canManage}>{t('aiWorkspace.diagnosis.rollback')}</Button></Popconfirm>}
      </Space>} />}
      {history.length > 0 && <SectionCard size="small" title={t('aiWorkspace.diagnosis.history')}>
        <Space orientation="vertical" size={10} style={vertical}>{history.map(item => <div key={item.id}>
          <Space wrap><Tag>{t(`aiWorkspace.diagnosis.repairState.${item.status}`, {defaultValue:item.status})}</Tag>{item.evidenceSource==='LIVE_ISOLATED_V2'&&<Tag color="blue">{t('aiWorkspace.diagnosis.smartHealingEvidence')}</Tag>}<Typography.Text type="secondary">{new Date(item.createdAt).toLocaleString(i18n.language)} · {t('aiWorkspace.diagnosis.failedStep')} {item.stepIndex + 1}</Typography.Text></Space>
          <LocatorDiff before={item.before} after={item.after} />
          {item.version && item.canMutate !== false && item.status === 'PROPOSED' && proposal?.id !== item.id && (!item.expiresAt || Date.parse(item.expiresAt) > Date.now()) && <Popconfirm title={t('aiWorkspace.diagnosis.confirmRepair')} onConfirm={() => void repair({ id: item.id, version: item.version! }, 'confirm')} okText={t('aiWorkspace.confirmPlan')} cancelText={t('common.cancel')}><Button disabled={busy || !canManage || !preview?.canRepair}>{t('aiWorkspace.diagnosis.apply')}</Button></Popconfirm>}
          {item.version && item.canMutate !== false && item.status === 'APPLIED' && repairResult?.id !== item.id && <Space wrap><Popconfirm title={t('aiWorkspace.diagnosis.confirmRollback')} onConfirm={() => void repair({ id: item.id, version: item.version! }, 'rollback')}><Button disabled={busy || !canManage}>{t('aiWorkspace.diagnosis.rollback')}</Button></Popconfirm><Button disabled={!scopeActive || !canManage || busy} onClick={() => facts && onPrepareRerun(facts.checkId, facts.dataCaseIndex)}>{t('aiWorkspace.diagnosis.prepareRerun')}</Button></Space>}
        </div>)}</Space>
      </SectionCard>}
    </Space>}
    <Modal open={consent} title={t('aiWorkspace.diagnosis.confirmContext')} onCancel={() => setConsent(false)} onOk={() => void analyze()} okText={t('aiWorkspace.sendContext')} cancelText={t('common.cancel')}>
      {preview?.provider && <Space orientation="vertical" style={vertical}><Alert type="warning" message={t('aiWorkspace.diagnosis.contextConsent')} />
        <Typography.Text strong>{preview.provider.name} · {preview.provider.model}</Typography.Text>
        <Typography.Text style={wrap}>{preview.provider.baseUrl}</Typography.Text>
        <Facts facts={preview.facts} />
      </Space>}
    </Modal>
  </SectionCard></div>;
}
