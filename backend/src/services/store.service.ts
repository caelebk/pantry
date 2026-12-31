import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { CreateStoreDTO, StoreDTO, UpdateStoreDTO } from '../models/data-models/store.model.ts';

export class StoreService {
  list(kitchenId: string): Promise<StoreDTO[]> {
    const rows = getDB().prepare(
      'SELECT id, name, archived FROM stores WHERE kitchen_id = ? ORDER BY archived, name COLLATE NOCASE',
    ).all(kitchenId) as { id: string; name: string; archived: number }[];
    return Promise.resolve(
      rows.map((row) => ({ id: row.id, name: row.name, archived: Boolean(row.archived) })),
    );
  }

  create(data: CreateStoreDTO, kitchenId: string): Promise<StoreDTO> {
    const name = data.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new AppError(400, 'Store name is required');
    const id = crypto.randomUUID();
    getDB().prepare(
      'INSERT INTO stores (id, name, name_normalized, kitchen_id) VALUES (?, ?, ?, ?)',
    ).run(
      id,
      name,
      name.toLocaleLowerCase(),
      kitchenId,
    );
    return Promise.resolve({ id, name, archived: false });
  }

  update(id: string, data: UpdateStoreDTO, kitchenId: string): Promise<StoreDTO | null> {
    const existing = getDB().prepare(
      'SELECT id, name, archived FROM stores WHERE id = ? AND kitchen_id = ?',
    ).get(id, kitchenId) as { id: string; name: string; archived: number } | undefined;
    if (!existing) return Promise.resolve(null);
    const name = data.name === undefined ? existing.name : data.name.trim().replace(/\s+/g, ' ');
    if (!name) throw new AppError(400, 'Store name is required');
    const archived = data.archived === undefined ? existing.archived : data.archived ? 1 : 0;
    getDB().prepare(
      "UPDATE stores SET name = ?, name_normalized = ?, archived = ?, updated_at = datetime('now') WHERE id = ? AND kitchen_id = ?",
    ).run(
      name,
      name.toLocaleLowerCase(),
      archived,
      id,
      kitchenId,
    );
    return Promise.resolve({ id, name, archived: Boolean(archived) });
  }

  async getStoreGroupOrder(storeId: string, kitchenId: string): Promise<string[]> {
    if (!kitchenId) {
      throw new AppError(400, 'Active kitchen workspace required.');
    }
    const db = getDB();
    const store = db.prepare('SELECT id FROM stores WHERE id = ? AND kitchen_id = ?').get(
      storeId,
      kitchenId,
    ) as { id: string } | undefined;
    if (!store) {
      throw new AppError(404, 'Store not found');
    }

    const rows = db.prepare(
      'SELECT ingredient_group_id FROM store_group_orders WHERE store_id = ? AND kitchen_id = ? ORDER BY sort_order ASC',
    ).all(storeId, kitchenId) as { ingredient_group_id: string | number }[];

    return await Promise.resolve(rows.map((row) => String(row.ingredient_group_id)));
  }

  async updateStoreGroupOrder(
    storeId: string,
    kitchenId: string,
    groupIds: string[],
  ): Promise<string[]> {
    if (!kitchenId) {
      throw new AppError(400, 'Active kitchen workspace required.');
    }
    const db = getDB();
    const store = db.prepare('SELECT id FROM stores WHERE id = ? AND kitchen_id = ?').get(
      storeId,
      kitchenId,
    ) as { id: string } | undefined;
    if (!store) {
      throw new AppError(404, 'Store not found');
    }

    const normalized: string[] = [];
    const seen = new Set<string>();
    for (const rawId of groupIds) {
      const gid = String(rawId).trim();
      if (!gid) {
        throw new AppError(400, 'Ingredient group ID must not be empty');
      }
      if (seen.has(gid)) {
        throw new AppError(400, 'Duplicate ingredient group IDs are not allowed');
      }
      seen.add(gid);
      normalized.push(gid);
    }

    if (normalized.length > 0) {
      const validRows = db.prepare('SELECT id FROM ingredient_groups WHERE kitchen_id = ?').all(
        kitchenId,
      ) as { id: number | string }[];
      const validIds = new Set(validRows.map((row) => String(row.id)));
      for (const gid of normalized) {
        if (!validIds.has(gid)) {
          throw new AppError(400, 'Invalid ingredient group for this kitchen');
        }
      }
    }

    const deleteStmt = db.prepare(
      'DELETE FROM store_group_orders WHERE store_id = ? AND kitchen_id = ?',
    );
    const insertStmt = db.prepare(
      `INSERT INTO store_group_orders (id, kitchen_id, store_id, ingredient_group_id, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    );
    db.transaction(() => {
      deleteStmt.run(storeId, kitchenId);
      normalized.forEach((groupId, index) => {
        insertStmt.run(crypto.randomUUID(), kitchenId, storeId, groupId, index);
      });
    })();

    return await this.getStoreGroupOrder(storeId, kitchenId);
  }
}

export const storeService = new StoreService();
