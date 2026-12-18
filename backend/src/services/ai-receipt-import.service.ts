/**
 * AI Receipt & Grocery Haul Photo Import service.
 * Extracts line items from receipt or grocery haul photos using the kitchen's configured
 * multimodal AI provider and enriches them against the kitchen's 4-tier taxonomy.
 */

import { config } from '../config/env.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { AiProviderConfigDTO } from '../models/data-models/ai.model.ts';
import { LocationDTO } from '../models/data-models/location.model.ts';
import { AllowedMediaMimeType } from '../models/data-models/media.model.ts';
import {
  ParseReceiptRequestDTO,
  ParseReceiptResponseDTO,
  ReceiptImportCandidateDTO,
} from '../models/data-models/receipt-import.model.ts';
import { UnitDTO } from '../models/data-models/unit.model.ts';
import { calculateStringSimilarity } from '../utils/similarity.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';
import { locationService } from './location.service.ts';
import { mediaService } from './media.service.ts';
import { shelfLifeService } from './shelf-life.service.ts';
import { unitService } from './units.service.ts';

const ALLOWED_MIME_TYPES = new Set<AllowedMediaMimeType>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MIN_INGREDIENT_MATCH_CONFIDENCE = 0.5;
const VISION_TIMEOUT_MS = 60_000;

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

const UNIT_ALIASES: Record<string, string[]> = {
  piece: ['pc', 'pcs', 'piece', 'pieces', 'ea', 'each', 'ct', 'count'],
  gram: ['g', 'gr', 'gm', 'gms', 'gram', 'grams'],
  kilogram: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'],
  ounce: ['oz', 'ozs', 'ounce', 'ounces'],
  pound: ['lb', 'lbs', 'pound', 'pounds'],
  milliliter: ['ml', 'mls', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  liter: ['l', 'lt', 'ltr', 'liter', 'liters', 'litre', 'litres'],
  cup: ['c', 'cup', 'cups'],
  tablespoon: ['tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons'],
  teaspoon: ['tsp', 'tsps', 'teaspoon', 'teaspoons'],
  clove: ['clv', 'clove', 'cloves'],
  pinch: ['pin', 'pinch', 'pinches'],
  can: ['can', 'cans'],
};

type SuggestedStorageLocation = 'Fridge' | 'Freezer' | 'Pantry';

interface ParsedVisionItem {
  rawName: string;
  quantity: number;
  unitName: string | null;
  suggestedLocation: SuggestedStorageLocation | null;
}

interface KitchenIngredientLookupRow {
  id: string;
  name: string;
  default_unit_id: number | null;
  ingredient_group_name: string | null;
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

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function detectImageMagicMime(bytes: Uint8Array): AllowedMediaMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function decodeAndValidateBase64Image(
  rawInput: string,
  declaredMime?: string,
): { imageBase64: string; mimeType: AllowedMediaMimeType } {
  let payload = rawInput.trim();
  let effectiveMime = declaredMime?.trim().toLowerCase();

  const dataUriMatch = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(payload);
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].trim().toLowerCase();
    if (effectiveMime && effectiveMime !== uriMime) {
      throw new AppError(400, 'Image data URI MIME type does not match declared mimeType.');
    }
    effectiveMime = uriMime;
    payload = dataUriMatch[2].trim();
  }

  if (!effectiveMime || !ALLOWED_MIME_TYPES.has(effectiveMime as AllowedMediaMimeType)) {
    throw new AppError(
      400,
      'Unsupported image type. Allowed types are image/jpeg, image/png, and image/webp.',
    );
  }

  const normalizedB64 = payload.replace(/\s+/g, '');
  if (!normalizedB64) {
    throw new AppError(400, 'Image payload is empty.');
  }

  // Quick size guard before decoding: base64 expands bytes by ~4/3.
  const estimatedBytes = Math.floor((normalizedB64.length * 3) / 4);
  if (estimatedBytes > config.uploads.maxBytes + 64) {
    throw new AppError(400, 'Receipt image exceeds the 5 MB size limit.');
  }

  let binary: string;
  try {
    binary = atob(normalizedB64);
  } catch {
    throw new AppError(400, 'Invalid base64 image payload.');
  }

  if (binary.length === 0) {
    throw new AppError(400, 'Image payload is empty.');
  }
  if (binary.length > config.uploads.maxBytes) {
    throw new AppError(400, 'Receipt image exceeds the 5 MB size limit.');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const detectedMime = detectImageMagicMime(bytes);
  if (!detectedMime || detectedMime !== effectiveMime) {
    throw new AppError(
      400,
      'Invalid image content. Image bytes do not match declared JPEG, PNG, or WebP format.',
    );
  }

  return {
    imageBase64: normalizedB64,
    mimeType: detectedMime,
  };
}

function normalizeSuggestedLocation(value: unknown): SuggestedStorageLocation | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'fridge' || lower === 'refrigerator') return 'Fridge';
  if (lower === 'freezer') return 'Freezer';
  if (lower === 'pantry' || lower === 'pantry shelf') return 'Pantry';
  return null;
}

