export interface IngredientBarcodeDTO {
  id: string;
  barcode: string;
  ingredientId: string;
  ingredientName: string;
  defaultQuantity: number | null;
  defaultUnitId: number | null;
  defaultUnitName?: string;
  defaultUnitShortName?: string;
  productName: string | null;
  createdAt: string;
}

export type BarcodeLookupSource = 'kitchen' | 'openfoodfacts' | 'none';

export interface BarcodeLookupResponseDTO {
  matched: boolean;
  source: BarcodeLookupSource;
  barcode: string;
  ingredientId?: string;
  ingredientName?: string;
  defaultQuantity?: number | null;
  defaultUnitId?: number | null;
  defaultUnitName?: string;
  defaultUnitShortName?: string;
  productName?: string | null;
  suggestedProductName?: string;
}

export interface SaveBarcodeMappingDTO {
  barcode: string;
  defaultQuantity?: number | null;
  defaultUnitId?: number | null;
  productName?: string | null;
}
