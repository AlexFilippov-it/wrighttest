import { useMemo, useState } from 'react';
import { Button, Drawer, Input, List, Typography } from 'antd';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getSharedBlockUsages, type SharedBlock } from '../api/client';

export default function SharedBlockUsageLink({ block }: { block: SharedBlock }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [checks, setChecks] = useState<Awaited<ReturnType<typeof getSharedBlockUsages>>['checks']>([]);
  const [currentCount, setCurrentCount] = useState(block.usageCount);
  const count = currentCount;
  const visible = useMemo(() => checks.filter((check) => check.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())), [checks, search]);

  const show = async () => {
    setOpen(true); setSearch(''); setLoading(true);
    try {
      const current = await getSharedBlockUsages(block.id);
      setChecks(current.checks);
      setCurrentCount(current.usageCount);
    }
    catch { setChecks([]); }
    finally { setLoading(false); }
  };

  return <>
    <Button type="link" size="small" onClick={() => void show()} style={{ paddingInline: 0, color: count ? undefined : 'var(--wt-color-text-muted, #64748b)' }}>
      {count ? t('sharedBlocks.usedIn', { count }) : t('sharedBlocks.notUsed')}
    </Button>
    <Drawer title={count ? t('sharedBlocks.usedIn', { count }) : t('sharedBlocks.notUsed')} open={open} onClose={() => setOpen(false)} width={440}>
      <Input.Search value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('sharedBlocks.searchChecks')} allowClear style={{ marginBottom: 16 }} />
      <List loading={loading} dataSource={visible} locale={{ emptyText: t('sharedBlocks.noChecks') }} renderItem={(check) => <List.Item actions={[<Button key="open" type="link" onClick={() => navigate(`/tests/${check.id}/edit`)}>{t('sharedBlocks.openCheck')}</Button>]}>
        <List.Item.Meta title={<Link to={`/tests/${check.id}/edit`}>{check.name}</Link>} description={t('sharedBlocks.insertions', { count: check.insertions })} />
      </List.Item>} />
      {count > 0 ? <Typography.Text type="secondary">{t('sharedBlocks.uniqueChecksNote', { unique: count })}</Typography.Text> : null}
    </Drawer>
  </>;
}
