import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Col, Collapse, Descriptions, Input, InputNumber, Modal, Pagination, Popconfirm, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import { useTranslation } from 'react-i18next';
import SecurityBuiltInAiPanel from './SecurityBuiltInAiPanel';
import { aiScopeMatchesConfiguration, type BuiltInAiAdvice } from '../utils/ai-providers';
import { localizeSecurityRule } from '../utils/security-rule-localization';
import { applySecurityAiPlan, createSecurityReadToken, getSecurityAiContext, getSecurityAiDetails, getSecurityEndpoints, getSecurityReadTokens, getSecurityRules, revokeSecurityReadToken } from '../api/client';
import { EmptyState, SectionCard } from '../design-system';
import { configurationStatus, type SecurityConfiguration } from '../utils/security-configuration';
import type { SecurityEndpoint, SecurityRule } from '../utils/security-catalog';
import { AI_PLAN_BYTES, AI_PRIORITIES, AI_TEXT_MAX, AiPlanError, parseAiPlan, planSelections, planTemplate, safeContextPreview, type AiContext, type AiDetails, type AiPlan, type AiPlanItem, type SecurityReadToken } from '../utils/security-ai';

const PAGE_SIZE = 25;
const setup = `WRIGHTTEST_MCP_PROFILE=security-read\nWRIGHTTEST_URL=<WRIGHTTEST_BACKEND_URL>\nWRIGHTTEST_API_TOKEN=<SECURITY_READ_TOKEN>`;
const codexConfig = `[mcp_servers.wrighttest_security]\ncommand = "node"\nargs = ["<ABSOLUTE_PATH>/mcp-server/dist/index.js"]\n\n[mcp_servers.wrighttest_security.env]\nWRIGHTTEST_MCP_PROFILE = "security-read"\nWRIGHTTEST_URL = "<WRIGHTTEST_BACKEND_URL>"`;
const claudeConfig = JSON.stringify({ mcpServers: { wrighttest_security: { command: 'node', args: ['<ABSOLUTE_PATH>/mcp-server/dist/index.js'], env: { WRIGHTTEST_MCP_PROFILE: 'security-read', WRIGHTTEST_URL: '<WRIGHTTEST_BACKEND_URL>' } } } }, null, 2);
function downloadJson(value: string, filename: string) {
  const url = URL.createObjectURL(new Blob([value], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const readableDate = (date: string | null, locale?: string) => date ? new Date(date).toLocaleString(locale) : '—';
const endpointLabel = (endpoint: { method: string; origin: string; path: string }) => `${endpoint.method} ${endpoint.origin}${endpoint.path}`;

function SecurityTokenPanel({ config }: { config: SecurityConfiguration }) {
  const { t, i18n } = useTranslation();
  const [tokens, setTokens] = useState<SecurityReadToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [days, setDays] = useState<number | null>(7);
  const [raw, setRaw] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const { projectId, environmentId } = config;
  useEffect(() => {
    let active = true;
    setLoading(true); setFailed(false);
    void getSecurityReadTokens(projectId, environmentId).then(value => { if (active) setTokens(value); }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, environmentId, attempt]);
  const create = async () => {
    if (!name.trim() || !days || !Number.isInteger(days) || days < 1 || days > 30 || busy) return;
    setBusy(true); setRaw(undefined);
    try {
      const created = await createSecurityReadToken(projectId, environmentId, { name: name.trim(), expiresInDays: days });
      setRaw(created.token); setName(''); setAttempt(n => n + 1);
    } catch { message.error(t('security.ai.tokenFailed')); }
    finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    setBusy(true); setRaw(undefined);
    try { await revokeSecurityReadToken(projectId, environmentId, id); setAttempt(n => n + 1); }
    catch { message.error(t('security.ai.tokenFailed')); }
    finally { setBusy(false); }
  };
  return <SectionCard title={t('security.ai.tokens')} description={t('security.ai.tokensHint')}>
    <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
      {raw && <Alert type="warning" showIcon closable onClose={() => setRaw(undefined)} message={t('security.ai.tokenOnce')} description={<Space orientation="vertical" style={{ display: 'flex' }}>
        <Input.Password readOnly value={raw} aria-label={t('security.ai.tokenSecret')} />
        <Button onClick={async () => { try { await navigator.clipboard.writeText(raw); message.success(t('security.ai.copied')); } catch { message.error(t('security.ai.copyFailed')); } }}>{t('userMenu.apiTokenCopy')}</Button>
        <Button type="link" onClick={() => setRaw(undefined)}>{t('common.close')}</Button>
      </Space>} />}
      <Row gutter={[12, 12]}>
        <Col xs={24} md={12}><Input aria-label={t('userMenu.apiTokenName')} placeholder={t('userMenu.apiTokenNamePlaceholder')} maxLength={80} value={name} onChange={event => setName(event.target.value)} /></Col>
        <Col xs={24} md={6}><InputNumber aria-label={t('security.ai.tokenDays')} placeholder={t('security.ai.tokenDays')} min={1} max={30} value={days} onChange={setDays} style={{ width: '100%' }} /></Col>
        <Col xs={24} md={6}><Popconfirm title={t('security.ai.createConfirm')} onConfirm={() => void create()} disabled={!name.trim() || !days || busy}><Button type="primary" loading={busy} disabled={!name.trim() || !days}>{t('userMenu.apiTokenCreate')}</Button></Popconfirm></Col>
      </Row>
      {failed ? <Alert type="error" showIcon message={t('security.ai.tokenFailed')} action={<Button onClick={() => setAttempt(n => n + 1)}>{t('common.tryAgain')}</Button>} /> : <Table<SecurityReadToken> rowKey="id" size="small" loading={loading} dataSource={tokens} pagination={{ pageSize: 5 }} scroll={{ x: 650 }} columns={[
        { title: t('userMenu.apiTokenName'), dataIndex: 'name' },
        { title: t('userMenu.apiTokenPrefix'), render: (_, token) => <Typography.Text code>{token.tokenPrefix}…</Typography.Text> },
        { title: t('userMenu.apiTokenExpiry'), render: (_, token) => readableDate(token.expiresAt, i18n.language) },
        { title: t('security.ai.lastUsed'), render: (_, token) => readableDate(token.lastUsedAt, i18n.language) },
        { title: t('security.resultStatus'), render: (_, token) => <Tag color={token.revokedAt || (token.expiresAt && Date.parse(token.expiresAt) <= Date.now()) ? 'default' : 'blue'}>{t(token.revokedAt ? 'security.ai.tokenRevoked' : token.expiresAt && Date.parse(token.expiresAt) <= Date.now() ? 'security.ai.tokenExpired' : 'security.ai.tokenActive')}</Tag> },
        { title: t('common.actions'), render: (_, token) => !token.revokedAt && <Popconfirm title={t('userMenu.apiTokenRevokeConfirm')} onConfirm={() => void revoke(token.id)}><Button danger size="small" disabled={busy}>{t('userMenu.apiTokenRevoke')}</Button></Popconfirm> }
      ]} />}
    </Space>
  </SectionCard>;
}

type AssistantProps = { config: SecurityConfiguration; canEdit: boolean; canManage: boolean; onResults: (endpointId?: string) => void };
export default function SecurityAssistantPanel(props: AssistantProps) {
  return <ScopedSecurityAssistantPanel key={`${props.config.projectId}:${props.config.environmentId}`} {...props} />;
}
function ScopedSecurityAssistantPanel({ config, canEdit, canManage, onResults }: AssistantProps) {
  const { t, i18n } = useTranslation();
  const [context, setContext] = useState<AiContext>();
  const [details, setDetails] = useState<AiDetails>();
  const [detailIds, setDetailIds] = useState<string[]>([]);
  const [showPrompt, setShowPrompt] = useState(false);
  const [clientExample, setClientExample] = useState<'codex' | 'claude'>('codex');
  const [loading, setLoading] = useState(false);
  const [endpoints, setEndpoints] = useState<SecurityEndpoint[]>([]);
  const [rules, setRules] = useState<SecurityRule[]>([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [planText, setPlanText] = useState('');
  const planFile = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<AiPlan>();
  const [selected, setSelected] = useState<string[]>([]);
  const [builtInPlan, setBuiltInPlan] = useState<{ analysisId: string; rules: Map<string, Set<string>>; advice: BuiltInAiAdvice[] }>();
  useEffect(()=>{if(plan)document.getElementById('security-ai-plan-review')?.scrollIntoView({block:'start',behavior:'smooth'});},[Boolean(plan)]);
  const [applying, setApplying] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { projectId, environmentId } = config;
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const active = configurationStatus(config, now) === 'configured';
  const canApply = canManage && active;
  const scopedEndpoints = useMemo(() => endpoints.filter(endpoint => config.origins.includes(endpoint.origin)), [endpoints, config.origins]);
  const endpointIds = useMemo(() => new Set(scopedEndpoints.map(endpoint => endpoint.id)), [scopedEndpoints]);
  const ruleIds = useMemo(() => new Set(rules.map(rule => rule.id)), [rules]);
  const endpointById = new Map(scopedEndpoints.map(endpoint => [endpoint.id, endpoint]));
  const refreshCatalog = async () => {
    const [list, catalog] = await Promise.all([getSecurityEndpoints(projectId, environmentId), getSecurityRules(projectId, environmentId)]);
    setEndpoints(list); setRules(catalog); setCatalogReady(true);
    return { list, catalog };
  };
  const loadContext = async (offset = 0) => {
    setLoading(true); setDetails(undefined); setDetailIds([]); setContext(undefined);
    try {
      const value = await getSecurityAiContext(projectId, environmentId, offset, PAGE_SIZE);
      setContext(value);
      if (canManage) await refreshCatalog();
    } catch { message.error(t('security.ai.contextFailed')); }
    finally { setLoading(false); }
  };
  const loadDetails = async () => {
    if (!context?.scope.active || !detailIds.length || detailIds.length > 20) return;
    setLoading(true); setDetails(undefined);
    try { setDetails(await getSecurityAiDetails(projectId, environmentId, detailIds)); }
    catch { message.error(t('security.ai.contextFailed')); }
    finally { setLoading(false); }
  };
  const previewCurrent = context && aiScopeMatchesConfiguration(context.scope, config) && (!context.scope.active || (active && context.scope.expiresAt !== null && Date.parse(context.scope.expiresAt) > now));
  const preview = previewCurrent ? safeContextPreview({ ...context, rules: context.rules.map(rule => localizeSecurityRule(rule, t)) }, details ? { ...details, rules: details.rules.map(rule => localizeSecurityRule(rule, t)) } : undefined) : '';
  const prompt = preview ? `${t('security.ai.prompt')}\n\n${preview}` : '';
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); message.success(t('security.ai.copied')); }
    catch { message.error(t('security.ai.copyFailed')); }
  };
  const importPlan = async (text: string, analysisId?: string, advice: BuiltInAiAdvice[] = []) => {
    if (!canApply) return;
    if (new TextEncoder().encode(text).length > AI_PLAN_BYTES) { message.error(t('security.ai.planError.size')); return; }
    setPlan(undefined); setBuiltInPlan(undefined); setSelected([]); setLoading(true);
    try {
      const { list, catalog } = await refreshCatalog();
      const parsed = parseAiPlan(text, new Set(list.filter(endpoint => config.origins.includes(endpoint.origin)).map(endpoint => endpoint.id)), new Set(catalog.map(rule => rule.id)));
      setPlan(parsed); setPlanText('');
      if (analysisId) setBuiltInPlan({ analysisId, advice: advice.filter(item => item.direction === 'ANALYSIS'), rules: new Map(parsed.items.map(item => [item.endpointId, new Set(item.ruleIds)])) });
    } catch (error) { message.error(error instanceof AiPlanError ? t(`security.ai.planError.${error.code}`) : t('security.ai.contextFailed')); }
    finally { setLoading(false); }
  };
  const updateItem = (endpointId: string, changes: Partial<AiPlanItem>) => setPlan(current => current ? { ...current, items: current.items.map(item => item.endpointId === endpointId ? { ...item, ...changes } : item) } : undefined);
  const submit = () => {
    if (!canApply || configurationStatus(config, Date.now()) !== 'configured' || !plan || applying || !selected.length) return;
    let selections;
    try { selections = planSelections(plan.items, new Set(selected), endpointIds, ruleIds); }
    catch (error) { message.error(error instanceof AiPlanError ? t(`security.ai.planError.${error.code}`) : t('security.ai.planInvalid')); return; }
    Modal.confirm({ title: t('security.ai.applyConfirm'), content: t(builtInPlan ? 'aiProvider.applyBuiltInConfirm' : 'security.ai.applyConfirmHint', { endpoints: selections.length, rules: selections.reduce((sum, item) => sum + item.ruleIds.length, 0) }), okText: t('security.ai.apply'), cancelText: t('common.cancel'), onOk: async () => {
      setApplying(true);
      try {
        await applySecurityAiPlan(projectId, environmentId, selections, builtInPlan?.analysisId);
        setPlan(undefined); setBuiltInPlan(undefined); setSelected([]); message.success(t('security.ai.applied')); onResults(selections.length === 1 ? selections[0].endpointId : undefined);
      } catch (error) {
        const failure = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
        if (builtInPlan && failure?.status === 409 && failure.data?.code === 'PLAN_STALE') {
          setPlan(undefined); setBuiltInPlan(undefined); setSelected([]);
          message.warning(t('aiProvider.planStale'));
        } else message.error(t('security.ai.applyFailed'));
      }
      finally { setApplying(false); }
    } });
  };
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    <SecurityBuiltInAiPanel config={config} canManage={canManage} onPlan={(value, analysisId, advice) => void importPlan(JSON.stringify(value), analysisId, advice)} />
    <SectionCard title={t('security.ai.context')} description={t('security.ai.contextHint')}>
      <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        <Space wrap><Button type="primary" loading={loading} onClick={() => void loadContext()}>{t('security.ai.previewContext')}</Button><Button disabled={!prompt || loading} onClick={() => void copy(prompt)}>{t('security.ai.copyPrompt')}</Button><Button disabled={!preview || loading} onClick={() => downloadJson(preview, 'wrighttest-security-context.json')}>{t('security.ai.downloadContext')}</Button></Space>
        {context && !previewCurrent && <Alert showIcon type="warning" message={t('security.ai.contextExpired')} />}
        {context && previewCurrent && <>
          {!context.scope.active && <Alert type="warning" showIcon message={t('security.inactiveScope')} />}
          <Typography.Text type="secondary">{t('security.ai.contextPage', { total: context.total, excluded: context.outOfScopeCount })}</Typography.Text>
          <Pagination hideOnSinglePage current={Math.floor(context.offset / PAGE_SIZE) + 1} pageSize={PAGE_SIZE} total={context.total} showSizeChanger={false} disabled={loading} onChange={page => void loadContext((page - 1) * PAGE_SIZE)} />
          {context.items.length > 0 && <Row gutter={[12, 12]}><Col xs={24} md={18}><Select virtual={false} mode="multiple" maxCount={20} value={detailIds} onChange={setDetailIds} placeholder={t('security.ai.selectDetails')} aria-label={t('security.ai.selectDetails')} style={{ width: '100%' }} options={context.items.map(item => ({ value: item.id, label: endpointLabel(item) }))} /></Col><Col xs={24} md={6}><Button loading={loading} disabled={!detailIds.length || !context.scope.active} onClick={() => void loadDetails()}>{t('security.ai.previewDetails')}</Button></Col></Row>}
          <Collapse size="small" items={[{key: 'preview', label: t('security.ai.contextPreview'), children: <Space orientation="vertical" size={8} style={{ display: 'flex' }}>
            <Typography.Text type="secondary">{t('security.ai.promptHint')}</Typography.Text>
            <Input.TextArea readOnly value={preview} rows={8} aria-label={t('security.ai.context')} />
            <Space wrap><Button onClick={() => void copy(preview)}>{t('security.ai.copyContext')}</Button><Button onClick={() => setShowPrompt(value => !value)}>{t(showPrompt ? 'security.ai.hidePrompt' : 'security.ai.previewPrompt')}</Button></Space>
            {showPrompt && <Input.TextArea readOnly value={prompt} rows={8} aria-label={t('security.ai.previewPrompt')} />}
          </Space>}]} />
        </>}
      </Space>
    </SectionCard>
    <SectionCard id="security-ai-plan-review" title={t('security.ai.plan')} description={t('security.ai.planHint')}>
      {!canApply ? <EmptyState title={t(!canManage ? 'security.catalogReadOnly' : 'security.inactiveScope')} /> : <Space orientation="vertical" size={16} style={{ display: 'flex' }}>
        <Space wrap>
          <Button type="primary" loading={loading} disabled={loading || applying} onClick={() => planFile.current?.click()}>{t('security.ai.importPlan')}</Button>
          <Button onClick={() => downloadJson(planTemplate(context?.items[0]?.id, context?.rules[0]?.id), 'wrighttest-security-plan-template.json')}>{t('security.ai.downloadTemplate')}</Button>
        </Space>
        <input ref={planFile} hidden type="file" accept=".json,application/json" aria-label={t('security.ai.planFile')} disabled={loading || applying}  onChange={async event => { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; if (file.size > AI_PLAN_BYTES) { message.error(t('security.ai.planError.size')); return; } try { await importPlan(await file.text()); } catch { message.error(t('security.ai.planInvalid')); } }} />
        <Collapse size="small" items={[{key: 'paste', label: t('security.ai.pastePlan'), children: <Space orientation="vertical" size={8} style={{display:'flex'}}><Input.TextArea value={planText} onChange={event => setPlanText(event.target.value)} maxLength={AI_PLAN_BYTES} rows={5} aria-label={t('security.ai.planJson')} placeholder={t('security.ai.planJson')} /><Button loading={loading} disabled={!planText.trim()} onClick={() => void importPlan(planText)}>{t('security.ai.reviewPlan')}</Button></Space>}]} />
        {plan && catalogReady && <>
          <Alert type="warning" showIcon message={t('security.ai.suggestionsOnly')}
            description={t(builtInPlan ? 'aiProvider.planStoredEvidenceOnly' : 'security.ai.suggestionsHint')} />
          {plan.items.map(item => <SectionCard key={item.endpointId} title={<Checkbox checked={selected.includes(item.endpointId)} onChange={event => setSelected(current => event.target.checked ? [...current, item.endpointId] : current.filter(id => id !== item.endpointId))}>{endpointById.has(item.endpointId) ? endpointLabel(endpointById.get(item.endpointId)!) : item.endpointId}</Checkbox>}>
            <Space orientation="vertical" size={10} style={{ display: 'flex' }}>
              <Select mode="multiple" maxCount={rules.length} value={item.ruleIds} onChange={ruleIds => updateItem(item.endpointId, { ruleIds })} aria-label={t('security.ai.selectedRules')} style={{ width: '100%' }} options={rules.filter(rule => !builtInPlan || builtInPlan.rules.get(item.endpointId)?.has(rule.id)).map(rule => ({ value: rule.id, label: localizeSecurityRule(rule, t).title }))} />
              {builtInPlan && item.ruleIds.length > 0 && <Descriptions size="small" column={1} title={t('aiProvider.planEvidenceBasis')}
                items={builtInPlan.advice.filter(advice => advice.endpointId === item.endpointId && item.ruleIds.includes(advice.ruleId)).map(advice => ({
                  key: advice.ruleId,
                  label: rules.find(rule => rule.id === advice.ruleId) ? localizeSecurityRule(rules.find(rule => rule.id === advice.ruleId)!, t).title : advice.ruleId,
                  children: <span style={{ overflowWrap: 'anywhere' }}>{advice.observedAt
                    ? t('aiProvider.observationTime', { date: readableDate(advice.observedAt, i18n.language) })
                    : t('aiProvider.noSuitableObservation')}</span>,
                }))} />}
              <Select disabled={Boolean(builtInPlan)} value={item.priority} onChange={priority => updateItem(item.endpointId, { priority })} aria-label={t('security.ai.priority')} options={AI_PRIORITIES.map(value => ({ value, label: t(`security.ai.priority.${value}`) }))} style={{ maxWidth: 240, width: '100%' }} />
              <Input.TextArea readOnly={Boolean(builtInPlan)} maxLength={AI_TEXT_MAX} value={item.rationale} onChange={event => updateItem(item.endpointId, { rationale: event.target.value })} rows={2} aria-label={t('security.ai.rationale')} />
            </Space>
          </SectionCard>)}
          {plan.additionalObservations.length > 0 && <SectionCard title={t('security.ai.additionalObservations')}><Space orientation="vertical">{plan.additionalObservations.map((observation, index) => <Typography.Text key={index} style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{observation}</Typography.Text>)}</Space></SectionCard>}
          <Button type="primary" disabled={!selected.length || applying || plan.items.some(item => selected.includes(item.endpointId) && !item.ruleIds.length)} loading={applying} onClick={submit}>{t('security.ai.apply')}</Button>
        </>}
      </Space>}
    </SectionCard>
    <Collapse items={[{key: 'mcp', label: t('security.ai.mcp'), children: <><Typography.Paragraph type="secondary">{t('security.ai.mcpHint')}</Typography.Paragraph>      <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        <Input.TextArea readOnly rows={3} value={setup} aria-label={t('security.ai.mcpSetup')} />
        <Button onClick={() => void copy(setup)}>{t('security.ai.copySetup')}</Button>
        <Typography.Text type="secondary">{t('security.ai.mcpHelp')}</Typography.Text>
        <Select aria-label={t('security.ai.clientExample')} value={clientExample} onChange={setClientExample} style={{ maxWidth: 320, width: '100%' }} options={[{ value: 'codex', label: t('security.ai.clientCodex') }, { value: 'claude', label: t('security.ai.clientClaude') }]} />
        <Input.TextArea readOnly rows={8} value={clientExample === 'codex' ? codexConfig : claudeConfig} aria-label={t('security.ai.clientExample')} />
        <Button onClick={() => void copy(clientExample === 'codex' ? codexConfig : claudeConfig)}>{t('security.ai.copyClientExample')}</Button>
        <Typography.Text type="secondary">{t('security.ai.clientExampleHint')}</Typography.Text>
      </Space>
</>}, {key: 'tokens', label: t('security.ai.tokens'), children: canEdit ? <SecurityTokenPanel config={config} /> : <Typography.Text type="secondary">{t('security.ai.tokenOwnerOnly')}</Typography.Text>}]} />
  </Space>;
}
