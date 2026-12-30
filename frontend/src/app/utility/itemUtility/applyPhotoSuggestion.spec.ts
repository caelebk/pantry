import { Ingredient } from '@models/ingredient.model';
import { ItemPhotoSuggestionDTO } from '@models/item-photo-suggestion.model';
import { Location } from '@models/location.model';
import { Unit, UnitType } from '@models/unit.model';
import { createItemForm } from './ItemFormUtility';
import {
  applyPhotoSuggestion,
  captureItemFormSnapshot,
  PhotoSuggestionCatalogs,
  restorePhotoSnapshot,
} from './applyPhotoSuggestion';

describe('applyPhotoSuggestion', () => {
  const gram: Unit = {
    id: 1,
    name: 'Gram',
    shortName: 'g',
    type: UnitType.Weight,
    toBaseFactor: 1,
  };
  const liter: Unit = {
    id: 2,
    name: 'Liter',
    shortName: 'L',
    type: UnitType.Volume,
    toBaseFactor: 1000,
  };
  const count: Unit = {
    id: 3,
    name: 'Piece',
    shortName: 'pc',
    type: UnitType.Count,
    toBaseFactor: 1,
  };

  const fridge: Location = { id: 1, name: 'Fridge' };
  const pantry: Location = { id: 2, name: 'Pantry' };

  const milk: Ingredient = {
    id: 'ing-milk',
    name: 'Whole Milk',
    defaultUnit: liter,
  };
  const mystery: Ingredient = {
    id: 'ing-mystery',
    name: 'Mystery Spice',
  };

  const catalogs: PhotoSuggestionCatalogs = {
    ingredients: [milk, mystery],
    units: [gram, liter, count],
    locations: [fridge, pantry],
  };

  function makeSuggestion(overrides: Partial<ItemPhotoSuggestionDTO> = {}): ItemPhotoSuggestionDTO {
    return {
      productName: 'Organic Whole Milk',
      quantity: 2,
      unitId: liter.id,
      locationId: fridge.id,
      ingredient: {
        id: milk.id,
        name: milk.name,
        ingredientGroupName: 'Dairy',
        confidence: 0.92,
      },
      alternatives: [],
      newIngredient: null,
      printedExpirationDate: null,
      estimatedExpirationDate: null,
      provider: {
        id: 'prov-1',
        name: 'Local Ollama',
        modelId: 'llava:13b',
        isLocal: true,
      },
      ...overrides,
    };
  }

  it('fills pristine fields on a high-confidence match and locks defaultUnit', () => {
    const form = createItemForm();
    const initialPurchaseDate = new Date(2026, 11, 1);
    form.controls.purchaseDate.setValue(initialPurchaseDate);
    form.controls.purchaseDate.markAsPristine();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({ estimatedExpirationDate: '2026-12-20' }),
      catalogs,
    );

    expect(form.controls.ingredient.value).toEqual(milk);
    expect(form.controls.name.value).toBe('Organic Whole Milk');
    expect(form.controls.unit.value).toEqual(liter);
    expect(form.controls.unit.disabled).toBe(true);
    expect(form.controls.quantity.value).toBe(2);
    expect(form.controls.location.value).toEqual(fridge);
    expect(form.controls.expirationDate.value).toEqual(new Date(2026, 11, 20));
    expect(form.controls.purchaseDate.value).toEqual(initialPurchaseDate);

    expect(result.filledFields).toEqual([
      'ingredient',
      'name',
      'quantity',
      'location',
      'expirationDate',
    ]);
    expect(result.lowConfidenceFields).toEqual([]);
    expect(result.usedPrintedExpiration).toBe(false);
    expect(form.controls.expirationDate.dirty).toBe(false);
  });

  it('never overwrites dirty fields and never modifies purchaseDate, openedDate, notes, photoId, or photoUrl', () => {
    const form = createItemForm();
    const purchaseDate = new Date(2026, 10, 15);
    const openedDate = new Date(2026, 10, 16);

    form.controls.name.setValue('My Custom Milk');
    form.controls.name.markAsDirty();
    form.controls.location.setValue(pantry);
    form.controls.location.markAsDirty();
    form.controls.quantity.setValue(5);
    form.controls.quantity.markAsDirty();
    form.controls.purchaseDate.setValue(purchaseDate);
    form.controls.openedDate.setValue(openedDate);
    form.controls.notes.setValue('Bought on sale');
    form.controls.photoId.setValue('media-1');
    form.controls.photoUrl.setValue('https://example.com/1.jpg');

    const result = applyPhotoSuggestion(form, makeSuggestion(), catalogs);

    expect(form.controls.name.value).toBe('My Custom Milk');
    expect(form.controls.location.value).toEqual(pantry);
    expect(form.controls.quantity.value).toBe(5);
    expect(form.controls.purchaseDate.value).toEqual(purchaseDate);
    expect(form.controls.openedDate.value).toEqual(openedDate);
    expect(form.controls.notes.value).toBe('Bought on sale');
    expect(form.controls.photoId.value).toBe('media-1');
    expect(form.controls.photoUrl.value).toBe('https://example.com/1.jpg');
    expect(result.filledFields).toEqual(['ingredient']);
  });

  it('marks ingredient as low-confidence when confidence is between 0.5 and 0.75', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        ingredient: {
          id: milk.id,
          name: milk.name,
          ingredientGroupName: 'Dairy',
          confidence: 0.65,
        },
      }),
      catalogs,
    );

    expect(form.controls.ingredient.value).toEqual(milk);
    expect(result.filledFields).toContain('ingredient');
    expect(result.lowConfidenceFields).toContain('ingredient');
  });

  it('ignores ingredient match when confidence < 0.5 but still fills other pristine fields', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        ingredient: {
          id: milk.id,
          name: milk.name,
          ingredientGroupName: 'Dairy',
          confidence: 0.49,
        },
        unitId: gram.id,
        quantity: 250,
      }),
      catalogs,
    );

    expect(form.controls.ingredient.value).toBeNull();
    expect(form.controls.name.value).toBe('Organic Whole Milk');
    expect(form.controls.unit.value).toEqual(gram);
    expect(form.controls.unit.disabled).toBe(false);
    expect(form.controls.quantity.value).toBe(250);
    expect(form.controls.location.value).toEqual(fridge);
    expect(result.filledFields).not.toContain('ingredient');
    expect(result.filledFields).toEqual(['name', 'unit', 'quantity', 'location']);
    expect(result.lowConfidenceFields).toEqual([]);
  });

  it('leaves quantity untouched and marks it low-confidence on locked defaultUnit conflict', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        unitId: gram.id,
        quantity: 500,
      }),
      catalogs,
    );

    expect(form.controls.ingredient.value).toEqual(milk);
    expect(form.controls.unit.value).toEqual(liter);
    expect(form.controls.unit.disabled).toBe(true);
    expect(form.controls.quantity.value).toBe(1);
    expect(result.filledFields).not.toContain('quantity');
    expect(result.lowConfidenceFields).toContain('quantity');
  });

  it('fills quantity when suggested unit matches locked defaultUnit', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        unitId: liter.id,
        quantity: 3,
      }),
      catalogs,
    );

    expect(form.controls.unit.value).toEqual(liter);
    expect(form.controls.unit.disabled).toBe(true);
    expect(form.controls.quantity.value).toBe(3);
    expect(result.filledFields).toContain('quantity');
    expect(result.lowConfidenceFields).not.toContain('quantity');
  });

  it('prefers printedExpirationDate over estimatedExpirationDate and marks expirationDate dirty', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        printedExpirationDate: '2027-01-05',
        estimatedExpirationDate: '2026-12-20',
      }),
      catalogs,
    );

    expect(result.usedPrintedExpiration).toBe(true);
    expect(result.filledFields).toContain('expirationDate');
    expect(form.controls.expirationDate.value).toEqual(new Date(2027, 0, 5));
    expect(form.controls.expirationDate.dirty).toBe(true);
  });

  it('ignores invalid calendar date strings for expirationDate', () => {
    const form = createItemForm();

    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        printedExpirationDate: '2026-02-31',
        estimatedExpirationDate: '2026-12-25',
      }),
      catalogs,
    );

    expect(result.usedPrintedExpiration).toBe(false);
    expect(form.controls.expirationDate.value).toEqual(new Date(2026, 11, 25));
    expect(form.controls.expirationDate.dirty).toBe(false);
  });

  it('falls back to ingredient name when productName is empty', () => {
    const form = createItemForm();

    applyPhotoSuggestion(
      form,
      makeSuggestion({
        productName: '   ',
        ingredient: {
          id: mystery.id,
          name: 'Mystery Spice',
          ingredientGroupName: 'Spices',
          confidence: 0.85,
        },
        unitId: gram.id,
        quantity: 40,
      }),
      catalogs,
    );

    expect(form.controls.name.value).toBe('Mystery Spice');
    expect(form.controls.unit.value).toEqual(gram);
    expect(form.controls.unit.disabled).toBe(false);
    expect(form.controls.quantity.value).toBe(40);
  });

  it('captures and restores exact form values, dirty/touched state, and unit disabled state', () => {
    const form = createItemForm();
    const initialPurchase = new Date(2026, 11, 2);
    form.controls.purchaseDate.setValue(initialPurchase);
    form.controls.name.setValue('Initial Name');
    form.controls.name.markAsDirty();
    form.controls.location.markAsTouched();
    form.controls.unit.enable({ emitEvent: false });

    const beforeSnapshot = captureItemFormSnapshot(form);
    const result = applyPhotoSuggestion(
      form,
      makeSuggestion({
        printedExpirationDate: '2027-01-10',
      }),
      catalogs,
    );

    // Confirm form changed after applying suggestion
    expect(form.controls.ingredient.value).toEqual(milk);
    expect(form.controls.unit.disabled).toBe(true);
    expect(form.controls.expirationDate.dirty).toBe(true);

    restorePhotoSnapshot(form, result.snapshot);

    expect(form.controls.name.value).toBe(beforeSnapshot.values.name);
    expect(form.controls.ingredient.value).toBeNull();
    expect(form.controls.quantity.value).toBe(1);
    expect(form.controls.unit.value).toBeNull();
    expect(form.controls.unit.disabled).toBe(false);
    expect(form.controls.expirationDate.value).toBeNull();
    expect(form.controls.expirationDate.dirty).toBe(false);
    expect(form.controls.name.dirty).toBe(true);
    expect(form.controls.location.touched).toBe(true);
    expect(form.controls.ingredient.touched).toBe(false);
    expect(form.controls.purchaseDate.value).toEqual(initialPurchase);
  });
});
