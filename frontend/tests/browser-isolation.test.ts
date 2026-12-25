import test from 'node:test';
import assert from 'node:assert/strict';
import {browserIsolationStatus,eligibleBrowserOrigin,toBrowserIsolationDraft,validateBrowserIsolationDraft,type BrowserIsolationConfiguration} from '../src/utils/browser-isolation';
import type {SecurityConfiguration} from '../src/utils/security-configuration';
const primary='https://staging.example.com',dependency='https://cdn.example.com';
const now=Date.parse('2026-01-01T00:00:00Z');
const scope:SecurityConfiguration={projectId:'p',environmentId:'e',updatedAt:null,enabled:true,collectTraffic:true,
 origins:[primary,dependency],expiresAt:'2026-01-02T00:00:00.000Z',
 limits:{projectConcurrency:1,originConcurrency:1,projectRequestsPerMinute:20,originRequestsPerMinute:10,requestBudget:20,requestTimeoutMs:5000,runTimeoutMs:60000}};
const config:BrowserIsolationConfiguration={projectId:'p',environmentId:'e',updatedAt:null,enabled:false,origins:[],dependencyOrigins:[],expiresAt:null,allowSavedAuthentication:false,requestBudget:20,requestTimeoutMs:5000,runTimeoutMs:60000,maxConcurrency:1,revision:0,permissionCurrent:false,fixtureOriginsAllowed:false};
test('settings default disabled and validate exact contained origins and UTC expiry',()=>{
 const draft=toBrowserIsolationDraft(config);
 assert.equal(browserIsolationStatus(config,now),'disabled');
 assert.equal(validateBrowserIsolationDraft(draft,scope,false,now).input?.enabled,false);
 const enabled={...draft,enabled:true,origins:[primary],dependencyOrigins:[dependency],expiresAtText:scope.expiresAt!};
 assert.deepEqual(validateBrowserIsolationDraft(enabled,scope,false,now).input?.origins,[primary]);
 assert.equal(validateBrowserIsolationDraft({...enabled,origins:[primary,dependency]},scope,false,now).error,'origins');
 assert.equal(validateBrowserIsolationDraft({...enabled,expiresAtText:'2026-01-03T00:00:00Z'},scope,false,now).error,'scope');
 assert.equal(validateBrowserIsolationDraft({...enabled,requestBudget:21},scope,false,now).error,'scope');
 assert.equal(validateBrowserIsolationDraft({...enabled,requestTimeoutMs:2000,runTimeoutMs:1000},scope,false,now).error,'limits');
 assert.equal(browserIsolationStatus({...config,enabled:true,expiresAt:scope.expiresAt,permissionCurrent:true},now),'permitted');
 assert.equal(browserIsolationStatus({...config,enabled:true,expiresAt:scope.expiresAt,permissionCurrent:false},now),'scopeMismatch');
 assert.equal(browserIsolationStatus({...config,enabled:true,expiresAt:new Date(now).toISOString()},now),'expired');
});
test('frontend mirrors public HTTPS restriction and explicit fixture IP declaration',()=>{
 assert(eligibleBrowserOrigin(primary));
 assert(!eligibleBrowserOrigin('http://staging.example.com'));
 assert(!eligibleBrowserOrigin('http://172.29.2.3:8000'));
 assert(eligibleBrowserOrigin('http://172.29.2.3:8000',true));
 assert(!eligibleBrowserOrigin('https://127.0.0.1',true));
 assert(!eligibleBrowserOrigin('https://staging.example.com:8443'));
});
