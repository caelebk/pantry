/**
 * Shared DTO interfaces for AI Assistant, Provider Configs, and Scoped MCP API Tokens.
 */

export type ApiTokenScope = 'read' | 'read_write' | 'read_write_destructive';

export interface ApiTokenDTO {
  id: string;
  userId: string;
  kitchenId: string;
  name: string;
  tokenPrefix: string;
  scope: ApiTokenScope;
  lastUsedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface CreateApiTokenDTO {
  name: string;
  scope: ApiTokenScope;
  expiresInDays?: number;
}

export interface CreatedApiTokenDTO {
  token: ApiTokenDTO;
  /** Plaintext secret returned exactly once upon creation. */
  rawToken: string;
}

export type AiProviderType = 'openai_compatible' | 'anthropic';

export type VisionSupport = 'yes' | 'no' | 'unknown';

export interface AiVisionCapabilityDTO {
  available: boolean;
  providerId: string | null;
  providerName: string | null;
  modelId: string | null;
  isLocal: boolean | null;
}

export interface AiCapabilitiesDTO {
  vision: AiVisionCapabilityDTO;
}

export interface AiProviderConfigDTO {
  id: string;
  kitchenId: string;
  name: string;
  providerType: AiProviderType;
  baseUrl: string;
  modelId: string;
  hasApiKey: boolean;
  apiKeyHint?: string;
  isDefault: boolean;
  temperature: number;
  maxTokens?: number;
  visionSupport: VisionSupport;
  isLocal: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAiProviderConfigDTO {
  name: string;
  providerType: AiProviderType;
  baseUrl: string;
  modelId: string;
  apiKey?: string | null;
  isDefault?: boolean;
  temperature?: number;
  maxTokens?: number;
  visionSupport?: VisionSupport;
}

export interface UpdateAiProviderConfigDTO {
  name?: string;
  providerType?: AiProviderType;
  baseUrl?: string;
  modelId?: string;
  /** Omit to keep existing key, pass empty string '' to clear key, or pass new key. */
  apiKey?: string | null;
  isDefault?: boolean;
  temperature?: number;
  maxTokens?: number | null;
  visionSupport?: VisionSupport;
}

export interface AiConversationDTO {
  id: string;
  kitchenId: string;
  userId: string;
  title: string;
  providerConfigId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiToolCallRecord {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiMessageAttachmentDTO {
  mediaId: string;
  url: string;
  mimeType: string;
}

export interface AiMessageDTO {
  id: string;
  conversationId: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  attachments?: AiMessageAttachmentDTO[];
  toolCalls?: AiToolCallRecord[];
  toolCallId?: string;
  toolName?: string;
  createdAt: string;
}

export interface AiPendingToolCallDTO {
  id: string;
  conversationId: string;
  toolCallId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  summary: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  expiresAt: string;
  createdAt: string;
}

export interface AiConversationDetailDTO {
  conversation: AiConversationDTO;
  messages: AiMessageDTO[];
  pendingToolCalls: AiPendingToolCallDTO[];
}
