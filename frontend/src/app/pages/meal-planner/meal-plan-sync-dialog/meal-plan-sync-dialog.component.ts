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
  MealPlanShoppingDiffItem,
  MealPlanShoppingDiffResponse,
  MealPlanSyncShoppingListItem,
  MealPlanSyncShoppingListResponse,
} from '@models/meal-plan-sync.model';
import { Store } from '@models/store.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CheckboxRowComponent,
  EmptyStateComponent,
  FormFieldComponent,
  SpinnerComponent,
} from '@ui';
import {
  addDays,
  isValidDateString,
  parseLocalDate,
  toDateString,
} from '@utility/meal-planner-dates';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { SelectModule } from 'primeng/select';
import { of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';

export interface EditableSyncItemRow extends MealPlanShoppingDiffItem {
  selected: boolean;
  quantityToBuy: number;
  storeId: string | null;
}

@Component({
  selector: 'pantry-meal-plan-sync-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    CheckboxModule,
    DatePickerModule,
    DialogModule,
    InputNumberModule,
    SelectModule,
    AlertComponent,
    BadgeComponent,
    CheckboxRowComponent,
    EmptyStateComponent,
    FormFieldComponent,
    SpinnerComponent,
  ],
  templateUrl: './meal-plan-sync-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MealPlanSyncDialogComponent {
  private readonly mealPlannerService = inject(MealPlannerService);
  private readonly storeService = inject(StoreService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly visible = input<boolean>(false);
  readonly initialStartDate = input<string>('');
  readonly initialEndDate = input<string>('');

  readonly visibleChange = output<boolean>();
  readonly synced = output<MealPlanSyncShoppingListResponse>();

  readonly dialogStyle = { width: '92vw', maxWidth: '720px' };

  readonly startDate = signal<Date>(parseLocalDate(toDateString(new Date())));
  readonly endDate = signal<Date>(parseLocalDate(addDays(toDateString(new Date()), 6)));
  readonly includeCooked = signal<boolean>(false);

  readonly isLoading = signal<boolean>(false);
  readonly diffError = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly submitError = signal<string | null>(null);

  readonly diffResponse = signal<MealPlanShoppingDiffResponse | null>(null);
  readonly rows = signal<EditableSyncItemRow[]>([]);
  readonly stores = signal<Store[]>([]);

  private wasVisible = false;
  private diffSub?: Subscription;
  private readonly translationsReady = toSignal(this.transloco.selectTranslation());

  readonly startDateStr = computed(() => toDateString(this.startDate()));
  readonly endDateStr = computed(() => toDateString(this.endDate()));

  readonly dateRangeError = computed(() => {
    this.translationsReady();
    if (this.startDateStr() > this.endDateStr()) {
      return this.transloco.translate('MEAL_PLAN_SYNC.DATE_RANGE_ERROR');
    }
    return '';
  });

  readonly selectedCount = computed(
    () => this.rows().filter((r) => r.selected && r.quantityToBuy > 0).length,
  );

  readonly allSelected = computed(() => {
    const list = this.rows();
    return list.length > 0 && list.every((r) => r.selected);
  });

  readonly canSubmit = computed(
    () =>
      !this.isLoading() &&
      !this.isSubmitting() &&
      !this.diffError() &&
      !this.dateRangeError() &&
      this.selectedCount() > 0,
  );

  constructor() {
    effect(() => {
      const isVisible = this.visible();
      if (isVisible && !this.wasVisible) {
        this.wasVisible = true;
        untracked(() => this.initializeAndLoad());
      } else if (!isVisible && this.wasVisible) {
        this.wasVisible = false;
        this.diffSub?.unsubscribe();
      }
    });
  }

  private initializeAndLoad(): void {
    const fallbackStart = this.mealPlannerService.todayDate();
    const rawStart = this.initialStartDate();
    const resolvedStart = rawStart && isValidDateString(rawStart) ? rawStart : fallbackStart;

    const rawEnd = this.initialEndDate();
    const resolvedEnd =
      rawEnd && isValidDateString(rawEnd) && rawEnd >= resolvedStart
        ? rawEnd
        : addDays(resolvedStart, 6);

    this.startDate.set(parseLocalDate(resolvedStart));
    this.endDate.set(parseLocalDate(resolvedEnd));
    this.includeCooked.set(false);
    this.submitError.set(null);
    this.diffError.set(false);
    this.diffResponse.set(null);
    this.rows.set([]);

    this.loadStores();
    this.loadDiff();
  }

  private loadStores(): void {
    this.storeService
      .getStores()
      .pipe(
        catchError(() => of([] as Store[])),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((allStores) => {
        const active = (allStores || [])
          .filter((s) => !s.archived)
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name));
        this.stores.set(active);
      });
  }

  loadDiff(): void {
    if (this.dateRangeError()) {
      this.diffSub?.unsubscribe();
      this.isLoading.set(false);
      return;
    }

    this.diffSub?.unsubscribe();
    this.isLoading.set(true);
    this.diffError.set(false);
    this.submitError.set(null);

    this.diffSub = this.mealPlannerService
      .getShoppingDiff(this.startDateStr(), this.endDateStr(), this.includeCooked())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.diffResponse.set(res);
          this.rows.set(
            (res.items || []).map((item) => ({
              ...item,
              selected: true,
              quantityToBuy: Math.round(item.missingQuantity * 1000) / 1000,
              storeId: item.suggestedStoreId ?? null,
            })),
          );
          this.isLoading.set(false);
        },
        error: (err) => {
          console.error('Failed to load meal plan shopping diff:', err);
          this.diffError.set(true);
          this.isLoading.set(false);
        },
      });
  }

  onStartDateChange(value: Date | null): void {
    if (!value || Number.isNaN(value.getTime())) return;
    this.startDate.set(new Date(value.getFullYear(), value.getMonth(), value.getDate()));
    if (!this.dateRangeError()) {
      this.loadDiff();
    }
  }

  onEndDateChange(value: Date | null): void {
    if (!value || Number.isNaN(value.getTime())) return;
    this.endDate.set(new Date(value.getFullYear(), value.getMonth(), value.getDate()));
    if (!this.dateRangeError()) {
      this.loadDiff();
    }
  }

  onIncludeCookedChange(value: boolean): void {
    this.includeCooked.set(Boolean(value));
    this.loadDiff();
  }

  rowKey(row: EditableSyncItemRow): string {
    return `${row.ingredientId}:${row.unitId ?? row.unitName ?? ''}`;
  }

  toggleAll(): void {
    const next = !this.allSelected();
    this.rows.update((curr) => curr.map((row) => ({ ...row, selected: next })));
  }

  toggleRow(ingredientId: string, selected: boolean): void {
    this.rows.update((curr) =>
      curr.map((row) => (row.ingredientId === ingredientId ? { ...row, selected } : row)),
    );
  }

  updateRowQuantity(ingredientId: string, value: number | null): void {
    const qty = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
    this.rows.update((curr) =>
      curr.map((row) => (row.ingredientId === ingredientId ? { ...row, quantityToBuy: qty } : row)),
    );
  }

  updateRowStore(ingredientId: string, storeId: string | null): void {
    this.rows.update((curr) =>
      curr.map((row) =>
        row.ingredientId === ingredientId ? { ...row, storeId: storeId || null } : row,
      ),
    );
  }

  confirmSync(): void {
    if (!this.canSubmit()) return;

    const payload: MealPlanSyncShoppingListItem[] = this.rows()
      .filter((row) => row.selected && row.quantityToBuy > 0)
      .map((row) => ({
        name: row.ingredientName,
        quantity: Math.round(row.quantityToBuy * 1e6) / 1e6,
        ingredientId: row.ingredientId,
        unitId: row.unitId,
        unitName: row.unitShortName || row.unitName,
        category: row.ingredientGroupName || undefined,
        storeId: row.storeId || null,
      }));

    if (payload.length === 0) return;

    this.isSubmitting.set(true);
    this.submitError.set(null);

    this.mealPlannerService
      .syncToShoppingList(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.isSubmitting.set(false);
          const count = payload.length;
          this.toastService.showSuccess(
            this.transloco.translate(
              count === 1
                ? 'MEAL_PLAN_SYNC.TOAST_SUCCESS_ONE'
                : 'MEAL_PLAN_SYNC.TOAST_SUCCESS_OTHER',
              { count },
            ),
            this.transloco.translate('MEAL_PLAN_SYNC.TOAST_SUCCESS_TITLE'),
          );
          this.synced.emit(res);
          this.closeDialog();
        },
        error: (err) => {
          console.error('Failed to sync meal plan to shopping list:', err);
          this.isSubmitting.set(false);
          this.submitError.set(this.transloco.translate('MEAL_PLAN_SYNC.SUBMIT_ERROR'));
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
