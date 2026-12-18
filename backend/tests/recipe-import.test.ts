import { assert, assertEquals, assertRejects } from '@std/assert';
import { Database } from '@db/sqlite';
import { join } from '@std/path';
import { setDB } from '../src/db/client.ts';
import { AppError } from '../src/middleware/errorHandler.ts';
import { mediaService } from '../src/services/media.service.ts';
import {
  extractJsonLdRecipe,
  parseIngredientLine,
  recipeImportService,
  validateImportRecipeRequest,
} from '../src/services/recipe-import.service.ts';

function createTestDB(): Database {
  const db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE kitchens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );

    CREATE TABLE units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      type TEXT NOT NULL,
      to_base_factor REAL NOT NULL
    );

    CREATE TABLE ingredients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ingredient_group_id INTEGER,
      default_unit_id INTEGER REFERENCES units(id),
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE
    );

    CREATE TABLE media_assets (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      created_by TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE ai_provider_configs (
      id TEXT PRIMARY KEY,
      kitchen_id TEXT NOT NULL REFERENCES kitchens(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      model_id TEXT NOT NULL,
      api_key_encrypted TEXT,
      api_key_hint TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      temperature REAL DEFAULT 0.3,
      max_tokens INTEGER,
      created_by TEXT,
      updated_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-a', 'Kitchen A');
  db.prepare('INSERT INTO kitchens (id, name) VALUES (?, ?)').run('kitchen-b', 'Kitchen B');

  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(1, 'gram', 'g', 'weight', 1);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(2, 'tablespoon', 'tbsp', 'volume', 15);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(3, 'cup', 'cup', 'volume', 240);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(4, 'teaspoon', 'tsp', 'volume', 5);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(5, 'piece', 'pc', 'count', 1);
  db.prepare(
    'INSERT INTO units (id, name, short_name, type, to_base_factor) VALUES (?, ?, ?, ?, ?)',
  ).run(6, 'clove', 'clv', 'count', 1);

  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run('ing-a-olive-oil', 'Olive Oil', 2, 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run('ing-a-garlic', 'Garlic', 6, 'kitchen-a');
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run('ing-a-flour', 'All-Purpose Flour', 1, 'kitchen-a');

  // Kitchen B has a distinct ingredient catalog
  db.prepare(
    'INSERT INTO ingredients (id, name, default_unit_id, kitchen_id) VALUES (?, ?, ?, ?)',
  ).run('ing-b-truffle', 'Truffle Oil', 2, 'kitchen-b');

  return db;
}

Deno.test('extractJsonLdRecipe - handles plain object, @type array, ISO durations, and string steps', () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": ["Recipe", "CreativeWork"],
            "name": "Garlic &amp; Herb Pasta",
            "description": "Quick weeknight pasta.",
            "recipeYield": "4 servings",
            "prepTime": "PT15M",
            "cookTime": "PT1H30M",
            "recipeIngredient": [
              "1 1/2 tbsp olive oil",
              "3 cloves garlic, minced",
              "200 g truffle pasta"
            ],
            "recipeInstructions": [
              "Boil salted water.",
              "Saute garlic in olive oil."
            ]
          }
        </script>
      </head>
      <body><h1>Garlic Pasta</h1></body>
    </html>
  `;

  const parsed = extractJsonLdRecipe(html);
  assert(parsed !== null);
  assertEquals(parsed.name, 'Garlic & Herb Pasta');
  assertEquals(parsed.description, 'Quick weeknight pasta.');
  assertEquals(parsed.servings, 4);
  assertEquals(parsed.prepTimeMinutes, 15);
  assertEquals(parsed.cookTimeMinutes, 90);
  assertEquals(parsed.ingredients, [
    '1 1/2 tbsp olive oil',
    '3 cloves garlic, minced',
    '200 g truffle pasta',
  ]);
  assertEquals(parsed.steps, ['Boil salted water.', 'Saute garlic in olive oil.']);
});

Deno.test('extractJsonLdRecipe - handles @graph with HowToStep and HowToSection instructions', () => {
  const html = `
    <html>
      <head>
        <script type="application/ld+json">{"@type": "Organization", "name": "Blog"}</script>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "WebPage", "name": "Page" },
              {
                "@type": "Recipe",
                "name": "Layered Lasagna",
                "recipeYield": ["6-8 servings", "6"],
                "prepTime": "P0DT0H45M",
                "cookTime": "PT1H",
                "recipeIngredient": ["2 cups all-purpose flour"],
                "recipeInstructions": [
                  {
                    "@type": "HowToSection",
                    "name": "Sauce",
                    "itemListElement": [
                      { "@type": "HowToStep", "text": "Simmer tomatoes for 20 minutes." },
                      { "@type": "HowToStep", "name": "Season sauce." }
                    ]
                  },
                  { "@type": "HowToStep", "text": "Bake at 190C until bubbling." }
                ]
              }
            ]
          }
        </script>
      </head>
    </html>
  `;

  const parsed = extractJsonLdRecipe(html);
  assert(parsed !== null);
  assertEquals(parsed.name, 'Layered Lasagna');
  assertEquals(parsed.servings, 6);
  assertEquals(parsed.prepTimeMinutes, 45);
  assertEquals(parsed.cookTimeMinutes, 60);
  assertEquals(parsed.steps, [
    'Simmer tomatoes for 20 minutes.',
    'Season sauce.',
    'Bake at 190C until bubbling.',
  ]);
});

Deno.test('parseIngredientLine - parses mixed fractions, decimals, integers, optional units, and bare items', () => {
  assertEquals(parseIngredientLine('1 1/2 tbsp olive oil'), {
    rawText: '1 1/2 tbsp olive oil',
    quantity: 1.5,
    unitToken: 'tbsp',
    ingredientName: 'olive oil',
  });

  assertEquals(parseIngredientLine('0.5 g saffron'), {
    rawText: '0.5 g saffron',
    quantity: 0.5,
    unitToken: 'g',
    ingredientName: 'saffron',
  });

  assertEquals(parseIngredientLine('2 cups all-purpose flour'), {
    rawText: '2 cups all-purpose flour',
    quantity: 2,
    unitToken: 'cups',
    ingredientName: 'all-purpose flour',
  });

  assertEquals(parseIngredientLine('½ tsp. vanilla extract'), {
    rawText: '½ tsp. vanilla extract',
    quantity: 0.5,
    unitToken: 'tsp',
    ingredientName: 'vanilla extract',
  });

  assertEquals(parseIngredientLine('3 large eggs'), {
    rawText: '3 large eggs',
    quantity: 3,
    unitToken: null,
    ingredientName: 'large eggs',
  });

  assertEquals(parseIngredientLine('salt and black pepper to taste'), {
    rawText: 'salt and black pepper to taste',
    quantity: null,
    unitToken: null,
    ingredientName: 'salt and black pepper to taste',
  });
});

Deno.test('importFromUrl - SSRF guard blocks localhost, private IPs, metadata IPs, and non-http schemes', async () => {
  const db = createTestDB();
  setDB(db);

  const blockedUrls = [
    'http://localhost:8000/secret',
    'http://127.0.0.1/admin',
    'http://127.0.1.1:3000/',
    'http://[::1]/',
    'http://10.0.0.5/internal',
    'http://172.16.0.1/panel',
    'http://172.31.255.254/',
    'http://192.168.1.100/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:192.168.1.1]/',
    'file:///etc/passwd',
    'ftp://example.com/recipe.txt',
  ];

  let fetchCalled = false;
  const neverFetch: typeof fetch = () => {
    fetchCalled = true;
    return Promise.resolve(new Response('should not happen'));
  };

  for (const badUrl of blockedUrls) {
    const err = await assertRejects(
      () => recipeImportService.importFromUrl(badUrl, 'kitchen-a', { fetchFn: neverFetch }),
      AppError,
    );
    assertEquals(err.statusCode, 400, `Expected 400 for ${badUrl}`);
  }
  assertEquals(fetchCalled, false);
});

Deno.test('importFromUrl - extracts JSON-LD without calling AI and enriches kitchen-scoped ingredients & units', async () => {
  const db = createTestDB();
  setDB(db);

  const html = `
    <html><head>
      <script type="application/ld+json">
        {
          "@type": "Recipe",
          "name": "Simple Garlic Oil",
          "description": "Infused oil",
          "recipeYield": "2",
          "prepTime": "PT5M",
          "cookTime": "PT10M",
          "recipeIngredient": [
            "1 1/2 tbsp olive oil",
            "3 cloves garlic, minced",
            "1 tbsp truffle oil"
          ],
          "recipeInstructions": ["Warm oil gently.", "Add garlic."]
        }
      </script>
    </head></html>
  `;

  let aiCalled = false;
  const draft = await recipeImportService.importFromUrl(
    'https://recipes.example.com/garlic-oil?ref=home',
    'kitchen-a',
    {
      fetchFn: () => Promise.resolve(new Response(html, { status: 200 })),
      aiRunner: () => {
        aiCalled = true;
        return Promise.resolve({ name: 'Should not run', ingredients: [], steps: [] });
      },
    },
  );

  assertEquals(aiCalled, false);
  assertEquals(draft.extractionMethod, 'json_ld');
  assertEquals(draft.sourceUrl, 'https://recipes.example.com/garlic-oil?ref=home');
  assertEquals(draft.name, 'Simple Garlic Oil');
  assertEquals(draft.servings, 2);
  assertEquals(draft.prepTimeMinutes, 5);
  assertEquals(draft.cookTimeMinutes, 10);
  assertEquals(draft.steps, ['Warm oil gently.', 'Add garlic.']);
  assertEquals(draft.ingredients.length, 3);

  // Matched in Kitchen A
  assertEquals(draft.ingredients[0].ingredientId, 'ing-a-olive-oil');
  assertEquals(draft.ingredients[0].ingredientName, 'Olive Oil');
  assertEquals(draft.ingredients[0].quantity, 1.5);
  assertEquals(draft.ingredients[0].unitId, 2);
  assert(draft.ingredients[0].matchConfidence >= 0.72);
  assertEquals(draft.ingredients[0].suggestedNewIngredientName, null);

  assertEquals(draft.ingredients[1].ingredientId, 'ing-a-garlic');
  assertEquals(draft.ingredients[1].quantity, 3);
  assertEquals(draft.ingredients[1].unitId, 6);

  // "Truffle Oil" is ONLY in Kitchen B -> must NOT leak across tenants!
  assertEquals(draft.ingredients[2].ingredientId, null);
  assertEquals(draft.ingredients[2].suggestedNewIngredientName, 'truffle oil');
  assertEquals(draft.ingredients[2].unitId, 2);
});

Deno.test('importFromUrl - strips scripts/styles (12k cap) and falls back to AI, throwing 400 when unconfigured', async () => {
  const db = createTestDB();
  setDB(db);

  const bigBody = 'Stir continuously. '.repeat(1200); // > 12k chars
  const html = `
    <html>
      <head>
        <style>.hidden { display: none; }</style>
        <script>window.__SECRET__ = "do_not_include";</script>
      </head>
      <body>
        <h1>Rustic Bread</h1>
        <p>2 cups all-purpose flour</p>
        <p>${bigBody}</p>
      </body>
    </html>
  `;

  // Without AI provider configured and no mocked aiRunner -> AppError(400)
  const err = await assertRejects(
    () =>
      recipeImportService.importFromUrl('https://recipes.example.com/bread', 'kitchen-a', {
        fetchFn: () => Promise.resolve(new Response(html, { status: 200 })),
      }),
    AppError,
  );
  assertEquals(err.statusCode, 400);

  // With mocked aiRunner
  let capturedText = '';
  const draft = await recipeImportService.importFromUrl(
    'https://recipes.example.com/bread',
    'kitchen-a',
    {
      fetchFn: () => Promise.resolve(new Response(html, { status: 200 })),
      aiRunner: ({ pageText }) => {
        capturedText = pageText ?? '';
        return Promise.resolve({
          name: 'Rustic Bread',
          description: 'Crusty loaf',
          servings: 6,
          prepTimeMinutes: 20,
          cookTimeMinutes: 40,
          difficulty: 'Medium',
          ingredients: ['2 cups all-purpose flour', '1 tsp sea salt'],
          steps: ['Mix dough.', 'Bake until golden.'],
        });
      },
    },
  );

  assert(capturedText.length <= 12_000);
  assert(!capturedText.includes('do_not_include'));
  assert(!capturedText.includes('.hidden'));
  assertEquals(draft.extractionMethod, 'ai_url');
  assertEquals(draft.difficulty, 'Medium');
  assertEquals(draft.ingredients[0].ingredientId, 'ing-a-flour');
  assertEquals(draft.ingredients[0].unitId, 3);
  assertEquals(draft.ingredients[1].ingredientId, null);
  assertEquals(draft.ingredients[1].suggestedNewIngredientName, 'sea salt');
  assertEquals(draft.ingredients[1].unitId, 4);
});

Deno.test('importFromUrl - enforces 1.5 MB HTML cap and blocks redirect to private IP', async () => {
  const db = createTestDB();
  setDB(db);

  const oversized = 'a'.repeat(1_600_000);
  const sizeErr = await assertRejects(
    () =>
      recipeImportService.importFromUrl('https://recipes.example.com/huge', 'kitchen-a', {
        fetchFn: () => Promise.resolve(new Response(oversized, { status: 200 })),
      }),
    AppError,
  );
  assertEquals(sizeErr.statusCode, 400);

  const redirectErr = await assertRejects(
    () =>
      recipeImportService.importFromUrl('https://recipes.example.com/redir', 'kitchen-a', {
        fetchFn: () =>
          Promise.resolve(
            new Response(null, {
              status: 302,
              headers: { Location: 'http://127.0.0.1/internal' },
            }),
          ),
      }),
    AppError,
  );
  assertEquals(redirectErr.statusCode, 400);
});

Deno.test('importFromPhoto - extracts recipe with mocked aiRunner and enforces kitchen tenancy', async () => {
  const db = createTestDB();
  setDB(db);

  const tempDir = await Deno.makeTempDir();
  mediaService.setUploadsDir(tempDir);

  try {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const file = new File([jpegBytes], 'cookbook-page.jpg', { type: 'image/jpeg' });
    const uploaded = await mediaService.uploadMedia(file, 'kitchen-a', 'user-a');

    // Kitchen B cannot import Kitchen A's media asset
    const crossTenantErr = await assertRejects(
      () =>
        recipeImportService.importFromPhoto(uploaded.id, 'kitchen-b', {
          aiRunner: () => Promise.resolve({ name: 'Should not run', ingredients: [], steps: [] }),
        }),
      AppError,
    );
    assertEquals(crossTenantErr.statusCode, 404);

    // Kitchen A succeeds
    let seenMime = '';
    const draft = await recipeImportService.importFromPhoto(uploaded.id, 'kitchen-a', {
      aiRunner: ({ media }) => {
        seenMime = media?.mimeType ?? '';
        return Promise.resolve(
          '```json\n' +
            JSON.stringify({
              name: 'Cookbook Skillet',
              description: 'From grandmother cookbook',
              servings: 4,
              prepTimeMinutes: 10,
              cookTimeMinutes: 25,
              difficulty: 'Easy',
              ingredients: ['2 tbsp olive oil', '1 cup smoked paprika'],
              steps: ['Heat skillet.', 'Cook until fragrant.'],
            }) +
            '\n```',
        );
      },
    });

    assertEquals(seenMime, 'image/jpeg');
    assertEquals(draft.extractionMethod, 'ai_photo');
    assertEquals(draft.photoId, uploaded.id);
    assertEquals(draft.name, 'Cookbook Skillet');
    assertEquals(draft.difficulty, 'Easy');
    assertEquals(draft.ingredients[0].ingredientId, 'ing-a-olive-oil');
    assertEquals(draft.ingredients[0].unitId, 2);
    assertEquals(draft.ingredients[1].ingredientId, null);
    assertEquals(draft.ingredients[1].suggestedNewIngredientName, 'smoked paprika');
    assertEquals(draft.steps, ['Heat skillet.', 'Cook until fragrant.']);
  } finally {
    mediaService.setUploadsDir(null);
    await Deno.remove(join(tempDir), { recursive: true });
  }
});

