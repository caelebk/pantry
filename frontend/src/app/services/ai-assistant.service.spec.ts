import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { ReadableStream } from 'node:stream/web';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../public/i18n/en.json';
import { Kitchen } from '../core/models/auth.model';
import { AuthService } from '../core/services/auth.service';
import { AiPendingToolCallDTO, AiSseEvent } from '../models/ai.model';
import { AiAssistantService } from './ai-assistant.service';
import { IngredientGroupService } from './inventory/ingredient-group.service';
import { IngredientService } from './inventory/ingredient.service';
import { ItemService } from './inventory/item.service';
import { MealPlannerService } from './meal-planner.service';
import { RecipeService } from './recipe.service';
import { ShoppingListService } from './shopping-list.service';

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
  });
});
