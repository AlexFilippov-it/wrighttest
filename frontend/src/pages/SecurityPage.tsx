import { useEffect, useState } from 'react';
import { Alert, Button, Col, Collapse, Drawer, Form, Grid, Input, InputNumber, Row, Select, Space, Switch, Tabs, Tag, Typography, message } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { getEnvironments, getSecurityConfiguration, updateSecurityConfiguration } from '../api/client';
import { EmptyState, ErrorState, LoadingState, PageHeader, SectionCard } from '../design-system';
import { SecurityEndpointCatalog, SecurityResults } from './SecurityEndpointWorkspace';
import { SecurityOverviewPanel, SecurityFindingsPanel } from './SecurityDashboardPanels';
import SecurityAssistantPanel from './SecurityAssistantPanel';
import BrowserIsolationSettings from './BrowserIsolationSettings';
import { SecurityAiProviderSettings } from './SecurityBuiltInAiPanel';
import './SecurityPage.css';
import type { SecurityCategory } from '../utils/security-catalog';
import { useProjectShell } from '../shell/ProjectShellContext';
import type { Environment } from '../types';
import {
  configurationStatus, SECURITY_LIMIT_MAX, toSecurityDraft, validateSecurityDraft,
  type SecurityConfiguration, type SecurityDraftErrors, type SecurityLimit
} from '../utils/security-configuration';

const limitKeys = Object.keys(SECURITY_LIMIT_MAX) as SecurityLimit[];

