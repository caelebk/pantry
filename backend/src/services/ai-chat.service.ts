/**
 * AI Assistant Chat & Server-Side Destructive Tool Approval Service.
 * Handles conversation persistence, system prompt grounding, multi-step streaming tool loops,
 * and safe Approve/Deny continuation for destructive tools.
 */

import { LlmImagePart, LlmMessage } from '../ai/providers/provider.types.ts';
import { loadKitchenMediaImage } from '../ai/vision/image-input.ts';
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
  AiMessageAttachmentDTO,
  AiMessageDTO,
  AiPendingToolCallDTO,
  AiToolCallRecord,
} from '../models/data-models/ai.model.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';

export const MAX_TOOL_ITERATIONS = 12;
const MAX_HISTORY_IMAGES = 8;
const PENDING_APPROVAL_TTL_MS = 30 * 60 * 1000; // 30 minutes
const TOOL_STEP_LIMIT_INSTRUCTION =
  'You have reached the tool step limit for this turn. Do not request any more tools. Provide a concise final summary of everything completed so far based on the tool results, and note anything remaining that the user can ask you to continue.';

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
  attachments_json: string | null;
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

function parseAttachmentsJson(raw: string | null): AiMessageAttachmentDTO[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const valid: AiMessageAttachmentDTO[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { mediaId?: unknown }).mediaId === 'string' &&
        typeof (item as { mimeType?: unknown }).mimeType === 'string'
      ) {
        const mediaId = (item as { mediaId: string }).mediaId;
        const mimeType = (item as { mimeType: string }).mimeType;
        valid.push({
          mediaId,
          url: `/api/v1/media/${mediaId}`,
          mimeType,
        });
      }
    }
    return valid.length > 0 ? valid : undefined;
  } catch {
    return undefined;
  }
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
  const attachments = parseAttachmentsJson(row.attachments_json);
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content ?? '',
    attachments,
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

function deriveTitle(message: string, hasImages = false): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  if (!clean) return hasImages ? 'Photo chat' : 'Kitchen chat';
  if (clean.length <= 56) return clean;
  return `${clean.slice(0, 53)}...`;
}

