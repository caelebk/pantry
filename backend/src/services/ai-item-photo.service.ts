/**
 * AI Item Photo Analysis service ("Fill an ingredient item from a photo").
 * Extracts structured details from a single grocery/product photo using the kitchen's
 * configured vision-capable AI provider and matches them against the kitchen's taxonomy.
 */

import { loadKitchenMediaImage } from '../ai/vision/image-input.ts';
import { extractJsonObject } from '../ai/vision/json-extract.ts';
import {
  buildUnitMatcher,
  KitchenIngredientGroupLookupRow,
  loadKitchenIngredientGroups,
  loadKitchenIngredients,
  matchKitchenIngredients,
  normalizeSuggestedLocation,
  resolveLocation,
} from '../ai/vision/taxonomy-matcher.ts';
import {
  defaultVisionRunner,
  isImageUnsupportedError,
  VisionRunner,
} from '../ai/vision/vision-runner.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  AnalyzeItemPhotoRequestDTO,
  ItemPhotoIngredientMatchDTO,
  ItemPhotoNewIngredientSuggestionDTO,
  ItemPhotoSuggestionDTO,
} from '../models/data-models/item-photo.model.ts';
import { calculateStringSimilarity } from '../utils/similarity.ts';
import { aiProviderService } from './ai-provider.service.ts';
import { locationService } from './location.service.ts';
import { shelfLifeService } from './shelf-life.service.ts';
import { unitService } from './units.service.ts';

const MIN_INGREDIENT_MATCH_CONFIDENCE = 0.5;
const MIN_GROUP_MATCH_CONFIDENCE = 0.6;
const MAX_PRINTED_DATE_PAST_DAYS = 30;
const MAX_PRINTED_DATE_FUTURE_DAYS = 3650;
const MS_PER_DAY = 86_400_000;

const ITEM_PHOTO_USER_PROMPT =
  'Analyze this single grocery or pantry item photo and return the extracted fields as strict JSON.';

export interface AnalyzeItemPhotoOptions {
  visionRunner?: VisionRunner;
  signal?: AbortSignal;
  baseDate?: Date | string;
}

interface ParsedItemPhotoFields {
  productName: string | null;
  genericName: string | null;
  quantity: number | null;
  unitName: string | null;
  storage: string | null;
  printedDate: string | null;
  printedDateKind: string | null;
  ingredientGroup: string | null;
}

function buildItemPhotoSystemPrompt(groupNames: string[]): string {
  const groupListLine = groupNames.length > 0
    ? `Available ingredientGroup values (pick the closest match or null): ${groupNames.join(', ')}.`
    : 'No ingredientGroup values are defined; return null for ingredientGroup.';

  return `You extract details for a single grocery or food item from a product photo.
Return strict JSON ONLY with no prose before or after, matching this exact schema:
{
  "productName": string | null,
  "genericName": string | null,
  "quantity": number | null,
  "unitName": string | null,
  "storage": "Fridge" | "Freezer" | "Pantry" | null,
  "printedDate": "YYYY-MM-DD" | null,
  "printedDateKind": "best_by" | "use_by" | "sell_by" | null,
  "ingredientGroup": string | null
}
Rules:
- productName is the full label/product name if readable, else null.
- genericName is the simple base ingredient name without brand (e.g. "Whole Milk", "Olive Oil"), else null.
- quantity must be a positive finite number if visible on the package, else null.
- unitName should be a short measurement or package unit (e.g. "g", "kg", "oz", "lb", "ml", "l", "pc") or null.
- storage must be one of "Fridge", "Freezer", "Pantry", or null.
- printedDate must be an ISO calendar date "YYYY-MM-DD" only if clearly printed on the item, else null.
- printedDateKind must be "best_by", "use_by", "sell_by", or null.
- ${groupListLine}`;
}

function normalizeTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePositiveQuantity(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value * 1000) / 1000;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 1000) / 1000;
    }
  }
  return null;
}

function parseBaseDateUtc(baseDate?: Date | string): Date {
  if (baseDate === undefined) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  if (baseDate instanceof Date) {
    return new Date(
      Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate()),
    );
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseDate.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return parsed;
    }
  }
  const fallback = new Date(baseDate);
  if (!Number.isNaN(fallback.getTime())) {
    return new Date(
      Date.UTC(fallback.getUTCFullYear(), fallback.getUTCMonth(), fallback.getUTCDate()),
    );
  }
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function validatePrintedDate(rawDate: string | null, baseDate?: Date | string): string | null {
  if (!rawDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return null;
  }

  const baseUtc = parseBaseDateUtc(baseDate);
  const diffDays = Math.round((candidate.getTime() - baseUtc.getTime()) / MS_PER_DAY);
  if (diffDays < -MAX_PRINTED_DATE_PAST_DAYS || diffDays > MAX_PRINTED_DATE_FUTURE_DAYS) {
    return null;
  }

  return rawDate;
}

function parseItemPhotoFields(rawText: string): ParsedItemPhotoFields {
  const parsed = extractJsonObject(
    rawText,
    'AI response did not return a valid JSON object for item photo analysis.',
  );

  return {
    productName: normalizeTrimmedString(parsed.productName),
    genericName: normalizeTrimmedString(parsed.genericName),
    quantity: normalizePositiveQuantity(parsed.quantity),
    unitName: normalizeTrimmedString(parsed.unitName),
    storage: normalizeTrimmedString(parsed.storage),
    printedDate: normalizeTrimmedString(parsed.printedDate),
    printedDateKind: normalizeTrimmedString(parsed.printedDateKind),
    ingredientGroup: normalizeTrimmedString(parsed.ingredientGroup),
  };
}

