import { FormGroup } from '@angular/forms';
import { Ingredient } from '@models/ingredient.model';
import { ItemPhotoSuggestionDTO } from '@models/item-photo-suggestion.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { ItemFormControls } from './ItemFormUtility';

const MIN_MATCH_CONFIDENCE = 0.5;
const HIGH_MATCH_CONFIDENCE = 0.75;

const ITEM_FORM_KEYS: (keyof ItemFormControls)[] = [
  'name',
  'ingredient',
  'quantity',
  'unit',
  'purchaseDate',
  'openedDate',
  'expirationDate',
  'location',
  'notes',
  'photoId',
  'photoUrl',
];

export interface PhotoSuggestionCatalogs {
  ingredients: Ingredient[];
  units: Unit[];
  locations: Location[];
}

export interface ItemFormSnapshot {
  values: {
    name: string;
    ingredient: Ingredient | null;
    quantity: number;
    unit: Unit | null;
    purchaseDate: Date | null;
    openedDate: Date | null;
    expirationDate: Date | null;
    location: Location | null;
    notes: string;
    photoId: string | null;
    photoUrl: string | null;
  };
  dirtyFields: (keyof ItemFormControls)[];
  touchedFields: (keyof ItemFormControls)[];
  unitDisabled: boolean;
}

export interface ApplyPhotoSuggestionResult {
  filledFields: (keyof ItemFormControls)[];
  lowConfidenceFields: (keyof ItemFormControls)[];
  snapshot: ItemFormSnapshot;
  usedPrintedExpiration: boolean;
}

function cloneDate(value: Date | null): Date | null {
  return value instanceof Date ? new Date(value.getTime()) : null;
}

function parseLocalDate(isoDate: string | null | undefined): Date | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
}

export function captureItemFormSnapshot(form: FormGroup<ItemFormControls>): ItemFormSnapshot {
  const raw = form.getRawValue();
  const dirtyFields: (keyof ItemFormControls)[] = [];
  const touchedFields: (keyof ItemFormControls)[] = [];

  for (const key of ITEM_FORM_KEYS) {
    const control = form.controls[key];
    if (control.dirty) {
      dirtyFields.push(key);
    }
    if (control.touched) {
      touchedFields.push(key);
    }
  }

  return {
    values: {
      name: raw.name,
      ingredient: raw.ingredient,
      quantity: raw.quantity,
      unit: raw.unit,
      purchaseDate: cloneDate(raw.purchaseDate),
      openedDate: cloneDate(raw.openedDate),
      expirationDate: cloneDate(raw.expirationDate),
      location: raw.location,
      notes: raw.notes,
      photoId: raw.photoId,
      photoUrl: raw.photoUrl,
    },
    dirtyFields,
    touchedFields,
    unitDisabled: form.controls.unit.disabled,
  };
}

export function restorePhotoSnapshot(
  form: FormGroup<ItemFormControls>,
  snapshot: ItemFormSnapshot,
): void {
  const controls = form.controls;
  const dirtySet = new Set(snapshot.dirtyFields);
  const touchedSet = new Set(snapshot.touchedFields);

  if (snapshot.unitDisabled) {
    controls.unit.disable({ emitEvent: false });
  } else {
    controls.unit.enable({ emitEvent: false });
  }

  controls.name.setValue(snapshot.values.name, { emitEvent: false });
  controls.ingredient.setValue(snapshot.values.ingredient, { emitEvent: false });
  controls.quantity.setValue(snapshot.values.quantity, { emitEvent: false });
  controls.unit.setValue(snapshot.values.unit, { emitEvent: false });
  controls.purchaseDate.setValue(cloneDate(snapshot.values.purchaseDate), { emitEvent: false });
  controls.openedDate.setValue(cloneDate(snapshot.values.openedDate), { emitEvent: false });
  controls.expirationDate.setValue(cloneDate(snapshot.values.expirationDate), { emitEvent: false });
  controls.location.setValue(snapshot.values.location, { emitEvent: false });
  controls.notes.setValue(snapshot.values.notes, { emitEvent: false });
  controls.photoId.setValue(snapshot.values.photoId, { emitEvent: false });
  controls.photoUrl.setValue(snapshot.values.photoUrl, { emitEvent: false });

  for (const key of ITEM_FORM_KEYS) {
    const control = controls[key];
    if (dirtySet.has(key)) {
      control.markAsDirty({ onlySelf: true });
    } else {
      control.markAsPristine({ onlySelf: true });
    }
    if (touchedSet.has(key)) {
      control.markAsTouched({ onlySelf: true });
    } else {
      control.markAsUntouched({ onlySelf: true });
    }
  }
}

