import { FormControl, FormGroup, Validators } from '@angular/forms';
import { Ingredient } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';

/** Smallest quantity allowed; matches the three decimal places the editor accepts. */
export const MIN_QUANTITY = 0.001;

export interface ItemFormControls {
  name: FormControl<string>;
  ingredient: FormControl<Ingredient | null>;
  quantity: FormControl<number>;
  unit: FormControl<Unit | null>;
  purchaseDate: FormControl<Date | null>;
  openedDate: FormControl<Date | null>;
  expirationDate: FormControl<Date | null>;
  location: FormControl<Location | null>;
  notes: FormControl<string>;
  photoId: FormControl<string | null>;
  photoUrl: FormControl<string | null>;
}

export function createItemForm(): FormGroup<ItemFormControls> {
  return new FormGroup<ItemFormControls>({
    name: new FormControl<string>('', {
      nonNullable: true,
      validators: Validators.required,
    }),
    ingredient: new FormControl<Ingredient | null>(null, {
      validators: Validators.required,
    }),
    quantity: new FormControl<number>(1, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(MIN_QUANTITY)],
    }),
    unit: new FormControl<Unit | null>(null, {
      validators: Validators.required,
    }),
    purchaseDate: new FormControl<Date | null>(new Date(), {
      validators: Validators.required,
    }),
    openedDate: new FormControl<Date | null>(null),
    expirationDate: new FormControl<Date | null>(null, {
      validators: Validators.required,
    }),
    location: new FormControl<Location | null>(null, {
      validators: Validators.required,
    }),
    notes: new FormControl<string>('', { nonNullable: true }),
    photoId: new FormControl<string | null>(null),
    photoUrl: new FormControl<string | null>(null),
  });
}

export function toItem(form: FormGroup<ItemFormControls>): Item | null {
  if (!form.valid) {
    return null;
  }

  const formValue = form.getRawValue();

  return {
    id: '0',
    ingredientId: formValue.ingredient?.id || '',
    name: formValue.name,
    quantity: formValue.quantity,
    unit: formValue.unit!,
    purchaseDate: formValue.purchaseDate!,
    openedDate: formValue.openedDate || undefined,
    expirationDate: formValue.expirationDate!,
    location: formValue.location!,
    notes: formValue.notes,
    photoId: formValue.photoId ?? null,
    photoUrl: formValue.photoUrl ?? null,
  };
}
