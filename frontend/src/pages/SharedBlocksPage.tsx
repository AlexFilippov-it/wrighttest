import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Drawer, Empty, Input, List, Modal, Popconfirm, Select, Space, Tag, Typography, message } from 'antd';
import { CopyOutlined, EditOutlined, HistoryOutlined, PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { createSharedBlock, deleteSharedBlock, getDatabaseConnections, getSharedBlock, getSharedBlockUsages, getSharedBlocks, restoreSharedBlockVersion, updateSharedBlock, type SharedBlock, type SharedBlockDetail, type SharedBlockUsage } from '../api/client';
import type { Step } from '../types';
import type { DatabaseConnection } from '../types';
import StepEditor from '../components/StepEditor';
import SharedBlockUsageLink from '../components/SharedBlockUsageLink';
import { useProjectShell } from '../shell/ProjectShellContext';

const { Title, Text } = Typography;

export default function SharedBlocksPage() {
  const { t } = useTranslation();
  const { projectId = '' } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { project } = useProjectShell();
  const navigate = useNavigate();
  const editable = project.currentUserRole === 'OWNER' || project.currentUserRole === 'EDITOR';
  const [blocks, setBlocks] = useState<SharedBlock[]>([]);
  const [connections, setConnections] = useState<DatabaseConnection[]>([]);
  const [active, setActive] = useState<SharedBlock | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<Step[]>([{ action: 'goto', value: '' }]);
  const [usage, setUsage] = useState<SharedBlockUsage | null>(null);
  const [usageBlock, setUsageBlock] = useState<SharedBlock | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'updated' | 'usage'>('name');
  const [historyBlock, setHistoryBlock] = useState<SharedBlock | null>(null);
  const [history, setHistory] = useState<SharedBlockDetail | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [blocksLoaded, setBlocksLoaded] = useState(false);

  const load = async () => {
    setBlocks(await getSharedBlocks(projectId));
    setBlocksLoaded(true);
  };
  useEffect(() => {
    void load().catch(() => message.error(t('sharedBlocks.loadFailed')));
    void getDatabaseConnections(projectId).then(setConnections).catch(() => setConnections([]));
  }, [projectId]);
  const visibleChecks = useMemo(() => usage?.checks.filter((check) => check.name.toLowerCase().includes(search.toLowerCase())) ?? [], [usage, search]);
  const visibleBlocks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return blocks
      .filter((block) => !query || `${block.name} ${block.description}`.toLocaleLowerCase().includes(query))
      .sort((a, b) => sortBy === 'usage'
        ? b.usageCount - a.usageCount || a.name.localeCompare(b.name)
        : sortBy === 'updated'
          ? Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.name.localeCompare(b.name)
          : a.name.localeCompare(b.name));
  }, [blocks, search, sortBy]);

  const showUsage = async (block: SharedBlock) => {
    setUsageBlock(block); setSearch(''); setUsage(null);
    try { setUsage(await getSharedBlockUsages(block.id)); }
    catch { message.error(t('sharedBlocks.loadFailed')); }
  };
  const startCreate = () => { setActive(null); setName(''); setDescription(''); setSteps([{ action: 'goto', value: '' }]); setEditorOpen(true); };
  const startEdit = (block: SharedBlock) => { setActive(block); setName(block.name); setDescription(block.description); setSteps(block.steps); setEditorOpen(true); };
  const duplicate = (block: SharedBlock) => {
    setActive(null);
    setName(`${block.name} ${t('sharedBlocks.copySuffix')}`);
    setDescription(block.description);
    setSteps(block.steps.map((step) => ({ ...step })));
    setEditorOpen(true);
  };
  const openHistory = async (block: SharedBlock) => {
    setHistoryBlock(block); setHistory(null); setHistoryLoading(true);
    try { setHistory(await getSharedBlock(block.id)); }
    catch { message.error(t('sharedBlocks.loadFailed')); }
    finally { setHistoryLoading(false); }
  };
  const restoreVersion = async (versionId: string) => {
    if (!historyBlock) return;
    try {
      await restoreSharedBlockVersion(historyBlock.id, versionId);
      const updatedBlocks = await getSharedBlocks(projectId);
      setBlocks(updatedBlocks);
      const restored = updatedBlocks.find((block) => block.id === historyBlock.id);
      if (restored && active?.id === restored.id) startEdit(restored);
      setHistoryBlock(restored ?? null);
      setHistory(restored ? await getSharedBlock(restored.id) : null);
      message.success(t('sharedBlocks.versionRestored'));
    } catch { message.error(t('sharedBlocks.restoreFailed')); }
  };
  useEffect(() => {
    if (!blocksLoaded) return;
    const requestedId = searchParams.get('edit');
    const requestedBlock = requestedId ? blocks.find((block) => block.id === requestedId) : undefined;
    if (!requestedBlock) return;
    startEdit(requestedBlock);
    setSearchParams({}, { replace: true });
  }, [blocksLoaded, blocks, searchParams, setSearchParams]);
  const save = async () => {
    try {
      if (active) await updateSharedBlock(active.id, { name, description, steps });
      else await createSharedBlock(projectId, { name, description, steps });
      setEditorOpen(false); await load(); message.success(t('sharedBlocks.saved'));
    } catch (error) {
      const detail = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
      message.error(detail || t('sharedBlocks.saveFailed'));
    }
  };

  return <Space direction="vertical" size="large" style={{ width: '100%' }}>
    <header className="wt-page-header">
      <div><Title level={2}>{t('sharedBlocks.title')}</Title><Text type="secondary">{t('sharedBlocks.description')}</Text></div>
      {editable ? <Button type="primary" icon={<PlusOutlined />} onClick={startCreate}>{t('sharedBlocks.create')}</Button> : null}
    </header>
    {blocks.length > 0 ? <Space wrap style={{ width: '100%' }}>
      <Input.Search value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('sharedBlocks.searchBlocks')} allowClear style={{ width: 320, maxWidth: '100%' }} />
      <Select value={sortBy} onChange={setSortBy} aria-label={t('sharedBlocks.sort')} style={{ width: 190 }} options={[
        { value: 'name', label: t('sharedBlocks.sortName') },
        { value: 'updated', label: t('sharedBlocks.sortUpdated') },
        { value: 'usage', label: t('sharedBlocks.sortUsage') }
      ]} />
    </Space> : null}
    {blocks.length === 0 ? <Card><Empty description={t('sharedBlocks.empty')} /></Card> : visibleBlocks.length === 0 ? <Card><Empty description={t('sharedBlocks.noSearchResults')} /></Card> : <List
      grid={{ gutter: 16, xs: 1, sm: 1, md: 2, lg: 2, xl: 3 }}
      dataSource={visibleBlocks}
      renderItem={(block) => <List.Item><Card title={block.name} style={{ width: '100%' }} extra={<Tag>{t('sharedBlocks.version', { version: block.version })}</Tag>}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Text type="secondary">{block.description || t('sharedBlocks.noDescription')}</Text>
          <Text>{t('sharedBlocks.stepCount', { count: block.steps.length })}</Text>
          <SharedBlockUsageLink block={block} />
          {editable ? <Space wrap>
            <Button icon={<EditOutlined />} onClick={() => startEdit(block)}>{t('common.edit')}</Button>
            <Button icon={<CopyOutlined />} onClick={() => duplicate(block)}>{t('sharedBlocks.duplicate')}</Button>
            <Button icon={<HistoryOutlined />} onClick={() => void openHistory(block)}>{t('sharedBlocks.versionHistory')}</Button>
            <Popconfirm title={t('sharedBlocks.deleteConfirm')} description={block.usageCount ? t('sharedBlocks.deleteBlocked', { count: block.usageCount }) : undefined} disabled={block.usageCount > 0} onConfirm={async () => { await deleteSharedBlock(block.id); await load(); }}>
              <Button danger icon={<DeleteOutlined />} disabled={block.usageCount > 0}>{t('common.delete')}</Button>
            </Popconfirm>
          </Space> : null}
        </Space>
      </Card></List.Item>}
    />}
    <Modal title={active ? t('sharedBlocks.edit') : t('sharedBlocks.create')} open={editorOpen} onCancel={() => setEditorOpen(false)} onOk={() => void save()} okText={t('common.save')} width={1000} destroyOnHidden>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        {active?.usageCount ? <Alert type="info" showIcon message={t('sharedBlocks.impact', { count: active.usageCount })} action={<Button type="link" onClick={() => void showUsage(active)}>{t('sharedBlocks.viewAffected')}</Button>} /> : null}
        <Input aria-label={t('sharedBlocks.name')} value={name} onChange={(event) => setName(event.target.value)} placeholder={t('sharedBlocks.name')} maxLength={120} />
        <Input.TextArea aria-label={t('sharedBlocks.descriptionLabel')} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t('sharedBlocks.descriptionLabel')} maxLength={500} />
        <div style={{ maxHeight: '52vh', overflowY: 'auto', minHeight: 160, paddingRight: 4 }}>
          <StepEditor steps={steps} onChange={setSteps} projectId={projectId} databaseConnections={connections} />
        </div>
      </Space>
    </Modal>
    <Modal title={historyBlock ? t('sharedBlocks.versionHistoryTitle', { name: historyBlock.name }) : t('sharedBlocks.versionHistory')} open={Boolean(historyBlock)} onCancel={() => { setHistoryBlock(null); setHistory(null); }} footer={<Button onClick={() => { setHistoryBlock(null); setHistory(null); }}>{t('common.close')}</Button>}>
      <List loading={historyLoading} dataSource={history?.versions ?? []} locale={{ emptyText: t('sharedBlocks.noVersions') }} renderItem={(version) => <List.Item actions={editable && version.version !== history?.version ? [<Popconfirm key="restore" title={t('sharedBlocks.restoreConfirm')} onConfirm={() => restoreVersion(version.id)}><Button type="link">{t('sharedBlocks.restore')}</Button></Popconfirm>] : undefined}>
        <List.Item.Meta title={<Space>{t('sharedBlocks.version', { version: version.version })}{version.version === history?.version ? <Tag color="blue">{t('sharedBlocks.currentVersion')}</Tag> : null}</Space>} description={<>{version.name} · {new Date(version.createdAt).toLocaleString()}</>} />
      </List.Item>} />
    </Modal>
    <Drawer title={usageBlock ? t('sharedBlocks.usedIn', { count: usage?.usageCount ?? usageBlock.usageCount }) : ''} open={Boolean(usageBlock)} onClose={() => setUsageBlock(null)} width={480}>
      <Input.Search value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('sharedBlocks.searchChecks')} allowClear style={{ marginBottom: 16 }} />
      {usage?.insertionCount !== undefined && usage.insertionCount > usage.usageCount ? <Text type="secondary">{t('sharedBlocks.insertions', { count: usage.insertionCount })}</Text> : null}
      <List dataSource={visibleChecks} locale={{ emptyText: t('sharedBlocks.noChecks') }} renderItem={(check) => <List.Item actions={[<Button key="open" type="link" onClick={() => navigate(`/tests/${check.id}/edit`)}>{t('sharedBlocks.openCheck')}</Button>]}>
        <List.Item.Meta title={<Link to={`/tests/${check.id}/edit`}>{check.name}</Link>} description={t('sharedBlocks.insertions', { count: check.insertions })} />
      </List.Item>} />
    </Drawer>
  </Space>;
}
