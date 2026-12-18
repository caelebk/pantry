import { CommonModule } from '@angular/common';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { BarcodeLookupResponseDTO } from '@models/barcode.model';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Ingredient } from '@models/ingredient.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BarcodeScannerComponent,
  CardComponent,
  FormFieldComponent,
  SpinnerComponent,
} from '@ui';
import { ingredientDetailReturnTo } from '@utility/ingredient-detail-return';
import { createItemForm, ItemFormControls, toItem } from '@utility/itemUtility/ItemFormUtility';
import { catchError, map, of, switchMap, take } from 'rxjs';
import { ItemEditorComponent } from '../inventory-components/item-editor/item-editor.component';

import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';

@Component({
  selector: 'pantry-add-item-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    CheckboxModule,
    InputTextModule,
    SelectModule,
    DialogModule,
    TranslocoModule,
    ItemEditorComponent,
    SpinnerComponent,
    FormFieldComponent,
    AlertComponent,
    BarcodeScannerComponent,
    CardComponent,
  ],
  templateUrl: './add-item-page.component.html',
})
export class AddItemPageComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly itemService = inject(ItemService);
  private readonly ingredientService = inject(IngredientService);
  private readonly ingredientGroupService = inject(IngredientGroupService);
  private readonly unitService = inject(UnitService);
  private readonly locationService = inject(LocationService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private previousIngredientName: string | null = null;
  public quickCreateError = signal<string | null>(null);

  public addItemForm: FormGroup<ItemFormControls> = createItemForm();
  public ingredients = signal<Ingredient[]>([]);
  public ingredientGroups = signal<IngredientGroup[]>([]);
  public units = signal<Unit[]>([]);
  public locations = signal<Location[]>([]);
  public isSubmitting = signal<boolean>(false);
  public submitError = signal<string | null>(null);

  // Quick Create Ingredient Dialog state
  public displayQuickCreateDialog = signal<boolean>(false);
  public newIngredientName = signal<string>('');
  public newIngredientGroup = signal<IngredientGroup | null>(null);
  public newIngredientDefaultUnit = signal<Unit | null>(null);
  public isCreatingIngredient = signal<boolean>(false);

  // Barcode quick-scan & kitchen memory state
  public displayBarcodeScanner = signal<boolean>(false);
  public isLookingUpBarcode = signal<boolean>(false);
  public scannedBarcode = signal<string | null>(null);
  public scannedProductName = signal<string | null>(null);
  public barcodeMatchState = signal<'matched' | 'unmatched' | null>(null);
  public barcodeMatchedIngredientName = signal<string | null>(null);
  public barcodeLookupError = signal<string | null>(null);
  public rememberBarcode = signal<boolean>(false);

  private get returnTo(): string | null {
    return ingredientDetailReturnTo(this.route.snapshot.queryParams?.['returnTo']);
  }

  ngOnInit(): void {
    this.ingredientGroupService.getIngredientGroups().subscribe({
      next: (groups) => this.ingredientGroups.set(groups),
    });

    this.unitService.getUnits().subscribe({
      next: (units) => {
        this.units.set(units);
        if (units.length > 0 && !this.addItemForm.controls.unit.value) {
          this.addItemForm.controls.unit.setValue(units[0]);
        }
      },
    });

    this.locationService.getLocations().subscribe({
      next: (locations) => {
        this.locations.set(locations);
        if (locations.length > 0 && !this.addItemForm.controls.location.value) {
          this.addItemForm.controls.location.setValue(locations[0]);
        }
      },
    });

    // Auto fill Item Name & Unit when selecting an Ingredient
    this.addItemForm.controls.ingredient.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((selectedIng) => {
        if (selectedIng) {
          const name = this.addItemForm.controls.name.value;
          if (!name || name === this.previousIngredientName) {
            this.addItemForm.controls.name.setValue(selectedIng.name);
          }
          if (selectedIng.defaultUnit) {
            this.addItemForm.controls.unit.setValue(selectedIng.defaultUnit);
            this.addItemForm.controls.unit.disable();
          } else {
            this.addItemForm.controls.unit.enable();
          }
        } else {
          this.addItemForm.controls.unit.enable();
        }
        this.previousIngredientName = selectedIng?.name ?? null;
        this.applySuggestedExpiry();
      });

    this.addItemForm.controls.location.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applySuggestedExpiry());

    this.addItemForm.controls.purchaseDate.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applySuggestedExpiry());

    this.loadIngredients();
  }

  private applySuggestedExpiry(): void {
    const ing = this.addItemForm.controls.ingredient.value;
    const loc = this.addItemForm.controls.location.value;
    const expCtrl = this.addItemForm.controls.expirationDate;
    if (!ing || !loc || expCtrl.dirty || !this.ingredientService.getSuggestedExpiry) {
      return;
    }
    const purchase = this.addItemForm.controls.purchaseDate.value;
    const baseDate = purchase
      ? `${purchase.getFullYear()}-${String(purchase.getMonth() + 1).padStart(2, '0')}-${String(purchase.getDate()).padStart(2, '0')}`
      : undefined;
    this.ingredientService
      .getSuggestedExpiry(ing.id, loc.id, baseDate)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          if (!res || expCtrl.dirty) return;
          const [y, m, d] = res.suggestedExpirationDate.split('-').map(Number);
          expCtrl.setValue(new Date(y, m - 1, d));
        },
        error: () => {
          // Best-effort suggestion; leave expiration date blank on error
        },
      });
  }

  loadIngredients(selectNewId?: string): void {
    this.ingredientService.getIngredients().subscribe({
      next: (ingredients) => {
        this.ingredients.set(ingredients);
        const targetId = selectNewId || this.route.snapshot.queryParams['ingredientId'];
        if (targetId) {
          const found = ingredients.find((i) => i.id === targetId);
          if (found) {
            this.addItemForm.controls.ingredient.setValue(found);
            if (!this.addItemForm.controls.name.value) {
              this.addItemForm.controls.name.setValue(found.name);
            }
            if (found.defaultUnit) {
              this.addItemForm.controls.unit.setValue(found.defaultUnit);
              this.addItemForm.controls.unit.disable();
            }
          }
        }
      },
    });
  }

  openQuickCreateIngredient(): void {
    if (this.isSubmitting()) return;
    this.quickCreateError.set(null);
    this.newIngredientName.set(this.addItemForm.controls.name.value || '');
    this.newIngredientGroup.set(null);
    this.newIngredientDefaultUnit.set(this.units()[0] || null);
    this.displayQuickCreateDialog.set(true);
  }

  submitQuickCreateIngredient(): void {
    if (this.isCreatingIngredient()) return;
    this.quickCreateError.set(null);
    const name = this.newIngredientName().trim();
    if (!name) {
      this.toastService.showError(this.transloco.translate('itemEditor.ingredientNameRequired'));
      return;
    }
    const defaultUnit = this.newIngredientDefaultUnit();
    if (!defaultUnit) {
      this.toastService.showError(this.transloco.translate('itemEditor.defaultUnitRequired'));
      return;
    }

    this.isCreatingIngredient.set(true);
    const dto = {
      name,
      ingredientGroupId: this.newIngredientGroup()?.id,
      defaultUnitId: defaultUnit.id,
    };

    this.ingredientService.createIngredient(dto).subscribe({
      next: (createdDto) => {
        this.isCreatingIngredient.set(false);
        this.displayQuickCreateDialog.set(false);
        this.toastService.showSuccess(
          this.transloco.translate('itemEditor.ingredientCreatedMessage', { name }),
          this.transloco.translate('itemEditor.ingredientCreatedTitle'),
        );
        this.loadIngredients(createdDto.id);
      },
      error: (err) => {
        this.isCreatingIngredient.set(false);
        console.error('Failed to create ingredient:', err);
        this.quickCreateError.set(this.transloco.translate('itemEditor.createError'));
      },
    });
  }

  openBarcodeScanner(): void {
    if (this.isSubmitting() || this.isLookingUpBarcode()) return;
    this.barcodeLookupError.set(null);
    this.displayBarcodeScanner.set(true);
  }

  clearScannedBarcode(): void {
    this.scannedBarcode.set(null);
    this.scannedProductName.set(null);
    this.barcodeMatchState.set(null);
    this.barcodeMatchedIngredientName.set(null);
    this.barcodeLookupError.set(null);
    this.rememberBarcode.set(false);
  }

  onBarcodeDetected(code: string): void {
    const trimmed = code.trim();
    if (!trimmed || !this.ingredientService.lookupBarcode) return;

    this.isLookingUpBarcode.set(true);
    this.barcodeLookupError.set(null);

    this.ingredientService
      .lookupBarcode(trimmed)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.isLookingUpBarcode.set(false);
          this.scannedBarcode.set(res.barcode);

          if (res.matched && res.ingredientId) {
            this.barcodeMatchState.set('matched');
            this.rememberBarcode.set(false);
            this.scannedProductName.set(res.productName ?? null);
            this.barcodeMatchedIngredientName.set(res.ingredientName ?? null);

            const matchedIng = this.ingredients().find((i) => i.id === res.ingredientId);
            if (matchedIng) {
              this.applyMatchedBarcode(res, matchedIng);
            } else if (this.ingredientService.getIngredientById) {
              this.ingredientService
                .getIngredientById(res.ingredientId)
                .pipe(take(1), takeUntilDestroyed(this.destroyRef))
                .subscribe({
                  next: (fetchedIng) => {
                    if (!this.ingredients().some((i) => i.id === fetchedIng.id)) {
                      this.ingredients.update((list) => [...list, fetchedIng]);
                    }
                    this.applyMatchedBarcode(res, fetchedIng);
                  },
                });
            }
          } else {
            this.barcodeMatchState.set('unmatched');
            this.barcodeMatchedIngredientName.set(null);
            const suggested = res.suggestedProductName?.trim() || null;
            this.scannedProductName.set(suggested);
            this.rememberBarcode.set(true);
            if (suggested) {
              this.addItemForm.controls.name.setValue(suggested);
            }
          }
        },
        error: () => {
          this.isLookingUpBarcode.set(false);
          this.barcodeLookupError.set(
            this.transloco.translate('BARCODE.LOOKUP_ERROR', { barcode: trimmed }),
          );
        },
      });
  }

  private applyMatchedBarcode(res: BarcodeLookupResponseDTO, ingredient: Ingredient): void {
    this.barcodeMatchedIngredientName.set(ingredient.name);
    this.addItemForm.controls.ingredient.setValue(ingredient);

    if (res.defaultQuantity != null && res.defaultQuantity > 0) {
      this.addItemForm.controls.quantity.setValue(res.defaultQuantity);
    }

    if (res.defaultUnitId != null) {
      const matchedUnit = this.units().find((u) => u.id === res.defaultUnitId);
      if (matchedUnit) {
        this.addItemForm.controls.unit.setValue(matchedUnit);
      }
    }

    const label = res.productName?.trim() || res.ingredientName?.trim() || ingredient.name;
    if (label) {
      this.addItemForm.controls.name.setValue(label);
    }

    this.applySuggestedExpiry();
  }

  onSubmit(): void {
    if (this.isSubmitting()) return;
    this.submitError.set(null);
    if (!this.addItemForm.valid) {
      this.addItemForm.markAllAsTouched();
      this.submitError.set(this.transloco.translate('itemEditor.requiredError'));
      return;
    }

    const newItem = toItem(this.addItemForm);
    if (!newItem) return;

    const barcodeToSave =
      this.barcodeMatchState() === 'unmatched' && this.rememberBarcode()
        ? this.scannedBarcode()
        : null;
    const productName = newItem.name?.trim() || this.scannedProductName() || null;

    this.isSubmitting.set(true);
    this.itemService
      .addItem(newItem)
      .pipe(
        switchMap((createdItem) => {
          if (barcodeToSave && newItem.ingredientId && this.ingredientService.saveBarcodeMapping) {
            return this.ingredientService
              .saveBarcodeMapping(newItem.ingredientId, {
                barcode: barcodeToSave,
                defaultQuantity: newItem.quantity,
                defaultUnitId: newItem.unit?.id ?? null,
                productName,
              })
              .pipe(
                map(() => createdItem),
                catchError((err) => {
                  console.warn('Failed to save barcode mapping:', err);
                  return of(createdItem);
                }),
              );
          }
          return of(createdItem);
        }),
      )
      .subscribe({
        next: () => {
          this.isSubmitting.set(false);
          this.toastService.showSuccess(
            this.transloco.translate('itemEditor.itemAddedMessage', { name: newItem.name }),
            this.transloco.translate('itemEditor.itemAddedTitle'),
          );
          this.router.navigate([this.returnTo ?? '/inventory/items']);
        },
        error: (err) => {
          this.isSubmitting.set(false);
          const msg = err?.message || this.transloco.translate('itemEditor.addFailed');
          this.submitError.set(msg);
          this.toastService.showError(msg, this.transloco.translate('itemEditor.errorTitle'));
        },
      });
  }

  onCancel(): void {
    if (this.isSubmitting()) return;
    this.router.navigate([this.returnTo ?? '/inventory/items']);
  }
}
