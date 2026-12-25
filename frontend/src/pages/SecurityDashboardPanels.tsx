import { useEffect, useState } from 'react';
import { Alert, Button, Col, Descriptions, Drawer, Input, Modal, Row, Select, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { localizeSecurityRule } from '../utils/security-rule-localization';
import { getSecurityEndpoints, getSecurityFindings, getSecurityOverview, getSecurityRules, updateSecurityFinding } from '../api/client';
import { EmptyState, ErrorState, LoadingState, SectionCard } from '../design-system';
import { configurationStatus, type SecurityConfiguration } from '../utils/security-configuration';
import { FINDING_REASON_FOR_STATUS, FINDING_STATUSES, SECURITY_CATEGORIES, groupFindingRows, safeEvidence, type FindingSeverity, type FindingStatus, type SecurityAnalysisResult, type SecurityCategory, type SecurityEndpoint, type SecurityFinding, type SecurityOverview, type SecurityRule } from '../utils/security-catalog';

const statusColors = { PASS: 'success', FAIL: 'error', NOT_TESTED: 'default', 'N/A': 'default' } as const;
const findingColors = { DETECTED: 'gold', CONFIRMED: 'error', RESOLVED: 'success', FALSE_POSITIVE: 'default', RISK_ACCEPTED: 'blue' } as const;
const readableDate = (date: string | null | undefined, locale?: string) => date ? new Date(date).toLocaleString(locale) : '—';
const endpointLabel = (endpoint: Pick<SecurityEndpoint, 'method' | 'origin' | 'path'>) => `${endpoint.method} ${endpoint.origin}${endpoint.path}`;
const resultStatuses = ['PASS', 'FAIL', 'NOT_TESTED', 'N/A'] as const;
const severities = ['LOW', 'MEDIUM'] as const;

function Evidence({ result }: { result: SecurityAnalysisResult | null }) {
  const { t, i18n } = useTranslation();
  if (!result) return <Typography.Text type="secondary">—</Typography.Text>;
  const evidence = safeEvidence(result.evidence);
  return <Space orientation="vertical" size={2}>
    <Tag color={statusColors[result.status]}>{result.status}</Tag>
    {evidence.code && <><Typography.Text>{t(`security.evidenceCode.${evidence.code}`)}</Typography.Text><Typography.Text code type="secondary">{evidence.code}</Typography.Text></>}
    {evidence.values.map(([key, value]) => <Typography.Text key={key} type="secondary">{t(`security.evidence.${key}`)}: {value}</Typography.Text>)}
  </Space>;
}

export function SecurityOverviewPanel({ config, onResults }: { config: SecurityConfiguration; onResults: (endpointId?: string) => void }) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [endpoints, setEndpoints] = useState<SecurityEndpoint[]>([]);
  const [rules, setRules] = useState<SecurityRule[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { projectId, environmentId } = config;
  useEffect(() => {
    let active = true;
    setFailed(false);
    void Promise.all([getSecurityOverview(projectId, environmentId), getSecurityEndpoints(projectId, environmentId), getSecurityRules(projectId, environmentId)]).then(([overview, list, catalog]) => {
      if (active) { setData(overview); setEndpoints(list); setRules(catalog); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [projectId, environmentId, attempt]);
  if (failed) return <ErrorState title={t('security.overviewLoadFailed')} retryLabel={t('common.tryAgain')} onRetry={() => setAttempt(n => n + 1)} />;
  if (!data) return <LoadingState rows={4} label={t('common.loading')} />;
  const endpointById = new Map(endpoints.map(endpoint => [endpoint.id, endpoint]));
  const ruleById = new Map(rules.map(rule => [rule.id, localizeSecurityRule(rule, t)]));
  const visibleTrendBars = data.trend.reduce((sum, day) => sum + Number(day.detected > 0) + Number(day.resolved > 0) + Number(day.reopened > 0), 0);
  const hasTrend = visibleTrendBars > 0;
  const sparseTrend = visibleTrendBars <= 8;
  const openCount = severities.reduce((sum, severity) => sum + data.openBySeverity[severity], 0);
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
    <SectionCard title={t('security.overviewMetrics')} extra={<Button onClick={() => setAttempt(n => n + 1)}>{t('security.refresh')}</Button>}>
      <Row gutter={[24, 16]} align="top">
        <Col xs={24} sm={8}><Statistic title={t('security.metric.endpointCount')} value={data.endpointCount} /><Typography.Text type="secondary">{t('security.metric.checkedEndpoints')}: {data.checkedEndpoints} · {t('security.metric.uncheckedEndpoints')}: {data.uncheckedEndpoints}</Typography.Text><br/><Typography.Text type="secondary">{t('security.overviewMetricsHint')}</Typography.Text></Col>
        <Col xs={24} sm={8}><Statistic title={t('security.coverageEvaluated')} value={`${data.ruleCoverage.evaluated} / ${data.ruleCoverage.total}`} /><Typography.Text type="secondary">{t('security.coverageNotEvaluated')}: {data.notEvaluatedPairs ?? Math.max(0, data.ruleCoverage.total - data.ruleCoverage.evaluated)}</Typography.Text></Col>
        <Col xs={24} sm={8}><Statistic title={t('security.openFindings')} value={openCount} /><Space size={4} wrap>{severities.map(severity => <Tag key={severity} color={severity === 'MEDIUM' ? 'gold' : 'default'}>{t(`security.severity.${severity}`)}: {data.openBySeverity[severity]}</Tag>)}</Space></Col>
      </Row>
      {!data.endpointCount && <Alert showIcon type="info" message={t('security.noEndpointsOverview')} style={{ marginTop: 16 }} />}
    </SectionCard>
    <Row gutter={[12, 12]}>
      <Col xs={24} lg={12}><SectionCard title={t('security.latestOutcomes')} description={`${t('security.latestOutcomesHint')} ${t('security.coverageTested')}: ${data.ruleCoverage.applicableTested}.`}>
        <Row gutter={[12, 12]}>{resultStatuses.map(status => <Col key={status} xs={12} sm={6}><Statistic title={<Tag color={statusColors[status]}>{status}</Tag>} value={data.results[status]} /></Col>)}</Row>
      </SectionCard></Col>
      <Col xs={24} lg={12}><SectionCard title={t('security.findingStatusSummary')} description={t('security.openFindingsHint')}>
        <Space wrap>{FINDING_STATUSES.map(status => <Tag color={findingColors[status]} key={status}>{t(`security.findingStatus.${status}`)}: {data.findingStatuses[status]}</Tag>)}</Space>
      </SectionCard></Col>
    </Row>
    <SectionCard title={t('security.trend')} description={t('security.trendHint')}>
      {!hasTrend ? <EmptyState title={t('security.noTrend')} /> : <div role="img" aria-label={t('security.trend')} style={{ width: '100%', minWidth: 0, height: 210 }}><ResponsiveContainer width="100%" height="100%" minWidth={0}><BarChart data={data.trend} margin={{ left: 0, right: 12, top: 16 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" tickFormatter={date => String(date).slice(5)} minTickGap={20} /><YAxis allowDecimals={false} width={34} /><Tooltip /><Legend /><Bar dataKey="detected" fill="#d48806" name={t('security.trendDetected')} maxBarSize={16} isAnimationActive={false}>{sparseTrend && <LabelList dataKey="detected" position="top" formatter={value => Number(value) > 0 ? String(value) : ''} />}</Bar><Bar dataKey="resolved" fill="#389e0d" name={t('security.trendResolved')} maxBarSize={16} isAnimationActive={false}>{sparseTrend && <LabelList dataKey="resolved" position="top" formatter={value => Number(value) > 0 ? String(value) : ''} />}</Bar><Bar dataKey="reopened" fill="#cf1322" name={t('security.trendReopened')} maxBarSize={16} isAnimationActive={false}>{sparseTrend && <LabelList dataKey="reopened" position="top" formatter={value => Number(value) > 0 ? String(value) : ''} />}</Bar></BarChart></ResponsiveContainer></div>}
    </SectionCard>
    <SectionCard title={t('security.recentHistory')} extra={<Button onClick={() => onResults()}>{t('security.allResultHistory')}</Button>}>
      {!data.recentResults.length ? <EmptyState title={t('security.noResultHistory')} /> : <Table<SecurityAnalysisResult> size="small" rowKey="id" dataSource={data.recentResults} pagination={{ pageSize: 5 }} scroll={{ x: 700 }} columns={[
        { title: t('security.endpoint'), render: (_, result) => { const endpoint = result.endpoint ?? endpointById.get(result.endpointId); return endpoint ? <Button type="link" style={{ padding: 0, whiteSpace: 'normal', textAlign: 'left' }} onClick={() => onResults(result.endpointId)}>{endpointLabel(endpoint)}</Button> : '—'; } },
        { title: t('security.rule'), render: (_, result) => ruleById.get(result.ruleId)?.title ?? result.ruleId },
        { title: t('security.evidence'), render: (_, result) => <Space size={4} wrap><Tag color={statusColors[result.status]}>{result.status}</Tag>{safeEvidence(result.evidence).code ? t(`security.evidenceCode.${safeEvidence(result.evidence).code}`) : '—'}</Space> },
        { title: t('security.history'), render: (_, result) => <Space orientation="vertical">{readableDate(result.createdAt, i18n.language)}{result.runId && <Link to={`/runs/${encodeURIComponent(result.runId)}`}>{t('common.viewResult')}</Link>}</Space> }
      ]} />}
    </SectionCard>
  </Space>;
}

function transitionOptions(finding: SecurityFinding): FindingStatus[] {
  if (finding.status === 'RESOLVED') return ['DETECTED'];
  return FINDING_STATUSES.filter(status => status !== finding.status && (status !== 'RESOLVED' || finding.canResolve === true && finding.latestSuccessfulRecheck?.status === 'PASS'));
}

export function SecurityFindingsPanel({ config, canEdit, canManage, onResults, onReanalyze }: { config: SecurityConfiguration; canEdit: boolean; canManage: boolean; onResults: (endpointId?: string) => void; onReanalyze: (endpointId: string, category: SecurityCategory) => void }) {
  const { t, i18n } = useTranslation();
  const [findings, setFindings] = useState<SecurityFinding[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [rules, setRules] = useState<SecurityRule[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [severity, setSeverity] = useState<FindingSeverity>();
  const [status, setStatus] = useState<FindingStatus>();
  const [category, setCategory] = useState<SecurityCategory>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [ruleFilter, setRuleFilter] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); setSelectedId(undefined); }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [nextStatus, setNextStatus] = useState<FindingStatus>();
  const [saving, setSaving] = useState(false);
  const { projectId, environmentId } = config;
  useEffect(() => {
    let active = true;
    setFailed(false); setLoading(true);
    void Promise.all([getSecurityFindings(projectId, environmentId, { severity, status, category, q: query || undefined, ruleId: ruleFilter, offset: (page - 1) * 100, limit: 100 }), getSecurityRules(projectId, environmentId)]).then(([data, catalog]) => {
      if (active) { setFindings(data.items); setTotal(data.total); setRules(catalog); }
    }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, environmentId, attempt, page, severity, status, category, query, ruleFilter]);
  const selected = findings?.find(finding => finding.id === selectedId);
  const ruleById = new Map(rules.map(rule => [rule.id, localizeSecurityRule(rule, t)]));
  const selectedRule = selected && ruleById.get(selected.ruleId);
  const submit = () => {
    if (!selected || !canEdit || !nextStatus || !transitionOptions(selected).includes(nextStatus)) return;
    const reason = FINDING_REASON_FOR_STATUS[nextStatus];
    Modal.confirm({ title: t('security.confirmFindingChange'), content: t(`security.findingReason.${reason}`), okText: t('common.saveChanges'), cancelText: t('common.cancel'), onOk: async () => {
      setSaving(true);
      try {
        const updated = await updateSecurityFinding(projectId, environmentId, selected.id, nextStatus, reason);
        setFindings(current => current?.map(finding => finding.id === updated.id ? updated : finding) ?? null);
        setNextStatus(undefined); setAttempt(value => value + 1); message.success(t('security.findingSaved'));
      } catch { message.error(t('security.findingSaveFailed')); setAttempt(value => value + 1); }
      finally { setSaving(false); }
    } });
  };
  if (failed) return <ErrorState title={t('security.findingsLoadFailed')} retryLabel={t('common.tryAgain')} onRetry={() => setAttempt(n => n + 1)} />;
  if (!findings) return <LoadingState rows={4} label={t('common.loading')} />;
  const visible = groupFindingRows(findings);
  const filtered = Boolean(search || severity || status || category || ruleFilter);
  return <Space orientation="vertical" size={12} style={{ display: 'flex' }}>

    <SectionCard title={t('security.tabFindings')} description={t('security.findingDisclaimerHint')} extra={<Button onClick={() => setAttempt(n => n + 1)}>{t('security.refresh')}</Button>}>
      <Space orientation="vertical" size={16} style={{ display: 'flex' }}>
        <Row gutter={[8, 8]}>
          <Col xs={24} md={12} xl={8}><Input.Search allowClear maxLength={160} aria-label={t('security.searchFindings')} placeholder={t('security.searchFindings')} value={search} onChange={event => setSearch(event.target.value)} onSearch={value => { setQuery(value.trim()); setPage(1); setSelectedId(undefined); }} /></Col>
          <Col xs={12} md={6} xl={4}><Select allowClear aria-label={t('security.filterSeverity')} placeholder={t('security.filterSeverity')} value={severity} onChange={value => { setSeverity(value); setPage(1); setSelectedId(undefined); }} style={{ width: '100%' }} options={severities.map(value => ({ value, label: t(`security.severity.${value}`) }))} /></Col>
          <Col xs={12} md={6} xl={4}><Select allowClear aria-label={t('security.filterFindingStatus')} placeholder={t('security.filterFindingStatus')} value={status} onChange={value => { setStatus(value); setPage(1); setSelectedId(undefined); }} style={{ width: '100%' }} options={FINDING_STATUSES.map(value => ({ value, label: t(`security.findingStatus.${value}`) }))} /></Col>
          <Col xs={12} md={10} xl={4}><Select allowClear aria-label={t('security.filterCategory')} placeholder={t('security.filterCategory')} value={category} onChange={value => { setCategory(value); setRuleFilter(undefined); setPage(1); setSelectedId(undefined); }} style={{ width: '100%' }} options={SECURITY_CATEGORIES.map(value => ({ value, label: t(`security.category.${value}`) }))} /></Col>
          <Col xs={12} md={10} xl={4}><Select showSearch allowClear optionFilterProp="label" aria-label={t('security.rule')} placeholder={t('security.rule')} value={ruleFilter} onChange={value => { setRuleFilter(value); setPage(1); setSelectedId(undefined); }} style={{ width: '100%' }} options={rules.filter(rule => !category || rule.category === category).map(rule => ({ value: rule.id, label: localizeSecurityRule(rule, t).title }))} /></Col>
        </Row>
        <Space wrap><Typography.Text type="secondary">{t('security.findingsTotal', { total })} · {t('security.groupingHint')}</Typography.Text>{filtered && <Button size="small" onClick={() => { setSearch(''); setQuery(''); setSeverity(undefined); setStatus(undefined); setCategory(undefined); setRuleFilter(undefined); setPage(1); setSelectedId(undefined); }}>{t('security.resetFilters')}</Button>}</Space>
        {total > 30100 && <Alert showIcon type="info" message={t('security.findingsPageLimit')} />}
        {!visible.length && !loading && total === 0 ? <EmptyState title={t(filtered ? 'security.noFilteredFindings' : 'security.noFindings')} /> : <Table<typeof visible[number]> rowKey="id" dataSource={visible} loading={loading} pagination={{ current: page, pageSize: 100, total: Math.min(total, 30100), showSizeChanger: false, hideOnSinglePage: true, onChange: value => { setPage(value); setSelectedId(undefined); }, showTotal: undefined }} scroll={{ x: 820 }} size="small" columns={[
          { title: t('security.endpoint'), onCell: finding => ({ rowSpan: finding.groupSpan }), render: (_, finding) => <Space orientation="vertical" size={4}><Typography.Text strong style={{ overflowWrap: 'anywhere' }}>{finding.endpoint.method} {finding.endpoint.path}</Typography.Text><Typography.Text type="secondary">{finding.endpoint.origin}</Typography.Text><Tag>{t(`security.category.${finding.category}`)} · {finding.groupCount}</Tag></Space> },
          { title: t('security.rule'), render: (_, finding) => <Button type="link" style={{ padding: 0, whiteSpace: 'normal', textAlign: 'left' }} onClick={() => { setSelectedId(finding.id); setNextStatus(undefined); }}>{ruleById.get(finding.ruleId)?.title ?? finding.ruleId}</Button> },
          { title: t('security.severityLabel'), render: (_, finding) => <Tag color={finding.severity === 'MEDIUM' ? 'gold' : 'default'}>{t(`security.severity.${finding.severity}`)}</Tag> },
          { title: t('security.resultStatus'), render: (_, finding) => <Tag color={findingColors[finding.status]}>{t(`security.findingStatus.${finding.status}`)}</Tag> },
          { title: t('security.lastDetected'), render: (_, finding) => readableDate(finding.lastDetectedAt, i18n.language) },
          { title: t('security.occurrences'), dataIndex: 'occurrences' }
        ]} />}
      </Space>
    </SectionCard>
    <Drawer title={t('security.findingDetail')} open={Boolean(selected)} onClose={() => { setSelectedId(undefined); setNextStatus(undefined); }} width="min(100vw, 840px)" destroyOnHidden>
      {selected && <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
        <SectionCard title={selectedRule?.title ?? selected.ruleId} description={endpointLabel(selected.endpoint)}>
          <Space wrap><Tag color={findingColors[selected.status]}>{t(`security.findingStatus.${selected.status}`)}</Tag><Tag>{t(`security.severity.${selected.severity}`)}</Tag><Tag>{t(`security.category.${selected.category}`)}</Tag></Space>
          <Descriptions column={1} style={{ marginTop: 12 }} items={[
            { key: 'first', label: t('security.firstDetected'), children: readableDate(selected.firstDetectedAt, i18n.language) },
            { key: 'last', label: t('security.lastDetected'), children: readableDate(selected.lastDetectedAt, i18n.language) },
            { key: 'occurrences', label: t('security.occurrences'), children: selected.occurrences },
            { key: 'checks', label: t('security.relatedChecks'), children: selected.checks.length ? <Space wrap>{selected.checks.map(check => <Link key={check.id} to={`/tests/${encodeURIComponent(check.id)}/edit`}>{check.name}</Link>)}</Space> : '—' }
          ]} />
          {selectedRule?.description && <Typography.Paragraph>{selectedRule.description}</Typography.Paragraph>}
          {selectedRule?.remediation && <><Typography.Text strong>{t('security.remediation')}</Typography.Text><Typography.Paragraph>{selectedRule.remediation}</Typography.Paragraph></>}
          {(selectedRule?.owasp ?? []).filter(code => /^A\d{2}:2025$/.test(code)).map(code => <Tag key={code}>{code}</Tag>)}
        </SectionCard>
        <SectionCard title={t('security.latestEvidence')}><Typography.Text strong>{t('security.lastFailedEvidence')}</Typography.Text><div><Evidence result={selected.lastFailResult} /></div>{selected.lastFailResult?.runId && <div><Link to={`/runs/${encodeURIComponent(selected.lastFailResult.runId)}`}>{t('common.viewResult')}</Link></div>}<Typography.Paragraph type="secondary">{readableDate(selected.lastFailResult?.observedAt ?? selected.lastFailResult?.createdAt, i18n.language)}</Typography.Paragraph><Typography.Text strong>{t('security.latestResultEvidence')}</Typography.Text><div><Evidence result={selected.lastResult} /></div>{selected.lastResult?.runId && <div><Link to={`/runs/${encodeURIComponent(selected.lastResult.runId)}`}>{t('common.viewResult')}</Link></div>}<Typography.Paragraph type="secondary">{readableDate(selected.lastResult?.createdAt, i18n.language)}</Typography.Paragraph><Button onClick={() => { setSelectedId(undefined); onResults(selected.endpoint.id); }}>{t('security.allResultHistory')}</Button></SectionCard>
        <SectionCard title={t('security.successfulRecheck')} description={t('security.recheckHint')}>
          {selected.latestSuccessfulRecheck ? <Space orientation="vertical"><Evidence result={selected.latestSuccessfulRecheck} /><Typography.Text>{readableDate(selected.latestSuccessfulRecheck.observedAt ?? selected.latestSuccessfulRecheck.createdAt, i18n.language)}</Typography.Text>{selected.latestSuccessfulRecheck.runId && <Link to={`/runs/${encodeURIComponent(selected.latestSuccessfulRecheck.runId)}`}>{t('common.viewResult')}</Link>}</Space> : <Typography.Paragraph type="secondary">{t('security.noSuccessfulRecheck')}</Typography.Paragraph>}
          {canManage && configurationStatus(config, Date.now()) === 'configured' && config.origins.includes(selected.endpoint.origin) && <div style={{ marginTop: 12 }}><Button onClick={() => onReanalyze(selected.endpoint.id, selected.category)}>{t('security.reanalyze')}</Button></div>}
        </SectionCard>
        {canEdit ? <SectionCard title={t('security.changeFindingStatus')}>
          <Space orientation="vertical" size={12} style={{ display: 'flex' }}>
            <Select value={nextStatus} aria-label={t('security.changeFindingStatus')} placeholder={t('security.changeFindingStatus')} onChange={setNextStatus} style={{ width: '100%' }} options={transitionOptions(selected).map(value => ({ value, label: t(`security.findingStatus.${value}`) }))} />
            {nextStatus && <Typography.Text type="secondary">{t(`security.findingReason.${FINDING_REASON_FOR_STATUS[nextStatus]}`)}</Typography.Text>}
            <Button type="primary" disabled={!nextStatus || !transitionOptions(selected).includes(nextStatus)} loading={saving} onClick={submit}>{t('common.saveChanges')}</Button>
          </Space>
        </SectionCard> : <Alert showIcon type="info" message={t('security.findingOwnerOnly')} />}
        <SectionCard title={t('security.statusHistory')}>
          {selected.historyTotal > selected.history.length && <Alert type="info" showIcon message={t('security.historyLimited', { shown: selected.history.length, total: selected.historyTotal })} />}
          {!selected.history.length ? <EmptyState title={t('security.noStatusHistory')} /> : <Space orientation="vertical" style={{ display: 'flex' }}>{selected.history.map(event => <div key={event.id} style={{ paddingBlock: 8 }}><Space wrap><Typography.Text strong>{t(`security.findingEvent.${event.type}`, { defaultValue: t('security.historyEvent') })}</Typography.Text>{event.fromStatus && <Typography.Text type="secondary">{t(`security.findingStatus.${event.fromStatus}`)}</Typography.Text>}<Tag color={findingColors[event.toStatus]}>{t(`security.findingStatus.${event.toStatus}`)}</Tag><Typography.Text type="secondary">{readableDate(event.occurredAt ?? event.createdAt, i18n.language)}</Typography.Text></Space><div>{t(`security.findingReason.${event.reason}`, { defaultValue: t('security.historyEvent') })}</div></div>)}</Space>}
        </SectionCard>
      </Space>}
    </Drawer>
  </Space>;
}
