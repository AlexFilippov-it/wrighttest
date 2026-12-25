import { Alert, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DraftSection, WorkspacePlanningDraft } from '../utils/workspace-planning';

const vertical = { display: 'flex', width: '100%', minWidth: 0 } as const;
const wrap = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;

const record = (value:unknown):Record<string,unknown> => value && typeof value==='object' && !Array.isArray(value)?value as Record<string,unknown>:{};
function ValidPreview({section}:{section:DraftSection}) {
  const {t}=useTranslation();
  const preview=record(section.preview);
  if(['BROWSER','HTTP','SQL'].includes(section.kind)&&Array.isArray(preview.steps))return <div style={{marginTop:4}}>
    {typeof preview.name==='string' && <Typography.Text strong style={wrap}>{preview.name} · </Typography.Text>}
    <Typography.Text type="secondary">{t('aiWorkspace.draftSteps',{count:preview.steps.length})}</Typography.Text>
    {preview.steps.map((raw,index)=>{const step=record(raw);return <div className="wt-workspace-exact-step" key={index}><Typography.Text>{index+1}. {t(`step.action.${String(step.action)}`,{defaultValue:String(step.action??'')})}</Typography.Text>{typeof step.expected==='string' && <Typography.Text style={wrap}> · {t('aiWorkspace.diagnosis.expected')}: {step.expected}</Typography.Text>}{Array.isArray(step.assertions)&&step.assertions.length>0&&<Typography.Text type="secondary"> · {t('aiWorkspace.draftAssertions',{count:step.assertions.length})}</Typography.Text>}</div>;})}
  </div>;
  if(section.kind==='SCHEDULE'&&typeof preview.cron==='string')return <Typography.Paragraph style={{...wrap,margin:'4px 0'}}>{String(preview.name??'')} · {preview.cron} · {String(preview.timezone??'')} · {t('aiWorkspace.scheduleDraft')}</Typography.Paragraph>;
  if(section.kind==='SUITE'&&Array.isArray(preview.checkIds))return <Typography.Paragraph style={{...wrap,margin:'4px 0'}}>{String(preview.name??'')} · {t('aiWorkspace.draftChecks',{count:preview.checkIds.length})}</Typography.Paragraph>;
  if((section.kind==='VARIABLES'||section.kind==='DEPENDENCIES')&&Array.isArray(section.preview))return <Typography.Paragraph type="secondary" style={{margin:'4px 0'}}>{t('aiWorkspace.draftItems',{count:section.preview.length})}</Typography.Paragraph>;
  return null;
}

export default function WorkspacePlanningDraftPanel({ draft, expanded }: { draft: WorkspacePlanningDraft; expanded: boolean }) {
  const { t } = useTranslation();
  const invalid = draft.sections.filter(section=>section.status === 'ERROR').length;
  const covered = draft.requirements.filter(requirement=>requirement.status === 'COVERED').length;
  const labels = new Map(draft.sections.map(section=>[section.id,section.title]));
  const reason = (value: string) => t(`aiWorkspace.draftReason.${value}`, {defaultValue:value});
  const kindLabel = (value: string) => t(`aiWorkspace.draftKind.${value}`, {defaultValue:value});
  return <details className="wt-workspace-plan" key={draft.phase + ':' + expanded} open={expanded}>
    <summary><Typography.Text strong>{t('aiWorkspace.draftTitle')}</Typography.Text> <Tag color={draft.phase === 'READY' ? 'success' : draft.phase === 'BLOCKED' ? 'warning' : 'processing'}>{t(`aiWorkspace.draftPhase.${draft.phase}`)}</Tag></summary>
    <Space orientation="vertical" size={8} style={vertical}>
      <Space wrap size={4}>
        <Typography.Text type="secondary">{t('aiWorkspace.draftCoverage',{covered,total:draft.requirements.length})}</Typography.Text>
        <Typography.Text type="secondary">{t('aiWorkspace.draftSectionCoverage',{valid:draft.sections.length-invalid,total:draft.sections.length})}</Typography.Text>
        <Typography.Text type="secondary">{t('aiWorkspace.draftAttempt',{attempt:draft.attempts,max:2})}</Typography.Text>
      </Space>
      {draft.phase === 'REPAIRING' && <Alert showIcon type="info" message={t('aiWorkspace.draftRepairHint')} />}
      {draft.phase === 'BLOCKED' && <Alert showIcon type="warning" message={t('aiWorkspace.draftBlockedHint')} description={draft.question} />}
      {!!draft.reasonCodes.length && <Space wrap size={4}>{draft.reasonCodes.map((item,index)=><Tag key={item+index} color="gold" style={wrap}>{reason(item)}</Tag>)}</Space>}
      {!!draft.requirements.length && <>
        <Typography.Text strong>{t('aiWorkspace.draftRequirements')}</Typography.Text>
        {draft.requirements.map(requirement=><div key={requirement.id} className="wt-workspace-exact-step">
          <Space wrap size={4}><Tag color={requirement.status==='COVERED'?'success':'warning'}>{t(`aiWorkspace.draftRequirementStatus.${requirement.status}`)}</Tag><Typography.Text type="secondary">{kindLabel(requirement.kind)}</Typography.Text></Space>
          <Typography.Paragraph style={{...wrap,margin:'2px 0'}}>{requirement.description || requirement.quote}</Typography.Paragraph>
          {requirement.quote && requirement.quote !== requirement.description && <Typography.Text type="secondary" style={wrap}>{requirement.quote}</Typography.Text>}
          {labels.get(requirement.sectionId) && <Typography.Paragraph type="secondary" style={{...wrap,margin:0}}>{t('aiWorkspace.draftLinkedSection')}: {labels.get(requirement.sectionId)}</Typography.Paragraph>}
        </div>)}
      </>}
      {!!draft.sections.length && <>
        <Typography.Text strong>{t('aiWorkspace.draftSections')}</Typography.Text>
        {draft.sections.map(section=><div key={section.id} className="wt-workspace-plan-check">
          <Space wrap size={4}><Tag color={section.status==='VALID'?'success':'error'}>{t(`aiWorkspace.draftSectionStatus.${section.status}`)}</Tag><Typography.Text strong style={wrap}>{section.title || kindLabel(section.kind)}</Typography.Text></Space>
          {!!section.reasonCodes.length && <div style={{marginTop:4}}>{section.reasonCodes.map((item,index)=><Tag key={item+index} color="error" style={wrap}>{reason(item)}</Tag>)}</div>}
          {section.status==='VALID' && section.preview !== undefined && <><ValidPreview section={section}/><details style={{marginTop:4}}><summary>{t('aiWorkspace.draftSectionDetails')}</summary><pre style={{...wrap,margin:4,maxHeight:240,overflow:'auto',fontSize:12}}>{JSON.stringify(section.preview,null,2)}</pre></details></>}
        </div>)}
      </>}
    </Space>
  </details>;
}
