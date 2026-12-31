import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  CookMissingIngredientDTO,
  CookPreviewItemDTO,
  CookPreviewResponseDTO,
  CookRecipeRequestDTO,
  CookRecipeResponseDTO,
} from '@models/cooking.model';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { Location } from '@models/location.model';
import { Unit } from '@models/unit.model';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { RecipeService } from '@services/recipe.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import { AlertComponent, BadgeComponent, FormFieldComponent, SpinnerComponent } from '@ui';
import { parseItemDate } from '@utility/itemUtility/ItemMapper';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { forkJoin, of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';

export interface EditableDeductionRow extends CookPreviewItemDTO {
  deductQuantity: number;
  selected: boolean;
}

const EXPIRING_SOON_DAYS = 7;

function defaultLeftoverExpiryDate(): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + 3);
  return date;
}

function toIsoCalendarDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

@Component({
  selector: 'pantry-cook-recipe-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    CheckboxModule,
    DatePickerModule,
    DialogModule,
    InputNumberModule,
    InputTextModule,
    SelectModule,
    AlertComponent,
    BadgeComponent,
    FormFieldComponent,
    SpinnerComponent,
  ],
  templateUrl: './cook-recipe-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookRecipeDialogComponent {
  private readonly recipeService = inject(RecipeService);
  private readonly itemService = inject(ItemService);
  private readonly locationService = inject(LocationService);
  private readonly unitService = inject(UnitService);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly visible = input<boolean>(false);
  readonly recipeId = input<string | null>(null);
  readonly recipeName = input<string>('');
  readonly mealPlanId = input<string | null>(null);
  readonly initialServingsMultiplier = input<number>(1);

  readonly visibleChange = output<boolean>();
  readonly cooked = output<CookRecipeResponseDTO>();

  readonly step = signal<'preview' | 'result'>('preview');
  readonly isLoadingPreview = signal<boolean>(false);
  readonly previewError = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly submitError = signal<string | null>(null);

  readonly servingsMultiplier = signal<number>(1);
  readonly preview = signal<CookPreviewResponseDTO | null>(null);
  readonly deductionRows = signal<EditableDeductionRow[]>([]);

  readonly saveLeftovers = signal<boolean>(false);
  readonly leftoverLabel = signal<string>('');
  readonly leftoverQuantity = signal<number | null>(1);
  readonly leftoverUnitId = signal<number | null>(null);
  readonly leftoverLocationId = signal<number | null>(null);
  readonly leftoverExpirationDate = signal<Date | null>(defaultLeftoverExpiryDate());
  readonly leftoverValidationAttempted = signal<boolean>(false);

  readonly locations = signal<Location[]>([]);
  readonly units = signal<Unit[]>([]);

  readonly cookResult = signal<CookRecipeResponseDTO | null>(null);
  readonly lowStockItems = signal<LowStockIngredientDTO[]>([]);
  readonly addingLowStockId = signal<string | null>(null);

  private wasVisible = false;
  private previewSub?: Subscription;
  private readonly translationsReady = toSignal(this.transloco.selectTranslation());

  readonly dialogTitle = computed(() => {
    this.translationsReady();
    const name = this.preview()?.recipeName || this.recipeName();
    return this.transloco.translate(
      this.step() === 'result' ? 'COOKING.RESULT_TITLE' : 'COOKING.DIALOG_TITLE',
      { name },
    );
  });

  readonly servingsHint = computed(() => {
    this.translationsReady();
    const base = this.preview()?.baseServings;
    if (!base || base <= 0) return '';
    return this.transloco.translate(
      base === 1 ? 'COOKING.SERVINGS_MULTIPLIER_HINT_SINGLE' : 'COOKING.SERVINGS_MULTIPLIER_HINT',
      { servings: base },
    );
  });

  readonly leftoverQuantityError = computed(() => {
    this.translationsReady();
    if (!this.leftoverValidationAttempted() || !this.saveLeftovers()) return '';
    const qty = this.leftoverQuantity();
    return typeof qty === 'number' && Number.isFinite(qty) && qty > 0
      ? ''
      : this.transloco.translate('COOKING.LEFTOVER_QUANTITY_ERROR');
  });

  readonly leftoverUnitError = computed(() => {
    this.translationsReady();
    if (!this.leftoverValidationAttempted() || !this.saveLeftovers()) return '';
    return this.leftoverUnitId() ? '' : this.transloco.translate('COOKING.LEFTOVER_UNIT_ERROR');
  });

  readonly leftoverLocationError = computed(() => {
    this.translationsReady();
    if (!this.leftoverValidationAttempted() || !this.saveLeftovers()) return '';
    return this.leftoverLocationId()
      ? ''
      : this.transloco.translate('COOKING.LEFTOVER_LOCATION_ERROR');
  });

  readonly leftoverUnitLabel = computed(() => {
    const item = this.cookResult()?.leftoverItem;
    if (!item) return '';
    const unit = this.units().find((u) => u.id === item.unitId);
    return unit?.shortName || unit?.name || '';
  });

  constructor() {
    effect(() => {
      const isVisible = this.visible();
      const id = this.recipeId();
      if (isVisible && id && !this.wasVisible) {
        this.wasVisible = true;
        untracked(() => this.initializeAndLoad(id));
      } else if (!isVisible && this.wasVisible) {
        this.wasVisible = false;
        this.previewSub?.unsubscribe();
      }
    });
  }

  private initializeAndLoad(recipeId: string): void {
    const initialScale = this.initialServingsMultiplier();
    const effectiveScale =
      typeof initialScale === 'number' && Number.isFinite(initialScale) && initialScale > 0
        ? initialScale
        : 1;

    this.step.set('preview');
    this.submitError.set(null);
    this.cookResult.set(null);
    this.lowStockItems.set([]);
    this.addingLowStockId.set(null);
    this.saveLeftovers.set(false);
    this.leftoverValidationAttempted.set(false);
    this.servingsMultiplier.set(effectiveScale);
    this.leftoverQuantity.set(1);
    this.leftoverExpirationDate.set(defaultLeftoverExpiryDate());
    this.leftoverLabel.set(
      this.recipeName()
        ? this.transloco.translate('COOKING.LEFTOVER_LABEL_DEFAULT', { name: this.recipeName() })
        : '',
    );

    this.loadReferenceOptions();
    this.loadPreview(recipeId, effectiveScale);
  }

  private loadReferenceOptions(): void {
    if (this.locations().length > 0 && this.units().length > 0) {
      this.ensureLeftoverDefaults();
      return;
    }

    forkJoin({
      locations: this.locationService.getLocations().pipe(catchError(() => of([] as Location[]))),
      units: this.unitService.getUnits().pipe(catchError(() => of([] as Unit[]))),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ locations, units }) => {
        this.locations.set(locations);
        this.units.set(units);
        this.ensureLeftoverDefaults();
      });
  }

  private ensureLeftoverDefaults(): void {
    const locs = this.locations();
    if (!this.leftoverLocationId() && locs.length > 0) {
      const fridge = locs.find((l) => l.name.toLowerCase().includes('fridge'));
      this.leftoverLocationId.set((fridge ?? locs[0]).id);
    }

    const unitList = this.units();
    if (!this.leftoverUnitId() && unitList.length > 0) {
      const preferred =
        unitList.find((u) =>
          ['piece', 'pc', 'serving', 'portion'].includes(u.name.toLowerCase()),
        ) ??
        unitList.find((u) => u.type.toLowerCase() === 'count') ??
        unitList[0];
      this.leftoverUnitId.set(preferred.id);
    }
  }

  loadPreview(recipeId = this.recipeId(), multiplier = this.servingsMultiplier()): void {
    if (!recipeId) return;
    this.previewSub?.unsubscribe();
    this.isLoadingPreview.set(true);
    this.previewError.set(false);

    this.previewSub = this.recipeService
      .previewCook(recipeId, multiplier)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.preview.set(res);
          this.deductionRows.set(
            res.deductions.map((d) => ({
              ...d,
              deductQuantity: d.deductQuantity,
              selected: d.selected,
            })),
          );
          if (!this.leftoverLabel() && res.recipeName) {
            this.leftoverLabel.set(
              this.transloco.translate('COOKING.LEFTOVER_LABEL_DEFAULT', {
                name: res.recipeName,
              }),
            );
          }
          this.isLoadingPreview.set(false);
        },
        error: (err) => {
          console.error('Failed to load cook preview:', err);
          this.previewError.set(true);
          this.isLoadingPreview.set(false);
        },
      });
  }

  onMultiplierChange(value: number | null): void {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return;
    this.servingsMultiplier.set(value);
    this.loadPreview(this.recipeId(), value);
  }

  toggleDeductionRow(itemId: string, selected: boolean): void {
    this.deductionRows.update((rows) =>
      rows.map((row) => (row.itemId === itemId ? { ...row, selected } : row)),
    );
  }

  updateDeductionQuantity(itemId: string, value: number | null): void {
    const qty = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
    this.deductionRows.update((rows) =>
      rows.map((row) => (row.itemId === itemId ? { ...row, deductQuantity: qty } : row)),
    );
  }

  isExpiringSoon(expirationDate: string | null): boolean {
    if (!expirationDate) return false;
    const expiry = parseItemDate(expirationDate);
    if (Number.isNaN(expiry.getTime())) return false;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = (expiry.getTime() - today.getTime()) / (24 * 60 * 60 * 1000);
    return diffDays <= EXPIRING_SOON_DAYS;
  }

  formatExpiryDate(expirationDate: string | null): string {
    if (!expirationDate) return '';
    const date = parseItemDate(expirationDate);
    if (Number.isNaN(date.getTime())) return expirationDate;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  missingMessage(missing: CookMissingIngredientDTO): string {
    const unit = missing.unitShortName || missing.unitName || '';
    if (missing.reason === 'unconvertible') {
      return this.transloco.translate('COOKING.MISSING_REASON_UNCONVERTIBLE', {
        name: missing.ingredientName,
        required: missing.requiredQuantity,
        unit,
      });
    }
    if (missing.reason === 'insufficient') {
      return this.transloco.translate('COOKING.MISSING_REASON_INSUFFICIENT', {
        name: missing.ingredientName,
        shortfall: missing.shortfallQuantity,
        unit,
      });
    }
    return this.transloco.translate('COOKING.MISSING_REASON_MISSING', {
      name: missing.ingredientName,
      shortfall: missing.shortfallQuantity,
      unit,
    });
  }

  confirmCook(): void {
    const recipeId = this.recipeId();
    if (!recipeId || this.isSubmitting()) return;

    if (this.saveLeftovers()) {
      const qty = this.leftoverQuantity();
      const validQty = typeof qty === 'number' && Number.isFinite(qty) && qty > 0;
      if (!validQty || !this.leftoverUnitId() || !this.leftoverLocationId()) {
        this.leftoverValidationAttempted.set(true);
        return;
      }
    }

    const deductions = this.deductionRows()
      .filter((row) => row.selected && row.deductQuantity > 0)
      .map((row) => ({
        itemId: row.itemId,
        quantity: Math.round(row.deductQuantity * 1e6) / 1e6,
      }));

    const expDate = this.leftoverExpirationDate();
    const payload: CookRecipeRequestDTO = {
      servingsMultiplier: this.servingsMultiplier(),
      deductions,
      ...(this.mealPlanId() ? { mealPlanId: this.mealPlanId() } : {}),
      ...(this.saveLeftovers()
        ? {
            leftover: {
              enabled: true,
              label: this.leftoverLabel().trim() || undefined,
              quantity: Number(this.leftoverQuantity()),
              unitId: this.leftoverUnitId()!,
              locationId: this.leftoverLocationId()!,
              expirationDate: expDate ? toIsoCalendarDate(expDate) : undefined,
            },
          }
        : { leftover: { enabled: false } }),
    };

    this.isSubmitting.set(true);
    this.submitError.set(null);

    this.recipeService
      .cookRecipe(recipeId, payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.isSubmitting.set(false);
          this.itemService.invalidateCache();
          this.cooked.emit(res);

          const recipeLabel = this.preview()?.recipeName || this.recipeName();
          this.toastService.showSuccess(
            this.transloco.translate('COOKING.TOAST_SUCCESS_MESSAGE', { name: recipeLabel }),
            this.transloco.translate('COOKING.TOAST_SUCCESS_TITLE'),
          );

          if (res.lowStockIngredients.length > 0) {
            this.cookResult.set(res);
            this.lowStockItems.set(res.lowStockIngredients);
            this.step.set('result');
          } else {
            this.closeDialog();
          }
        },
        error: (err) => {
          console.error('Failed to log cooked recipe:', err);
          this.isSubmitting.set(false);
          this.submitError.set(this.transloco.translate('COOKING.SUBMIT_ERROR'));
        },
      });
  }

  onAddLowStockToShoppingList(item: LowStockIngredientDTO): void {
    if (item.alreadyOnShoppingList || this.addingLowStockId() === item.ingredientId) return;
    const roundedDeficit = Math.round(item.deficitQuantity * 1000) / 1000;
    this.addingLowStockId.set(item.ingredientId);

    this.shoppingListService
      .createItem({
        ingredientId: item.ingredientId,
        name: item.ingredientName,
        category: item.ingredientGroupName || 'General',
        quantity: roundedDeficit > 0 ? roundedDeficit : 1,
        unit: item.parLevelUnitShortName || item.parLevelUnitName || 'pcs',
        source: 'low_stock',
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.addingLowStockId.set(null);
          this.lowStockItems.update((curr) =>
            curr.map((entry) =>
              entry.ingredientId === item.ingredientId
                ? { ...entry, alreadyOnShoppingList: true }
                : entry,
            ),
          );
          this.shoppingListService.loadItemsFromBackend();
          this.toastService.showSuccess(
            this.transloco.translate('HOME.LOW_STOCK.ADDED_TOAST_MESSAGE', {
              name: item.ingredientName,
            }),
            this.transloco.translate('HOME.LOW_STOCK.ADDED_TOAST_TITLE'),
          );
        },
        error: (err) => {
          this.addingLowStockId.set(null);
          if (err?.status === 409) {
            this.lowStockItems.update((curr) =>
              curr.map((entry) =>
                entry.ingredientId === item.ingredientId
                  ? { ...entry, alreadyOnShoppingList: true }
                  : entry,
              ),
            );
            this.toastService.showInfo(
              this.transloco.translate('HOME.LOW_STOCK.ALREADY_ON_LIST_MESSAGE', {
                name: item.ingredientName,
              }),
            );
            return;
          }
          console.error('Failed to add low-stock staple to shopping list:', err);
          this.toastService.showError(
            this.transloco.translate('HOME.LOW_STOCK.ADD_FAILED_MESSAGE', {
              name: item.ingredientName,
            }),
          );
        },
      });
  }

  onDialogVisibleChange(nextVisible: boolean): void {
    if (!nextVisible && this.isSubmitting()) return;
    this.visibleChange.emit(nextVisible);
  }

  closeDialog(): void {
    if (this.isSubmitting()) return;
    this.visibleChange.emit(false);
  }
}
