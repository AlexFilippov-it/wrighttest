import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Radio, Space, Spin, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { getEnvironments, getRun, getTest, runAllEnabledTestCases, runTestWithEnvironment } from '../api/client';
import type { Environment, Test, TestRun } from '../types';
import { StatusBadge } from '../design-system';
import { askSyntheticUploadConfirmation, checkContainsUpload } from '../utils/synthetic-upload-confirmation';
import { percent } from '../components/VisualEvidencePanel';
import { Link } from 'react-router-dom';

export const workspaceRunActive = (run: TestRun) => run.status === 'PENDING' || run.status === 'RUNNING';
const vertical = { display: 'flex', width: '100%', minWidth: 0 } as const;

export function WorkspaceRunDetails({projectId,checkId,runId,onTerminal}:{projectId:string;checkId:string;runId:string;onTerminal?:(id:string)=>void}){
  const {t}=useTranslation();
  const [detail,setDetail]=useState<TestRun>();
  const [failed,setFailed]=useState(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let current=true,timer:ReturnType<typeof setTimeout>;
    const load=async()=>{
      try{
        const result=await getRun(runId);
        if(!current)return;
        if(result.testId!==checkId||result.test?.projectId!==projectId)throw Error('Wrong Run');
        setDetail(result);setFailed(false);
        if(workspaceRunActive(result))timer=setTimeout(load,1100);else onTerminal?.(runId);
      }catch{if(current){setFailed(true);onTerminal?.(runId);}}
    };
    void load();
    return()=>{current=false;clearTimeout(timer);};
  },[projectId,checkId,runId,refresh]);
  const shown=detail?.id===runId?detail:undefined;
  return <div className="wt-workspace-run" aria-label={t('aiWorkspace.checkRuns.result')}>
    <Space orientation="vertical" size={5} style={vertical}>
      <Space wrap><Typography.Text strong>{t('aiWorkspace.checkRuns.result')}</Typography.Text>{shown&&<StatusBadge status={shown.status} label={shown.status}/>}
        {shown?.durationMs!=null&&<Typography.Text>{t('aiWorkspace.checkRuns.duration',{ms:shown.durationMs})}</Typography.Text>}
        {shown?.dataCaseName&&<Typography.Text type="secondary">{shown.dataCaseName}</Typography.Text>}
      </Space>
      {failed&&<Alert type="warning" message={t('aiWorkspace.checkRuns.detailFailed')} action={<Button size="small" onClick={()=>setRefresh(n=>n+1)}>{t('aiWorkspace.checkRuns.refresh')}</Button>}/>}
      {!shown&&!failed&&<Typography.Text type="secondary"><Spin size="small"/> {t('aiWorkspace.checkRuns.queued')}</Typography.Text>}
      {shown?.totalSteps!=null&&<Typography.Text>{t('aiWorkspace.checkRuns.progress',{current:shown.currentStep??0,total:shown.totalSteps})}</Typography.Text>}
      {shown?.error&&<Alert type="error" message={shown.error}/>}
      {shown?.stepResults?.map(step=><div key={step.index} className="wt-workspace-run"><Space wrap><StatusBadge status={step.status} label={step.status.toUpperCase()}/><Typography.Text>{step.index+1}. {t(`step.action.${step.action}`,{defaultValue:step.action})}</Typography.Text><Typography.Text type="secondary">{t('aiWorkspace.checkRuns.duration',{ms:step.durationMs})}</Typography.Text></Space>{step.visual&&<div>{t(`quality.verdict.${step.visual.status}`)} · {t('quality.diffRatio')}: {percent(step.visual.diffRatio)} · {step.visual.code}</div>}{step.accessibility&&<div>{t(`quality.verdict.${step.accessibility.verdict}`)} · {t('quality.blockingViolations')}: {step.accessibility.blockingViolationCount} · {step.accessibility.violations.map(rule=>rule.id).join(', ')}</div>}{step.file&&<div>{t(`quality.verdict.${step.file.verdict}`)} · {step.file.code}</div>}{(step.visual||step.accessibility||step.file)&&<Link to={`/runs/${runId}`}>{t('runResult.showDetails')}</Link>}{step.error&&<div><Typography.Text type="danger">{step.error}</Typography.Text></div>}</div>)}
    </Space>
  </div>;
}

