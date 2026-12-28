import {test} from 'node:test';import assert from 'node:assert/strict';import {managementIntent,managementUrl,workspacePrivateBrowserOrigins} from '../src/utils/workspace-management';
test('project and environment commands are local and unambiguous',()=>{assert.deepEqual(managementIntent('Создай проект LogicRadar'),{kind:'PROJECT_NEW',name:'LogicRadar'});assert.deepEqual(managementIntent('Добавь окружение QA с базовым URL https://example.test/'),{kind:'ENVIRONMENT_NEW',name:'QA',baseUrl:'https://example.test/'});assert.deepEqual(managementIntent('Укажи базовый URL https://example.test/'),{kind:'ENVIRONMENT_URL',baseUrl:'https://example.test/'});assert.equal(managementIntent('Создай Browser Check Demo'),null);assert.equal(managementUrl('https://user:pass@example.test'),null);});

test('environment creation with a natural follow-up run preserves explicit base URL',()=>{
 assert.deepEqual(managementIntent('Создай окружение QA с базовым URL https://example.com и выполни созданную проверку'),{kind:'ENVIRONMENT_NEW',name:'QA',baseUrl:'https://example.com/',runAfter:true});
});

test('project URL and existing-project browser access use explicit local onboarding intents',()=>{
 assert.deepEqual(managementIntent('Создай проект LogicRadar https://logicradar.app/'),{kind:'PROJECT_NEW',name:'LogicRadar',baseUrl:'https://logicradar.app/',dependencyOrigins:[]});
 assert.deepEqual(managementIntent('Настрой браузерный доступ https://rentteh.com/'),{kind:'BROWSER_ACCESS',baseUrl:'https://rentteh.com/',dependencyOrigins:[]});
 assert.deepEqual(managementIntent('https://all-laminate.com/'),{kind:'BROWSER_ACCESS',baseUrl:'https://all-laminate.com/',dependencyOrigins:[]});
});

test('current exact private HTTPS grant is recognized for workspace routing only',()=>{
 const now=Date.parse('2026-01-01T00:00:00Z'),origins=['https://private.example.test:8443','http://10.0.0.3:8080','https://unapproved.example.test','https://invalid.example.test/path'];
 const config={enabled:true,expiresAt:'2026-01-01T01:00:00Z',origins};const operatorOrigins=[origins[0],origins[1],origins[3]];
 assert.deepEqual(workspacePrivateBrowserOrigins({configuration:config,operatorOrigins},now),[origins[0]]);
 assert.deepEqual(workspacePrivateBrowserOrigins({configuration:{...config,expiresAt:'2025-12-31T23:59:59Z'},operatorOrigins},now),[]);
 assert.deepEqual(workspacePrivateBrowserOrigins({configuration:{...config,enabled:false},operatorOrigins},now),[]);
 assert.deepEqual(workspacePrivateBrowserOrigins(null,now),[]);
});