export function extractReceiptItemsFromJson(rawText: string): ParsedVisionItem[] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AppError(400, 'AI vision model returned an empty response.');
  }

  const candidatesToParse: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    if (match[1]?.trim()) {
      candidatesToParse.push(match[1].trim());
    }
  }
  candidatesToParse.push(trimmed);

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidatesToParse.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  let parsed: unknown = null;
  let parsedOk = false;
  for (const candidate of candidatesToParse) {
    try {
      parsed = JSON.parse(candidate);
      parsedOk = true;
      break;
    } catch {
      // Try next candidate extraction form
    }
  }

  if (
    !parsedOk ||
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Array.isArray((parsed as Record<string, unknown>).items)
  ) {
    throw new AppError(400, 'AI response did not return valid receipt JSON items.');
  }

  const rawItems = (parsed as { items: unknown[] }).items;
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

function buildUnitMatcher(units: UnitDTO[]): (rawUnit: string | null) => UnitDTO | null {
  const byToken = new Map<string, UnitDTO>();

  for (const unit of units) {
    const nameKey = unit.name.trim().toLowerCase();
    const shortKey = unit.shortName.trim().toLowerCase();
    byToken.set(nameKey, unit);
    byToken.set(shortKey, unit);

    for (const [canonical, aliases] of Object.entries(UNIT_ALIASES)) {
      if (nameKey === canonical || aliases.includes(shortKey) || aliases.includes(nameKey)) {
        for (const alias of aliases) {
          if (!byToken.has(alias)) {
            byToken.set(alias, unit);
          }
        }
      }
    }
  }

  return (rawUnit: string | null): UnitDTO | null => {
    if (!rawUnit) return null;
    const cleaned = rawUnit.trim().toLowerCase().replace(/\.+$/, '');
    if (!cleaned) return null;
    return byToken.get(cleaned) ?? null;
  };
}

function resolveLocation(
  suggested: SuggestedStorageLocation | null,
  locations: LocationDTO[],
): LocationDTO | null {
  if (locations.length === 0) return null;

  if (suggested) {
    const target = suggested.toLowerCase();
    const exact = locations.find((l) => l.name.trim().toLowerCase() === target);
    if (exact) return exact;

    const partial = locations.find((l) => l.name.trim().toLowerCase().includes(target));
    if (partial) return partial;
  }

  const pantryFallback = locations.find((l) => l.name.trim().toLowerCase().includes('pantry'));
  return pantryFallback ?? null;
}

function extractOpenAiContent(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const choices = (data as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (part && typeof part === 'object' && 'text' in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('\n');
  }
  return '';
}

function extractAnthropicContent(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const blocks = (data as { content?: Array<{ type?: string; text?: string }> }).content;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text!)
    .join('\n');
}