function matchIngredientGroup(
  rawGroupName: string | null,
  groups: KitchenIngredientGroupLookupRow[],
): string | null {
  if (!rawGroupName || groups.length === 0) return null;
  const lower = rawGroupName.toLowerCase();

  const exact = groups.find((g) => g.name.trim().toLowerCase() === lower);
  if (exact) return exact.id;

  let bestId: string | null = null;
  let bestScore = 0;
  for (const group of groups) {
    const score = calculateStringSimilarity(rawGroupName, group.name);
    if (score >= MIN_GROUP_MATCH_CONFIDENCE && score > bestScore) {
      bestScore = score;
      bestId = group.id;
    }
  }
  return bestId;
}

export class AiItemPhotoService {
  async analyzeItemPhoto(
    kitchenId: string,
    request: AnalyzeItemPhotoRequestDTO,
    options?: AnalyzeItemPhotoOptions,
  ): Promise<ItemPhotoSuggestionDTO> {
    if (!kitchenId || !kitchenId.trim()) {
      throw new AppError(400, 'Active kitchen workspace required.');
    }

    if (options?.signal?.aborted) {
      throw new AppError(400, 'Item photo analysis request was aborted.');
    }

    const { imageBase64, mimeType } = await loadKitchenMediaImage(
      kitchenId,
      request.mediaId.trim(),
      'Item photo was not found in this kitchen workspace.',
    );

    const resolved = await aiProviderService.resolveVisionProvider(
      kitchenId,
      request.providerId?.trim() || undefined,
    );
    if (!resolved) {
      throw new AppError(
        400,
        'No vision-capable AI provider is configured for this kitchen.',
      );
    }

    const kitchenGroups = loadKitchenIngredientGroups(kitchenId);
    const systemPrompt = buildItemPhotoSystemPrompt(kitchenGroups.map((g) => g.name));
    const runner = options?.visionRunner ?? defaultVisionRunner;

    let rawVisionOutput: string;
    try {
      rawVisionOutput = await runner({
        provider: resolved.dto,
        apiKey: resolved.apiKey,
        imageBase64,
        mimeType,
        systemPrompt,
        prompt: ITEM_PHOTO_USER_PROMPT,
        signal: options?.signal,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (isImageUnsupportedError(message)) {
        aiProviderService.markVisionUnsupported(resolved.dto.id, kitchenId);
        throw new AppError(
          422,
          `${resolved.dto.name} can't read images. An owner can choose a vision model in Assistant settings.`,
        );
      }
      throw err;
    }

    const parsed = parseItemPhotoFields(rawVisionOutput);
    const printedExpirationDate = validatePrintedDate(parsed.printedDate, options?.baseDate);

    const [units, locations] = await Promise.all([
      unitService.getAllUnits(),
      locationService.getAllLocations(),
    ]);
    const kitchenIngredients = loadKitchenIngredients(kitchenId);

    const matchTarget = parsed.genericName || parsed.productName;
    const matchResult = matchTarget
      ? matchKitchenIngredients(matchTarget, kitchenIngredients, MIN_INGREDIENT_MATCH_CONFIDENCE)
      : { best: null, alternatives: [] };

    let ingredient: ItemPhotoIngredientMatchDTO | null = null;
    let newIngredient: ItemPhotoNewIngredientSuggestionDTO | null = null;

    if (matchResult.best) {
      ingredient = {
        id: matchResult.best.row.id,
        name: matchResult.best.row.name,
        ingredientGroupName: matchResult.best.row.ingredient_group_name,
        confidence: matchResult.best.confidence,
      };
    } else if (matchTarget) {
      newIngredient = {
        name: matchTarget,
        suggestedIngredientGroupId: matchIngredientGroup(parsed.ingredientGroup, kitchenGroups),
      };
    }

    const alternatives: ItemPhotoIngredientMatchDTO[] = matchResult.alternatives
      .slice(0, 3)
      .map((candidate) => ({
        id: candidate.row.id,
        name: candidate.row.name,
        ingredientGroupName: candidate.row.ingredient_group_name,
        confidence: candidate.confidence,
      }));

    const matchedUnit = buildUnitMatcher(units)(parsed.unitName);
    const unitId = matchedUnit?.id ?? matchResult.best?.row.default_unit_id ?? null;

    const matchedLocation = resolveLocation(normalizeSuggestedLocation(parsed.storage), locations);
    const locationId = matchedLocation?.id ?? null;

    let estimatedExpirationDate: string | null = null;
    if (ingredient && locationId !== null) {
      const suggestion = await shelfLifeService.getSuggestedExpiryDate(
        ingredient.id,
        locationId,
        kitchenId,
        options?.baseDate,
      );
      estimatedExpirationDate = suggestion?.suggestedExpirationDate ?? null;
    }

    return {
      productName: parsed.productName,
      quantity: parsed.quantity,
      unitId,
      locationId,
      ingredient,
      alternatives,
      newIngredient,
      printedExpirationDate,
      estimatedExpirationDate,
      provider: {
        id: resolved.dto.id,
        name: resolved.dto.name,
        modelId: resolved.dto.modelId,
        isLocal: resolved.dto.isLocal,
      },
    };
  }
}

export const aiItemPhotoService = new AiItemPhotoService();
