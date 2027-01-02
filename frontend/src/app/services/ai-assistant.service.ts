import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';
import {
  AiConversationDetailDTO,
  AiConversationDTO,
  AiMessageAttachmentDTO,
  AiPendingToolCallDTO,
  AiProviderConfigDTO,
  AiProviderType,
  AiSseEvent,
  ApiTokenDTO,
  CreateAiProviderConfigDTO,
  CreateApiTokenDTO,
  CreatedApiTokenDTO,
  DiscoverModelsResult,
  UpdateAiProviderConfigDTO,
} from '../models/ai.model';
import { IngredientGroupService } from './inventory/ingredient-group.service';
import { IngredientService } from './inventory/ingredient.service';
import { ItemService } from './inventory/item.service';
import { MealPlannerService } from './meal-planner.service';
import { MediaService } from './media.service';
import { RecipeService } from './recipe.service';
import { ShoppingListService } from './shopping-list.service';
import { ToastService } from './toast.service';

interface ApiEnvelope<T> {
  status: 'success' | 'error';
  data: T;
  message?: string;
}

export interface ToolActivityPill {
  toolCallId: string;
  toolName: string;
  status: 'running' | 'done' | 'error';
  summary: string;
}

export const MAX_CHAT_ATTACHMENTS = 4;

const ALLOWED_CHAT_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface DraftChatAttachment {
  localId: string;
  previewUrl: string;
  mediaId: string | null;
  url: string | null;
  mimeType: string;
  uploading: boolean;
  error: string | null;
}

export interface ChatTurnView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: AiMessageAttachmentDTO[];
  tools: ToolActivityPill[];
}

const TAXONOMY_MUTATION_TOOLS = new Set([
  'create_ingredient_category',
  'update_ingredient_category',
  'delete_ingredient_category',
  'create_ingredient',
  'update_ingredient',
  'delete_ingredient',
  'reconcile_ingredient_units',
  'create_ingredient_group',
  'update_ingredient_group',
  'delete_ingredient_group',
]);

const STOCK_MUTATION_TOOLS = new Set([
  'log_ingredient_item',
  'update_ingredient_item',
  'delete_ingredient_item',
  'bulk_clear_stock',
  'bulk_delete_ingredient_items',
  'restock_purchased_items',
  'cook_recipe',
]);

const RECIPE_MUTATION_TOOLS = new Set(['create_recipe', 'update_recipe', 'delete_recipe']);

const MEAL_PLAN_MUTATION_TOOLS = new Set([
  'create_meal_plan',
  'update_meal_plan',
  'delete_meal_plan',
  'cook_recipe',
]);

const SHOPPING_MUTATION_TOOLS = new Set([
  'add_shopping_list_items',
  'update_shopping_list_item',
  'mark_shopping_items_bought',
  'set_shopping_items_checked',
  'delete_shopping_list_item',
  'bulk_delete_shopping_list_items',
  'clear_checked_shopping_items',
  'restock_purchased_items',
  'sync_meal_plan_to_shopping_list',
]);

