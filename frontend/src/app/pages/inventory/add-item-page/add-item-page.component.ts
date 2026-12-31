import { CommonModule } from '@angular/common';
import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { AiVisionCapabilityDTO } from '@models/ai.model';
import { BarcodeLookupResponseDTO } from '@models/barcode.model';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Ingredient } from '@models/ingredient.model';
import { ItemPhotoIngredientMatchDTO } from '@models/item-photo-suggestion.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ItemPhotoAssistService } from '@services/item-photo-assist.service';
import { MediaService } from '@services/media.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BarcodeScannerComponent,
  CardComponent,
  FormFieldComponent,
  SpinnerComponent,
} from '@ui';
import { ingredientDetailReturnTo } from '@utility/ingredient-detail-return';
import {
  applyPhotoSuggestion,
  ItemFormSnapshot,
  restorePhotoSnapshot,
} from '@utility/itemUtility/applyPhotoSuggestion';
import { createItemForm, ItemFormControls, toItem } from '@utility/itemUtility/ItemFormUtility';
import { catchError, map, of, Subscription, switchMap, take } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { ItemEditorComponent } from '../inventory-components/item-editor/item-editor.component';

type PhotoAssistState =
  | 'idle'
  | 'uploading'
  | 'reading'
  | 'filled'
  | 'noMatch'
  | 'partial'
  | 'unsupported'
  | 'error';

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
  private readonly authService = inject(AuthService, { optional: true });
  private readonly itemPhotoAssistService = inject(ItemPhotoAssistService);
  private readonly mediaService = inject(MediaService);
  private readonly photoAssistFileInput =
    viewChild<ElementRef<HTMLInputElement>>('photoAssistFileInput');
  private photoAssistSub?: Subscription;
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

  // Photo-assist state
  public visionCapability = signal<AiVisionCapabilityDTO | null>(null);
  public photoAssistState = signal<PhotoAssistState>('idle');
  public photoAssistBusy = computed(() => {
    const state = this.photoAssistState();
    return state === 'uploading' || state === 'reading';
  });
  public photoAssistAvailable = computed(() => {
    if (this.authService?.activeKitchen()?.role === 'viewer') return false;
    return this.visionCapability()?.available === true;
  });
  public photoAssistFilledCount = signal<number>(0);
  public photoAssistFieldHints = signal<Partial<Record<keyof ItemFormControls, string>>>({});
  public photoAssistSnapshot = signal<ItemFormSnapshot | null>(null);
  public photoAssistNoMatchName = signal<string | null>(null);
  public photoAssistSuggestedGroupId = signal<string | null>(null);
  public photoAssistAlternatives = signal<ItemPhotoIngredientMatchDTO[]>([]);
  public photoAssistErrorText = signal<string | null>(null);
  public lastAnalyzedMediaId = signal<string | null>(null);
  public lastProviderName = signal<string>('');
  public usedPrintedExpiryFromPhoto = signal<boolean>(false);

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
    this.loadPhotoAssistCapabilities();
    this.destroyRef.onDestroy(() => {
      this.photoAssistSub?.unsubscribe();
    });
  }

  private loadPhotoAssistCapabilities(): void {
    if (this.authService?.activeKitchen()?.role === 'viewer') {
      this.visionCapability.set(null);
      return;
    }
    this.itemPhotoAssistService
      .getCapabilities()
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (caps) => {
          this.visionCapability.set(caps?.vision ?? null);
          if (caps?.vision?.providerName) {
            this.lastProviderName.set(caps.vision.providerName);
          }
        },
        error: () => {
          this.visionCapability.set(null);
        },
      });
  }

  private applySuggestedExpiry(): void {
    const ing = this.addItemForm.controls.ingredient.value;
    const loc = this.addItemForm.controls.location.value;
    const expCtrl = this.addItemForm.controls.expirationDate;
    if (
      !ing ||
      !loc ||
      expCtrl.dirty ||
      this.usedPrintedExpiryFromPhoto() ||
      !this.ingredientService.getSuggestedExpiry
    ) {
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

  openPhotoAssistFilePicker(): void {
    if (this.isSubmitting() || this.photoAssistBusy() || !this.photoAssistAvailable()) return;
    const input = this.photoAssistFileInput()?.nativeElement;
    if (input) {
      input.value = '';
      input.click();
    }
  }

  onPhotoAssistFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (input) {
      input.value = '';
    }
    if (!file || !this.photoAssistAvailable()) return;

    this.photoAssistSub?.unsubscribe();
    this.clearPhotoAssistFeedback();
    this.photoAssistState.set('uploading');

    this.photoAssistSub = this.mediaService
      .uploadPhoto(file)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (uploaded) => {
          this.addItemForm.patchValue({
            photoId: uploaded.id,
            photoUrl: uploaded.url,
          });
          this.addItemForm.markAsDirty();
          this.analyzeAttachedPhoto(uploaded.id);
        },
        error: () => {
          this.photoAssistErrorText.set(this.transloco.translate('itemPhotoAssist.errorAlert'));
          this.photoAssistState.set('error');
        },
      });
  }

  fillFromAttachedPhoto(): void {
    const mediaId = this.addItemForm.controls.photoId.value;
    if (!mediaId || this.isSubmitting() || this.photoAssistBusy() || !this.photoAssistAvailable()) {
      return;
    }
    this.analyzeAttachedPhoto(mediaId);
  }

  private analyzeAttachedPhoto(mediaId: string): void {
    this.photoAssistSub?.unsubscribe();
    this.clearPhotoAssistFeedback();
    this.lastAnalyzedMediaId.set(mediaId);
    const providerName = this.visionCapability()?.providerName;
    if (providerName) {
      this.lastProviderName.set(providerName);
    }
    this.photoAssistState.set('reading');

    this.photoAssistSub = this.itemPhotoAssistService
      .analyzePhoto(mediaId)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (suggestion) => {
          if (suggestion.provider?.name) {
            this.lastProviderName.set(suggestion.provider.name);
          }
          const result = applyPhotoSuggestion(this.addItemForm, suggestion, {
            ingredients: this.ingredients(),
            units: this.units(),
            locations: this.locations(),
          });
          const hintText = this.transloco.translate('itemPhotoAssist.lowConfidenceHint');
          const hints: Partial<Record<keyof ItemFormControls, string>> = {};
          for (const key of result.lowConfidenceFields) {
            hints[key] = hintText;
          }
          this.photoAssistFieldHints.set(hints);
          this.usedPrintedExpiryFromPhoto.set(result.usedPrintedExpiration);
          this.photoAssistSnapshot.set(result.snapshot);

          if (suggestion.newIngredient) {
            this.photoAssistNoMatchName.set(suggestion.newIngredient.name);
            this.photoAssistSuggestedGroupId.set(
              suggestion.newIngredient.suggestedIngredientGroupId,
            );
            this.photoAssistAlternatives.set((suggestion.alternatives ?? []).slice(0, 3));
            this.photoAssistState.set('noMatch');
          } else if (result.filledFields.length === 0) {
            this.photoAssistState.set('partial');
          } else {
            this.photoAssistFilledCount.set(result.filledFields.length);
            this.photoAssistState.set('filled');
          }
        },
        error: (err: { status?: number }) => {
          if (err?.status === 422) {
            this.photoAssistState.set('unsupported');
            this.itemPhotoAssistService.invalidateCapabilities();
            this.loadPhotoAssistCapabilities();
          } else {
            this.photoAssistErrorText.set(this.transloco.translate('itemPhotoAssist.errorAlert'));
            this.photoAssistState.set('error');
          }
        },
      });
  }

  cancelPhotoAssist(): void {
    this.photoAssistSub?.unsubscribe();
    this.photoAssistSub = undefined;
    this.photoAssistState.set('idle');
  }

  undoPhotoAssist(): void {
    const snapshot = this.photoAssistSnapshot();
    if (snapshot) {
      restorePhotoSnapshot(this.addItemForm, snapshot);
    }
    this.photoAssistSnapshot.set(null);
    this.photoAssistFieldHints.set({});
    this.usedPrintedExpiryFromPhoto.set(false);
    this.photoAssistFilledCount.set(0);
    this.clearPhotoAssistFeedback();
    this.photoAssistState.set('idle');
  }

  openCreateFromPhotoSuggestion(): void {
    if (this.isSubmitting()) return;
    this.quickCreateError.set(null);
    this.newIngredientName.set(
      this.photoAssistNoMatchName() || this.addItemForm.controls.name.value || '',
    );
    const groupId = this.photoAssistSuggestedGroupId();
    const matchedGroup = groupId
      ? (this.ingredientGroups().find((g) => String(g.id) === String(groupId)) ?? null)
      : null;
    this.newIngredientGroup.set(matchedGroup);
    this.newIngredientDefaultUnit.set(this.units()[0] || null);
    this.displayQuickCreateDialog.set(true);
  }

  pickPhotoAlternative(match: ItemPhotoIngredientMatchDTO): void {
    const found = this.ingredients().find((i) => i.id === match.id);
    if (found) {
      this.addItemForm.controls.ingredient.setValue(found);
      this.addItemForm.controls.ingredient.markAsDirty();
    }
    this.photoAssistNoMatchName.set(null);
    this.photoAssistSuggestedGroupId.set(null);
    this.photoAssistAlternatives.set([]);
    this.photoAssistState.set('idle');
  }

  retryPhotoAssist(): void {
    const mediaId = this.lastAnalyzedMediaId();
    if (!mediaId || this.photoAssistBusy()) return;
    this.analyzeAttachedPhoto(mediaId);
  }

  dismissPhotoAssist(): void {
    this.clearPhotoAssistFeedback();
    this.photoAssistFieldHints.set({});
    this.photoAssistState.set('idle');
  }

  private clearPhotoAssistFeedback(): void {
    this.photoAssistErrorText.set(null);
    this.photoAssistNoMatchName.set(null);
    this.photoAssistSuggestedGroupId.set(null);
    this.photoAssistAlternatives.set([]);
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
