import { z } from 'zod';
import { securityObservationSchema, tlsProtocols, type SecurityObservationMetadata } from './security-observation-schema';

export const categories = ['headers','cors','https','cookies','authorization','contract'] as const;
export type SecurityCategory = typeof categories[number];
type Status = 'PASS'|'FAIL'|'NOT_TESTED'|'N/A';
type Evidence = {code:string; count?:number; total?:number; status?:number; expectedStatus?:number; validFrom?:string; validTo?:string; protocol?:typeof tlsProtocols[number]};
type Finding = {status:Status; evidence:Evidence};
type Rule = { id:string; category:SecurityCategory; title:string; description:string; remediation:string;
  evaluate:(metadata:SecurityObservationMetadata|undefined,observedAt?:Date)=>Finding; };
const finding = (status: Status, code: string, details: Omit<Evidence,'code'> = {}): Finding => ({status,evidence:{code,...details}});
const absent = () => finding('NOT_TESTED','NO_OBSERVATION');
const noData = () => finding('NOT_TESTED','NO_METADATA');
const present = (value: boolean|undefined) => value === undefined ? noData() : finding(value ? 'PASS' : 'FAIL',value ? 'HEADER_PRESENT' : 'HEADER_ABSENT');
const conditionalHeader = (m: SecurityObservationMetadata|undefined, field:'contentSecurityPolicy'|'xFrameOptions'|'referrerPolicy'): Finding => {
  if (!m) return absent();
  if (!m.contentType) return noData();
  if (m.contentType !== 'html') return finding('N/A','NOT_HTML');
  if (!m.headers) return noData();
  return present(m.headers[field]);
};
const cookieFlag = (m: SecurityObservationMetadata|undefined, field:'secureCount'|'httpOnlyCount'): Finding => {
  if (!m) return absent(); if (!m.cookies) return noData();
  if (!m.cookies.count) return finding('N/A','NO_COOKIES');
  const count = m.cookies[field], total = m.cookies.count;
  return finding(count === total ? 'PASS' : 'FAIL',count === total ? 'COOKIE_FLAG_PRESENT' : 'COOKIE_FLAG_ABSENT',{count,total});
};
function sessionUnavailable(m:SecurityObservationMetadata|undefined):Finding {
  if(!m)return absent();
  if(m.cookies?.count===0)return finding('N/A','NO_COOKIES');
  return finding('NOT_TESTED','COOKIE_SESSION_CONTEXT_UNAVAILABLE');
}
function sessionFlag(m:SecurityObservationMetadata|undefined,field:'secureCount'|'httpOnlyCount'):Finding {
  if(!m?.sessionCookies)return sessionUnavailable(m);
  const count=m.sessionCookies[field],total=m.sessionCookies.count;
  return finding(count===total?'PASS':'FAIL',count===total?'SESSION_COOKIE_FLAG_PRESENT':'SESSION_COOKIE_FLAG_ABSENT',{count,total});
}
function httpsMetadata(m:SecurityObservationMetadata|undefined):Finding {
  return !m?absent():m.scheme==='http'?finding('N/A','NOT_HTTPS'):finding('NOT_TESTED','TLS_METADATA_UNAVAILABLE');
}
const rules: Rule[] = [
  {id:'https-transport',category:'https',title:'HTTPS transport',description:'Checks only the scheme of an observed response.',remediation:'Use HTTPS on the endpoint where appropriate.',
    evaluate:m=>m ? finding(m.scheme==='https'?'PASS':'FAIL',m.scheme==='https'?'HTTPS_OBSERVED':'HTTP_OBSERVED') : absent()},
  {id:'https-tls-metadata',category:'https',title:'Observed TLS certificate validity',description:'Compares available certificate dates only against the original response observation time, not against today.',remediation:'Review certificate dates and renewal for this endpoint.',
    evaluate:(m,observedAt)=>{
      if(!m||m.scheme!=='https'||!observedAt||!Number.isFinite(observedAt.getTime())||!m.tls?.validFrom||!m.tls.validTo)return httpsMetadata(m);
      const {validFrom,validTo}=m.tls,when=observedAt.getTime();
      if(when<Date.parse(validFrom))return finding('FAIL','TLS_CERT_NOT_YET_VALID_AT_OBSERVATION',{validFrom,validTo});
      if(when>Date.parse(validTo))return finding('FAIL','TLS_CERT_EXPIRED_AT_OBSERVATION',{validFrom,validTo});
      return finding('PASS','TLS_CERT_VALID_AT_OBSERVATION',{validFrom,validTo});
    }},
  {id:'https-tls-trust',category:'https',title:'Observed TLS peer verification',description:'Uses only an explicit peer verification flag available from the existing connection; absence does not prove trust.',remediation:'Review the certificate trust chain using authorized verification where needed.',
    evaluate:m=>!m||m.scheme!=='https'||m.tls?.trusted===undefined?httpsMetadata(m):
      finding(m.tls.trusted?'PASS':'FAIL',m.tls.trusted?'TLS_TRUST_VERIFIED':'TLS_TRUST_NOT_VERIFIED')},
  {id:'https-tls-protocol',category:'https',title:'Observed TLS protocol version',description:'Checks only the protocol version actually used by the observed connection; it does not enumerate server-supported versions.',remediation:'Review the configured minimum TLS version; use modern TLS on supported endpoints.',
    evaluate:m=>{
      const protocol=m?.tls?.protocol;
      if(!m||m.scheme!=='https'||!protocol||protocol==='unknown')return httpsMetadata(m);
      const modern=protocol==='TLSv1.2'||protocol==='TLSv1.3';
      return finding(modern?'PASS':'FAIL',modern?'TLS_PROTOCOL_MODERN':'TLS_PROTOCOL_LEGACY',{protocol});
    }},
  {id:'headers-hsts',category:'headers',title:'HSTS presence',description:'Checks HSTS presence on HTTPS, not policy strength.',remediation:'Configure a suitable Strict-Transport-Security policy for HTTPS.',
    evaluate:m=>!m?absent():m.scheme!=='https'?finding('N/A','NOT_HTTPS'):m.headers?present(m.headers.hsts):noData()},
  {id:'headers-csp',category:'headers',title:'CSP presence',description:'Checks Content-Security-Policy header presence on HTML only.',remediation:'Review a suitable content security policy for HTML pages.',
    evaluate:m=>conditionalHeader(m,'contentSecurityPolicy')},
  {id:'headers-frame',category:'headers',title:'Frame policy signal',description:'Checks X-Frame-Options presence; CSP frame-ancestors is not inspected.',remediation:'Review frame restrictions; use frame-ancestors or an appropriate frame policy.',
    evaluate:m=>!m?absent():!m.contentType?noData():m.contentType!=='html'?finding('N/A','NOT_HTML'):!m.headers?noData():
      m.headers.xFrameOptions===true?present(true):m.headers.contentSecurityPolicy===true?finding('NOT_TESTED','CSP_FRAME_POLICY_UNKNOWN'):m.headers.contentSecurityPolicy===false?present(m.headers.xFrameOptions):noData()},
  {id:'headers-nosniff',category:'headers',title:'Content type options presence',description:'Checks X-Content-Type-Options presence, not the value.',remediation:'Review appropriate content type and nosniff handling.',
    evaluate:m=>!m?absent():m.headers?present(m.headers.xContentTypeOptions):noData()},
  {id:'headers-referrer',category:'headers',title:'Referrer policy presence',description:'Checks explicit Referrer-Policy on HTML only.',remediation:'Review the browser referrer policy for your HTML pages.',
    evaluate:m=>conditionalHeader(m,'referrerPolicy')},
  {id:'cors-credentials-wildcard',category:'cors',title:'CORS credential wildcard combination',description:'Checks only observed wildcard and credential signals, without proving access or a vulnerability.',remediation:'Review cross-origin policy; use explicit permitted origins for credentialed access.',
    evaluate:m=>{
      if(!m)return absent(); const h=m.headers;
      if(!h?.accessControlAllowOrigin)return noData();
      if(h.accessControlAllowOrigin==='absent')return finding('N/A','NO_CORS_HEADER');
      if(h.accessControlAllowCredentials===undefined)return noData();
      if(h.accessControlAllowOrigin==='wildcard'&&h.accessControlAllowCredentials)return finding('FAIL','CORS_WILDCARD_CREDENTIALS');
      if(h.accessControlAllowOrigin==='wildcard')return finding('PASS','CORS_PUBLIC_WILDCARD');
      return finding('NOT_TESTED','CORS_ALLOWED_ORIGIN_CONTEXT_UNKNOWN');
    }},
  {id:'cookies-secure',category:'cookies',title:'Cookie Secure flag signal',description:'Counts flags on observed Set-Cookie entries. It does not determine cookie sensitivity.',remediation:'Review whether cookies require Secure.',
    evaluate:m=>cookieFlag(m,'secureCount')},
  {id:'cookies-http-only',category:'cookies',title:'Cookie HttpOnly flag signal',description:'Counts flags; JavaScript-readable non-sensitive cookies can be intentional.',remediation:'Set HttpOnly on cookies not intentionally accessible to JavaScript.',
    evaluate:m=>cookieFlag(m,'httpOnlyCount')},
  {id:'cookies-samesite',category:'cookies',title:'Cookie SameSite signal',description:'Checks explicit SameSite attributes, not exploitation or browser defaults.',remediation:'Review appropriate explicit SameSite attributes.',
    evaluate:m=>!m?absent():!m.cookies?noData():!m.cookies.count?finding('N/A','NO_COOKIES'):
      finding(m.cookies.sameSiteUnspecifiedCount?'FAIL':'PASS',m.cookies.sameSiteUnspecifiedCount?'SAMESITE_UNSPECIFIED':'SAMESITE_EXPLICIT',{count:m.cookies.sameSiteUnspecifiedCount,total:m.cookies.count})},
  {id:'cookies-session-context',category:'cookies',title:'Configured session cookie observation',description:'Counts only Set-Cookie entries matching the exact names configured at observation time. No matched cookie is not evidence of failure.',remediation:'Specify exact non-secret cookie names in Security settings when their session purpose is known.',
    evaluate:m=>m?.sessionCookies?finding('PASS','SESSION_COOKIE_CONTEXT_OBSERVED',{count:m.sessionCookies.count,total:m.cookies?.count??m.sessionCookies.count}):sessionUnavailable(m)},
  {id:'cookies-session-secure',category:'cookies',title:'Configured session cookie Secure flags',description:'Checks Secure only for observed cookie entries matching the names configured at observation time.',remediation:'Review and configure Secure for designated session cookies on HTTPS.',
    evaluate:m=>sessionFlag(m,'secureCount')},
  {id:'cookies-session-http-only',category:'cookies',title:'Configured session cookie HttpOnly flags',description:'Checks HttpOnly only for observed matching cookie entries; does not determine exploitability.',remediation:'Review whether designated session cookies require HttpOnly.',
    evaluate:m=>sessionFlag(m,'httpOnlyCount')},
  {id:'cookies-session-samesite',category:'cookies',title:'Configured session cookie SameSite attributes',description:'Checks explicit SameSite attributes and observed None without Secure on matching cookie entries; defaults and cross-site policy context are not inferred.',remediation:'Review appropriate SameSite and Secure attributes for designated session cookies.',
    evaluate:m=>{
      if(!m?.sessionCookies)return sessionUnavailable(m);
      const c=m.sessionCookies;
      if(c.sameSiteNoneWithoutSecureCount)return finding('FAIL','SESSION_SAMESITE_NONE_WITHOUT_SECURE',{count:c.sameSiteNoneWithoutSecureCount,total:c.count});
      return finding(c.sameSiteUnspecifiedCount?'FAIL':'PASS',c.sameSiteUnspecifiedCount?'SESSION_SAMESITE_UNSPECIFIED':'SESSION_SAMESITE_EXPLICIT',{count:c.sameSiteUnspecifiedCount,total:c.count});
    }},
  {id:'authorization-context',category:'authorization',title:'Explicit denial-status assertion',description:'Only compares an explicitly configured 401 or 403 assertion; does not establish access control correctness.',remediation:'Use independently authorized explicit role and permission test scenarios.',
    evaluate:m=>{
      if(!m)return absent();
      const expected=m.contract?.expectedStatus;
      if((expected!==401&&expected!==403)||m.status===undefined)return finding('NOT_TESTED','AUTHORIZATION_CONTEXT_UNAVAILABLE',m.status===undefined?{}:{status:m.status});
      const ok=m.status===expected&&m.contract?.passed===true;
      return finding(ok?'PASS':'FAIL',ok?'EXPECTED_DENIAL_STATUS_PASSED':'EXPECTED_DENIAL_STATUS_FAILED',{status:m.status,expectedStatus:expected});
    }},
  {id:'contract-status',category:'contract',title:'Explicit HTTP status assertion',description:'Uses only an existing observed status assertion, never response body or schema claims.',remediation:'Review the explicit expected HTTP status for this Check.',
    evaluate:m=>!m?absent():m.contract?.expectedStatus===undefined||m.status===undefined?noData():
      finding(m.contract.passed&&m.status===m.contract.expectedStatus?'PASS':'FAIL',
        m.contract.passed&&m.status===m.contract.expectedStatus?'STATUS_ASSERTION_PASSED':'STATUS_ASSERTION_FAILED',
        {status:m.status,expectedStatus:m.contract.expectedStatus})},
  {id:'contract-json-assertions',category:'contract',title:'Explicit JSON assertion outcomes',description:'Aggregates only existing Check JSON assertions; does not validate arbitrary schemas or store response data.',remediation:'Review the explicit JSON assertions configured in the Check.',
    evaluate:m=>!m?absent():!m.jsonContract||!m.jsonContract.count?noData():
      finding(m.jsonContract.passedCount===m.jsonContract.count?'PASS':'FAIL',
        m.jsonContract.passedCount===m.jsonContract.count?'JSON_ASSERTIONS_PASSED':'JSON_ASSERTIONS_FAILED',
        {count:m.jsonContract.passedCount,total:m.jsonContract.count})},

];
// Related awareness categories only: a passive signal never establishes
// OWASP compliance or the existence/absence of a vulnerability.
export const securityRuleCatalog = rules.map(({evaluate:_,...rule})=>({
  ...rule,
  owasp: rule.category==='authorization' ? ['A01:2025'] :
    ['headers','cors','https','cookies'].includes(rule.category) ? ['A02:2025'] : [],
}));
export function analyzeSecurityObservation(value: unknown, selected: readonly SecurityCategory[], observedAt?:Date) {
  const parsed = securityObservationSchema.safeParse(value);
  return rules.filter(rule=>selected.includes(rule.category)).map(rule=>({
    ruleId:rule.id,category:rule.category,...rule.evaluate(parsed.success?parsed.data:undefined,observedAt),
  }));
}
export function analyzeSecurityRuleIds(value: unknown, selected: readonly string[], observedAt?:Date) {
  const parsed=securityObservationSchema.safeParse(value);
  return rules.filter(rule=>selected.includes(rule.id)).map(rule=>({
    ruleId:rule.id,category:rule.category,...rule.evaluate(parsed.success?parsed.data:undefined,observedAt),
  }));
}
export const analysisSchema = z.strictObject({
  endpointIds:z.array(z.string().min(1).max(128)).min(1).max(20),
  categories:z.array(z.enum(categories)).min(1).max(6),
}).refine(value=>new Set(value.endpointIds).size===value.endpointIds.length&&new Set(value.categories).size===value.categories.length);