@Injectable({
  providedIn: 'root',
})
export class AiAssistantService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly ingredientService = inject(IngredientService);
  private readonly ingredientGroupService = inject(IngredientGroupService);
  private readonly itemService = inject(ItemService);
  private readonly recipeService = inject(RecipeService);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly mealPlannerService = inject(MealPlannerService);
  private readonly mediaService = inject(MediaService, { optional: true });

  private readonly apiBase = '/api/v1';

  // Root-scoped persistent assistant workspace state (survives route navigation)
  readonly providers = signal<AiProviderConfigDTO[]>([]);
  readonly selectedProviderId = signal<string | null>(null);
  readonly conversations = signal<AiConversationDTO[]>([]);
  readonly activeConversationId = signal<string | null>(null);
  readonly turns = signal<ChatTurnView[]>([]);
  readonly pendingApprovals = signal<AiPendingToolCallDTO[]>([]);
  readonly loadingWorkspace = signal(true);
  readonly loadingConversation = signal(false);
  readonly streaming = signal(false);
  readonly warningBanner = signal<string | null>(null);
  readonly draftMessage = signal('');
  readonly draftAttachments = signal<DraftChatAttachment[]>([]);
  readonly hasUploadingAttachments = computed(() =>
    this.draftAttachments().some((a) => a.uploading),
  );

  private loadedKitchenId: string | null = null;
  private nextLocalAttachmentId = 0;
  private activeAbortController: AbortController | null = null;
  private readonly turnsNeedingParagraphBreak = new Set<string>();
  private providersSub?: Subscription;
  private conversationsSub?: Subscription;
  private detailSub?: Subscription;

  constructor() {
    effect(() => {
      const kitchenId = this.authService.activeKitchen()?.id ?? null;
      if (this.loadedKitchenId !== null && this.loadedKitchenId !== kitchenId) {
        this.resetWorkspace();
      }
    });
  }

  /**
   * Ensures the assistant workspace is loaded for the given kitchen without resetting
   * an active/in-progress conversation when simply navigating back to `/assistant`.
   */
  ensureWorkspaceLoaded(kitchenId: string): void {
    if (this.loadedKitchenId === kitchenId) {
      return;
    }
    this.loadedKitchenId = kitchenId;
    this.stopStreaming();
    this.loadWorkspace();
  }

  /** Clears all cached workspace state on logout or kitchen removal. */
  resetWorkspace(): void {
    this.loadedKitchenId = null;
    this.providersSub?.unsubscribe();
    this.conversationsSub?.unsubscribe();
    this.detailSub?.unsubscribe();
    this.stopStreaming();
    this.providers.set([]);
    this.selectedProviderId.set(null);
    this.conversations.set([]);
    this.activeConversationId.set(null);
    this.turns.set([]);
    this.turnsNeedingParagraphBreak.clear();
    this.pendingApprovals.set([]);
    this.warningBanner.set(null);
    this.draftMessage.set('');
    this.clearDraftAttachments();
    this.loadingWorkspace.set(false);
    this.loadingConversation.set(false);
  }

  loadWorkspace(): void {
    this.providersSub?.unsubscribe();
    this.conversationsSub?.unsubscribe();
    this.detailSub?.unsubscribe();

    this.loadingWorkspace.set(true);
    this.activeConversationId.set(null);
    this.turns.set([]);
    this.turnsNeedingParagraphBreak.clear();
    this.pendingApprovals.set([]);
    this.warningBanner.set(null);

    this.providersSub = this.listProviders().subscribe({
      next: (list) => {
        this.providers.set(list);
        const current = this.selectedProviderId();
        if (!current || !list.some((p) => p.id === current)) {
          const def = list.find((p) => p.isDefault) ?? list[0] ?? null;
          this.selectedProviderId.set(def?.id ?? null);
        }
        this.loadingWorkspace.set(false);
      },
      error: () => {
        this.loadingWorkspace.set(false);
        this.toast.showError(this.transloco.translate('assistant.loadError'));
      },
    });

    this.conversationsSub = this.listConversations().subscribe({
      next: (list) => this.conversations.set(list),
      error: () => this.conversations.set([]),
    });
  }

  reloadProviders(): void {
    this.listProviders().subscribe({
      next: (list) => {
        this.providers.set(list);
        const def = list.find((p) => p.isDefault) ?? list[0] ?? null;
        if (!this.selectedProviderId() || !list.some((p) => p.id === this.selectedProviderId())) {
          this.selectedProviderId.set(def?.id ?? null);
        }
      },
    });
  }

  startNewChat(): void {
    this.stopStreaming();
    this.activeConversationId.set(null);
    this.turns.set([]);
    this.turnsNeedingParagraphBreak.clear();
    this.pendingApprovals.set([]);
    this.warningBanner.set(null);
    this.clearDraftAttachments();
  }

  attachImageFiles(files: FileList | File[]): void {
    const incoming = Array.from(files);
    if (incoming.length === 0) return;

    const valid: File[] = [];
    let hadUnsupported = false;
    for (const file of incoming) {
      if (ALLOWED_CHAT_IMAGE_TYPES.has(file.type)) {
        valid.push(file);
      } else {
        hadUnsupported = true;
      }
    }

    if (hadUnsupported) {
      this.toast.showError(this.transloco.translate('assistant.unsupportedImageTypeError'));
    }

    const remaining = MAX_CHAT_ATTACHMENTS - this.draftAttachments().length;
    if (valid.length > remaining) {
      this.toast.showError(
        this.transloco.translate('assistant.maxImagesError', { max: MAX_CHAT_ATTACHMENTS }),
      );
    }

    const toUpload = valid.slice(0, Math.max(0, remaining));
    if (toUpload.length === 0) return;

    if (!this.mediaService) {
      this.toast.showError(this.transloco.translate('assistant.imageUploadError'));
      return;
    }

    const uploadKitchenId = this.authService.activeKitchen()?.id ?? null;

    for (const file of toUpload) {
      const localId = `att-${Date.now()}-${++this.nextLocalAttachmentId}`;
      const previewUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : '';

      this.draftAttachments.update((list) => [
        ...list,
        {
          localId,
          previewUrl,
          mediaId: null,
          url: null,
          mimeType: file.type,
          uploading: true,
          error: null,
        },
      ]);

      this.mediaService.uploadPhoto(file).subscribe({
        next: (res) => {
          const stillAttached = this.draftAttachments().some((a) => a.localId === localId);
          if (!stillAttached) {
            if (this.authService.activeKitchen()?.id === uploadKitchenId) {
              this.mediaService?.deletePhoto(res.id).subscribe({ error: () => undefined });
            }
            return;
          }
          this.draftAttachments.update((list) =>
            list.map((a) =>
              a.localId === localId
                ? {
                    ...a,
                    mediaId: res.id,
                    url: res.url,
                    mimeType: res.mimeType,
                    uploading: false,
                    error: null,
                  }
                : a,
            ),
          );
        },
        error: () => {
          const target = this.draftAttachments().find((a) => a.localId === localId);
          if (!target) return;
          this.revokePreviewUrl(target.previewUrl);
          this.draftAttachments.update((list) => list.filter((a) => a.localId !== localId));
          this.toast.showError(this.transloco.translate('assistant.imageUploadError'));
        },
      });
    }
  }

  removeDraftAttachment(localId: string): void {
    const target = this.draftAttachments().find((a) => a.localId === localId);
    if (!target) return;
    this.revokePreviewUrl(target.previewUrl);
    this.draftAttachments.update((list) => list.filter((a) => a.localId !== localId));
    if (target.mediaId) {
      this.mediaService?.deletePhoto(target.mediaId).subscribe({ error: () => undefined });
    }
  }

  private clearDraftAttachments(): void {
    for (const att of this.draftAttachments()) {
      this.revokePreviewUrl(att.previewUrl);
    }
    this.draftAttachments.set([]);
  }

  private revokePreviewUrl(url: string): void {
    if (!url) return;
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    } catch {
      // Ignore cleanup failures in test environments
    }
  }

  selectConversation(conv: AiConversationDTO): void {
    this.detailSub?.unsubscribe();
    this.stopStreaming();
    this.activeConversationId.set(conv.id);
    this.warningBanner.set(null);
    this.loadingConversation.set(true);

    this.detailSub = this.getConversation(conv.id).subscribe({
      next: (detail) => {
        const toolResultsByCallId = new Map<
          string,
          { status: 'done' | 'error'; summary: string }
        >();
        for (const m of detail.messages) {
          if (m.role !== 'tool' || !m.toolCallId) continue;
          const toolName = m.toolName ?? '';
          let status: 'done' | 'error' = 'done';
          let summary = toolName;
          try {
            const parsed = JSON.parse(m.content) as Record<string, unknown> | null;
            if (parsed && typeof parsed === 'object') {
              const errorMsg = typeof parsed['error'] === 'string' ? parsed['error'].trim() : '';
              const reasonMsg = typeof parsed['reason'] === 'string' ? parsed['reason'].trim() : '';
              if (errorMsg || parsed['rejected'] === true) {
                status = 'error';
                summary = errorMsg || reasonMsg || toolName;
              } else if (typeof parsed['name'] === 'string' && parsed['name'].trim()) {
                summary = `${toolName}: ${parsed['name'].trim()}`;
              } else if (typeof parsed['label'] === 'string' && parsed['label'].trim()) {
                summary = `${toolName}: ${parsed['label'].trim()}`;
              } else if (typeof parsed['count'] === 'number') {
                summary = `${toolName} (${parsed['count']})`;
              }
            }
          } catch {
            // Non-JSON tool content defaults to done with tool name
          }
          toolResultsByCallId.set(m.toolCallId, { status, summary });
        }

        const rebuilt: ChatTurnView[] = [];
        for (const m of detail.messages) {
          if (m.role === 'user') {
            rebuilt.push({
              id: m.id,
              role: 'user',
              content: m.content,
              attachments: m.attachments,
              tools: [],
            });
          } else if (m.role === 'assistant') {
            const tools: ToolActivityPill[] = (m.toolCalls ?? []).map((tc) => {
              const resolved = toolResultsByCallId.get(tc.id);
              return {
                toolCallId: tc.id,
                toolName: tc.name,
                status: resolved?.status ?? 'done',
                summary: resolved?.summary || tc.name,
              };
            });
            const last = rebuilt[rebuilt.length - 1];
            if (last && last.role === 'assistant') {
              last.content = [last.content, m.content].filter(Boolean).join('\n\n');
              last.tools = [...last.tools, ...tools];
            } else {
              rebuilt.push({ id: m.id, role: 'assistant', content: m.content, tools });
            }
          }
        }
        this.turnsNeedingParagraphBreak.clear();
        this.turns.set(rebuilt);
        this.pendingApprovals.set(detail.pendingToolCalls);
        this.loadingConversation.set(false);
      },
      error: () => {
        this.loadingConversation.set(false);
        this.toast.showError(this.transloco.translate('assistant.loadError'));
      },
    });
  }

  removeConversation(conv: AiConversationDTO): void {
    this.deleteConversation(conv.id).subscribe({
      next: () => {
        this.conversations.update((list) => list.filter((c) => c.id !== conv.id));
        if (this.activeConversationId() === conv.id) {
          this.startNewChat();
        }
        this.toast.showSuccess(this.transloco.translate('assistant.deleteConversationSuccess'));
      },
    });
  }

  stopStreaming(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.streaming.set(false);
  }

  async sendActiveMessage(textOverride?: string): Promise<boolean> {
    const text = (textOverride ?? this.draftMessage()).trim();
    const readyDrafts = this.draftAttachments().filter(
      (a): a is DraftChatAttachment & { mediaId: string; url: string } =>
        Boolean(a.mediaId && a.url && !a.uploading),
    );
    if (this.streaming() || this.hasUploadingAttachments()) return false;
    if (!text && readyDrafts.length === 0) return false;

    if (this.providers().length === 0) {
      return false;
    }

    const attachments: AiMessageAttachmentDTO[] = readyDrafts.map((a) => ({
      mediaId: a.mediaId,
      url: a.url,
      mimeType: a.mimeType,
    }));

    this.warningBanner.set(null);
    this.pendingApprovals.set([]);
    this.draftMessage.set('');
    this.clearDraftAttachments();

    const userTurn: ChatTurnView = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
      ...(attachments.length > 0 ? { attachments } : {}),
      tools: [],
    };
    const assistantTurnId = `assistant-${Date.now()}`;
    const assistantTurn: ChatTurnView = {
      id: assistantTurnId,
      role: 'assistant',
      content: '',
      tools: [],
    };

    this.turns.update((list) => [...list, userTurn, assistantTurn]);
    this.streaming.set(true);

    const controller = new AbortController();
    this.activeAbortController = controller;

    try {
      await this.streamChat(
        {
          message: text,
          ...(attachments.length > 0 ? { mediaIds: attachments.map((a) => a.mediaId) } : {}),
          conversationId: this.activeConversationId() ?? undefined,
          providerConfigId: this.selectedProviderId() ?? undefined,
        },
        (evt) => this.handleSseEvent(evt, assistantTurnId),
        controller.signal,
      );
      return true;
    } catch (err: unknown) {
      if ((err as Error)?.name !== 'AbortError') {
        const msg =
          err instanceof Error ? err.message : this.transloco.translate('assistant.sendError');
        this.toast.showError(msg);
      }
      return false;
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
        this.streaming.set(false);
      }
      this.conversationsSub?.unsubscribe();
      if (this.authService.activeKitchen()?.id === this.loadedKitchenId && this.loadedKitchenId) {
        this.conversationsSub = this.listConversations().subscribe({
          next: (list) => this.conversations.set(list),
        });
      }
    }
  }

  async decidePendingTool(
    pending: AiPendingToolCallDTO,
    decision: 'approve' | 'deny',
  ): Promise<void> {
    if (this.streaming()) return;

    this.pendingApprovals.update((list) => list.filter((p) => p.id !== pending.id));

    const assistantTurnId = `assistant-resume-${Date.now()}`;
    this.turns.update((list) => [
      ...list,
      { id: assistantTurnId, role: 'assistant', content: '', tools: [] },
    ]);
    this.streaming.set(true);

    const controller = new AbortController();
    this.activeAbortController = controller;

    let receivedAnyEvent = false;
    try {
      await this.submitToolDecision(
        pending.id,
        decision,
        (evt) => {
          receivedAnyEvent = true;
          this.handleSseEvent(evt, assistantTurnId);
        },
        controller.signal,
      );
    } catch (err: unknown) {
      if (!receivedAnyEvent) {
        // Restore pending approval card if the request failed before the server accepted it
        this.pendingApprovals.update((list) =>
          list.some((p) => p.id === pending.id) ? list : [...list, pending],
        );
      }
      if ((err as Error)?.name !== 'AbortError') {
        const msg =
          err instanceof Error ? err.message : this.transloco.translate('assistant.sendError');
        this.toast.showError(msg);
      }
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
        this.streaming.set(false);
      }
      this.conversationsSub?.unsubscribe();
      if (this.authService.activeKitchen()?.id === this.loadedKitchenId && this.loadedKitchenId) {
        this.conversationsSub = this.listConversations().subscribe({
          next: (list) => this.conversations.set(list),
        });
      }
    }
  }

  private handleSseEvent(event: AiSseEvent, assistantTurnId: string): void {
    switch (event.type) {
      case 'conversation':
        this.activeConversationId.set(event.conversationId);
        break;

      case 'text_delta': {
        const shouldInsertBreak =
          this.turnsNeedingParagraphBreak.has(assistantTurnId) && event.text.trim().length > 0;
        if (shouldInsertBreak) {
          this.turnsNeedingParagraphBreak.delete(assistantTurnId);
        }
        this.turns.update((list) =>
          list.map((t) => {
            if (t.id !== assistantTurnId) return t;
            const separator =
              shouldInsertBreak &&
              t.content.length > 0 &&
              !t.content.endsWith('\n\n') &&
              !event.text.startsWith('\n\n')
                ? t.content.endsWith('\n')
                  ? '\n'
                  : '\n\n'
                : '';
            return { ...t, content: t.content + separator + event.text };
          }),
        );
        break;
      }

      case 'tool_start':
        this.turns.update((list) =>
          list.map((t) => {
            if (t.id !== assistantTurnId) return t;
            if (t.content.trim().length > 0) {
              this.turnsNeedingParagraphBreak.add(assistantTurnId);
            }
            return {
              ...t,
              tools: [
                ...t.tools,
                {
                  toolCallId: event.toolCallId,
                  toolName: event.toolName,
                  status: 'running',
                  summary: this.transloco.translate('assistant.toolRunning', {
                    name: event.toolName,
                  }),
                },
              ],
            };
          }),
        );
        break;

      case 'tool_result':
        this.turns.update((list) =>
          list.map((t) => {
            if (t.id !== assistantTurnId) return t;
            if (t.content.trim().length > 0) {
              this.turnsNeedingParagraphBreak.add(assistantTurnId);
            }
            const exists = t.tools.some((p) => p.toolCallId === event.toolCallId);
            const updated: ToolActivityPill = {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              status: event.ok ? 'done' : 'error',
              summary: event.summary,
            };
            return {
              ...t,
              tools: exists
                ? t.tools.map((p) => (p.toolCallId === event.toolCallId ? updated : p))
                : [...t.tools, updated],
            };
          }),
        );
        if (event.ok) {
          this.invalidateCachesForTool(event.toolName);
        }
        break;

      case 'tool_approval_required':
        this.pendingApprovals.update((list) => [...list, event.pendingToolCall]);
        break;

      case 'warning':
        this.warningBanner.set(event.message);
        break;

      case 'error':
        this.toast.showError(event.message);
        break;

      case 'done':
        this.turnsNeedingParagraphBreak.delete(assistantTurnId);
        if (event.conversationId) {
          this.activeConversationId.set(event.conversationId);
        }
        break;
    }
  }

  /**
   * Clears in-memory Angular service caches immediately when an AI tool mutates kitchen data,
   * so navigating to Inventory, Recipes, Shopping List, or Meal Planner shows fresh records
   * without requiring a manual page reload.
   */
  invalidateCachesForTool(toolName: string): void {
    if (TAXONOMY_MUTATION_TOOLS.has(toolName)) {
      this.ingredientGroupService.invalidateCache();
      this.ingredientService.invalidateCache();
      this.itemService.invalidateCache();
      this.recipeService.invalidateCache();
      if (this.mealPlannerService.hasLoaded()) {
        this.mealPlannerService.loadStock();
      }
    }

    if (STOCK_MUTATION_TOOLS.has(toolName)) {
      this.itemService.invalidateCache();
      this.ingredientGroupService.invalidateCache();
      this.recipeService.invalidateCache();
      if (this.mealPlannerService.hasLoaded()) {
        this.mealPlannerService.loadStock();
      }
    }

    if (RECIPE_MUTATION_TOOLS.has(toolName)) {
      this.recipeService.invalidateCache();
      if (this.mealPlannerService.hasLoaded()) {
        this.mealPlannerService.loadStock();
      }
    }

    if (MEAL_PLAN_MUTATION_TOOLS.has(toolName)) {
      if (this.mealPlannerService.hasLoaded()) {
        this.mealPlannerService.loadMealsFromBackend();
      }
    }

    if (SHOPPING_MUTATION_TOOLS.has(toolName)) {
      this.shoppingListService.loadItemsFromBackend();
    }
  }

  // --- AI Model Endpoints (Per-Kitchen) ---

  listProviders(): Observable<AiProviderConfigDTO[]> {
    return this.http
      .get<ApiEnvelope<AiProviderConfigDTO[]>>(`${this.apiBase}/ai/providers`)
      .pipe(map((res) => res.data));
  }

  createProvider(dto: CreateAiProviderConfigDTO): Observable<AiProviderConfigDTO> {
    return this.http
      .post<ApiEnvelope<AiProviderConfigDTO>>(`${this.apiBase}/ai/providers`, dto)
      .pipe(map((res) => res.data));
  }

  updateProvider(id: string, dto: UpdateAiProviderConfigDTO): Observable<AiProviderConfigDTO> {
    return this.http
      .put<ApiEnvelope<AiProviderConfigDTO>>(`${this.apiBase}/ai/providers/${id}`, dto)
      .pipe(map((res) => res.data));
  }

  deleteProvider(id: string): Observable<{ deleted: boolean }> {
    return this.http
      .delete<ApiEnvelope<{ deleted: boolean }>>(`${this.apiBase}/ai/providers/${id}`)
      .pipe(map((res) => res.data));
  }

  testProvider(id: string): Observable<DiscoverModelsResult> {
    return this.http
      .post<ApiEnvelope<DiscoverModelsResult>>(`${this.apiBase}/ai/providers/${id}/test`, {})
      .pipe(map((res) => res.data));
  }

  discoverModels(
    providerType: AiProviderType,
    baseUrl: string,
    apiKey?: string,
  ): Observable<DiscoverModelsResult> {
    return this.http
      .post<ApiEnvelope<DiscoverModelsResult>>(`${this.apiBase}/ai/providers/discover-models`, {
        providerType,
        baseUrl,
        ...(apiKey ? { apiKey } : {}),
      })
      .pipe(map((res) => res.data));
  }

  // --- Conversations ---

  listConversations(): Observable<AiConversationDTO[]> {
    return this.http
      .get<ApiEnvelope<AiConversationDTO[]>>(`${this.apiBase}/ai/conversations`)
      .pipe(map((res) => res.data));
  }

  getConversation(id: string): Observable<AiConversationDetailDTO> {
    return this.http
      .get<ApiEnvelope<AiConversationDetailDTO>>(`${this.apiBase}/ai/conversations/${id}`)
      .pipe(map((res) => res.data));
  }

  deleteConversation(id: string): Observable<{ deleted: boolean }> {
    return this.http
      .delete<ApiEnvelope<{ deleted: boolean }>>(`${this.apiBase}/ai/conversations/${id}`)
      .pipe(map((res) => res.data));
  }

  // --- Scoped MCP API Tokens ---

  listTokens(): Observable<ApiTokenDTO[]> {
    return this.http
      .get<ApiEnvelope<ApiTokenDTO[]>>(`${this.apiBase}/tokens`)
      .pipe(map((res) => res.data));
  }

  createToken(dto: CreateApiTokenDTO): Observable<CreatedApiTokenDTO> {
    return this.http
      .post<ApiEnvelope<CreatedApiTokenDTO>>(`${this.apiBase}/tokens`, dto)
      .pipe(map((res) => res.data));
  }

  revokeToken(id: string): Observable<{ revoked: boolean }> {
    return this.http
      .delete<ApiEnvelope<{ revoked: boolean }>>(`${this.apiBase}/tokens/${id}`)
      .pipe(map((res) => res.data));
  }

  // --- SSE Streaming Chat & Destructive Tool Approval ---

  async streamChat(
    payload: {
      message: string;
      mediaIds?: string[];
      conversationId?: string;
      providerConfigId?: string;
    },
    onEvent: (event: AiSseEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.streamSsePost(`${this.apiBase}/ai/chat`, payload, onEvent, signal);
  }

  async submitToolDecision(
    pendingId: string,
    decision: 'approve' | 'deny',
    onEvent: (event: AiSseEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    await this.streamSsePost(
      `${this.apiBase}/ai/tool-calls/${pendingId}/decision`,
      { decision },
      onEvent,
      signal,
    );
  }

  private async streamSsePost(
    url: string,
    body: unknown,
    onEvent: (event: AiSseEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    let response = await this.performAuthFetch(url, body, signal);

    if (response.status === 401) {
      await firstValueFrom(this.authService.refreshSessionShared());
      response = await this.performAuthFetch(url, body, signal);
    }

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      try {
        const errJson = (await response.json()) as { message?: string; errors?: string[] };
        if (errJson.errors?.length) message = errJson.errors.join(' ');
        else if (errJson.message) message = errJson.message;
      } catch {
        // Use generic status fallback
      }
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error('Empty stream response.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const jsonText = trimmed.slice(5).trim();
            if (!jsonText) continue;
            try {
              onEvent(JSON.parse(jsonText) as AiSseEvent);
            } catch {
              // Ignore malformed SSE frame
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async performAuthFetch(
    url: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    const token = this.authService.getAccessToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const kitchen = this.authService.activeKitchen();
    if (kitchen) headers['X-Kitchen-Id'] = kitchen.id;

    return await fetch(url, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(body),
      signal,
    });
  }
}
