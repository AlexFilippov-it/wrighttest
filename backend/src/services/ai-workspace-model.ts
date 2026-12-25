import { generateText, Output } from 'ai';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { AiProvider } from '@prisma/client';
import type { z } from 'zod';
import { completeWithProvider, ProviderError, type ProviderTokenUsage } from './ai-provider';

type Message = { role: 'system' | 'user'; content: string };
type Complete = typeof completeWithProvider;

/**
 * AI SDK provides the typed structured-output boundary, while the existing
 * provider transport remains the only network/credential entry point.
 * No SDK Gateway, tool execution, automatic retries or provider fallback.
 */
export function workspaceLanguageModel(row: AiProvider, complete: Complete = completeWithProvider, onUsage?:(usage:ProviderTokenUsage)=>void): LanguageModelV3 {
  return {
    specificationVersion: 'v3',
    provider: 'wrighttest.openai-compatible',
    modelId: row.model,
    supportedUrls: {},
    async doGenerate(options) {
      if (options.tools?.length || options.toolChoice || options.responseFormat?.type !== 'json') {
        throw new ProviderError('INVALID_RESPONSE');
      }
      const messages: Message[] = [];
      const schema = options.responseFormat.schema
        ? Object.fromEntries(Object.entries(options.responseFormat.schema).filter(([key]) => key !== '$schema'))
        : undefined;
      // Compatible servers without native schema support still receive an explicit
      // schema instruction; generateText validates their completed object.
      if (schema) messages.push({ role: 'system', content: 'Return exactly one JSON object matching this schema. No markdown or extra fields. Schema: ' + JSON.stringify(schema) });
      for (const message of options.prompt) {
        if (message.role === 'system') messages.push({ role: 'system', content: message.content });
        else if (message.role === 'user' && message.content.every(part => part.type === 'text')) {
          messages.push({ role: 'user', content: message.content.map(part => part.type === 'text' ? part.text : '').join('\n') });
        } else throw new ProviderError('INVALID_RESPONSE');
      }
      const limit = Math.min(row.maxTokens, options.maxOutputTokens ?? row.maxTokens);
      let usage:ProviderTokenUsage|undefined;
      const content = await complete(row, messages, options.abortSignal, limit, schema, value=>{usage=value;onUsage?.(value);});
      return {
        content: [{ type: 'text', text: content }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: usage?.promptTokens, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: usage?.completionTokens, text: undefined, reasoning: undefined },
        },
        warnings: [],
      };
    },
    async doStream() { throw new ProviderError('INVALID_RESPONSE'); },
  };
}

export async function generateWorkspaceObject<T>(
  row: AiProvider, messages: Message[], schema: z.ZodType<T>, signal?: AbortSignal,
  maxTokens = Math.min(row.maxTokens, 4096), complete: Complete = completeWithProvider, onUsage?:(usage:ProviderTokenUsage)=>void,
): Promise<T> {
  try {
    const result = await generateText({
      model: workspaceLanguageModel(row, complete, onUsage),
      system: messages.filter(message => message.role === 'system').map(message => message.content).join('\n') || undefined,
      messages: messages.filter(message => message.role === 'user'),
      output: Output.object({ schema }), maxOutputTokens: Math.min(row.maxTokens, maxTokens),
      maxRetries: 0, abortSignal: signal,
    });
    return result.output;
  } catch (error) {
    // The SDK's validation/parse errors may include response text. Do not retain it.
    if (signal?.aborted) throw new ProviderError('CANCELLED');
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('INVALID_RESPONSE');
  }
}