export function SecurityConfigurationForm({ config, canEdit, onSave }: {
  config: SecurityConfiguration;
  canEdit: boolean;
  onSave: (input: NonNullable<ReturnType<typeof validateSecurityDraft>['input']>) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState(() => toSecurityDraft(config));
  const [errors, setErrors] = useState<SecurityDraftErrors>({});
  const [saving, setSaving] = useState(false);
  const [advanced, setAdvanced] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setDraft(toSecurityDraft(config));
    setErrors({});
    setNow(Date.now());
  }, [config]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const status = configurationStatus(config, now);
  const disabled = !canEdit || saving;
  const submit = async () => {
    if (disabled) return;
    const result = validateSecurityDraft(draft, Date.now());
    setErrors(result.errors);
    if (limitKeys.some(key => result.errors[key])) setAdvanced(['limits']);
    if (!result.input) return;
    setSaving(true);
    try { await onSave(result.input); }
    catch { message.error({ content: t('security.saveFailed'), key: 'security-save' }); }
    finally { setSaving(false); }
  };
  const help = (key: keyof SecurityDraftErrors) => {
    const error = errors[key];
    if (!error) return undefined;
    if (error === 'range') return t('security.limitRange', { max: SECURITY_LIMIT_MAX[key as SecurityLimit] });
    if (error === 'relation') return t('security.limitRelation');
    if (error === 'cookieNames') return t('security.cookieNamesInvalid');
    if (error === 'origin') return t('security.originInvalid');
    if (error === 'future') return t('security.expiryFuture');
    return t('security.expiryInvalid');
  };
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    {!canEdit && <Alert showIcon type="info" message={t('security.ownerOnly')} />}
    <Form layout="vertical" disabled={disabled} onFinish={() => void submit()}>
      <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        <SectionCard title={t('security.configuration')}>
          <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
            <Space wrap size={[8, 4]}>
              <Typography.Text type="secondary">{t('security.savedStatus')}</Typography.Text>
              <Tag color={status === 'expired' ? 'gold' : status === 'configured' ? 'blue' : 'default'}>{t(`security.status.${status}`)}</Tag>
              {config.updatedAt && <Typography.Text type="secondary">{t('security.updatedAt', { date: new Date(config.updatedAt).toLocaleString(i18n.language) })}</Typography.Text>}
            </Space>
            <Row gutter={[16, 16]}>
              <Col xs={24} md={12}>
            <Form.Item label={t('security.enabled')} htmlFor="security-enabled" extra={t('security.enabledHint')} style={{ marginBottom: 0 }}>
              <Switch id="security-enabled" checked={draft.enabled} disabled={disabled} onChange={(enabled) => setDraft(value => ({ ...value, enabled }))} />
            </Form.Item>
              </Col>
              <Col xs={24} md={12}>
            <Form.Item label={t('security.collectTraffic')} htmlFor="security-collect-traffic" extra={t('security.collectTrafficHint')} style={{ marginBottom: 0 }}>
              <Switch id="security-collect-traffic" checked={draft.collectTraffic} disabled={disabled} onChange={(collectTraffic) => setDraft(value => ({ ...value, collectTraffic }))} />
            </Form.Item>
              </Col>
              <Col xs={24} md={12}>
            <Form.Item label={t('security.origins')} htmlFor="security-origins" extra={t('security.originsHint')} validateStatus={errors.origins ? 'error' : undefined} help={help('origins')} style={{ marginBottom: 0 }}>
              <Input.TextArea id="security-origins" rows={4} value={draft.originsText} disabled={disabled} onChange={event => setDraft(value => ({ ...value, originsText: event.target.value }))} placeholder="https://example.com" />
            </Form.Item>
              </Col>
              <Col xs={24} md={12}>
            <Form.Item label={t('security.cookieNames')} htmlFor="security-cookie-names" extra={t('security.cookieNamesHint')} validateStatus={errors.sessionCookieNames ? 'error' : undefined} help={help('sessionCookieNames')} style={{ marginBottom: 0 }}>
              <Input.TextArea id="security-cookie-names" rows={3} value={draft.sessionCookieNamesText} disabled={disabled} onChange={event => setDraft(value => ({ ...value, sessionCookieNamesText: event.target.value }))} autoComplete="off" />
            </Form.Item>
              </Col>
              <Col xs={24} md={12}>
            <Form.Item label={t('security.expiry')} htmlFor="security-expiry" extra={t('security.expiryHint')} validateStatus={errors.expiresAt ? 'error' : undefined} help={help('expiresAt')} style={{ marginBottom: 0 }}>
              <Input id="security-expiry" type="datetime-local" step={1} value={draft.expiresAtText.slice(0, 19)} disabled={disabled} onChange={event => {
                const utc = event.target.value;
                setDraft(value => ({ ...value, expiresAtText: utc ? `${utc.length === 16 ? `${utc}:00` : utc}Z` : '' }));
              }} />
            </Form.Item>
              </Col>
            </Row>
          </Space>
        </SectionCard>
        <Collapse activeKey={advanced} onChange={(keys) => setAdvanced(Array.isArray(keys) ? keys.map(String) : [String(keys)])} items={[{ key: 'limits', label: t('security.advancedSettings'), children: <>
          <Typography.Paragraph type="secondary">{t('security.limitsHint')}</Typography.Paragraph>
          <Row gutter={[16, 0]}>
            {limitKeys.map(key => <Col key={key} xs={24} sm={12} xl={8}>
              <Form.Item label={t(`security.limit.${key}`)} htmlFor={`security-${key}`} validateStatus={errors[key] ? 'error' : undefined} help={help(key)}>
                <InputNumber id={`security-${key}`} value={draft.limits[key]} min={1} max={SECURITY_LIMIT_MAX[key]} disabled={disabled} style={{ width: '100%' }} onChange={number => setDraft(value => ({ ...value, limits: { ...value.limits, [key]: number } }))} />
              </Form.Item>
            </Col>)}
          </Row>
        </> }]} />
        {canEdit && <Button type="primary" htmlType="submit" loading={saving}>{t('common.saveChanges')}</Button>}
      </Space>
    </Form>
  </Space>;
}

