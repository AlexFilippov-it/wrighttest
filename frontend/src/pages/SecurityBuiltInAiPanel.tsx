import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Button,Collapse,Descriptions,Input,Modal,Select,Space,Table,Tag,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {SectionCard,EmptyState,LoadingState} from '../design-system';
import {cancelBuiltInAi,getSecurityAiProvider,getSecurityEndpoints,getSecurityRules,listBuiltInAi,previewBuiltInAi,setSecurityAiProvider,startBuiltInAi} from '../api/client';
import {aiInterfaceLanguage,aiPreviewMatchesSelection,aiScopeMatchesConfiguration,groupBuiltInAiAdvice,MAX_AI_ENDPOINTS,normalizeAiEndpointSelection,normalizeAiErrorCode,aiErrorCode,keepSecurityAiPreviewAfterStartFailure,destinationKind,scopeAiEndpoints,type AiProviderConfig,type BuiltInAiAdvice,type BuiltInAiAnalysis,type BuiltInAiPreview} from '../utils/ai-providers';
import type {AiPlan} from '../utils/security-ai';
import type {SecurityEndpoint,SecurityRule} from '../utils/security-catalog';
import {localizeSecurityRule} from '../utils/security-rule-localization';
import {configurationStatus,type SecurityConfiguration} from '../utils/security-configuration';
const colors={RUNNING:'processing',SUCCEEDED:'success',FAILED:'error',CANCELLED:'default'} as const;

export function SecurityAiProviderSettings(props: { config: SecurityConfiguration; canEdit: boolean }) {
  return <ScopedSecurityAiProviderSettings key={`${props.config.projectId}:${props.config.environmentId}`} {...props} />;
}
function ScopedSecurityAiProviderSettings({ config, canEdit }: { config: SecurityConfiguration; canEdit: boolean }) {
  const { t } = useTranslation();
  const { projectId, environmentId } = config;
  const [choice, setChoice] = useState<AiProviderConfig>();
  const [draft, setDraft] = useState<{ value: string | null }>();
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const pendingRequest = useRef(0);
  const reload = useCallback(async () => {
    const serial = ++pendingRequest.current;
    setFailed(false);
    setRefreshing(true);
    try {
      const next = await getSecurityAiProvider(projectId, environmentId);
      if (serial === pendingRequest.current) setChoice(next);
    } catch {
      if (serial === pendingRequest.current) setFailed(true);
    } finally {
      if (serial === pendingRequest.current) setRefreshing(false);
    }
  }, [projectId, environmentId]);

  useEffect(() => {
    void reload();
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    return () => { ++pendingRequest.current; window.removeEventListener('focus', onFocus); };
  }, [reload]);

  const value = draft ? draft.value : (choice?.overrideId ?? null);
  const dirty = Boolean(choice && draft && value !== choice.overrideId);
  const save = async () => {
    if (!canEdit || !dirty || saving) return;
    setSaving(true);
    try {
      await setSecurityAiProvider(projectId, environmentId, value);
      setDraft(undefined);
      await reload();
      message.success(t('aiProvider.saved'));
    } catch (error) {
      message.error(t(`aiProvider.error.${aiErrorCode(error)}`));
    } finally { setSaving(false); }
  };
  return <SectionCard title={t('aiProvider.securityModel')} description={t('aiProvider.overrideHint')}
    extra={<Button size="small" loading={refreshing} disabled={saving} onClick={() => void reload()}>{t('security.refresh')}</Button>}>
    <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
      {failed && <Alert type="error" showIcon message={t('aiProvider.error.UNAVAILABLE')} action={<Button onClick={() => void reload()}>{t('common.tryAgain')}</Button>} />}
      {!choice ? !failed && <LoadingState rows={2} label={t('common.loading')} /> : <>
        {choice.effective ? <Space wrap>
          <Tag color={choice.source === 'PROJECT' ? 'gold' : 'blue'}>{t(`aiProvider.source.${choice.source}`)}</Tag>
          <Typography.Text strong>{choice.effective.name} · {choice.effective.model}</Typography.Text>
          <Tag>{t(`aiProvider.destination.${destinationKind(choice.effective.baseUrl)}`)}</Tag>
          <Typography.Text type="secondary" style={{ overflowWrap: 'anywhere' }}>{choice.effective.baseUrl}</Typography.Text>
        </Space> : <Typography.Text type="secondary">{t('aiProvider.noEffectiveModel')}</Typography.Text>}
        {choice.source === 'PROJECT' && <Alert type="info" showIcon message={t('aiProvider.activeOverrideHint')}
          action={canEdit && value !== null ? <Button size="small" disabled={saving} onClick={() => setDraft({ value: null })}>{t('aiProvider.chooseSystemDefault')}</Button> : undefined} />}
        {canEdit && <Space wrap>
          <Select aria-label={t('aiProvider.override')} style={{ minWidth: 240, maxWidth: '100%' }} disabled={saving}
            value={value ?? ''} onChange={(v: string) => setDraft({ value: v || null })}
            options={[{ value: '', label: t('aiProvider.inheritDefault') }, ...choice.providers.map(p => ({ value: p.id, label: `${p.name} · ${p.model}` }))]} />
          <Button type={dirty ? 'primary' : 'default'} loading={saving} disabled={saving || !dirty} onClick={() => void save()}>{t('common.saveChanges')}</Button>
          {dirty && <Typography.Text type="secondary">{t('aiProvider.unsavedOverride')}</Typography.Text>}
        </Space>}
      </>}
    </Space>
  </SectionCard>;
}
type BuiltInPanelProps = {
  config: SecurityConfiguration;
  canManage: boolean;
  onPlan: (plan: AiPlan, analysisId: string, advice: BuiltInAiAdvice[]) => void;
};

