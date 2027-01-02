/**
 * Native Anthropic Messages API Adapter (/v1/messages) with SSE streaming and tool_use support.
 */

import { AiToolCallRecord } from '../../models/data-models/ai.model.ts';
import {
  LlmMessage,
  LlmProviderAdapter,
  LlmStreamEvent,
  LlmStreamRequest,
} from './provider.types.ts';

export function toAnthropicPayload(messages: LlmMessage[]) {
  const systemParts: string[] = [];
  const converted: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content) systemParts.push(m.content);
      continue;
    }

    if (m.role === 'assistant') {
      const blocks: unknown[] = [];
      if (m.content) {
        blocks.push({ type: 'text', text: m.content });
      }
      if (m.toolCalls && m.toolCalls.length > 0) {
        for (const tc of m.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.arguments,
          });
        }
      }
      converted.push({ role: 'assistant', content: blocks.length > 0 ? blocks : m.content });
      continue;
    }

    if (m.role === 'tool') {
      const toolResultBlock = {
        type: 'tool_result',
        tool_use_id: m.toolCallId,
        content: m.content,
      };
      const prev = converted[converted.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push(toolResultBlock);
      } else {
        converted.push({ role: 'user', content: [toolResultBlock] });
      }
      continue;
    }

    const prev = converted[converted.length - 1];
    const hasImages = Boolean(m.images && m.images.length > 0);
    if (prev && prev.role === 'user') {
      const existingBlocks = Array.isArray(prev.content)
        ? prev.content
        : (prev.content ? [{ type: 'text', text: prev.content }] : []);
      if (hasImages) {
        for (const img of m.images!) {
          existingBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.base64,
            },
          });
        }
      }
      if (m.content) {
        existingBlocks.push({ type: 'text', text: m.content });
      }
      prev.content = existingBlocks;
    } else if (hasImages) {
      const blocks: unknown[] = m.images!.map((img) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType,
          data: img.base64,
        },
      }));
      if (m.content) {
        blocks.push({ type: 'text', text: m.content });
      }
      converted.push({ role: 'user', content: blocks });
    } else {
      converted.push({ role: 'user', content: m.content });
    }
  }

  return {
    system: systemParts.join('\n\n'),
    messages: converted,
  };
}

export class AnthropicAdapter implements LlmProviderAdapter {
  readonly providerType = 'anthropic' as const;

  async discoverModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    const url = `${baseUrl.replace(/\/+$/, '')}/models`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) headers['x-api-key'] = apiKey;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { headers, redirect: 'error', signal: controller.signal });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Anthropic endpoint returned HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const data = await res.json() as { data?: Array<{ id?: string }> };
      return Array.isArray(data.data)
        ? data.data.map((m) => m.id).filter((id): id is string => Boolean(id)).sort()
        : [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async *streamChat(req: LlmStreamRequest): AsyncGenerator<LlmStreamEvent, void, unknown> {
    const url = `${req.baseUrl.replace(/\/+$/, '')}/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
    };
    if (req.apiKey) {
      headers['x-api-key'] = req.apiKey;
    }

    const { system, messages } = toAnthropicPayload(req.messages);
    const payload: Record<string, unknown> = {
      model: req.modelId,
      max_tokens: req.maxTokens ?? 4096,
      temperature: Math.min(Math.max(req.temperature, 0), 1),
      stream: true,
      messages,
    };
    if (system) payload.system = system;
    if (req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      }));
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
        message: `Could not reach Anthropic endpoint (${url}): ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
      return;
    }

    if (!response.ok) {
      const errText = await response.text();
      yield {
        type: 'error',
        message: `Anthropic API error (HTTP ${response.status}): ${errText.slice(0, 300)}`,
      };
      return;
    }

    if (!response.body) {
      yield { type: 'error', message: 'Anthropic API returned an empty response body.' };
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const activeToolBlocks = new Map<number, { id: string; name: string; jsonBuf: string }>();
    const finalizedToolCalls: AiToolCallRecord[] = [];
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
          if (!dataStr) continue;

          let evt: {
            type?: string;
            index?: number;
            error?: { type?: string; message?: string };
            content_block?: { type?: string; id?: string; name?: string };
            delta?: {
              type?: string;
              text?: string;
              partial_json?: string;
              stop_reason?: string;
            };
          };
          try {
            evt = JSON.parse(dataStr);
          } catch {
            continue;
          }

          if (evt.type === 'error') {
            throw new Error(evt.error?.message || 'Anthropic stream error');
          }

          if (
            evt.type === 'content_block_start' &&
            evt.content_block?.type === 'tool_use' &&
            typeof evt.index === 'number'
          ) {
            activeToolBlocks.set(evt.index, {
              id: evt.content_block.id || `toolu_${crypto.randomUUID().slice(0, 8)}`,
              name: evt.content_block.name || '',
              jsonBuf: '',
            });
          } else if (evt.type === 'content_block_delta') {
            if (evt.delta?.type === 'text_delta' && evt.delta.text) {
              yield { type: 'text_delta', text: evt.delta.text };
            } else if (
              evt.delta?.type === 'input_json_delta' &&
              typeof evt.index === 'number' &&
              evt.delta.partial_json
            ) {
              const block = activeToolBlocks.get(evt.index);
              if (block) block.jsonBuf += evt.delta.partial_json;
            }
          } else if (evt.type === 'content_block_stop' && typeof evt.index === 'number') {
            const block = activeToolBlocks.get(evt.index);
            if (block) {
              let args: Record<string, unknown> = {};
              try {
                const parsed = block.jsonBuf.trim() ? JSON.parse(block.jsonBuf) : {};
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  args = parsed as Record<string, unknown>;
                }
              } catch {
                args = {};
              }
              finalizedToolCalls.push({
                id: block.id,
                name: block.name,
                arguments: args,
              });
              activeToolBlocks.delete(evt.index);
            }
          } else if (evt.type === 'message_delta' && evt.delta?.stop_reason) {
            finishReason = evt.delta.stop_reason;
          }
        }
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }

    if (finalizedToolCalls.length > 0) {
      yield { type: 'tool_calls', toolCalls: finalizedToolCalls };
    }
    yield { type: 'done', finishReason };
  }
}
