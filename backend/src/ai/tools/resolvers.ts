/**
 * Human-readable name-to-ID resolvers for AI/MCP tools.
 * Allows local models and external agents to pass names (e.g. "Fridge", "g", "Chicken Breast")
 * or canonical IDs, with exact + similarity matching and clear disambiguation errors.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { deliveryProviderService } from '../../services/delivery-provider.service.ts';
import { ingredientGroupService } from '../../services/ingredient-group.service.ts';
import { ingredientService } from '../../services/ingredients.service.ts';
import { locationService } from '../../services/location.service.ts';
import { restaurantService } from '../../services/restaurant.service.ts';
import { storeService } from '../../services/store.service.ts';
import { unitService } from '../../services/units.service.ts';
import { calculateStringSimilarity } from '../../utils/similarity.ts';
import { isValidUUID } from '../../utils/validators.ts';

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

export async function resolveLocationId(
  input: { locationId?: unknown; locationName?: unknown },
): Promise<number> {
  const locations = await locationService.getAllLocations();

  if (typeof input.locationId === 'number' && Number.isInteger(input.locationId)) {
    const found = locations.find((l) => l.id === input.locationId);
    if (found) return found.id;
    throw new AppError(
      400,
      `Unknown locationId ${input.locationId}. Valid locations: ${
        locations.map((l) => `${l.id}=${l.name}`).join(', ')
      }.`,
    );
  }

  if (typeof input.locationName === 'string' && input.locationName.trim()) {
    const query = normalize(input.locationName);
    const exact = locations.find((l) => normalize(l.name) === query);
    if (exact) return exact.id;

    // Handle common aliases ("refrigerator" -> "Fridge")
    const aliasMap: Record<string, string> = {
      refrigerator: 'fridge',
      icebox: 'freezer',
      cupboard: 'pantry',
      cabinet: 'pantry',
    };
    const aliased = aliasMap[query];
    if (aliased) {
      const aliasMatch = locations.find((l) => normalize(l.name) === aliased);
      if (aliasMatch) return aliasMatch.id;
    }

    const fuzzy = locations
      .map((l) => ({ loc: l, score: calculateStringSimilarity(query, l.name) }))
      .sort((a, b) => b.score - a.score);
    if (fuzzy[0] && fuzzy[0].score >= 0.65) {
      return fuzzy[0].loc.id;
    }

    throw new AppError(
      400,
      `Could not match location "${input.locationName}". Valid locations: ${
        locations.map((l) => `${l.name} (id=${l.id})`).join(', ')
      }.`,
    );
  }

  // Default to first location (e.g. Pantry / Fridge) only if caller omitted both? No, require explicit location.
  throw new AppError(
    400,
    `Either locationId or locationName is required. Valid locations: ${
      locations.map((l) => `${l.name} (id=${l.id})`).join(', ')
    }.`,
  );
}

export async function resolveUnitId(
  input: { unitId?: unknown; unitName?: unknown },
  required = true,
): Promise<number | undefined> {
  const units = await unitService.getAllUnits();

  if (typeof input.unitId === 'number' && Number.isInteger(input.unitId)) {
    const found = units.find((u) => u.id === input.unitId);
    if (found) return found.id;
    throw new AppError(
      400,
      `Unknown unitId ${input.unitId}. Valid units: ${
        units.map((u) => `${u.id}=${u.shortName}(${u.name})`).join(', ')
      }.`,
    );
  }

  if (typeof input.unitName === 'string' && input.unitName.trim()) {
    const query = normalize(input.unitName);
    const exact = units.find(
      (u) => normalize(u.shortName) === query || normalize(u.name) === query,
    );
    if (exact) return exact.id;

    // Singular/plural strip (e.g., "grams" -> "gram", "cups" -> "cup")
    const singular = query.endsWith('s') ? query.slice(0, -1) : query;
    const singularMatch = units.find(
      (u) => normalize(u.shortName) === singular || normalize(u.name) === singular,
    );
    if (singularMatch) return singularMatch.id;

    throw new AppError(
      400,
      `Could not match unit "${input.unitName}". Valid units: ${
        units.map((u) => `${u.shortName} (${u.name}, id=${u.id})`).join(', ')
      }.`,
    );
  }

  if (!required) return undefined;
  throw new AppError(
    400,
    `Either unitId or unitName is required. Valid units: ${
      units.map((u) => `${u.shortName} (id=${u.id})`).join(', ')
    }.`,
  );
}

export async function resolveIngredientId(
  kitchenId: string,
  input: { ingredientId?: unknown; ingredientName?: unknown },
  required = false,
): Promise<string | undefined> {
  if (typeof input.ingredientId === 'string' && input.ingredientId.trim()) {
    if (!isValidUUID(input.ingredientId.trim())) {
      throw new AppError(400, `Invalid ingredientId UUID: "${input.ingredientId}".`);
    }
    const existing = await ingredientService.getIngredientById(
      input.ingredientId.trim(),
      kitchenId,
    );
    if (!existing) {
      throw new AppError(404, `Ingredient "${input.ingredientId}" not found in this kitchen.`);
    }
    return existing.id;
  }

  if (typeof input.ingredientName === 'string' && input.ingredientName.trim()) {
    const all = await ingredientService.getAllIngredients(kitchenId);
    const query = normalize(input.ingredientName);
    const exact = all.find((i) => normalize(i.name) === query);
    if (exact) return exact.id;

    const ranked = all
      .map((i) => ({ ing: i, score: calculateStringSimilarity(query, i.name) }))
      .filter((r) => r.score >= 0.72)
      .sort((a, b) => b.score - a.score);

    if (ranked.length === 1 || (ranked.length > 1 && ranked[0].score - ranked[1].score >= 0.15)) {
      return ranked[0].ing.id;
    }
    if (ranked.length > 1) {
      throw new AppError(
        400,
        `Ambiguous ingredientName "${input.ingredientName}". Closest matches: ${
          ranked.slice(0, 4).map((r) => `${r.ing.name} (id=${r.ing.id})`).join(', ')
        }.`,
      );
    }

    if (required) {
      throw new AppError(
        404,
        `Ingredient "${input.ingredientName}" not found in catalog. Call create_ingredient first or pass a valid ingredientId.`,
      );
    }
    return undefined;
  }

  if (required) {
    throw new AppError(400, 'Either ingredientId or ingredientName is required.');
  }
  return undefined;
}

export async function resolveIngredientGroupId(
  kitchenId: string,
  input: { ingredientGroupId?: unknown; ingredientGroupName?: unknown },
): Promise<number> {
  const groups = await ingredientGroupService.getAllIngredientGroups(kitchenId);

  if (typeof input.ingredientGroupId === 'number' && Number.isInteger(input.ingredientGroupId)) {
    const found = groups.find((g) => g.id === input.ingredientGroupId);
    if (found) return found.id;
    throw new AppError(
      400,
      `Unknown ingredientGroupId ${input.ingredientGroupId}. Available groups: ${
        groups.slice(0, 15).map((g) => `${g.id}=${g.name}`).join(', ')
      }.`,
    );
  }

  if (typeof input.ingredientGroupName === 'string' && input.ingredientGroupName.trim()) {
    const query = normalize(input.ingredientGroupName);
    const exact = groups.find((g) => normalize(g.name) === query);
    if (exact) return exact.id;

    const ranked = groups
      .map((g) => ({ group: g, score: calculateStringSimilarity(query, g.name) }))
      .filter((r) => r.score >= 0.7)
      .sort((a, b) => b.score - a.score);
    if (ranked[0]) return ranked[0].group.id;

    throw new AppError(
      400,
      `Could not match ingredientGroupName "${input.ingredientGroupName}". Available groups: ${
        groups.slice(0, 15).map((g) => `${g.name} (id=${g.id})`).join(', ')
      }.`,
    );
  }

  throw new AppError(400, 'Either ingredientGroupId or ingredientGroupName is required.');
}

export async function resolveStore(
  kitchenId: string,
  input: { storeId?: unknown; storeName?: unknown },
): Promise<{ storeId?: string; storeName?: string }> {
  const stores = await storeService.list(kitchenId);
  if (typeof input.storeId === 'string' && input.storeId.trim()) {
    const found = stores.find((s) => s.id === input.storeId);
    if (!found) {
      throw new AppError(404, `Store "${input.storeId}" not found in this kitchen.`);
    }
    return { storeId: found.id, storeName: found.name };
  }
  if (typeof input.storeName === 'string' && input.storeName.trim()) {
    const query = normalize(input.storeName);
    const exact = stores.find((s) => normalize(s.name) === query);
    if (exact) return { storeId: exact.id, storeName: exact.name };
    return { storeName: input.storeName.trim() };
  }
  return {};
}

interface NamedEntity {
  id: string;
  name: string;
  archived: boolean;
}

function matchNamedEntity<T extends NamedEntity>(
  entities: T[],
  rawName: string,
  label: string,
  nameField: string,
): T | undefined {
  const query = normalize(rawName);
  const exact = entities.find((e) => normalize(e.name) === query);
  if (exact) return exact;

  const ranked = entities
    .map((e) => ({ entity: e, score: calculateStringSimilarity(query, e.name) }))
    .filter((r) => r.score >= 0.72)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 1 || (ranked.length > 1 && ranked[0].score - ranked[1].score >= 0.15)) {
    return ranked[0].entity;
  }
  if (ranked.length > 1) {
    throw new AppError(
      400,
      `Ambiguous ${nameField} "${rawName}". Closest ${label} matches: ${
        ranked.slice(0, 4).map((r) => `${r.entity.name} (id=${r.entity.id})`).join(', ')
      }.`,
    );
  }
  return undefined;
}

function resolveNamedEntityId<T extends NamedEntity>(
  entities: T[],
  input: { id?: unknown; name?: unknown },
  idField: string,
  nameField: string,
  label: string,
  required: boolean,
): string | undefined {
  if (typeof input.id === 'string' && input.id.trim()) {
    const id = input.id.trim();
    if (!isValidUUID(id)) {
      throw new AppError(400, `Invalid ${idField} UUID: "${input.id}".`);
    }
    const existing = entities.find((e) => e.id === id);
    if (!existing) {
      throw new AppError(404, `${label} "${id}" not found in this kitchen.`);
    }
    return existing.id;
  }

  if (typeof input.name === 'string' && input.name.trim()) {
    const query = normalize(input.name);
    const active = entities.filter((e) => !e.archived);
    const archived = entities.filter((e) => e.archived);

    const exactActive = active.find((e) => normalize(e.name) === query);
    if (exactActive) return exactActive.id;

    const exactArchived = archived.find((e) => normalize(e.name) === query);
    if (exactArchived) return exactArchived.id;

    const activeMatch = active.length > 0
      ? matchNamedEntity(active, input.name, label, nameField)
      : undefined;
    if (activeMatch) return activeMatch.id;

    const archivedMatch = archived.length > 0
      ? matchNamedEntity(archived, input.name, label, nameField)
      : undefined;
    if (archivedMatch) return archivedMatch.id;

    if (required) {
      throw new AppError(404, `${label} "${input.name}" not found in this kitchen.`);
    }
    return undefined;
  }

  if (required) {
    throw new AppError(400, `Either ${idField} or ${nameField} is required.`);
  }
  return undefined;
}

export async function resolveRestaurantId(
  kitchenId: string,
  input: { restaurantId?: unknown; restaurantName?: unknown },
  required = true,
): Promise<string | undefined> {
  const restaurants = await restaurantService.list(kitchenId, { includeArchived: true });
  return resolveNamedEntityId(
    restaurants,
    { id: input.restaurantId, name: input.restaurantName },
    'restaurantId',
    'restaurantName',
    'Restaurant',
    required,
  );
}

export async function resolveDeliveryProviderId(
  kitchenId: string,
  input: { providerId?: unknown; providerName?: unknown },
  required = true,
): Promise<string | undefined> {
  const providers = await deliveryProviderService.list(kitchenId, { includeArchived: true });
  return resolveNamedEntityId(
    providers,
    { id: input.providerId, name: input.providerName },
    'providerId',
    'providerName',
    'Delivery provider',
    required,
  );
}

const REFERENCE_LIST_CAP = 25;

function formatCappedList(items: Array<{ id: string; name: string }>): string {
  if (items.length === 0) return 'none configured yet';
  const shown = items.slice(0, REFERENCE_LIST_CAP).map((item) => `${item.name} (${item.id})`);
  const remainder = items.length - shown.length;
  return remainder > 0 ? `${shown.join(', ')} (+${remainder} more)` : shown.join(', ');
}

/**
 * Builds a compact kitchen reference snippet (locations, units, stores, restaurants,
 * delivery providers, today's date) injected into the AI system prompt so local models
 * don't waste tool round-trips.
 */
