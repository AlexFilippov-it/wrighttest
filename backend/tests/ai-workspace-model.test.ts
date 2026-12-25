import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import type { AiProvider } from '@prisma/client';
import { generateWorkspaceObject, workspaceLanguageModel } from '../src/services/ai-workspace-model';

const model = { id: 'synthetic', model: 'fixture-model', maxTokens: 512 } as AiProvider;
const schema = z.strictObject({ action: z.literal('summarize'), explanation: z.string().max(80) });
const messages = [{ role: 'user' as const, content: 'Synthetic task' }];

test('AI SDK validates structured output via the existing provider transport once', async () => {
  let calls = 0;
  const output = await generateWorkspaceObject(model, messages, schema, undefined, 900,
    async (row, input, _signal, limit, jsonSchema) => {
      calls++;
      assert.equal(row, model);
      assert.equal(limit, 512);
      assert.ok(jsonSchema?.properties);
      assert.ok(input[0].content.includes('JSON'));
      assert.ok(input.some(m => m.content === 'Synthetic task'));
      return JSON.stringify({ action: 'summarize', explanation: 'A fixture result' });
    });
  assert.equal(calls, 1);
  assert.equal(output.action, 'summarize');
});

test('rejects invalid structured response with no raw text and no automatic retry', async () => {
  let calls = 0;
  await assert.rejects(() => generateWorkspaceObject(model, messages, schema, undefined, 128, async () => {
    calls++;
    return '{"action":"unknown","explanation":"opaque-sensitive-fixture"}';
  }), { message: 'INVALID_RESPONSE' });
  assert.equal(calls, 1);
});

test('adapter denies direct model tools and non-text input before transport', async () => {
  let calls = 0;
  const adapter = workspaceLanguageModel(model, async () => { calls++; return '{}'; });
  await assert.rejects(async () => adapter.doGenerate({
    prompt: [], responseFormat: { type: 'json' },
    tools: [{ type: 'function', name: 'anything', inputSchema: { type: 'object' } }],
  }), { message: 'INVALID_RESPONSE' });
  assert.equal(calls, 0);
});

test('optional provider token metrics pass through without changing structured output or requiring metrics', async()=>{
 const observed:Array<{promptTokens:number;completionTokens:number;totalTokens:number}>=[];
 const result=await generateWorkspaceObject(model,messages,schema,undefined,128,async(_row,_messages,_signal,_limit,_schema,onUsage)=>{
  onUsage?.({promptTokens:17,completionTokens:8,totalTokens:25});return JSON.stringify({action:'summarize',explanation:'fixture'});
 },u=>observed.push(u));assert.equal(result.action,'summarize');assert.deepEqual(observed,[{promptTokens:17,completionTokens:8,totalTokens:25}]);
});
