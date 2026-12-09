import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertFalse, assertStringIncludes } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';
import { ChatSseEvent } from '../src/services/ai-chat.service.ts';

function parseSseFrames(raw: string): ChatSseEvent[] {
  const events: ChatSseEvent[] = [];
  for (const chunk of raw.split('\n\n')) {
    const line = chunk
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('data:'));
    if (!line) continue;
    events.push(JSON.parse(line.slice(5).trim()) as ChatSseEvent);
  }
  return events;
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

Deno.test('AI Routes - Provider CRUD, SSRF guard, and streaming chat with destructive tool denial', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  const originalFetch = globalThis.fetch;

  try {
    if (!db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get()) {
      db.prepare(`INSERT INTO locations (name) VALUES (?)`).run('Fridge');
    }
    if (!db.prepare(`SELECT id FROM units WHERE short_name = 'pcs'`).get()) {
      db.prepare(
        `INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`,
      ).run('Piece', 'pcs', 'count', 1);
    }

    const suffix = Date.now();
    const email = `ai_owner_${suffix}@pantry.app`;
    const password = 'SecurePassword123!';

    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'AI Owner' }),
    });
    assertEquals(signupRes.status, 201);
    const signupBody = await signupRes.json();
    const token = signupBody.data.accessToken as string;
    const kitchenId = signupBody.data.user.primaryKitchenId as string;

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'X-Kitchen-Id': kitchenId,
      'Content-Type': 'application/json',
    };

    // 1. SSRF Guard rejects link-local metadata URL with 400
    const ssrfRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Metadata Probe',
        providerType: 'openai_compatible',
        baseUrl: 'http://169.254.169.254/latest/meta-data',
        modelId: 'gpt-4o',
      }),
    });
    assertEquals(ssrfRes.status, 400);

    // 2. Provider CRUD (POST, GET, PUT, DELETE) & secret masking
    const secretKey = 'sk-super-secret-key-9876';
    const createRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Local Ollama',
        providerType: 'openai_compatible',
        baseUrl: 'http://localhost:11434/v1',
        modelId: 'llama3.2',
        apiKey: secretKey,
      }),
    });
    assertEquals(createRes.status, 201);
    const createBody = await createRes.json();
    const providerId = createBody.data.id as string;
    assertExists(providerId);
    assertEquals(createBody.data.hasApiKey, true);
    assertEquals(createBody.data.apiKeyHint, '...9876');
    assertFalse(JSON.stringify(createBody).includes(secretKey));

    const listRes = await app.request('/api/v1/ai/providers', {
      method: 'GET',
      headers: authHeaders,
    });
    assertEquals(listRes.status, 200);
    const listBody = await listRes.json();
    assertEquals(listBody.data.length, 1);
    assertEquals(listBody.data[0].hasApiKey, true);
    assertEquals(listBody.data[0].apiKeyHint, '...9876');
    assertFalse(JSON.stringify(listBody).includes(secretKey));

    const updateRes = await app.request(`/api/v1/ai/providers/${providerId}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Updated Ollama',
        modelId: 'qwen2.5:14b',
      }),
    });
    assertEquals(updateRes.status, 200);
    const updateBody = await updateRes.json();
    assertEquals(updateBody.data.name, 'Updated Ollama');
    assertEquals(updateBody.data.modelId, 'qwen2.5:14b');

    const deleteRes = await app.request(`/api/v1/ai/providers/${providerId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assertEquals(deleteRes.status, 200);
    assertEquals((await deleteRes.json()).data.deleted, true);

    // Create a fresh provider for streaming chat test
    const chatProviderRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Chat Provider',
        providerType: 'openai_compatible',
        baseUrl: 'http://localhost:11434/v1',
        modelId: 'qwen2.5',
      }),
    });
    assertEquals(chatProviderRes.status, 201);
    const chatProviderId = (await chatProviderRes.json()).data.id as string;

    // Seed an Ingredient Item so the target UUID exists before and after denial
    const locRow = db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get() as {
      id: number;
    };
    const unitRow = db.prepare(`SELECT id FROM units WHERE short_name = 'pcs'`).get() as {
      id: number;
    };
    const itemCreateRes = await app.request('/api/v1/ingredient-items', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        label: 'Avocados',
        quantity: 3,
        unitId: unitRow.id,
        locationId: locRow.id,
        purchaseDate: '2026-08-21',
      }),
    });
    assertEquals(itemCreateRes.status, 201);
    const itemId = (await itemCreateRes.json()).data.id as string;

    // 3. Stub globalThis.fetch for OpenAI SSE chat + destructive tool approval denial
    let fetchCallCount = 0;
    const capturedPayloads: Array<{ messages?: Array<{ role: string; content: unknown }> }> = [];

    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCallCount++;
      if (typeof init?.body === 'string') {
        capturedPayloads.push(JSON.parse(init.body));
      }

      if (fetchCallCount === 1) {
        return Promise.resolve(makeOpenAiSseResponse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_delete_1',
                      type: 'function',
                      function: {
                        name: 'delete_ingredient_item',
                        arguments: JSON.stringify({ id: itemId }),
                      },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          },
          { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        ]));
      }

      return Promise.resolve(makeOpenAiSseResponse([
        {
          choices: [
            {
              delta: { content: 'Understood, I kept Avocados in your Fridge.' },
              finish_reason: null,
            },
          ],
        },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
      ]));
    }) as typeof fetch;

    const chatRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        message: 'Delete the avocados from my fridge',
        providerConfigId: chatProviderId,
      }),
    });
    assertEquals(chatRes.status, 200);
    assertStringIncludes(chatRes.headers.get('content-type') ?? '', 'text/event-stream');

    const chatEvents = parseSseFrames(await chatRes.text());
    const approvalEvent = chatEvents.find((e) => e.type === 'tool_approval_required');
    assertExists(approvalEvent);
    if (approvalEvent.type !== 'tool_approval_required') {
      throw new Error('Expected tool_approval_required event');
    }
    assertEquals(approvalEvent.pendingToolCall.toolName, 'delete_ingredient_item');
    assertEquals(approvalEvent.pendingToolCall.status, 'pending');
    assertExists(approvalEvent.pendingToolCall.id);

    const doneChatEvent = chatEvents.find((e) => e.type === 'done');
    assertExists(doneChatEvent);

    // 4. Deny the pending destructive tool call -> verify clean continuation SSE stream
    const decisionRes = await app.request(
      `/api/v1/ai/tool-calls/${approvalEvent.pendingToolCall.id}/decision`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ decision: 'deny' }),
      },
    );
    assertEquals(decisionRes.status, 200);
    assertStringIncludes(decisionRes.headers.get('content-type') ?? '', 'text/event-stream');

    const decisionEvents = parseSseFrames(await decisionRes.text());
    const toolResultEvent = decisionEvents.find((e) => e.type === 'tool_result');
    assertExists(toolResultEvent);
    if (toolResultEvent.type !== 'tool_result') {
      throw new Error('Expected tool_result event');
    }
    assertEquals(toolResultEvent.ok, false);
    assertStringIncludes(toolResultEvent.summary, 'Declined:');

    const textDelta = decisionEvents
      .filter((e): e is Extract<ChatSseEvent, { type: 'text_delta' }> => e.type === 'text_delta')
      .map((e) => e.text)
      .join('');
    assertStringIncludes(textDelta, 'Understood, I kept Avocados in your Fridge.');
    assertExists(decisionEvents.find((e) => e.type === 'done'));
    assertEquals(fetchCallCount, 2);

    // Verify the continuation prompt sent the denial tool message back to the LLM
    const secondMessages = capturedPayloads[1]?.messages ?? [];
    const toolRejectionMsg = secondMessages.find((m) => m.role === 'tool');
    assertExists(toolRejectionMsg);
    assertStringIncludes(String(toolRejectionMsg.content), 'rejected');

    // Verify the Ingredient Item was NOT deleted
    const itemStillExistsRes = await app.request(`/api/v1/ingredient-items/${itemId}`, {
      method: 'GET',
      headers: authHeaders,
    });
    assertEquals(itemStillExistsRes.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});
