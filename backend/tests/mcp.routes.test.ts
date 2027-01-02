import { initMigratedDB } from './helpers/test-db-path.ts';
import { assertEquals, assertExists, assertFalse, assertStringIncludes } from '@std/assert';
import app from '../src/app.ts';
import { closeDB } from '../src/db/client.ts';

function seedLocationsAndUnits(db: ReturnType<typeof initMigratedDB>) {
  if (!db.prepare(`SELECT id FROM locations WHERE name = 'Fridge'`).get()) {
    db.prepare(`INSERT INTO locations (name) VALUES (?)`).run('Fridge');
  }
  if (!db.prepare(`SELECT id FROM locations WHERE name = 'Pantry'`).get()) {
    db.prepare(`INSERT INTO locations (name) VALUES (?)`).run('Pantry');
  }
  if (!db.prepare(`SELECT id FROM units WHERE short_name = 'g'`).get()) {
    db.prepare(
      `INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`,
    ).run('Gram', 'g', 'weight', 1);
  }
  if (!db.prepare(`SELECT id FROM units WHERE short_name = 'pcs'`).get()) {
    db.prepare(
      `INSERT INTO units (name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?)`,
    ).run('Piece', 'pcs', 'count', 1);
  }
}

Deno.test('MCP & API Token Routes - PAT lifecycle, scoping, JSON-RPC 2.0, and revocation', async () => {
  const db = initMigratedDB();
  db.exec('DELETE FROM auth_rate_limits;');
  try {
    seedLocationsAndUnits(db);

    const suffix = Date.now();
    const email = `mcp_owner_${suffix}@pantry.app`;
    const password = 'SecurePassword123!';

    // 1. Signup user (creates primary kitchen & owner membership)
    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName: 'MCP Owner' }),
    });
    assertEquals(signupRes.status, 201);
    const signupData = await signupRes.json();
    const jwtToken = signupData.data.accessToken as string;
    const primaryKitchenId = signupData.data.user.primaryKitchenId as string;
    assertExists(primaryKitchenId);

    // Create a second kitchen to verify X-Kitchen-Id mismatch rejection
    const otherKitchenRes = await app.request('/api/v1/kitchens', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwtToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Other Kitchen' }),
    });
    assertEquals(otherKitchenRes.status, 201);
    const otherKitchenId = (await otherKitchenRes.json()).data.id as string;

    // 2. Mint a PAT via POST /api/v1/tokens
    const createPatRes = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwtToken}`,
        'X-Kitchen-Id': primaryKitchenId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Hermes Agent', scope: 'read_write' }),
    });
    assertEquals(createPatRes.status, 201);
    const createPatBody = await createPatRes.json();
    const rawToken = createPatBody.data.rawToken as string;
    const tokenId = createPatBody.data.token.id as string;
    assertEquals(rawToken.startsWith('pnt_'), true);
    assertEquals(createPatBody.data.token.scope, 'read_write');
    assertEquals(createPatBody.data.token.kitchenId, primaryKitchenId);

    // 3. PAT cannot mint another PAT via POST /api/v1/tokens (403)
    const patMintRes = await app.request('/api/v1/tokens', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rawToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Nested Token', scope: 'read' }),
    });
    assertEquals(patMintRes.status, 403);

    // 4. PAT rejects mismatched X-Kitchen-Id header (403)
    const mismatchRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rawToken}`,
        'X-Kitchen-Id': otherKitchenId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assertEquals(mismatchRes.status, 403);

    const mcpHeaders = {
      Authorization: `Bearer ${rawToken}`,
      'Content-Type': 'application/json',
    };

    // 5a. MCP initialize
    const initRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assertEquals(initRes.status, 200);
    const initBody = await initRes.json();
    assertEquals(initBody.jsonrpc, '2.0');
    assertEquals(initBody.id, 1);
    assertEquals(initBody.result.protocolVersion, '2025-03-26');
    assertEquals(initBody.result.serverInfo.name, 'pantry-mcp');
    assertExists(initBody.result.capabilities.prompts);
    assertEquals(initBody.result.capabilities.prompts.listChanged, false);

    // 5b. MCP tools/list matches token scope (read_write excludes destructive tools)
    const listToolsRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    assertEquals(listToolsRes.status, 200);
    const listToolsBody = await listToolsRes.json();
    const tools = listToolsBody.result.tools as Array<{
      name: string;
      annotations: { readOnlyHint: boolean; destructiveHint: boolean };
    }>;
    const toolNames = tools.map((t) => t.name);
    assertEquals(toolNames.includes('list_locations_and_units'), true);
    assertEquals(toolNames.includes('add_shopping_list_items'), true);
    assertEquals(toolNames.includes('list_restaurants'), true);
    assertEquals(toolNames.includes('cook_recipe'), true);
    assertEquals(toolNames.includes('get_low_stock_ingredients'), true);
    assertEquals(toolNames.includes('get_meal_plan_shopping_diff'), true);
    assertEquals(toolNames.includes('get_kitchen_digest'), true);
    assertFalse(toolNames.includes('delete_ingredient_item'));
    assertFalse(toolNames.includes('archive_or_delete_restaurant'));
    assertFalse(toolNames.includes('delete_ingredient_category'));
    assertFalse(toolNames.includes('bulk_delete_shopping_list_items'));
    assertEquals(tools.every((t) => !t.annotations.destructiveHint), true);

    // 5c. MCP tools/call: list_locations_and_units
    const locCallRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_locations_and_units', arguments: {} },
      }),
    });
    assertEquals(locCallRes.status, 200);
    const locCallBody = await locCallRes.json();
    assertEquals(locCallBody.result.isError, false);
    const locPayload = JSON.parse(locCallBody.result.content[0].text) as {
      locations: Array<{ name: string }>;
      units: Array<{ shortName: string }>;
    };
    assertEquals(locPayload.locations.some((l) => l.name === 'Fridge'), true);
    assertEquals(locPayload.units.some((u) => u.shortName === 'g'), true);

    // 5d. MCP tools/call: add_shopping_list_items
    const shopCallRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'add_shopping_list_items',
          arguments: {
            items: [{ name: 'Oat Milk', quantity: 2, unit: 'L' }],
          },
        },
      }),
    });
    assertEquals(shopCallRes.status, 200);
    const shopCallBody = await shopCallRes.json();
    assertEquals(shopCallBody.result.isError, false);
    const shopPayload = JSON.parse(shopCallBody.result.content[0].text) as { addedCount: number };
    assertEquals(shopPayload.addedCount, 1);

    // 5e. MCP tools/call: rejects destructive tool when token scope is read_write
    const destructiveCallRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'delete_ingredient_item',
          arguments: { id: '00000000-0000-4000-8000-000000000001' },
        },
      }),
    });
    assertEquals(destructiveCallRes.status, 200);
    const destructiveCallBody = await destructiveCallRes.json();
    assertEquals(destructiveCallBody.result.isError, true);
    assertStringIncludes(destructiveCallBody.result.content[0].text, 'read_write_destructive');

    // 5f. MCP resources/list & resources/read (all 8 resources)
    const resListRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'resources/list' }),
    });
    assertEquals(resListRes.status, 200);
    const resListBody = await resListRes.json();
    const uris = (resListBody.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    const expectedUris = [
      'pantry://kitchen/summary',
      'pantry://inventory/expiring',
      'pantry://inventory/low-stock',
      'pantry://recipes/cookable',
      'pantry://meal-plan/this-week',
      'pantry://shopping-list/active',
      'pantry://dining/summary',
      'pantry://kitchen/digest',
    ];
    assertEquals(uris.length, expectedUris.length);
    for (const expectedUri of expectedUris) {
      assertEquals(uris.includes(expectedUri), true, `Missing resource URI: ${expectedUri}`);
    }

    const resReadRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'resources/read',
        params: { uri: 'pantry://kitchen/summary' },
      }),
    });
    assertEquals(resReadRes.status, 200);
    const resReadBody = await resReadRes.json();
    assertEquals(resReadBody.result.contents[0].uri, 'pantry://kitchen/summary');
    assertEquals(resReadBody.result.contents[0].mimeType, 'application/json');
    const summaryData = JSON.parse(resReadBody.result.contents[0].text) as {
      kitchenId: string;
      activeShoppingListCount: number;
      lowStockCount: number;
      restaurantsCount: number;
      monthlyDiningSpendCents: number;
      monthlyDiningOrderCount: number;
      expiringSubscriptionsCount: number;
    };
    assertEquals(summaryData.kitchenId, primaryKitchenId);
    assertEquals(summaryData.activeShoppingListCount, 1);
    assertEquals(summaryData.lowStockCount, 0);
    assertEquals(summaryData.restaurantsCount, 0);
    assertEquals(summaryData.monthlyDiningSpendCents, 0);
    assertEquals(summaryData.monthlyDiningOrderCount, 0);
    assertEquals(summaryData.expiringSubscriptionsCount, 0);

    // Verify new resources read cleanly
    const lowStockRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 71,
        method: 'resources/read',
        params: { uri: 'pantry://inventory/low-stock' },
      }),
    });
    assertEquals(lowStockRes.status, 200);
    const lowStockPayload = JSON.parse((await lowStockRes.json()).result.contents[0].text) as {
      count: number;
      lowStockIngredients: unknown[];
    };
    assertEquals(lowStockPayload.count, 0);
    assertEquals(Array.isArray(lowStockPayload.lowStockIngredients), true);

    const weekPlanRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 72,
        method: 'resources/read',
        params: { uri: 'pantry://meal-plan/this-week' },
      }),
    });
    assertEquals(weekPlanRes.status, 200);
    const weekPlanPayload = JSON.parse((await weekPlanRes.json()).result.contents[0].text) as {
      startDate: string;
      endDate: string;
      count: number;
      mealPlans: unknown[];
    };
    assertExists(weekPlanPayload.startDate);
    assertExists(weekPlanPayload.endDate);
    assertEquals(weekPlanPayload.count, 0);
    assertEquals(Array.isArray(weekPlanPayload.mealPlans), true);

    const diningSummaryRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 73,
        method: 'resources/read',
        params: { uri: 'pantry://dining/summary' },
      }),
    });
    assertEquals(diningSummaryRes.status, 200);
    const diningSummaryPayload = JSON.parse(
      (await diningSummaryRes.json()).result.contents[0].text,
    ) as {
      month: string;
      monthlyDiningSpendCents: number;
      monthlyDiningOrderCount: number;
      restaurantsCount: number;
      restaurants: unknown[];
      deliveryProviders: unknown[];
      subscriptionAlerts: unknown[];
    };
    assertExists(diningSummaryPayload.month);
    assertEquals(diningSummaryPayload.monthlyDiningSpendCents, 0);
    assertEquals(diningSummaryPayload.monthlyDiningOrderCount, 0);
    assertEquals(diningSummaryPayload.restaurantsCount, 0);
    assertEquals(Array.isArray(diningSummaryPayload.restaurants), true);
    assertEquals(Array.isArray(diningSummaryPayload.deliveryProviders), true);
    assertEquals(Array.isArray(diningSummaryPayload.subscriptionAlerts), true);

    const digestRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 74,
        method: 'resources/read',
        params: { uri: 'pantry://kitchen/digest' },
      }),
    });
    assertEquals(digestRes.status, 200);
    const digestPayload = JSON.parse((await digestRes.json()).result.contents[0].text) as {
      kitchenId: string;
      expiringItems: unknown[];
      tonightMeals: unknown[];
    };
    assertEquals(digestPayload.kitchenId, primaryKitchenId);
    assertEquals(Array.isArray(digestPayload.expiringItems), true);
    assertEquals(Array.isArray(digestPayload.tonightMeals), true);

    // 5g. MCP prompts/list & prompts/get
    const promptsListRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 75, method: 'prompts/list' }),
    });
    assertEquals(promptsListRes.status, 200);
    const promptsListBody = await promptsListRes.json();
    const promptNames = (promptsListBody.result.prompts as Array<{ name: string }>).map(
      (p) => p.name,
    );
    assertEquals(promptNames.length, 3);
    assertEquals(promptNames.includes('plan-week-from-expiring-stock'), true);
    assertEquals(promptNames.includes('what-can-i-cook-tonight'), true);
    assertEquals(promptNames.includes('prep-grocery-run'), true);

    const promptGetRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 76,
        method: 'prompts/get',
        params: {
          name: 'plan-week-from-expiring-stock',
          arguments: { days: '5' },
        },
      }),
    });
    assertEquals(promptGetRes.status, 200);
    const promptGetBody = await promptGetRes.json();
    assertExists(promptGetBody.result.description);
    assertEquals(promptGetBody.result.messages.length, 1);
    assertEquals(promptGetBody.result.messages[0].role, 'user');
    assertEquals(promptGetBody.result.messages[0].content.type, 'text');
    assertStringIncludes(promptGetBody.result.messages[0].content.text, '5 day(s)');

    const unknownPromptRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'prompts/get',
        params: { name: 'does-not-exist' },
      }),
    });
    assertEquals(unknownPromptRes.status, 200);
    const unknownPromptBody = await unknownPromptRes.json();
    assertEquals(unknownPromptBody.error.code, -32602);

    // 6. Revoke token -> subsequent /api/v1/mcp returns 401
    const revokeRes = await app.request(`/api/v1/tokens/${tokenId}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${jwtToken}`,
        'X-Kitchen-Id': primaryKitchenId,
      },
    });
    assertEquals(revokeRes.status, 200);

    const afterRevokeRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'ping' }),
    });
    assertEquals(afterRevokeRes.status, 401);
  } finally {
    closeDB();
  }
});
