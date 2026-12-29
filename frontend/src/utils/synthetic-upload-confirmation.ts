import { Modal } from 'antd';
import type { TFunction } from 'i18next';
import { getSharedBlocks, getTest } from '../api/client';
import type { Step, Test } from '../types';

// Human-triggered single Check only. No recurring/suite/batch consumer uses this helper.
// Fetch current definitions, not historical Run snapshots, before consent.
export async function checkContainsUpload(check: Pick<Test,'steps'|'projectId'>): Promise<boolean> {
  if(check.steps.some(step=>step.action==='uploadFile'))return true;
  if(!check.steps.some(step=>step.action==='sharedBlockRef'))return false;
  const blocks=await getSharedBlocks(check.projectId);
  const visited=new Set<string>();
  const has=(steps:Step[]):boolean=>steps.some(step=>{
    if(step.action==='uploadFile')return true;
    if(step.action!=='sharedBlockRef'||!step.sharedBlockId||visited.has(step.sharedBlockId))return false;
    visited.add(step.sharedBlockId);
    const block=blocks.find(b=>b.id===step.sharedBlockId);
    if(!block)throw Error('Missing shared block');
    return has(block.steps);
  });
  return has(check.steps);
}
export function askSyntheticUploadConfirmation(t:TFunction):Promise<boolean>{
  return new Promise(resolve=>Modal.confirm({title:t('quality.confirmUploadTitle'),content:t('quality.confirmUploadText'),okText:t('quality.confirmUpload'),cancelText:t('common.cancel'),onOk:()=>resolve(true),onCancel:()=>resolve(false)}));
}
export async function confirmManualUpload(testId:string,t:TFunction):Promise<boolean|null>{
  const check=await getTest(testId);
  if(!await checkContainsUpload(check))return false;
  return await askSyntheticUploadConfirmation(t)?true:null;
}