export async function buildKitchenReferencePrompt(kitchenId: string): Promise<string> {
  const [locations, units, stores, restaurants, deliveryProviders] = await Promise.all([
    locationService.getAllLocations(),
    unitService.getAllUnits(),
    storeService.list(kitchenId),
    restaurantService.list(kitchenId),
    deliveryProviderService.list(kitchenId),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const locList = locations.map((l) => `${l.name} (${l.id})`).join(', ');
  const unitList = units.map((u) => `${u.shortName}=${u.name} (${u.id})`).join(', ');
  const storeList = stores.length > 0
    ? stores.map((s) => `${s.name} (${s.id})`).join(', ')
    : 'none configured yet';
  const restaurantList = formatCappedList(restaurants);
  const providerList = formatCappedList(deliveryProviders);

  return [
    `Today's date: ${today}.`,
    `Storage Locations: ${locList}.`,
    `Measurement Units: ${unitList}.`,
    `Kitchen Stores: ${storeList}.`,
    `Restaurants: ${restaurantList}.`,
    `Delivery Providers: ${providerList}.`,
    `Strict 4-tier domain taxonomy: Ingredient Category (Tier 1) -> Ingredient Group (Tier 2) -> Ingredient (Tier 3) -> Ingredient Item (Tier 4, physical stock). Always use these exact terms.`,
  ].join('\n');
}
