import {useEffect,useMemo,useState} from 'react';
import {Alert,Button,Card,Checkbox,Collapse,Input,InputNumber,Radio,Select,Space,Table,Tag,Typography,Upload,message} from 'antd';
import {UploadOutlined} from '@ant-design/icons';
import {Link,useSearchParams} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {api,getEnvironments} from '../api/client';
import type {Environment} from '../types';
import {PageHeader} from '../design-system';
import {useProjectShell} from '../shell/ProjectShellContext';

type Format='curl'|'postman'|'openapi'|'observation';
type ResponseContract={status:number|null;contentType?:string;schema?:unknown;dialect?:string;supported?:boolean;diagnostics?:unknown[]};
type Operation={id:string;name:string;method:string;url:string;status:'READY'|'NEEDS_CONFIGURATION'|'UNSUPPORTED';headers?:unknown[];queryParams?:unknown[];body?:unknown;auth?:unknown;variables?:unknown[];declaredResponses?:ResponseContract[];observedStatus?:number|null;diagnostics?:unknown[]};
type Preview={id:string;version:string;format:Format;environmentId?:string|null;operations:Operation[];diagnostics?:unknown[];expiresAt?:string};
type Selection={name:string;expectedStatus?:number;assertSchema:boolean};
type Applied={checkIds?:string[];checks?:Array<{id?:string;checkId?:string;name?:string}>;suiteId?:string|null};

