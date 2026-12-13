import { UserAudit } from '@models/audit.model';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Unit } from '@models/unit.model';

export interface IngredientShelfLife {
  id?: string;
  locationId: number;
  locationName?: string;
  shelfLifeDays: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IngredientShelfLifeDTO {
  id?: string;
  locationId: number;
  locationName?: string;
  shelfLifeDays: number;
  createdAt?: string;
  updatedAt?: string;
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

export interface Ingredient {
  id: string;
  name: string;
  ingredientGroup?: IngredientGroup;
  category?: IngredientGroup;
  defaultUnit?: Unit;
  parLevelQuantity?: number | null;
  parLevelUnit?: Unit;
  shelfLives?: IngredientShelfLife[];
  createdAt?: Date;
  updatedAt?: Date;
  createdBy?: UserAudit;
  updatedBy?: UserAudit;
}

export interface IngredientDTO {
  id: string;
  name: string;
  ingredientGroupId?: number;
  defaultUnitId?: number;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  parLevelUnitName?: string;
  shelfLives?: IngredientShelfLifeDTO[];
  createdAt?: string;
  updatedAt?: string;
  createdBy?: UserAudit;
  updatedBy?: UserAudit;
}

export interface CreateIngredientDTO {
  name: string;
  ingredientGroupId?: number;
  defaultUnitId: number;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  shelfLives?: ShelfLifeInputDTO[];
}

export interface UpdateIngredientDTO {
  name?: string;
  ingredientGroupId?: number | null;
  defaultUnitId?: number;
  parLevelQuantity?: number | null;
  parLevelUnitId?: number | null;
  shelfLives?: ShelfLifeInputDTO[];
}
