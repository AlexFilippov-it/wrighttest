import axe from 'axe-core';
import type { Locator, Page, CDPSession } from 'playwright';

export const accessibilityTags = ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22a','wcag22aa'] as const;
export const accessibilityImpacts = ['minor','moderate','serious','critical'] as const;
export type AccessibilityTag = typeof accessibilityTags[number];
export type AccessibilityImpact = typeof accessibilityImpacts[number];
export type AccessibilityAuditConfig = {tags: AccessibilityTag[]; blockingImpacts: AccessibilityImpact[]};
export type AccessibilityResultRule = {id:string; impact:AccessibilityImpact|null; description:string; count:number; paths:string[]};
export type AccessibilityAuditReport = {
  version:1; engine:'axe-core'; engineVersion:string; profile:'wcag-tags'; tags:AccessibilityTag[];
  blockingImpacts:AccessibilityImpact[]; effectiveRules:string[]; scope:'document'|'region';
  verdict:'PASS'|'FAIL'|'ERROR'; code:'A11Y_VIOLATION'|'A11Y_SCAN_ERROR'|null;
  violations:AccessibilityResultRule[]; passes:AccessibilityResultRule[]; incomplete:AccessibilityResultRule[]; inapplicable:AccessibilityResultRule[];
  limitations:string[]; blockingViolationCount:number;
};
const groups=['violations','passes','incomplete','inapplicable'] as const;
const MAX_NODES=6000, MAX_TIMEOUT=20000, MAX_PATHS=3, MAX_DEPTH=36;
const pathPattern=/^:root(?: > :nth-child\([1-9][0-9]{0,3}\)| ::shadow){0,36}$/;
const baseLimitations=['AUTOMATED_ONLY_MANUAL_REVIEW_REQUIRED','TOP_DOCUMENT_ONLY','CLOSED_SHADOW_ROOTS_NOT_COVERED'];
/** All page-derived values are bounded structural indices, never DOM markup, names,
 * attributes, text, URL, check data, or axe failureSummary. Descriptions are from
 * the local immutable package, not the inspected document. */
