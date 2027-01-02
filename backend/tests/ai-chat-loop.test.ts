import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertFalse, assertStringIncludes } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';
import {
  aiChatService,
  ChatSseEvent,
  MAX_TOOL_ITERATIONS,
} from '../src/services/ai-chat.service.ts';

interface CapturedRequestBody {
  messages?: Array<{ role: string; content: unknown }>;
  tools?: unknown[];
}

function makeOpenAiSseResponse(chunks: unknown[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function toolCallResponse(id: string, name: string, args: Record<string, unknown> = {}): Response {
  return makeOpenAiSseResponse([
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: {
                  name,
                  arguments: JSON.stringify(args),
                },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]);
}

function textResponse(text: string): Response {
  return makeOpenAiSseResponse([
    {
      choices: [
        {
          delta: { content: text },
          finish_reason: null,
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]);
}

async function setupUserKitchenAndProvider() {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const signupRes = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `ai_loop_${suffix}@pantry.app`,
      password: 'SecurePassword123!',
      fullName: 'AI Loop Tester',
    }),
  });
  assertEquals(signupRes.status, 201);
  const signupBody = await signupRes.json();
  const token = signupBody.data.accessToken as string;
  const userId = signupBody.data.user.id as string;
  const kitchenId = signupBody.data.user.primaryKitchenId as string;

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'X-Kitchen-Id': kitchenId,
    'Content-Type': 'application/json',
  };

  const providerRes = await app.request('/api/v1/ai/providers', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Loop Test Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'qwen2.5:14b',
      isDefault: true,
    }),
  });
  assertEquals(providerRes.status, 201);
  const providerConfigId = (await providerRes.json()).data.id as string;

  return {
    token,
    userId,
    kitchenId,
    providerConfigId,
    ctx: {
      userId,
      kitchenId,
      kitchenRole: 'owner' as const,
      authType: 'jwt' as const,
    },
  };
}

async function collectEvents(
  gen: AsyncGenerator<ChatSseEvent, void, unknown>,
): Promise<ChatSseEvent[]> {
  const events: ChatSseEvent[] = [];
  for await (const ev of gen) {
    events.push(ev);
  }
  return events;
}

Deno.test('AI Chat Loop - MAX_TOOL_ITERATIONS is 12 and system prompt includes behavioral directives', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  const originalFetch = globalThis.fetch;

  try {
    assertEquals(MAX_TOOL_ITERATIONS, 12);

    if (!db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get()) {
      db.prepare(`INSERT INTO locations (name) VALUES (?)`).run('Fridge');
    }
    if (!db.prepare(`SELECT id FROM units WHERE short_name = 'pcs'`).get()) {
      db.prepare(
        `INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`,
      ).run('Piece', 'pcs', 'count', 1);
    }

    const { ctx, providerConfigId } = await setupUserKitchenAndProvider();
    const capturedPayloads: CapturedRequestBody[] = [];

    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') {
        capturedPayloads.push(JSON.parse(init.body) as CapturedRequestBody);
      }
      return Promise.resolve(textResponse('Ready to help.'));
    }) as typeof fetch;

    const events = await collectEvents(
      aiChatService.streamChat({
        message: 'Hello',
        providerConfigId,
        ctx,
      }),
    );

    assertExists(events.find((e) => e.type === 'done'));
    assertEquals(capturedPayloads.length, 1);

    const systemMsg = capturedPayloads[0].messages?.find((m) => m.role === 'system');
    assertExists(systemMsg);
    const prompt = String(systemMsg.content);

    // Role & scope
    assertStringIncludes(prompt, 'Pantry Assistant');
    assertStringIncludes(prompt, 'Ingredient Items');
    assertStringIncludes(prompt, 'Dining');
    // No intermediate narration
    assertStringIncludes(prompt.toLowerCase(), 'without');
    assertStringIncludes(prompt.toLowerCase(), 'narrat');
    // Parallel batching
    assertStringIncludes(prompt.toLowerCase(), 'parallel');
    // Check ingredients & units before mutations
    assertStringIncludes(prompt, 'list_ingredients');
    assertStringIncludes(prompt, 'create_recipe');
    assertStringIncludes(prompt, 'log_ingredient_item');
    // Verify tool results before claiming success
    assertStringIncludes(prompt.toLowerCase(), 'never claim an action succeeded');
    // Concise grouped summary
    assertStringIncludes(prompt.toLowerCase(), 'grouped summary');
    // Kitchen reference data included
    assertStringIncludes(prompt, 'Fridge');
    assertStringIncludes(prompt, 'pcs');
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});

