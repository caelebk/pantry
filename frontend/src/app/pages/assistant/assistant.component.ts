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
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AlertComponent, BadgeComponent, EmptyStateComponent, SpinnerComponent } from '@ui';
import { backdropFade } from '@utility/animationUtility/animations';
import { SelectModule } from 'primeng/select';
import { AuthService } from '../../core/services/auth.service';
import { AiConversationDTO, AiPendingToolCallDTO } from '../../models/ai.model';
import {
  AiAssistantService,
  ChatTurnView,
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
    BadgeComponent,
    EmptyStateComponent,
    SpinnerComponent,
    SafeMarkdownComponent,
    ProviderSettingsDialogComponent,
    McpTokensDialogComponent,
  ],
  templateUrl: './assistant.component.html',
  styleUrl: './assistant.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    backdropFade,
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

  readonly showProviderDialog = signal(false);
  readonly showMcpDialog = signal(false);
  readonly historyOpen = signal(false);
  readonly showExamples = signal(true);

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
      // Auto-scroll whenever turns or pending approvals update while this view is mounted
      this.turns();
      this.pendingApprovals();
      this.scrollToBottom();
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

  startNewChat(): void {
    this.aiService.startNewChat();
    this.historyOpen.set(false);
  }

  selectConversation(conv: AiConversationDTO): void {
    this.historyOpen.set(false);
    this.aiService.selectConversation(conv);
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
      void this.sendMessage();
    }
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
    await this.aiService.sendActiveMessage(textOverride);
  }

  async decidePendingTool(
    pending: AiPendingToolCallDTO,
    decision: 'approve' | 'deny',
  ): Promise<void> {
    await this.aiService.decidePendingTool(pending, decision);
  }

  private scrollToBottom(): void {
    setTimeout(() => {
      const el = this.messageScroll()?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }, 0);
  }
}
