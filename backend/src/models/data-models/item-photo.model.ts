/**
 * DTOs for AI single ingredient item photo analysis ("Fill from photo").
 */

export interface AnalyzeItemPhotoRequestDTO {
  mediaId: string;
  providerId?: string;
}

export interface ItemPhotoIngredientMatchDTO {
  id: string;
  name: string;
  ingredientGroupName: string | null;
  confidence: number;
}

export interface ItemPhotoNewIngredientSuggestionDTO {
  name: string;
  suggestedIngredientGroupId: string | null;
}

export interface ItemPhotoSuggestionDTO {
  productName: string | null;
  quantity: number | null;
  unitId: number | null;
  locationId: number | null;
  ingredient: ItemPhotoIngredientMatchDTO | null;
  alternatives: ItemPhotoIngredientMatchDTO[];
  newIngredient: ItemPhotoNewIngredientSuggestionDTO | null;
  printedExpirationDate: string | null;
  estimatedExpirationDate: string | null;
  provider: {
    id: string;
    name: string;
    modelId: string;
    isLocal: boolean;
  };
}
