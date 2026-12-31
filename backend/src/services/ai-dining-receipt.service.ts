/**
 * AI Dining Receipt Scan service (§4.6).
 * Extracts restaurant, order type, date, line items, fees/taxes/tips/discounts, and printed
 * totals from a restaurant bill or delivery-app screenshot using the kitchen's configured
 * vision-capable AI provider. Returns a suggestion only — never writes to the database.
 */

import {
  ALLOWED_MIME_TYPES,
  decodeAndValidateBase64Image,
  loadKitchenMediaImage,
} from '../ai/vision/image-input.ts';
import { extractJsonObject } from '../ai/vision/json-extract.ts';
import {
  defaultVisionRunner,
  isImageUnsupportedError,
  VisionRunner,
} from '../ai/vision/vision-runner.ts';
import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  DiningReceiptPrintedTotalsDTO,
  DiningReceiptSuggestionChargeDTO,
  DiningReceiptSuggestionDTO,
  DiningReceiptSuggestionItemDTO,
  ParseDiningReceiptRequestDTO,
} from '../models/data-models/dining-receipt.model.ts';
import { ChargeKind, OrderType } from '../models/data-models/dining.model.ts';
import { AllowedMediaMimeType } from '../models/data-models/media.model.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';

const APP_CURRENCY = 'USD';
const MIN_NAME_MATCH_SCORE = 0.8;
const MAX_QUANTITY = 99;
const MAX_CENTS = 10_000_000;
const VALID_ORDER_TYPES = new Set<OrderType>(['restaurant', 'takeout', 'delivery']);
const NEGATIVE_CHARGE_KINDS = new Set<ChargeKind>(['discount']);

const DINING_RECEIPT_SYSTEM_PROMPT =
  `You extract structured dining order details from photos of restaurant bills, takeout receipts, or food delivery app screenshots.
Return strict JSON ONLY with no prose before or after, matching this exact schema:
{
  "restaurantName": string | null,
  "restaurantConfidence": number,
  "orderType": "restaurant" | "takeout" | "delivery" | null,
  "orderTypeConfidence": number,
  "orderedOn": "YYYY-MM-DD" | null,
  "orderedOnConfidence": number,
  "items": [
    {
      "rawName": string,
      "quantity": number,
      "unitPrice": number,
      "lineTotal": number | null,
      "confidence": number
    }
  ],
  "charges": [
    {
      "label": string,
      "amount": number,
      "ratePercent": number | null,
      "confidence": number
    }
  ],
  "printed": {
    "subtotal": number | null,
    "total": number | null,
    "currency": string | null
  }
}
Rules:
- Order type cues:
  - "DoorDash", "Uber Eats", "SkipTheDishes", "Instacart", delivery address, or courier/dasher fees -> "delivery".
  - "Dine-in", "Table", "Server", or seat count -> "restaurant".
  - "Pickup", "Takeout", "Take-out", "To Go", or "Carryout" -> "takeout".
  - Otherwise null.
- orderedOn must be an ISO calendar date "YYYY-MM-DD" only if clearly printed, else null.
- items: include each ordered dish/drink with quantity (positive integer, default 1), unitPrice in dollars (decimal, non-negative), lineTotal in dollars if printed else null, and confidence (0 to 1).
- charges: include EVERY fee, tax, tip, gratuity, and discount/promo line verbatim with its original label (e.g. "GST", "HST", "PST", "QST", "Tax", "Delivery fee", "Service fee", "Small order fee", "Bag fee", "Utensil fee", "Tip", "Gratuity", "Promo"), amount in dollars, ratePercent (0 to 100 if printed, else null), and confidence (0 to 1). Do NOT include subtotal or total as charges.
- printed: include the printed subtotal, grand total, and 3-letter ISO currency code (e.g. "USD", "CAD") if shown, else null.
- Every confidence must be a number between 0 and 1.`;

const DINING_RECEIPT_USER_PROMPT =
  'Extract all dining order details, items, taxes, fees, tips, discounts, and printed totals from this receipt into the required JSON format.';

export interface ParseDiningReceiptOptions {
  visionRunner?: VisionRunner;
  signal?: AbortSignal;
}

interface LookupRow {
  id: string;
  name: string;
}

interface ParsedChargeAmount {
  amountCents: number;
  isNegative: boolean;
}

export function validateParseDiningReceiptRequest(body: unknown): {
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

  if (rec.orderTypeHint !== undefined) {
    if (
      typeof rec.orderTypeHint !== 'string' ||
      !VALID_ORDER_TYPES.has(rec.orderTypeHint as OrderType)
    ) {
      errors.push('orderTypeHint must be one of restaurant, takeout, or delivery.');
    }
  }

  if (rec.restaurantIdHint !== undefined && typeof rec.restaurantIdHint !== 'string') {
    errors.push('restaurantIdHint must be a string.');
  }

  return { isValid: errors.length === 0, errors };
}

