import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertFalse, assertStringIncludes } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';
import { toAnthropicPayload } from '../src/ai/providers/anthropic.adapter.ts';
import { toOpenAiMessages } from '../src/ai/providers/openai-compatible.adapter.ts';
import { LlmMessage } from '../src/ai/providers/provider.types.ts';
import { ChatSseEvent } from '../src/services/ai-chat.service.ts';
import { MAX_CHAT_ATTACHMENTS, validateChatRequest } from '../src/validators/ai.validator.ts';

// Minimal valid 1x1 PNG bytes
const ONE_PX_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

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

function makeOpenAiSseResponse(text: string): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${
            JSON.stringify({
              choices: [{ delta: { content: text }, finish_reason: null }],
            })
          }\n\n`,
        ),
      );
      controller.enqueue(
        encoder.encode(
          `data: ${
            JSON.stringify({
              choices: [{ delta: {}, finish_reason: 'stop' }],
            })
          }\n\n`,
        ),
      );
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makeAnthropicSseResponse(text: string): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${
            JSON.stringify({
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text },
            })
          }\n\n`,
        ),
      );
      controller.enqueue(
        encoder.encode(
          `data: ${
            JSON.stringify({
              type: 'message_delta',
              delta: { stop_reason: 'end_turn' },
            })
          }\n\n`,
        ),
      );
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

async function uploadPng(token: string, kitchenId: string): Promise<string> {
  const form = new FormData();
  const bytes = base64ToBytes(ONE_PX_PNG_BASE64);
  form.append(
    'file',
    new File([bytes as BlobPart], 'fridge.png', { type: 'image/png' }),
  );
  const res = await app.request('/api/v1/media', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Kitchen-Id': kitchenId,
    },
    body: form,
  });
  assertEquals(res.status, 201);
  const body = await res.json();
  return body.data.id as string;
}

Deno.test('validateChatRequest supports text, images, and enforces attachment limits', () => {
  const id1 = crypto.randomUUID();
  const id2 = crypto.randomUUID();
  const id3 = crypto.randomUUID();
  const id4 = crypto.randomUUID();
  const id5 = crypto.randomUUID();

  assertEquals(MAX_CHAT_ATTACHMENTS, 4);

  // Text only
  assertEquals(validateChatRequest({ message: 'What is in my fridge?' }).isValid, true);
  // Image only (no message field)
  assertEquals(validateChatRequest({ mediaIds: [id1] }).isValid, true);
  // Image only (empty message string)
  assertEquals(validateChatRequest({ message: '   ', mediaIds: [id1, id2] }).isValid, true);
  // Text + 4 images
  assertEquals(
    validateChatRequest({ message: 'Scan these', mediaIds: [id1, id2, id3, id4] }).isValid,
    true,
  );

  // Reject empty message + no mediaIds
  assertEquals(validateChatRequest({ message: '   ' }).isValid, false);
  // Reject empty message + empty mediaIds
  assertEquals(validateChatRequest({ message: '', mediaIds: [] }).isValid, false);
  // Reject > 4 images
  assertEquals(
    validateChatRequest({ message: 'Too many', mediaIds: [id1, id2, id3, id4, id5] }).isValid,
    false,
  );
  // Reject non-UUID
  assertEquals(validateChatRequest({ mediaIds: ['not-a-uuid'] }).isValid, false);
  // Reject non-string mediaId entry
  assertEquals(validateChatRequest({ mediaIds: [123] }).isValid, false);
  // Reject non-array mediaIds
  assertEquals(validateChatRequest({ mediaIds: id1 }).isValid, false);
  // Reject duplicates
  assertEquals(validateChatRequest({ mediaIds: [id1, id1] }).isValid, false);
  // Reject case-insensitive duplicates
  assertEquals(
    validateChatRequest({ mediaIds: [id1.toUpperCase(), id1.toLowerCase()] }).isValid,
    false,
  );
  // Reject non-string message
  assertEquals(validateChatRequest({ message: 42, mediaIds: [id1] }).isValid, false);
});

