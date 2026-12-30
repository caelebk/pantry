/**
 * AI Receipt & Grocery Haul Photo Import service.
 * Extracts line items from receipt or grocery haul photos using the kitchen's configured
 * multimodal AI provider and enriches them against the kitchen's 4-tier taxonomy.
 */

import {
  ALLOWED_MIME_TYPES,
  decodeAndValidateBase64Image,
  loadKitchenMediaImage,
} from '../ai/vision/image-input.ts';
import { extractJsonObject } from '../ai/vision/json-extract.ts';
import {
  buildUnitMatcher,
  loadKitchenIngredients,
  matchKitchenIngredients,
  normalizeSuggestedLocation,
  resolveLocation,
  SuggestedStorageLocation,
} from '../ai/vision/taxonomy-matcher.ts';
import { defaultVisionRunner } from '../ai/vision/vision-runner.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { AiProviderConfigDTO } from '../models/data-models/ai.model.ts';
import { AllowedMediaMimeType } from '../models/data-models/media.model.ts';
import {
  ParseReceiptRequestDTO,
  ParseReceiptResponseDTO,
  ReceiptImportCandidateDTO,
} from '../models/data-models/receipt-import.model.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';
import { locationService } from './location.service.ts';
import { shelfLifeService } from './shelf-life.service.ts';
import { unitService } from './units.service.ts';

const MIN_INGREDIENT_MATCH_CONFIDENCE = 0.5;

const RECEIPT_SYSTEM_PROMPT =
  `You extract grocery and food items from photos of store receipts or countertop grocery hauls.
Return strict JSON ONLY with no prose before or after, matching this exact schema:
{
  "items": [
    {
      "rawName": string,
      "quantity": number,
      "unitName": string | null,
      "suggestedLocation": "Fridge" | "Freezer" | "Pantry" | null
    }
  ]
}
Rules:
- Include only food, beverage, and pantry consumable items. Ignore taxes, subtotals, discounts, loyalty IDs, payment lines, store headers, and bag fees.
- Expand obvious receipt abbreviations into clear item names when unambiguous (e.g. "ORG WHL MLK" -> "Organic Whole Milk").
- quantity must be a positive number (default 1 when unclear).
- unitName should be a short measurement or package unit (e.g. "lb", "oz", "kg", "g", "l", "ml", "pc") or null if count/unknown.
- suggestedLocation must be one of "Fridge", "Freezer", "Pantry", or null.`;

const RECEIPT_USER_PROMPT =
  'Extract all purchased grocery items from this photo into the required JSON format.';

interface ParsedVisionItem {
  rawName: string;
  quantity: number;
  unitName: string | null;
  suggestedLocation: SuggestedStorageLocation | null;
}

export interface ReceiptVisionRunnerParams {
  provider: AiProviderConfigDTO;
  apiKey?: string;
  imageBase64: string;
  mimeType: AllowedMediaMimeType;
  prompt: string;
  signal?: AbortSignal;
}

export type ReceiptVisionRunner = (params: ReceiptVisionRunnerParams) => Promise<string>;

export interface ParseReceiptOptions {
  visionRunner?: ReceiptVisionRunner;
  signal?: AbortSignal;
  baseDate?: Date | string;
}

export function validateParseReceiptRequest(body: unknown): {
  isValid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Request body must be a JSON object.'] };
  }

  const rec = body as Record<string, unknown>;
  const hasMediaId = typeof rec.mediaId === 'string' && rec.mediaId.trim().length > 0;
  const hasBase64 = typeof rec.imageBase64 === 'string' && rec.imageBase64.trim().length > 0;

  if (rec.mediaId !== undefined && typeof rec.mediaId !== 'string') {
    errors.push('mediaId must be a string.');
  }
  if (rec.imageBase64 !== undefined && typeof rec.imageBase64 !== 'string') {
    errors.push('imageBase64 must be a string.');
  }
  if (!hasMediaId && !hasBase64) {
    errors.push('Either mediaId or imageBase64 must be provided.');
  }

  if (rec.mimeType !== undefined) {
    if (
      typeof rec.mimeType !== 'string' ||
      !ALLOWED_MIME_TYPES.has(rec.mimeType.trim().toLowerCase() as AllowedMediaMimeType)
    ) {
      errors.push('mimeType must be one of image/jpeg, image/png, or image/webp.');
    }
  }

  if (rec.providerId !== undefined && typeof rec.providerId !== 'string') {
    errors.push('providerId must be a string.');
  }

  return { isValid: errors.length === 0, errors };
}

export function extractReceiptItemsFromJson(rawText: string): ParsedVisionItem[] {
  const parsed = extractJsonObject(rawText, 'AI response did not return valid receipt JSON items.');

  if (!Array.isArray(parsed.items)) {
    throw new AppError(400, 'AI response did not return valid receipt JSON items.');
  }

  const rawItems = parsed.items;
  const normalized: ParsedVisionItem[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.rawName !== 'string' || !rec.rawName.trim()) continue;

    let qty = 1;
    if (typeof rec.quantity === 'number' && Number.isFinite(rec.quantity) && rec.quantity > 0) {
      qty = Math.round(rec.quantity * 1000) / 1000;
    } else if (typeof rec.quantity === 'string') {
      const parsedNum = Number(rec.quantity.trim());
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        qty = Math.round(parsedNum * 1000) / 1000;
      }
    }

    const unitName = typeof rec.unitName === 'string' && rec.unitName.trim()
      ? rec.unitName.trim()
      : null;

    normalized.push({
      rawName: rec.rawName.trim(),
      quantity: qty,
      unitName,
      suggestedLocation: normalizeSuggestedLocation(rec.suggestedLocation),
    });
  }

  return normalized;
}