export async function auditAccessibility(page:Page, config:AccessibilityAuditConfig, locator?:Locator, timeoutMs=MAX_TIMEOUT):Promise<AccessibilityAuditReport>{
  const report:AccessibilityAuditReport={version:1,engine:'axe-core',engineVersion:axe.version,profile:'wcag-tags',tags:[],blockingImpacts:[],effectiveRules:[],scope:locator?'region':'document',verdict:'ERROR',code:'A11Y_SCAN_ERROR',violations:[],passes:[],incomplete:[],inapplicable:[],limitations:[...baseLimitations],blockingViolationCount:0};
  if(!config || !Array.isArray(config.tags) || !Array.isArray(config.blockingImpacts) || !config.tags.length || !config.blockingImpacts.length || config.tags.length>accessibilityTags.length || config.blockingImpacts.length>accessibilityImpacts.length || new Set(config.tags).size!==config.tags.length || new Set(config.blockingImpacts).size!==config.blockingImpacts.length || config.tags.some(t=>!accessibilityTags.includes(t)) || config.blockingImpacts.some(i=>!accessibilityImpacts.includes(i))){report.limitations.push('INVALID_CONFIGURATION');return report;}
  report.tags=[...config.tags];report.blockingImpacts=[...config.blockingImpacts];
  const rules=axe.getRules(config.tags).filter(rule=>(rule as {enabled?:boolean}).enabled!==false);
  // getRules returns the actual installed rule catalog. Never invent rule IDs or silently drop a requested tag.
  const metadata=new Map(rules.map(r=>[r.ruleId,r]));
  if(!rules.length||rules.length>200||config.tags.some(t=>!rules.some(r=>r.tags.includes(t)))){report.limitations.push('UNSUPPORTED_TAG');return report;}
  report.effectiveRules=[...metadata.keys()].sort();
  const budget=Math.min(MAX_TIMEOUT,Math.max(1,Number.isFinite(timeoutMs)?timeoutMs:MAX_TIMEOUT));
  const deadline=Date.now()+budget; let session:CDPSession|undefined; let timer:ReturnType<typeof setTimeout>|undefined;let stopped=false;
  const work=async()=>{
    const initialUrl=page.url();const origin=new URL(initialUrl);if(!['http:','https:'].includes(origin.protocol))throw new Error('UNSUPPORTED_DOCUMENT');
    let regionPath:number[]|null=null;
    if(locator){
      const handle=await locator.elementHandle({timeout:Math.max(1,deadline-Date.now())});
      if(!handle)throw new Error('REGION_UNAVAILABLE');
      try{
        if(await handle.ownerFrame()!==page.mainFrame())throw new Error('FRAME_REGION_UNSUPPORTED');
        // Negative marker crosses an open shadow root; no CSS/attribute values travel.
        regionPath=await handle.evaluate(node=>{const out:number[]=[];let current:Element|null=node;
          while(current&&current!==document.documentElement&&out.length<36){const parent:Element|null=current.parentElement;
            if(parent){out.unshift(Array.prototype.indexOf.call(parent.children,current)+1);current=parent;}
            else {const root=current.getRootNode();if(!(root instanceof ShadowRoot)||root.mode!=='open')return null;out.unshift(-1,Array.prototype.indexOf.call(root.children,current)+1);current=root.host;}}
          return current===document.documentElement?out:null;});
      }finally{await handle.dispose().catch(()=>{});}
      if(!regionPath||regionPath.length>MAX_DEPTH||regionPath.some(n=>!Number.isInteger(n)||n===0||n < -1||n>9999))throw new Error('REGION_UNAVAILABLE');
    }
    if(stopped)return;
    session=await page.context().newCDPSession(page);
    if(stopped){await session.detach().catch(()=>{});return;}
    const tree=await session.send('Page.getFrameTree');
    if(page.url()!==initialUrl||tree.frameTree.frame.url.split('#',1)[0]!==initialUrl.split('#',1)[0])throw new Error('DOCUMENT_CHANGED');
    const world=await session.send('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:'wrighttest-accessibility-audit',grantUniveralAccess:false});
    const contextId=world.executionContextId;
    // CDP isolated execution world prevents page JavaScript from replacing axe or
    // overriding the normalizer. No page-supplied script or external injection.
    const injected=await session.send('Runtime.evaluate',{contextId,expression:axe.source,returnByValue:false,silent:true,timeout:Math.max(1,deadline-Date.now())});
    if(injected.exceptionDetails)throw new Error('ENGINE_INIT_FAILED');
    const scan=await session.send('Runtime.evaluate',{contextId,returnByValue:true,awaitPromise:true,silent:true,timeout:Math.max(1,deadline-Date.now()),expression:`(async()=>{
      const indices=${JSON.stringify(regionPath)}, ids=${JSON.stringify(report.effectiveRules)}, budget=${MAX_NODES};
      let root=document.documentElement;if(!root)throw Error('document');
      if(indices)for(const n of indices){root=n===-1?root.shadowRoot:root.children[n-1];if(!root)throw Error('region');}
      const target=indices?root:document;
      let count=0,frames=0;const pending=[root];while(pending.length){const el=pending.pop();if(++count>budget)throw Error('node budget');if(el.localName==='iframe'||el.localName==='frame')frames++;for(const child of el.children)pending.push(child);if(el.shadowRoot)for(const child of el.shadowRoot.children)pending.push(child);}
      const path=(node)=>{if(!(node instanceof Element))return null;const p=[];let el=node;while(el&&el!==document.documentElement&&p.length<${MAX_DEPTH}){const parent=el.parentElement;if(parent){const i=Array.prototype.indexOf.call(parent.children,el)+1;if(i<1||i>9999)return null;p.unshift(' > :nth-child('+i+')');el=parent;}else{const r=el.getRootNode();if(!(r instanceof ShadowRoot)||r.mode!=='open')return null;const i=Array.prototype.indexOf.call(r.children,el)+1;if(i<1||i>9999)return null;p.unshift(' ::shadow',' > :nth-child('+i+')');el=r.host;}}return el===document.documentElement&&p.length<=${MAX_DEPTH}?':root'+p.join(''):null;};
      const out=await globalThis.axe.run(target,{runOnly:{type:'rule',values:ids},iframes:false,elementRef:true,resultTypes:['violations','passes','incomplete','inapplicable']});
      const normalized={frames,engineVersion:out.testEngine.version};for(const group of ${JSON.stringify(groups)})normalized[group]=out[group].map(rule=>({id:rule.id,impact:rule.impact??null,count:rule.nodes.length,paths:rule.nodes.slice(0,${MAX_PATHS}).map(node=>path(node.element)).filter(Boolean)}));return normalized;
    })()`});
    if(stopped)return;
    const after=await session.send('Page.getFrameTree');
    if(stopped)return;
    if(page.url()!==initialUrl||after.frameTree.frame.id!==tree.frameTree.frame.id||after.frameTree.frame.loaderId!==tree.frameTree.frame.loaderId)throw new Error('DOCUMENT_CHANGED');
    if(scan.exceptionDetails||!scan.result.value||typeof scan.result.value!=='object')throw new Error('ENGINE_SCAN_FAILED');
    const result=scan.result.value as Record<string,unknown>;
    if(result.engineVersion!==axe.version||typeof result.frames!=='number'||!Number.isInteger(result.frames)||result.frames<0||result.frames>MAX_NODES)throw new Error('INVALID_ENGINE_RESULT');
    if(result.frames)report.limitations.push('IFRAME_CONTENT_NOT_SCANNED');
    const seen=new Set<string>();
    for(const group of groups){const groupSeen=new Set<string>();const list=result[group];if(!Array.isArray(list)||list.length>200)throw new Error('INVALID_ENGINE_RESULT');
      for(const row of list){const meta=metadata.get(row?.id);if(!meta||groupSeen.has(row.id)||!(row.impact===null||accessibilityImpacts.includes(row.impact))||!Number.isInteger(row.count)||row.count<0||row.count>MAX_NODES||!Array.isArray(row.paths)||row.paths.length>MAX_PATHS||row.paths.some((p:unknown)=>typeof p!=='string'||p.length>800||!pathPattern.test(p)))throw new Error('INVALID_ENGINE_RESULT');
        seen.add(row.id);groupSeen.add(row.id);report[group].push({id:row.id,impact:row.impact,description:meta.description,count:row.count,paths:row.paths});}}
    // axe intentionally omits page-level rules from explicit element scans.
    // Read the immutable installed engine metadata, never infer from page data.
    // Keep the requested catalog intact and account for only known context exclusions.
    if(locator){
      const engineRules=(axe as unknown as {_audit?:{rules?:Array<{id:string;pageLevel?:boolean}>}})._audit?.rules;
      const pageLevelIds=new Set(Array.isArray(engineRules)?engineRules.filter(r=>r.pageLevel===true).map(r=>r.id):[]);
      for(const id of report.effectiveRules){
        if(!seen.has(id)&&pageLevelIds.has(id)){const meta=metadata.get(id)!;report.inapplicable.push({id,impact:null,description:meta.description,count:0,paths:[]});seen.add(id);if(!report.limitations.includes('PAGE_LEVEL_RULES_NOT_APPLICABLE_TO_REGION'))report.limitations.push('PAGE_LEVEL_RULES_NOT_APPLICABLE_TO_REGION');}
      }
    }
    if(seen.size!==metadata.size)report.limitations.push('RULE_COVERAGE_INCOMPLETE');
    if(report.incomplete.length)report.limitations.push('MANUAL_REVIEW_REQUIRED');
    if(report.violations.some(r=>r.impact===null))report.limitations.push('IMPACT_UNAVAILABLE');
    report.blockingViolationCount=report.violations.filter(r=>r.impact!==null&&config.blockingImpacts.includes(r.impact)).reduce((n,r)=>n+r.count,0);
    report.verdict=report.blockingViolationCount?'FAIL':report.incomplete.length||result.frames||seen.size!==metadata.size||report.violations.some(r=>r.impact===null)?'ERROR':'PASS';
    report.code=report.verdict==='FAIL'?'A11Y_VIOLATION':report.verdict==='ERROR'?'A11Y_SCAN_ERROR':null;
  };
  try{await Promise.race([work(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('SCAN_TIMEOUT')),budget);})]);}
  catch{report.verdict='ERROR';report.code='A11Y_SCAN_ERROR';report.violations=[];report.passes=[];report.incomplete=[];report.inapplicable=[];report.blockingViolationCount=0;report.limitations.push('SCAN_UNAVAILABLE_OR_TIMEOUT');}
  finally{stopped=true;if(timer)clearTimeout(timer);if(session)await session.detach().catch(()=>{});}
  return report;
}