export function applyPhotoSuggestion(
  form: FormGroup<ItemFormControls>,
  suggestion: ItemPhotoSuggestionDTO,
  catalogs: PhotoSuggestionCatalogs,
): ApplyPhotoSuggestionResult {
  const snapshot = captureItemFormSnapshot(form);
  const filledFields: (keyof ItemFormControls)[] = [];
  const lowConfidenceFields: (keyof ItemFormControls)[] = [];
  let usedPrintedExpiration = false;

  const controls = form.controls;
  let appliedIngredient: Ingredient | null = null;

  // 1. Ingredient match
  if (suggestion.ingredient && suggestion.ingredient.confidence >= MIN_MATCH_CONFIDENCE) {
    const matchedIngredient = catalogs.ingredients.find((i) => i.id === suggestion.ingredient!.id);
    if (matchedIngredient && !controls.ingredient.dirty) {
      controls.ingredient.setValue(matchedIngredient, { emitEvent: false });
      appliedIngredient = matchedIngredient;
      filledFields.push('ingredient');
      if (suggestion.ingredient.confidence < HIGH_MATCH_CONFIDENCE) {
        lowConfidenceFields.push('ingredient');
      }
    }
  }

  // 2. Name
  if (!controls.name.dirty) {
    const candidateName =
      suggestion.productName?.trim() || suggestion.ingredient?.name?.trim() || '';
    if (candidateName.length > 0) {
      controls.name.setValue(candidateName, { emitEvent: false });
      filledFields.push('name');
    }
  }

  // 3. Unit & Quantity
  const effectiveIngredient = appliedIngredient ?? controls.ingredient.value;
  const lockedUnit = effectiveIngredient?.defaultUnit ?? null;

  if (lockedUnit) {
    controls.unit.setValue(lockedUnit, { emitEvent: false });
    controls.unit.disable({ emitEvent: false });

    const hasUnitConflict = suggestion.unitId != null && suggestion.unitId !== lockedUnit.id;
    if (hasUnitConflict) {
      lowConfidenceFields.push('quantity');
    } else if (suggestion.quantity != null && suggestion.quantity > 0 && !controls.quantity.dirty) {
      controls.quantity.setValue(suggestion.quantity, { emitEvent: false });
      filledFields.push('quantity');
    }
  } else {
    if (suggestion.unitId != null && !controls.unit.dirty) {
      const matchedUnit = catalogs.units.find((u) => u.id === suggestion.unitId);
      if (matchedUnit) {
        if (controls.unit.disabled) {
          controls.unit.enable({ emitEvent: false });
        }
        controls.unit.setValue(matchedUnit, { emitEvent: false });
        filledFields.push('unit');
      }
    }
    if (suggestion.quantity != null && suggestion.quantity > 0 && !controls.quantity.dirty) {
      controls.quantity.setValue(suggestion.quantity, { emitEvent: false });
      filledFields.push('quantity');
    }
  }

  // 4. Location
  if (suggestion.locationId != null && !controls.location.dirty) {
    const matchedLocation = catalogs.locations.find((l) => l.id === suggestion.locationId);
    if (matchedLocation) {
      controls.location.setValue(matchedLocation, { emitEvent: false });
      filledFields.push('location');
    }
  }

  // 5. Expiration date (printed wins over estimated)
  if (!controls.expirationDate.dirty) {
    const printedDate = parseLocalDate(suggestion.printedExpirationDate);
    if (printedDate) {
      controls.expirationDate.setValue(printedDate, { emitEvent: false });
      controls.expirationDate.markAsDirty();
      filledFields.push('expirationDate');
      usedPrintedExpiration = true;
    } else {
      const estimatedDate = parseLocalDate(suggestion.estimatedExpirationDate);
      if (estimatedDate) {
        controls.expirationDate.setValue(estimatedDate, { emitEvent: false });
        filledFields.push('expirationDate');
      }
    }
  }

  return {
    filledFields,
    lowConfidenceFields,
    snapshot,
    usedPrintedExpiration,
  };
}
