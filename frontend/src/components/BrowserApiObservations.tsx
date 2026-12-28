import {useEffect,useMemo,useState,type Key} from 'react';
import {Alert,Button,Card,Checkbox,Input,Space,Table,Tag,Typography} from 'antd';
import {useTranslation} from 'react-i18next';
import {useNavigate} from 'react-router-dom';
import {api} from '../api/client';
type Observation={
 id:string;endpointId:string;method:string;origin:string;path:string;resourceType:'xhr'|'fetch';originKind:'PRIMARY'|'SECONDARY'|'DEPENDENCY';
 stepIndex:number;status:number|null;contentType:string|null;requestContentType:string|null;observedAt:string;durationMs:number;hasQuery:boolean;queryNames:Array<{key:string;secret:boolean}>;queryUnsupported:boolean;bodyRequired:boolean;securityLinked:boolean;
};
type Data={state:'AVAILABLE'|'PARTIAL'|'UNAVAILABLE';observations:Observation[];expiresAt:string|null;environmentId:string|null;canCreate:boolean;canAnalyze:boolean};
export default function BrowserApiObservations({runId,projectId}:{runId:string;projectId:string}){
 const {t}=useTranslation();const navigate=useNavigate();
 const [data,setData]=useState<Data|null>(null),[filter,setFilter]=useState(''),[selected,setSelected]=useState<Key[]>([]);
 const [loading,setLoading]=useState(true),[preparing,setPreparing]=useState(false),[error,setError]=useState('');
 const [analyzing,setAnalyzing]=useState(false),[categories,setCategories]=useState<string[]>([]),[counts,setCounts]=useState<Record<'PASS'|'FAIL'|'NOT_TESTED'|'N/A',number>|null>(null);
 const stateText=data?.state==='AVAILABLE'?t('browserObservations.available'):data?.state==='PARTIAL'?t('browserObservations.partial'):t('browserObservations.unavailable');
 const errorText=error==='browserObservations.loadFailed'?t('browserObservations.loadFailed'):error==='browserObservations.previewFailed'?t('browserObservations.previewFailed'):t('browserObservations.analysisFailed');
 const categoriesOptions=[{value:'headers',label:t('security.category.headers')},{value:'cors',label:t('security.category.cors')},{value:'https',label:t('security.category.https')},{value:'cookies',label:t('security.category.cookies')},{value:'authorization',label:t('security.category.authorization')},{value:'contract',label:t('security.category.contract')}];
 const linkedSelection=selected.length>0&&selected.every(id=>data?.observations.find(row=>row.id===id)?.securityLinked);
 useEffect(()=>{let active=true;setLoading(true);setError('');setData(null);setSelected([]);setCounts(null);setCategories([]);
   api.get<Data>(`/runs/${encodeURIComponent(runId)}/api-observations`).then(r=>{if(active)setData(r.data)}).catch(()=>{if(active)setError('browserObservations.loadFailed')}).finally(()=>{if(active)setLoading(false)});
   return()=>{active=false};
 },[runId]);
 const repeatCounts=useMemo(()=>{const result=new Map<string,number>();for(const row of data?.observations??[])result.set(row.endpointId,(result.get(row.endpointId)??0)+1);return result},[data]);
 const rows=useMemo(()=>{const q=filter.trim().toLowerCase();return (data?.observations??[]).filter(row=>[row.method,row.origin,row.path,String(row.status??'')].some(s=>s.toLowerCase().includes(q))).slice().sort((a,b)=>a.endpointId.localeCompare(b.endpointId)||Number(a.id.slice(4))-Number(b.id.slice(4)))},[data,filter]);
 const prepare=async()=>{if(!data?.canCreate||!selected.length||selected.length>20)return;setPreparing(true);setError('');
   try{const response=await api.post<{id:string}>(`/runs/${encodeURIComponent(runId)}/api-observations/preview`,{observationIds:selected});navigate(`/projects/${encodeURIComponent(projectId)}/api-import?previewId=${encodeURIComponent(response.data.id)}`)}
   catch{setError('browserObservations.previewFailed')}finally{setPreparing(false)}
 };
 const analyze=async()=>{if(!data?.canAnalyze||!linkedSelection||!categories.length||selected.length>20)return;setAnalyzing(true);setError('');setCounts(null);
  try{const response=await api.post<{counts:Record<'PASS'|'FAIL'|'NOT_TESTED'|'N/A',number>}>(`/runs/${encodeURIComponent(runId)}/api-observations/analyze`,{observationIds:selected,categories});setCounts(response.data.counts)}
  catch{setError('browserObservations.analysisFailed')}finally{setAnalyzing(false)}
 };
 return <Card title={t('browserObservations.title')} loading={loading} style={{borderRadius:16}}>
  <Space direction="vertical" size={12} style={{width:'100%'}}>
   <Typography.Text type="secondary">{t('browserObservations.description')}</Typography.Text>
   {error&&<Alert type="error" showIcon message={errorText}/>}
   {data&&<Alert showIcon type={data.state==='AVAILABLE'?'success':data.state==='PARTIAL'?'warning':'info'} message={stateText}/>}
   {!!data?.observations.length&&<>
    <Typography.Text type="secondary">{t('browserObservations.evidenceOnly')}</Typography.Text>
    {data.expiresAt&&<Typography.Text type="secondary">{t('browserObservations.retention',{date:new Date(data.expiresAt).toLocaleString()})}</Typography.Text>}
    <Space wrap style={{width:'100%',justifyContent:'space-between'}}>
     <Input allowClear value={filter} onChange={e=>setFilter(e.target.value)} placeholder={t('browserObservations.filter')} style={{minWidth:240}} />
     {data.canCreate&&<Button type="primary" loading={preparing} disabled={!selected.length||selected.length>20} onClick={()=>void prepare()}>{t('browserObservations.prepare')} ({selected.length})</Button>}
    </Space>
    <Table<Observation> rowKey="id" size="small" scroll={{x:940}} dataSource={rows} pagination={{pageSize:10}} locale={{emptyText:t('browserObservations.none')}}
     rowSelection={data.canCreate||data.canAnalyze?{selectedRowKeys:selected,preserveSelectedRowKeys:true,onChange:keys=>setSelected(keys)}:undefined}
     columns={[
      {title:t('browserObservations.method'),dataIndex:'method',render:value=><Tag color={value==='POST'?'orange':'blue'}>{value}</Tag>},
      {title:t('browserObservations.path')+' / '+t('browserObservations.origin'),render:(_,row)=><Space direction="vertical" size={0}><Typography.Text code>{row.path}</Typography.Text><Typography.Text type="secondary" style={{wordBreak:'break-all'}}>{row.origin}</Typography.Text>{<Tag>{row.originKind==='DEPENDENCY'?t('browserObservations.dependency'):row.originKind==='SECONDARY'?t('browserObservations.secondary'):t('browserObservations.primary')}</Tag>}{row.securityLinked&&<Tag color="green">{t('browserObservations.securityLinked')}</Tag>}{row.hasQuery&&<Tag color="warning">{t('browserObservations.queryMissing')}{row.queryNames.length?' ('+row.queryNames.map(field=>field.key).join(', ')+')':''}</Tag>}{row.queryUnsupported&&<Tag color="error">{t('browserObservations.queryUnsupported')}</Tag>}{row.bodyRequired&&<Tag>{t('browserObservations.bodyMissing')}</Tag>}</Space>},
      {title:t('browserObservations.status'),dataIndex:'status',render:value=>value??t('browserObservations.unknown')},
      {title:t('browserObservations.contentType'),dataIndex:'contentType',render:value=>value??t('browserObservations.unknown')},
      {title:t('browserObservations.requestKind'),dataIndex:'resourceType'},
      {title:t('browserObservations.step'),dataIndex:'stepIndex'},
      {title:t('browserObservations.duration'),dataIndex:'durationMs',render:value=>value+' ms'},
      {title:t('common.started'),dataIndex:'observedAt',render:value=>new Date(value).toLocaleString()},
      {title:t('browserObservations.repeats'),render:(_,row)=>repeatCounts.get(row.endpointId)??1}
     ]}/>
    {data.canAnalyze&&<Space direction="vertical" style={{width:'100%'}}>
      <Typography.Text type="secondary">{t('browserObservations.passiveHint')}</Typography.Text>
      <Checkbox.Group options={categoriesOptions} value={categories} onChange={values=>setCategories(values.map(String))}/>
      <Button loading={analyzing} disabled={!linkedSelection||!categories.length||selected.length>20} onClick={()=>void analyze()}>{t('security.analyze')}</Button>
      {counts&&<Alert type="success" showIcon message={t('security.analysisSaved')} description={<Space wrap><Tag color="success">{t('common.passed')}: {counts.PASS}</Tag><Tag color="error">{t('common.failed')}: {counts.FAIL}</Tag><Tag>{t('connections.status.NEVER')}: {counts.NOT_TESTED}</Tag><Tag>N/A: {counts['N/A']}</Tag></Space>}/>}
    </Space>}
   </>}
  </Space>
 </Card>
}