export class AiReceiptImportService {
  private async loadImageInput(
    kitchenId: string,
    request: ParseReceiptRequestDTO,
  ): Promise<{ imageBase64: string; mimeType: AllowedMediaMimeType }> {
    const mediaId = request.mediaId?.trim();
    if (mediaId) {
      return await loadKitchenMediaImage(
        kitchenId,
        mediaId,
        'Receipt photo was not found in this kitchen workspace.',
      );
    }

    if (request.imageBase64?.trim()) {
      return decodeAndValidateBase64Image(request.imageBase64, request.mimeType);
    }

    throw new AppError(400, 'Either mediaId or imageBase64 must be provided.');
  }

  private async resolveKitchenProvider(
    kitchenId: string,
    providerId?: string,
  ): Promise<ResolvedProviderConfig> {
    const trimmedProviderId = providerId?.trim() || undefined;
    try {
      return await aiProviderService.resolveForExecution(kitchenId, trimmedProviderId);
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404 && !trimmedProviderId) {
        throw new AppError(
          400,
          'No AI provider configured for this kitchen. Configure a vision-capable provider in Assistant settings.',
        );
      }
      throw err;
    }
  }

  async parseReceiptPhoto(
    kitchenId: string,
    request: ParseReceiptRequestDTO,
    options?: ParseReceiptOptions,
  ): Promise<ParseReceiptResponseDTO> {
    if (!kitchenId || !kitchenId.trim()) {
      throw new AppError(400, 'Active kitchen workspace required.');
    }

    const { imageBase64, mimeType } = await this.loadImageInput(kitchenId, request);
    const resolvedProvider = await this.resolveKitchenProvider(kitchenId, request.providerId);

    const rawVisionOutput = options?.visionRunner
      ? await options.visionRunner({
        provider: resolvedProvider.dto,
        apiKey: resolvedProvider.apiKey,
        imageBase64,
        mimeType,
        prompt: RECEIPT_USER_PROMPT,
        signal: options?.signal,
      })
      : await defaultVisionRunner({
        provider: resolvedProvider.dto,
        apiKey: resolvedProvider.apiKey,
        imageBase64,
        mimeType,
        systemPrompt: RECEIPT_SYSTEM_PROMPT,
        prompt: RECEIPT_USER_PROMPT,
        signal: options?.signal,
      });

    const parsedItems = extractReceiptItemsFromJson(rawVisionOutput);
    const [units, locations] = await Promise.all([
      unitService.getAllUnits(),
      locationService.getAllLocations(),
    ]);
    const kitchenIngredients = loadKitchenIngredients(kitchenId);
    const unitById = new Map<number, UnitDTO>(units.map((u) => [u.id, u]));
    const matchUnit = buildUnitMatcher(units);

    const candidates: ReceiptImportCandidateDTO[] = [];

    for (const item of parsedItems) {
      const { best } = matchKitchenIngredients(
        item.rawName,
        kitchenIngredients,
        MIN_INGREDIENT_MATCH_CONFIDENCE,
      );
      const matched = best ? best.row : null;
      const matchConfidence = best ? best.confidence : 0;

      const parsedUnit = matchUnit(item.unitName);
      const defaultUnit = matched?.default_unit_id
        ? unitById.get(matched.default_unit_id) ?? null
        : null;
      const resolvedUnit = parsedUnit ?? defaultUnit;

      const resolvedLoc = resolveLocation(item.suggestedLocation, locations);

      let suggestedExpirationDate: string | null = null;
      let shelfLifeDays: number | null = null;

      if (matched && resolvedLoc) {
        const expiry = await shelfLifeService.getSuggestedExpiryDate(
          matched.id,
          resolvedLoc.id,
          kitchenId,
          options?.baseDate,
        );
        if (expiry) {
          suggestedExpirationDate = expiry.suggestedExpirationDate;
          shelfLifeDays = expiry.shelfLifeDays;
        }
      }

      candidates.push({
        rawName: item.rawName,
        quantity: item.quantity,
        unitId: resolvedUnit ? resolvedUnit.id : null,
        unitName: resolvedUnit ? resolvedUnit.name : item.unitName,
        unitShortName: resolvedUnit ? resolvedUnit.shortName : item.unitName,
        ingredientId: matched ? matched.id : null,
        ingredientName: matched ? matched.name : null,
        ingredientGroupName: matched?.ingredient_group_name ?? null,
        matchConfidence,
        locationId: resolvedLoc ? resolvedLoc.id : null,
        locationName: resolvedLoc ? resolvedLoc.name : item.suggestedLocation,
        suggestedExpirationDate,
        shelfLifeDays,
      });
    }

    return {
      candidates,
      providerId: resolvedProvider.dto.id,
      providerName: resolvedProvider.dto.name,
      modelId: resolvedProvider.dto.modelId,
    };
  }
}

export const aiReceiptImportService = new AiReceiptImportService();
