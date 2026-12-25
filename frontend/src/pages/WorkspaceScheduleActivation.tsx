import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Input, Modal, Popconfirm, Space, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { activateWorkspaceSchedule, getWorkspaceScheduleActivation, updateSchedule } from '../api/client';
import { workspaceScheduleCanEdit, workspaceScheduleError, workspaceSchedulePreviewReady, type WorkspaceScheduleActivationPreview, type WorkspaceScheduleActivationStatus } from '../utils/workspace-schedule';

const vertical = { display:'flex', width:'100%', minWidth:0 } as const;
const wrap = { whiteSpace:'pre-wrap', overflowWrap:'anywhere' } as const;

/** A Workspace-created schedule is not an ordinary scheduler toggle. Only a
 * server-confirmed controlled fixture may expose this separate consent. */
export default function WorkspaceScheduleActivation({ scheduleId, canManage }: { scheduleId:string; canManage:boolean }) {
  const {t,i18n}=useTranslation();
  const [status,setStatus]=useState<WorkspaceScheduleActivationStatus>();
  const [review,setReview]=useState<WorkspaceScheduleActivationPreview>();
  const [editing,setEditing]=useState(false);const [cron,setCron]=useState('');const [timezone,setTimezone]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string>();
  const [now,setNow]=useState(Date.now);
  const [refresh,setRefresh]=useState(0);
  const generation=useRef(0);
  useEffect(()=>{
    const request=++generation.current;
    const controller=new AbortController();
    void getWorkspaceScheduleActivation(scheduleId,controller.signal).then(result=>{
      if(request===generation.current){setStatus(result);}
    }).catch(err=>{if(request===generation.current){setError(workspaceScheduleError(err));}});
    return ()=>{++generation.current;controller.abort();};
  },[scheduleId,refresh]);
  useEffect(()=>{
    if(!status?.enabled || review || busy)return;
    const timer=window.setTimeout(()=>setRefresh(n=>n+1),5000);
    return ()=>window.clearTimeout(timer);
  },[status?.enabled,status?.nextRunAt,review,busy,refresh]);
  useEffect(()=>{
    if(!review && !status?.enabled)return;
    setNow(Date.now());
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[review,status?.enabled]);
  const localTime=(value:string|null|undefined)=>value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(i18n.language) : '—';
  const showError=(value:string)=>t(`aiWorkspace.scheduleReason.${value}`,{defaultValue:t('aiWorkspace.scheduleUnavailable')});
  const preview=async()=>{
    if(!canManage||busy||status?.workspaceControlled!==true||!status.eligible)return;
    const request=++generation.current;
    setBusy(true);setError(undefined);setReview(undefined);
    try{
      const current=await getWorkspaceScheduleActivation(scheduleId);
      if(request!==generation.current)return;
      setStatus(current); setNow(Date.now());
      if(current.workspaceControlled===true&&current.eligible&&workspaceSchedulePreviewReady(current.preview,scheduleId))setReview(current.preview);
      else setError(workspaceScheduleError(current.code));
    }catch(err){if(request===generation.current)setError(workspaceScheduleError(err));}
    finally{if(request===generation.current)setBusy(false);}
  };
  const activate=async()=>{
    if(!canManage||busy||!workspaceSchedulePreviewReady(review,scheduleId))return;
    const request=++generation.current;
    setBusy(true);setError(undefined);
    try{
      await activateWorkspaceSchedule(scheduleId,review.version);
      if(request!==generation.current)return;
      setReview(undefined); setRefresh(n=>n+1);
    }catch(err){if(request===generation.current){setError(workspaceScheduleError(err));setReview(undefined);setRefresh(n=>n+1);}}
    finally{if(request===generation.current)setBusy(false);}
  };
  const saveTime=async()=>{
    if(!canManage||busy||!editing||!workspaceScheduleCanEdit(status)||!cron.trim()||!timezone.trim())return;
    const request=++generation.current;setBusy(true);setError(undefined);
    try{await updateSchedule(scheduleId,{cron:cron.trim(),timezone:timezone.trim()});if(request===generation.current){setEditing(false);setRefresh(n=>n+1);}}
    catch(err){if(request===generation.current){setEditing(false);setError(workspaceScheduleError(err));setRefresh(n=>n+1);}}
    finally{if(request===generation.current)setBusy(false);}
  };
  const revoke=async()=>{
    if(!canManage||busy||status?.workspaceControlled!==true||!status.enabled)return;
    const request=++generation.current;
    setBusy(true);setError(undefined);
    try{await updateSchedule(scheduleId,{enabled:false});if(request===generation.current)setRefresh(n=>n+1);}
    catch(err){if(request===generation.current)setError(workspaceScheduleError(err));}
    finally{if(request===generation.current)setBusy(false);}
  };
  // Ordinary schedules, absent schedules or inaccessible metadata never show an activation control.
  if(status?.workspaceControlled!==true)return null;
  const countdown=(value:string|undefined|null)=> Math.max(0,Math.ceil((Date.parse(value??'')-now)/1000));
  return <div className="wt-workspace-plan-check">
    <Space orientation="vertical" size={6} style={vertical}>
      <Space wrap size={4}><Typography.Text strong>{t('aiWorkspace.scheduleActivationTitle')}</Typography.Text>
        <Tag color={status.enabled?'processing':'default'}>{t(status.enabled?'aiWorkspace.scheduleActiveOneShot':status.state==='CONSUMED'?'aiWorkspace.scheduleConsumed':status.state==='REVOKED'?'aiWorkspace.scheduleRevoked':'aiWorkspace.scheduleDisabled')}</Tag>
        <Button size="small" disabled={busy} onClick={()=>{setError(undefined);setRefresh(n=>n+1);}}>{t('security.refresh')}</Button></Space>
      <Typography.Text type="secondary">{t('aiWorkspace.scheduleActivationHint')}</Typography.Text>
      {status.cron && <Typography.Text style={wrap}>{status.cron} · {status.timezone}</Typography.Text>}
      {status.enabled && status.nextRunAt && <Space wrap size={4}><Typography.Text>{t('aiWorkspace.scheduleNextTick')}: {localTime(status.nextRunAt)}</Typography.Text><Tag>{t('aiWorkspace.scheduleCountdown',{seconds:countdown(status.nextRunAt)})}</Tag></Space>}
      {!!status.consumedAt && <Typography.Text type="secondary">{t('aiWorkspace.scheduleConsumedAt')}: {localTime(status.consumedAt)}</Typography.Text>}
      {!!status.lastRunAt && <Typography.Text type="secondary">{t('aiWorkspace.scheduleLastRun')}: {localTime(status.lastRunAt)}</Typography.Text>}
      {error && <Alert showIcon type="warning" message={showError(error)} />}
      {!status.enabled && !status.eligible && (status.state==='DRAFT'||status.state===null) && status.code && !error && <Typography.Text type="secondary">{showError(workspaceScheduleError(status.code))}</Typography.Text>}
      <Space wrap size={6}>
        <Link to={'/schedules/'+encodeURIComponent(scheduleId)+'/history'}>{t('aiWorkspace.scheduleHistory')}</Link>
        {canManage && workspaceScheduleCanEdit(status) && <Button disabled={busy} onClick={()=>{setCron(status.cron??'');setTimezone(status.timezone??'');setEditing(true);setError(undefined);}}>{t('aiWorkspace.scheduleEditDraftTime')}</Button>}
        {canManage && !status.enabled && status.eligible && <Button type="primary" loading={busy} onClick={()=>void preview()}>{t('aiWorkspace.scheduleReviewActivation')}</Button>}
        {canManage && status.enabled && <Popconfirm title={t('aiWorkspace.scheduleRevokeConfirm')} okText={t('aiWorkspace.scheduleRevoke')} cancelText={t('common.cancel')} onConfirm={()=>void revoke()}><Button danger disabled={busy}>{t('aiWorkspace.scheduleRevoke')}</Button></Popconfirm>}
      </Space>
    </Space>
    <Modal open={editing} title={t('aiWorkspace.scheduleEditDraftTime')} onCancel={()=>!busy&&setEditing(false)} onOk={()=>void saveTime()} okText={t('aiWorkspace.scheduleSaveDraftTime')} cancelText={t('common.cancel')} confirmLoading={busy} okButtonProps={{disabled:!cron.trim()||!timezone.trim()||!workspaceScheduleCanEdit(status)}}>
      <Space orientation="vertical" size={8} style={vertical}><Alert type="info" message={t('aiWorkspace.scheduleTimeOnlyHint')} /><Typography.Text>{t('project.cron')}</Typography.Text><Input aria-label={t('project.cron')} maxLength={100} value={cron} disabled={busy} onChange={event=>setCron(event.target.value)} /><Typography.Text>{t('aiWorkspace.scheduleTimeZone')}</Typography.Text><Input aria-label={t('aiWorkspace.scheduleTimeZone')} maxLength={100} value={timezone} disabled={busy} onChange={event=>setTimezone(event.target.value)} /></Space>
    </Modal>
    <Modal open={!!review} title={t('aiWorkspace.scheduleReviewActivation')} onCancel={()=>!busy&&setReview(undefined)} onOk={()=>void activate()}
      okText={t('aiWorkspace.scheduleActivateOneShot')} cancelText={t('common.cancel')} confirmLoading={busy} okButtonProps={{disabled:!workspaceSchedulePreviewReady(review,scheduleId,now)}}>
      {review && <Space orientation="vertical" size={8} style={vertical}>
        <Alert type="warning" showIcon message={t('aiWorkspace.scheduleConsentOnce')} />
        <Descriptions size="small" column={1} items={[
          {key:'cron',label:t('project.cron'),children:<Typography.Text code style={wrap}>{review.cron} · {review.timezone}</Typography.Text>},
          {key:'next',label:t('aiWorkspace.scheduleNextTick'),children:<>{localTime(review.nextRunAt)} <Tag>{t('aiWorkspace.scheduleCountdown',{seconds:countdown(review.nextRunAt)})}</Tag></>},
          {key:'expires',label:t('aiWorkspace.bootstrapExpires'),children:localTime(review.expiresAt)},
          {key:'revision',label:t('aiWorkspace.scheduleScopeRevision'),children:review.scopeRevision},
        ]} />
        <Typography.Text strong>{t('aiWorkspace.plannedChecks')}</Typography.Text>
        {review.checks.map(check=><Typography.Text key={check.id} style={wrap}>{check.name}</Typography.Text>)}
      </Space>}
    </Modal>
  </div>;
}