Deno.test('AI Chat Loop - multi-step execution completes cleanly past 6 iterations (7 tool rounds)', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  const originalFetch = globalThis.fetch;

  try {
    const { ctx, providerConfigId } = await setupUserKitchenAndProvider();
    let callCount = 0;
    const totalToolRounds = 7;

    globalThis.fetch = (() => {
      callCount++;
      if (callCount <= totalToolRounds) {
        return Promise.resolve(
          toolCallResponse(`call_step_${callCount}`, 'list_locations_and_units', {}),
        );
      }
      return Promise.resolve(textResponse('All 7 lookups complete.'));
    }) as typeof fetch;

    const events = await collectEvents(
      aiChatService.streamChat({
        message: 'Check locations and units 7 times',
        providerConfigId,
        ctx,
      }),
    );

    assertEquals(callCount, totalToolRounds + 1);
    assertEquals(events.filter((e) => e.type === 'tool_result').length, totalToolRounds);
    assertFalse(events.some((e) => e.type === 'warning'));

    const finalText = events
      .filter((e): e is Extract<ChatSseEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    assertEquals(finalText, 'All 7 lookups complete.');

    const convEvent = events.find((e) => e.type === 'conversation');
    assertExists(convEvent);
    if (convEvent.type !== 'conversation') throw new Error('Expected conversation event');
    assertExists(events.find((e) => e.type === 'done'));

    const detail = aiChatService.getConversationDetail(
      convEvent.conversationId,
      ctx.kitchenId,
      ctx.userId,
    );
    const lastMsg = detail.messages[detail.messages.length - 1];
    assertEquals(lastMsg.role, 'assistant');
    assertEquals(lastMsg.content, 'All 7 lookups complete.');
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});

Deno.test('AI Chat Loop - hitting iteration cap runs final tool-free wrap-up turn, streams, persists, and warns', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  const originalFetch = globalThis.fetch;

  try {
    const { ctx, providerConfigId } = await setupUserKitchenAndProvider();
    const capturedPayloads: CapturedRequestBody[] = [];
    let callCount = 0;
    const cap = 2;
    const wrapUpText = 'Completed 2 lookup steps. Ask me to continue if you need more.';

    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      callCount++;
      if (typeof init?.body === 'string') {
        capturedPayloads.push(JSON.parse(init.body) as CapturedRequestBody);
      }
      if (callCount <= cap) {
        return Promise.resolve(
          toolCallResponse(`call_cap_${callCount}`, 'list_locations_and_units', {}),
        );
      }
      return Promise.resolve(textResponse(wrapUpText));
    }) as typeof fetch;

    const events = await collectEvents(
      aiChatService.streamChat({
        message: 'Keep checking locations',
        providerConfigId,
        ctx,
        maxToolIterations: cap,
      }),
    );

    // 2 tool iterations + 1 final tool-free wrap-up turn
    assertEquals(callCount, cap + 1);
    assertEquals(capturedPayloads.length, cap + 1);

    // Tool iterations received tools; final wrap-up turn received no tools
    assertEquals((capturedPayloads[0].tools?.length ?? 0) > 0, true);
    assertEquals((capturedPayloads[1].tools?.length ?? 0) > 0, true);
    assertEquals(capturedPayloads[2].tools, undefined);

    // Wrap-up prompt appended an explicit step-limit system instruction
    const wrapUpMessages = capturedPayloads[2].messages ?? [];
    const lastSystemMsg = wrapUpMessages[wrapUpMessages.length - 1];
    assertEquals(lastSystemMsg.role, 'system');
    assertStringIncludes(
      String(lastSystemMsg.content),
      'You have reached the tool step limit for this turn.',
    );

    // Streamed wrap-up text arrives before warning and done
    const streamedText = events
      .filter((e): e is Extract<ChatSseEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    assertEquals(streamedText, wrapUpText);

    const textIdx = events.findIndex((e) => e.type === 'text_delta');
    const warningIdx = events.findIndex((e) => e.type === 'warning');
    const doneIdx = events.findIndex((e) => e.type === 'done');
    assertEquals(textIdx >= 0 && warningIdx > textIdx && doneIdx > warningIdx, true);

    const warningEvent = events[warningIdx];
    if (warningEvent.type !== 'warning') throw new Error('Expected warning event');
    assertStringIncludes(warningEvent.message, 'Reached maximum tool steps');

    // Persisted final assistant message in DB
    const convEvent = events.find((e) => e.type === 'conversation');
    assertExists(convEvent);
    if (convEvent.type !== 'conversation') throw new Error('Expected conversation event');

    const detail = aiChatService.getConversationDetail(
      convEvent.conversationId,
      ctx.kitchenId,
      ctx.userId,
    );
    const lastMsg = detail.messages[detail.messages.length - 1];
    assertEquals(lastMsg.role, 'assistant');
    assertEquals(lastMsg.content, wrapUpText);
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});
