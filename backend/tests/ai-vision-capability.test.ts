import { assertEquals, assertExists, assertThrows } from '@std/assert';
import { Database } from '@db/sqlite';
import { closeDB, setDB } from '../src/db/client.ts';
import {
  AiProviderService,
  detectVisionSupport,
  isLocalBaseUrl,
} from '../src/services/ai-provider.service.ts';
import {
  validateAnalyzeItemPhotoRequest,
  validateCreateProviderRequest,
  validateUpdateProviderRequest,
} from '../src/validators/ai.validator.ts';

function initInMemoryMigratedDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
  }

  setDB(db);
  return db;
}

function seedKitchenAndUser(db: Database, suffix: string) {
  const userId = crypto.randomUUID();
  const kitchenId = crypto.randomUUID();
  const email = `vision_${suffix}@pantry.app`;

  db.prepare(
    `INSERT INTO users (id, email, email_normalized) VALUES (?, ?, ?)`,
  ).run(userId, email, email);

  db.prepare(
    `INSERT INTO kitchens (id, name, created_by) VALUES (?, ?, ?)`,
  ).run(kitchenId, `Vision Kitchen ${suffix}`, userId);

  return { userId, kitchenId };
}

Deno.test('Migration 0029 adds vision_support with default unknown and CHECK constraint', () => {
  const db = initInMemoryMigratedDB();
  try {
    const { userId, kitchenId } = seedKitchenAndUser(db, 'mig');
    const id = crypto.randomUUID();

    db.prepare(`
      INSERT INTO ai_provider_configs (
        id, kitchen_id, name, provider_type, base_url, model_id, created_by, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      kitchenId,
      'Default Test',
      'openai_compatible',
      'http://localhost:11434/v1',
      'm1',
      userId,
      userId,
    );

    const row = db.prepare(
      `SELECT vision_support FROM ai_provider_configs WHERE id = ?`,
    ).get(id) as { vision_support: string };
    assertEquals(row.vision_support, 'unknown');

    assertThrows(() => {
      db.prepare(
        `UPDATE ai_provider_configs SET vision_support = ? WHERE id = ?`,
      ).run('maybe', id);
    });
  } finally {
    closeDB();
  }
});

Deno.test('isLocalBaseUrl classifies local, private, loopback, docker, and public URLs', () => {
  // Local / private
  assertEquals(isLocalBaseUrl('http://localhost:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://localhost./v1'), true);
  assertEquals(isLocalBaseUrl('http://127.0.0.1:1234/v1'), true);
  assertEquals(isLocalBaseUrl('http://127.255.255.254:8080/v1'), true);
  assertEquals(isLocalBaseUrl('http://[::1]:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://10.0.0.5:8080/v1'), true);
  assertEquals(isLocalBaseUrl('http://172.16.0.1:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://172.31.255.255:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://192.168.1.42:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://ollama.local:11434/v1'), true);
  assertEquals(isLocalBaseUrl('http://host.docker.internal:11434/v1'), true);

  // Public / out-of-range / invalid
  assertEquals(isLocalBaseUrl('https://api.openai.com/v1'), false);
  assertEquals(isLocalBaseUrl('https://api.anthropic.com'), false);
  assertEquals(isLocalBaseUrl('http://172.15.255.255/v1'), false);
  assertEquals(isLocalBaseUrl('http://172.32.0.1/v1'), false);
  assertEquals(isLocalBaseUrl('http://192.169.1.1/v1'), false);
  assertEquals(isLocalBaseUrl('http://127.foo.example.com/v1'), false);
  assertEquals(isLocalBaseUrl('not-a-url'), false);
  assertEquals(isLocalBaseUrl(''), false);
});

Deno.test('detectVisionSupport handles Anthropic, Ollama, LM Studio, and network errors', async () => {
  // Anthropic always yes without calling fetch
  const anthropicFetch: typeof fetch = () => {
    throw new Error('Should not be called for anthropic');
  };
  assertEquals(
    await detectVisionSupport(
      'anthropic',
      'https://api.anthropic.com',
      'claude-3-5-sonnet',
      'sk-ant',
      anthropicFetch,
    ),
    'yes',
  );

  // Ollama vision model
  const ollamaVisionFetch: typeof fetch = (input) => {
    const url = String(input);
    if (url.endsWith('/api/show')) {
      return Promise.resolve(
        new Response(JSON.stringify({ capabilities: ['completion', 'vision'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    return Promise.resolve(new Response('Not found', { status: 404 }));
  };
  assertEquals(
    await detectVisionSupport(
      'openai_compatible',
      'http://localhost:11434/v1',
      'llava:latest',
      undefined,
      ollamaVisionFetch,
    ),
    'yes',
  );

  // Ollama non-vision model
  const ollamaTextFetch: typeof fetch = (input) => {
    const url = String(input);
    if (url.endsWith('/api/show')) {
      return Promise.resolve(
        new Response(JSON.stringify({ capabilities: ['completion'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    return Promise.resolve(new Response('Not found', { status: 404 }));
  };
  assertEquals(
    await detectVisionSupport(
      'openai_compatible',
      'http://localhost:11434/v1',
      'llama3:8b',
      undefined,
      ollamaTextFetch,
    ),
    'no',
  );

  // LM Studio VLM model (Ollama returns 404)
  const lmStudioVlmFetch: typeof fetch = (input) => {
    const url = String(input);
    if (url.endsWith('/api/v0/models')) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ id: 'qwen2-vl-7b', type: 'vlm' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    return Promise.resolve(new Response('Not found', { status: 404 }));
  };
  assertEquals(
    await detectVisionSupport(
      'openai_compatible',
      'http://localhost:1234/v1',
      'qwen2-vl-7b',
      undefined,
      lmStudioVlmFetch,
    ),
    'yes',
  );

  // LM Studio LLM model
  const lmStudioLlmFetch: typeof fetch = (input) => {
    const url = String(input);
    if (url.endsWith('/api/v0/models')) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ id: 'llama-3.1-8b', type: 'llm' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }
    return Promise.resolve(new Response('Not found', { status: 404 }));
  };
  assertEquals(
    await detectVisionSupport(
      'openai_compatible',
      'http://localhost:1234/v1',
      'llama-3.1-8b',
      undefined,
      lmStudioLlmFetch,
    ),
    'no',
  );

  // Network error -> unknown, never throws
  const failingFetch: typeof fetch = () => Promise.reject(new Error('ECONNREFUSED'));
  assertEquals(
    await detectVisionSupport(
      'openai_compatible',
      'http://localhost:9999/v1',
      'some-model',
      undefined,
      failingFetch,
    ),
    'unknown',
  );
});

Deno.test('AI validators validate visionSupport and analyze-item-photo requests', () => {
  // Create provider validator
  const validCreate = validateCreateProviderRequest({
    name: 'Local Vision',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'llava',
    visionSupport: 'yes',
  });
  assertEquals(validCreate.isValid, true);

  const invalidCreate = validateCreateProviderRequest({
    name: 'Local Vision',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'llava',
    visionSupport: 'sometimes',
  });
  assertEquals(invalidCreate.isValid, false);

  // Update provider validator
  assertEquals(validateUpdateProviderRequest({ visionSupport: 'no' }).isValid, true);
  assertEquals(validateUpdateProviderRequest({ visionSupport: 'unknown' }).isValid, true);
  assertEquals(validateUpdateProviderRequest({ visionSupport: 'invalid' }).isValid, false);

  // Analyze item photo validator
  const validMediaId = crypto.randomUUID();
  assertEquals(validateAnalyzeItemPhotoRequest({ mediaId: validMediaId }).isValid, true);
  assertEquals(
    validateAnalyzeItemPhotoRequest({ mediaId: validMediaId, providerId: 'prov-1' }).isValid,
    true,
  );
  assertEquals(validateAnalyzeItemPhotoRequest(null).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest([]).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest({}).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest({ mediaId: '' }).isValid, false);
  assertEquals(validateAnalyzeItemPhotoRequest({ mediaId: 'not-a-uuid' }).isValid, false);
  assertEquals(
    validateAnalyzeItemPhotoRequest({ mediaId: validMediaId, providerId: 123 }).isValid,
    false,
  );
});

Deno.test('AiProviderService persists visionSupport, resolves vision provider, reports capabilities, and marks unsupported', async () => {
  const db = initInMemoryMigratedDB();
  const originalFetch = globalThis.fetch;
  try {
    const { userId, kitchenId } = seedKitchenAndUser(db, 'svc');
    const service = new AiProviderService();

    // Initially no capabilities
    assertEquals(service.getCapabilities(kitchenId), {
      vision: {
        available: false,
        providerId: null,
        providerName: null,
        modelId: null,
        isLocal: null,
      },
    });
    assertEquals(await service.resolveVisionProvider(kitchenId), null);

    // Mock unreachable fetch so auto-detect yields 'unknown'
    globalThis.fetch = () => Promise.reject(new Error('offline'));

    // Create default non-vision provider (explicit 'no')
    const textOnly = await service.createProvider(kitchenId, userId, {
      name: 'Text Only Local',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'llama3:8b',
      isDefault: true,
      visionSupport: 'no',
    });
    assertEquals(textOnly.visionSupport, 'no');
    assertEquals(textOnly.isLocal, true);
    assertEquals(service.getCapabilities(kitchenId).vision.available, false);
    assertEquals(await service.resolveVisionProvider(kitchenId), null);

    // Create non-default Anthropic provider (auto-detected 'yes', non-local)
    const cloudVision = await service.createProvider(kitchenId, userId, {
      name: 'Claude Cloud',
      providerType: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      modelId: 'claude-3-5-sonnet-20241022',
      apiKey: 'sk-ant-test-key',
      isDefault: false,
    });
    assertEquals(cloudVision.visionSupport, 'yes');
    assertEquals(cloudVision.isLocal, false);

    // Fallback resolves to non-default vision provider
    const cap1 = service.getCapabilities(kitchenId);
    assertEquals(cap1, {
      vision: {
        available: true,
        providerId: cloudVision.id,
        providerName: 'Claude Cloud',
        modelId: 'claude-3-5-sonnet-20241022',
        isLocal: false,
      },
    });
    assertEquals('baseUrl' in cap1.vision, false);

    const resolved1 = await service.resolveVisionProvider(kitchenId);
    assertExists(resolved1);
    assertEquals(resolved1.dto.id, cloudVision.id);

    // Create default local vision provider (explicit 'yes') -> preferred over non-default
    const localVision = await service.createProvider(kitchenId, userId, {
      name: 'Local LLaVA',
      providerType: 'openai_compatible',
      baseUrl: 'http://192.168.1.10:11434/v1',
      modelId: 'llava:latest',
      isDefault: true,
      visionSupport: 'yes',
    });
    assertEquals(localVision.visionSupport, 'yes');
    assertEquals(localVision.isLocal, true);

    const cap2 = service.getCapabilities(kitchenId);
    assertEquals(cap2.vision.providerId, localVision.id);
    assertEquals(cap2.vision.isLocal, true);

    // Explicit providerId bypasses default filter
    const explicitResolved = await service.resolveVisionProvider(kitchenId, textOnly.id);
    assertExists(explicitResolved);
    assertEquals(explicitResolved.dto.id, textOnly.id);

    // updateProvider: changing modelId re-runs detection; explicit override wins
    const updatedOverride = await service.updateProvider(textOnly.id, kitchenId, userId, {
      visionSupport: 'yes',
    });
    assertEquals(updatedOverride.visionSupport, 'yes');

    const updatedUnknown = await service.updateProvider(textOnly.id, kitchenId, userId, {
      modelId: 'new-model-requiring-probe',
    });
    assertEquals(updatedUnknown.visionSupport, 'unknown');

    // markVisionUnsupported flips to 'no'
    service.markVisionUnsupported(localVision.id, kitchenId);
    const afterMark = service.getProviderById(localVision.id, kitchenId);
    assertEquals(afterMark?.visionSupport, 'no');

    // Now capabilities fall back to cloudVision (since textOnly is 'yes' and created earlier? Wait: textOnly is 'unknown' now)
    assertEquals(service.getCapabilities(kitchenId).vision.providerId, cloudVision.id);

    // testSavedProvider updates 'unknown' -> 'yes' when Ollama reports vision
    globalThis.fetch = (input) => {
      const url = String(input);
      if (url.endsWith('/api/show')) {
        return Promise.resolve(
          new Response(JSON.stringify({ capabilities: ['vision', 'completion'] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ id: 'new-model-requiring-probe' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    };
    const testRes = await service.testSavedProvider(textOnly.id, kitchenId);
    assertEquals(testRes.reachable, true);
    assertEquals(service.getProviderById(textOnly.id, kitchenId)?.visionSupport, 'yes');
  } finally {
    globalThis.fetch = originalFetch;
    closeDB();
  }
});