export function normalizeMatchName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreNameMatch(rawName: string, candidateName: string): number {
  const n1 = normalizeMatchName(rawName);
  const n2 = normalizeMatchName(candidateName);
  if (!n1 || !n2) return 0;
  if (n1 === n2) return 1.0;

  const tokens1 = new Set(n1.split(' ').filter(Boolean));
  const tokens2 = new Set(n2.split(' ').filter(Boolean));
  if (tokens1.size === 0 || tokens2.size === 0) return 0;

  let intersection = 0;
  for (const token of tokens1) {
    if (tokens2.has(token)) intersection++;
  }
  const union = new Set([...tokens1, ...tokens2]).size;
  const jaccard = union > 0 ? intersection / union : 0;
  return Math.round(jaccard * 100) / 100;
}

export function mapChargeLabelToKind(rawLabel: string): { kind: ChargeKind; label: string | null } {
  const trimmed = rawLabel.trim();
  const label = trimmed.length > 0 ? trimmed : null;
  const lower = trimmed.toLowerCase();

  if (!lower) {
    return { kind: 'other', label: null };
  }
  // Check tip/gratuity before delivery so "Driver tip" / "Delivery tip" maps to tip.
  if (/\b(tip|gratuity)\b/.test(lower)) {
    return { kind: 'tip', label };
  }
  if (/\b(promo|promotion|discount|coupon|offer|savings|voucher|rebate)\b/.test(lower)) {
    return { kind: 'discount', label };
  }
  if (/\bsmall[\s-]+order\b/.test(lower)) {
    return { kind: 'small_order_fee', label };
  }
  if (/\bdelivery\b/.test(lower)) {
    return { kind: 'delivery_fee', label };
  }
  if (/\bservice\s*(fee|charge)\b/.test(lower)) {
    return { kind: 'service_fee', label };
  }
  if (/\bbag\b/.test(lower)) {
    return { kind: 'bag_fee', label };
  }
  if (/\b(utensil|utensils|cutlery)\b/.test(lower)) {
    return { kind: 'utensil_fee', label };
  }
  if (/\b(gst|hst|pst|qst|tax|taxes|tps|tvq|vat)\b/.test(lower)) {
    return { kind: 'tax', label };
  }

  return { kind: 'other', label };
}

function clampConfidence(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 100) / 100;
}

function parseTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseOrderType(value: unknown): OrderType | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase() as OrderType;
  return VALID_ORDER_TYPES.has(lower) ? lower : null;
}

function parseIsoDate(value: unknown): string | null {
  const raw = parseTrimmedString(value);
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return raw;
}

function parseNonNegativeDollarsToCents(value: unknown): number | null {
  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[$,\s]/g, '');
    if (!cleaned) return null;
    num = Number(cleaned);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num < 0) return null;
  const cents = Math.round(num * 100);
  return cents <= MAX_CENTS ? cents : null;
}

function parseChargeDollarsToCents(value: unknown): ParsedChargeAmount | null {
  let num: number;
  let isNegative = false;

  if (typeof value === 'number') {
    num = value;
    if (!Number.isFinite(num)) return null;
    if (num < 0) {
      isNegative = true;
      num = Math.abs(num);
    }
  } else if (typeof value === 'string') {
    let cleaned = value.trim();
    if (!cleaned) return null;
    if (cleaned.startsWith('-') || cleaned.startsWith('\u2212')) {
      isNegative = true;
      cleaned = cleaned.slice(1).trim();
    }
    cleaned = cleaned.replace(/[$,\s]/g, '');
    if (!cleaned) return null;
    num = Number(cleaned);
    if (!Number.isFinite(num)) return null;
    if (num < 0) {
      isNegative = true;
      num = Math.abs(num);
    }
  } else {
    return null;
  }

  const cents = Math.round(num * 100);
  if (cents > MAX_CENTS) return null;
  return { amountCents: cents, isNegative };
}

function parseQuantity(value: unknown): number {
  let num = 1;
  if (typeof value === 'number' && Number.isFinite(value)) {
    num = value;
  } else if (typeof value === 'string') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) num = parsed;
  }
  const rounded = Math.round(num);
  if (rounded < 1) return 1;
  return Math.min(rounded, MAX_QUANTITY);
}

function parseRatePercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return Math.round(value * 1000) / 1000;
}

