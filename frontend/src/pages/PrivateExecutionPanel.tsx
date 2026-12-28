
import {useEffect,useState} from 'react';
import {Alert,Button,Card,Checkbox,Input,Select,Space,Switch,Table,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {api,getDatabaseConnections} from '../api/client';
import type {DatabaseConnection} from '../types';
type Config={enabled:boolean;origins:string[];connectionIds:string[];allowSavedAuthentication:boolean;expiresAt:string|null;revision:number};
type Response={configuration:Config|null;operatorOrigins:string[];operatorConnections:Array<{id:string;name:string}>};
type Binding={logicalName:string;connectionId:string};
const initial:Config={enabled:false,origins:[],connectionIds:[],allowSavedAuthentication:false,expiresAt:null,revision:0};
export default function PrivateExecutionPanel({projectId,environmentId}:{projectId:string;environmentId:string}){
 const {t}=useTranslation();const root='/projects/'+projectId+'/environments/'+environmentId;
 const [cfg,setCfg]=useState<Config>(initial),[origins,setOrigins]=useState<string[]>([]),[eligible,setEligible]=useState<Array<{id:string;name:string}>>([]),[bindings,setBindings]=useState<Binding[]>([]),[connections,setConnections]=useState<DatabaseConnection[]>([]),[logicalName,setName]=useState(''),[connectionId,setConnection]=useState<string>(),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const load=async()=>{try{const [a,b,c]=await Promise.all([api.get<Response>(root+'/private-execution'),api.get<Binding[]>(root+'/database-bindings'),getDatabaseConnections(projectId)]);setCfg(a.data.configuration??initial);setOrigins(a.data.operatorOrigins);setEligible(a.data.operatorConnections);setBindings(b.data);setConnections(c);setError(false);}catch{setError(true);}};
 useEffect(()=>{setCfg(initial);void load();},[projectId,environmentId]);
 const save=async()=>{setBusy(true);try{
 const {enabled,origins,connectionIds,allowSavedAuthentication,expiresAt,revision}=cfg;
 const r=await api.put<Response>(root+'/private-execution',{enabled,origins,connectionIds,allowSavedAuthentication,expiresAt,revision});setCfg(r.data.configuration??initial);message.success(t('ci.saved'));
 }catch{message.error(t('ci.privateRejected'));}finally{setBusy(false);}};
 const bind=async()=>{if(!connectionId)return;try{await api.put(root+'/database-bindings',{logicalName,connectionId});setName('');setConnection(undefined);await load();}catch{message.error(t('ci.privateRejected'));}};
 return <Space direction="vertical" size="middle" style={{width:'100%'}}>
 <Card title={t('ci.privateTitle')}>
 <Space direction="vertical" style={{width:'100%'}}>
 <Alert type="info" message={t('ci.privateHelp')}/>
 {error&&<Alert type="error" message={t('ci.loadFailed')}/>}
 <Space><Switch checked={cfg.enabled} onChange={enabled=>setCfg(x=>({...x,enabled}))}/><Typography.Text>{t('ci.privateEnabled')}</Typography.Text></Space>
 <Typography.Text>{t('ci.privateOrigins')}</Typography.Text><Select aria-label={t('ci.privateOrigins')} mode="multiple" options={origins.map(value=>({value,label:value}))} value={cfg.origins} onChange={value=>setCfg(x=>({...x,origins:value}))} style={{width:'100%'}}/>
 <Typography.Text>{t('ci.privateDatabases')}</Typography.Text><Select aria-label={t('ci.privateDatabases')} mode="multiple" options={eligible.map(x=>({value:x.id,label:x.name}))} value={cfg.connectionIds} onChange={value=>setCfg(x=>({...x,connectionIds:value}))} style={{width:'100%'}}/>
 <Typography.Text>{t('ci.privateExpiry')}</Typography.Text><Input aria-label={t('ci.privateExpiry')} type="datetime-local" value={cfg.expiresAt?new Date(Date.parse(cfg.expiresAt)-new Date(cfg.expiresAt).getTimezoneOffset()*60000).toISOString().slice(0,16):''} onChange={e=>setCfg(x=>({...x,expiresAt:e.target.value?new Date(e.target.value).toISOString():null}))}/>
 <Checkbox checked={cfg.allowSavedAuthentication} onChange={e=>setCfg(x=>({...x,allowSavedAuthentication:e.target.checked}))}>{t('ci.privateAuth')}</Checkbox>
 <Button type="primary" loading={busy} disabled={cfg.enabled&&!cfg.expiresAt} onClick={()=>void save()}>{t('common.saveChanges')}</Button>
 </Space></Card>
 <Card title={t('ci.sqlBindings')}>
 <Typography.Paragraph>{t('ci.sqlBindingHelp')}</Typography.Paragraph>
 <Space wrap><Input aria-label={t('ci.logicalName')} placeholder={t('ci.logicalName')} value={logicalName} onChange={e=>setName(e.target.value)}/><Select aria-label={t('ci.connection')} value={connectionId} options={connections.map(c=>({value:c.id,label:c.name}))} style={{minWidth:200}} onChange={setConnection}/><Button disabled={!connectionId||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(logicalName)} onClick={()=>void bind()}>{t('common.saveChanges')}</Button></Space>
 <Table rowKey="logicalName" dataSource={bindings} pagination={false} columns={[{title:t('ci.logicalName'),dataIndex:'logicalName'},{title:t('ci.connection'),render:(_,b)=>connections.find(c=>c.id===b.connectionId)?.name??b.connectionId}]}/>
 </Card></Space>;
}
