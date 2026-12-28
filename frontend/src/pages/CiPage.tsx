
import {useEffect,useState} from 'react';
import githubTemplate from '../../../examples/ci/github-wrighttest.yml?raw';
import gitlabTemplate from '../../../examples/ci/gitlab-wrighttest.yml?raw';
import {Alert,Button,Card,Checkbox,Input,InputNumber,Modal,Radio,Select,Space,Table,Tag,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {api,getEnvironments,getSuites} from '../api/client';
import type {Environment,Suite} from '../types';
import PrivateExecutionPanel from './PrivateExecutionPanel';
import {PageHeader} from '../design-system';
import {useProjectShell} from '../shell/ProjectShellContext';
type Token={id:string;name:string;tokenPrefix:string;expiresAt?:string;revokedAt?:string;lastUsedAt?:string;scope:{kind:string;targetId:string;environmentId:string;sideEffects:string}};
type Run={executionId:string;runId:string;runUrl:string|null;verdict:string;status:string;createdAt:string;ciMetadata:{source?:string;commit?:string;ref?:string;provider?:string}};
export default function CiPage(){
 const {t}=useTranslation(),{project}=useProjectShell();
 const [suites,setSuites]=useState<Suite[]>([]);
 const [envs,setEnvs]=useState<Environment[]>([]),[environmentId,setEnvironment]=useState<string>(),[kind,setKind]=useState<'check'|'suite'>('suite'),[targetId,setTarget]=useState<string>(),[dataCaseIndex,setCase]=useState<number|undefined>();
 const [tokens,setTokens]=useState<Token[]>([]),[runs,setRuns]=useState<Run[]>([]),[name,setName]=useState(''),[days,setDays]=useState(30),[busy,setBusy]=useState(false),[error,setError]=useState(false),[secret,setSecret]=useState<string>(),[synthetic,setSynthetic]=useState(false),[confirmed,setConfirmed]=useState(false),[requests,setRequests]=useState('');
 const owner=project.currentUserRole==='OWNER',root='/projects/'+project.id;
 async function load(){
   try{const [environments,availableSuites,history,credentials]=await Promise.all([getEnvironments(project.id),getSuites(project.id),api.get<Run[]>(root+'/ci-executions').then(x=>x.data),owner?api.get<Token[]>(root+'/ci-tokens').then(x=>x.data):Promise.resolve([])]);
     setEnvs(environments);setSuites(availableSuites);setRuns(history);setTokens(credentials);setError(false);
   }catch{setError(true);}
 }
 useEffect(()=>{void load();return ()=>setSecret(undefined);},[project.id]);
 const selected=project.tests.find(c=>c.id===targetId);
 const selectedCases=kind==='check'&&Array.isArray(selected?.testData)?selected?.testData:undefined;
 const opts=kind==='suite'?suites:project.tests.filter(c=>!c.environmentId||c.environmentId===environmentId);
 async function create(){
   if(!owner||!name.trim()||!environmentId||!targetId)return;
   setBusy(true);
   try{
     const browserRequests=requests.trim()?requests.split('\n').map(line=>{const [method,...rest]=line.trim().split(/\s+/);return {method,url:rest.join(' ')};}):[];
     const {data}=await api.post<{token:string}>(root+'/ci-tokens',{projectId:project.id,environmentId,kind,targetId,name,expiresInDays:days,
       ...(dataCaseIndex!==undefined&&kind==='check'?{dataCaseIndex}:{}),sideEffects:synthetic?'SYNTHETIC_ISOLATED':'READ_ONLY',browserRequests:synthetic?browserRequests:[]});
     setSecret(data.token);setName('');setConfirmed(false);await load();
   }catch(e){message.error(t('ci.createFailed'));}
   finally{setBusy(false);}
 }
 function revoke(id:string){
   Modal.confirm({title:t('ci.revokeConfirm'),okButtonProps:{danger:true},onOk:async()=>{try{await api.delete(root+'/ci-tokens/'+id);await load();}catch{message.error(t('ci.createFailed'));}}});
 }
 const cli=environmentId&&targetId?`wrighttest run ${kind} --project ${project.id} --environment ${environmentId} --${kind} ${targetId}${kind==='check'&&dataCaseIndex!==undefined?' --case '+dataCaseIndex:''} --wait --report-dir ./wrighttest-results`:'';
 return <Space direction="vertical" size="large" style={{width:'100%'}}>
    <PageHeader title={t('ci.title')} description={t('ci.description')} />
    {error&&<Alert type="error" showIcon message={t('ci.loadFailed')} action={<Button onClick={()=>void load()}>{t('common.tryAgain')}</Button>}/>}
    <Card title={t('ci.configuration')}>
     <Space direction="vertical" size="middle" style={{width:'100%'}}>
      <Alert type="info" showIcon message={t('ci.scopeNotice')}/>
      <Typography.Text>{t('ci.environment')}</Typography.Text>
      <Select aria-label={t('ci.environment')} options={envs.map(x=>({value:x.id,label:x.name}))} value={environmentId} onChange={v=>{setEnvironment(v);setTarget(undefined);setCase(undefined);}} style={{width:'100%',maxWidth:500}}/>
      <Radio.Group value={kind} onChange={e=>{setKind(e.target.value);setTarget(undefined);setCase(undefined)}}><Radio.Button value="suite">{t('ci.suite')}</Radio.Button><Radio.Button value="check">{t('ci.check')}</Radio.Button></Radio.Group>
      <Select aria-label={t('ci.target')} disabled={!environmentId} options={opts.map(x=>({value:x.id,label:x.name}))} value={targetId} onChange={v=>{setTarget(v);setCase(undefined);}} style={{width:'100%',maxWidth:500}}/>
      {selectedCases&&selectedCases.length>0&&<Select aria-label={t('ci.dataCase')} value={dataCaseIndex} onChange={setCase} options={selectedCases.map((x,i)=>({value:i,label:x.name,disabled:!x.enabled}))} style={{width:'100%',maxWidth:500}}/>}
      {owner&&<>
       <Space wrap><Input aria-label={t('ci.name')} placeholder={t('ci.name')} value={name} onChange={e=>setName(e.target.value)} maxLength={80}/><label>{t('ci.days')} <InputNumber min={1} max={90} value={days} onChange={n=>setDays(n??30)}/></label></Space>
       <Checkbox checked={synthetic} onChange={e=>{setSynthetic(e.target.checked);setConfirmed(false);}}>{t('ci.synthetic')}</Checkbox>
       {synthetic&&<><Alert type="warning" showIcon message={t('ci.syntheticNotice')}/><Input.TextArea value={requests} onChange={e=>setRequests(e.target.value)} placeholder={t('ci.requestPlaceholder')} rows={3}/><Checkbox checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}>{t('ci.syntheticConfirm')}</Checkbox></>}
       <Button type="primary" loading={busy} disabled={!environmentId||!targetId||!name.trim()||!!selectedCases?.length&&dataCaseIndex===undefined||synthetic&&!confirmed} onClick={()=>void create()}>{t('ci.create')}</Button>
      </>}
      {cli&&<><Typography.Text strong>{t('ci.cliCommand')}</Typography.Text><Typography.Paragraph copyable={{text:cli}} code>{cli}</Typography.Paragraph><Typography.Text type="secondary">{t('ci.secrets')}</Typography.Text><Space wrap><Typography.Paragraph copyable={{text:githubTemplate}}>{t('ci.githubTemplate')}</Typography.Paragraph><Typography.Paragraph copyable={{text:gitlabTemplate}}>{t('ci.gitlabTemplate')}</Typography.Paragraph></Space></>}
     </Space>
    </Card>
    {owner&&environmentId&&<PrivateExecutionPanel projectId={project.id} environmentId={environmentId}/>}
    {owner&&<Card title={t('ci.tokens')}><Table rowKey="id" dataSource={tokens} pagination={{pageSize:10}} scroll={{x:680}} columns={[
      {title:t('ci.name'),dataIndex:'name'},{title:t('ci.tokenPrefix'),dataIndex:'tokenPrefix'},{title:t('ci.expires'),render:(_,r)=>r.expiresAt?new Date(r.expiresAt).toLocaleString():'—'},
      {title:t('ci.status'),render:(_,r)=><Tag color={r.revokedAt?'red':r.expiresAt&&Date.parse(r.expiresAt)<=Date.now()?'default':'green'}>{r.revokedAt?t('ci.revoked'):r.expiresAt&&Date.parse(r.expiresAt)<=Date.now()?t('ci.expired'):t('ci.active')}</Tag>},
      {title:t('ci.action'),render:(_,r)=><Button danger disabled={!!r.revokedAt} onClick={()=>revoke(r.id)}>{t('ci.revoke')}</Button>}
    ]}/></Card>}
    <Card title={t('ci.recentRuns')} extra={<Button onClick={()=>void load()}>{t('ci.refresh')}</Button>}><Table rowKey="executionId" dataSource={runs} pagination={false} scroll={{x:540}} columns={[
      {title:t('ci.status'),dataIndex:'verdict',render:x=><Tag color={x==='PASS'?'green':x==='PENDING'?'blue':'red'}>{x}</Tag>},
      {title:t('ci.commit'),render:(_,r)=>r.ciMetadata.commit??'—'},{title:t('ci.ref'),render:(_,r)=>r.ciMetadata.ref??'—'},
      {title:t('ci.source'),render:(_,r)=>r.ciMetadata.provider??r.ciMetadata.source??'—'},
      {title:t('ci.run'),render:(_,r)=>r.runUrl?<Typography.Link href={r.runUrl}>{r.runId}</Typography.Link>:'—'}
    ]}/></Card>
    <Modal open={!!secret} title={t('ci.created')} footer={<Button type="primary" onClick={()=>setSecret(undefined)}>{t('ci.done')}</Button>} onCancel={()=>setSecret(undefined)}>
      <Alert type="warning" message={t('ci.oneTime')}/><Typography.Paragraph code copyable>{secret}</Typography.Paragraph>
    </Modal>
 </Space>
}