Deno.test('extractJsonLdRecipe - skips malformed blocks and finds Recipe in top-level array', () => {
  const html = `
    <script type="application/ld+json">{ bad json !!!</script>
    <script type='application/ld+json; charset=utf-8'>
      //<![CDATA[
      [
        { "@type": "BreadcrumbList" },
        {
          "@type": "https://schema.org/Recipe",
          "name": "Array Soup",
          "recipeYield": 4,
          "prepTime": "PT20M",
          "recipeIngredient": ["1 cup water"],
          "recipeInstructions": "Boil water.\\nServe hot."
        }
      ]
      //]]>
    </script>
  `;

  const parsed = extractJsonLdRecipe(html);
  assert(parsed !== null);
  assertEquals(parsed.name, 'Array Soup');
  assertEquals(parsed.servings, 4);
  assertEquals(parsed.prepTimeMinutes, 20);
  assertEquals(parsed.cookTimeMinutes, null);
  assertEquals(parsed.steps, ['Boil water.', 'Serve hot.']);
});

Deno.test('importFromPhoto - throws 400 when no AI provider is configured and supports OpenAI/Anthropic vision endpoints', async () => {
  const db = createTestDB();
  setDB(db);
  const originalFetch = globalThis.fetch;
  const tempDir = await Deno.makeTempDir();
  mediaService.setUploadsDir(tempDir);

  try {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const file = new File([pngBytes], 'recipe.png', { type: 'image/png' });
    const uploaded = await mediaService.uploadMedia(file, 'kitchen-a', 'user-a');

    // No AI provider configured -> AppError(400)
    const err = await assertRejects(
      () => recipeImportService.importFromPhoto(uploaded.id, 'kitchen-a'),
      AppError,
    );
    assertEquals(err.statusCode, 400);

    // Seed OpenAI-compatible provider (no API key)
    db.prepare(`
      INSERT INTO ai_provider_configs (id, kitchen_id, name, provider_type, base_url, model_id, is_default)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'prov-openai',
      'kitchen-a',
      'Vision Local',
      'openai_compatible',
      'http://localhost:11434/v1',
      'llava',
      1,
    );

    let capturedBody = '';
    globalThis.fetch = (_input, init) => {
      capturedBody = String(init?.body ?? '');
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    name: 'Vision Soup',
                    description: '',
                    servings: 2,
                    prepTimeMinutes: 5,
                    cookTimeMinutes: 15,
                    difficulty: 'Easy',
                    ingredients: ['1 cup olive oil'],
                    steps: ['Simmer'],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    };

    const openaiDraft = await recipeImportService.importFromPhoto(uploaded.id, 'kitchen-a');
    assertEquals(openaiDraft.name, 'Vision Soup');
    assertEquals(openaiDraft.extractionMethod, 'ai_photo');
    assert(capturedBody.includes('data:image/png;base64,'));

    // Seed Anthropic provider
    db.prepare(`
      INSERT INTO ai_provider_configs (id, kitchen_id, name, provider_type, base_url, model_id, is_default)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'prov-anthropic',
      'kitchen-a',
      'Claude Vision',
      'anthropic',
      'https://api.anthropic.com/v1',
      'claude-sonnet-4-20250514',
      0,
    );

    globalThis.fetch = (_input, init) => {
      capturedBody = String(init?.body ?? '');
      return Promise.resolve(
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  name: 'Claude Tart',
                  description: 'Sweet tart',
                  servings: 8,
                  prepTimeMinutes: 30,
                  cookTimeMinutes: 45,
                  difficulty: 'Hard',
                  ingredients: ['2 cups all-purpose flour'],
                  steps: ['Bake crust.'],
                }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    };

    const anthropicDraft = await recipeImportService.importFromPhoto(uploaded.id, 'kitchen-a', {
      providerId: 'prov-anthropic',
    });
    assertEquals(anthropicDraft.name, 'Claude Tart');
    assertEquals(anthropicDraft.difficulty, 'Hard');
    assert(capturedBody.includes('"media_type":"image/png"'));
  } finally {
    globalThis.fetch = originalFetch;
    mediaService.setUploadsDir(null);
    await Deno.remove(join(tempDir), { recursive: true });
  }
});

Deno.test('validateImportRecipeRequest - validates mode and required fields', () => {
  assertEquals(validateImportRecipeRequest(null).isValid, false);
  assertEquals(validateImportRecipeRequest({ mode: 'invalid' }).isValid, false);
  assertEquals(validateImportRecipeRequest({ mode: 'url' }).isValid, false);
  assertEquals(validateImportRecipeRequest({ mode: 'photo' }).isValid, false);
  assertEquals(
    validateImportRecipeRequest({ mode: 'url', url: 'https://example.com/r' }).isValid,
    true,
  );
  assertEquals(
    validateImportRecipeRequest({ mode: 'photo', mediaId: 'media-1', providerId: 'prov-1' })
      .isValid,
    true,
  );
});
