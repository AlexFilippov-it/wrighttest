import {z} from 'zod';
const id=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const selector=z.string().min(1).max(1024).refine(v=>!/[\r\n\x00]/.test(v)&&!v.includes('{{'));
export const visualConfigSchema=z.strictObject({baselineId:id.optional(),scope:z.enum(['viewport','element']),masks:z.array(selector).max(8).optional(),maxDiffRatio:z.number().min(0).max(1).default(0),pixelThreshold:z.number().min(0).max(1).default(.1)});
export type VisualConfig=z.infer<typeof visualConfigSchema>;
export const visualProfileSchema=z.strictObject({browser:z.literal('chromium'),browserVersion:z.string().min(1).max(128),rendererFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),platform:z.string().max(64),arch:z.string().max(64),device:z.string().max(128).nullable(),viewportWidth:z.number().int().positive().max(1920),viewportHeight:z.number().int().positive().max(1080),dpr:z.number().positive().max(4),width:z.number().int().positive().max(1920),height:z.number().int().positive().max(1080),scope:z.enum(['viewport','element']),selector:selector.optional(),masks:z.array(selector).max(8),maxDiffRatio:z.number().min(0).max(1),pixelThreshold:z.number().min(0).max(1),definitionDigest:z.string().regex(/^[a-f0-9]{64}$/),algorithm:z.literal('pixelmatch-7.1.0'),maskColor:z.literal('#000000'),origin:z.string().max(512),scopeRevision:z.number().int().nonnegative()});
export type VisualProfile=z.infer<typeof visualProfileSchema>;
export type IsolatedVisualReference={stepInstanceId:string;baselineId:string;baselineVersionId:string;revision:number;sha256:string;imageBytes:number;profile:VisualProfile};
export type IsolatedVisualMetrics={width:number;height:number;diffPixels:number};
export type VisualScope={projectId:string;environmentId:string|null;checkId:string;runId:string;stepIndex:number};
export type VisualRunSummary={status:'BASELINE_REQUIRED'|'PASS'|'FAIL'|'ERROR';code:string;baselineVersionId?:string;candidateId?:string;diffPixels?:number;diffRatio?:number;totalPixels?:number;profile?:VisualProfile;imageEvidence:'AVAILABLE'|'RESTRICTED'|'UNAVAILABLE'};
export type VisualPendingEvidence={scope:VisualScope;stepInstanceId:string;profile:VisualProfile;result:VisualRunSummary;actual:Buffer;diff?:Buffer};
export class VisualStepError extends Error{readonly wrighttestAssertion:boolean;constructor(public readonly visual:VisualRunSummary){super(visual.code);this.wrighttestAssertion=visual.status==='FAIL';}}
export class VisualError extends Error{constructor(public statusCode:number,public code:string){super(code);}}
export const visualFail=(status:number,code:string):never=>{throw new VisualError(status,code);};
