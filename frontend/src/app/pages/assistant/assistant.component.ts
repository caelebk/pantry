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
})
export class AssistantComponent {
  private readonly aiService = inject(AiAssistantService);
  readonly authService = inject(AuthService);
  private readonly transloco = inject(TranslocoService);

  private readonly messageScroll = viewChild<ElementRef<HTMLElement>>('messageScroll');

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
  readonly mobileHistoryOpen = signal(false);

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

  readonly quickPromptKeys = [
    'assistant.promptExpiring',
    'assistant.promptCookable',
    'assistant.promptPlanWeek',
    'assistant.promptShopping',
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
  }

  reloadProviders(): void {
    this.aiService.reloadProviders();
  }

  startNewChat(): void {
    this.aiService.startNewChat();
    this.mobileHistoryOpen.set(false);
  }

  selectConversation(conv: AiConversationDTO): void {
    this.mobileHistoryOpen.set(false);
    this.aiService.selectConversation(conv);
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
