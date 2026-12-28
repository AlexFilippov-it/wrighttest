
import {useEffect,useState} from 'react';
import {Button,Space,Tag,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {api} from '../api/client';
type SafeSummary={verdict:string;ciMetadata?:{source?:string;provider?:string;commit?:string;ref?:string}};
export default function RunReportButtons({id,kind}:{id:string;kind:'check'|'suite'}){
 const {t}=useTranslation();const [summary,setSummary]=useState<SafeSummary>();
 const route='/v1/reports/'+kind+'/'+encodeURIComponent(id);
 useEffect(()=>{let active=true;void api.get<SafeSummary>(route).then(r=>{if(active)setSummary(r.data);}).catch(()=>{});return()=>{active=false;};},[route]);
 async function download(format:'junit'|'allure'){
  try{const r=await api.get(route,{params:{format},responseType:'blob'});const url=URL.createObjectURL(r.data);const a=document.createElement('a');a.href=url;a.download=format==='junit'?'junit.xml':'allure-results.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}catch{message.error(t('ci.reportFailed'));}
 }
 return <Space wrap>
  {summary?.ciMetadata?.commit&&<Typography.Text type="secondary">{summary.ciMetadata.provider??summary.ciMetadata.source} · {summary.ciMetadata.commit} · {summary.ciMetadata.ref}</Typography.Text>}
  {summary&&<Tag color={summary.verdict==='PASS'?'green':summary.verdict==='PENDING'?'blue':'red'}>{summary.verdict}</Tag>}
  <Button disabled={!summary||summary.verdict==='PENDING'} onClick={()=>void download('junit')}>{t('ci.junit')}</Button>
  <Button disabled={!summary||summary.verdict==='PENDING'} onClick={()=>void download('allure')}>{t('ci.allure')}</Button>
 </Space>;
}