function EnvironmentConfiguration({ projectId, environmentId, canEdit, canManageEndpoints }: { projectId: string; environmentId: string; canEdit: boolean; canManageEndpoints: boolean }) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<SecurityConfiguration | null>(null);
  const [tab, setTab] = useState('overview');
  const screens = Grid.useBreakpoint();
  const [resultEndpoint, setResultEndpoint] = useState<string>();
  const [resultsOpen, setResultsOpen] = useState(false);
  const [reanalysis, setReanalysis] = useState<{ endpointId: string; category: SecurityCategory }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setConfig(null);
    setFailed(false);
    void getSecurityConfiguration(projectId, environmentId).then(value => {
      if (active) setConfig(value);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, environmentId, attempt]);
  if (failed) return <ErrorState title={t('security.loadFailed')} retryLabel={t('common.tryAgain')} onRetry={() => setAttempt(n => n + 1)} />;
  if (!config) return <LoadingState rows={4} label={t('common.loading')} />;
  const openResults = (endpointId?: string) => { setResultEndpoint(endpointId); setResultsOpen(true); };
  const changeTab = (key: string) => { setReanalysis(undefined); setTab(key); };
  const tabs = [
      { key: 'overview', label: t('security.tabOverview'), children: <SecurityOverviewPanel config={config} onResults={openResults} /> },
      { key: 'inventory', label: t('security.tabEndpoints'), children: <SecurityEndpointCatalog config={config} canManage={canManageEndpoints} onResults={openResults} reanalysis={reanalysis} /> },
      { key: 'findings', label: t('security.tabFindings'), children: <SecurityFindingsPanel config={config} canEdit={canEdit} canManage={canManageEndpoints} onResults={openResults} onReanalyze={(endpointId, category) => { setReanalysis({ endpointId, category }); setTab('inventory'); }} /> },
      { key: 'ai', label: t('security.ai.tab'), children: <SecurityAssistantPanel config={config} canEdit={canEdit} canManage={canManageEndpoints} onResults={openResults} /> },
      { key: 'configuration', label: t('security.tabSettings'), children: <Space orientation="vertical" size={12} style={{display:'flex'}}><SecurityAiProviderSettings config={config} canEdit={canEdit}/><SecurityConfigurationForm config={config} canEdit={canEdit} onSave={async input => {
        if (!canEdit) return;
        const saved = await updateSecurityConfiguration(projectId, environmentId, input);
        setConfig(saved);
        message.success({ content: t('security.saved'), key: 'security-save' });
      }} /><BrowserIsolationSettings scope={config} canEdit={canEdit}/></Space> }
    ];
  return <>
    {screens.md !== false ? <Tabs activeKey={tab} onChange={changeTab} destroyOnHidden items={tabs} tabBarGutter={20} /> : <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
      <Select virtual={false} aria-label={t('security.section')} value={tab} options={tabs.map(({key,label}) => ({value:key,label}))} onChange={changeTab} style={{width:'100%'}} />
      <div key={tab} style={{minWidth:0}}>{tabs.find(item => item.key === tab)?.children}</div>
    </Space>}
    <Drawer title={t('security.results')} open={resultsOpen} onClose={() => setResultsOpen(false)} width="min(100vw, 1100px)" destroyOnHidden>
      {resultsOpen && <SecurityResults key={resultEndpoint ?? 'all'} config={config} initialEndpoint={resultEndpoint} />}
    </Drawer>
  </>;
}

function ProjectSecurity({ projectId, canEdit, canManageEndpoints }: { projectId: string; canEdit: boolean; canManageEndpoints: boolean }) {
  const { t } = useTranslation();
  const [query] = useSearchParams();
  const requestedEnvironment = query.get('environmentId');
  const [environments, setEnvironments] = useState<Pick<Environment, 'id' | 'name'>[] | null>(null);
  const [environmentId, setEnvironmentId] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setEnvironments(null);
    setFailed(false);
    void getEnvironments(projectId).then(values => {
      if (!active) return;
      setEnvironments(values.map(({ id, name }) => ({ id, name })));
      setEnvironmentId(current => values.some(value => value.id === requestedEnvironment) ? requestedEnvironment! : values.some(value => value.id === current) ? current : values[0]?.id);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, attempt, requestedEnvironment]);
  if (failed) return <ErrorState title={t('security.loadFailed')} retryLabel={t('common.tryAgain')} onRetry={() => setAttempt(n => n + 1)} />;
  if (!environments) return <LoadingState rows={3} label={t('common.loading')} />;
  if (!environments.length) return <SectionCard><EmptyState title={t('security.emptyTitle')} description={t('security.emptyDescription')} /></SectionCard>;
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    <Space wrap align="center" size={12}>
      <Typography.Text strong>{t('security.environment')}</Typography.Text>
      <Select aria-label={t('security.environment')} value={environmentId} options={environments.map(({ id, name }) => ({ value: id, label: name }))} onChange={setEnvironmentId} style={{ minWidth: 200, maxWidth: '100%' }} />
    </Space>
    {environmentId && <EnvironmentConfiguration key={environmentId} projectId={projectId} environmentId={environmentId} canEdit={canEdit} canManageEndpoints={canManageEndpoints} />}
  </Space>;
}

export default function SecurityPage() {
  const { t } = useTranslation();
  const { project } = useProjectShell();
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    <PageHeader title={t('project.security')} description={t('security.description')} breadcrumbs={[
      { key: 'projects', label: t('nav.projects'), href: '/projects' },
      { key: 'project', label: project.name, href: `/projects/${project.id}/overview` },
      { key: 'security', label: t('project.security') }
    ]} />

    <ProjectSecurity key={project.id} projectId={project.id} canEdit={project.currentUserRole === 'OWNER'} canManageEndpoints={project.currentUserRole === 'OWNER' || project.currentUserRole === 'EDITOR'} />
  </Space>;
}
