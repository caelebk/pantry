/**
 * OpenAI-Compatible LLM Provider Adapter.
 * Covers: Ollama (/v1), LM Studio (/v1), llama.cpp (/v1), vLLM, OpenAI, OpenRouter, Groq,
 * and Google Gemini's OpenAI-compatible endpoint.
 */

import { AiToolCallRecord } from '../../models/data-models/ai.model.ts';
import {
  LlmMessage,
  LlmProviderAdapter,
  LlmStreamEvent,
  LlmStreamRequest,
} from './provider.types.ts';

export function toOpenAiMessages(messages: LlmMessage[]) {
  return messages.map((m) => {
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      };
    }
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId,
        name: m.toolName,
        content: m.content,
      };
    }
    if (m.role === 'user' && m.images && m.images.length > 0) {
      const parts: Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      > = [];
      if (m.content) {
        parts.push({ type: 'text', text: m.content });
      }
      for (const img of m.images) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
        });
      }
      return {
        role: 'user',
        content: parts,
      };
    }
    return {
      role: m.role,
      content: m.content,
    };
  });
}

function safeParseArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export class OpenAiCompatibleAdapter implements LlmProviderAdapter {
  readonly providerType = 'openai_compatible' as const;

  async discoverModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    const url = `${baseUrl.replace(/\/+$/, '')}/models`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { headers, redirect: 'error', signal: controller.signal });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Endpoint returned HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = await res.json() as {
        data?: Array<{ id?: string }>;
        models?: Array<{ name?: string; id?: string }>;
      };
      if (Array.isArray(data.data)) {
        return data.data
          .map((m) => m.id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
          .sort();
      }
      if (Array.isArray(data.models)) {
        return data.models
          .map((m) => m.name || m.id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
          .sort();
      }
      return [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async *streamChat(req: LlmStreamRequest): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const url = `${req.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (req.apiKey) {
      headers['Authorization'] = `Bearer ${req.apiKey}`;
    }

    const payload: Record<string, unknown> = {
      model: req.modelId,
      messages: toOpenAiMessages(req.messages),
      temperature: req.temperature,
      stream: true,
    };
    if (req.maxTokens) payload.max_tokens = req.maxTokens;
    if (req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
      payload.tool_choice = 'auto';
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        redirect: 'error',
        body: JSON.stringify(payload),
        signal: req.signal,
      });
    } catch (err: unknown) {
      yield {
        type: 'error',
        message: `Could not reach model endpoint (${url}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
      return;
    }

    if (!response.ok) {
      const errText = await response.text();
      const lower = errText.toLowerCase();
      const toolsUnsupported = response.status === 400 &&
        (lower.includes('does not support tools') || lower.includes('tool_choice') ||
          lower.includes('tools is not supported'));
      const visionUnsupported = response.status === 400 &&
        (lower.includes('does not support image') ||
          lower.includes('does not support vision') ||
          lower.includes('image_url') ||
          lower.includes('multimodal'));
      yield {
        type: 'error',
        message: `Model endpoint error (HTTP ${response.status}): ${errText.slice(0, 300)}`,
        toolsUnsupported,
        visionUnsupported,
      };
      return;
    }

    if (!response.body) {
      yield { type: 'error', message: 'Model endpoint returned an empty response body.' };
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const pendingToolCalls = new Map<number, { id: string; name: string; args: string }>();
    let finishReason: string | undefined;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          if (buffer.trim()) {
            buffer += '\n';
          } else {
            break;
          }
        } else {
          buffer += decoder.decode(value, { stream: true });
        }
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') continue;

          let parsed: {
            choices?: Array<{
              delta?: {
                content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
          };
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            continue;
          }

          const choice = parsed.choices?.[0];
          if (!choice) continue;
          if (choice.finish_reason) finishReason = choice.finish_reason;

          const delta = choice.delta;
          if (delta?.content) {
            yield { type: 'text_delta', text: delta.content };
          }

          if (Array.isArray(delta?.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              const existing = pendingToolCalls.get(idx) ?? {
                id: tc.id || `call_${crypto.randomUUID().slice(0, 8)}`,
                name: '',
                args: '',
              };
              if (tc.id) existing.id = tc.id;
              if (tc.function?.name) existing.name += tc.function.name;
              if (tc.function?.arguments) existing.args += tc.function.arguments;
              pendingToolCalls.set(idx, existing);
            }
          }
        }
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }

    if (pendingToolCalls.size > 0) {
      const finalized: AiToolCallRecord[] = Array.from(pendingToolCalls.entries())
        .sort(([a], [b]) => a - b)
        .map(([, tc]) => ({
          id: tc.id,
          name: tc.name.trim(),
          arguments: safeParseArgs(tc.args),
        }))
        .filter((tc) => tc.name.length > 0);

      if (finalized.length > 0) {
        yield { type: 'tool_calls', toolCalls: finalized };
      }
    }

    yield { type: 'done', finishReason };
  }
}
