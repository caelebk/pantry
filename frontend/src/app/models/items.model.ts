import { UserAudit } from '@models/audit.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';

export interface IngredientItem {
  id: string;
  ingredientId?: string;
  name: string;
  quantity: number;
  unit: Unit;
  purchaseDate: Date;
  openedDate?: Date;
  expirationDate?: Date;
  location: Location;
  notes: string;
  photoId?: string | null;
  photoUrl?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  createdBy?: UserAudit;
  updatedBy?: UserAudit;
}

export interface IngredientItemDTO {
  id: string;
  ingredientId?: string;
  label: string;
  quantity: number;
  unitId: number;
  purchaseDate: string;
  openedDate?: string | null;
  expirationDate?: string | null;
  locationId: number;
  notes?: string;
  photoId?: string | null;
  photoUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: UserAudit;
  updatedBy?: UserAudit;
}

export interface UpdateIngredientItemDTO {
  label?: string;
  ingredientId?: string | null;
  quantity?: number;
  unitId?: number;
  purchaseDate?: string;
  openedDate?: string | null;
  expirationDate?: string | null;
  locationId?: number;
  notes?: string;
  photoId?: string | null;
}

// Legacy Aliases
export type Item = IngredientItem;
export type ItemDTO = IngredientItemDTO;
export type UpdateItemDTO = UpdateIngredientItemDTO;

export interface ItemTimeStatus {
  label: string;
  isExpired: boolean;
  isClose: boolean;
}

export enum ItemsContainerTheme {
  Red = 'red',
  Orange = 'orange',
  Gray = 'gray',
  Amber = 'amber',
}
