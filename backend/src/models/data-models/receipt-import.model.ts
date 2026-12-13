/**
 * DTO interfaces for AI Receipt & Grocery Haul Photo Import.
 */

export interface ParseReceiptRequestDTO {
  mediaId?: string;
  imageBase64?: string;
  mimeType?: string;
  providerId?: string;
}

export interface ReceiptImportCandidateDTO {
  rawName: string;
  quantity: number;
  unitId: number | null;
  unitName: string | null;
  unitShortName?: string | null;
  ingredientId: string | null;
  ingredientName: string | null;
  ingredientGroupName?: string | null;
  matchConfidence: number;
  locationId: number | null;
  locationName: string | null;
  suggestedExpirationDate: string | null;
  shelfLifeDays: number | null;
}

export interface ParseReceiptResponseDTO {
  candidates: ReceiptImportCandidateDTO[];
  providerId: string;
  providerName: string;
  modelId: string;
}
