import {useEffect,useState} from 'react';
import {Alert,Button,Col,Form,Input,InputNumber,Row,Select,Space,Switch,Tag,Typography,message} from 'antd';
import {isAxiosError} from 'axios';
import {useTranslation} from 'react-i18next';
import {getBrowserIsolation,updateBrowserIsolation,revokeBrowserIsolation} from '../api/client';
import {ErrorState,LoadingState,SectionCard} from '../design-system';
import type {SecurityConfiguration} from '../utils/security-configuration';
import { BROWSER_LIMIT_MAX,browserIsolationStatus,eligibleBrowserOrigin,toBrowserIsolationDraft,validateBrowserIsolationDraft,
  type BrowserIsolationConfiguration,type BrowserIsolationDraft } from '../utils/browser-isolation';

const limitKeys=Object.keys(BROWSER_LIMIT_MAX) as Array<keyof typeof BROWSER_LIMIT_MAX>;
function errorCode(error:unknown) { return isAxiosError(error) ? error.response?.data?.code : null; }

export default function BrowserIsolationSettings({scope,canEdit}:{scope:SecurityConfiguration;canEdit:boolean}) {
  const {t}=useTranslation();
  const [config,setConfig]=useState<BrowserIsolationConfiguration|null>(null);
  const [draft,setDraft]=useState<BrowserIsolationDraft|null>(null);
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string>();
  const [now,setNow]=useState(Date.now);
  const {projectId,environmentId,updatedAt}=scope;
  useEffect(()=>{
    let active=true;setConfig(null);setDraft(null);setFailed(false);setError(undefined);
    void getBrowserIsolation(projectId,environmentId).then(value=>{
      if(active){setConfig(value);setDraft(toBrowserIsolationDraft(value));}
    }).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[projectId,environmentId,updatedAt,attempt]);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),1_000);
    return ()=>window.clearInterval(timer);
  },[]);
  const refresh=(value:BrowserIsolationConfiguration)=>{setConfig(value);setDraft(toBrowserIsolationDraft(value));setError(undefined);};
  const submit=async()=>{
    if(!canEdit||busy||!draft||!config)return;
    const valid=validateBrowserIsolationDraft(draft,scope,config.fixtureOriginsAllowed,Date.now());
    if(!valid.input){setError(valid.error);return;}
    setBusy(true);setError(undefined);
    try {refresh(await updateBrowserIsolation(projectId,environmentId,valid.input));message.success(t('security.browserIsolation.saved'));}
    catch(e){const code=errorCode(e);setError(code==='BROWSER_CONFIGURATION_STALE'?'stale':code==='BROWSER_SCOPE_MISMATCH'?'scope':code==='BROWSER_CONFIGURATION_INVALID'?'invalid':'saveFailed');}
    finally{setBusy(false);}
  };
  const revoke=async()=>{
    if(!canEdit||busy)return;
    setBusy(true);setError(undefined);
    try{refresh(await revokeBrowserIsolation(projectId,environmentId));message.success(t('security.browserIsolation.revoked'));}
    catch{setError('saveFailed');}
    finally{setBusy(false);}
  };
  const readOnly=!canEdit||busy;
  return <SectionCard className="wt-browser-isolation-settings" title={t('security.browserIsolation.title')}>
    {failed ? <ErrorState title={t('security.loadFailed')} retryLabel={t('common.tryAgain')} onRetry={()=>setAttempt(n=>n+1)} /> :
      !config||!draft ? <LoadingState rows={3} label={t('common.loading')} /> :
    <Space orientation="vertical" size={12} style={{display:'flex'}}>
      <Space wrap size={[8,4]}>
        <Typography.Text type="secondary">{t('security.savedStatus')}</Typography.Text>
        <Tag color={browserIsolationStatus(config,now)==='permitted'?'blue':config.enabled?'gold':'default'}>{t(`security.browserIsolation.status.${browserIsolationStatus(config,now)}`)}</Tag>
        <Typography.Text type="secondary">{t('security.browserIsolation.revision',{revision:config.revision})}</Typography.Text>
      </Space>
      <Alert type="info" showIcon message={t('security.browserIsolation.runtimeNotice')} description={t('security.browserIsolation.scopeNotice')} />
      {!canEdit&&<Alert type="info" showIcon message={t('security.ownerOnly')}/>}
      {error&&<Alert type="error" showIcon message={t(`security.browserIsolation.error.${error}`)} action={error==='stale'?<Button size="small" onClick={()=>setAttempt(n=>n+1)}>{t('common.tryAgain')}</Button>:undefined}/>}
      <Form layout="vertical" disabled={readOnly} onFinish={()=>void submit()}>
        <Row gutter={[16,8]}>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.browserIsolation.enabled')} htmlFor="browser-isolation-enabled" extra={t('security.browserIsolation.enabledHint')}>
              <Switch id="browser-isolation-enabled" checked={draft.enabled} onChange={enabled=>setDraft(x=>x&&({...x,enabled}))} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.browserIsolation.savedAuthentication')} htmlFor="browser-isolation-auth" extra={t('security.browserIsolation.savedAuthenticationHint')}>
              <Switch id="browser-isolation-auth" checked={draft.allowSavedAuthentication} onChange={allowSavedAuthentication=>setDraft(x=>x&&({...x,allowSavedAuthentication}))}/>
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.browserIsolation.origins')} htmlFor="browser-isolation-origins" extra={t('security.browserIsolation.originsHint')}>
              <Select id="browser-isolation-origins" mode="multiple" value={draft.origins} maxCount={16}
                options={scope.origins.filter(o=>eligibleBrowserOrigin(o,config.fixtureOriginsAllowed)&&!draft.dependencyOrigins.includes(o)).map(value=>({value,label:value}))}
                onChange={origins=>setDraft(x=>x&&({...x,origins}))} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.browserIsolation.dependencies')} htmlFor="browser-isolation-dependencies" extra={t('security.browserIsolation.dependenciesHint')}>
              <Select id="browser-isolation-dependencies" mode="multiple" maxCount={16} value={draft.dependencyOrigins}
                options={scope.origins.filter(o=>eligibleBrowserOrigin(o,config.fixtureOriginsAllowed)&&!draft.origins.includes(o)).map(value=>({value,label:value}))}
                onChange={dependencyOrigins=>setDraft(x=>x&&({...x,dependencyOrigins}))}/>
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.expiry')} htmlFor="browser-isolation-expiry" extra={t('security.browserIsolation.expiryHint')}>
              <Input type="datetime-local" step={1} id="browser-isolation-expiry" value={draft.expiresAtText.slice(0,19)}
                max={scope.expiresAt?.slice(0,19)} onChange={event=>{
                  const raw=event.target.value;setDraft(x=>x&&({...x,expiresAtText:raw?(raw.length===16?raw+':00Z':raw+'Z'):''}));
                }} />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label={t('security.browserIsolation.concurrency')} extra={t('security.browserIsolation.concurrencyHint')}>
              <InputNumber value={1} disabled style={{width:'100%'}}/>
            </Form.Item>
          </Col>
          {limitKeys.map(key=><Col key={key} xs={24} sm={12} xl={8}>
            <Form.Item label={t(`security.limit.${key}`)} htmlFor={'browser-isolation-'+key}>
              <InputNumber id={'browser-isolation-'+key} value={draft[key]} min={1} max={Math.min(BROWSER_LIMIT_MAX[key],scope.limits[key])}
                style={{width:'100%'}} onChange={number=>setDraft(x=>x&&({...x,[key]:number}))}/>
            </Form.Item>
          </Col>)}
        </Row>
        {canEdit&&<Space wrap><Button type="primary" htmlType="submit" loading={busy}>{t('common.saveChanges')}</Button>
          <Button danger disabled={!config.enabled||busy} onClick={()=>void revoke()}>{t('security.browserIsolation.revoke')}</Button></Space>}
      </Form>
    </Space>}
  </SectionCard>;
}