Deno.test('Provider adapters format multimodal messages accurately and preserve text-only payloads', () => {
  const sampleMessages: LlmMessage[] = [
    { role: 'system', content: 'You are Pantry Assistant.' },
    { role: 'user', content: 'Plain text question' },
    { role: 'assistant', content: 'Plain text answer' },
    {
      role: 'user',
      content: 'What is in this photo?',
      images: [
        { mimeType: 'image/png', base64: 'AAA' },
        { mimeType: 'image/jpeg', base64: 'BBB' },
      ],
    },
    {
      role: 'assistant',
      content: 'Looks like milk.',
    },
    {
      role: 'user',
      content: '',
      images: [{ mimeType: 'image/webp', base64: 'CCC' }],
    },
  ];

  // OpenAI-compatible formatting
  const oai = toOpenAiMessages(sampleMessages);
  assertEquals(oai[0], { role: 'system', content: 'You are Pantry Assistant.' });
  assertEquals(oai[1], { role: 'user', content: 'Plain text question' });
  assertEquals(oai[3], {
    role: 'user',
    content: [
      { type: 'text', text: 'What is in this photo?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBB' } },
    ],
  });
  assertEquals(oai[5], {
    role: 'user',
    content: [{ type: 'image_url', image_url: { url: 'data:image/webp;base64,CCC' } }],
  });

  // Anthropic formatting
  const anth = toAnthropicPayload(sampleMessages);
  assertEquals(anth.system, 'You are Pantry Assistant.');
  assertEquals(anth.messages[0], { role: 'user', content: 'Plain text question' });
  assertEquals(anth.messages[2], {
    role: 'user',
    content: [
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'AAA' },
      },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: 'BBB' },
      },
      { type: 'text', text: 'What is in this photo?' },
    ],
  });
  assertEquals(anth.messages[4], {
    role: 'user',
    content: [
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/webp', data: 'CCC' },
      },
    ],
  });

  // Consecutive user turns merge into a single user message with image + text blocks
  const merged = toAnthropicPayload([
    { role: 'user', content: 'First turn' },
    { role: 'user', content: 'Second turn', images: [{ mimeType: 'image/png', base64: 'ZZZ' }] },
  ]);
  assertEquals(merged.messages.length, 1);
  assertEquals(merged.messages[0], {
    role: 'user',
    content: [
      { type: 'text', text: 'First turn' },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'ZZZ' },
      },
      { type: 'text', text: 'Second turn' },
    ],
  });
});