async function defaultVisionRunner(params: ReceiptVisionRunnerParams): Promise<string> {
  const { provider, apiKey, imageBase64, mimeType, prompt, signal } = params;
  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  const onAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      throw new AppError(400, 'Receipt parsing request was aborted.');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    if (provider.providerType === 'anthropic') {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (apiKey) headers['x-api-key'] = apiKey;

      const payload = {
        model: provider.modelId,
        max_tokens: provider.maxTokens ?? 2048,
        temperature: Math.min(Math.max(provider.temperature ?? 0.2, 0), 1),
        system: RECEIPT_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: imageBase64,
                },
              },
              {
                type: 'text',
                text: prompt,
              },
            ],
          },
        ],
      };

      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers,
        redirect: 'error',
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new AppError(
          502,
          `Anthropic vision request failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
        );
      }

      return extractAnthropicContent(await res.json());
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const payload: Record<string, unknown> = {
      model: provider.modelId,
      temperature: Math.min(Math.max(provider.temperature ?? 0.2, 0), 0.5),
      stream: false,
      messages: [
        { role: 'system', content: RECEIPT_SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${imageBase64}`,
              },
            },
          ],
        },
      ],
    };
    if (provider.maxTokens) payload.max_tokens = provider.maxTokens;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(
        502,
        `AI vision request failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      );
    }

    return extractOpenAiContent(await res.json());
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      502,
      `Could not reach AI vision endpoint: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timeout);
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function loadKitchenIngredients(kitchenId: string): KitchenIngredientLookupRow[] {
  const db = getDB();
  const hasGroupsTable = Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ingredient_groups'")
      .get(),
  );

  return db.prepare(`
    SELECT i.id,
           i.name,
           i.default_unit_id,
           ${hasGroupsTable ? 'ig.name AS ingredient_group_name' : 'NULL AS ingredient_group_name'}
    FROM ingredients i
    ${hasGroupsTable ? 'LEFT JOIN ingredient_groups ig ON ig.id = i.ingredient_group_id' : ''}
    WHERE i.kitchen_id = ?
    ORDER BY i.name ASC
  `).all(kitchenId) as KitchenIngredientLookupRow[];
}

export class AiReceiptImportService {
  private async loadImageInput(
    kitchenId: string,
    request: ParseReceiptRequestDTO,
  ): Promise<{ imageBase64: string; mimeType: AllowedMediaMimeType }> {
    const mediaId = request.mediaId?.trim();
    if (mediaId) {
      const asset = await mediaService.getMediaFile(mediaId, kitchenId);
      if (!asset) {
        throw new AppError(404, 'Receipt photo was not found in this kitchen workspace.');
      }
      const normalizedMime = asset.mimeType.trim().toLowerCase() as AllowedMediaMimeType;
      if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
        throw new AppError(
          400,
          'Unsupported image type. Allowed types are image/jpeg, image/png, and image/webp.',
        );
      }
      if (asset.bytes.byteLength === 0 || asset.bytes.byteLength > config.uploads.maxBytes) {
        throw new AppError(400, 'Receipt image size is invalid or exceeds the 5 MB limit.');
      }
      return {
        imageBase64: uint8ArrayToBase64(asset.bytes),
        mimeType: normalizedMime,
      };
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

    const visionRunner = options?.visionRunner ?? defaultVisionRunner;
    const rawVisionOutput = await visionRunner({
      provider: resolvedProvider.dto,
      apiKey: resolvedProvider.apiKey,
      imageBase64,
      mimeType,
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
      let bestIngredient: KitchenIngredientLookupRow | null = null;
      let bestScore = 0;

      for (const ing of kitchenIngredients) {
        const score = calculateStringSimilarity(item.rawName, ing.name);
        if (score > bestScore) {
          bestScore = score;
          bestIngredient = ing;
        }
      }

      const matched = bestIngredient && bestScore >= MIN_INGREDIENT_MATCH_CONFIDENCE
        ? bestIngredient
        : null;
      const matchConfidence = matched ? bestScore : 0;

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
