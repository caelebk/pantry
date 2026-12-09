/**
 * AI Assistant Chat & Server-Side Destructive Tool Approval Service.
 * Handles conversation persistence, system prompt grounding, multi-step streaming tool loops,
 * and safe Approve/Deny continuation for destructive tools.
 */

import { LlmMessage } from '../ai/providers/provider.types.ts';
import {
  buildKitchenReferencePrompt,
  checkToolPermission,
  ensureToolsRegistered,
  ToolExecutionContext,
} from '../ai/tools/index.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  AiConversationDetailDTO,
  AiConversationDTO,
  AiMessageDTO,
  AiPendingToolCallDTO,
  AiToolCallRecord,
} from '../models/data-models/ai.model.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';

const MAX_TOOL_ITERATIONS = 6;
const PENDING_APPROVAL_TTL_MS = 30 * 60 * 1000; // 30 minutes

export type ChatSseEvent =
  | { type: 'conversation'; conversationId: string; title: string }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_start'; toolCallId: string; toolName: string; args: Record<string, unknown> }
  | { type: 'tool_result'; toolCallId: string; toolName: string; ok: boolean; summary: string }
  | {
    type: 'tool_approval_required';
    pendingToolCall: AiPendingToolCallDTO;
  }
  | { type: 'warning'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done'; conversationId: string };

interface ConversationRow {
  id: string;
  kitchen_id: string;
  user_id: string;
  title: string;
  provider_config_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls_json: string | null;
  tool_call_id: string | null;
  tool_name: string | null;
  created_at: string;
}

interface PendingToolRow {
  id: string;
  conversation_id: string;
  user_id: string;
  kitchen_id: string;
  provider_config_id: string | null;
  tool_call_id: string;
  tool_name: string;
  arguments_json: string;
  summary: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  expires_at: string;
  created_at: string;
}

function mapConversation(row: ConversationRow): AiConversationDTO {
  return {
    id: row.id,
    kitchenId: row.kitchen_id,
    userId: row.user_id,
    title: row.title,
    providerConfigId: row.provider_config_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row: MessageRow): AiMessageDTO {
  let toolCalls: AiToolCallRecord[] | undefined;
  if (row.tool_calls_json) {
    try {
      toolCalls = JSON.parse(row.tool_calls_json) as AiToolCallRecord[];
    } catch {
      toolCalls = undefined;
    }
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content ?? '',
    toolCalls,
    toolCallId: row.tool_call_id ?? undefined,
    toolName: row.tool_name ?? undefined,
    createdAt: row.created_at,
  };
}

function mapPendingTool(row: PendingToolRow): AiPendingToolCallDTO {
  let args: Record<string, unknown> = {};
  try {
    args = JSON.parse(row.arguments_json);
  } catch {
    args = {};
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    toolCallId: row.tool_call_id,
    toolName: row.tool_name,
    arguments: args,
    summary: row.summary,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function deriveTitle(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (clean.length <= 56) return clean || 'Kitchen chat';
  return `${clean.slice(0, 53)}...`;
}

function summarizeToolResult(toolName: string, result: unknown): string {
  if (result && typeof result === 'object') {
    const rec = result as Record<string, unknown>;
    if (typeof rec.count === 'number') return `${toolName} (${rec.count} items)`;
    if (typeof rec.addedCount === 'number') return `Added ${rec.addedCount} item(s)`;
    if (typeof rec.restockedCount === 'number') return `Restocked ${rec.restockedCount} item(s)`;
    if (typeof rec.deletedCount === 'number') return `Deleted ${rec.deletedCount} item(s)`;
    if (typeof rec.clearedCount === 'number') return `Cleared ${rec.clearedCount} item(s)`;
    if (rec.deleted === true) return `Deleted ${rec.name || rec.label || rec.id}`;
    if (typeof rec.name === 'string') return `${toolName}: ${rec.name}`;
    if (typeof rec.label === 'string') return `${toolName}: ${rec.label}`;
  }
  return `Completed ${toolName}`;
}

export class AiChatService {
  listConversations(kitchenId: string, userId: string): AiConversationDTO[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT * FROM ai_conversations
      WHERE kitchen_id = ? AND user_id = ?
      ORDER BY updated_at DESC
      LIMIT 50
    `).all(kitchenId, userId) as ConversationRow[];
    return rows.map(mapConversation);
  }

  getConversationDetail(
    conversationId: string,
    kitchenId: string,
    userId: string,
  ): AiConversationDetailDTO {
    const db = getDB();
    const convRow = db.prepare(`
      SELECT * FROM ai_conversations
      WHERE id = ? AND kitchen_id = ? AND user_id = ?
    `).get(conversationId, kitchenId, userId) as ConversationRow | undefined;

    if (!convRow) {
      throw new AppError(404, 'Conversation not found.');
    }

    const msgRows = db.prepare(`
      SELECT * FROM ai_messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC, rowid ASC
    `).all(conversationId) as MessageRow[];

    const pendingRows = db.prepare(`
      SELECT * FROM ai_pending_tool_calls
      WHERE conversation_id = ? AND user_id = ? AND kitchen_id = ?
        AND status = 'pending' AND datetime(expires_at) > datetime('now')
      ORDER BY created_at ASC
    `).all(conversationId, userId, kitchenId) as PendingToolRow[];

    return {
      conversation: mapConversation(convRow),
      messages: msgRows.map(mapMessage),
      pendingToolCalls: pendingRows.map(mapPendingTool),
    };
  }

  deleteConversation(conversationId: string, kitchenId: string, userId: string): boolean {
    const db = getDB();
    const existing = db.prepare(`
      SELECT id FROM ai_conversations WHERE id = ? AND kitchen_id = ? AND user_id = ?
    `).get(conversationId, kitchenId, userId) as { id: string } | undefined;

    if (!existing) {
      throw new AppError(404, 'Conversation not found.');
    }

    db.prepare('DELETE FROM ai_conversations WHERE id = ? AND kitchen_id = ? AND user_id = ?').run(
      conversationId,
      kitchenId,
      userId,
    );
    return true;
  }

  private createConversation(
    kitchenId: string,
    userId: string,
    title: string,
    providerConfigId: string,
  ): AiConversationDTO {
    const db = getDB();
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO ai_conversations (id, kitchen_id, user_id, title, provider_config_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, kitchenId, userId, title, providerConfigId);

    const row = db.prepare('SELECT * FROM ai_conversations WHERE id = ?').get(
      id,
    ) as ConversationRow;
    return mapConversation(row);
  }

  private appendMessage(
    conversationId: string,
    msg: {
      role: 'user' | 'assistant' | 'tool';
      content: string;
      toolCalls?: AiToolCallRecord[];
      toolCallId?: string;
      toolName?: string;
    },
  ): void {
    const db = getDB();
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO ai_messages (id, conversation_id, role, content, tool_calls_json, tool_call_id, tool_name)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      conversationId,
      msg.role,
      msg.content,
      msg.toolCalls ? JSON.stringify(msg.toolCalls) : null,
      msg.toolCallId ?? null,
      msg.toolName ?? null,
    );
    db.prepare(`UPDATE ai_conversations SET updated_at = datetime('now') WHERE id = ?`).run(
      conversationId,
    );
  }

  private resolveUnansweredPendingApprovals(
    conversationId: string,
    userId: string,
    kitchenId: string,
    reason: string,
  ): void {
    const db = getDB();
    const pendingRows = db.prepare(`
      SELECT * FROM ai_pending_tool_calls
      WHERE conversation_id = ? AND user_id = ? AND kitchen_id = ? AND status = 'pending'
      ORDER BY created_at ASC
    `).all(conversationId, userId, kitchenId) as PendingToolRow[];

    for (const row of pendingRows) {
      db.prepare(`UPDATE ai_pending_tool_calls SET status = 'denied' WHERE id = ?`).run(row.id);
      this.appendMessage(conversationId, {
        role: 'tool',
        toolCallId: row.tool_call_id,
        toolName: row.tool_name,
        content: JSON.stringify({ rejected: true, reason }),
      });
    }
  }

  private loadLlmHistory(conversationId: string): LlmMessage[] {
    const db = getDB();
    const rows = db.prepare(`
      SELECT * FROM ai_messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC, rowid ASC
    `).all(conversationId) as MessageRow[];

    return rows.map((r) => {
      const mapped = mapMessage(r);
      return {
        role: mapped.role,
        content: mapped.content,
        toolCalls: mapped.toolCalls,
        toolCallId: mapped.toolCallId,
        toolName: mapped.toolName,
      };
    });
  }

  async *streamChat(params: {
    message: string;
    conversationId?: string;
    providerConfigId?: string;
    ctx: ToolExecutionContext;
    signal?: AbortSignal;
  }): AsyncGenerator<ChatSseEvent, void, unknown> {
    const resolved = await aiProviderService.resolveForExecution(
      params.ctx.kitchenId,
      params.providerConfigId,
    );

    let conversation: AiConversationDTO;
    if (params.conversationId) {
      const detail = this.getConversationDetail(
        params.conversationId,
        params.ctx.kitchenId,
        params.ctx.userId,
      );
      conversation = detail.conversation;
    } else {
      conversation = this.createConversation(
        params.ctx.kitchenId,
        params.ctx.userId,
        deriveTitle(params.message),
        resolved.dto.id,
      );
    }

    yield {
      type: 'conversation',
      conversationId: conversation.id,
      title: conversation.title,
    };

    // Auto-close any unresolved pending approvals so the LLM history never has orphaned tool_call_ids
    this.resolveUnansweredPendingApprovals(
      conversation.id,
      params.ctx.userId,
      params.ctx.kitchenId,
      'User sent a new message before approving this action.',
    );

    this.appendMessage(conversation.id, {
      role: 'user',
      content: params.message.trim(),
    });

    yield* this.runToolLoop(conversation.id, resolved, params.ctx, params.signal);
  }

  async *resolvePendingToolCall(params: {
    pendingId: string;
    decision: 'approve' | 'deny';
    ctx: ToolExecutionContext;
    signal?: AbortSignal;
  }): AsyncGenerator<ChatSseEvent, void, unknown> {
    const db = getDB();
    const row = db.prepare(`
      SELECT * FROM ai_pending_tool_calls
      WHERE id = ? AND user_id = ? AND kitchen_id = ?
    `).get(params.pendingId, params.ctx.userId, params.ctx.kitchenId) as PendingToolRow | undefined;

    if (!row) {
      throw new AppError(404, 'Pending approval request not found.');
    }
    if (row.status !== 'pending') {
      throw new AppError(409, `This action has already been ${row.status}.`);
    }
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare(`UPDATE ai_pending_tool_calls SET status = 'expired' WHERE id = ?`).run(row.id);
      this.appendMessage(row.conversation_id, {
        role: 'tool',
        toolCallId: row.tool_call_id,
        toolName: row.tool_name,
        content: JSON.stringify({
          rejected: true,
          reason: 'This approval request expired before the user responded.',
        }),
      });
      throw new AppError(410, 'This approval request has expired. Please re-ask the assistant.');
    }

    const pending = mapPendingTool(row);
    const registry = ensureToolsRegistered();

    if (params.decision === 'deny') {
      db.prepare(`UPDATE ai_pending_tool_calls SET status = 'denied' WHERE id = ?`).run(row.id);
      const rejectionPayload = JSON.stringify({
        rejected: true,
        reason: 'The user declined this destructive action.',
      });
      this.appendMessage(row.conversation_id, {
        role: 'tool',
        toolCallId: pending.toolCallId,
        toolName: pending.toolName,
        content: rejectionPayload,
      });
      yield {
        type: 'tool_result',
        toolCallId: pending.toolCallId,
        toolName: pending.toolName,
        ok: false,
        summary: `Declined: ${pending.summary}`,
      };
    } else {
      db.prepare(`UPDATE ai_pending_tool_calls SET status = 'approved' WHERE id = ?`).run(row.id);
      yield {
        type: 'tool_start',
        toolCallId: pending.toolCallId,
        toolName: pending.toolName,
        args: pending.arguments,
      };
      try {
        const result = await registry.execute(pending.toolName, pending.arguments, {
          ...params.ctx,
          destructiveApproved: true,
        });
        this.appendMessage(row.conversation_id, {
          role: 'tool',
          toolCallId: pending.toolCallId,
          toolName: pending.toolName,
          content: JSON.stringify(result),
        });
        yield {
          type: 'tool_result',
          toolCallId: pending.toolCallId,
          toolName: pending.toolName,
          ok: true,
          summary: summarizeToolResult(pending.toolName, result),
        };
      } catch (err: unknown) {
        const msg = err instanceof AppError ? err.message : 'Tool execution failed.';
        this.appendMessage(row.conversation_id, {
          role: 'tool',
          toolCallId: pending.toolCallId,
          toolName: pending.toolName,
          content: JSON.stringify({ error: msg }),
        });
        yield {
          type: 'tool_result',
          toolCallId: pending.toolCallId,
          toolName: pending.toolName,
          ok: false,
          summary: msg,
        };
      }
    }

    // If there are still other pending approvals in the same batch, pause until resolved
    const remainingPending = db.prepare(`
      SELECT * FROM ai_pending_tool_calls
      WHERE conversation_id = ? AND user_id = ? AND kitchen_id = ? AND status = 'pending'
      ORDER BY created_at ASC
    `).all(row.conversation_id, params.ctx.userId, params.ctx.kitchenId) as PendingToolRow[];

    if (remainingPending.length > 0) {
      yield { type: 'done', conversationId: row.conversation_id };
      return;
    }

    const resolved = await aiProviderService.resolveForExecution(
      params.ctx.kitchenId,
      row.provider_config_id ?? undefined,
    );
    yield* this.runToolLoop(row.conversation_id, resolved, params.ctx, params.signal);
  }

  private async *runToolLoop(
    conversationId: string,
    resolved: ResolvedProviderConfig,
    ctx: ToolExecutionContext,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatSseEvent, void, unknown> {
    const registry = ensureToolsRegistered();
    const kitchenRef = await buildKitchenReferencePrompt(ctx.kitchenId);
    const systemPrompt = [
      'You are Pantry Assistant, a calm, practical household kitchen assistant.',
      'Help the user manage their physical stock (Ingredient Items), Ingredients catalog, Ingredient Groups, Recipes, Meal Planner, and Shopping List.',
      'Always use Pantry tools to check real stock before answering questions about what is on hand or expiring. Be concise and practical.',
      kitchenRef,
    ].join('\n\n');

    let toolsEnabled = true;

    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
      const history = this.loadLlmHistory(conversationId);
      const messages: LlmMessage[] = [
        { role: 'system', content: systemPrompt },
        ...history,
      ];
      const availableTools = toolsEnabled ? registry.listForContext(ctx) : [];

      let assistantText = '';
      let requestedToolCalls: AiToolCallRecord[] = [];
      let streamError: { message: string; toolsUnsupported?: boolean } | null = null;

      for await (
        const event of resolved.adapter.streamChat({
          baseUrl: resolved.dto.baseUrl,
          modelId: resolved.dto.modelId,
          apiKey: resolved.apiKey,
          temperature: resolved.dto.temperature,
          maxTokens: resolved.dto.maxTokens,
          messages,
          tools: availableTools,
          signal,
        })
      ) {
        if (event.type === 'text_delta') {
          assistantText += event.text;
          yield { type: 'text_delta', text: event.text };
        } else if (event.type === 'tool_calls') {
          requestedToolCalls = event.toolCalls;
        } else if (event.type === 'error') {
          streamError = { message: event.message, toolsUnsupported: event.toolsUnsupported };
        }
      }

      if (streamError) {
        // Graceful fallback if a local model endpoint rejects native `tools`
        if (streamError.toolsUnsupported && toolsEnabled) {
          toolsEnabled = false;
          yield {
            type: 'warning',
            message:
              'Selected local model does not support tool calling; retrying in chat-only mode.',
          };
          continue;
        }
        yield { type: 'error', message: streamError.message };
        yield { type: 'done', conversationId };
        return;
      }

      // Persist assistant turn
      if (assistantText || requestedToolCalls.length > 0) {
        this.appendMessage(conversationId, {
          role: 'assistant',
          content: assistantText,
          toolCalls: requestedToolCalls.length > 0 ? requestedToolCalls : undefined,
        });
      }

      if (requestedToolCalls.length === 0) {
        yield { type: 'done', conversationId };
        return;
      }

      // Execute safe tools immediately; pause & store pending approvals for destructive tools
      let pausedForApproval = false;
      const db = getDB();

      for (const tc of requestedToolCalls) {
        const toolDef = registry.get(tc.name);
        if (!toolDef) {
          const errMsg = `Unknown tool "${tc.name}".`;
          this.appendMessage(conversationId, {
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify({ error: errMsg }),
          });
          yield {
            type: 'tool_result',
            toolCallId: tc.id,
            toolName: tc.name,
            ok: false,
            summary: errMsg,
          };
          continue;
        }

        const perm = checkToolPermission(toolDef, ctx);
        if (!perm.allowed && perm.requiresApproval) {
          const pendingId = crypto.randomUUID();
          const summary = toolDef.summarize ? toolDef.summarize(tc.arguments) : `${tc.name}`;
          const expiresAt = new Date(Date.now() + PENDING_APPROVAL_TTL_MS).toISOString();

          db.prepare(`
            INSERT INTO ai_pending_tool_calls (
              id, conversation_id, user_id, kitchen_id, provider_config_id,
              tool_call_id, tool_name, arguments_json, summary, status, expires_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
          `).run(
            pendingId,
            conversationId,
            ctx.userId,
            ctx.kitchenId,
            resolved.dto.id,
            tc.id,
            tc.name,
            JSON.stringify(tc.arguments),
            summary,
            expiresAt,
          );

          const savedRow = db.prepare('SELECT * FROM ai_pending_tool_calls WHERE id = ?').get(
            pendingId,
          ) as PendingToolRow;
          yield {
            type: 'tool_approval_required',
            pendingToolCall: mapPendingTool(savedRow),
          };
          pausedForApproval = true;
          continue;
        }

        if (!perm.allowed) {
          const deniedMsg = perm.reason || 'Permission denied.';
          this.appendMessage(conversationId, {
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify({ error: deniedMsg }),
          });
          yield {
            type: 'tool_result',
            toolCallId: tc.id,
            toolName: tc.name,
            ok: false,
            summary: deniedMsg,
          };
          continue;
        }

        yield { type: 'tool_start', toolCallId: tc.id, toolName: tc.name, args: tc.arguments };
        try {
          const output = await registry.execute(tc.name, tc.arguments, ctx);
          this.appendMessage(conversationId, {
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify(output),
          });
          yield {
            type: 'tool_result',
            toolCallId: tc.id,
            toolName: tc.name,
            ok: true,
            summary: summarizeToolResult(tc.name, output),
          };
        } catch (err: unknown) {
          const msg = err instanceof AppError ? err.message : 'Tool execution failed.';
          this.appendMessage(conversationId, {
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify({ error: msg }),
          });
          yield {
            type: 'tool_result',
            toolCallId: tc.id,
            toolName: tc.name,
            ok: false,
            summary: msg,
          };
        }
      }

      if (pausedForApproval) {
        yield { type: 'done', conversationId };
        return;
      }
    }

    yield {
      type: 'warning',
      message: 'Reached maximum tool steps for this turn. Send a follow-up message to continue.',
    };
    yield { type: 'done', conversationId };
  }
}

export const aiChatService = new AiChatService();
