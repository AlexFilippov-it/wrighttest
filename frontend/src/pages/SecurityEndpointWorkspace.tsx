import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Col, Collapse, Form, Input, Modal, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { localizeSecurityRule } from '../utils/security-rule-localization';
import { SectionCard, ErrorState, LoadingState } from '../design-system';
import { addSecurityEndpoint, analyzeSecurityObservations, getSecurityEndpoints, getSecurityResults, getSecurityRules, importSecuritySpecification } from '../api/client';
import { configurationStatus, type SecurityConfiguration } from '../utils/security-configuration';
import { SECURITY_CATEGORIES, SECURITY_METHODS, parseLocalSpecification, safeEvidence, validSecurityPath, type SecurityAnalysisResult, type SecurityCategory, type SecurityEndpoint, type SecurityMethod, type SecurityRule } from '../utils/security-catalog';

const MAX_SELECTED = 20;
const statusColors = { PASS: 'success', FAIL: 'error', NOT_TESTED: 'default', 'N/A': 'default' } as const;
const readableDate = (date: string | null | undefined, locale?: string) => date ? new Date(date).toLocaleString(locale) : '—';
const endpointLabel = (endpoint: SecurityEndpoint) => `${endpoint.method} ${endpoint.origin}${endpoint.path}`;

