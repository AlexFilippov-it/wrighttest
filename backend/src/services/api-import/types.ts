export type ApiImportFormat = 'curl' | 'postman' | 'openapi' | 'observation';
export type ApiImportMethod = 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD'|'OPTIONS';
export type ApiImportField = {key:string;value:string;enabled:boolean;secret?:boolean};
export type ApiImportAuth = {type:'none'}|{type:'bearer';token:string}|{type:'basic';username:string;password:string}|{type:'apiKey';apiKeyName:string;apiKeyValue:string;apiKeyLocation:'header'};
export type ApiImportBody = {type:'none'|'json'|'text'|'form-urlencoded';value?:string;fields?:ApiImportField[]};
export type ApiImportVariable = {name:string;secret:boolean;reason:string;bound?:boolean};
export type ApiImportResponse = {status:number|null;contentType?:string;schema?:Record<string,unknown>;dialect?:'draft-07'|'2020-12';supported:boolean;diagnostics:string[]};
export type ApiImportOperation = {
 id:string;name:string;method:ApiImportMethod;url:string;status:'READY'|'NEEDS_CONFIGURATION'|'UNSUPPORTED';
 headers?:ApiImportField[];queryParams?:ApiImportField[];body?:ApiImportBody;auth?:ApiImportAuth;
 variables:ApiImportVariable[];declaredResponses:ApiImportResponse[];diagnostics:string[];
 observedStatus?:number|null;sourceRunId?:string;sourceObservationId?:string;openApiPath?:string;environmentBaseBinding?:string;sourceOperationId?:string;tags?:string[];
};
export type ApiImportSelection = {operationId:string;name?:string;expectedStatus:number;assertSchema?:boolean};
export class ApiImportError extends Error {constructor(public statusCode:number,public code:string){super(code);}}
export const invalid=(code:string):never=>{throw new ApiImportError(400,code)};
