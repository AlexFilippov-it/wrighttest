import { Alert, Button, Checkbox, Input, InputNumber, Modal, Select, Space, Typography, message } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { AccessibilityOptions, AccessibilityTag, AccessibilityImpact, Step, VisualOptions } from '../types';
import VisualEvidencePanel from './VisualEvidencePanel';

export const newVisualStepId = () => { const bytes=crypto.getRandomValues(new Uint8Array(16)); bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128; const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`; };
export const visualDefaults: VisualOptions = {scope:'viewport',masks:[],maxDiffRatio:0,pixelThreshold:0.1};
export const accessibilityDefaults: AccessibilityOptions = { tags: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], blockingImpacts: ['critical', 'serious'] };
const tags: AccessibilityTag[] = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const impacts: AccessibilityImpact[] = ['minor', 'moderate', 'serious', 'critical'];
const assetLimit = 256 * 1024;
const downloadLimit = 1024 * 1024;
type Fixture = { id: string; name: string; mediaType: string; sizeBytes: number; sha256: string; createdAt: string; expiresAt: string };
type Props = { step: Step; onChange: (patch: Partial<Step>) => void; readOnly: boolean; projectId?: string; environmentId?: string; testId?: string; canApproveBaseline?: boolean };
const fixturePath = (projectId: string, environmentId: string) => `/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(environmentId)}/file-fixtures`;
export const qualityActions = ['compareScreenshot', 'accessibilityAudit', 'uploadFile', 'downloadAssert'];
export const isQualityAction = (action: string) => qualityActions.includes(action);

function Fixtures({step, onChange, readOnly, projectId, environmentId,canApproveBaseline}: Props) {
  const { t } = useTranslation();
  const [fixtures,setFixtures] = useState<Fixture[]>([]);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState(false);
  const [open,setOpen] = useState(false);
  const [file,setFile] = useState<File>();
  const [synthetic,setSynthetic] = useState(false);
  const [saving,setSaving] = useState(false);
  const [expiresInDays,setExpiresInDays]=useState(7);
  const pathRef=useRef<string|undefined>(undefined);
  const path = projectId && environmentId ? fixturePath(projectId, environmentId) : undefined;
  pathRef.current=path;
  useEffect(() => {
    let live=true;
    setFixtures([]); setError(false); setOpen(false); setFile(undefined); setSynthetic(false);
    if(!path) return;
    setLoading(true);
    void api.get<Fixture[]>(path).then(({data})=>{ if(live) setFixtures(data); }).catch(()=>{ if(live) setError(true); }).finally(()=>{ if(live) setLoading(false); });
    return ()=>{live=false;};
  },[path]);
  const mediaType = file?.name.toLowerCase().endsWith('.json') ? 'application/json' : file?.name.toLowerCase().endsWith('.csv') ? 'text/csv' : file?.name.toLowerCase().endsWith('.txt') ? 'text/plain' : undefined;
  const validFile = file && mediaType && file.size > 0 && file.size <= assetLimit;
  const register = async () => {
    if(!path || !file || !mediaType || !validFile || !synthetic || saving) return;
    setSaving(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const {data} = await api.post<Fixture>(path,{name:file.name,mediaType,contentBase64:btoa(binary),synthetic:true,expiresInDays});
      if(pathRef.current!==path)return;
      setFixtures(items=>[...items,data]);
      onChange({upload:{...step.upload,assetId:data.id}});
      setOpen(false);setFile(undefined);setSynthetic(false);
      message.success(t('quality.fixtureRegistered'));
    } catch { message.error(t('quality.fixtureError')); }
    finally{setSaving(false);}
  };
  const propsOwner=()=>Boolean(canApproveBaseline&&!readOnly);
  const asset = fixtures.find(item=>item.id===step.upload?.assetId);
  if (!path) return <Alert showIcon type="warning" message={t('quality.environmentRequired')}/>;
  return <Space direction="vertical" style={{width:'100%'}}>
    <Typography.Text strong>{t('quality.fixture')}</Typography.Text>
    <Select style={{width:'100%'}} aria-label={t('quality.fixture')} value={step.upload?.assetId || undefined}
      placeholder={t('quality.selectFixture')} loading={loading} disabled={readOnly || loading || error}
      options={fixtures.map(item=>({value:item.id,label:`${item.name} · ${t('quality.bytes',{size:item.sizeBytes})}`}))}
      onChange={assetId=>onChange({upload:{...step.upload,assetId}})} />
    {error && <Alert showIcon type="error" message={t('quality.fixtureError')}/>}
    {step.upload?.assetId && !loading && !asset && !error && <Alert type="warning" showIcon message={t('quality.fixtureUnavailable')}/>}
    {asset && <Typography.Text type="secondary" style={{overflowWrap:'anywhere'}}>{asset.mediaType} · {t('quality.bytes',{size:asset.sizeBytes})} · {t('quality.sha256')} {asset.sha256} · {t('quality.expires')}: {new Date(asset.expiresAt).toLocaleString()}</Typography.Text>}
    <Space wrap><Button disabled={readOnly || loading || error} onClick={()=>setOpen(true)}>{t('quality.registerFixture')}</Button>{propsOwner()&&asset&&<Button danger disabled={saving} onClick={()=>Modal.confirm({title:t('quality.revokeFixture'),content:t('quality.revokeFixtureWarning'),onOk:async()=>{try{await api.delete(`${path}/${encodeURIComponent(asset.id)}`);if(pathRef.current===path){setFixtures(items=>items.filter(item=>item.id!==asset.id));onChange({upload:{...step.upload,assetId:''}});}message.success(t('quality.fixtureRevoked'));}catch{message.error(t('quality.fixtureError'));}}})}>{t('quality.revokeFixture')}</Button>}</Space>
    <Typography.Text strong>{t('quality.mutationUrl')}</Typography.Text>
    <Input aria-label={t('quality.mutationUrl')} placeholder={t('quality.mutationUrlPlaceholder')} value={step.upload?.mutationUrl ?? ''} disabled={readOnly} onChange={event=>onChange({upload:{assetId:step.upload?.assetId ?? '',mutationUrl:event.target.value || undefined}})}/>
    <Alert showIcon type="info" message={t('quality.uploadWarning')}/>
    <Modal title={t('quality.registerFixture')} open={open} onCancel={()=>{if(!saving){setOpen(false);setSynthetic(false);setFile(undefined);}}} onOk={()=>void register()} okText={t('quality.registerFixture')} okButtonProps={{disabled:!validFile || !synthetic}} confirmLoading={saving} destroyOnHidden>
      <Space direction="vertical" style={{width:'100%'}}>
        <Typography.Text>{t('quality.fixturePolicy')}</Typography.Text>
        <input aria-label={t('quality.chooseLocalFile')} type="file" accept=".txt,.json,.csv" disabled={saving} onChange={event=>setFile(event.target.files?.[0])}/>
        {file && !validFile && <Alert type="error" message={t('quality.fixtureInvalid')}/>}
        <label>{t('quality.expiryDays')} <InputNumber min={1} max={30} precision={0} value={expiresInDays} onChange={v=>setExpiresInDays(v??7)} disabled={saving}/></label>
        <Checkbox checked={synthetic} disabled={saving} onChange={event=>setSynthetic(event.target.checked)}>{t('quality.syntheticConfirm')}</Checkbox>
      </Space>
    </Modal>
  </Space>;
}
export default function QualityStepFields(props: Props) {
  const {step,onChange,readOnly}=props;
  const {t}=useTranslation();
  if(step.action==='compareScreenshot') {
    const config=step.visual ?? visualDefaults;
    return <Space direction="vertical" style={{width:'100%'}}>
      <Typography.Text strong>{t('quality.captureScope')}</Typography.Text>
      <Select aria-label={t('quality.captureScope')} style={{width:'100%'}} disabled={readOnly} value={config.scope} options={[{value:'viewport',label:t('quality.viewport')},{value:'element',label:t('quality.element')}]} onChange={scope=>onChange({visual:{...config,scope}})}/>
      {config.scope==='element'&&<Input aria-label={t('step.selectorPlaceholder')} placeholder={t('step.selectorPlaceholder')} value={step.selector ?? ''} disabled={readOnly} onChange={event=>onChange({selector:event.target.value})}/>}
      <Typography.Text strong>{t('quality.maskSelectors')}</Typography.Text>
      <Select mode="tags" aria-label={t('quality.maskSelectors')} style={{width:'100%'}} value={config.masks??[]} tokenSeparators={['\n']} maxCount={8} disabled={readOnly} onChange={masks=>onChange({visual:{...config,masks:masks.slice(0,8)}})}/>
      <Typography.Text type="secondary">{t('quality.maskWarning')}</Typography.Text>
      <div style={{display:'flex',flexWrap:'wrap',gap:12}}>
        <label>{t('quality.diffRatioPercent')}<br/><InputNumber aria-label={t('quality.diffRatioPercent')} min={0} max={100} step={0.01} value={config.maxDiffRatio*100} disabled={readOnly} onChange={value=>onChange({visual:{...config,maxDiffRatio:(value??0)/100}})}/></label>
        <label>{t('quality.pixelThreshold')}<br/><InputNumber aria-label={t('quality.pixelThreshold')} min={0} max={1} step={0.01} value={config.pixelThreshold} disabled={readOnly} onChange={value=>onChange({visual:{...config,pixelThreshold:value??0.1}})}/></label>
      </div>
      <Typography.Text type="secondary">{t('quality.visualThresholdHelp')}</Typography.Text>
      {config.baselineId&&<Alert type="info" message={t('quality.pinnedBaseline')} description={config.baselineId} action={<Button disabled={readOnly} onClick={()=>onChange({visual:{...config,baselineId:undefined}})}>{t('quality.useActiveBaseline')}</Button>}/>}
      <VisualEvidencePanel projectId={props.projectId} testId={props.testId} environmentId={props.environmentId} stepInstanceId={step.stepInstanceId} canApprove={props.canApproveBaseline}/>
    </Space>;
  }
  if(step.action==='uploadFile') return <Fixtures {...props}/>;
  if(step.action==='accessibilityAudit') {
    const config=step.accessibility ?? accessibilityDefaults;
    return <Space direction="vertical" style={{width:'100%'}}>
      <Typography.Text strong>{t('quality.auditRegion')}</Typography.Text>
      <Input aria-label={t('quality.auditRegion')} placeholder={t('quality.documentDefault')} disabled={readOnly} value={step.selector ?? ''} onChange={event=>onChange({selector:event.target.value || undefined})}/>
      <Typography.Text strong>{t('quality.ruleTags')}</Typography.Text>
      <Select mode="multiple" aria-label={t('quality.ruleTags')} value={config.tags} disabled={readOnly} style={{width:'100%'}} options={tags.map(value=>({value,label:value}))} onChange={value=>onChange({accessibility:{...config,tags:value}})}/>
      <Typography.Text strong>{t('quality.blockingImpacts')}</Typography.Text>
      <Checkbox.Group value={config.blockingImpacts} disabled={readOnly} options={impacts.map(value=>({value,label:t(`quality.impact.${value}`)}))} onChange={value=>onChange({accessibility:{...config,blockingImpacts:value as AccessibilityImpact[]}})}/>
      <Typography.Text type="secondary">{t('quality.accessibilityWarning')}</Typography.Text>
    </Space>;
  }
  if(step.action==='downloadAssert') {
    const config=step.download ?? {filename:'',minBytes:1,maxBytes:downloadLimit};
    return <Space direction="vertical" style={{width:'100%'}}>
      <Typography.Text strong>{t('quality.expectedFilename')}</Typography.Text>
      <Input aria-label={t('quality.expectedFilename')} placeholder="specification.txt" value={config.filename} disabled={readOnly} onChange={event=>onChange({download:{...config,filename:event.target.value}})}/>
      <Typography.Text strong>{t('quality.expectedHash')}</Typography.Text>
      <Input aria-label={t('quality.expectedHash')} placeholder={t('quality.optionalSha')} maxLength={64} value={config.sha256 ?? ''} disabled={readOnly} onChange={event=>onChange({download:{...config,sha256:event.target.value.toLowerCase() || undefined}})}/>
      <div style={{display:'flex',flexWrap:'wrap',gap:12}}>
        <label>{t('quality.minBytes')}<br/><InputNumber aria-label={t('quality.minBytes')} min={1} max={downloadLimit} precision={0} value={config.minBytes ?? 1} disabled={readOnly} onChange={value=>onChange({download:{...config,minBytes:value ?? 1}})}/></label>
        <label>{t('quality.maxBytes')}<br/><InputNumber aria-label={t('quality.maxBytes')} min={1} max={downloadLimit} precision={0} value={config.maxBytes ?? downloadLimit} disabled={readOnly} onChange={value=>onChange({download:{...config,maxBytes:value ?? downloadLimit}})}/></label>
      </div>
      <Typography.Text type="secondary">{t('quality.downloadWarning')}</Typography.Text>
    </Space>;
  }
  return null;
}
