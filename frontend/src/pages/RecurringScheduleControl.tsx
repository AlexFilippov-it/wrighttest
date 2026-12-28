
import {useEffect,useState} from 'react';
import {Alert,Button,Modal,Space,Tag,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {api} from '../api/client';
type Preview={enabled:boolean;reactivationBlocked?:boolean;version?:string;cron?:string;timezone?:string;nextRunAt?:string;expiresAt?:string;checks?:Array<{id:string;name:string}>};
export default function RecurringScheduleControl({scheduleId,canManage}:{scheduleId:string;canManage:boolean}){
 const {t}=useTranslation(),base='/schedules/'+encodeURIComponent(scheduleId)+'/recurring';
 const [preview,setPreview]=useState<Preview>(),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[available,setAvailable]=useState(false);
 const load=async()=>{try{const r=await api.get<Preview>(base);setPreview(r.data);setAvailable(true);}catch{setAvailable(false);}};
 useEffect(()=>{if(canManage)void load();},[scheduleId,canManage]);
 if(!canManage||!available||!preview)return null;
 const activate=async()=>{if(!preview.version)return;setBusy(true);try{await api.post(base,{version:preview.version,confirmed:true});setReview(false);await load();}catch{message.error(t('ci.privateRejected'));}finally{setBusy(false);}};
 const pause=async()=>{setBusy(true);try{await api.delete(base);await load();}catch{message.error(t('ci.privateRejected'));}finally{setBusy(false);}};
 return <Space direction="vertical" style={{width:'100%'}}>
 <Space wrap><Tag color={preview.enabled?'green':'default'}>{preview.enabled?t('ci.recurringActive'):t('ci.recurringDraft')}</Tag>
 {preview.nextRunAt&&<Typography.Text>{t('ci.nextRun')}: {new Date(preview.nextRunAt).toLocaleString()} · {preview.timezone}</Typography.Text>}
 {preview.enabled?<Button danger loading={busy} onClick={()=>void pause()}>{t('ci.pause')}</Button>:<Button type="primary" disabled={!preview.version} onClick={()=>setReview(true)}>{t('ci.reviewRecurring')}</Button>}
 </Space>
 {preview.reactivationBlocked&&<Alert type="info" message={t('ci.recurringNeedsAuthorization')}/>}
 <Modal open={review} title={t('ci.reviewRecurring')} onCancel={()=>setReview(false)} onOk={()=>void activate()} confirmLoading={busy} okText={t('ci.enableRecurring')}>
 <Alert type="warning" message={t('ci.recurringNotice')}/><Typography.Paragraph>{preview.cron} · {preview.timezone}</Typography.Paragraph>
 {preview.checks?.map(c=><Typography.Paragraph key={c.id}>{c.name}</Typography.Paragraph>)}
 </Modal>
 </Space>
}
