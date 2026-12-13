import { CommonModule } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import {
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ToastService } from '@services/toast.service';
import { AlertComponent, CardComponent, FormFieldComponent, SpinnerComponent } from '@ui';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import {
  extractShelfLivesPayload,
  IngredientStapleFieldsComponent,
  syncShelfLivesControls,
} from '../inventory-components/ingredient-staple-fields/ingredient-staple-fields.component';

@Component({
  selector: 'pantry-add-ingredient-page',
  standalone: true,
  imports: [
    TranslocoPipe,
    CommonModule,
    ReactiveFormsModule,
    InputTextModule,
    SelectModule,
    FormFieldComponent,
    SpinnerComponent,
    AlertComponent,
    CardComponent,
    IngredientStapleFieldsComponent,
  ],
  templateUrl: './add-ingredient-page.component.html',
})
export class AddIngredientPageComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly ingredientService = inject(IngredientService);
  private readonly ingredientGroupService = inject(IngredientGroupService);
  private readonly locationService = inject(LocationService);
  private readonly unitService = inject(UnitService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  public ingredientForm!: FormGroup;
  public shelfLivesForm!: FormGroup<Record<string, FormControl<number | null>>>;
  public ingredientGroups = signal<IngredientGroup[]>([]);
  public units = signal<Unit[]>([]);
  public locations = signal<Location[]>([]);
  public isSubmitting = signal<boolean>(false);
  public submitError = signal<string | null>(null);

  ngOnInit(): void {
    this.shelfLivesForm = this.fb.group<Record<string, FormControl<number | null>>>({});
    this.ingredientForm = this.fb.group({
      name: ['', [Validators.required, Validators.minLength(2)]],
      ingredientGroup: [null],
      defaultUnit: [null, [Validators.required]],
      parLevelQuantity: [null as number | null, [Validators.min(0.001)]],
      parLevelUnit: [null as Unit | null],
      shelfLives: this.shelfLivesForm,
    });

    this.ingredientGroupService.getIngredientGroups().subscribe({
      next: (groups) => this.ingredientGroups.set(groups),
    });

    this.unitService.getUnits().subscribe({
      next: (units) => this.units.set(units),
    });

    this.locationService.getLocations().subscribe({
      next: (locations) => {
        this.locations.set(locations);
        syncShelfLivesControls(this.shelfLivesForm, locations);
      },
    });
  }

  onSubmit(): void {
    this.submitError.set(null);
    if (this.ingredientForm.invalid) {
      this.ingredientForm.markAllAsTouched();
      this.submitError.set(this.transloco.translate('ingredientForm.requiredFields'));
      return;
    }

    const val = this.ingredientForm.value;
    const parLevelQuantity =
      typeof val.parLevelQuantity === 'number' && val.parLevelQuantity > 0
        ? val.parLevelQuantity
        : undefined;
    const parLevelUnitId =
      parLevelQuantity !== undefined
        ? (val.parLevelUnit?.id ?? val.defaultUnit?.id ?? undefined)
        : undefined;
    const shelfLives = extractShelfLivesPayload(this.shelfLivesForm);

    this.isSubmitting.set(true);

    this.ingredientService
      .createIngredient({
        name: val.name,
        ingredientGroupId: val.ingredientGroup ? val.ingredientGroup.id : undefined,
        defaultUnitId: val.defaultUnit ? val.defaultUnit.id : undefined,
        ...(parLevelQuantity !== undefined ? { parLevelQuantity, parLevelUnitId } : {}),
        ...(shelfLives.length > 0 ? { shelfLives } : {}),
      })
      .subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.toastService.showSuccess(
            this.transloco.translate('ingredientForm.created', { name: val.name }),
          );
          this.router.navigate(['/inventory/ingredients']);
        },
        error: (err) => {
          this.isSubmitting.set(false);
          const msg = err?.message || this.transloco.translate('ingredientForm.createFailed');
          this.submitError.set(msg);
          this.toastService.showError(msg);
        },
      });
  }

  onCancel(): void {
    this.router.navigate(['/inventory/ingredients']);
  }
}
