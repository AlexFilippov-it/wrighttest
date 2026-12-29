import { Alert, Button, Card, Descriptions, Input, Modal, Segmented, Space, Spin, Tag, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { VisualProfile, VisualResult } from '../types';

type Version = { id: string; version: number; sha256: string; profile: VisualProfile; createdAt: string; reason: string; authorId: string };
type Baseline = { id: string; revision: number; activeVersionId: string; versions: Version[]; audit: {id:string;actorId:string;action:string;versionId:string;previousVersionId?:string|null;reason:string;createdAt:string}[] };
type Capture = { id: string; runId: string; stepIndex: number; status: string; profile: VisualProfile; diffPixels?: number; diffRatio?: number; baselineVersionId?: string; expiresAt: string; imageEvidence: VisualResult['imageEvidence']; hasDiff: boolean };
type Inventory = { baseline: Baseline | null; captures: Capture[] };
type Scope = {projectId?: string; testId?: string; environmentId?: string; stepInstanceId?: string; canApprove?: boolean};
const basePath=(id:string)=>`/projects/${encodeURIComponent(id)}/visual`;
const localizedNumber=(n:unknown)=>typeof n==='number' && Number.isFinite(n) ? n.toLocaleString() : '—';
export const percent=(n:unknown)=>typeof n==='number' && Number.isFinite(n)? `${(n*100).toLocaleString(undefined,{maximumFractionDigits:4})}%`:'—';

// Only use the authenticated, project-scoped backend route. Never accept arbitrary URLs,
// capability token query parameters, or inline image bytes from result metadata.
function ImageEvidence({path,label}:{path:string;label:string}){
  const {t}=useTranslation();
  const [url,setUrl]=useState<string>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let objectUrl:string|undefined;
    setUrl(undefined);setError(false);
    void api.get<Blob>(path,{responseType:'blob',signal:controller.signal}).then(({data})=>{
      if(controller.signal.aborted)return;
      if(data.type!=='image/png' || data.size<=0 || data.size>16*1024*1024)throw Error('Invalid image');
      objectUrl=URL.createObjectURL(data);setUrl(objectUrl);
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[path]);
  return <div style={{minWidth:0,maxWidth:'100%'}}>{error?<Alert type="warning" message={t('quality.imageRestricted')}/>:url?<img src={url} alt={label} style={{width:'100%',height:'auto',maxHeight:560,objectFit:'contain',border:'1px solid #d9e1eb',borderRadius:8}}/>:<Spin/>}</div>;
}
function Profile({profile}:{profile?:VisualProfile}) {
  const {t}=useTranslation();
  if(!profile)return null;
  // Render only explicitly defined, numeric/enum profile keys, never arbitrary raw data.
  const items = Object.entries(profile).filter(([key,value])=>['width','height','dpr','deviceScaleFactor','viewportWidth','viewportHeight','scope','browser','browserName','browserVersion','platform','arch','renderer','algorithm','pixelThreshold','maxDiffRatio'].includes(key) && (typeof value==='number'||typeof value==='string' && /^[a-zA-Z0-9._ -]{1,70}$/.test(value)));
  return items.length>0?<Descriptions size="small" column={{xs:1,sm:2}} items={items.map(([key,value])=>({key,label:t(`quality.profile.${key}`,{defaultValue:key}),children:String(value)}))}/>:null;
}
export function VisualMetrics({result}:{result:VisualResult}){
  const {t}=useTranslation();
  return <Space direction="vertical" style={{width:'100%'}}>
    <Space wrap><Tag color={result.status==='PASS'?'success':result.status==='FAIL'?'error':'warning'}>{t(`quality.verdict.${result.status}`)}</Tag>{result.code && <Typography.Text code>{result.code}</Typography.Text>}</Space>
    <Descriptions size="small" column={{xs:1,sm:2}} items={[
      {key:'version',label:t('quality.baselineVersion'),children:result.baselineVersionId?<Typography.Text style={{overflowWrap:'anywhere'}}>{result.baselineVersionId}</Typography.Text>:'—'},
      {key:'pixels',label:t('quality.changedPixels'),children:localizedNumber(result.diffPixels)},
      {key:'ratio',label:t('quality.diffRatio'),children:percent(result.diffRatio)},
      {key:'total',label:t('quality.totalPixels'),children:localizedNumber(result.totalPixels)}
    ]}/>
    <Profile profile={result.profile}/>
    {result.imageEvidence!=='AVAILABLE' && <Alert showIcon type="info" message={t('quality.imageRestricted')}/>}
    {result.status==='BASELINE_REQUIRED' && <Alert showIcon type="warning" message={t('quality.baselineRequiredHint')}/>}
  </Space>;
}
export default function VisualEvidencePanel({projectId,testId,environmentId,stepInstanceId,canApprove,result}:{result?:VisualResult}&Scope){
  const {t}=useTranslation();
  const [inventory,setInventory]=useState<Inventory>();
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const [revision,setRevision]=useState(0);
  const [candidate,setCandidate]=useState<string>();
  const [selection,setSelection]=useState<'actual'|'baseline'|'diff'>('actual');
  const [decision,setDecision]=useState<{type:'approve'|'activate';id:string}>();
  const [reason,setReason]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const path=projectId?basePath(projectId):undefined;
  useEffect(()=>{
    let live=true;setInventory(undefined);setError(false);setDecision(undefined);setReason('');setCandidate(result?.candidateId);setSelection('actual');
    if(!path||!testId||!environmentId||!stepInstanceId)return;
    setLoading(true);
    void api.get<Inventory>(path,{params:{checkId:testId,environmentId,stepInstanceId}}).then(({data})=>{if(live){setInventory(data);if(!result?.candidateId && data.baseline?.activeVersionId)setSelection('baseline');}}).catch(()=>{if(live)setError(true);}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[path,testId,environmentId,stepInstanceId,result?.candidateId,revision]);
  if(!path||!testId||!environmentId||!stepInstanceId)return <Alert showIcon type="info" message={t('quality.saveForBaseline')}/>;
  if(loading) return <Spin size="small"/>;
  if(error) return <Alert showIcon type="warning" message={t('quality.baselineLoadError')} action={<Button onClick={()=>setRevision(n=>n+1)}>{t('common.retry')}</Button>}/>;
  if(!inventory)return null;
  const {baseline,captures}=inventory;
  const selectedCapture=captures.find(item=>item.id===(candidate??result?.candidateId));
  const visibleVersion=selectedCapture?.baselineVersionId ?? result?.baselineVersionId ?? baseline?.activeVersionId;
  let imagePath:string|undefined;
  if(selection==='baseline'&&visibleVersion)imagePath=`${path}/versions/${encodeURIComponent(visibleVersion)}/image`;
  else if(selection!=='baseline'&&selectedCapture?.imageEvidence==='AVAILABLE'&&(selection!=='diff'||selectedCapture.hasDiff))imagePath=`${path}/captures/${encodeURIComponent(selectedCapture.id)}/image?kind=${selection}`;
  const submit=async()=>{
    if(!decision||!reason.trim()||submitting||!canApprove)return;
    setSubmitting(true);
    try{
      const body={expectedRevision:baseline?.revision??0,reason:reason.trim()};
      if(decision.type==='approve')await api.post(`${path}/captures/${encodeURIComponent(decision.id)}/approve`,body);
      else if(baseline)await api.post(`${path}/baselines/${encodeURIComponent(baseline.id)}/activate`,{...body,versionId:decision.id});
      setDecision(undefined);setReason('');setRevision(n=>n+1);message.success(t('quality.baselineUpdated'));
    }catch{message.error(t('quality.baselineUpdateError'));}finally{setSubmitting(false);}
  };
  return <Card size="small" title={t('quality.baselineManagement')}>
    <Space direction="vertical" size={12} style={{width:'100%',minWidth:0}}>
      {baseline?<Tag color="green">{t('quality.baselineActive',{revision:baseline.revision})}</Tag>:<Alert showIcon type="warning" message={t('quality.verdict.BASELINE_REQUIRED')} description={t('quality.baselineRequiredHint')}/>}
      {baseline?.versions.map(v=><div key={v.id} style={{overflowWrap:'anywhere',borderBottom:'1px solid #edf0f4',paddingBottom:8}}><Space wrap><Typography.Text strong>{t('quality.versionNumber',{version:v.version})}</Typography.Text>{v.id===baseline.activeVersionId&&<Tag color="green">{t('quality.active')}</Tag>}<Typography.Text type="secondary">{new Date(v.createdAt).toLocaleString()}</Typography.Text></Space><div><Typography.Text type="secondary">{t('quality.sha256')} {v.sha256}</Typography.Text></div><div>{t('quality.author')}: {v.authorId}</div><div>{v.reason}</div><Profile profile={v.profile}/>{canApprove&&v.id!==baseline.activeVersionId&&<Button size="small" onClick={()=>{setReason('');setDecision({type:'activate',id:v.id});}}>{t('quality.activateVersion')}</Button>}</div>)}
      {!!baseline?.audit.length&&<details><summary>{t('quality.auditHistory')}</summary>{baseline.audit.map(entry=><div key={entry.id} style={{overflowWrap:'anywhere',padding:4}}><Typography.Text strong>{t(`quality.audit.${entry.action}`,{defaultValue:entry.action})} · {new Date(entry.createdAt).toLocaleString()}</Typography.Text><div>{t('quality.author')}: {entry.actorId}</div><div>{entry.reason}</div></div>)}</details>}
      {captures.length>0&&<><Typography.Text strong>{t('quality.captures')}</Typography.Text><Space wrap>{captures.map(c=><Button key={c.id} size="small" style={{height:'auto',maxWidth:'100%',whiteSpace:'normal',overflowWrap:'anywhere'}} type={selectedCapture?.id===c.id?'primary':'default'} onClick={()=>{setCandidate(c.id);setSelection('actual');}}>{t('quality.expires')} {new Date(c.expiresAt).toLocaleDateString()} · {t(`quality.verdict.${c.status}`,{defaultValue:c.status})} · {c.id.slice(0,8)}</Button>)}</Space></>}
      {(selectedCapture||visibleVersion)&&<>
        <Segmented value={selection} options={([{label:t('quality.actual'),value:'actual',disabled:selectedCapture?.imageEvidence!=='AVAILABLE'},{label:t('quality.baseline'),value:'baseline',disabled:!visibleVersion},{label:t('quality.diff'),value:'diff',disabled:selectedCapture?.imageEvidence!=='AVAILABLE'||!selectedCapture.hasDiff||!selectedCapture.baselineVersionId}] as const)} onChange={value=>setSelection(value)}/>
        {imagePath?<ImageEvidence key={imagePath} path={imagePath} label={t(`quality.${selection}`)}/>:<Typography.Text type="secondary">{t('quality.selectEvidence')}</Typography.Text>}
      </>}
      {selectedCapture && canApprove && selectedCapture.imageEvidence==='AVAILABLE' && ['BASELINE_REQUIRED','FAIL','PASS'].includes(selectedCapture.status) && <Button type="primary" onClick={()=>{setReason('');setDecision({type:'approve',id:selectedCapture.id});}}>{t('quality.approveBaseline')}</Button>}
      <Modal title={t(decision?.type==='activate'?'quality.activateVersion':'quality.approveBaseline')} open={!!decision} onCancel={()=>{if(!submitting)setDecision(undefined);}} onOk={()=>void submit()} okText={t('quality.confirmBaseline')} okButtonProps={{disabled:!reason.trim()}} confirmLoading={submitting}>
        <Space direction="vertical" style={{width:'100%'}}><Alert type="warning" showIcon message={t('quality.baselineApprovalWarning')}/><Typography.Text>{t('quality.reason')}</Typography.Text><Input.TextArea aria-label={t('quality.reason')} maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></Space>
      </Modal>
    </Space>
  </Card>;
}
