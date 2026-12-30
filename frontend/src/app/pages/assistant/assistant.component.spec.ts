import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { vi } from 'vitest';
import translations from '../../../../public/i18n/en.json';
import { Kitchen, User } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';
import {
  AiConversationDTO,
  AiPendingToolCallDTO,
  AiProviderConfigDTO,
} from '../../models/ai.model';
import { AiAssistantService, ChatTurnView } from '../../services/ai-assistant.service';
import { ItemPhotoAssistService } from '../../services/item-photo-assist.service';
import { AssistantComponent } from './assistant.component';

describe('AssistantComponent', () => {
  let fixture: ComponentFixture<AssistantComponent>;
  let component: AssistantComponent;
  let mockAiService: {
    providers: ReturnType<typeof signal<AiProviderConfigDTO[]>>;
    selectedProviderId: ReturnType<typeof signal<string | null>>;
    conversations: ReturnType<typeof signal<AiConversationDTO[]>>;
    activeConversationId: ReturnType<typeof signal<string | null>>;
    turns: ReturnType<typeof signal<ChatTurnView[]>>;
    pendingApprovals: ReturnType<typeof signal<AiPendingToolCallDTO[]>>;
    loadingWorkspace: ReturnType<typeof signal<boolean>>;
    loadingConversation: ReturnType<typeof signal<boolean>>;
    streaming: ReturnType<typeof signal<boolean>>;
    warningBanner: ReturnType<typeof signal<string | null>>;
    draftMessage: ReturnType<typeof signal<string>>;
    ensureWorkspaceLoaded: ReturnType<typeof vi.fn>;
    resetWorkspace: ReturnType<typeof vi.fn>;
    reloadProviders: ReturnType<typeof vi.fn>;
    startNewChat: ReturnType<typeof vi.fn>;
    selectConversation: ReturnType<typeof vi.fn>;
    removeConversation: ReturnType<typeof vi.fn>;
    stopStreaming: ReturnType<typeof vi.fn>;
    sendActiveMessage: ReturnType<typeof vi.fn>;
    decidePendingTool: ReturnType<typeof vi.fn>;
  };
  let mockAuthService: {
    activeKitchen: ReturnType<typeof signal<Kitchen | null>>;
    currentUser: ReturnType<typeof signal<User | null>>;
  };

  const sampleProvider: AiProviderConfigDTO = {
    id: 'prov-1',
    kitchenId: 'kitchen-1',
    name: 'Local Ollama',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'qwen2.5:14b',
    hasApiKey: false,
    isDefault: true,
    temperature: 0.2,
    createdAt: '2026-12-09T00:00:00Z',
    updatedAt: '2026-12-09T00:00:00Z',
  };

  beforeEach(() => {
    mockAiService = {
      providers: signal<AiProviderConfigDTO[]>([]),
      selectedProviderId: signal<string | null>(null),
      conversations: signal<AiConversationDTO[]>([]),
      activeConversationId: signal<string | null>(null),
      turns: signal<ChatTurnView[]>([]),
      pendingApprovals: signal<AiPendingToolCallDTO[]>([]),
      loadingWorkspace: signal<boolean>(false),
      loadingConversation: signal<boolean>(false),
      streaming: signal<boolean>(false),
      warningBanner: signal<string | null>(null),
      draftMessage: signal<string>(''),
      ensureWorkspaceLoaded: vi.fn(),
      resetWorkspace: vi.fn(),
      reloadProviders: vi.fn(),
      startNewChat: vi.fn(),
      selectConversation: vi.fn(),
      removeConversation: vi.fn(),
      stopStreaming: vi.fn(),
      sendActiveMessage: vi.fn().mockResolvedValue(true),
      decidePendingTool: vi.fn().mockResolvedValue(undefined),
    };

    mockAuthService = {
      activeKitchen: signal<Kitchen | null>({
        id: 'kitchen-1',
        name: 'Main Kitchen',
        role: 'owner',
        memberCount: 1,
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
      }),
      currentUser: signal<User | null>({
        id: 'user-1',
        email: 'chef@example.com',
        fullName: 'Chef',
        globalRole: 'user',
        createdAt: '2026-12-09T00:00:00Z',
      }),
    };

    TestBed.configureTestingModule({
      imports: [
        AssistantComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: AiAssistantService, useValue: mockAiService },
        { provide: AuthService, useValue: mockAuthService },
        { provide: ItemPhotoAssistService, useValue: { invalidateCapabilities: vi.fn() } },
      ],
    });
  });

  function createComponent(): void {
    fixture = TestBed.createComponent(AssistantComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('should create assistant component and trigger ensureWorkspaceLoaded', () => {
    createComponent();
    expect(component).toBeTruthy();
    expect(mockAiService.ensureWorkspaceLoaded).toHaveBeenCalledWith('kitchen-1');
  });

  it('renders empty state when no providers are configured', () => {
    mockAiService.providers.set([]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(component.providers()).toEqual([]);
    expect(element.textContent).toContain(translations.assistant.emptyNoProviderTitle);
    expect(element.textContent).toContain(translations.assistant.emptyNoProviderDesc);
    expect(element.textContent).toContain(translations.assistant.emptyNoProviderAction);
    expect(element.textContent).not.toContain(translations.assistant.promptExpiring);
  });

  it('renders quick prompts when a provider is configured', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.selectedProviderId.set('prov-1');
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(component.providers()).toEqual([sampleProvider]);
    expect(component.selectedProviderId()).toBe('prov-1');
    expect(element.textContent).toContain(translations.assistant.emptyReadyTitle);
    expect(element.textContent).toContain(translations.assistant.promptExpiring);
    expect(element.textContent).toContain(translations.assistant.promptCookable);
    expect(element.textContent).toContain(translations.assistant.promptPlanWeek);
    expect(element.textContent).toContain(translations.assistant.promptShopping);
  });

  it('does not abort active streaming when navigating away (component destroy)', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.streaming.set(true);
    createComponent();

    fixture.destroy();
    expect(mockAiService.stopStreaming).not.toHaveBeenCalled();
  });

  it('uses agent-agnostic terminology without Hermes references', () => {
    createComponent();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).not.toMatch(/hermes/i);
    const mcpBtn = element.querySelector(`button[aria-label="${translations.assistant.mcpBtn}"]`);
    expect(mcpBtn).toBeTruthy();
  });

  it('toggles history drawer via History button and closes on Escape', () => {
    const sampleConv: AiConversationDTO = {
      id: 'conv-1',
      kitchenId: 'kitchen-1',
      userId: 'user-1',
      title: 'Weeknight pasta ideas',
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    };
    mockAiService.providers.set([sampleProvider]);
    mockAiService.conversations.set([sampleConv]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[role="dialog"]')).toBeNull();

    const historyBtn = element.querySelector(
      `button[aria-label="${translations.assistant.historyBtn}"]`,
    ) as HTMLButtonElement | null;
    expect(historyBtn).toBeTruthy();
    historyBtn!.click();
    fixture.detectChanges();

    const drawer = element.querySelector('[role="dialog"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.textContent).toContain(sampleConv.title);

    const convBtn = Array.from(drawer!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes(sampleConv.title),
    ) as HTMLButtonElement;
    convBtn.click();
    fixture.detectChanges();
    expect(mockAiService.selectConversation).toHaveBeenCalledWith(sampleConv);
    expect(component.historyOpen()).toBe(false);
    expect(historyBtn!.getAttribute('aria-expanded')).toBe('false');

    // Re-open and close via Escape
    historyBtn!.click();
    fixture.detectChanges();
    expect(component.historyOpen()).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.historyOpen()).toBe(false);
  });

  it('renders example prompt cards with titles and allows dismissing them', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.selectedProviderId.set('prov-1');
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain(translations.assistant.examplesHeading);
    expect(element.textContent).toContain(translations.assistant.promptExpiringTitle);
    expect(element.textContent).toContain(translations.assistant.promptCookableTitle);
    expect(element.textContent).toContain(translations.assistant.promptPlanWeekTitle);
    expect(element.textContent).toContain(translations.assistant.promptShoppingTitle);

    const dismissBtn = element.querySelector(
      `button[aria-label="${translations.assistant.hideExamplesAria}"]`,
    ) as HTMLButtonElement | null;
    expect(dismissBtn).toBeTruthy();
    dismissBtn!.click();
    fixture.detectChanges();

    expect(element.textContent).not.toContain(translations.assistant.examplesHeading);
    expect(element.textContent).not.toContain(translations.assistant.promptExpiringTitle);
  });

  it('renders conversation turns and docked composer without hero examples', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.selectedProviderId.set('prov-1');
    mockAiService.turns.set([
      {
        id: 't1',
        role: 'user',
        content: 'What is expiring soon?',
        tools: [],
      },
      {
        id: 't2',
        role: 'assistant',
        content: 'Milk expires in 2 days.',
        tools: [],
      },
    ]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('What is expiring soon?');
    expect(element.textContent).toContain('Milk expires in 2 days.');
    expect(element.textContent).not.toContain(translations.assistant.examplesHeading);
    expect(element.querySelector('textarea')).toBeTruthy();
  });
});
