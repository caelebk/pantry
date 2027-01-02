import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { ReadableStream } from 'node:stream/web';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../public/i18n/en.json';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import {
  AiConversationDetailDTO,
  AiPendingToolCallDTO,
  AiProviderConfigDTO,
  AiSseEvent,
} from '../models/ai.model';
import { MediaUploadResult } from '../models/media.model';
import { AiAssistantService } from './ai-assistant.service';
import { IngredientGroupService } from './inventory/ingredient-group.service';
import { IngredientService } from './inventory/ingredient.service';
import { ItemService } from './inventory/item.service';
import { MealPlannerService } from './meal-planner.service';
import { MediaService } from './media.service';
import { RecipeService } from './recipe.service';
import { ShoppingListService } from './shopping-list.service';
import { ToastService } from './toast.service';

function createSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('AiAssistantService', () => {
  let service: AiAssistantService;
  let mockAuthService: {
    getAccessToken: ReturnType<typeof vi.fn>;
    activeKitchen: ReturnType<typeof signal<Kitchen | null>>;
    refreshSession: ReturnType<typeof vi.fn>;
  };
  let mockIngredientService: { invalidateCache: ReturnType<typeof vi.fn> };
  let mockIngredientGroupService: { invalidateCache: ReturnType<typeof vi.fn> };
  let mockItemService: { invalidateCache: ReturnType<typeof vi.fn> };
  let mockRecipeService: { invalidateCache: ReturnType<typeof vi.fn> };
  let mockShoppingListService: { loadItemsFromBackend: ReturnType<typeof vi.fn> };
  let mockMealPlannerService: {
    hasLoaded: ReturnType<typeof signal<boolean>>;
    loadStock: ReturnType<typeof vi.fn>;
    loadMealsFromBackend: ReturnType<typeof vi.fn>;
  };
  let mockMediaService: {
    uploadPhoto: ReturnType<typeof vi.fn>;
    deletePhoto: ReturnType<typeof vi.fn>;
  };
  let mockToastService: {
    showError: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockAuthService = {
      getAccessToken: vi.fn().mockReturnValue('token-abc-123'),
      activeKitchen: signal<Kitchen | null>({
        id: 'kitchen-99',
        name: 'Test Kitchen',
        role: 'owner',
        memberCount: 1,
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
      }),
      refreshSession: vi.fn().mockReturnValue(of({ accessToken: 'refreshed-token' })),
    };

    mockIngredientService = { invalidateCache: vi.fn() };
    mockIngredientGroupService = { invalidateCache: vi.fn() };
    mockItemService = { invalidateCache: vi.fn() };
    mockRecipeService = { invalidateCache: vi.fn() };
    mockShoppingListService = { loadItemsFromBackend: vi.fn() };
    mockMealPlannerService = {
      hasLoaded: signal(true),
      loadStock: vi.fn(),
      loadMealsFromBackend: vi.fn(),
    };
    mockMediaService = {
      uploadPhoto: vi.fn(),
      deletePhoto: vi.fn().mockReturnValue(of(undefined)),
    };
    mockToastService = {
      showError: vi.fn(),
      showSuccess: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        AiAssistantService,
        { provide: AuthService, useValue: mockAuthService },
        { provide: IngredientService, useValue: mockIngredientService },
        { provide: IngredientGroupService, useValue: mockIngredientGroupService },
        { provide: ItemService, useValue: mockItemService },
        { provide: RecipeService, useValue: mockRecipeService },
        { provide: ShoppingListService, useValue: mockShoppingListService },
        { provide: MealPlannerService, useValue: mockMealPlannerService },
        { provide: MediaService, useValue: mockMediaService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    service = TestBed.inject(AiAssistantService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('parses SSE frames in streamChat and attaches Authorization and X-Kitchen-Id headers', async () => {
    const pendingToolCall: AiPendingToolCallDTO = {
      id: 'pending-1',
      conversationId: 'conv-1',
      toolCallId: 'tc-2',
      toolName: 'delete_ingredient_item',
      arguments: { itemId: 'item-5' },
      summary: 'Delete Milk',
      status: 'pending',
      expiresAt: '2026-12-09T05:00:00Z',
      createdAt: '2026-12-09T04:55:00Z',
    };

    const eventsToEmit: AiSseEvent[] = [
      { type: 'conversation', conversationId: 'conv-1', title: 'Expiring stock' },
      { type: 'text_delta', text: 'Checking ' },
      { type: 'tool_start', toolCallId: 'tc-1', toolName: 'list_items', args: {} },
      {
        type: 'tool_result',
        toolCallId: 'tc-1',
        toolName: 'list_items',
        ok: true,
        summary: 'Found 3 items',
      },
      { type: 'tool_approval_required', pendingToolCall },
      { type: 'done', conversationId: 'conv-1' },
    ];

    const serializedFrames = eventsToEmit.map((evt) => `data: ${JSON.stringify(evt)}\n\n`);
    const midpoint = Math.floor(serializedFrames[2].length / 2);
    const stream = createSseStream([
      serializedFrames[0] + serializedFrames[1] + serializedFrames[2].slice(0, midpoint),
      serializedFrames[2].slice(midpoint) +
        serializedFrames[3] +
        serializedFrames[4] +
        serializedFrames[5],
    ]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const received: AiSseEvent[] = [];
    await service.streamChat({ message: 'What is expiring?', providerConfigId: 'prov-1' }, (evt) =>
      received.push(evt),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/ai/chat');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: 'Bearer token-abc-123',
      'X-Kitchen-Id': 'kitchen-99',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      message: 'What is expiring?',
      providerConfigId: 'prov-1',
    });

    expect(received).toEqual(eventsToEmit);
  });

  it('sends { decision: "approve" } to /api/v1/ai/tool-calls/:id/decision in submitToolDecision', async () => {
    const doneEvent: AiSseEvent = { type: 'done', conversationId: 'conv-1' };
    const stream = createSseStream([`data: ${JSON.stringify(doneEvent)}\n\n`]);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const received: AiSseEvent[] = [];
    await service.submitToolDecision('pending-42', 'approve', (evt) => received.push(evt));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/ai/tool-calls/pending-42/decision');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ decision: 'approve' });
    expect(received).toEqual([doneEvent]);
  });

  it('invalidates domain caches when AI mutation tools succeed', () => {
    service.invalidateCachesForTool('create_ingredient');
    expect(mockIngredientService.invalidateCache).toHaveBeenCalledTimes(1);
    expect(mockIngredientGroupService.invalidateCache).toHaveBeenCalledTimes(1);
    expect(mockItemService.invalidateCache).toHaveBeenCalledTimes(1);
    expect(mockRecipeService.invalidateCache).toHaveBeenCalledTimes(1);
    expect(mockMealPlannerService.loadStock).toHaveBeenCalledTimes(1);

    service.invalidateCachesForTool('add_shopping_list_items');
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalledTimes(1);

    service.invalidateCachesForTool('create_meal_plan');
    expect(mockMealPlannerService.loadMealsFromBackend).toHaveBeenCalledTimes(1);

    service.invalidateCachesForTool('create_ingredient_category');
    expect(mockIngredientGroupService.invalidateCache).toHaveBeenCalledTimes(2);

    service.invalidateCachesForTool('cook_recipe');
    expect(mockItemService.invalidateCache).toHaveBeenCalledTimes(3);
    expect(mockMealPlannerService.loadMealsFromBackend).toHaveBeenCalledTimes(2);

    service.invalidateCachesForTool('sync_meal_plan_to_shopping_list');
    service.invalidateCachesForTool('set_shopping_items_checked');
    service.invalidateCachesForTool('bulk_delete_shopping_list_items');
    expect(mockShoppingListService.loadItemsFromBackend).toHaveBeenCalledTimes(4);
  });

  it('uploads attached images via MediaService and tracks uploading state', () => {
    const createUrlSpy = vi.fn().mockReturnValue('blob:preview-1');
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createUrlSpy, revokeObjectURL: revokeUrlSpy });

    const uploadSubject = new Subject<MediaUploadResult>();
    mockMediaService.uploadPhoto.mockReturnValue(uploadSubject.asObservable());

    const file = new File(['img-bytes'], 'fridge.png', { type: 'image/png' });
    service.attachImageFiles([file]);

    expect(service.draftAttachments().length).toBe(1);
    expect(service.draftAttachments()[0].uploading).toBe(true);
    expect(service.draftAttachments()[0].previewUrl).toBe('blob:preview-1');
    expect(service.hasUploadingAttachments()).toBe(true);

    uploadSubject.next({
      id: 'media-1',
      url: '/api/v1/media/media-1',
      mimeType: 'image/png',
      byteSize: 123,
      createdAt: '2026-12-09T00:00:00Z',
    });
    uploadSubject.complete();

    expect(service.hasUploadingAttachments()).toBe(false);
    expect(service.draftAttachments()[0]).toMatchObject({
      mediaId: 'media-1',
      url: '/api/v1/media/media-1',
      mimeType: 'image/png',
      uploading: false,
      error: null,
    });
  });

  it('rejects unsupported MIME types, enforces max 4 attachments, and removes failed uploads', () => {
    const createUrlSpy = vi.fn().mockImplementation(() => `blob:preview-${Math.random()}`);
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createUrlSpy, revokeObjectURL: revokeUrlSpy });

    const pdf = new File(['pdf'], 'notes.pdf', { type: 'application/pdf' });
    service.attachImageFiles([pdf]);
    expect(mockToastService.showError).toHaveBeenCalledWith(
      translations.assistant.unsupportedImageTypeError,
    );
    expect(service.draftAttachments().length).toBe(0);

    mockMediaService.uploadPhoto.mockImplementation((file: File) =>
      of({
        id: `media-${file.name}`,
        url: `/api/v1/media/${file.name}`,
        mimeType: file.type,
        byteSize: 100,
        createdAt: '2026-12-09T00:00:00Z',
      }),
    );

    const fiveImages = [1, 2, 3, 4, 5].map(
      (i) => new File(['img'], `p${i}.jpg`, { type: 'image/jpeg' }),
    );
    service.attachImageFiles(fiveImages);
    expect(service.draftAttachments().length).toBe(4);
    expect(mockToastService.showError).toHaveBeenCalledWith(
      'You can attach up to 4 images per message.',
    );

    // Remove one uploaded draft -> revokes preview URL and best-effort deletes photo
    const first = service.draftAttachments()[0];
    service.removeDraftAttachment(first.localId);
    expect(revokeUrlSpy).toHaveBeenCalledWith(first.previewUrl);
    expect(mockMediaService.deletePhoto).toHaveBeenCalledWith(first.mediaId);
    expect(service.draftAttachments().length).toBe(3);

    // Failed upload cleans up item and shows toast
    mockMediaService.uploadPhoto.mockReturnValue(throwError(() => new Error('boom')));
    service.attachImageFiles([new File(['bad'], 'bad.webp', { type: 'image/webp' })]);
    expect(service.draftAttachments().length).toBe(3);
    expect(mockToastService.showError).toHaveBeenCalledWith(
      translations.assistant.imageUploadError,
    );
  });

  it('sends mediaIds in streamChat payload for image-only messages and attaches them to userTurn', async () => {
    const createUrlSpy = vi.fn().mockReturnValue('blob:send-1');
    const revokeUrlSpy = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createUrlSpy, revokeObjectURL: revokeUrlSpy });

    const provider: AiProviderConfigDTO = {
      id: 'prov-1',
      kitchenId: 'kitchen-99',
      name: 'Vision Model',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'llava',
      hasApiKey: false,
      isDefault: true,
      temperature: 0.2,
      visionSupport: 'yes',
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    };
    service.providers.set([provider]);
    service.selectedProviderId.set('prov-1');

    mockMediaService.uploadPhoto.mockReturnValue(
      of({
        id: 'media-99',
        url: '/api/v1/media/media-99',
        mimeType: 'image/jpeg',
        byteSize: 200,
        createdAt: '2026-12-09T00:00:00Z',
      }),
    );

    service.attachImageFiles([new File(['img'], 'receipt.jpg', { type: 'image/jpeg' })]);

    const doneEvent: AiSseEvent = { type: 'done', conversationId: 'conv-img' };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(createSseStream([`data: ${JSON.stringify(doneEvent)}\n\n`]), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const sent = await service.sendActiveMessage();
    expect(sent).toBe(true);
    expect(service.draftAttachments().length).toBe(0);
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:send-1');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/ai/chat');
    expect(JSON.parse(init.body as string)).toEqual({
      message: '',
      mediaIds: ['media-99'],
      providerConfigId: 'prov-1',
    });

    const userTurn = service.turns().find((t) => t.role === 'user');
    expect(userTurn?.attachments).toEqual([
      { mediaId: 'media-99', url: '/api/v1/media/media-99', mimeType: 'image/jpeg' },
    ]);
  });

  it('hydrates message attachments in selectConversation', () => {
    const detail: AiConversationDetailDTO = {
      conversation: {
        id: 'conv-2',
        kitchenId: 'kitchen-99',
        userId: 'u1',
        title: 'Fridge photo',
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
      },
      messages: [
        {
          id: 'm1',
          conversationId: 'conv-2',
          role: 'user',
          content: 'What is in here?',
          attachments: [
            { mediaId: 'media-7', url: '/api/v1/media/media-7', mimeType: 'image/webp' },
          ],
          createdAt: '2026-12-09T00:00:00Z',
        },
        {
          id: 'm2',
          conversationId: 'conv-2',
          role: 'assistant',
          content: 'I see milk and eggs.',
          createdAt: '2026-12-09T00:00:01Z',
        },
      ],
      pendingToolCalls: [],
    };

    vi.spyOn(service, 'getConversation').mockReturnValue(of(detail));
    service.selectConversation(detail.conversation);

    expect(service.turns()[0].attachments).toEqual([
      { mediaId: 'media-7', url: '/api/v1/media/media-7', mimeType: 'image/webp' },
    ]);
  });

  it('maps historical role=tool error and success payloads into tool activity pills in selectConversation', () => {
    const detail: AiConversationDetailDTO = {
      conversation: {
        id: 'conv-tools',
        kitchenId: 'kitchen-99',
        userId: 'u1',
        title: 'Create ingredients',
        createdAt: '2026-12-09T00:00:00Z',
        updatedAt: '2026-12-09T00:00:00Z',
      },
      messages: [
        {
          id: 'm1',
          conversationId: 'conv-tools',
          role: 'user',
          content: 'Add whipping cream and list stock',
          createdAt: '2026-12-09T00:00:00Z',
        },
        {
          id: 'm2',
          conversationId: 'conv-tools',
          role: 'assistant',
          content: 'Working on it.',
          toolCalls: [
            { id: 'tc-name', name: 'create_ingredient', arguments: {} },
            { id: 'tc-label', name: 'create_location', arguments: {} },
            { id: 'tc-count', name: 'list_items', arguments: {} },
            { id: 'tc-err', name: 'create_ingredient', arguments: {} },
            { id: 'tc-rej', name: 'delete_ingredient_item', arguments: {} },
            { id: 'tc-raw', name: 'ping_tool', arguments: {} },
          ],
          createdAt: '2026-12-09T00:00:01Z',
        },
        {
          id: 'm3',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-name',
          toolName: 'create_ingredient',
          content: JSON.stringify({ name: 'Whipping Cream' }),
          createdAt: '2026-12-09T00:00:02Z',
        },
        {
          id: 'm4',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-label',
          toolName: 'create_location',
          content: JSON.stringify({ label: 'Pantry Shelf' }),
          createdAt: '2026-12-09T00:00:02Z',
        },
        {
          id: 'm5',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-count',
          toolName: 'list_items',
          content: JSON.stringify({ count: 14 }),
          createdAt: '2026-12-09T00:00:02Z',
        },
        {
          id: 'm6',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-err',
          toolName: 'create_ingredient',
          content: JSON.stringify({ error: 'Duplicate ingredient name' }),
          createdAt: '2026-12-09T00:00:02Z',
        },
        {
          id: 'm7',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-rej',
          toolName: 'delete_ingredient_item',
          content: JSON.stringify({ rejected: true, reason: 'User declined' }),
          createdAt: '2026-12-09T00:00:02Z',
        },
        {
          id: 'm8',
          conversationId: 'conv-tools',
          role: 'tool',
          toolCallId: 'tc-raw',
          toolName: 'ping_tool',
          content: 'ok',
          createdAt: '2026-12-09T00:00:02Z',
        },
      ],
      pendingToolCalls: [],
    };

    vi.spyOn(service, 'getConversation').mockReturnValue(of(detail));
    service.selectConversation(detail.conversation);

    expect(service.turns()[1].tools).toEqual([
      {
        toolCallId: 'tc-name',
        toolName: 'create_ingredient',
        status: 'done',
        summary: 'create_ingredient: Whipping Cream',
      },
      {
        toolCallId: 'tc-label',
        toolName: 'create_location',
        status: 'done',
        summary: 'create_location: Pantry Shelf',
      },
      {
        toolCallId: 'tc-count',
        toolName: 'list_items',
        status: 'done',
        summary: 'list_items (14)',
      },
      {
        toolCallId: 'tc-err',
        toolName: 'create_ingredient',
        status: 'error',
        summary: 'Duplicate ingredient name',
      },
      {
        toolCallId: 'tc-rej',
        toolName: 'delete_ingredient_item',
        status: 'error',
        summary: 'User declined',
      },
      {
        toolCallId: 'tc-raw',
        toolName: 'ping_tool',
        status: 'done',
        summary: 'ping_tool',
      },
    ]);
  });

  it('inserts a paragraph break when streamed text resumes after a tool call', async () => {
    const provider: AiProviderConfigDTO = {
      id: 'prov-1',
      kitchenId: 'kitchen-99',
      name: 'Local',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'qwen',
      hasApiKey: false,
      isDefault: true,
      temperature: 0.2,
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    };
    service.providers.set([provider]);
    service.selectedProviderId.set('prov-1');

    const events: AiSseEvent[] = [
      { type: 'conversation', conversationId: 'conv-gap', title: 'Gap test' },
      { type: 'text_delta', text: 'Now creating:' },
      { type: 'tool_start', toolCallId: 'tc-1', toolName: 'create_ingredient', args: {} },
      {
        type: 'tool_result',
        toolCallId: 'tc-1',
        toolName: 'create_ingredient',
        ok: true,
        summary: 'create_ingredient: Butter',
      },
      { type: 'text_delta', text: 'All 9 created:' },
      { type: 'text_delta', text: ' ready to cook.' },
      { type: 'done', conversationId: 'conv-gap' },
    ];
    const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(createSseStream([body]), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    );

    await service.sendActiveMessage('Create ingredients');
    const assistantTurn = service.turns().find((t) => t.role === 'assistant');
    expect(assistantTurn?.content).toBe('Now creating:\n\nAll 9 created: ready to cook.');
  });
});