function parseCurrency(value: unknown): string | null {
  const raw = parseTrimmedString(value);
  return raw ? raw.toUpperCase() : null;
}

function findBestMatch(rawName: string, candidates: LookupRow[]): LookupRow | null {
  let best: LookupRow | null = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const score = scoreNameMatch(rawName, candidate.name);
    if (score >= MIN_NAME_MATCH_SCORE && score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function loadActiveRestaurants(kitchenId: string): LookupRow[] {
  const db = getDB();
  return db.prepare(`
    SELECT id, name
    FROM restaurants
    WHERE kitchen_id = ? AND archived_at IS NULL
    ORDER BY name ASC
  `).all(kitchenId) as LookupRow[];
}

function loadActiveRestaurantById(kitchenId: string, restaurantId: string): LookupRow | null {
  const db = getDB();
  const row = db.prepare(`
    SELECT id, name
    FROM restaurants
    WHERE id = ? AND kitchen_id = ? AND archived_at IS NULL
  `).get(restaurantId, kitchenId) as LookupRow | undefined;
  return row ?? null;
}

function loadActiveRestaurantDishes(kitchenId: string, restaurantId: string): LookupRow[] {
  const db = getDB();
  return db.prepare(`
    SELECT id, name
    FROM restaurant_dishes
    WHERE kitchen_id = ? AND restaurant_id = ? AND archived_at IS NULL
    ORDER BY name ASC
  `).all(kitchenId, restaurantId) as LookupRow[];
}

function buildItems(
  rawItems: unknown,
  dishes: LookupRow[],
): DiningReceiptSuggestionItemDTO[] {
  if (!Array.isArray(rawItems)) return [];
  const items: DiningReceiptSuggestionItemDTO[] = [];

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const rawName = parseTrimmedString(rec.rawName);
    if (!rawName) continue;

    const quantity = parseQuantity(rec.quantity);
    let unitPriceCents = parseNonNegativeDollarsToCents(rec.unitPrice);
    if (unitPriceCents === null) {
      const lineTotalCents = parseNonNegativeDollarsToCents(rec.lineTotal);
      unitPriceCents = lineTotalCents !== null ? Math.round(lineTotalCents / quantity) : 0;
    }

    const matchedDish = dishes.length > 0 ? findBestMatch(rawName, dishes) : null;

    items.push({
      rawName,
      matchedDishId: matchedDish ? matchedDish.id : null,
      name: matchedDish ? matchedDish.name : rawName,
      quantity,
      unitPriceCents,
      confidence: clampConfidence(rec.confidence, 0.5),
    });
  }

  return items;
}

function buildCharges(rawCharges: unknown): DiningReceiptSuggestionChargeDTO[] {
  if (!Array.isArray(rawCharges)) return [];
  const charges: DiningReceiptSuggestionChargeDTO[] = [];

  for (const entry of rawCharges) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const rawLabel = typeof rec.label === 'string' ? rec.label : '';
    const parsedAmount = parseChargeDollarsToCents(rec.amount);
    if (!parsedAmount) continue;

    const mapped = mapChargeLabelToKind(rawLabel);
    const kind: ChargeKind = parsedAmount.isNegative && mapped.kind === 'other'
      ? 'discount'
      : mapped.kind;

    charges.push({
      kind,
      label: mapped.label,
      amountCents: parsedAmount.amountCents,
      ratePercent: parseRatePercent(rec.ratePercent),
      confidence: clampConfidence(rec.confidence, 0.5),
    });
  }

  return charges;
}

function buildPrintedTotals(rawPrinted: unknown): DiningReceiptPrintedTotalsDTO {
  if (!rawPrinted || typeof rawPrinted !== 'object' || Array.isArray(rawPrinted)) {
    return { subtotalCents: null, totalCents: null, currency: null };
  }
  const rec = rawPrinted as Record<string, unknown>;
  return {
    subtotalCents: parseNonNegativeDollarsToCents(rec.subtotal),
    totalCents: parseNonNegativeDollarsToCents(rec.total),
    currency: parseCurrency(rec.currency),
  };
}

