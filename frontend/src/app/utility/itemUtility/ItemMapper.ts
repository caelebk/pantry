import { Item, ItemDTO, UpdateItemDTO } from '@models/items.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';

// Calendar dates have no time zone; timestamps retain their original instant.
function parseItemDate(value: string): Date {
  const calendar = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return calendar
    ? new Date(Number(calendar[1]), Number(calendar[2]) - 1, Number(calendar[3]))
    : new Date(value);
}

export function mapItemDTOToItem(
  itemDTO: ItemDTO,
  unitMap: Map<number, Unit>,
  locationMap: Map<number, Location>,
): Item {
  const unit = unitMap.get(itemDTO.unitId);
  const location = locationMap.get(itemDTO.locationId);

  if (!unit) {
    throw new Error(`Unit with ID ${itemDTO.unitId} not found for item ${itemDTO.id}`);
  }
  if (!location) {
    throw new Error(`Location with ID ${itemDTO.locationId} not found for item ${itemDTO.id}`);
  }

  return {
    id: itemDTO.id.toString(),
    ingredientId: itemDTO.ingredientId,
    name: itemDTO.label,
    quantity: itemDTO.quantity,
    unit: unit,
    purchaseDate: parseItemDate(itemDTO.purchaseDate),
    openedDate: itemDTO.openedDate ? parseItemDate(itemDTO.openedDate) : undefined,
    expirationDate: itemDTO.expirationDate ? parseItemDate(itemDTO.expirationDate) : undefined,
    location: location,
    notes: itemDTO.notes || '',
    photoId: itemDTO.photoId ?? null,
    photoUrl: itemDTO.photoUrl ?? (itemDTO.photoId ? `/api/v1/media/${itemDTO.photoId}` : null),
    createdAt: itemDTO.createdAt ? new Date(itemDTO.createdAt) : undefined,
    updatedAt: itemDTO.updatedAt ? new Date(itemDTO.updatedAt) : undefined,
    createdBy: itemDTO.createdBy,
    updatedBy: itemDTO.updatedBy,
  };
}

export function mapItemToItemDTO(item: Item): ItemDTO {
  return {
    id: item.id,
    ingredientId: item.ingredientId,
    label: item.name,
    quantity: item.quantity,
    unitId: item.unit.id,
    locationId: item.location.id,
    purchaseDate: item.purchaseDate.toISOString(),
    openedDate: item.openedDate?.toISOString(),
    expirationDate: item.expirationDate ? item.expirationDate.toISOString() : null,
    notes: item.notes,
    ...(item.photoId ? { photoId: item.photoId } : {}),
  };
}

export function mapItemToUpdateItemDTO(item: Item): UpdateItemDTO {
  return {
    label: item.name,
    ingredientId: item.ingredientId ?? null,
    quantity: Number(item.quantity),
    unitId: item.unit.id,
    purchaseDate: item.purchaseDate.toISOString(),
    openedDate: item.openedDate?.toISOString(),
    expirationDate: item.expirationDate ? item.expirationDate.toISOString() : null,
    locationId: item.location.id,
    notes: !item.notes ? undefined : item.notes,
    ...(item.photoId !== undefined ? { photoId: item.photoId } : {}),
  };
}