const maxBytes=256*1024;
function safeDisplay(value:unknown){
  if(value===undefined||value===null)return '';
  return JSON.stringify(value,null,2);
}
export default function ApiImportPage(){
 const {t}=useTranslation(),{project,reloadProject}=useProjectShell(),[searchParams]=useSearchParams(),root='/projects/'+encodeURIComponent(project.id)+'/api-import';
 const canWrite=['OWNER','EDITOR'].includes(project.currentUserRole??'');
 const [envs,setEnvs]=useState<Environment[]>([]),[environmentId,setEnvironmentId]=useState<string>(),[format,setFormat]=useState<Format>('curl'),[source,setSource]=useState('');
 const [preview,setPreview]=useState<Preview>(),[selected,setSelected]=useState<string[]>([]),[selections,setSelections]=useState<Record<string,Selection>>({}),[suiteName,setSuiteName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<string>(),[applied,setApplied]=useState<Applied>();
 useEffect(()=>{void getEnvironments(project.id).then(setEnvs).catch(()=>setError(t('apiImport.loadFailed')))},[project.id]);
 useEffect(()=>{const id=searchParams.get('previewId');if(!id||!canWrite)return;let active=true;setBusy(true);void api.get<Preview>(root+'/'+encodeURIComponent(id)).then(r=>{if(!active)return;const p=r.data;setPreview(p);setEnvironmentId(p.environmentId??undefined);setFormat(p.format);setSelections(Object.fromEntries(p.operations.map(o=>[o.id,{name:o.name,expectedStatus:undefined,assertSchema:false}])));}).catch(()=>{if(active)setError(t('apiImport.loadFailed'))}).finally(()=>{if(active)setBusy(false)});return()=>{active=false}},[project.id,searchParams.get('previewId'),canWrite]);
 const selectedOps=useMemo(()=>preview?.operations.filter(o=>selected.includes(o.id))??[],[preview,selected]);
 const valid=!!preview&&selectedOps.length>0&&selectedOps.every(o=>o.status!=='UNSUPPORTED'&&!!selections[o.id]?.name.trim()&&Number.isInteger(selections[o.id].expectedStatus)&&selections[o.id].expectedStatus!>=100&&selections[o.id].expectedStatus!<=599)&&(!suiteName.trim()||selectedOps.length>1);
 function reset(){setPreview(undefined);setApplied(undefined);setSelected([]);setSelections({});setError(undefined)}
 function edit(id:string,patch:Partial<Selection>){setSelections(old=>({...old,[id]:{...old[id],...patch}}))}
 function safeError(e:unknown){const data=(e as {response?:{data?:{code?:unknown;error?:unknown}}})?.response?.data;const code=data?.code??data?.error;return typeof code==='string'&&/^[A-Z][A-Z0-9_]{0,80}$/.test(code)?code:undefined;}
 async function createPreview(){
  if(!canWrite||format==='observation'||!source.trim()||new TextEncoder().encode(source).length>maxBytes)return;
  setBusy(true);reset();
  try{
   const r=await api.post<Preview>(root+'/preview',{format,source,environmentId:environmentId??null});
   const p=r.data;setPreview(p);setSource('');
   setSelections(Object.fromEntries(p.operations.map(o=>[o.id,{name:o.name,expectedStatus:undefined,assertSchema:false}])));
  }catch(e){setError(t('apiImport.previewFailed')+(safeError(e)?' ('+safeError(e)+')':''));}
  finally{setBusy(false);}
 }
 async function apply(){
  if(!valid||!preview||!canWrite)return;setBusy(true);setError(undefined);
  try{
   const body={version:preview.version,operationIds:selectedOps.map(o=>o.id),checks:selectedOps.map(o=>({operationId:o.id,name:selections[o.id].name.trim(),expectedStatus:selections[o.id].expectedStatus,assertSchema:selections[o.id].assertSchema})),...(suiteName.trim()?{suiteName:suiteName.trim()}:{})};
   const r=await api.post<Applied>(root+'/'+encodeURIComponent(preview.id)+'/apply',body);
   setApplied(r.data);await reloadProject();message.success(t('apiImport.created'));
  }catch(e){setError(t('apiImport.applyFailed')+(safeError(e)?' ('+safeError(e)+')':''));}
  finally{setBusy(false)}
 }
 const cols=[
  {title:t('apiImport.operation'),key:'operation',render:(_:unknown,o:Operation)=><Space direction="vertical" size={2}><Typography.Text strong>{o.name}</Typography.Text><Space wrap><Tag color={o.method==='GET'?'blue':'orange'}>{o.method}</Tag><Typography.Text code style={{overflowWrap:'anywhere'}}>{o.url}</Typography.Text></Space><Tag color={o.status==='READY'?'green':o.status==='NEEDS_CONFIGURATION'?'gold':'red'}>{(o.status==='READY'?t('apiImport.status.READY'):o.status==='NEEDS_CONFIGURATION'?t('apiImport.status.NEEDS_CONFIGURATION'):t('apiImport.status.UNSUPPORTED'))}</Tag>{typeof o.observedStatus==='number'&&<Tag color="cyan">{t('browserObservations.status')}: {o.observedStatus}</Tag>}</Space>},
  {title:t('apiImport.expectation'),key:'expected',render:(_:unknown,o:Operation)=>{
   const s=selections[o.id],declared=(o.declaredResponses??[]).filter(r=>typeof r.status==='number'),contract=declared.find(r=>r.status===s?.expectedStatus);
   return <Space direction="vertical" style={{width:'100%'}}><Input aria-label={t('apiImport.checkName')} value={s?.name??o.name} maxLength={200} disabled={!selected.includes(o.id)||!!applied} onChange={event=>edit(o.id,{name:event.target.value})}/>
   {declared.length?<Select aria-label={t('apiImport.expectedStatus')} placeholder={t('apiImport.chooseStatus')} value={s?.expectedStatus} disabled={!selected.includes(o.id)||!!applied} style={{width:'100%'}} onChange={value=>edit(o.id,{expectedStatus:value,assertSchema:false})} options={declared.map(r=>({value:r.status!,label:String(r.status)}))}/>:<InputNumber aria-label={t('apiImport.expectedStatus')} placeholder={t('apiImport.chooseStatus')} min={100} max={599} step={1} value={s?.expectedStatus} disabled={!selected.includes(o.id)||!!applied} onChange={value=>edit(o.id,{expectedStatus:value??undefined,assertSchema:false})} style={{width:'100%'}}/>}
   {contract?.schema&&contract.supported!==false?<Checkbox disabled={!selected.includes(o.id)||!!applied} checked={s?.assertSchema} onChange={event=>edit(o.id,{assertSchema:event.target.checked})}>{t('apiImport.useSchema')}</Checkbox>:null}</Space>;
  }},
  {title:t('apiImport.details'),key:'details',render:(_:unknown,o:Operation)=><Collapse ghost size="small" items={[{key:'details',label:t('apiImport.details'),children:<Typography.Paragraph style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><pre style={{whiteSpace:'pre-wrap',margin:0}}>{safeDisplay({headers:o.headers??[],query:o.queryParams??[],body:o.body,auth:o.auth,variables:o.variables??[],responses:o.declaredResponses??[],diagnostics:o.diagnostics??[]})}</pre></Typography.Paragraph>}]} />}
 ];
 return <Space direction="vertical" size="large" style={{width:'100%'}}>
  <PageHeader title={t('apiImport.title')} description={t('apiImport.description')}/>
  <Alert type="info" showIcon message={t('apiImport.safety')} />
  {!canWrite&&<Alert type="warning" message={t('apiImport.readOnly')}/>}
  {error&&<Alert type="error" showIcon message={error} closable onClose={()=>setError(undefined)}/>}
  <Card title={t('apiImport.source')}>
   <Space direction="vertical" size="middle" style={{width:'100%'}}>
    <Select aria-label={t('apiImport.environment')} value={environmentId} options={envs.map(x=>({value:x.id,label:x.name}))} placeholder={t('apiImport.chooseEnvironment')} onChange={v=>{setEnvironmentId(v);reset()}} disabled={busy||!canWrite} style={{width:'100%',maxWidth:500}}/>
    <Radio.Group value={format} onChange={e=>{setFormat(e.target.value);setSource('');reset()}} disabled={busy||!canWrite}><Radio.Button value="curl">{t('apiImport.format.curl')}</Radio.Button><Radio.Button value="postman">{t('apiImport.format.postman')}</Radio.Button><Radio.Button value="openapi">{t('apiImport.format.openapi')}</Radio.Button></Radio.Group>
    <Input.TextArea aria-label={t('apiImport.source')} value={source} rows={10} maxLength={maxBytes} placeholder={t('apiImport.placeholder')} onChange={e=>{setSource(e.target.value);reset()}} disabled={busy||!canWrite}/>
    <Space wrap>
     <Upload accept=".txt,.json,.yaml,.yml" maxCount={1} showUploadList={false} disabled={busy||!canWrite} beforeUpload={file=>{if(file.size>maxBytes){setError(t('apiImport.size'));return false;}void file.text().then(text=>{setSource(text);reset()}).catch(()=>setError(t('apiImport.loadFailed')));return false;}}><Button icon={<UploadOutlined />}>{t('apiImport.upload')}</Button></Upload>
     <Button type="primary" loading={busy} disabled={!canWrite||format==='observation'||!source.trim()} onClick={()=>void createPreview()}>{t('apiImport.preview')}</Button>
    </Space>
   </Space>
  </Card>
  {preview&&<Card title={t('apiImport.previewTitle')} extra={<Typography.Text type="secondary">{preview.operations.length}</Typography.Text>}>
   <Space direction="vertical" size="middle" style={{width:'100%'}}>
    <Alert type="info" message={t('apiImport.previewNotice')}/>
    {preview.diagnostics?.length?<Alert type="warning" message={t('apiImport.diagnostics')} description={<pre style={{whiteSpace:'pre-wrap'}}>{safeDisplay(preview.diagnostics)}</pre>}/>:null}
    <Table rowKey="id" dataSource={preview.operations} columns={cols} pagination={{pageSize:8}} scroll={{x:850}} rowSelection={{selectedRowKeys:selected,onChange:keys=>setSelected(keys.map(String)),getCheckboxProps:o=>({disabled:o.status==='UNSUPPORTED'||!!applied})}}/>
    <Input aria-label={t('apiImport.suiteName')} placeholder={t('apiImport.suiteName')} maxLength={200} value={suiteName} onChange={e=>setSuiteName(e.target.value)} disabled={!!applied}/>
    <Typography.Text type="secondary">{t('apiImport.requirements')} <Link to={'/projects/'+project.id+'/variables'}>{t('project.variables')}</Link></Typography.Text>
    <Button type="primary" disabled={!valid||!!applied} loading={busy} onClick={()=>void apply()}>{t('apiImport.create')}</Button>
    <Typography.Paragraph copyable={{text:'Create API tests from import preview '+preview.id+' version '+preview.version+'. Use these explicitly selected operations: '+selectedOps.map(o=>o.id+' expected status '+(selections[o.id]?.expectedStatus??'(choose status)')+(selections[o.id]?.assertSchema?' with declared JSON Schema':'')).join('; ')+'. Do not run.'}}>{t('apiImport.chatSnippet')}</Typography.Paragraph>
    {applied&&<Alert type="success" showIcon message={t('apiImport.created')} description={<Space><Link to={'/projects/'+project.id+'/checks'}>{t('project.checks')}</Link>{applied.suiteId&&<Link to={'/projects/'+project.id+'/suites'}>{t('project.suites')}</Link>}</Space>}/>}
   </Space>
  </Card>}
 </Space>;
}
