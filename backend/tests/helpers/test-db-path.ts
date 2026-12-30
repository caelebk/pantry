/**
 * Test-isolation helper for route integration tests.
 *
 * Sets `DB_PATH` BEFORE loading `src/db/client.ts` (and therefore before
 * `src/config/env.ts` runs) so tests never touch the developer's pantry.db.
 */
import type { Database } from '@db/sqlite';

const dir = await Deno.makeTempDir({ prefix: 'pantry_test_db_' });
Deno.env.set('DB_PATH', `${dir}/test-${Date.now()}.db`);

const { initDB } = await import('../../src/db/client.ts');

/**
 * Initialize a throwaway SQLite database (temp dir) with all SQL
 * migrations applied. Never touches the developer's real pantry.db.
 */
export function initMigratedDB(): Database {
  const db = initDB();

  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const executedRows = db.prepare('SELECT name FROM _migrations').all() as {
    name: string;
  }[];
  const executed = new Set(executedRows.map((r) => r.name));

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    if (executed.has(file)) continue;
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }

  return db;
}
