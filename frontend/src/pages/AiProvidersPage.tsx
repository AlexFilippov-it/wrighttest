import {useEffect,useState} from 'react';
import {Alert,AutoComplete,Button,Checkbox,Col,Form,Input,InputNumber,Modal,Popconfirm,Row,Select,Space,Table,Tag,Typography,message} from 'antd';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../context/AuthContext';
import {PageHeader,SectionCard,LoadingState,ErrorState,EmptyState} from '../design-system';
import {createAiProvider,deleteAiProvider,getAiProviders,listAiProviderModels,setDefaultAiProvider,testAiProvider,updateAiProvider} from '../api/client';
import {AI_PRESETS,AI_PRESET_URLS,aiErrorCode,type AiProvider,type AiProviderInput,type AiPreset} from '../utils/ai-providers';

type Draft=AiProviderInput&{removeKey?:boolean};
const initial:Draft={name:'',preset:'CUSTOM',baseUrl:'',model:'',timeoutMs:60000,maxTokens:2048};
export default function AiProvidersPage(){
 const {t}=useTranslation();const {isSystemAdmin}=useAuth();const [data,setData]=useState<{providers:AiProvider[];defaultId:string|null}>();const [failed,setFailed]=useState(false);const [busy,setBusy]=useState(false);const [active,setActive]=useState<string>();const [open,setOpen]=useState(false);const [editing,setEditing]=useState<AiProvider>();const [models,setModels]=useState<string[]>([]);const [form]=Form.useForm<Draft>();const [defaultId,setDefaultId]=useState<string|null>(null);
 const reload=async()=>{setFailed(false);try{const next=await getAiProviders();setData(next);setDefaultId(next.defaultId);}catch{setFailed(true);}};
 useEffect(()=>{if(isSystemAdmin)void reload();},[isSystemAdmin]);
 const error=(e:unknown)=>{const details=(e as {response?:{data?:{providerStatus?:number;providerCode?:string;providerParam?:string}}})?.response?.data;const status=details?.providerStatus;const detail=Number.isInteger(status)&&status!>=400&&status!<=599?` ${t('aiProvider.error.httpStatus',{status})}${details?.providerParam?` · ${details.providerParam}`:''}`:'';message.error(t(`aiProvider.error.${aiErrorCode(e)}`)+detail);};
 const edit=(row?:AiProvider,available:string[]=[])=>{setEditing(row);setModels(available);form.resetFields();form.setFieldsValue(row?{name:row.name,preset:row.preset,baseUrl:row.baseUrl,model:row.model,timeoutMs:row.timeoutMs,maxTokens:row.maxTokens,apiKey:undefined,removeKey:false}:initial);setOpen(true);};
 const save=async(draft:Draft)=>{setBusy(true);try{const {removeKey,apiKey,...fields}=draft;const input={...fields,...(removeKey?{apiKey:null}:apiKey?{apiKey}: {})};if(editing)await updateAiProvider(editing.id,{...input,revision:editing.revision});else await createAiProvider(input);setOpen(false);form.resetFields();await reload();message.success(t('aiProvider.saved'));}catch(e){error(e);}finally{setBusy(false);}};
 const list=async(row:AiProvider)=>{setActive(row.id);try{const {models:available}=await listAiProviderModels(row.id);edit(row,available);if(!available.length)message.info(t('aiProvider.noModels'));}catch(e){error(e);}finally{setActive(undefined);}};
 const test=async(row:AiProvider)=>{setActive(row.id);try{const result=await testAiProvider(row.id);message.success(t('aiProvider.connected',{ms:result.durationMs}));}catch(e){error(e);}finally{setActive(undefined);}};
 const remove=async(row:AiProvider)=>{setActive(row.id);try{await deleteAiProvider(row.id);await reload();message.success(t('aiProvider.deleted'));}catch(e){error(e);}finally{setActive(undefined);}};
 if(!isSystemAdmin)return <SectionCard><EmptyState title={t('aiProvider.adminOnly')}/></SectionCard>;
 return <Space orientation="vertical" size={12} style={{display:'flex'}}><PageHeader title={t('aiProvider.title')} description={t('aiProvider.description')} actions={<Button type="primary" onClick={()=>edit()}>{t('aiProvider.add')}</Button>}/>
 <Alert type="info" showIcon message={t('aiProvider.destinationHint')}/>
 {failed?<ErrorState title={t('aiProvider.error.UNAVAILABLE')} onRetry={()=>void reload()} retryLabel={t('common.tryAgain')}/>:!data?<LoadingState rows={3} label={t('common.loading')}/>:<>
 <SectionCard title={t('aiProvider.default')} description={t('aiProvider.defaultHint')}><Space wrap><Select aria-label={t('aiProvider.default')} placeholder={t('aiProvider.noDefault')} value={defaultId??undefined} allowClear style={{minWidth:240,maxWidth:'100%'}} options={data.providers.map(p=>({value:p.id,label:`${p.name} · ${p.model}`}))} onChange={value=>setDefaultId(value??null)}/><Button disabled={busy||defaultId===data.defaultId} loading={busy} onClick={async()=>{setBusy(true);try{await setDefaultAiProvider(defaultId);await reload();message.success(t('aiProvider.saved'));}catch(e){error(e);}finally{setBusy(false);}}}>{t('common.saveChanges')}</Button></Space></SectionCard>
 <SectionCard title={t('aiProvider.connections')}>
 {!data.providers.length?<EmptyState title={t('aiProvider.empty')} description={t('aiProvider.description')}/>:<Table<AiProvider> rowKey="id" size="small" dataSource={data.providers} pagination={{pageSize:10,hideOnSinglePage:true}} scroll={{x:1050}} columns={[
 {title:t('aiProvider.name'),width:180,render:(_,row)=><Space orientation="vertical" size={2}><Typography.Text strong>{row.name}</Typography.Text><Space wrap><Tag>{row.preset}</Tag>{row.id===data.defaultId&&<Tag color="blue">{t('aiProvider.default')}</Tag>}</Space></Space>},
 {title:t('aiProvider.baseUrl'),width:225,render:(_,row)=><Typography.Text style={{overflowWrap:'anywhere'}}>{row.baseUrl}</Typography.Text>},
 {title:t('aiProvider.model'),width:135,dataIndex:'model'},
 {title:t('aiProvider.apiKey'),width:180,render:(_,row)=><Tag color={row.hasApiKey?'green':'default'}>{t(row.hasApiKey?'aiProvider.keyStored':'aiProvider.noKey')}</Tag>},
 {title:t('common.actions'),width:330,render:(_,row)=><Space wrap><Button size="small" onClick={()=>edit(row)}>{t('common.edit')}</Button><Button size="small" loading={active===row.id} disabled={Boolean(active)} onClick={()=>void list(row)}>{t('aiProvider.models')}</Button><Button size="small" disabled={Boolean(active)} title={t('aiProvider.test')} onClick={()=>void test(row)}>{t('aiProvider.testShort')}</Button><Popconfirm title={t('aiProvider.deleteConfirm')} onConfirm={()=>void remove(row)}><Button size="small" danger disabled={Boolean(active)}>{t('common.delete')}</Button></Popconfirm></Space>}
 ]}/>}</SectionCard></>}
 <Modal title={t(editing?'aiProvider.edit':'aiProvider.add')} open={open} forceRender onCancel={()=>{if(!busy){setOpen(false);form.resetFields();}}} footer={null} width={680}>
 <Form form={form} layout="vertical" onFinish={save} disabled={busy} preserve={false} initialValues={initial}>
 <Row gutter={[12,0]}><Col xs={24} sm={12}><Form.Item name="name" label={t('aiProvider.name')} rules={[{required:true}]}><Input maxLength={80}/></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="preset" label={t('aiProvider.preset')}><Select options={AI_PRESETS.map(value=>({value,label:t(`aiProvider.preset.${value}`)}))} onChange={(v:AiPreset)=>{form.setFieldValue('baseUrl',AI_PRESET_URLS[v]);}}/></Form.Item></Col></Row>
 <Form.Item name="baseUrl" label={t('aiProvider.baseUrl')} rules={[{required:true}]} extra={t('aiProvider.baseUrlHint')}><Input placeholder={t('aiProvider.baseUrlExample')} maxLength={512}/></Form.Item>
 <Form.Item name="model" label={t('aiProvider.model')} rules={[{required:true}]} extra={t('aiProvider.manualModel')}><AutoComplete options={models.map(value=>({value}))} filterOption={(input,option)=>String(option?.value).toLowerCase().includes(input.toLowerCase())}><Input maxLength={160}/></AutoComplete></Form.Item>
 <Form.Item name="apiKey" label={t('aiProvider.apiKey')} extra={t(editing?.hasApiKey?'aiProvider.keepKey':'aiProvider.keyOptional')}><Input.Password autoComplete="new-password" maxLength={4096}/></Form.Item>
 {editing?.hasApiKey&&<Form.Item name="removeKey" valuePropName="checked"><Checkbox>{t('aiProvider.removeKey')}</Checkbox></Form.Item>}
 <Row gutter={[12,0]}><Col xs={24} sm={12}><Form.Item name="timeoutMs" label={t('aiProvider.timeout')} rules={[{required:true}]}><InputNumber min={1000} max={120000} step={1000} style={{width:'100%'}}/></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="maxTokens" label={t('aiProvider.maxTokens')} rules={[{required:true}]}><InputNumber min={128} max={8192} style={{width:'100%'}}/></Form.Item></Col></Row>
 <Space><Button type="primary" htmlType="submit" loading={busy}>{t('common.saveChanges')}</Button><Button onClick={()=>{setOpen(false);form.resetFields();}}>{t('common.cancel')}</Button></Space></Form></Modal></Space>;
}
