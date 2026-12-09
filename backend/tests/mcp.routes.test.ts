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
    assertFalse(toolNames.includes('delete_ingredient_item'));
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

    // 5f. MCP resources/list & resources/read (pantry://kitchen/summary)
    const resListRes = await app.request('/api/v1/mcp', {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'resources/list' }),
    });
    assertEquals(resListRes.status, 200);
    const resListBody = await resListRes.json();
    const uris = (resListBody.result.resources as Array<{ uri: string }>).map((r) => r.uri);
    assertEquals(uris.includes('pantry://kitchen/summary'), true);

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
    };
    assertEquals(summaryData.kitchenId, primaryKitchenId);
    assertEquals(summaryData.activeShoppingListCount, 1);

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
