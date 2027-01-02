/**
 * Normalized LLM provider streaming interface (OpenAI-compatible & Anthropic).
 */

import { AiProviderType, AiToolCallRecord } from '../../models/data-models/ai.model.ts';
import { AllowedMediaMimeType } from '../../models/data-models/media.model.ts';
import { ToolDefinition } from '../tools/tool-registry.ts';

export interface LlmImagePart {
  mimeType: AllowedMediaMimeType;
  base64: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: LlmImagePart[];
  toolCalls?: AiToolCallRecord[];
  toolCallId?: string;
  toolName?: string;
}

export interface LlmStreamRequest {
  baseUrl: string;
  modelId: string;
  apiKey?: string;
  temperature: number;
  maxTokens?: number;
  messages: LlmMessage[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
}

export type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_calls'; toolCalls: AiToolCallRecord[] }
  | { type: 'done'; finishReason?: string }
  | {
    type: 'error';
    message: string;
    toolsUnsupported?: boolean;
    visionUnsupported?: boolean;
  };

export interface LlmProviderAdapter {
  readonly providerType: AiProviderType;
  streamChat(req: LlmStreamRequest): AsyncGenerator<LlmStreamEvent, void, unknown>;
  discoverModels(baseUrl: string, apiKey?: string): Promise<string[]>;
}
