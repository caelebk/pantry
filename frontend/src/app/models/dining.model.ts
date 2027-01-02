export type OrderType = 'restaurant' | 'takeout' | 'delivery';

export type ChargeKind =
  | 'tax'
  | 'tip'
  | 'delivery_fee'
  | 'service_fee'
  | 'small_order_fee'
  | 'bag_fee'
  | 'utensil_fee'
  | 'discount'
  | 'adjustment'
  | 'other';

export type DiningOrderSource = 'manual' | 'receipt_scan';

export interface DiningOrderItemDTO {
  id?: string;
  dishId?: string | null;
  name: string;
  unitPriceCents: number;
  quantity: number;
}

export interface DiningOrderChargeDTO {
  id?: string;
  kind: ChargeKind;
  label?: string | null;
  amountCents: number;
  ratePercent?: number | null;
}

export interface DiningOrderDTO {
  id: string;
  restaurantId: string | null;
  restaurantName: string;
  orderType: OrderType;
  deliveryProviderId?: string | null;
  deliveryProviderName?: string | null;
  isDirectDelivery?: boolean;
  orderedOn: string;
  items: DiningOrderItemDTO[];
  charges: DiningOrderChargeDTO[];
  subtotalCents: number;
  chargesCents: number;
  totalCents: number;
  isTotalManual: boolean;
  currency: string;
  receiptPhotoId: string | null;
  source: DiningOrderSource;
  notes: string | null;
}

export interface DiningOrderInput {
  restaurantId?: string | null;
  restaurantName: string;
  orderType: OrderType;
  deliveryProviderId?: string | null;
  isDirectDelivery?: boolean;
  items?: DiningOrderItemDTO[];
  charges?: DiningOrderChargeDTO[];
  totalCents?: number | null;
  receiptPhotoId?: string | null;
  source?: DiningOrderSource;
  notes?: string | null;
}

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