Deno.test('AI Chat Images - end-to-end OpenAI, Anthropic, persistence, IDOR, and visionSupport checks', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  const originalFetch = globalThis.fetch;

  try {
    const suffix = Date.now();
    // Kitchen A user
    const signupARes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `vision_a_${suffix}@pantry.app`,
        password: 'SecurePassword123!',
        fullName: 'Vision User A',
      }),
    });
    assertEquals(signupARes.status, 201);
    const signupA = await signupARes.json();
    const tokenA = signupA.data.accessToken as string;
    const kitchenA = signupA.data.user.primaryKitchenId as string;

    // Kitchen B user (for IDOR test)
    const signupBRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `vision_b_${suffix}@pantry.app`,
        password: 'SecurePassword123!',
        fullName: 'Vision User B',
      }),
    });
    assertEquals(signupBRes.status, 201);
    const signupB = await signupBRes.json();
    const tokenB = signupB.data.accessToken as string;
    const kitchenB = signupB.data.user.primaryKitchenId as string;

    const headersA = {
      Authorization: `Bearer ${tokenA}`,
      'X-Kitchen-Id': kitchenA,
      'Content-Type': 'application/json',
    };

    // Upload media in Kitchen A and Kitchen B
    const mediaA = await uploadPng(tokenA, kitchenA);
    const mediaB = await uploadPng(tokenB, kitchenB);

    // Create OpenAI-compat vision provider, Anthropic vision provider, and text-only provider
    const openAiProvRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'OpenAI Vision',
        providerType: 'openai_compatible',
        baseUrl: 'http://localhost:11434/v1',
        modelId: 'gpt-4o-mini',
        visionSupport: 'yes',
        isDefault: true,
      }),
    });
    assertEquals(openAiProvRes.status, 201);
    const openAiProvId = (await openAiProvRes.json()).data.id as string;

    const anthProvRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Anthropic Vision',
        providerType: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        modelId: 'claude-3-5-sonnet-latest',
        visionSupport: 'yes',
      }),
    });
    assertEquals(anthProvRes.status, 201);
    const anthProvId = (await anthProvRes.json()).data.id as string;

    const textOnlyProvRes = await app.request('/api/v1/ai/providers', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Text Only Model',
        providerType: 'openai_compatible',
        baseUrl: 'http://localhost:11434/v1',
        modelId: 'llama3.2',
        visionSupport: 'no',
      }),
    });
    assertEquals(textOnlyProvRes.status, 201);
    const textOnlyProvId = (await textOnlyProvRes.json()).data.id as string;

    let fetchCount = 0;
    const capturedBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount++;
      const url = typeof input === 'string' ? input : input.toString();
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      capturedBodies.push({ url, body });
      if (url.includes('/messages')) {
        return Promise.resolve(makeAnthropicSseResponse('I see your fridge photo (Anthropic).'));
      }
      return Promise.resolve(makeOpenAiSseResponse('I see your fridge photo (OpenAI).'));
    }) as typeof fetch;

    // 1. OpenAI-compatible text + image chat
    const chatRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        message: 'What is in this photo?',
        mediaIds: [mediaA],
        providerConfigId: openAiProvId,
      }),
    });
    assertEquals(chatRes.status, 200);
    const chatEvents = parseSseFrames(await chatRes.text());
    const convEvent = chatEvents.find((e) => e.type === 'conversation');
    assertExists(convEvent);
    if (convEvent.type !== 'conversation') throw new Error('Expected conversation event');
    const conversationId = convEvent.conversationId;

    assertEquals(fetchCount, 1);
    const oaiMessages = capturedBodies[0].body.messages as Array<{
      role: string;
      content: unknown;
    }>;
    const oaiUserMsg = oaiMessages.find((m) => m.role === 'user');
    assertExists(oaiUserMsg);
    assertEquals(oaiUserMsg.content, [
      { type: 'text', text: 'What is in this photo?' },
      {
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${ONE_PX_PNG_BASE64}` },
      },
    ]);

    // 2. Verify conversation detail persists attachments metadata
    const detailRes = await app.request(`/api/v1/ai/conversations/${conversationId}`, {
      method: 'GET',
      headers: headersA,
    });
    assertEquals(detailRes.status, 200);
    const detailBody = await detailRes.json();
    const persistedUser = detailBody.data.messages.find((m: { role: string }) => m.role === 'user');
    assertExists(persistedUser);
    assertEquals(persistedUser.attachments, [
      {
        mediaId: mediaA,
        url: `/api/v1/media/${mediaA}`,
        mimeType: 'image/png',
      },
    ]);

    // 3. Anthropic image-only chat -> title defaults to 'Photo chat' & exact Anthropic block shape
    const anthRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        mediaIds: [mediaA],
        providerConfigId: anthProvId,
      }),
    });
    assertEquals(anthRes.status, 200);
    const anthEvents = parseSseFrames(await anthRes.text());
    const anthConvEvent = anthEvents.find((e) => e.type === 'conversation');
    assertExists(anthConvEvent);
    if (anthConvEvent.type !== 'conversation') throw new Error('Expected conversation event');
    assertEquals(anthConvEvent.title, 'Photo chat');

    assertEquals(fetchCount, 2);
    const anthMessages = capturedBodies[1].body.messages as Array<{
      role: string;
      content: unknown;
    }>;
    assertEquals(anthMessages[0], {
      role: 'user',
      content: [
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: 'image/png',
            data: ONE_PX_PNG_BASE64,
          },
        },
      ],
    });

    // 4. Cross-kitchen media IDOR: Kitchen A cannot attach Kitchen B's mediaId
    const idorRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        message: 'Inspect this stolen photo',
        mediaIds: [mediaB],
        providerConfigId: openAiProvId,
      }),
    });
    assertEquals(idorRes.status, 200);
    const idorEvents = parseSseFrames(await idorRes.text());
    const idorErr = idorEvents.find((e) => e.type === 'error');
    assertExists(idorErr);
    if (idorErr.type !== 'error') throw new Error('Expected error event for IDOR');
    assertStringIncludes(idorErr.message.toLowerCase(), 'not found');
    assertFalse(idorEvents.some((e) => e.type === 'conversation'));
    assertEquals(fetchCount, 2); // LLM never called

    // 5. Provider with visionSupport: 'no' rejects image chat cleanly
    const noVisionRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        message: 'Look at this',
        mediaIds: [mediaA],
        providerConfigId: textOnlyProvId,
      }),
    });
    assertEquals(noVisionRes.status, 200);
    const noVisionEvents = parseSseFrames(await noVisionRes.text());
    const noVisionErr = noVisionEvents.find((e) => e.type === 'error');
    assertExists(noVisionErr);
    if (noVisionErr.type !== 'error') throw new Error('Expected error event for visionSupport=no');
    assertStringIncludes(noVisionErr.message, 'does not support image inputs');
    assertFalse(noVisionEvents.some((e) => e.type === 'conversation'));
    assertEquals(fetchCount, 2); // LLM never called

    // 6. Deleted historical image degrades gracefully when continuing conversation
    const delMediaRes = await app.request(`/api/v1/media/${mediaA}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assertEquals(delMediaRes.status, 200);

    const followUpRes = await app.request('/api/v1/ai/chat', {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        conversationId,
        message: 'Any follow up ideas?',
        providerConfigId: openAiProvId,
      }),
    });
    assertEquals(followUpRes.status, 200);
    const followUpEvents = parseSseFrames(await followUpRes.text());
    assertExists(followUpEvents.find((e) => e.type === 'done'));
    assertEquals(fetchCount, 3);
    const followUpMessages = capturedBodies[2].body.messages as Array<{
      role: string;
      content: unknown;
    }>;
    const oldTurn = followUpMessages.find((m) => m.role === 'user');
    assertExists(oldTurn);
    assertEquals(typeof oldTurn.content, 'string');
    assertStringIncludes(oldTurn.content as string, '[Attached image is no longer available]');
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});