function useCatalog(config: SecurityConfiguration) {
  const [endpoints, setEndpoints] = useState<SecurityEndpoint[] | null>(null);
  const [rules, setRules] = useState<SecurityRule[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { projectId, environmentId } = config;
  useEffect(() => {
    let active = true;
    setFailed(false);
    void Promise.all([getSecurityEndpoints(projectId, environmentId), getSecurityRules(projectId, environmentId)]).then(([nextEndpoints, nextRules]) => {
      if (!active) return;
      setEndpoints(nextEndpoints); setRules(nextRules);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, environmentId, attempt]);
  return { endpoints, rules, failed, reload: () => setAttempt(n => n + 1) };
}

export function SecurityEndpointCatalog({ config, canManage, onResults, reanalysis }: { config: SecurityConfiguration; canManage: boolean; onResults: (endpointId?: string) => void; reanalysis?: { endpointId: string; category: SecurityCategory } }) {
  const { t, i18n } = useTranslation();
  const { endpoints, rules, failed, reload } = useCatalog(config);
  const [search, setSearch] = useState('');
  const [source, setSource] = useState<SecurityEndpoint['sources'][number]>();
  const [selected, setSelected] = useState<string[]>(reanalysis ? [reanalysis.endpointId] : []);
  const [categories, setCategories] = useState<SecurityCategory[]>(reanalysis ? [reanalysis.category] : []);
  const [origin, setOrigin] = useState<string>();
  const [method, setMethod] = useState<SecurityMethod>('GET');
  const [path, setPath] = useState('');
  const [importOrigin, setImportOrigin] = useState<string>();
  const [file, setFile] = useState<File>();
  const [fileVersion, setFileVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'manual' | 'import'>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const scopeStatus = configurationStatus(config, now);
  const canWrite = canManage && scopeStatus === 'configured';
  const mutable = canWrite && !busy;
  const { projectId, environmentId } = config;
  const originOptions = config.origins.map(value => ({ value, label: value }));
  const currentOrigin = origin && config.origins.includes(origin) ? origin : config.origins[0];
  const currentImportOrigin = importOrigin && config.origins.includes(importOrigin) ? importOrigin : config.origins[0];
  const allowedIds = useMemo(() => new Set((endpoints ?? []).filter(endpoint => config.origins.includes(endpoint.origin)).map(endpoint => endpoint.id)), [endpoints, config.origins]);
  const selection = selected.filter(id => allowedIds.has(id));
  const visible = (endpoints ?? []).filter(endpoint => (!source || endpoint.sources.includes(source)) && endpointLabel(endpoint).toLowerCase().includes(search.trim().toLowerCase()));
  const availableCategories = SECURITY_CATEGORIES.filter(category => rules.some(rule => rule.category === category));
  const usableCategories = categories.filter(category => availableCategories.includes(category));
  const perform = async (action: () => Promise<void>) => {
    if (!mutable || configurationStatus(config, Date.now()) !== 'configured') return;
    setBusy(true);
    try { await action(); }
    catch { message.error(t('security.catalogActionFailed')); }
    finally { setBusy(false); }
  };
  const create = () => void perform(async () => {
    if (!currentOrigin || !validSecurityPath(path)) { message.error(t('security.endpointInvalid')); return; }
    await addSecurityEndpoint(projectId, environmentId, { origin: currentOrigin, method, path });
    setPath(''); setDialog(undefined); reload(); message.success(t('security.endpointSaved'));
  });
  const upload = () => void perform(async () => {
    if (!file || !currentImportOrigin || file.size > 512 * 1024) { message.error(t('security.importInvalid')); return; }
    let spec: Record<string, unknown>;
    try { spec = parseLocalSpecification(await file.text()); } catch { message.error(t('security.importInvalid')); return; }
    const result = await importSecuritySpecification(projectId, environmentId, currentImportOrigin, spec);
    setFile(undefined); setFileVersion(value => value + 1); setDialog(undefined); reload(); message.success(t('security.imported', { imported: result.imported, total: result.total }));
  });
  const analyze = () => void perform(async () => {
    if (!selection.length || selection.length > MAX_SELECTED || !usableCategories.length) return;
    await analyzeSecurityObservations(projectId, environmentId, selection, usableCategories);
    reload(); message.success(t('security.analysisSaved')); onResults(selection.length === 1 ? selection[0] : undefined);
  });
  if (failed) return <ErrorState title={t('security.catalogLoadFailed')} onRetry={reload} retryLabel={t('common.tryAgain')} />;
  if (!endpoints) return <LoadingState rows={4} label={t('common.loading')} />;
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    {!canManage && <Alert showIcon type="info" message={t('security.catalogReadOnly')} />}
    {scopeStatus !== 'configured' && <Alert showIcon type="warning" message={t('security.inactiveScope')} description={t('security.inactiveScopeHint')} />}
    <SectionCard className="wt-security-catalog" title={t('security.endpointCatalog')} extra={<Space wrap>{canWrite && <><Button onClick={() => setDialog('manual')}>{t('security.addEndpoint')}</Button><Button onClick={() => setDialog('import')}>{t('security.importSpec')}</Button></>}<Button onClick={reload}>{t('security.refresh')}</Button></Space>}>
      <Space orientation="vertical" size={16} style={{ display: 'flex' }}>
        <Row gutter={[12, 12]}>
          <Col xs={24} md={15}><Input.Search allowClear aria-label={t('security.searchEndpoints')} placeholder={t('security.searchEndpoints')} value={search} onChange={event => setSearch(event.target.value)} /></Col>
          <Col xs={24} md={9}><Select allowClear aria-label={t('security.filterSource')} placeholder={t('security.filterSource')} value={source} onChange={setSource} style={{ width: '100%' }} options={(['manual', 'openapi', 'traffic'] as const).map(value => ({ value, label: t(`security.source.${value}`) }))} /></Col>
        </Row>
        <Table<SecurityEndpoint> rowKey="id" size="small" dataSource={visible} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 790 }}
          rowSelection={canWrite ? { selectedRowKeys: selection, onChange: keys => setSelected(keys.map(String).slice(0, MAX_SELECTED)), getCheckboxProps: endpoint => ({ disabled: !mutable || !allowedIds.has(endpoint.id) || (!selection.includes(endpoint.id) && selection.length >= MAX_SELECTED) }) } : undefined}
          columns={[
            { title: t('security.endpoint'), render: (_, endpoint) => <Space orientation="vertical" size={0}><Typography.Text strong style={{ overflowWrap: 'anywhere' }}>{endpoint.method} {endpoint.path}</Typography.Text><Typography.Text type="secondary">{endpoint.origin}</Typography.Text>{!allowedIds.has(endpoint.id) && <Tag>{t('security.outsideScope')}</Tag>}</Space> },
            { title: t('security.source'), render: (_, endpoint) => <Space wrap>{endpoint.sources.map(item => <Tag key={item}>{t(`security.source.${item}`)}</Tag>)}</Space> },
            { title: t('security.lastObserved'), render: (_, endpoint) => readableDate(endpoint.lastObservedAt, i18n.language) },
            { title: t('security.relatedChecks'), render: (_, endpoint) => endpoint.checks.length ? <Space orientation="vertical" size={2}>{endpoint.checks.map(check => <Link key={check.id} to={`/tests/${encodeURIComponent(check.id)}/edit`}>{check.name}</Link>)}</Space> : '—' },
            { title: t('security.results'), render: (_, endpoint) => endpoint.hasResults ? <Button type="link" onClick={() => onResults(endpoint.id)}>{t('common.view')}</Button> : '—' }
          ]} />
        {canWrite && <>
          <Typography.Text type="secondary">{t('security.analysisOnlyHint')}</Typography.Text>
          <Typography.Text strong>{t('security.categories')}</Typography.Text>
          <Checkbox.Group value={usableCategories} disabled={!mutable} options={availableCategories.map(value => ({ value, label: t(`security.category.${value}`) }))} onChange={values => setCategories(values as SecurityCategory[])} />
          <Space wrap><Button type="primary" loading={busy} disabled={!mutable || !selection.length || !usableCategories.length} onClick={analyze}>{t('security.analyze')}</Button><Typography.Text type="secondary">{t('security.selectionLimit', { count: selection.length, max: MAX_SELECTED })}</Typography.Text></Space>
        </>}
      </Space>
    </SectionCard>
    <Collapse items={[{ key: 'rules', label: t('security.ruleCatalog'), children: <Space orientation="vertical" size={12} style={{ display: 'flex' }}>{rules.map(rule => {
      const translated = localizeSecurityRule(rule, t);
      return <div key={rule.id}><Typography.Text strong>{translated.title}</Typography.Text><Tag style={{ marginInlineStart: 8 }}>{t(`security.category.${rule.category}`)}</Tag><Typography.Paragraph style={{ marginBottom: 4 }}>{translated.description}</Typography.Paragraph><Typography.Text type="secondary">{translated.remediation}</Typography.Text></div>;
    })}</Space> }]} />
    <Modal title={t('security.manualEntry')} open={dialog === 'manual' && canWrite} onCancel={() => !busy && setDialog(undefined)} footer={null} destroyOnHidden>
          <Form layout="vertical" onFinish={create} disabled={!mutable}>
            <Form.Item label={t('security.origin')} htmlFor="security-endpoint-origin"><Select id="security-endpoint-origin" value={currentOrigin} options={originOptions} onChange={setOrigin} /></Form.Item>
            <Form.Item label={t('security.method')} htmlFor="security-endpoint-method"><Select id="security-endpoint-method" value={method} options={SECURITY_METHODS.map(value => ({ value, label: value }))} onChange={setMethod} /></Form.Item>
            <Form.Item label={t('security.path')} htmlFor="security-endpoint-path" extra={t('security.pathHint')}><Input id="security-endpoint-path" value={path} maxLength={1000} onChange={event => setPath(event.target.value)} /></Form.Item>
            <Button type="primary" htmlType="submit" disabled={!mutable}>{t('security.addEndpoint')}</Button>
          </Form>
    </Modal>
    <Modal title={t('security.importSpec')} open={dialog === 'import' && canWrite} onCancel={() => { if (!busy) { setDialog(undefined); setFile(undefined); setFileVersion(v => v + 1); } }} footer={null} destroyOnHidden>
      <Typography.Paragraph type="secondary">{t('security.importHint')}</Typography.Paragraph>
          <Form layout="vertical" onFinish={upload} disabled={!mutable}>
            <Form.Item label={t('security.origin')} htmlFor="security-import-origin"><Select id="security-import-origin" value={currentImportOrigin} options={originOptions} onChange={setImportOrigin} /></Form.Item>
            <Form.Item label={t('security.file')} htmlFor="security-spec-file">
              <input id="security-spec-file" key={fileVersion} type="file" accept=".json,application/json" disabled={!mutable} style={{ maxWidth: '100%' }} onChange={event => setFile(event.target.files?.[0])} />
            </Form.Item>
            <Button htmlType="submit" type="primary" disabled={!mutable || !file}>{t('security.importSpec')}</Button>
          </Form>
    </Modal>
  </Space>;
}

export function SecurityResults({ config, initialEndpoint }: { config: SecurityConfiguration; initialEndpoint?: string }) {
  const { t, i18n } = useTranslation();
  const { endpoints, rules, failed, reload } = useCatalog(config);
  const [endpointId, setEndpointId] = useState(initialEndpoint);
  const [results, setResults] = useState<SecurityAnalysisResult[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { projectId, environmentId } = config;
  useEffect(() => {
    let active = true;
    setLoadError(false); setResults(null);
    void getSecurityResults(projectId, environmentId, endpointId).then(value => { if (active) setResults(value); }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [projectId, environmentId, endpointId, attempt]);
  const endpointById = new Map((endpoints ?? []).map(endpoint => [endpoint.id, endpoint]));
  const ruleById = new Map(rules.map(rule => [rule.id, localizeSecurityRule(rule, t)]));
  if (failed || loadError) return <ErrorState title={t('security.resultsLoadFailed')} retryLabel={t('common.tryAgain')} onRetry={() => { reload(); setAttempt(value => value + 1); }} />;
  if (!endpoints || !results) return <LoadingState rows={4} label={t('common.loading')} />;
  return <SectionCard title={t('security.results')} description={t('security.resultsHint')} extra={<Button onClick={() => setAttempt(value => value + 1)}>{t('security.refresh')}</Button>}>
    <Space orientation="vertical" size={16} style={{ display: 'flex' }}>
      <Select showSearch allowClear value={endpointId} onChange={setEndpointId} optionFilterProp="label" placeholder={t('security.filterEndpoint')} aria-label={t('security.filterEndpoint')} style={{ width: '100%' }} options={endpoints.map(endpoint => ({ value: endpoint.id, label: endpointLabel(endpoint) }))} />
      <Table<SecurityAnalysisResult> rowKey="id" dataSource={results} size="small" pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 860 }} columns={[
        { title: t('security.endpoint'), render: (_, result) => endpointById.has(result.endpointId) ? endpointLabel(endpointById.get(result.endpointId)!) : '—' },
        { title: t('security.rule'), render: (_, result) => <Space orientation="vertical" size={2}><Typography.Text strong>{ruleById.get(result.ruleId)?.title ?? result.ruleId}</Typography.Text><Typography.Text type="secondary">{t(`security.category.${result.category}`)}</Typography.Text>{(ruleById.get(result.ruleId)?.owasp ?? []).filter(code => /^A\d{2}:2025$/.test(code)).map(code => <Tag key={code}>{code}</Tag>)}</Space> },
        { title: t('security.resultStatus'), render: (_, result) => <Tag color={statusColors[result.status]}>{result.status}</Tag> },
        { title: t('security.evidence'), render: (_, result) => { const evidence = safeEvidence(result.evidence); return <Space orientation="vertical" size={2}>{evidence.code ? <><Typography.Text>{t(`security.evidenceCode.${evidence.code}`)}</Typography.Text><Typography.Text type="secondary" code>{evidence.code}</Typography.Text></> : '—'}{evidence.values.map(([key, value]) => <Typography.Text key={key} type="secondary">{t(`security.evidence.${key}`)}: {value}</Typography.Text>)}</Space>; } },
        { title: t('security.remediation'), render: (_, result) => ruleById.get(result.ruleId)?.remediation ?? '—' },
        { title: t('security.history'), render: (_, result) => <Space orientation="vertical" size={2}>{readableDate(result.createdAt, i18n.language)}{result.runId && <Link to={`/runs/${encodeURIComponent(result.runId)}`}>{t('common.viewResult')}</Link>}</Space> }
      ]} />
    </Space>
  </SectionCard>;
}
