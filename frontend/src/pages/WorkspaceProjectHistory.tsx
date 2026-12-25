import { useEffect,useState } from 'react';
import { Alert,Button,Pagination,Space,Spin,Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { getProjectDialogueHistory,type ProjectHistoryPage,type ProjectHistoryQuery } from '../api/client';
import { StatusBadge } from '../design-system';
import { WorkspaceRunDetails } from './WorkspaceCheckRuns';

export default function WorkspaceProjectHistory({projectId,turnId,query,latest}:{projectId:string;turnId:string;query:ProjectHistoryQuery;latest:boolean}){
 const {t}=useTranslation();const [expanded,setExpanded]=useState(latest);
 useEffect(()=>setExpanded(latest),[latest]);
 return <details className="wt-workspace-plan" open={expanded} onToggle={event=>setExpanded(event.currentTarget.open)}>
  <summary>{t('aiWorkspace.checkRuns.history')}</summary>
  {expanded&&<HistoryPage projectId={projectId} turnId={turnId} query={query}/>}
 </details>;
}
function HistoryPage({projectId,turnId,query}:{projectId:string;turnId:string;query:ProjectHistoryQuery}){
 const {t,i18n}=useTranslation();
 const [page,setPage]=useState(1),[data,setData]=useState<ProjectHistoryPage>(),[error,setError]=useState(false),[selected,setSelected]=useState<string>(),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
   let active=true;setData(undefined);setError(false);setSelected(undefined);
   void getProjectDialogueHistory(projectId,turnId,page).then(d=>{
     if(!active)return;
     if(d.checkId!==query.checkId||d.page!==page)throw Error('Wrong history');
     setData(d);
   }).catch(()=>{if(active)setError(true)});
   return()=>{active=false};
 },[projectId,turnId,page,refresh,query.checkId]);
 return <div className="wt-workspace-plan" aria-label={t('aiWorkspace.checkRuns.history')}>
   <Space orientation="vertical" size={6} style={{display:'flex',width:'100%'}}>
     <Typography.Text strong>{t('aiWorkspace.checkRuns.history')}{data?' · '+data.checkName:''}</Typography.Text>
     <Typography.Text type="secondary">{t('aiWorkspace.checkRuns.historyRange',{from:query.from??'…',through:query.through??'…',zone:query.timeZone})} · {({NEWEST:t('aiWorkspace.checkRuns.sort.NEWEST'),OLDEST:t('aiWorkspace.checkRuns.sort.OLDEST'),FASTEST:t('aiWorkspace.checkRuns.sort.FASTEST'),SLOWEST:t('aiWorkspace.checkRuns.sort.SLOWEST')})[query.sort]}{query.status!=='ALL'?' · '+query.status:''}</Typography.Text>
     {error&&<Alert type="error" message={t('aiWorkspace.loadFailed')} action={<Button onClick={()=>setRefresh(n=>n+1)}>{t('aiWorkspace.checkRuns.refresh')}</Button>}/>}
     {!data&&!error&&<Spin size="small"/>}
     {data&&<>
       <Typography.Text>{t('aiWorkspace.checkRuns.historyCount',{shown:data.total,matched:data.matched})}</Typography.Text>
       {!data.rows.length&&<Typography.Text type="secondary">{t('aiWorkspace.checkRuns.empty')}</Typography.Text>}
       {!!data.rows.length&&<div className="wt-workspace-run-history">{data.rows.map(run=><Button block key={run.id} type={selected===run.id?'default':'text'} style={{textAlign:'start',height:'auto',whiteSpace:'normal'}} onClick={()=>setSelected(run.id)}>
        <Space wrap><StatusBadge status={run.status} label={run.status}/><span>{new Date(run.startedAt).toLocaleString(i18n.language,{timeZone:query.timeZone})}</span>{run.durationMs!=null&&<span>{t('aiWorkspace.checkRuns.duration',{ms:run.durationMs})}</span>}</Space></Button>)}</div>}
       {data.total>data.pageSize&&<Pagination current={page} pageSize={data.pageSize} total={data.total} showSizeChanger={false} size="small" onChange={setPage}/>}
       {selected&&<WorkspaceRunDetails key={selected} projectId={projectId} checkId={query.checkId} runId={selected}/>}
     </>}
   </Space>
 </div>;
}