const labelEndpoint = (endpoint: { method: string; origin: string; path: string }) => `${endpoint.method} ${endpoint.origin}${endpoint.path}`;
const longText = { overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } as const;

export default function SecurityBuiltInAiPanel(props: BuiltInPanelProps) {
  return <ScopedBuiltInAiPanel key={`${props.config.projectId}:${props.config.environmentId}`} {...props} />;
}

function ScopedBuiltInAiPanel({ config, canManage, onPlan }: BuiltInPanelProps) {
  const { t, i18n } = useTranslation();
  const { projectId, environmentId } = config;
  const language = aiInterfaceLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [choice, setChoice] = useState<AiProviderConfig>();
  const [history, setHistory] = useState<BuiltInAiAnalysis[]>([]);
  const [serviceFailed, setServiceFailed] = useState(false);
  const [pollFailed, setPollFailed] = useState(false);
  const [catalog, setCatalog] = useState<{ endpoints: SecurityEndpoint[]; rules: SecurityRule[] }>();
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<BuiltInAiPreview>();
  const [picked, setPicked] = useState<string[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const active = configurationStatus(config, now) === 'configured';
  const scopedEndpoints = useMemo(() => scopeAiEndpoints(catalog?.endpoints ?? [], config.origins), [catalog, config.origins]);
  const endpointById = useMemo(() => new Map(scopedEndpoints.map(endpoint => [endpoint.id, endpoint])), [scopedEndpoints]);
  const endpointOptions = useMemo(() => scopedEndpoints.map(endpoint => ({ value: endpoint.id, label: labelEndpoint(endpoint) })), [scopedEndpoints]);
  const scopedIds = useMemo(() => new Set(endpointById.keys()), [endpointById]);
  const ruleById = useMemo(() => new Map(catalog?.rules.map(rule => [rule.id, rule]) ?? []), [catalog]);
  const endpointIds = useMemo(() => normalizeAiEndpointSelection(picked, scopedIds), [picked, scopedIds]);
  // Drop unavailable selections so removing/re-adding a scope never resurrects an old consent.
  useEffect(() => {
    if (catalog) setPicked(current => {
      const next = normalizeAiEndpointSelection(current, scopedIds);
      return next.length === current.length ? current : next;
    });
  }, [catalog, scopedIds]);

  useEffect(() => {
    let mounted = true;
    setServiceFailed(false); setPollFailed(false); setCatalogFailed(false);
    void Promise.all([getSecurityAiProvider(projectId, environmentId), listBuiltInAi(projectId, environmentId)])
      .then(([next, rows]) => { if (mounted) { setChoice(next); setHistory(rows); } })
      .catch(() => { if (mounted) setServiceFailed(true); });
    void Promise.all([getSecurityEndpoints(projectId, environmentId), getSecurityRules(projectId, environmentId)])
      .then(([endpoints, rules]) => { if (mounted) setCatalog({ endpoints, rules }); })
      .catch(() => { if (mounted) setCatalogFailed(true); });
    return () => { mounted = false; };
  }, [projectId, environmentId, attempt]);

  const runningRow = history.find(row => row.status === 'RUNNING');
  const running = Boolean(runningRow);
  useEffect(() => {
    if (!running) return;
    let mounted = true;
    let pending = false;
    const timer = window.setInterval(() => {
      if (pending) return;
      pending = true;
      void listBuiltInAi(projectId, environmentId).then(rows => {
        if (mounted) { setHistory(rows); setPollFailed(false); }
      }).catch(() => { if (mounted) setPollFailed(true); }).finally(() => { pending = false; });
    }, 1500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [running, projectId, environmentId]);

  const readyToPreview = Boolean(choice?.effective) && canManage && active && !running && !loading && !catalogFailed && endpointIds.length > 0;
  const confirmedPreview = preview && active && canManage && aiScopeMatchesConfiguration(preview.context.scope, config, true) && aiPreviewMatchesSelection(preview, endpointIds, language) ? preview : undefined;
  useEffect(() => {
    if (preview && !confirmedPreview) setPreview(undefined);
  }, [preview, confirmedPreview]);

  const showPreview = async () => {
    if (!readyToPreview || configurationStatus(config, Date.now()) !== 'configured') return;
    setLoading(true);
    try {
      const next = await previewBuiltInAi(projectId, environmentId, endpointIds, language);
      if (!aiScopeMatchesConfiguration(next.context.scope, config, true) || !aiPreviewMatchesSelection(next, endpointIds, language)) {
        message.error(t('aiProvider.error.CONTEXT_CHANGED'));
        return;
      }
      setPreview(next);
    } catch (error) {
      message.error(t(`aiProvider.error.${aiErrorCode(error)}`)); setAttempt(n => n + 1);
    } finally { setLoading(false); }
  };
  const send = async () => {
    if (!confirmedPreview || confirmedPreview.context.candidates?.length === 0 || !canManage || loading || running || configurationStatus(config, Date.now()) !== 'configured') return;
    setLoading(true);
    try {
      const next = await startBuiltInAi(projectId, environmentId, {
        requestKey: confirmedPreview.requestKey, providerId: confirmedPreview.provider.id, revision: confirmedPreview.provider.revision,
        contextVersion: confirmedPreview.contextVersion, offset: confirmedPreview.context.offset, limit: confirmedPreview.context.limit,
        endpointIds: confirmedPreview.endpointIds, language: confirmedPreview.language, confirmed: true,
      });
      setHistory(rows => [next, ...rows.filter(row => row.id !== next.id)].slice(0, 50));
      setSelectedRunId(next.id);
      setPreview(undefined);
    } catch (error) {
      message.error(t(`aiProvider.error.${aiErrorCode(error)}`));
      if(!keepSecurityAiPreviewAfterStartFailure(error))setPreview(undefined);
      setAttempt(n => n + 1);
    } finally { setLoading(false); }
  };
  const cancel = async (row: BuiltInAiAnalysis) => {
    try { await cancelBuiltInAi(projectId, environmentId, row.id); setAttempt(n => n + 1); }
    catch (error) { message.error(t(`aiProvider.error.${aiErrorCode(error)}`)); }
  };
  const current = history.find(row => row.id === selectedRunId) ?? history[0];
  const result = current?.result;
  const endpointLabel = (id: string) => {
    const endpoint = endpointById.get(id);
    return endpoint ? labelEndpoint(endpoint) : t('aiProvider.endpointUnavailable', { id });
  };
  const ruleLabel = (id: string) => {
    const rule = ruleById.get(id);
    return rule ? localizeSecurityRule(rule, t).title : id;
  };
  const renderAdviceItem = (item: BuiltInAiAdvice) => (
    <div key={`${item.endpointId}:${item.ruleId}`} style={{ borderInlineStart: '2px solid var(--color-border, #d9d9d9)', paddingInlineStart: 12 }}>
      <Space orientation="vertical" size={5} style={{ display: 'flex' }}>
        <Typography.Text strong style={longText}>{item.method && item.origin && item.path ? labelEndpoint({ method: item.method, origin: item.origin, path: item.path }) : endpointLabel(item.endpointId)}</Typography.Text>
        <Space wrap size={6}>
          <Typography.Text>{ruleLabel(item.ruleId)}</Typography.Text>
          <Tag>{t(`security.ai.priority.${item.priority}`)}</Tag>
          {item.latestStatus && <Tag>{t('aiProvider.previousRuleStatus', { status: item.latestStatus })}</Tag>}
        </Space>
        <Typography.Text type="secondary" style={longText}>
          {item.observedAt ? t('aiProvider.observationTime', { date: new Date(item.observedAt).toLocaleString(i18n.language) }) : t('aiProvider.noSuitableObservation')}
        </Typography.Text>
        {item.direction === 'REMEDIATION' && item.observationState && <Typography.Text type="secondary" style={longText}>
          {t(`aiProvider.observationState.${item.observationState}`)}
        </Typography.Text>}
        <Typography.Text style={longText}>{item.rationale}</Typography.Text>
        <Typography.Text style={longText}><strong>{t('aiProvider.proposedAction')}:</strong> {item.action}</Typography.Text>
        {item.direction === 'COVERAGE' && item.draft && <Descriptions size="small" column={1} title={t('aiProvider.checkDraft')} items={[
          { key: 'goal', label: t('aiProvider.checkGoal'), children: <span style={longText}>{item.draft.goal}</span> },
          { key: 'result', label: t('aiProvider.checkExpected'), children: <span style={longText}>{item.draft.expectedResult}</span> },
        ]} />}
      </Space>
    </div>
  );
  const groups = result?.advice ? groupBuiltInAiAdvice(result.advice) : [];
  const retry = <Button onClick={() => setAttempt(n => n + 1)}>{t('common.tryAgain')}</Button>;

  return <SectionCard title={t('aiProvider.builtIn')} description={t('aiProvider.builtInHint')}
    extra={<Button size="small" onClick={() => { setPreview(undefined); setAttempt(n => n + 1); }}>{t('security.refresh')}</Button>}>
    {serviceFailed ? <Alert type="error" showIcon message={t('aiProvider.error.UNAVAILABLE')} action={retry} />
      : !choice ? <LoadingState rows={2} label={t('common.loading')} />
      : <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        {choice.effective ? <>
          <Space wrap>
            <Tag color="blue">{t(`aiProvider.source.${choice.source}`)}</Tag>
            <Typography.Text strong>{choice.effective.name} · {choice.effective.model}</Typography.Text>
            <Tag>{t(`aiProvider.destination.${destinationKind(choice.effective.baseUrl)}`)}</Tag>
            <Typography.Text type="secondary" style={longText}>{choice.effective.baseUrl}</Typography.Text>
          </Space>
          {canManage && active && (catalogFailed
            ? <Alert type="error" showIcon message={t('aiProvider.endpointLoadFailed')} action={retry} />
            : <Space orientation="vertical" size={6} style={{ display: 'flex' }}>
              <Typography.Text strong>{t('aiProvider.chooseEndpoints')}</Typography.Text>
              <Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} allowClear maxCount={MAX_AI_ENDPOINTS} maxTagCount="responsive"
                value={endpointIds} onChange={(ids: string[]) => { setPreview(undefined); setPicked(normalizeAiEndpointSelection(ids, scopedIds)); }}
                options={endpointOptions}
                loading={!catalog} disabled={!catalog || !scopedEndpoints.length || running || loading}
                aria-label={t('aiProvider.chooseEndpoints')} placeholder={t('aiProvider.chooseEndpointsPlaceholder')} style={{ width: '100%' }} />
              <Space wrap>
                <Typography.Text type="secondary">{t('aiProvider.endpointSelectionCount', { count: endpointIds.length, max: MAX_AI_ENDPOINTS })}</Typography.Text>
                {scopedEndpoints.length > 1 && scopedEndpoints.length <= MAX_AI_ENDPOINTS && endpointIds.length < scopedEndpoints.length &&
                  <Button size="small" disabled={running || loading} onClick={() => {
                    setPreview(undefined); setPicked(scopedEndpoints.map(endpoint => endpoint.id));
                  }}>{t('aiProvider.selectAllEndpoints')}</Button>}
              </Space>
              {catalog && !scopedEndpoints.length && <Alert type="info" showIcon message={t('aiProvider.noInScopeEndpoints')} />}
            </Space>)}
          <Space wrap>
            {canManage && <Button type="primary" disabled={!readyToPreview} loading={loading} onClick={() => void showPreview()}>{t('aiProvider.analyze')}</Button>}
            {runningRow && <Tag color="processing">{t('aiProvider.status.RUNNING')}</Tag>}
            {canManage && runningRow?.canCancel && <Button onClick={() => void cancel(runningRow)}>{t('aiProvider.cancel')}</Button>}
          </Space>
        </> : <Alert showIcon type="info" message={t('aiProvider.noEffectiveModel')} />}
        {!active && <Typography.Text type="secondary">{t('security.inactiveScope')}</Typography.Text>}
        {pollFailed && <Alert showIcon type="warning" message={t('aiProvider.historyRefreshFailed')} action={retry} />}

        {current && <SectionCard title={t('aiProvider.analysisResult')} extra={<Tag color={colors[current.status]}>{t(`aiProvider.status.${current.status}`)}</Tag>}>
          <Typography.Text type="secondary">{current.providerName} · {current.model} · {new Date(current.createdAt).toLocaleString(i18n.language)}</Typography.Text>
          {result && <Space orientation="vertical" size={12} style={{ display: 'flex', marginTop: 8 }}>
            <Typography.Paragraph style={{ ...longText, margin: 0 }}>{result.summary}</Typography.Paragraph>
            {result.recommendations.length > 0 && <>
              <Typography.Text strong>{t('aiProvider.recommendations')}</Typography.Text>
              <ul style={{ margin: 0, paddingInlineStart: 20 }}>{result.recommendations.map((item, index) => <li key={index} style={longText}>{item}</li>)}</ul>
            </>}
            {result.advice ? <>
              <Typography.Text type="secondary">{t('aiProvider.adviceNotFinding')}</Typography.Text>
              {result.advice.length ? <Collapse key={current.id} defaultActiveKey={groups.filter(group => group.items.length > 0).slice(0, 1).map(group => group.direction)}
                items={groups.map(group => ({
                  key: group.direction,
                  label: `${t(`aiProvider.direction.${group.direction}`)} (${group.items.length})`,
                  children: <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
                    <Typography.Text type="secondary">{t(`aiProvider.directionHint.${group.direction}`)}</Typography.Text>
                    {group.items.length ? group.items.map(renderAdviceItem) : <Typography.Text type="secondary">{t('aiProvider.noAdvice')}</Typography.Text>}
                  </Space>,
                }))} /> : <Alert type="info" showIcon message={t('aiProvider.noUsefulAdvice')} />}
              {result.plan.items.length > 0 && <Space wrap>
                <Tag>{t('aiProvider.planItems', { count: result.plan.items.length })}</Tag>
                {canManage && <Button disabled={!active} onClick={() => onPlan(result.plan, current.id, result.advice ?? [])}>{t('aiProvider.reviewSuggestedPlan')}</Button>}
              </Space>}
            </> : (result.plan.items.length > 0 || result.plan.additionalObservations.length > 0) && <>
              <Alert type="info" showIcon message={t('aiProvider.legacyPlan')} />
              <Collapse items={[{ key: 'legacy', label: t('aiProvider.legacyPlanDetails'), children: <Space orientation="vertical" size={10} style={{ display: 'flex' }}>
                {result.plan.items.map(item => <div key={item.endpointId}>
                  <Typography.Text strong style={longText}>{endpointLabel(item.endpointId)}</Typography.Text>
                  <div><Tag>{t(`security.ai.priority.${item.priority}`)}</Tag>{item.ruleIds.map(id => <Tag key={id}>{ruleLabel(id)}</Tag>)}</div>
                  <Typography.Text style={longText}>{item.rationale}</Typography.Text>
                </div>)}
                {result.plan.additionalObservations.map((text, index) => <Typography.Text key={index} style={longText}>{text}</Typography.Text>)}
              </Space> }]} />
            </>}
          </Space>}
          {current.errorCode && <Alert type={current.status === 'CANCELLED' ? 'info' : 'warning'}
            message={t(`aiProvider.error.${normalizeAiErrorCode(current.errorCode)}`)}
            description={<Space wrap><Typography.Text code copyable>{normalizeAiErrorCode(current.errorCode)}</Typography.Text>
              {Number.isInteger(current.providerStatus)&&current.providerStatus!>=300&&current.providerStatus!<=599&&<Typography.Text>{t('aiProvider.error.httpStatus',{status:current.providerStatus})}</Typography.Text>}
              {current.providerCode&&<Typography.Text code>{current.providerCode}</Typography.Text>}
              {current.providerParam&&<Typography.Text code>{current.providerParam}</Typography.Text>}
            </Space>} style={{ marginTop: 8 }} />}
        </SectionCard>}

        <Collapse items={[{ key: 'history', label: `${t('aiProvider.history')} (${history.length})`, children: history.length
          ? <Table<BuiltInAiAnalysis> rowKey="id" size="small" dataSource={history} pagination={{ pageSize: 5, hideOnSinglePage: true }} scroll={{ x: 640 }} columns={[
            { title: t('security.history'), render: (_, row) => new Date(row.createdAt).toLocaleString(i18n.language) },
            { title: t('aiProvider.model'), dataIndex: 'model' },
            { title: t('security.resultStatus'), render: (_, row) => <Tag color={colors[row.status]}>{t(`aiProvider.status.${row.status}`)}</Tag> },
            { title: t('common.actions'), render: (_, row) => <Space><Button size="small" onClick={() => setSelectedRunId(row.id)}>{t('common.view')}</Button>
              {row.canCancel && canManage && <Button size="small" onClick={() => void cancel(row)}>{t('aiProvider.cancel')}</Button>}</Space> },
          ]} /> : <EmptyState title={t('aiProvider.noHistory')} /> }]} />
      </Space>}
    <Modal title={t('aiProvider.confirmSend')} open={Boolean(confirmedPreview)} onCancel={() => !loading && setPreview(undefined)}
      onOk={() => void send()} okText={t('aiProvider.sendContext')} cancelText={t('common.cancel')} confirmLoading={loading}
      okButtonProps={{ disabled: !confirmedPreview || confirmedPreview.context.candidates?.length === 0 || running }} width={800} destroyOnHidden>
      {confirmedPreview && <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        {confirmedPreview.context.candidates?.length === 0
          ? <Alert type="info" showIcon message={t('aiProvider.noUsefulCandidates')} />
          : <Alert type="warning" showIcon message={t('aiProvider.sendHint')} />}
        <Descriptions size="small" column={1} items={[
          { key: 'model', label: t('aiProvider.model'), children: `${confirmedPreview.provider.name} · ${confirmedPreview.provider.model}` },
          { key: 'destination', label: t('aiProvider.baseUrl'), children: <Space wrap><Tag>{t(`aiProvider.destination.${destinationKind(confirmedPreview.provider.baseUrl)}`)}</Tag><span style={longText}>{confirmedPreview.provider.baseUrl}</span></Space> },
          { key: 'language', label: t('aiProvider.responseLanguage'), children: t(`aiProvider.language.${confirmedPreview.language}`) },
          { key: 'coverage', label: t('security.endpointCatalog'), children: t('aiProvider.contextCount', { count: confirmedPreview.context.items.length, total: confirmedPreview.context.total }) },
        ]} />
        <ul style={{ margin: 0, paddingInlineStart: 20 }}>
          {confirmedPreview.context.items.map(endpoint => <li key={endpoint.id} style={longText}>{labelEndpoint(endpoint)}</li>)}
        </ul>
        {confirmedPreview.provider.baseUrl.startsWith('http:') && <Alert type="warning" showIcon message={t('aiProvider.httpWarning')} />}
        <Collapse items={[{ key: 'context', label: t('security.ai.contextPreview'), children: <Input.TextArea readOnly rows={12} value={JSON.stringify(confirmedPreview.context, null, 2)} /> }]} />
      </Space>}
    </Modal>
  </SectionCard>;
}
