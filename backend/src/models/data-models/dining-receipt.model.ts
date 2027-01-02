/**
 * DTO interfaces for AI Dining Receipt scanning (§4.6).
 * Matches frontend/src/app/models/dining.model.ts.
 */

import { ChargeKind, OrderType } from './dining.model.ts';

export interface ParseDiningReceiptRequestDTO {
  mediaId?: string;
  imageBase64?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  providerId?: string;
  orderTypeHint?: OrderType;
  restaurantIdHint?: string;
}

export interface DiningReceiptSuggestionRestaurantDTO {
  rawName: string | null;
  matchedRestaurantId: string | null;
  matchedName: string | null;
  confidence: number;
}

export interface DiningReceiptSuggestionOrderTypeDTO {
  value: OrderType | null;
  confidence: number;
}

export interface DiningReceiptSuggestionOrderedOnDTO {
  value: string | null;
  confidence: number;
}

export interface DiningReceiptSuggestionItemDTO {
  rawName: string;
  matchedDishId: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  confidence: number;
}

export interface DiningReceiptSuggestionChargeDTO {
  kind: ChargeKind;
  label: string | null;
  amountCents: number;
  ratePercent: number | null;
  confidence: number;
}

export interface DiningReceiptPrintedTotalsDTO {
  subtotalCents: number | null;
  totalCents: number | null;
  currency: string | null;
}

export interface DiningReceiptReconciliationDTO {
  computedTotalCents: number;
  differenceCents: number | null;
}

export interface DiningReceiptSuggestionDTO {
  restaurant: DiningReceiptSuggestionRestaurantDTO;
  orderType: DiningReceiptSuggestionOrderTypeDTO;
  orderedOn: DiningReceiptSuggestionOrderedOnDTO;
  items: DiningReceiptSuggestionItemDTO[];
  charges: DiningReceiptSuggestionChargeDTO[];
  printed: DiningReceiptPrintedTotalsDTO;
  reconciliation: DiningReceiptReconciliationDTO;
  warnings: string[];
  providerId: string;
  providerName: string;
  modelId: string;
}
