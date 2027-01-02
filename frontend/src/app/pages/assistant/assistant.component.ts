import { animate, style, transition, trigger } from '@angular/animations';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  AlertComponent,
  AuthImageComponent,
  BadgeComponent,
  EmptyStateComponent,
  ImageLightboxComponent,
  SpinnerComponent,
  TooltipComponent,
} from '@ui';
import { backdropFade } from '@utility/animationUtility/animations';
import { SelectModule } from 'primeng/select';
import { AuthService } from '../../core/services/auth.service';
import {
  AiConversationDTO,
  AiMessageAttachmentDTO,
  AiPendingToolCallDTO,
} from '../../models/ai.model';
import {
  AiAssistantService,
  ChatTurnView,
  MAX_CHAT_ATTACHMENTS,
  ToolActivityPill,
} from '../../services/ai-assistant.service';
import { McpTokensDialogComponent } from './components/mcp-tokens-dialog.component';
import { ProviderSettingsDialogComponent } from './components/provider-settings-dialog.component';
import { SafeMarkdownComponent } from './components/safe-markdown.component';

export type { ChatTurnView, ToolActivityPill };

@Component({
  selector: 'pantry-assistant',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    SelectModule,
    AlertComponent,
    AuthImageComponent,
    BadgeComponent,
    EmptyStateComponent,
    ImageLightboxComponent,
    SpinnerComponent,
    TooltipComponent,
    SafeMarkdownComponent,
    ProviderSettingsDialogComponent,
    McpTokensDialogComponent,
  ],
  templateUrl: './assistant.component.html',
  styleUrl: './assistant.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    backdropFade,
    trigger('historyPaneMotion', [
      transition(':enter', [
        style({ width: '0px', opacity: 0, overflow: 'hidden' }),
        animate('220ms cubic-bezier(0.16, 1, 0.3, 1)', style({ width: '16rem', opacity: 1 })),
      ]),
      transition(':leave', [
        style({ overflow: 'hidden' }),
        animate('180ms cubic-bezier(0.4, 0, 1, 1)', style({ width: '0px', opacity: 0 })),
      ]),
    ]),
    trigger('historyDrawerMotion', [
      transition(':enter', [
        style({ transform: 'translateX(100%)', opacity: 0.85 }),
        animate(
          '240ms cubic-bezier(0.22, 1, 0.36, 1)',
          style({ transform: 'translateX(0)', opacity: 1 }),
        ),
      ]),
      transition(':leave', [
        animate(
          '180ms cubic-bezier(0.4, 0, 1, 1)',
          style({ transform: 'translateX(100%)', opacity: 0.85 }),
        ),
      ]),
    ]),
  ],
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class AssistantComponent {
  private readonly aiService = inject(AiAssistantService);
  readonly authService = inject(AuthService);
  private readonly transloco = inject(TranslocoService);

  private readonly messageScroll = viewChild<ElementRef<HTMLElement>>('messageScroll');
  private readonly composerTextarea =
    viewChild<ElementRef<HTMLTextAreaElement>>('composerTextarea');
  private readonly imageFileInput = viewChild<ElementRef<HTMLInputElement>>('imageFileInput');

  // Bound directly to the root-scoped singleton so active streams survive route navigation
  readonly providers = this.aiService.providers;
  readonly selectedProviderId = this.aiService.selectedProviderId;
  readonly conversations = this.aiService.conversations;
  readonly activeConversationId = this.aiService.activeConversationId;
  readonly turns = this.aiService.turns;
  readonly pendingApprovals = this.aiService.pendingApprovals;
  readonly loadingWorkspace = this.aiService.loadingWorkspace;
  readonly loadingConversation = this.aiService.loadingConversation;
  readonly streaming = this.aiService.streaming;
  readonly warningBanner = this.aiService.warningBanner;
  readonly draftMessage = this.aiService.draftMessage;
  readonly draftAttachments = this.aiService.draftAttachments;
  readonly hasUploadingAttachments = this.aiService.hasUploadingAttachments;
  readonly maxAttachments = MAX_CHAT_ATTACHMENTS;

  readonly showProviderDialog = signal(false);
  readonly showMcpDialog = signal(false);
  readonly historyOpen = signal(false);
  readonly showExamples = signal(true);
  readonly isDraggingImages = signal(false);
  readonly lightboxVisible = signal(false);
  readonly lightboxSrc = signal<string | null>(null);
  readonly lightboxAlt = signal('');
  readonly isNearBottom = signal(true);
  readonly expandedToolTurns = signal<Record<string, boolean>>({});

  readonly isKitchenOwner = computed(() => {
    const role = this.authService.activeKitchen()?.role;
    const globalRole = this.authService.currentUser()?.globalRole;
    return role === 'owner' || globalRole === 'admin';
  });

  readonly canWriteKitchen = computed(() => {
    const role = this.authService.activeKitchen()?.role;
    const globalRole = this.authService.currentUser()?.globalRole;
    return role === 'owner' || role === 'editor' || globalRole === 'admin';
  });

  readonly selectedProvider = computed(
    () => this.providers().find((p) => p.id === this.selectedProviderId()) ?? null,
  );

  readonly selectedProviderSupportsImages = computed(
    () => this.selectedProvider()?.visionSupport !== 'no',
  );

  readonly canAttachImages = computed(
    () => this.canWriteKitchen() && this.selectedProviderSupportsImages(),
  );

  readonly canSendMessage = computed(
    () =>
      !this.streaming() &&
      !this.hasUploadingAttachments() &&
      (this.draftMessage().trim().length > 0 ||
        (this.draftAttachments().some((a) => Boolean(a.mediaId)) &&
          this.selectedProviderSupportsImages())),
  );

  readonly providerOptions = computed(() =>
    this.providers().map((p) => ({
      label: `${p.name} (${p.modelId})`,
      value: p.id,
    })),
  );

  readonly activeConversationTitle = computed(() => {
    const activeId = this.activeConversationId();
    if (!activeId) return null;
    return this.conversations().find((c) => c.id === activeId)?.title ?? null;
  });

  readonly quickPrompts = [
    {
      icon: 'pi pi-clock',
      titleKey: 'assistant.promptExpiringTitle',
      promptKey: 'assistant.promptExpiring',
    },
    {
      icon: 'pi pi-book',
      titleKey: 'assistant.promptCookableTitle',
      promptKey: 'assistant.promptCookable',
    },
    {
      icon: 'pi pi-calendar',
      titleKey: 'assistant.promptPlanWeekTitle',
      promptKey: 'assistant.promptPlanWeek',
    },
    {
      icon: 'pi pi-shopping-cart',
      titleKey: 'assistant.promptShoppingTitle',
      promptKey: 'assistant.promptShopping',
    },
  ];

  constructor() {
    effect(() => {
      const kitchenId = this.authService.activeKitchen()?.id;
      if (kitchenId) {
        this.aiService.ensureWorkspaceLoaded(kitchenId);
      } else {
        this.aiService.resetWorkspace();
      }
    });

    effect(() => {
      // Auto-scroll only when the user is already near the bottom of the thread
      this.turns();
      this.pendingApprovals();
      if (untracked(() => this.isNearBottom())) {
        this.scrollToBottom();
      }
    });

    effect(() => {
      // Reset auto-expanded height when the draft is cleared after sending
      if (!this.draftMessage()) {
        const el = this.composerTextarea()?.nativeElement;
        if (el) {
          el.style.height = 'auto';
        }
      }
    });
  }

  reloadProviders(): void {
    this.aiService.reloadProviders();
  }

  startNewChat(closeHistory = false): void {
    this.aiService.startNewChat();
    if (closeHistory) {
      this.historyOpen.set(false);
    }
    this.isNearBottom.set(true);
    this.expandedToolTurns.set({});
  }

  selectConversation(conv: AiConversationDTO, closeHistory = false): void {
    if (closeHistory) {
      this.historyOpen.set(false);
    }
    this.isNearBottom.set(true);
    this.expandedToolTurns.set({});
    this.aiService.selectConversation(conv);
  }

  isToolsExpanded(turnId: string): boolean {
    return Boolean(this.expandedToolTurns()[turnId]);
  }

  toggleToolsExpanded(turnId: string): void {
    this.expandedToolTurns.update((map) => ({
      ...map,
      [turnId]: !map[turnId],
    }));
  }

  getRunningTool(turn: ChatTurnView): ToolActivityPill | null {
    return turn.tools.find((t) => t.status === 'running') ?? null;
  }

  getToolErrorCount(turn: ChatTurnView): number {
    return turn.tools.filter((t) => t.status === 'error').length;
  }

  getToolSummaryLabel(turn: ChatTurnView): string {
    const running = this.getRunningTool(turn);
    if (running) {
      return this.transloco.translate('assistant.toolRunning', { name: running.toolName });
    }
    if (turn.tools.length === 1) {
      return this.transloco.translate('assistant.toolsUsedOne');
    }
    return this.transloco.translate('assistant.toolsUsedOther', { count: turn.tools.length });
  }

  getToolIssuesLabel(errorCount: number): string {
    if (errorCount === 1) {
      return this.transloco.translate('assistant.toolsIssuesOne');
    }
    return this.transloco.translate('assistant.toolsIssuesOther', { count: errorCount });
  }

  onMessagesScroll(): void {
    const el = this.messageScroll()?.nativeElement;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    this.isNearBottom.set(distanceFromBottom <= 64);
  }

  onEscape(): void {
    if (this.historyOpen()) {
      this.historyOpen.set(false);
    }
  }

  deleteConversation(event: Event, conv: AiConversationDTO): void {
    event.stopPropagation();
    this.aiService.removeConversation(conv);
  }

  sendQuickPrompt(key: string): void {
    void this.sendMessage(this.transloco.translate(key));
  }

  onComposerKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (this.canSendMessage()) {
        void this.sendMessage();
      }
    }
  }

  openImagePicker(): void {
    if (
      !this.canAttachImages() ||
      this.streaming() ||
      this.draftAttachments().length >= this.maxAttachments
    ) {
      return;
    }
    this.imageFileInput()?.nativeElement.click();
  }

  onImageFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    if (!input?.files?.length) return;
    this.aiService.attachImageFiles(input.files);
    input.value = '';
  }

  removeDraftAttachment(localId: string): void {
    this.aiService.removeDraftAttachment(localId);
  }

  onComposerPaste(event: ClipboardEvent): void {
    if (!this.canAttachImages() || this.streaming()) return;
    const clipboardData = event.clipboardData;
    if (!clipboardData) return;

    const files: File[] = [];
    if (clipboardData.items?.length) {
      for (const item of Array.from(clipboardData.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    } else if (clipboardData.files?.length) {
      for (const file of Array.from(clipboardData.files)) {
        if (file.type.startsWith('image/')) {
          files.push(file);
        }
      }
    }

    if (files.length > 0) {
      event.preventDefault();
      this.aiService.attachImageFiles(files);
    }
  }

  onComposerDragOver(event: DragEvent): void {
    if (!this.canAttachImages() || this.streaming()) return;
    const types = Array.from(event.dataTransfer?.types ?? []);
    if (types.includes('Files')) {
      event.preventDefault();
      this.isDraggingImages.set(true);
    }
  }

  onComposerDragLeave(event: DragEvent): void {
    const currentTarget = event.currentTarget as HTMLElement | null;
    const relatedTarget = event.relatedTarget as Node | null;
    if (currentTarget && relatedTarget && currentTarget.contains(relatedTarget)) {
      return;
    }
    this.isDraggingImages.set(false);
  }

  onComposerDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingImages.set(false);
    if (!this.canAttachImages() || this.streaming()) return;
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.aiService.attachImageFiles(files);
    }
  }

  openImageLightbox(attachment: AiMessageAttachmentDTO): void {
    this.lightboxSrc.set(attachment.url);
    this.lightboxAlt.set(this.transloco.translate('assistant.sentImageAlt'));
    this.lightboxVisible.set(true);
  }

  autoResizeTextarea(event: Event): void {
    const el = event.target as HTMLTextAreaElement | null;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }

  stopStreaming(): void {
    this.aiService.stopStreaming();
  }

  async sendMessage(textOverride?: string): Promise<void> {
    if (this.providers().length === 0) {
      this.showProviderDialog.set(true);
      return;
    }
    this.isNearBottom.set(true);
    this.scrollToBottom(true);
    await this.aiService.sendActiveMessage(textOverride);
  }

  async decidePendingTool(
    pending: AiPendingToolCallDTO,
    decision: 'approve' | 'deny',
  ): Promise<void> {
    await this.aiService.decidePendingTool(pending, decision);
  }

  scrollToBottom(force = false): void {
    setTimeout(() => {
      const el = this.messageScroll()?.nativeElement;
      if (!el) return;
      if (force || this.isNearBottom()) {
        el.scrollTop = el.scrollHeight;
        this.isNearBottom.set(true);
      }
    }, 0);
  }
}
