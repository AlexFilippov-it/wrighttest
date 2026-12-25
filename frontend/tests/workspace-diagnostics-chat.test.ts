import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceWantsFailureDiagnosis } from '../src/utils/workspace-diagnostics';

test('recognized explicit diagnostic requests are handled by the protected failure workflow',()=>{
 for(const prompt of [
  'Объясни причину падения предыдущего запуска, предложи безопасное исправление локатора и после согласования повтори запуск.',
  'Почему тест упал?',
  'Проанализируй падение предыдущей проверки',
  'Нужна диагностика',
  'Explain the failed run',
  'Diagnose the failure',
 ]) assert.equal(workspaceWantsFailureDiagnosis(prompt), true, prompt);
});
test('ordinary QA commands and explicitly declined diagnosis remain in the general planner',()=>{
 for(const prompt of ['Запусти его','Создай первый тест с проверкой HTTP 200','Покажи шаги','Создай и запусти Browser Check, для будущей диагностики запиши видимую метку','Не диагностируй, просто запусти его','Do not diagnose the failure']) assert.equal(workspaceWantsFailureDiagnosis(prompt), false,prompt);
});
