import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals } from '@std/assert';
import app from '../src/app.ts';
import { closeDB, getDB } from '../src/db/client.ts';
import { aiProviderService } from '../src/services/ai-provider.service.ts';
import { digestService } from '../src/services/digest.service.ts';
import { ingredientItemService } from '../src/services/ingredient-item.service.ts';
import { removeKitchenMember } from '../src/services/kitchen.service.ts';
import { shoppingListBackendService } from '../src/services/shopping-list.service.ts';
import { storeService } from '../src/services/store.service.ts';
import { AnthropicAdapter } from '../src/ai/providers/anthropic.adapter.ts';
import { AppError } from '../src/middleware/errorHandler.ts';

async function signup(prefix: string) {
  const unique = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
  const res = await app.request('/api/v1/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `${unique}@pantry.app`,
      username: unique,
      password: 'StrongPassword123!',
      fullName: `Chef ${prefix}`,
    }),
  });
  assertEquals(res.status, 201);
  const json = await res.json();
  return {
    userId: json.data.user.id as string,
    email: json.data.user.email as string,
    kitchenId: json.data.user.primaryKitchenId as string,
    accessToken: json.data.accessToken as string,
  };
}

function ensureUnitsAndLocation() {
  const db = getDB();
  db.prepare(
    `INSERT OR IGNORE INTO units (id, name, short_name, type, to_base_factor) VALUES (101, 'Gram', 'g', 'mass', 1)`,
  ).run();
  db.prepare(
    `INSERT OR IGNORE INTO units (id, name, short_name, type, to_base_factor) VALUES (102, 'Kilogram', 'kg', 'mass', 1000)`,
  ).run();
  db.prepare(
    `INSERT OR IGNORE INTO units (id, name, short_name, type, to_base_factor) VALUES (103, 'Piece', 'pcs', 'count', 1)`,
  ).run();
  db.prepare(
    `INSERT OR IGNORE INTO locations (id, name) VALUES (101, 'Pantry')`,
  ).run();
  return { gramId: 101, kgId: 102, pcsId: 103, locId: 101 };
}

