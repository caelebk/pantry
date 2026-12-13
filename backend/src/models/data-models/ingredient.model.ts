import { UserAuditDTO } from './audit.model.ts';

export interface IngredientShelfLifeDTO {
  id: string;
  ingredientId: string;
  locationId: number;
  locationName?: string;
  shelfLifeDays: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface ShelfLifeInputDTO {
  locationId: number;
  shelfLifeDays: number;
}

export interface SuggestedExpiryDTO {
  shelfLifeDays: number;
  suggestedExpirationDate: string;
}

export interface LowStockIngredientDTO {
  ingredientId: string;
  ingredientName: string;
  parLevelQuantity: number;
  parLevelUnitId: number | null;
  parLevelUnitName: string;
  parLevelUnitShortName?: string;
  ingredientGroupName?: string;
  currentQuantity: number;
  deficitQuantity: number;
  alreadyOnShoppingList: boolean;
}

// Full response object
export interface IngredientDTO {
  id: string; // UUID
  name: string;
  ingredientGroupId?: number;
  ingredientGroupName?: string;
  defaultUnitId?: number;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  parLevelUnitName?: string;
  shelfLives?: IngredientShelfLifeDTO[];
  createdAt?: Date;
  updatedAt?: Date;
  createdBy?: UserAuditDTO;
  updatedBy?: UserAuditDTO;
}

// Creation DTO - omit system fields
export interface CreateIngredientDTO {
  name: string;
  ingredientGroupId?: number;
  defaultUnitId: number;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  shelfLives?: ShelfLifeInputDTO[];
}

// Update DTO - all create fields are optional
export interface UpdateIngredientDTO extends
  Partial<
    Omit<CreateIngredientDTO, 'ingredientGroupId' | 'parLevelQuantity' | 'parLevelUnitId'>
  > {
  ingredientGroupId?: number | null;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
}
