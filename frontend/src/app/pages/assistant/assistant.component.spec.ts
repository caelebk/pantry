import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../public/i18n/en.json';
import { Kitchen, User } from '../../core/models/auth.model';
import { AuthService } from '../../core/services/auth.service';
import {
  AiConversationDTO,
  AiPendingToolCallDTO,
  AiProviderConfigDTO,
} from '../../models/ai.model';
import {
  AiAssistantService,
  ChatTurnView,
  DraftChatAttachment,
} from '../../services/ai-assistant.service';
import { ItemPhotoAssistService } from '../../services/item-photo-assist.service';
import { MediaService } from '../../services/media.service';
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
    draftAttachments: ReturnType<typeof signal<DraftChatAttachment[]>>;
    hasUploadingAttachments: ReturnType<typeof signal<boolean>>;
    ensureWorkspaceLoaded: ReturnType<typeof vi.fn>;
    resetWorkspace: ReturnType<typeof vi.fn>;
    reloadProviders: ReturnType<typeof vi.fn>;
    startNewChat: ReturnType<typeof vi.fn>;
    selectConversation: ReturnType<typeof vi.fn>;
    removeConversation: ReturnType<typeof vi.fn>;
    stopStreaming: ReturnType<typeof vi.fn>;
    sendActiveMessage: ReturnType<typeof vi.fn>;
    decidePendingTool: ReturnType<typeof vi.fn>;
    attachImageFiles: ReturnType<typeof vi.fn>;
    removeDraftAttachment: ReturnType<typeof vi.fn>;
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
      draftAttachments: signal<DraftChatAttachment[]>([]),
      hasUploadingAttachments: signal<boolean>(false),
      ensureWorkspaceLoaded: vi.fn(),
      resetWorkspace: vi.fn(),
      reloadProviders: vi.fn(),
      startNewChat: vi.fn(),
      selectConversation: vi.fn(),
      removeConversation: vi.fn(),
      stopStreaming: vi.fn(),
      sendActiveMessage: vi.fn().mockResolvedValue(true),
      decidePendingTool: vi.fn().mockResolvedValue(undefined),
      attachImageFiles: vi.fn(),
      removeDraftAttachment: vi.fn(),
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
        {
          provide: MediaService,
          useValue: {
            getObjectUrl: vi.fn().mockReturnValue(of('blob:mock-image')),
            uploadPhoto: vi.fn(),
            deletePhoto: vi.fn(),
          },
        },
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
    expect((fixture.nativeElement as HTMLElement).querySelector('pantry-breadcrumbs')).toBeNull();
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

  it('docks history on the same plane on desktop, uses a mobile drawer below lg, and closes on Escape', () => {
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
    expect(element.querySelector('[data-testid="history-docked-pane"]')).toBeNull();
    expect(element.querySelector('[role="dialog"]')).toBeNull();

    const historyBtn = element.querySelector(
      `button[aria-label="${translations.assistant.historyBtn}"]`,
    ) as HTMLButtonElement | null;
    expect(historyBtn).toBeTruthy();
    historyBtn!.click();
    fixture.detectChanges();

    // Same-plane docked desktop pane: full-height primary-sidebar styling (not fixed, no floating shadow)
    const dockedPane = element.querySelector(
      '[data-testid="history-docked-pane"]',
    ) as HTMLElement | null;
    expect(dockedPane).toBeTruthy();
    expect(dockedPane?.classList.contains('assistant-history-sidebar')).toBe(true);
    expect(dockedPane?.classList.contains('h-full')).toBe(true);
    expect(dockedPane?.classList.contains('fixed')).toBe(false);
    expect(dockedPane?.classList.contains('shadow-xl')).toBe(false);
    expect(dockedPane?.textContent).toContain(sampleConv.title);

    // Active conversation row matches primary sidebar nav-item / nav-active styling
    mockAiService.activeConversationId.set(sampleConv.id);
    fixture.detectChanges();
    const activeRow = dockedPane?.querySelector('.sidebar-nav-item.sidebar-nav-active');
    expect(activeRow).toBeTruthy();

    // New chat orange button sits in a bottom-right footer placed at the end of the sidebar
    const footer = dockedPane?.querySelector(
      '[data-testid="history-sidebar-footer"]',
    ) as HTMLElement | null;
    expect(footer).toBeTruthy();
    expect(footer?.classList.contains('justify-end')).toBe(true);
    expect(footer?.classList.contains('border-t')).toBe(true);
    expect(dockedPane?.lastElementChild).toBe(footer);
    const newChatBtn = footer?.querySelector('.btn-primary') as HTMLButtonElement | null;
    expect(newChatBtn).toBeTruthy();
    expect(newChatBtn?.textContent).toContain(translations.assistant.newChat);

    // Selecting from the docked desktop pane keeps the sidebar open on the same plane
    const dockedConvBtn = Array.from(dockedPane!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes(sampleConv.title),
    ) as HTMLButtonElement;
    dockedConvBtn.click();
    fixture.detectChanges();
    expect(mockAiService.selectConversation).toHaveBeenCalledWith(sampleConv);
    expect(component.historyOpen()).toBe(true);

    // Mobile overlay drawer (<lg) still closes when selecting a conversation
    const drawer = element.querySelector('[role="dialog"]');
    expect(drawer).toBeTruthy();
    expect(drawer?.classList.contains('lg:hidden')).toBe(true);
    const mobileConvBtn = Array.from(drawer!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes(sampleConv.title),
    ) as HTMLButtonElement;
    mobileConvBtn.click();
    fixture.detectChanges();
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

  it('attaches images via file input, clipboard paste, and drag-and-drop', () => {
    mockAiService.providers.set([{ ...sampleProvider, visionSupport: 'yes' }]);
    mockAiService.selectedProviderId.set('prov-1');
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    const fileInput = element.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const inputFile = new File(['a'], 'a.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [inputFile], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    expect(mockAiService.attachImageFiles).toHaveBeenCalledWith([inputFile]);

    // Clipboard paste
    mockAiService.attachImageFiles.mockClear();
    const pastedFile = new File(['b'], 'b.jpg', { type: 'image/jpeg' });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/jpeg', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    });
    const textarea = element.querySelector('textarea') as HTMLTextAreaElement;
    textarea.dispatchEvent(pasteEvent);
    expect(mockAiService.attachImageFiles).toHaveBeenCalledWith([pastedFile]);

    // Drag and drop
    mockAiService.attachImageFiles.mockClear();
    const droppedFile = new File(['c'], 'c.webp', { type: 'image/webp' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [droppedFile], types: ['Files'] },
    });
    const composer = textarea.parentElement as HTMLElement;
    composer.dispatchEvent(dropEvent);
    expect(mockAiService.attachImageFiles).toHaveBeenCalledWith([droppedFile]);
  });

  it('renders preview strip, upload spinner, remove button, and gates Send properly', () => {
    mockAiService.providers.set([{ ...sampleProvider, visionSupport: 'yes' }]);
    mockAiService.selectedProviderId.set('prov-1');
    mockAiService.draftAttachments.set([
      {
        localId: 'att-1',
        previewUrl: 'blob:att-1',
        mediaId: null,
        url: null,
        mimeType: 'image/jpeg',
        uploading: true,
        error: null,
      },
    ]);
    mockAiService.hasUploadingAttachments.set(true);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('img[src="blob:att-1"]')).toBeTruthy();
    expect(element.querySelector('pantry-spinner')).toBeTruthy();

    const sendBtn = element.querySelector(
      `button[aria-label="${translations.assistant.sendBtn}"]`,
    ) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);

    // Finish upload -> image-only message enables Send
    mockAiService.draftAttachments.set([
      {
        localId: 'att-1',
        previewUrl: 'blob:att-1',
        mediaId: 'media-1',
        url: '/api/v1/media/media-1',
        mimeType: 'image/jpeg',
        uploading: false,
        error: null,
      },
    ]);
    mockAiService.hasUploadingAttachments.set(false);
    fixture.detectChanges();
    expect(sendBtn.disabled).toBe(false);

    // Switch to text-only model -> warning shown & Send disabled for image-only
    mockAiService.providers.set([{ ...sampleProvider, visionSupport: 'no' }]);
    fixture.detectChanges();
    expect(element.textContent).toContain(translations.assistant.visionUnsupportedWarning);
    expect(sendBtn.disabled).toBe(true);

    // Remove attachment calls service
    const removeBtn = element.querySelector(
      `button[aria-label="${translations.assistant.removeAttachmentAria}"]`,
    ) as HTMLButtonElement;
    expect(removeBtn).toBeTruthy();
    removeBtn.click();
    expect(mockAiService.removeDraftAttachment).toHaveBeenCalledWith('att-1');
  });

  it('renders user turn attachments via pantry-auth-image and opens lightbox on click', () => {
    mockAiService.providers.set([{ ...sampleProvider, visionSupport: 'yes' }]);
    mockAiService.selectedProviderId.set('prov-1');
    mockAiService.turns.set([
      {
        id: 'u1',
        role: 'user',
        content: '',
        attachments: [{ mediaId: 'media-5', url: '/api/v1/media/media-5', mimeType: 'image/jpeg' }],
        tools: [],
      },
    ]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-auth-image')).toBeTruthy();

    const thumbBtn = element.querySelector(
      `button[aria-label="${translations.assistant.openImagePreviewAria}"]`,
    ) as HTMLButtonElement;
    expect(thumbBtn).toBeTruthy();
    thumbBtn.click();
    fixture.detectChanges();

    expect(component.lightboxVisible()).toBe(true);
    expect(component.lightboxSrc()).toBe('/api/v1/media/media-5');
    expect(element.querySelector('pantry-image-lightbox')).toBeTruthy();
  });

  it('renders a collapsed tool activity summary button with issue count and expands to show badges', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.selectedProviderId.set('prov-1');
    mockAiService.turns.set([
      { id: 'u1', role: 'user', content: 'Add ingredients', tools: [] },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Done.',
        tools: [
          {
            toolCallId: 'tc-1',
            toolName: 'create_ingredient',
            status: 'done',
            summary: 'create_ingredient: Whipping Cream',
          },
          {
            toolCallId: 'tc-2',
            toolName: 'create_ingredient',
            status: 'error',
            summary: 'Duplicate ingredient',
          },
        ],
      },
    ]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    const toggleBtn = element.querySelector(
      'button[aria-expanded][aria-controls="tool-details-a1"]',
    ) as HTMLButtonElement | null;
    expect(toggleBtn).toBeTruthy();
    expect(toggleBtn!.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn!.textContent).toContain('Used 2 actions');
    expect(toggleBtn!.textContent).toContain('1 issue');
    expect(element.querySelector('pantry-badge')).toBeNull();

    toggleBtn!.click();
    fixture.detectChanges();

    expect(toggleBtn!.getAttribute('aria-expanded')).toBe('true');
    const badges = element.querySelectorAll('pantry-badge');
    expect(badges.length).toBe(2);
    expect(element.textContent).toContain('create_ingredient: Whipping Cream');
    expect(element.textContent).toContain('Duplicate ingredient');
  });

  it('shows a floating scroll-to-bottom button when scrolled up and scrolls back on click', () => {
    mockAiService.providers.set([sampleProvider]);
    mockAiService.selectedProviderId.set('prov-1');
    mockAiService.turns.set([
      { id: 'u1', role: 'user', content: 'Hello', tools: [] },
      { id: 'a1', role: 'assistant', content: 'Hi there!', tools: [] },
    ]);
    createComponent();

    const element = fixture.nativeElement as HTMLElement;
    const scroller = element.querySelector('.assistant-messages') as HTMLElement;
    expect(scroller).toBeTruthy();

    Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true });
    scroller.scrollTop = 200; // 400px away from bottom
    scroller.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();

    expect(component.isNearBottom()).toBe(false);
    const scrollBtn = element.querySelector(
      `button[aria-label="${translations.assistant.scrollToBottomAria}"]`,
    ) as HTMLButtonElement | null;
    expect(scrollBtn).toBeTruthy();

    vi.useFakeTimers();
    try {
      scrollBtn!.click();
      vi.runAllTimers();
      fixture.detectChanges();
    } finally {
      vi.useRealTimers();
    }

    expect(scroller.scrollTop).toBe(1000);
    expect(component.isNearBottom()).toBe(true);
    expect(
      element.querySelector(`button[aria-label="${translations.assistant.scrollToBottomAria}"]`),
    ).toBeNull();
  });
});
