import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBrowserIsolation, normalizeBrowserIsolationOrigin, currentBrowserIsolation, browserIsolationWithinScope, DEFAULT_BROWSER_ISOLATION_LIMITS, browserIsolationFixtureMode } from '../src/services/browser-isolation-settings';
import { DEFAULT_SECURITY_LIMITS } from '../src/services/security-scope';
import type { SecurityConfiguration } from '@prisma/client';
const now = new Date('2026-01-01T00:00:00Z');
const expiry = new Date('2026-01-02T00:00:00Z');
const prod={NODE_ENV:'production'};
const fixture={NODE_ENV:'test',WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK:'wt-isobrowser-fixture-settings'};
const primary='https://staging.example.com';
const dependency='https://static.example.com';
const disabled={enabled:false,origins:[],dependencyOrigins:[],expiresAt:null,...DEFAULT_BROWSER_ISOLATION_LIMITS, allowSavedAuthentication:false,revision:0};
const enabled={...disabled,enabled:true,origins:[primary],dependencyOrigins:[dependency],expiresAt:expiry.toISOString()};

test('default denied, normalized exact HTTPS authorities, disjoint primary and dependency permissions',()=>{
 assert.deepEqual(normalizeBrowserIsolation(disabled,now,prod),disabled);
 assert.deepEqual(normalizeBrowserIsolation({...enabled,origins:['HTTPS://STAGING.example.com:443/']},now,prod),enabled);
 for(const origin of ['http://staging.example.com','https://staging.example.com:8443','https://staging.example.com/path','https://staging.example.com?','https://staging.example.com/#','https://user@staging.example.com','https://*.example.com','https://staging.example.com\\path','https://staging.example.com.','https://localhost','https://foo.local','https://foo.internal','https://host.test','https://foo.home.arpa','https://127.0.0.1','https://192.168.10.5','https://[::1]','https://[::ffff:7f00:1]','https://10.1','https://010.000.000.001','https://2130706433','https://169.254.169.254','https://1.1.1.1']) {
  assert.throws(()=>normalizeBrowserIsolationOrigin(origin,prod),undefined,origin);
 }
 for(const values of [{origins:[primary,primary]},{origins:[primary],dependencyOrigins:[primary]},{origins:[],enabled:true},{origins:Array.from({length:17},(_,i)=>'https://a'+i+'.example.com')},{expiresAt:null},{expiresAt:now.toISOString()},{requestBudget:201},{maxConcurrency:2},{requestTimeoutMs:2000,runTimeoutMs:1000},{revision:-1},{allowSavedAuthentication:'true'},{userId:'owner'}]) assert.throws(()=>normalizeBrowserIsolation({...enabled,...values},now,prod));
});
test('literal private fixtures are explicitly test-only; the setting itself never contacts targets',()=>{
 assert.equal(browserIsolationFixtureMode(fixture),true);
 assert.equal(normalizeBrowserIsolationOrigin('http://172.29.2.3:8000',fixture),'http://172.29.2.3:8000');
 assert.equal(normalizeBrowserIsolationOrigin('https://192.168.5.2:8443',fixture),'https://192.168.5.2:8443');
 for(const env of [{NODE_ENV:'test'},{...fixture,NODE_ENV:'production'},{...fixture,WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK:'unrelated-net'},{...fixture,WRIGHTTEST_ISOLATED_BROWSER_TEST_NETWORK:'wt-isobrowser-fixture-*'}]) {
  assert.equal(browserIsolationFixtureMode(env),false);
  assert.throws(()=>normalizeBrowserIsolationOrigin('http://172.29.2.3:8000',env));
 }
 for(const origin of ['http://127.0.0.1:7000','http://[::1]:8000','http://169.254.169.254','http://1.1.1.1','http://test.example.com']) assert.throws(()=>normalizeBrowserIsolationOrigin(origin,fixture));
});
test('Compose synthetic gate accepts only exact fixture origins in test mode',()=>{
 const env={NODE_ENV:'test',WRIGHTTEST_ISOLATED_BROWSER_RUNTIME:'compose',WT_COMPOSE_TEST_ORIGINS:'http://10.253.235.11:8080,http://10.253.235.12:8080'};
 assert.equal(browserIsolationFixtureMode(env),true);
 assert.equal(normalizeBrowserIsolationOrigin('http://10.253.235.11:8080',env),'http://10.253.235.11:8080');
 for(const origin of ['http://10.253.235.11','http://10.253.235.13:8080','http://127.0.0.1:8080','http://169.254.169.254']) assert.throws(()=>normalizeBrowserIsolationOrigin(origin,env));
 assert.equal(browserIsolationFixtureMode({...env,NODE_ENV:'production'}),false);
 assert.throws(()=>normalizeBrowserIsolationOrigin('http://10.253.235.11:8080',{...env,NODE_ENV:'production'}));
});
test('browser expiry, both origin classes and every bound must be within current security scope',()=>{
 const scope:SecurityConfiguration={projectId:'p',environmentId:'e',enabled:true,collectTraffic:true,origins:[primary,dependency],expiresAt:expiry,sessionCookieNames:[],...DEFAULT_SECURITY_LIMITS,updatedById:'owner',updatedAt:now,revision:1};
 const row={...enabled,expiresAt:expiry};
 assert(currentBrowserIsolation(row,now));
 assert(!currentBrowserIsolation({...row,enabled:false},now));
 assert(!currentBrowserIsolation(row,expiry));
 assert(browserIsolationWithinScope(row,scope,now));
 for(const values of [{expiresAt:new Date('2026-01-03T00:00:00Z')},{requestBudget:21},{runTimeoutMs:60001},{requestTimeoutMs:5001},{dependencyOrigins:['https://other.example.com']}]) assert(!browserIsolationWithinScope({...row,...values},scope,now));
 for(const cfg of [null,{...scope,enabled:false},{...scope,origins:[primary]},{...scope,expiresAt:now}]) assert(!browserIsolationWithinScope(row,cfg,now));
});