export default function WorkspaceCheckRuns({ projectId,checkId,request,canRun,onScopedRun,preferredEnvironmentId,onBusyChange }: {
  projectId:string;checkId:string;request:number;canRun:boolean;preferredEnvironmentId?:string;onScopedRun?:(id:string)=>void;onBusyChange?:(busy:boolean)=>void;
}){
  const {t}=useTranslation();
  const [check,setCheck]=useState<Test>();
  const [runIds,setRunIds]=useState<string[]>([]);
  const [terminal,setTerminal]=useState<Set<string>>(new Set());
  const [initiated,setInitiated]=useState(false);
  const [startError,setStartError]=useState<string>();
  const [loading,setLoading]=useState(false);
  const [options,setOptions]=useState<Environment[]>();
  const [environment,setEnvironment]=useState<string>();
  const handled=useRef<number|undefined>(undefined),starting=useRef(false),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;onBusyChange?.(false)};},[]);
  useEffect(()=>{if(initiated)onBusyChange?.(loading||!!options||runIds.some(id=>!terminal.has(id)));},[initiated,loading,options,runIds,terminal,onBusyChange]);
  const launch=async(test:Test,env?:string)=>{
    const enabled=test.testData.map((item,index)=>({item,index})).filter(x=>x.item.enabled);
    if(test.testData.length&&!enabled.length){setStartError(t('editor.noEnabledCases'));return;}
    const hasUpload=await checkContainsUpload(test);
    if(hasUpload&&enabled.length>1){setStartError(t('quality.uploadBatchDenied'));return;}
    if(hasUpload&&!await askSyntheticUploadConfirmation(t))return;
    const ids=enabled.length>1
      ? (await runAllEnabledTestCases(checkId,env)).runs.map(run=>run.testRunId)
      : [(await runTestWithEnvironment(checkId,env,enabled[0]?.index,hasUpload)).testRunId];
    if(alive.current){setRunIds(ids);setOptions(undefined);}
  };
  const prepare=async()=>{
    if(!canRun||starting.current)return;
    starting.current=true;setInitiated(true);setLoading(true);setStartError(undefined);setRunIds([]);setTerminal(new Set());
    try{
      const test=await getTest(checkId);
      if(!alive.current)return;
      if(test.projectId!==projectId)throw Error('Wrong Check');
      setCheck(test);
      if(test.url==='about:blank'){onScopedRun?.(checkId);return;}
      const environments=await getEnvironments(projectId);
      if(!alive.current)return;
      if(environments.length){setEnvironment(environments.some(e=>e.id===preferredEnvironmentId)?preferredEnvironmentId:undefined);setOptions(environments);return;}
      // Explicit human action only; poll exactly returned Run IDs, never query history.
      await launch(test);
    }catch{if(alive.current)setStartError(t('project.checkStartFailed'));}
    finally{starting.current=false;if(alive.current)setLoading(false);}
  };
  useEffect(()=>{if(handled.current===request)return;handled.current=request;void prepare();},[request]);
  const confirm=async()=>{
    if(!options||starting.current||!canRun)return;
    starting.current=true;setLoading(true);setStartError(undefined);
    try{
      const test=await getTest(checkId);
      if(!alive.current)return;
      if(test.projectId!==projectId||test.url==='about:blank')throw Error('Wrong Check');
      if(environment&&!options.some(e=>e.id===environment&&e.projectId===projectId))throw Error('Wrong Environment');
      await launch(test,environment);
    }catch{if(alive.current)setStartError(t('project.checkStartFailed'));}
    finally{starting.current=false;if(alive.current)setLoading(false);}
  };
  if(initiated&&!loading&&!options&&!startError&&!runIds.length)return null;
  return <div className="wt-workspace-plan" aria-label={t('aiWorkspace.checkRuns.title')}>
    <Space orientation="vertical" size={8} style={vertical}>
      <Typography.Text strong>{t('aiWorkspace.checkRuns.title')}{check?' · '+check.name:''}</Typography.Text>
      {startError&&<Alert showIcon type="error" message={startError}/>}
      {loading&&<Typography.Text type="secondary"><Spin size="small"/> {t('aiWorkspace.checkRuns.starting')}</Typography.Text>}
      {runIds.map(id=><WorkspaceRunDetails key={id} projectId={projectId} checkId={checkId} runId={id} onTerminal={finished=>setTerminal(prev=>new Set([...prev,finished]))}/>)}
    </Space>
    <Modal open={!!options} title={t('authSettings.environment')} onCancel={()=>!loading&&setOptions(undefined)} onOk={()=>void confirm()} confirmLoading={loading} okText={t('aiWorkspace.projectDialogue.runCheck')}>
      <Radio.Group style={{display:'grid',gap:12}} value={environment??''} onChange={event=>setEnvironment(event.target.value||undefined)}>
        <Radio value="">{t('suites.noEnvironmentUseAsIs')}</Radio>
        {options?.map(env=><Radio key={env.id} value={env.id}>{env.name}</Radio>)}
      </Radio.Group>
      {startError&&<Alert type="error" message={startError}/>}
    </Modal>
  </div>;
}