export class AiDiningReceiptService {
  private async loadImageInput(
    kitchenId: string,
    request: ParseDiningReceiptRequestDTO,
  ): Promise<{ imageBase64: string; mimeType: AllowedMediaMimeType }> {
    const mediaId = request.mediaId?.trim();
    if (mediaId) {
      return await loadKitchenMediaImage(
        kitchenId,
        mediaId,
        'Dining receipt photo was not found in this kitchen workspace.',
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
    if (trimmedProviderId) {
      return await aiProviderService.resolveForExecution(kitchenId, trimmedProviderId);
    }

    const visionProvider = await aiProviderService.resolveVisionProvider(kitchenId);
    if (visionProvider) {
      return visionProvider;
    }

    try {
      return await aiProviderService.resolveForExecution(kitchenId);
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404) {
        throw new AppError(
          400,
          'No AI provider configured for this kitchen. Configure a vision-capable provider in Assistant settings.',
        );
      }
      throw err;
    }
  }

  async parseDiningReceipt(
    kitchenId: string,
    request: ParseDiningReceiptRequestDTO,
    options?: ParseDiningReceiptOptions,
  ): Promise<DiningReceiptSuggestionDTO> {
    if (!kitchenId || !kitchenId.trim()) {
      throw new AppError(400, 'Active kitchen workspace required.');
    }

    if (options?.signal?.aborted) {
      throw new AppError(400, 'Dining receipt parsing request was aborted.');
    }

    const { imageBase64, mimeType } = await this.loadImageInput(kitchenId, request);
    const resolvedProvider = await this.resolveKitchenProvider(kitchenId, request.providerId);
    const runner = options?.visionRunner ?? defaultVisionRunner;

    let rawVisionOutput: string;
    try {
      rawVisionOutput = await runner({
        provider: resolvedProvider.dto,
        apiKey: resolvedProvider.apiKey,
        imageBase64,
        mimeType,
        systemPrompt: DINING_RECEIPT_SYSTEM_PROMPT,
        prompt: DINING_RECEIPT_USER_PROMPT,
        signal: options?.signal,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (isImageUnsupportedError(message)) {
        aiProviderService.markVisionUnsupported(resolvedProvider.dto.id, kitchenId);
        throw new AppError(
          422,
          `${resolvedProvider.dto.name} can't read images. An owner can choose a vision model in Assistant settings.`,
        );
      }
      throw err;
    }

    const parsed = extractJsonObject(
      rawVisionOutput,
      'AI response did not return valid dining receipt JSON.',
    );

    const rawRestaurantName = parseTrimmedString(parsed.restaurantName);
    const restaurants = loadActiveRestaurants(kitchenId);
    const matchedRestaurant = rawRestaurantName
      ? findBestMatch(rawRestaurantName, restaurants)
      : null;

    const hintRestaurantId = request.restaurantIdHint?.trim();
    const hintRestaurant = !matchedRestaurant && hintRestaurantId
      ? loadActiveRestaurantById(kitchenId, hintRestaurantId)
      : null;
    const dishRestaurantId = matchedRestaurant?.id ?? hintRestaurant?.id ?? null;
    const dishes = dishRestaurantId ? loadActiveRestaurantDishes(kitchenId, dishRestaurantId) : [];

    const orderTypeValue = parseOrderType(parsed.orderType);
    const orderedOnValue = parseIsoDate(parsed.orderedOn);
    const items = buildItems(parsed.items, dishes);
    const charges = buildCharges(parsed.charges);
    const printed = buildPrintedTotals(parsed.printed);

    const subtotalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const chargesCents = charges.reduce(
      (sum, charge) =>
        sum + (NEGATIVE_CHARGE_KINDS.has(charge.kind) ? -charge.amountCents : charge.amountCents),
      0,
    );
    const computedTotalCents = Math.max(0, subtotalCents + chargesCents);
    const differenceCents = printed.totalCents !== null
      ? printed.totalCents - computedTotalCents
      : null;

    const warnings: string[] = [];
    if (printed.currency !== null && printed.currency !== APP_CURRENCY) {
      warnings.push('currency_mismatch');
    }
    if (items.length === 0) {
      warnings.push('items_unreadable');
    }

    return {
      restaurant: {
        rawName: rawRestaurantName,
        matchedRestaurantId: matchedRestaurant ? matchedRestaurant.id : null,
        matchedName: matchedRestaurant ? matchedRestaurant.name : null,
        confidence: rawRestaurantName ? clampConfidence(parsed.restaurantConfidence, 0.5) : 0,
      },
      orderType: {
        value: orderTypeValue,
        confidence: orderTypeValue ? clampConfidence(parsed.orderTypeConfidence, 0.5) : 0,
      },
      orderedOn: {
        value: orderedOnValue,
        confidence: orderedOnValue ? clampConfidence(parsed.orderedOnConfidence, 0.5) : 0,
      },
      items,
      charges,
      printed,
      reconciliation: {
        computedTotalCents,
        differenceCents,
      },
      warnings,
      providerId: resolvedProvider.dto.id,
      providerName: resolvedProvider.dto.name,
      modelId: resolvedProvider.dto.modelId,
    };
  }
}

export const aiDiningReceiptService = new AiDiningReceiptService();