Deno.test('Audit Regressions - requireKitchenRole blocks cross-tenant kitchen access', async () => {
  initMigratedDB();
  try {
    const userA = await signup('krole_a');
    const userB = await signup('krole_b');
    const headersA = {
      Authorization: `Bearer ${userA.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Owner of Kitchen A attempts to read, rename, and delete Kitchen B
    const getRes = await app.request(`/api/v1/kitchens/${userB.kitchenId}`, {
      headers: headersA,
    });
    assertEquals(getRes.status, 403);

    const patchRes = await app.request(`/api/v1/kitchens/${userB.kitchenId}`, {
      method: 'PATCH',
      headers: headersA,
      body: JSON.stringify({ name: 'Hijacked' }),
    });
    assertEquals(patchRes.status, 403);

    const delRes = await app.request(`/api/v1/kitchens/${userB.kitchenId}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assertEquals(delRes.status, 403);

    // Owner of Kitchen A can still read their own kitchen
    const ownRes = await app.request(`/api/v1/kitchens/${userA.kitchenId}`, {
      headers: headersA,
    });
    assertEquals(ownRes.status, 200);
  } finally {
    closeDB();
  }
});

Deno.test('Audit Regressions - cross-kitchen FK IDOR rejected for storeId and ingredientId', async () => {
  initMigratedDB();
  try {
    const userA = await signup('idor_a');
    const userB = await signup('idor_b');

    const storeA = await storeService.create({ name: 'Secret Store A' }, userA.kitchenId);
    let storeErr: unknown = null;
    try {
      await shoppingListBackendService.createItem(
        { name: 'Milk', storeId: storeA.id },
        userB.kitchenId,
        userB.userId,
      );
    } catch (err) {
      storeErr = err;
    }
    assertEquals(storeErr instanceof AppError && storeErr.statusCode === 404, true);

    const db = getDB();
    const ingAId = crypto.randomUUID();
    db.prepare('INSERT INTO ingredients (id, name, kitchen_id) VALUES (?, ?, ?)').run(
      ingAId,
      'Secret Ing A',
      userA.kitchenId,
    );
    const { gramId, locId } = ensureUnitsAndLocation();
    let ingErr: unknown = null;
    try {
      await ingredientItemService.createIngredientItem(
        {
          label: 'Attempt',
          quantity: 1,
          unitId: gramId,
          locationId: locId,
          ingredientId: ingAId,
          purchaseDate: '2026-08-21',
        },
        userB.kitchenId,
        userB.userId,
      );
    } catch (err) {
      ingErr = err;
    }
    assertEquals(ingErr instanceof AppError && ingErr.statusCode === 404, true);
  } finally {
    closeDB();
  }
});

Deno.test('Audit Regressions - createIngredientItem converts compatible units and keeps incompatible units', async () => {
  initMigratedDB();
  try {
    const user = await signup('unitconv');
    const db = getDB();
    const { gramId, kgId, pcsId, locId } = ensureUnitsAndLocation();

    const ingId = crypto.randomUUID();
    db.prepare(
      'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
    ).run(ingId, 'Flour', kgId, user.kitchenId);

    // Compatible: 500 g -> 0.5 kg
    const converted = await ingredientItemService.createIngredientItem(
      {
        label: 'Flour Bag',
        quantity: 500,
        unitId: gramId,
        locationId: locId,
        ingredientId: ingId,
        purchaseDate: '2026-08-21',
      },
      user.kitchenId,
      user.userId,
    );
    assertEquals(converted.unitId, kgId);
    assertEquals(converted.quantity, 0.5);

    // Incompatible: 2 pcs stays 2 pcs (not silently rewritten to 2 kg)
    const incompatible = await ingredientItemService.createIngredientItem(
      {
        label: 'Flour Box',
        quantity: 2,
        unitId: pcsId,
        locationId: locId,
        ingredientId: ingId,
        purchaseDate: '2026-08-21',
      },
      user.kitchenId,
      user.userId,
    );
    assertEquals(incompatible.unitId, pcsId);
    assertEquals(incompatible.quantity, 2);
  } finally {
    closeDB();
  }
});

Deno.test('Audit Regressions - aiProvider.updateProvider accepts apiKey: null', async () => {
  initMigratedDB();
  try {
    const user = await signup('aikey_null');
    const created = await aiProviderService.createProvider(user.kitchenId, user.userId, {
      name: 'Cloud Provider',
      providerType: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test-secret-123456',
    });
    assertEquals(created.hasApiKey, true);

    const updated = await aiProviderService.updateProvider(
      created.id,
      user.kitchenId,
      user.userId,
      { apiKey: null },
    );
    assertEquals(updated.hasApiKey, false);
  } finally {
    closeDB();
  }
});

Deno.test('Audit Regressions - AnthropicAdapter merges consecutive tool + user turns', async () => {
  const originalFetch = globalThis.fetch;
  let sentBody: { messages?: Array<{ role: string; content: unknown }> } | null = null;

  globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) => {
    sentBody = JSON.parse(String(init?.body ?? '{}'));
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          ),
        );
        controller.close();
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  }) as typeof fetch;

  try {
    const adapter = new AnthropicAdapter();
    for await (
      const _evt of adapter.streamChat({
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'sk-ant-test',
        modelId: 'claude-3-5-sonnet-latest',
        temperature: 0.2,
        messages: [
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'toolu_1', name: 'delete_ingredient_item', arguments: { id: '1' } }],
          },
          { role: 'tool', toolCallId: 'toolu_1', content: '{"denied":true}' },
          { role: 'user', content: 'Okay, never mind.' },
        ],
        tools: [],
      })
    ) {
      // drain
    }

    assertEquals(sentBody!.messages!.length, 2);
    assertEquals(sentBody!.messages![0].role, 'assistant');
    assertEquals(sentBody!.messages![1].role, 'user');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('Audit Regressions - digest runDueDigests excludes removed kitchen members', async () => {
  initMigratedDB();
  try {
    const owner = await signup('dig_owner');
    const member = await signup('dig_member');

    const db = getDB();
    db.prepare(
      `INSERT INTO kitchen_memberships (kitchen_id, user_id, role, status) VALUES (?, ?, 'editor', 'active')`,
    ).run(owner.kitchenId, member.userId);

    digestService.updatePreferences(member.userId, owner.kitchenId, {
      digestEnabled: true,
      digestFrequency: 'daily',
      digestHour: 8,
    });

    removeKitchenMember(owner.kitchenId, member.userId);

    const sent: string[] = [];
    const now = new Date('2026-08-21T08:00:00.000Z');
    await digestService.runDueDigests(now, (msg) => {
      sent.push(msg.to);
    });

    assertEquals(sent.includes(member.email), false);
  } finally {
    closeDB();
  }
});
