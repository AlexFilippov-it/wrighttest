import { Alert, Collapse, Descriptions, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { AccessibilityResult, FileResult, Step, VisualResult } from '../types';
import VisualEvidencePanel, { VisualMetrics } from './VisualEvidencePanel';

type Details = { visual?: VisualResult; accessibility?: AccessibilityResult; file?: FileResult };
export default function QualityRunDetails({result,step,projectId,testId,environmentId,canApprove}:{result:Details;step?:Step;projectId?:string;testId?:string;environmentId?:string;canApprove?:boolean}){
  const {t}=useTranslation();
  const visual=result.visual,a11y=result.accessibility,file=result.file;
  const groups=['violations','passes','incomplete','inapplicable'] as const;
  return <Space direction="vertical" size={12} style={{width:'100%',minWidth:0}}>
    {visual&&<><VisualMetrics result={visual}/>{step?.visual&&<Descriptions size="small" column={1} items={[{key:'masks',label:t('quality.maskSelectors'),children:step.visual.masks?.length?step.visual.masks.map((mask,index)=><div key={index}><Typography.Text code style={{overflowWrap:'anywhere'}}>{mask}</Typography.Text></div>):'—'},{key:'threshold',label:t('quality.diffRatioPercent'),children:(step.visual.maxDiffRatio*100)+'%'},{key:'pixel',label:t('quality.pixelThreshold'),children:step.visual.pixelThreshold}]}/>}{visual.imageEvidence==='AVAILABLE'&&<VisualEvidencePanel result={visual} projectId={projectId} testId={testId} environmentId={environmentId} stepInstanceId={step?.stepInstanceId} canApprove={canApprove}/>}</>}
    {a11y&&<>
      <Space wrap><Tag color={a11y.verdict==='PASS'?'success':a11y.verdict==='FAIL'?'error':'warning'}>{t(`quality.verdict.${a11y.verdict}`)}</Tag>{a11y.code&&<Typography.Text code>{a11y.code}</Typography.Text>}</Space>
      <Descriptions size="small" column={{xs:1,sm:2}} items={[
        {key:'version',label:t('quality.engineVersion'),children:`axe-core ${a11y.engineVersion}`},
        {key:'scope',label:t('quality.captureScope'),children:t(a11y.scope==='region'?'quality.element':'quality.documentDefault')},
        {key:'tags',label:t('quality.ruleTags'),children:a11y.tags.join(', ')},
        {key:'impacts',label:t('quality.blockingImpacts'),children:a11y.blockingImpacts.map(impact=>t(`quality.impact.${impact}`)).join(', ')},
        {key:'rules',label:t('quality.rulesTested'),children:a11y.effectiveRules.length},
        {key:'blocking',label:t('quality.blockingViolations'),children:a11y.blockingViolationCount}
      ]}/>
      <Collapse size="small" defaultActiveKey={['violations','incomplete']} items={groups.map(group=>({key:group,label:`${t(`quality.${group}`)} (${a11y[group].length})`,children:a11y[group].length?<Space direction="vertical" style={{width:'100%'}}>{a11y[group].map(rule=><div key={rule.id} style={{overflowWrap:'anywhere',borderBottom:'1px solid #e8edf2',paddingBottom:6}}><Space wrap><Typography.Text strong>{rule.id}</Typography.Text>{rule.impact&&<Tag color={['critical','serious'].includes(rule.impact)?'red':'default'}>{t(`quality.impact.${rule.impact}`)}</Tag>}<Typography.Text>{t('quality.affectedCount',{count:rule.count})}</Typography.Text></Space><div>{rule.description}</div>{rule.paths.map((path,index)=><div key={index}><Typography.Text code style={{overflowWrap:'anywhere'}}>{path}</Typography.Text></div>)}</div>)}</Space>:<Typography.Text type="secondary">—</Typography.Text>}))}/>
      <Alert type={a11y.verdict==='ERROR'?'warning':'info'} showIcon message={t('quality.accessibilityWarning')} description={<ul style={{paddingInlineStart:20,margin:0}}>{a11y.limitations.map(item=><li key={item}>{t(`quality.limitation.${item}`,{defaultValue:item})}</li>)}</ul>}/>
    </>}
    {file&&<>
      <Space wrap><Tag color={file.verdict==='PASS'?'success':file.verdict==='FAIL'?'error':'warning'}>{t(`quality.verdict.${file.verdict}`)}</Tag><Typography.Text code>{file.code}</Typography.Text></Space>
      <Descriptions size="small" column={{xs:1,sm:2}} items={[
        {key:'kind',label:t('quality.fileOperation'),children:t(file.kind==='UPLOAD'?'step.action.uploadFile':'step.action.downloadAssert')},
        {key:'size',label:t('quality.fileSize'),children:typeof file.sizeBytes==='number'?t('quality.bytes',{size:file.sizeBytes.toLocaleString()}):'—'},
        {key:'name',label:t('quality.filenameMatched'),children:file.filenameMatched===undefined?t('quality.notVerified'):t(file.filenameMatched?'common.passed':'common.failed')},
        {key:'hash',label:t('quality.hashMatched'),children:file.hashMatched===undefined?t('quality.notVerified'):t(file.hashMatched?'common.passed':'common.failed')},
        {key:'mime',label:t('quality.mime'),children:t('quality.notVerified')}
      ]}/>
      <Typography.Text type="secondary">{t('quality.fileEvidenceMetadata')}</Typography.Text>
    </>}
  </Space>;
}
