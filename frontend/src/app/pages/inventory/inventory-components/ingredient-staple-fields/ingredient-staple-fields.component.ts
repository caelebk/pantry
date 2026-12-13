import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { IngredientShelfLife, ShelfLifeInputDTO } from '@models/ingredient.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { FormFieldComponent } from '@ui';
import { InputNumberModule } from 'primeng/inputnumber';
import { SelectModule } from 'primeng/select';

export function syncShelfLivesControls(
  shelfLivesForm: FormGroup,
  locations: readonly Location[],
  existingShelfLives?: readonly IngredientShelfLife[],
): void {
  for (const loc of locations) {
    const key = String(loc.id);
    const matching = existingShelfLives?.find((entry) => entry.locationId === loc.id);
    const existingControl = shelfLivesForm.get(key);
    if (!existingControl) {
      shelfLivesForm.addControl(
        key,
        new FormControl<number | null>(matching ? matching.shelfLifeDays : null, [
          Validators.min(1),
        ]),
      );
    } else if (existingShelfLives !== undefined) {
      existingControl.setValue(matching ? matching.shelfLifeDays : null);
    }
  }
}

export function extractShelfLivesPayload(shelfLivesForm: FormGroup): ShelfLifeInputDTO[] {
  const entries: ShelfLifeInputDTO[] = [];
  for (const [key, control] of Object.entries(shelfLivesForm.controls)) {
    const locationId = Number(key);
    const raw = control.value;
    if (
      Number.isInteger(locationId) &&
      locationId > 0 &&
      typeof raw === 'number' &&
      Number.isInteger(raw) &&
      raw > 0
    ) {
      entries.push({ locationId, shelfLifeDays: raw });
    }
  }
  return entries;
}

@Component({
  selector: 'pantry-ingredient-staple-fields',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoPipe,
    FormFieldComponent,
    InputNumberModule,
    SelectModule,
  ],
  templateUrl: './ingredient-staple-fields.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IngredientStapleFieldsComponent {
  private readonly transloco = inject(TranslocoService);

  readonly form = input.required<FormGroup>();
  readonly shelfLivesForm = input.required<FormGroup>();
  readonly units = input<Unit[]>([]);
  readonly locations = input<Location[]>([]);
  readonly idPrefix = input<string>('ingredient');

  parQuantityError(): string {
    const ctrl = this.form().get('parLevelQuantity');
    if (ctrl && ctrl.invalid && ctrl.touched) {
      return this.transloco.translate('INVENTORY.PAR_LEVEL.QUANTITY_ERROR');
    }
    return '';
  }

  shelfLifeError(locationId: number): string {
    const ctrl = this.shelfLivesForm().get(String(locationId));
    if (ctrl && ctrl.invalid && ctrl.touched) {
      return this.transloco.translate('INVENTORY.SHELF_LIFE.DAYS_ERROR');
    }
    return '';
  }
}
