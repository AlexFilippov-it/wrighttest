import type { Step } from '../types/step';

const ASSERTION_ACTIONS = new Set<Step['action']>([
  'assertVisible',
  'assertHidden',
  'assertText',
  'assertValue',
  'assertURL',
  'assertTitle',
  'assertChecked',
  'assertCount',
  'assertDatabaseResult'
]);

export type StepRequirementIssue = {
  message: string;
  fields: Partial<Record<'selector' | 'value' | 'expected', string>>;
};

function required(field: string) {
  return `${field} is required.`;
}

function buildIssue(fields: StepRequirementIssue['fields']): StepRequirementIssue | null {
  const message = fields.selector ?? fields.value ?? fields.expected;
  return message ? { message, fields } : null;
}

function hasValue(value: string | undefined | null) {
  return value !== undefined && value !== null;
}

export function hasAssertionSteps(steps: Step[]) {
  return steps.some((step) => ASSERTION_ACTIONS.has(step.action) || (step.action === 'httpRequest' && Boolean(step.http?.assertions?.length)));
}

export function validateStepRequirements(step: Step): StepRequirementIssue | null {
  if (step.action === 'executeSql' || step.action === 'assertDatabaseResult') {
    if (Boolean(step.databaseConnectionId?.trim())===Boolean(step.databaseConnectionName?.trim())) {
      return { message: required('Database connection'), fields: { value: required('Database connection') } };
    }
    if (!step.sql?.trim()) {
      return { message: required('SQL query'), fields: { value: required('SQL query') } };
    }
    if (step.action === 'assertDatabaseResult' && !step.assertion) {
      return { message: required('Database assertion'), fields: { expected: required('Database assertion') } };
    }
    return null;
  }
  if (step.action === 'httpRequest') {
    if (!step.http?.method) return { message: required('HTTP method'), fields: { value: required('HTTP method') } };
    if (!step.http.url?.trim()) return { message: required('HTTP URL'), fields: { value: required('HTTP URL') } };
    if (!step.http.url.includes('{{')) {
      try {
        const url = new URL(step.http.url);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('unsupported protocol');
      } catch {
        return { message: 'Enter a valid HTTP or HTTPS URL.', fields: { value: 'Enter a valid HTTP or HTTPS URL.' } };
      }
    }
    if (step.http.body?.type === 'json') {
      try { JSON.parse(step.http.body.value ?? '{}'); }
      catch { return { message: 'Request body is not valid JSON.', fields: { value: 'Request body is not valid JSON.' } }; }
    }
    for (const capture of step.http.capture ?? []) {
      if (!capture.saveAs?.trim()) return { message: required('Capture variable name'), fields: { value: required('Capture variable name') } };
    }
    return null;
  }

  if(step.action==='compareScreenshot')return step.visual&&step.stepInstanceId&&(step.visual.scope==='viewport'||step.selector?.trim())?null:{message:'Visual configuration and stable step ID required.',fields:{selector:'Configure visual comparison.'}};
  if(step.action==='accessibilityAudit')return step.accessibility?null:{message:'Accessibility configuration required.',fields:{value:'Configure accessibility audit.'}};
  if(step.action==='uploadFile')return step.upload?.assetId&&step.selector?.trim()?null:{message:'Select file fixture and target.',fields:{selector:'Select file fixture and target.'}};
  if(step.action==='downloadAssert')return step.download?.filename&&step.selector?.trim()?null:{message:'Expected filename and target required.',fields:{selector:'Expected filename and target required.'}};
  switch (step.action) {
    case 'goto':
      if (!step.value?.trim()) {
        return { message: required('URL'), fields: { value: required('URL') } };
      }
      return null;
    case 'click':
    case 'waitForSelector':
    case 'assertVisible':
    case 'assertHidden':
    case 'assertChecked':
      if (!step.selector?.trim()) {
        return { message: required('Target'), fields: { selector: required('Target') } };
      }
      return null;
    case 'fill':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(hasValue(step.value) ? {} : { value: required('Value') })
      });
    case 'press':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(step.value?.trim() ? {} : { value: required('Key') })
      });
    case 'keyboardPress':
      return buildIssue({
        ...(step.value?.trim() ? {} : { value: required('Key') })
      });
    case 'generateData':
      if (!step.generator) return { message: required('Generator'), fields: { value: required('Generator') } };
      if (!step.saveAs?.trim()) return { message: required('Runtime variable name'), fields: { value: required('Runtime variable name') } };
      return null;
    case 'captureValue':
      if (!step.captureSource?.trim()) return { message: required('Capture source'), fields: { value: required('Capture source') } };
      if (!step.saveAs?.trim()) return { message: required('Runtime variable name'), fields: { value: required('Runtime variable name') } };
      if (step.captureSource !== 'url' && !step.selector?.trim()) return { message: required('Target'), fields: { selector: required('Target') } };
      if (step.captureSource === 'attribute' && !step.attributeName?.trim()) return { message: required('Attribute name'), fields: { value: required('Attribute name') } };
      return null;
    case 'selectOption':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(step.value?.trim() ? {} : { value: required('Option value') })
      });
    case 'assertText':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(step.expected?.trim() ? {} : { expected: required('Expected text') })
      });
    case 'assertValue':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(step.expected?.trim() ? {} : { expected: required('Expected value') })
      });
    case 'assertTitle':
      if (!step.expected?.trim()) {
        return { message: required('Expected title'), fields: { expected: required('Expected title') } };
      }
      return null;
    case 'assertURL':
      if (!step.expected?.trim()) {
        return { message: required('Expected URL/pattern'), fields: { expected: required('Expected URL/pattern') } };
      }
      return null;
    case 'assertCount':
      return buildIssue({
        ...(step.selector?.trim() ? {} : { selector: required('Target') }),
        ...(step.expected?.trim() ? {} : { expected: required('Expected count') })
      });
    default:
      return null;
  }
}
