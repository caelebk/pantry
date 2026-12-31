import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  ChargeKind,
  DiningOrderInput,
  DiningOrderSource,
  DiningReceiptSuggestionDTO,
  OrderType,
} from '@models/dining.model';
import { RestaurantDishDTO, RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import {
  AuthImageComponent,
  CardComponent,
  DisclosureComponent,
  FormFieldComponent,
  ImageLightboxComponent,
  QuantityStepperComponent,
  SegmentedControlComponent,
  SegmentedOption,
} from '@ui';
import {
  formatCents,
  fromCents,
  NEGATIVE_CHARGE_KINDS,
  ORDER_TYPE_ICON,
  TIP_PRESETS,
  tipFromPercent,
  toCents,
} from '@utility/dining';
import {
  allocateDiningRowKey,
  applyDiningSuggestion,
  ApplyDiningSuggestionResult,
  computeDiningFormTotals,
  createBlankChargeRow,
  createBlankDishRow,
  createEmptyDiningFormState,
  DiningFormChargeRow,
  DiningFormItemRow,
  DiningFormSnapshot,
  DiningFormState,
  findDishPriceHint,
  fromDiningOrderInput,
  hasDiningUserEntries,
  restoreDiningForm,
  snapshotDiningForm,
  switchFormOrderType,
  toDiningOrderInput,
} from '@utility/dining-form-state';
import { MenuItem } from 'primeng/api';
import {
  AutoCompleteCompleteEvent,
  AutoCompleteModule,
  AutoCompleteSelectEvent,
} from 'primeng/autocomplete';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { MenuModule } from 'primeng/menu';
import { TextareaModule } from 'primeng/textarea';
import { of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { APP_CURRENCY } from '../../../../core/config/currency';

export interface RestaurantAutoCompleteOption {
  kind: 'existing' | 'new';
  restaurant: RestaurantDTO | null;
  label: string;
  name: string;
  isNew: boolean;
}

export interface DishAutoCompleteOption {
  dish: RestaurantDishDTO | null;
  label: string;
  name: string;
  isNew: boolean;
}

type TipSelectionKey =
  | 'none'
  | 'preset-0'
  | 'preset-10'
  | 'preset-15'
  | 'preset-18'
  | 'preset-20'
  | 'custom';
type CustomTipUnit = 'amount' | 'percent';

const ADDABLE_FEE_KINDS: ChargeKind[] = [
  'tax',
  'delivery_fee',
  'service_fee',
  'small_order_fee',
  'bag_fee',
  'utensil_fee',
  'discount',
  'adjustment',
  'other',
];

const ORDER_TYPES: OrderType[] = ['restaurant', 'takeout', 'delivery'];

@Component({
  selector: 'pantry-dining-order-form',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    AutoCompleteModule,
    InputNumberModule,
    InputTextModule,
    MenuModule,
    TextareaModule,
    AuthImageComponent,
    CardComponent,
    DisclosureComponent,
    FormFieldComponent,
    ImageLightboxComponent,
    QuantityStepperComponent,
    SegmentedControlComponent,
  ],
  templateUrl: './dining-order-form.component.html',
  styleUrl: './dining-order-form.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiningOrderFormComponent implements OnInit {
  private readonly transloco = inject(TranslocoService);
  private readonly restaurantService = inject(RestaurantService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly addDishBtn = viewChild<ElementRef<HTMLButtonElement>>('addDishBtn');

  readonly APP_CURRENCY = APP_CURRENCY;
  readonly NEGATIVE_CHARGE_KINDS = NEGATIVE_CHARGE_KINDS;

  /** External/initial value to hydrate the form (e.g. edit mode). */
  readonly value = input<DiningOrderInput | null>(null);
  /** Optional restaurant catalog; when null the component fetches via RestaurantService. */
  readonly restaurants = input<RestaurantDTO[] | null>(null);
  /** Viewer role read-only mode. */
  readonly readonly = input<boolean>(false);
  /** Field keys flagged low-confidence by receipt scan (e.g. 'restaurant', 'item:0', 'charge:tax', 'tip'). */
  readonly lowConfidenceFields = input<ReadonlySet<string> | readonly string[]>([]);
  /** Optional receipt image URL for thumbnail preview and lightbox. */
  readonly receiptPhotoUrl = input<string | null>(null);
  /** Triggers inline validation messages when the parent attempts to submit. */
  readonly showValidation = input<boolean>(false);

  readonly valueChange = output<DiningOrderInput>();
  readonly totalCentsChange = output<number>();
  readonly validityChange = output<boolean>();

  private readonly translationsReady = toSignal(
    this.transloco.langChanges$.pipe(switchMap((lang) => this.transloco.load(lang))),
  );

  readonly state = signal<DiningFormState>(createEmptyDiningFormState('restaurant'));
  private readonly loadedRestaurants = signal<RestaurantDTO[]>([]);
  private readonly restaurantDishes = signal<RestaurantDishDTO[]>([]);

  readonly restaurantSuggestions = signal<RestaurantAutoCompleteOption[]>([]);
  readonly dishSuggestions = signal<DishAutoCompleteOption[]>([]);
  readonly restaurantQuery = signal<string>('');
  readonly creatingRestaurant = signal<boolean>(false);
  readonly restaurantCreateError = signal<string | null>(null);
  readonly newlyCreatedRestaurantName = signal<string | null>(null);
  readonly detailsOpen = signal<boolean>(false);
  readonly lightboxVisible = signal<boolean>(false);

  readonly customTipOpen = signal<boolean>(false);
  readonly customTipUnit = signal<CustomTipUnit>('amount');

  /** Debounced polite live region text for total updates (500ms). */
  readonly liveTotalAnnouncement = signal<string>('');
  private liveAnnounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHydratedRef: DiningOrderInput | null = null;
  private lastLoadedRestaurantId: string | null = null;
  private isEmitting = false;

  readonly availableRestaurants = computed<RestaurantDTO[]>(() => {
    const provided = this.restaurants();
    const list = provided !== null ? provided : this.loadedRestaurants();
    const merged = new Map<string, RestaurantDTO>();
    for (const r of list) merged.set(r.id, r);
    for (const r of this.loadedRestaurants()) {
      if (!merged.has(r.id)) merged.set(r.id, r);
    }
    return [...merged.values()]
      .filter((r) => !r.archived)
      .sort((a, b) => {
        const aDate = a.lastOrderedOn ?? '';
        const bDate = b.lastOrderedOn ?? '';
        if (aDate !== bDate) return bDate.localeCompare(aDate);
        return a.name.localeCompare(b.name);
      });
  });

  readonly hasSavedDishes = computed<boolean>(() =>
    this.restaurantDishes().some((d) => !d.archived),
  );

  readonly lowConfidenceSet = computed<Set<string>>(() => {
    const raw = this.lowConfidenceFields();
    return raw instanceof Set ? new Set(raw) : new Set(raw);
  });

  readonly totals = computed(() => computeDiningFormTotals(this.state()));
  readonly isTotalOnlyMode = computed(() => this.totals().isTotalOnlyMode);

  readonly effectiveReceiptPhotoUrl = computed<string | null>(() => {
    const explicit = this.receiptPhotoUrl();
    if (explicit) return explicit;
    const photoId = this.state().receiptPhotoId;
    return photoId ? `/api/v1/media/${photoId}` : null;
  });

  readonly orderTypeOptions = computed<SegmentedOption<OrderType>[]>(() => {
    this.translationsReady();
    return ORDER_TYPES.map((type) => ({
      value: type,
      label: this.transloco.translate(`dining.common.orderTypes.${type}`),
      icon: `pi ${ORDER_TYPE_ICON[type]}`,
    }));
  });

  readonly tipOptions = computed<SegmentedOption<TipSelectionKey>[]>(() => {
    this.translationsReady();
    const orderType = this.state().orderType;
    const basis = this.totals().tipBasisCents;
    const presets = TIP_PRESETS[orderType];

    const opts: SegmentedOption<TipSelectionKey>[] = presets.map((pct) => {
      if (pct === 0) {
        return {
          value: 'none',
          label: this.transloco.translate('dining.form.noTip'),
        };
      }
      const preview = formatCents(tipFromPercent(basis, pct), APP_CURRENCY);
      return {
        value: `preset-${pct}` as TipSelectionKey,
        label: `${pct}% · ${preview}`,
      };
    });

    if (!presets.includes(0)) {
      opts.unshift({
        value: 'none',
        label: this.transloco.translate('dining.form.noTip'),
      });
    }

    opts.push({
      value: 'custom',
      label: this.transloco.translate('dining.form.customTip'),
    });

    return opts;
  });

  readonly selectedTipOption = computed<TipSelectionKey>(() => {
    const s = this.state();
    if (this.customTipOpen() || s.tipMode === 'custom_amount' || s.tipMode === 'custom_percent') {
      return 'custom';
    }
    if (s.tipMode === 'preset' && s.tipPercent !== null && s.tipPercent > 0) {
      const key = `preset-${s.tipPercent}` as TipSelectionKey;
      if (this.tipOptions().some((opt) => opt.value === key)) {
        return key;
      }
      return 'custom';
    }
    return 'none';
  });

  readonly customTipUnitOptions = computed<SegmentedOption<CustomTipUnit>[]>(() => {
    this.translationsReady();
    return [
      { value: 'amount', label: this.transloco.translate('dining.form.customTipDollar') },
      { value: 'percent', label: this.transloco.translate('dining.form.customTipPercent') },
    ];
  });

  readonly addFeeMenuItems = computed<MenuItem[]>(() => {
    this.translationsReady();
    return ADDABLE_FEE_KINDS.map((kind) => ({
      label: this.transloco.translate(`dining.common.chargeKinds.${kind}`),
      icon: kind === 'discount' ? 'pi pi-minus' : 'pi pi-plus',
      command: () => this.addChargeRow(kind),
    }));
  });

  readonly restaurantError = computed<string | undefined>(() => {
    this.translationsReady();
    if (this.restaurantCreateError()) {
      return this.restaurantCreateError() ?? undefined;
    }
    if (this.showValidation() && this.state().restaurantName.trim().length === 0) {
      return this.transloco.translate('dining.form.restaurantRequired');
    }
    return undefined;
  });

  readonly restaurantHint = computed<string | undefined>(() => {
    this.translationsReady();
    if (this.lowConfidenceSet().has('restaurant')) {
      return this.transloco.translate('dining.form.lowConfidenceHint');
    }
    const createdName = this.newlyCreatedRestaurantName();
    if (
      createdName &&
      createdName.toLocaleLowerCase() === this.state().restaurantName.trim().toLocaleLowerCase()
    ) {
      return this.transloco.translate('dining.form.restaurantAddedHint');
    }
    return undefined;
  });

  readonly isValid = computed<boolean>(() => {
    const s = this.state();
    if (s.restaurantName.trim().length === 0) return false;
    const missingOtherLabel = s.charges.some(
      (c) => c.kind === 'other' && (c.amountDollars ?? 0) > 0 && c.label.trim().length === 0,
    );
    return !missingOtherLabel;
  });

  constructor() {
    effect(() => {
      const incoming = this.value();
      if (incoming && incoming !== this.lastHydratedRef && !this.isEmitting) {
        this.lastHydratedRef = incoming;
        untracked(() => {
          const hydrated = fromDiningOrderInput(incoming);
          this.state.set(hydrated);
          this.restaurantQuery.set(hydrated.restaurantName);
          this.customTipOpen.set(
            hydrated.tipMode === 'custom_amount' || hydrated.tipMode === 'custom_percent',
          );
          if (hydrated.tipMode === 'custom_percent') {
            this.customTipUnit.set('percent');
          } else if (hydrated.tipMode === 'custom_amount') {
            this.customTipUnit.set('amount');
          }
          if (hydrated.notes.trim().length > 0 || hydrated.receiptPhotoId) {
            this.detailsOpen.set(true);
          }
          if (hydrated.restaurantId) {
            this.loadDishesForRestaurant(hydrated.restaurantId);
          }
          this.validityChange.emit(this.isValid());
          this.totalCentsChange.emit(this.totals().totalCents);
        });
      }
    });

    effect(() => {
      const totalCents = this.totals().totalCents;
      untracked(() => {
        this.totalCentsChange.emit(totalCents);
        this.scheduleLiveTotalAnnouncement(totalCents);
      });
    });

    effect(() => {
      const valid = this.isValid();
      untracked(() => {
        this.validityChange.emit(valid);
      });
    });

    this.destroyRef.onDestroy(() => {
      if (this.liveAnnounceTimer !== null) {
        clearTimeout(this.liveAnnounceTimer);
      }
    });
  }

  ngOnInit(): void {
    if (this.restaurants() === null) {
      this.fetchRestaurants();
    }
    const currentId = this.state().restaurantId;
    if (currentId) {
      this.loadDishesForRestaurant(currentId);
    }
  }

  // ---- Public API for WP7 (receipt scan UI) ----

  applySuggestion(
    suggestion: DiningReceiptSuggestionDTO,
    mode: 'fillEmpty' | 'replace',
  ): ApplyDiningSuggestionResult {
    const result = applyDiningSuggestion(this.state(), suggestion, mode);
    this.state.set(result.next);
    this.restaurantQuery.set(result.next.restaurantName);
    this.customTipOpen.set(
      result.next.tipMode === 'custom_amount' || result.next.tipMode === 'custom_percent',
    );
    if (result.next.tipMode === 'custom_percent') {
      this.customTipUnit.set('percent');
    } else if (result.next.tipMode === 'custom_amount') {
      this.customTipUnit.set('amount');
    }
    if (result.next.restaurantId) {
      this.loadDishesForRestaurant(result.next.restaurantId);
    }
    this.emitChange();
    return result;
  }

  getSnapshot(): DiningFormSnapshot {
    return snapshotDiningForm(this.state());
  }

  restore(snapshot: DiningFormSnapshot): void {
    const restored = restoreDiningForm(snapshot);
    this.state.set(restored);
    this.restaurantQuery.set(restored.restaurantName);
    this.customTipOpen.set(
      restored.tipMode === 'custom_amount' || restored.tipMode === 'custom_percent',
    );
    if (restored.tipMode === 'custom_percent') {
      this.customTipUnit.set('percent');
    } else if (restored.tipMode === 'custom_amount') {
      this.customTipUnit.set('amount');
    }
    if (restored.restaurantId) {
      this.loadDishesForRestaurant(restored.restaurantId);
    } else {
      this.restaurantDishes.set([]);
      this.lastLoadedRestaurantId = null;
    }
    this.emitChange();
  }

  getOrderInput(): DiningOrderInput {
    return toDiningOrderInput(this.state());
  }

  getOrderType(): OrderType {
    return this.state().orderType;
  }

  getRestaurantId(): string | null {
    return this.state().restaurantId;
  }

  setReceiptPhoto(photoId: string | null, source: DiningOrderSource = 'receipt_scan'): void {
    this.state.update((curr) => ({
      ...curr,
      receiptPhotoId: photoId,
      source: photoId ? source : curr.source,
    }));
    if (photoId) {
      this.detailsOpen.set(true);
    }
    this.emitChange();
  }

  addCharge(charge: {
    kind: ChargeKind;
    label?: string | null;
    amountCents: number;
    ratePercent?: number | null;
  }): void {
    const row: DiningFormChargeRow = {
      key: allocateDiningRowKey(),
      kind: charge.kind,
      label: charge.label?.trim() ?? '',
      amountDollars: fromCents(charge.amountCents),
      ratePercent: charge.ratePercent ?? null,
      suggested: false,
    };
    this.state.update((curr) => ({
      ...curr,
      charges: [...curr.charges, row],
      touched: true,
    }));
    this.emitChange();
  }

  hasUserEntries(): boolean {
    return hasDiningUserEntries(this.state());
  }

  // ---- Order type ----

  onOrderTypeChange(orderType: OrderType | undefined): void {
    if (!orderType || this.readonly()) return;
    this.state.update((curr) =>
      switchFormOrderType(curr, orderType, this.restaurantDishes(), true),
    );
    this.emitChange();
  }

  // ---- Restaurant autocomplete ----

  filterRestaurants(event: AutoCompleteCompleteEvent | { query: string }): void {
    const query = (event.query ?? '').trim();
    const lower = query.toLocaleLowerCase();
    const matches = this.availableRestaurants().filter(
      (r) => !lower || r.name.toLocaleLowerCase().includes(lower),
    );
    const options: RestaurantAutoCompleteOption[] = matches.map((restaurant) => ({
      kind: 'existing',
      restaurant,
      label: restaurant.name,
      name: restaurant.name,
      isNew: false,
    }));

    const hasExactMatch = matches.some((r) => r.name.toLocaleLowerCase() === lower);
    if (query.length > 0 && !hasExactMatch) {
      options.push({
        kind: 'new',
        restaurant: null,
        label: this.transloco.translate('dining.form.addRestaurantOption', { name: query }),
        name: query,
        isNew: true,
      });
    }
    this.restaurantSuggestions.set(options);
  }

  onRestaurantModelChange(value: string | RestaurantAutoCompleteOption | null): void {
    if (this.readonly()) return;
    if (value && typeof value === 'object') {
      this.selectRestaurant(value);
      return;
    }
    const name = typeof value === 'string' ? value : '';
    this.restaurantQuery.set(name);
    this.restaurantCreateError.set(null);
    if (
      this.newlyCreatedRestaurantName() &&
      this.newlyCreatedRestaurantName()!.toLocaleLowerCase() !== name.trim().toLocaleLowerCase()
    ) {
      this.newlyCreatedRestaurantName.set(null);
    }
    this.state.update((curr) => {
      const stillMatches =
        curr.restaurantId &&
        this.availableRestaurants().some(
          (r) =>
            r.id === curr.restaurantId &&
            r.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
        );
      return {
        ...curr,
        restaurantId: stillMatches ? curr.restaurantId : null,
        restaurantName: name,
        touched: true,
      };
    });
    if (!this.state().restaurantId) {
      this.restaurantDishes.set([]);
      this.lastLoadedRestaurantId = null;
    }
    this.emitChange();
  }

  onRestaurantSelected(event: AutoCompleteSelectEvent): void {
    const option = event.value as RestaurantAutoCompleteOption;
    if (option) {
      this.selectRestaurant(option);
    }
  }

  selectRestaurant(option: RestaurantAutoCompleteOption): void {
    if (this.readonly()) return;
    const cleanName = option.name.trim();
    this.restaurantCreateError.set(null);
    this.restaurantQuery.set(cleanName);
    this.restaurantSuggestions.set([]);

    if (option.isNew) {
      this.newlyCreatedRestaurantName.set(null);
      this.state.update((curr) => ({
        ...curr,
        restaurantId: null,
        restaurantName: cleanName,
        touched: true,
      }));
      this.restaurantDishes.set([]);
      this.lastLoadedRestaurantId = null;
      this.emitChange();

      if (cleanName.length > 0 && typeof this.restaurantService?.create === 'function') {
        this.creatingRestaurant.set(true);
        this.restaurantService
          .create({ name: cleanName })
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: (created) => {
              this.creatingRestaurant.set(false);
              this.loadedRestaurants.update((list) => [
                ...list.filter((r) => r.id !== created.id),
                created,
              ]);
              this.state.update((curr) => ({
                ...curr,
                restaurantId: created.id,
                restaurantName: created.name,
                touched: true,
              }));
              this.restaurantQuery.set(created.name);
              this.newlyCreatedRestaurantName.set(created.name);
              this.emitChange();
            },
            error: () => {
              this.creatingRestaurant.set(false);
              const existing = this.availableRestaurants().find(
                (r) => r.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase(),
              );
              if (existing) {
                this.state.update((curr) => ({
                  ...curr,
                  restaurantId: existing.id,
                  restaurantName: existing.name,
                  touched: true,
                }));
                this.restaurantQuery.set(existing.name);
                this.loadDishesForRestaurant(existing.id);
                this.emitChange();
                return;
              }
              this.restaurantCreateError.set(
                this.transloco.translate('dining.form.restaurantCreateError'),
              );
            },
          });
      }
      return;
    }

    this.newlyCreatedRestaurantName.set(null);
    this.state.update((curr) => ({
      ...curr,
      restaurantId: option.restaurant?.id ?? null,
      restaurantName: cleanName,
      touched: true,
    }));
    if (option.restaurant?.id) {
      this.loadDishesForRestaurant(option.restaurant.id);
    } else {
      this.restaurantDishes.set([]);
      this.lastLoadedRestaurantId = null;
    }
    this.emitChange();
  }

  // ---- Dishes ----

  filterDishes(event: AutoCompleteCompleteEvent | { query: string }): void {
    const query = (event.query ?? '').trim().toLocaleLowerCase();
    const active = this.restaurantDishes().filter((d) => !d.archived);
    const filtered = active.filter((d) => !query || d.name.toLocaleLowerCase().includes(query));
    this.dishSuggestions.set(
      filtered.map((dish) => ({
        dish,
        label: dish.name,
        name: dish.name,
        isNew: false,
      })),
    );
  }

  addDishRow(focusNew = false): void {
    if (this.readonly()) return;
    const row = createBlankDishRow();
    this.state.update((curr) => ({
      ...curr,
      items: [...curr.items, row],
      touched: true,
    }));
    this.emitChange();
    if (focusNew) {
      const nextIndex = this.state().items.length - 1;
      setTimeout(() => this.focusDishName(nextIndex), 0);
    }
  }

  removeDishRow(key: number, index: number): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      items: curr.items.filter((item) => item.key !== key),
      touched: true,
    }));
    this.emitChange();
    const remaining = this.state().items.length;
    if (remaining === 0) {
      this.focusAddDishButton();
    } else {
      this.focusDishName(Math.max(0, index - 1));
    }
  }

  onDishNameModelChange(key: number, value: string | DishAutoCompleteOption | null): void {
    if (this.readonly()) return;
    if (value && typeof value === 'object' && value.dish) {
      this.selectDish(key, value);
      return;
    }
    const name = typeof value === 'string' ? value : (value?.name ?? '');
    this.updateDishName(key, name);
  }

  onDishSelected(key: number, event: AutoCompleteSelectEvent): void {
    const option = event.value as DishAutoCompleteOption;
    if (option) {
      this.selectDish(key, option);
    }
  }

  selectDish(key: number, option: DishAutoCompleteOption): void {
    if (this.readonly()) return;
    const orderType = this.state().orderType;
    const hint = option.dish ? findDishPriceHint(option.dish, orderType) : null;
    this.state.update((curr) => ({
      ...curr,
      items: curr.items.map((row) => {
        if (row.key !== key) return row;
        return {
          ...row,
          dishId: option.dish?.id ?? null,
          name: option.name,
          unitPriceDollars: hint?.sameType ? fromCents(hint.priceCents) : null,
          priceTouched: false,
          priceHint: hint,
        };
      }),
      touched: true,
    }));
    this.emitChange();
  }

  updateDishName(key: number, name: string): void {
    this.state.update((curr) => ({
      ...curr,
      items: curr.items.map((row) => {
        if (row.key !== key) return row;
        const dishChanged = row.dishId && row.name !== name;
        return {
          ...row,
          name,
          dishId: dishChanged ? null : row.dishId,
          priceHint: dishChanged ? null : row.priceHint,
        };
      }),
      touched: true,
    }));
    this.emitChange();
  }

  updateDishQuantity(key: number, quantity: number): void {
    if (this.readonly()) return;
    const clamped = Math.min(99, Math.max(1, Math.round(quantity || 1)));
    this.state.update((curr) => ({
      ...curr,
      items: curr.items.map((row) => (row.key === key ? { ...row, quantity: clamped } : row)),
      touched: true,
    }));
    this.emitChange();
  }

  updateDishPrice(key: number, price: number | null): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      items: curr.items.map((row) =>
        row.key === key
          ? {
              ...row,
              unitPriceDollars: price,
              priceTouched: true,
            }
          : row,
      ),
      touched: true,
    }));
    this.emitChange();
  }

  onDishPriceKeydown(event: KeyboardEvent, index: number): void {
    if (this.readonly() || event.key !== 'Enter') return;
    const items = this.state().items;
    if (index === items.length - 1) {
      event.preventDefault();
      this.addDishRow(true);
    }
  }

  dishOptionPricePreview(dish: RestaurantDishDTO | null): string | null {
    if (!dish?.prices) return null;
    const priceCents = dish.prices[this.state().orderType];
    if (typeof priceCents !== 'number' || !Number.isFinite(priceCents) || priceCents <= 0) {
      return null;
    }
    return formatCents(priceCents, APP_CURRENCY);
  }

  dishLineTotalCents(row: DiningFormItemRow): number {
    return toCents(row.unitPriceDollars) * Math.max(1, row.quantity);
  }

  dishHint(row: DiningFormItemRow, index?: number): string | null {
    if (index !== undefined && this.lowConfidenceSet().has(`item:${index}`)) {
      return this.transloco.translate('dining.form.lowConfidenceHint');
    }
    const hint = row.priceHint;
    if (!hint) return null;
    const amount = formatCents(hint.priceCents, APP_CURRENCY);
    const orderTypeLabel = this.transloco.translate(`dining.common.orderTypes.${hint.orderType}`);
    return this.transloco.translate(
      hint.sameType ? 'dining.form.lastPaidSame' : 'dining.form.lastPaidOther',
      { amount, orderType: orderTypeLabel },
    );
  }

  // ---- Fees & tax ----

  addChargeRow(kind: ChargeKind): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      charges: [...curr.charges, createBlankChargeRow(kind, false)],
      touched: true,
    }));
    this.emitChange();
  }

  removeChargeRow(key: number): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      charges: curr.charges.filter((c) => c.key !== key),
      touched: true,
    }));
    this.emitChange();
  }

  updateChargeLabel(key: number, label: string): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      charges: curr.charges.map((c) => (c.key === key ? { ...c, label } : c)),
      touched: true,
    }));
    this.emitChange();
  }

  updateChargeAmount(key: number, amountDollars: number | null): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      charges: curr.charges.map((c) =>
        c.key === key ? { ...c, amountDollars, suggested: false } : c,
      ),
      touched: true,
    }));
    this.emitChange();
  }

  isEditableChargeLabel(kind: ChargeKind): boolean {
    return kind === 'tax' || kind === 'other';
  }

  chargeKindLabel(charge: DiningFormChargeRow): string {
    if (charge.label.trim().length > 0 && !this.isEditableChargeLabel(charge.kind)) {
      return charge.label.trim();
    }
    return this.transloco.translate(`dining.common.chargeKinds.${charge.kind}`);
  }

  chargeRowError(charge: DiningFormChargeRow): string | undefined {
    if (
      this.showValidation() &&
      charge.kind === 'other' &&
      (charge.amountDollars ?? 0) > 0 &&
      charge.label.trim().length === 0
    ) {
      return this.transloco.translate('dining.form.feeLabelRequired');
    }
    return undefined;
  }

  isChargeLowConfidence(charge: DiningFormChargeRow): boolean {
    const low = this.lowConfidenceSet();
    return low.has(`charge:${charge.key}`) || low.has(`charge:${charge.kind}`);
  }

  // ---- Tip ----

  onTipSelectionChange(option: TipSelectionKey | undefined): void {
    if (!option || this.readonly()) return;
    if (option === 'none') {
      this.customTipOpen.set(false);
      this.state.update((curr) => ({
        ...curr,
        tipMode: 'none',
        tipPercent: null,
        tipAmountDollars: null,
        touched: true,
      }));
      this.emitChange();
      return;
    }
    if (option === 'custom') {
      this.selectCustomTip();
      return;
    }
    const pct = Number(option.replace('preset-', ''));
    if (Number.isFinite(pct)) {
      this.selectTipPreset(pct);
    }
  }

  selectTipPreset(pct: number): void {
    if (this.readonly()) return;
    this.customTipOpen.set(false);
    if (pct <= 0) {
      this.state.update((curr) => ({
        ...curr,
        tipMode: 'none',
        tipPercent: null,
        tipAmountDollars: null,
        touched: true,
      }));
    } else {
      this.state.update((curr) => ({
        ...curr,
        tipMode: 'preset',
        tipPercent: pct,
        tipAmountDollars: null,
        touched: true,
      }));
    }
    this.emitChange();
  }

  selectCustomTip(): void {
    if (this.readonly()) return;
    this.customTipOpen.set(true);
    const unit = this.customTipUnit();
    this.state.update((curr) => ({
      ...curr,
      tipMode: unit === 'percent' ? 'custom_percent' : 'custom_amount',
      tipPercent: unit === 'percent' ? (curr.tipPercent ?? null) : null,
      tipAmountDollars: unit === 'amount' ? (curr.tipAmountDollars ?? null) : null,
      touched: true,
    }));
    this.emitChange();
  }

  setCustomTipUnit(unit: CustomTipUnit | undefined): void {
    if (!unit || this.readonly()) return;
    this.customTipUnit.set(unit);
    this.customTipOpen.set(true);
    this.state.update((curr) => ({
      ...curr,
      tipMode: unit === 'percent' ? 'custom_percent' : 'custom_amount',
      touched: true,
    }));
    this.emitChange();
  }

  setCustomTipAmount(amountDollars: number | null): void {
    if (this.readonly()) return;
    this.customTipOpen.set(true);
    this.customTipUnit.set('amount');
    this.state.update((curr) => ({
      ...curr,
      tipMode: 'custom_amount',
      tipPercent: null,
      tipAmountDollars: amountDollars,
      touched: true,
    }));
    this.emitChange();
  }

  setCustomTipPercent(percent: number | null): void {
    if (this.readonly()) return;
    this.customTipOpen.set(true);
    this.customTipUnit.set('percent');
    this.state.update((curr) => ({
      ...curr,
      tipMode: 'custom_percent',
      tipPercent: percent,
      tipAmountDollars: null,
      touched: true,
    }));
    this.emitChange();
  }

  // ---- Total-only & notes ----

  onManualTotalChange(dollars: number | null): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      manualTotalDollars: dollars,
      touched: true,
    }));
    this.emitChange();
  }

  onNotesChange(notes: string): void {
    if (this.readonly()) return;
    this.state.update((curr) => ({
      ...curr,
      notes,
      touched: true,
    }));
    this.emitChange();
  }

  formatCurrency(cents: number): string {
    return formatCents(cents, APP_CURRENCY);
  }

  formatSignedFees(cents: number): string {
    if (cents < 0) {
      return `−${formatCents(Math.abs(cents), APP_CURRENCY)}`;
    }
    return formatCents(cents, APP_CURRENCY);
  }

  openLightbox(): void {
    if (this.effectiveReceiptPhotoUrl()) {
      this.lightboxVisible.set(true);
    }
  }

  // ---- Internal helpers ----

  private fetchRestaurants(): void {
    if (typeof this.restaurantService?.list !== 'function') return;
    this.restaurantService
      .list(false)
      .pipe(
        catchError(() => of([] as RestaurantDTO[])),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((list) => {
        this.loadedRestaurants.set(list);
      });
  }

  private loadDishesForRestaurant(restaurantId: string): void {
    if (restaurantId === this.lastLoadedRestaurantId) return;
    if (typeof this.restaurantService?.listDishes !== 'function') return;
    this.lastLoadedRestaurantId = restaurantId;
    this.restaurantService
      .listDishes(restaurantId, false)
      .pipe(
        catchError(() => of([] as RestaurantDishDTO[])),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((dishes) => {
        if (this.state().restaurantId === restaurantId) {
          this.restaurantDishes.set(dishes);
        }
      });
  }

  private emitChange(): void {
    const payload = toDiningOrderInput(this.state());
    this.isEmitting = true;
    this.lastHydratedRef = payload;
    this.valueChange.emit(payload);
    this.isEmitting = false;
  }

  private scheduleLiveTotalAnnouncement(totalCents: number): void {
    if (this.liveAnnounceTimer !== null) {
      clearTimeout(this.liveAnnounceTimer);
    }
    this.liveAnnounceTimer = setTimeout(() => {
      const formatted = this.formatCurrency(totalCents);
      this.liveTotalAnnouncement.set(
        this.transloco.translate('dining.form.totalLive', { amount: formatted }),
      );
      this.liveAnnounceTimer = null;
    }, 500);
  }

  private focusDishName(index: number): void {
    const inputs = this.hostRef.nativeElement.querySelectorAll<HTMLInputElement>(
      '[data-testid="dining-dish-name-input"] input, input[data-testid="dining-dish-name-input"]',
    );
    inputs[index]?.focus();
  }

  private focusAddDishButton(): void {
    this.addDishBtn()?.nativeElement?.focus();
  }
}