function summarizeToolResult(toolName: string, result: unknown): string {
  if (result && typeof result === 'object') {
    const rec = result as Record<string, unknown>;
    if (Array.isArray(rec.deductions)) {
      const lowStockCount = Array.isArray(rec.lowStockIngredients)
        ? rec.lowStockIngredients.length
        : 0;
      const suffix = lowStockCount > 0 ? `, ${lowStockCount} low-stock alert(s)` : '';
      return `Cooked recipe (${rec.deductions.length} deduction(s)${suffix})`;
    }
    if (typeof rec.addedCount === 'number' && typeof rec.mergedCount === 'number') {
      return `Synced ${rec.addedCount} added, ${rec.mergedCount} merged`;
    }
    if (Array.isArray(rec.expiringItems) && Array.isArray(rec.tonightMeals)) {
      return `Digest: ${rec.expiringItems.length} expiring, ${rec.tonightMeals.length} meal(s) today`;
    }
    if (typeof rec.count === 'number') return `${toolName} (${rec.count} items)`;
    if (typeof rec.addedCount === 'number') return `Added ${rec.addedCount} item(s)`;
    if (typeof rec.restockedCount === 'number') return `Restocked ${rec.restockedCount} item(s)`;
    if (typeof rec.deletedCount === 'number') return `Deleted ${rec.deletedCount} item(s)`;
    if (typeof rec.clearedCount === 'number') return `Cleared ${rec.clearedCount} item(s)`;
    if (rec.archived === true) return `Archived ${rec.name || rec.label || rec.id || toolName}`;
    if (rec.removed === true) return `Removed link (${toolName})`;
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
      attachments?: AiMessageAttachmentDTO[];
      toolCalls?: AiToolCallRecord[];
      toolCallId?: string;
      toolName?: string;
    },
  ): void {
    const db = getDB();
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO ai_messages (
        id, conversation_id, role, content, attachments_json, tool_calls_json, tool_call_id, tool_name
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      conversationId,
      msg.role,
      msg.content,
      msg.attachments && msg.attachments.length > 0 ? JSON.stringify(msg.attachments) : null,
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

  private async loadLlmHistory(conversationId: string, kitchenId: string): Promise<LlmMessage[]> {
    const db = getDB();
    const rows = db.prepare(`
      SELECT * FROM ai_messages
      WHERE conversation_id = ?
      ORDER BY created_at ASC, rowid ASC
    `).all(conversationId) as MessageRow[];

    const mapped = rows.map(mapMessage);
    const messages: LlmMessage[] = mapped.map((m) => ({
      role: m.role,
      content: m.content,
      toolCalls: m.toolCalls,
      toolCallId: m.toolCallId,
      toolName: m.toolName,
    }));

    // Walk newest-to-oldest so the most recent turns keep their images up to MAX_HISTORY_IMAGES.
    let remainingImages = MAX_HISTORY_IMAGES;
    for (let i = mapped.length - 1; i >= 0; i--) {
      const m = mapped[i];
      if (m.role !== 'user' || !m.attachments || m.attachments.length === 0) continue;
      if (remainingImages <= 0) break;

      const loaded: LlmImagePart[] = [];
      let missingCount = 0;

      for (let j = m.attachments.length - 1; j >= 0; j--) {
        if (remainingImages <= 0) break;
        const att = m.attachments[j];
        try {
          const img = await loadKitchenMediaImage(kitchenId, att.mediaId);
          loaded.unshift({ mimeType: img.mimeType, base64: img.imageBase64 });
          remainingImages--;
        } catch {
          missingCount++;
        }
      }

      if (loaded.length > 0) {
        messages[i].images = loaded;
      }
      if (missingCount > 0) {
        const note = missingCount === 1
          ? '[Attached image is no longer available]'
          : `[${missingCount} attached images are no longer available]`;
        messages[i].content = messages[i].content ? `${messages[i].content}\n${note}` : note;
      }
    }

    return messages;
  }

  async *streamChat(params: {
    message?: string;
    mediaIds?: string[];
    conversationId?: string;
    providerConfigId?: string;
    ctx: ToolExecutionContext;
    signal?: AbortSignal;
    /** Optional internal override for testing iteration caps without hitting the default limit. */
    maxToolIterations?: number;
  }): AsyncGenerator<ChatSseEvent, void, unknown> {
    const resolved = await aiProviderService.resolveForExecution(
      params.ctx.kitchenId,
      params.providerConfigId,
    );

    const trimmedMessage = (params.message ?? '').trim();
    const mediaIds = params.mediaIds?.map((id) => id.trim()).filter(Boolean) ?? [];
    const attachments: AiMessageAttachmentDTO[] = [];

    if (mediaIds.length > 0) {
      if (resolved.dto.visionSupport === 'no') {
        throw new AppError(
          400,
          `Selected model endpoint "${resolved.dto.name}" does not support image inputs. Choose a vision-capable model or enable "Can read images" in Endpoints.`,
        );
      }

      // Validate kitchen tenancy & image format/size before persisting conversation or message.
      for (const mediaId of mediaIds) {
        const img = await loadKitchenMediaImage(params.ctx.kitchenId, mediaId);
        attachments.push({
          mediaId,
          url: `/api/v1/media/${mediaId}`,
          mimeType: img.mimeType,
        });
      }
    }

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
        deriveTitle(trimmedMessage, attachments.length > 0),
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
      content: trimmedMessage,
      attachments: attachments.length > 0 ? attachments : undefined,
    });

    yield* this.runToolLoop(
      conversation.id,
      resolved,
      params.ctx,
      params.signal,
      params.maxToolIterations,
    );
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
    maxToolIterations?: number,
  ): AsyncGenerator<ChatSseEvent, void, unknown> {
    const maxIterations = maxToolIterations ?? MAX_TOOL_ITERATIONS;
    const registry = ensureToolsRegistered();
    const kitchenRef = await buildKitchenReferencePrompt(ctx.kitchenId);
    const systemPrompt = [
      'You are Pantry Assistant, a calm, practical household kitchen assistant.',
      'Scope: Help the user manage physical stock (Ingredient Items), taxonomy (Ingredient Categories, Ingredient Groups, Ingredients), low-stock staples, Recipes, cooking & FIFO stock deductions, Meal Planner, Shopping List, Dining (Restaurants, Dishes, Delivery Providers), and Kitchen Digest.',
      'Photos: When the user shares photos (fridge/pantry shelves, receipts, dishes, or recipes), inspect them directly and use Pantry tools to log items, meals, recipes, or shopping items.',
      [
        'Tool execution rules:',
        '- Execute tool calls without narrating intermediate steps or writing filler lead-ins like "Now creating..." or trailing colons. Let tool calls run silently and write one clean final response once all tools finish.',
        '- Batch independent read or write tool calls in parallel in a single turn whenever possible (for example, call list_ingredients and list_ingredient_groups_and_categories together, or create multiple missing ingredients in one turn).',
        '- Before calling create_recipe or log_ingredient_item, check existing Ingredients and valid Units (using list_ingredients and the kitchen reference below) so you reuse exact IDs and units and avoid retries.',
        '- Never claim an action succeeded before a tool result confirms it. If a tool returns an error, fix the input and retry or explain clearly what could not be completed.',
      ].join('\n'),
      'Response style: Always use Pantry tools to check real stock before answering questions about what is on hand or expiring. Be concise, practical, and easy to scan. After multi-step mutations, give a short grouped summary (bullet points of what was added, updated, or skipped) instead of play-by-play narration.',
      kitchenRef,
    ].join('\n\n');

    let toolsEnabled = true;

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const history = await this.loadLlmHistory(conversationId, ctx.kitchenId);
      const messages: LlmMessage[] = [
        { role: 'system', content: systemPrompt },
        ...history,
      ];
      const availableTools = toolsEnabled ? registry.listForContext(ctx) : [];

      let assistantText = '';
      let requestedToolCalls: AiToolCallRecord[] = [];
      let streamError: {
        message: string;
        toolsUnsupported?: boolean;
        visionUnsupported?: boolean;
      } | null = null;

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
          streamError = {
            message: event.message,
            toolsUnsupported: event.toolsUnsupported,
            visionUnsupported: event.visionUnsupported,
          };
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
        if (streamError.visionUnsupported) {
          yield {
            type: 'error',
            message:
              `Selected model endpoint "${resolved.dto.name}" rejected the image input. Choose a vision-capable model or verify image support in Endpoints. (${streamError.message})`,
          };
          yield { type: 'done', conversationId };
          return;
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

    // Guaranteed tool-free wrap-up turn so the user never ends on a dangling tool call.
    const wrapUpHistory = await this.loadLlmHistory(conversationId, ctx.kitchenId);
    const wrapUpMessages: LlmMessage[] = [
      { role: 'system', content: systemPrompt },
      ...wrapUpHistory,
      { role: 'system', content: TOOL_STEP_LIMIT_INSTRUCTION },
    ];

    let finalText = '';
    let wrapUpError: string | null = null;

    for await (
      const event of resolved.adapter.streamChat({
        baseUrl: resolved.dto.baseUrl,
        modelId: resolved.dto.modelId,
        apiKey: resolved.apiKey,
        temperature: resolved.dto.temperature,
        maxTokens: resolved.dto.maxTokens,
        messages: wrapUpMessages,
        tools: [],
        signal,
      })
    ) {
      if (event.type === 'text_delta') {
        finalText += event.text;
        yield { type: 'text_delta', text: event.text };
      } else if (event.type === 'error') {
        wrapUpError = event.message;
      }
    }

    if (finalText) {
      this.appendMessage(conversationId, {
        role: 'assistant',
        content: finalText,
      });
    } else if (wrapUpError) {
      yield { type: 'error', message: wrapUpError };
    }

    yield {
      type: 'warning',
      message: 'Reached maximum tool steps for this turn. Send a follow-up message to continue.',
    };
    yield { type: 'done', conversationId };
  }
}

export const aiChatService = new AiChatService();
