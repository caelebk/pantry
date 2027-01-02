import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  DeliveryProviderDTO,
  RestaurantDeliveryProviderDTO,
} from '@models/delivery-provider.model';
import { OrderType } from '@models/dining.model';
import {
  FulfillmentOptionDTO,
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '@models/restaurant.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  CheckboxRowComponent,
  ConfirmDialogService,
  DialogComponent,
  EmptyStateComponent,
  FormFieldComponent,
  MenuButtonComponent,
  PageHeaderComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SkeletonComponent,
  TooltipComponent,
} from '@ui';
import { formatCents, fromCents, ORDER_TYPE_ICON, toCents } from '@utility/dining';
import { formatShortDate } from '@utility/meal-planner-dates';
import { MenuItem } from 'primeng/api';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { forkJoin } from 'rxjs';
import { APP_CURRENCY } from '../../../core/config/currency';
import { AuthService } from '../../../core/services/auth.service';

export interface DisplayDeliveryOption {
  key: string; // providerId or 'direct'
  isDirect: boolean;
  label: string;
  effectiveFeeCents: number | null;
  baseFeeCents: number | null;
  waivedBySubscription: boolean;
  subscriptionActive: boolean;
  subscriptionName: string | null;
  waiverMinSubtotalCents: number | null;
  menuUrl: string | null;
  link: RestaurantDeliveryProviderDTO | null;
}

const DIRECT_KEY = 'direct';

@Component({
  selector: 'pantry-restaurant-detail-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InputNumberModule,
    InputTextModule,
    SelectModule,
    TranslocoPipe,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    CheckboxRowComponent,
    DialogComponent,
    EmptyStateComponent,
    FormFieldComponent,
    MenuButtonComponent,
    PageHeaderComponent,
    SegmentedControlComponent,
    SkeletonComponent,
    TooltipComponent,
  ],
  templateUrl: './restaurant-detail-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(RestaurantService);
  private readonly providerService = inject(DeliveryProviderService, { optional: true });
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService, { optional: true });

  readonly APP_CURRENCY = APP_CURRENCY;
  readonly orderTypes: readonly OrderType[] = ['restaurant', 'takeout', 'delivery'];

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly restaurantId = signal<string>('');
  readonly restaurant = signal<RestaurantDTO | null>(null);
  readonly dishes = signal<RestaurantDishDTO[]>([]);
  readonly orders = signal<RestaurantOrderSummaryDTO[]>([]);
  readonly kitchenProviders = signal<DeliveryProviderDTO[]>([]);
  readonly draftPrices = signal<Record<string, Partial<Record<OrderType, number | null>>>>({});
  readonly draftProviderPrices = signal<Record<string, Record<string, number | null>>>({});
  readonly editingCell = signal<string | null>(null);
  readonly selectedDeliveryPriceKey = signal<string | null>(null);
  private committingCell: string | null = null;

  readonly isLoading = signal<boolean>(true);
  readonly notFound = signal<boolean>(false);

  // Delivery option add/edit dialog
  readonly deliveryDialogVisible = signal<boolean>(false);
  readonly editingDeliveryKey = signal<string | null>(null);
  readonly deliverySourceKey = signal<string>('');
  readonly deliveryFeeDraft = signal<number | null>(null);
  readonly deliveryWaivedDraft = signal<boolean>(false);
  readonly deliveryMinSubtotalDraft = signal<number | null>(null);
  readonly deliveryMenuUrlDraft = signal<string>('');
  readonly deliveryDialogError = signal<string>('');
  readonly isSavingDelivery = signal<boolean>(false);

  readonly deliveryOptions = computed<DisplayDeliveryOption[]>(() => {
    const rest = this.restaurant();
    if (!rest) return [];
    const items: DisplayDeliveryOption[] = [];

    for (const link of rest.deliveryProviders ?? []) {
      items.push({
        key: link.providerId,
        isDirect: false,
        label: link.providerName,
        effectiveFeeCents: link.effectiveDeliveryFeeCents,
        baseFeeCents: link.deliveryFeeCents,
        waivedBySubscription: link.waivedBySubscription,
        subscriptionActive: link.subscriptionActive,
        subscriptionName: link.subscriptionName,
        waiverMinSubtotalCents: link.waiverMinSubtotalCents,
        menuUrl: link.menuUrl,
        link,
      });
    }

    if (rest.offersDirectDelivery) {
      items.push({
        key: DIRECT_KEY,
        isDirect: true,
        label: this.transloco.translate('dining.restaurants.detail.delivery.directName', {
          name: rest.name,
        }),
        effectiveFeeCents: rest.directDeliveryFeeCents ?? null,
        baseFeeCents: rest.directDeliveryFeeCents ?? null,
        waivedBySubscription: false,
        subscriptionActive: false,
        subscriptionName: null,
        waiverMinSubtotalCents: null,
        menuUrl: rest.directDeliveryUrl ?? null,
        link: null,
      });
    }

    return items.sort((a, b) => {
      if (a.effectiveFeeCents === null && b.effectiveFeeCents === null) {
        return a.label.localeCompare(b.label);
      }
      if (a.effectiveFeeCents === null) return 1;
      if (b.effectiveFeeCents === null) return -1;
      return a.effectiveFeeCents - b.effectiveFeeCents || a.label.localeCompare(b.label);
    });
  });

  readonly lowestFeeKey = computed<string | null>(() => {
    const opts = this.deliveryOptions().filter((o) => o.effectiveFeeCents !== null);
    if (opts.length < 2) return null;
    const minFee = Math.min(...opts.map((o) => o.effectiveFeeCents!));
    const winners = opts.filter((o) => o.effectiveFeeCents === minFee);
    return winners.length === 1 ? winners[0].key : null;
  });

  readonly deliveryPriceSwitcherOptions = computed<SegmentedOption<string>[]>(() =>
    this.deliveryOptions().map((opt) => ({
      value: opt.key,
      label: opt.isDirect
        ? this.transloco.translate('dining.restaurants.detail.delivery.directTag')
        : opt.label,
    })),
  );

  readonly activeDeliveryPriceKey = computed<string | null>(() => {
    const opts = this.deliveryOptions();
    if (opts.length === 0) return null;
    const selected = this.selectedDeliveryPriceKey();
    if (selected && opts.some((o) => o.key === selected)) return selected;
    return opts[0].key;
  });

  readonly addableDeliverySources = computed<{ value: string; label: string }[]>(() => {
    const rest = this.restaurant();
    if (!rest) return [];
    const linkedIds = new Set((rest.deliveryProviders ?? []).map((p) => p.providerId));
    const choices: { value: string; label: string }[] = [];
    if (!rest.offersDirectDelivery) {
      choices.push({
        value: DIRECT_KEY,
        label: this.transloco.translate('dining.restaurants.detail.delivery.dialog.directOption', {
          name: rest.name,
        }),
      });
    }
    for (const provider of this.kitchenProviders()) {
      if (!provider.archived && !linkedIds.has(provider.id)) {
        choices.push({ value: provider.id, label: provider.name });
      }
    }
    return choices;
  });

  readonly showDeliverySection = computed<boolean>(() => {
    const rest = this.restaurant();
    if (!rest) return false;
    const status = rest.fulfillment?.delivery.status;
    if (status === 'available') return true;
    if (status === 'unavailable') return false;
    return Boolean(rest.offersDirectDelivery) || (rest.deliveryProviders?.length ?? 0) > 0;
  });

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const id = params.get('id') || '';
      if (!id) {
        this.notFound.set(true);
        this.isLoading.set(false);
        return;
      }
      this.restaurantId.set(id);
      this.loadAll(id);
    });
  }

  loadAll(id: string): void {
    this.isLoading.set(true);
    this.notFound.set(false);
    forkJoin({
      restaurant: this.service.getById(id),
      dishes: this.service.listDishes(id),
      orders: this.service.listOrders(id, 10),
    }).subscribe({
      next: ({ restaurant, dishes, orders }) => {
        this.restaurant.set(restaurant);
        this.dishes.set(dishes);
        this.orders.set(orders);
        this.seedDraftPrices(dishes);
        this.isLoading.set(false);
      },
      error: () => {
        this.restaurant.set(null);
        this.notFound.set(true);
        this.isLoading.set(false);
      },
    });
    this.providerService?.list(false).subscribe({
      next: (providers) => this.kitchenProviders.set(providers),
      error: () => this.kitchenProviders.set([]),
    });
  }

  private seedDraftPrices(dishes: RestaurantDishDTO[]): void {
    const next: Record<string, Partial<Record<OrderType, number | null>>> = {};
    const nextProvider: Record<string, Record<string, number | null>> = {};
    for (const dish of dishes) {
      next[dish.id] = {
        restaurant: dish.prices.restaurant !== undefined ? fromCents(dish.prices.restaurant) : null,
        takeout: dish.prices.takeout !== undefined ? fromCents(dish.prices.takeout) : null,
        delivery: dish.prices.delivery !== undefined ? fromCents(dish.prices.delivery) : null,
      };
      const provMap: Record<string, number | null> = {};
      for (const [pid, cents] of Object.entries(dish.providerPrices ?? {})) {
        provMap[pid] = fromCents(cents);
      }
      nextProvider[dish.id] = provMap;
    }
    this.draftPrices.set(next);
    this.draftProviderPrices.set(nextProvider);
  }

  fulfillmentOption(type: OrderType): FulfillmentOptionDTO {
    return (
      this.restaurant()?.fulfillment?.[type] ?? {
        status: 'unspecified',
        inferred: false,
      }
    );
  }

  isFulfillmentUnavailable(type: OrderType): boolean {
    return this.fulfillmentOption(type).status === 'unavailable';
  }

  toggleFulfillment(type: OrderType): void {
    const rest = this.restaurant();
    if (!rest || !this.canEdit()) return;
    const current = this.fulfillmentOption(type);
    const nextAvailable = !(current.status === 'available' && !current.inferred);
    const payload =
      type === 'restaurant'
        ? { offersDineIn: nextAvailable }
        : type === 'takeout'
          ? { offersTakeout: nextAvailable }
          : { offersDelivery: nextAvailable };

    this.service.update(rest.id, payload).subscribe({
      next: (updated) => {
        this.restaurant.set(updated);
      },
      error: () => {
        this.toast.showError(
          this.transloco.translate('dining.restaurants.detail.delivery.errors.fulfillment'),
        );
      },
    });
  }

  displayPriceCents(dish: RestaurantDishDTO, orderType: OrderType): number | undefined {
    if (orderType === 'delivery') {
      const key = this.activeDeliveryPriceKey();
      if (key && key !== DIRECT_KEY) {
        return dish.providerPrices?.[key];
      }
    }
    return dish.prices[orderType];
  }

  draftPrice(dishId: string, orderType: OrderType): number | null {
    if (orderType === 'delivery') {
      const key = this.activeDeliveryPriceKey();
      if (key && key !== DIRECT_KEY) {
        return this.draftProviderPrices()[dishId]?.[key] ?? null;
      }
    }
    return this.draftPrices()[dishId]?.[orderType] ?? null;
  }

  setDraftPrice(dishId: string, orderType: OrderType, value: number | null): void {
    if (orderType === 'delivery') {
      const key = this.activeDeliveryPriceKey();
      if (key && key !== DIRECT_KEY) {
        this.draftProviderPrices.update((curr) => ({
          ...curr,
          [dishId]: {
            ...(curr[dishId] ?? {}),
            [key]: value,
          },
        }));
        return;
      }
    }
    this.draftPrices.update((curr) => ({
      ...curr,
      [dishId]: {
        ...(curr[dishId] ?? {}),
        [orderType]: value,
      },
    }));
  }

  isEditingCell(dishId: string, orderType: OrderType): boolean {
    return this.editingCell() === `${dishId}:${orderType}`;
  }

  startPriceEdit(dishId: string, orderType: OrderType): void {
    if (this.isFulfillmentUnavailable(orderType)) return;
    const dish = this.dishes().find((d) => d.id === dishId);
    if (dish) {
      const currentCents = this.displayPriceCents(dish, orderType);
      this.setDraftPrice(
        dishId,
        orderType,
        currentCents !== undefined ? fromCents(currentCents) : null,
      );
    }
    const cellKey = `${dishId}:${orderType}`;
    this.editingCell.set(cellKey);
    setTimeout(() => {
      if (this.editingCell() !== cellKey) return;
      const desktop = document.getElementById(`dish-${dishId}-${orderType}`);
      const mobile = document.getElementById(`dish-m-${dishId}-${orderType}`);
      const target =
        desktop && desktop.offsetParent !== null
          ? desktop
          : mobile && mobile.offsetParent !== null
            ? mobile
            : (desktop ?? mobile);
      target?.focus();
    }, 0);
  }

  cancelPriceEdit(dish: RestaurantDishDTO, orderType: OrderType): void {
    const currentCents = this.displayPriceCents(dish, orderType);
    this.setDraftPrice(
      dish.id,
      orderType,
      currentCents !== undefined ? fromCents(currentCents) : null,
    );
    if (this.isEditingCell(dish.id, orderType)) {
      this.editingCell.set(null);
    }
  }

  commitDishPrice(dish: RestaurantDishDTO, orderType: OrderType): void {
    const cellKey = `${dish.id}:${orderType}`;
    if (this.committingCell === cellKey) return;
    this.committingCell = cellKey;

    const activeProviderKey = orderType === 'delivery' ? this.activeDeliveryPriceKey() : null;
    const isProviderScoped = Boolean(activeProviderKey && activeProviderKey !== DIRECT_KEY);
    const savedCents = isProviderScoped
      ? dish.providerPrices?.[activeProviderKey!]
      : dish.prices[orderType];

    const draft = this.draftPrice(dish.id, orderType);
    if (draft === null || !Number.isFinite(draft) || draft < 0) {
      this.setDraftPrice(
        dish.id,
        orderType,
        savedCents !== undefined ? fromCents(savedCents) : null,
      );
      if (this.editingCell() === cellKey) {
        this.editingCell.set(null);
      }
      this.committingCell = null;
      return;
    }
    const cents = toCents(draft);
    if (this.editingCell() === cellKey) {
      this.editingCell.set(null);
    }
    if (savedCents === cents) {
      this.committingCell = null;
      return;
    }

    const dto = isProviderScoped
      ? { providerPrices: { [activeProviderKey!]: cents } }
      : { prices: { [orderType]: cents } };

    this.service.updateDish(this.restaurantId(), dish.id, dto).subscribe({
      next: (updated) => {
        this.dishes.update((curr) => curr.map((d) => (d.id === updated.id ? updated : d)));
        const nextCents = isProviderScoped
          ? updated.providerPrices?.[activeProviderKey!]
          : updated.prices[orderType];
        this.setDraftPrice(
          updated.id,
          orderType,
          nextCents !== undefined ? fromCents(nextCents) : null,
        );
        this.committingCell = null;
      },
      error: () => {
        this.setDraftPrice(
          dish.id,
          orderType,
          savedCents !== undefined ? fromCents(savedCents) : null,
        );
        this.committingCell = null;
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.dishUpdate'));
      },
    });
  }

  private readonly deliveryOptionMenuItemsMap = computed<Record<string, MenuItem[]>>(() => {
    const map: Record<string, MenuItem[]> = {};
    for (const opt of this.deliveryOptions()) {
      map[opt.key] = [
        {
          label: this.transloco.translate('dining.restaurants.detail.delivery.edit'),
          icon: 'pi pi-pencil',
          command: () => this.openEditDeliveryDialog(opt),
        },
        {
          label: this.transloco.translate('dining.restaurants.detail.delivery.remove'),
          icon: 'pi pi-trash',
          command: () => {
            void this.confirmRemoveDelivery(opt);
          },
        },
      ];
    }
    return map;
  });

  deliveryOptionMenuItems(opt: DisplayDeliveryOption): MenuItem[] {
    return this.deliveryOptionMenuItemsMap()[opt.key] ?? [];
  }

  openAddDeliveryDialog(): void {
    const sources = this.addableDeliverySources();
    this.editingDeliveryKey.set(null);
    this.deliverySourceKey.set(sources[0]?.value ?? '');
    this.deliveryFeeDraft.set(null);
    this.deliveryWaivedDraft.set(false);
    this.deliveryMinSubtotalDraft.set(null);
    this.deliveryMenuUrlDraft.set('');
    this.deliveryDialogError.set('');
    this.deliveryDialogVisible.set(true);
  }

  openEditDeliveryDialog(opt: DisplayDeliveryOption): void {
    this.editingDeliveryKey.set(opt.key);
    this.deliverySourceKey.set(opt.key);
    this.deliveryFeeDraft.set(opt.baseFeeCents !== null ? fromCents(opt.baseFeeCents) : null);
    this.deliveryWaivedDraft.set(opt.waivedBySubscription);
    this.deliveryMinSubtotalDraft.set(
      opt.waiverMinSubtotalCents !== null ? fromCents(opt.waiverMinSubtotalCents) : null,
    );
    this.deliveryMenuUrlDraft.set(opt.menuUrl ?? '');
    this.deliveryDialogError.set('');
    this.deliveryDialogVisible.set(true);
  }

  saveDeliveryOption(): void {
    const rest = this.restaurant();
    const key = this.editingDeliveryKey() ?? this.deliverySourceKey();
    if (!rest || !key || this.isSavingDelivery()) return;

    this.isSavingDelivery.set(true);
    this.deliveryDialogError.set('');

    const feeCents = this.deliveryFeeDraft() !== null ? toCents(this.deliveryFeeDraft()!) : null;
    const menuUrl = this.deliveryMenuUrlDraft().trim() || null;

    if (key === DIRECT_KEY) {
      this.service
        .update(rest.id, {
          offersDirectDelivery: true,
          directDeliveryFeeCents: feeCents,
          directDeliveryUrl: menuUrl,
        })
        .subscribe({
          next: (updated) => {
            this.restaurant.set(updated);
            this.isSavingDelivery.set(false);
            this.deliveryDialogVisible.set(false);
            this.toast.showSuccess(
              this.transloco.translate('dining.restaurants.detail.delivery.toasts.saved', {
                name: this.transloco.translate('dining.restaurants.detail.delivery.directName', {
                  name: updated.name,
                }),
              }),
            );
          },
          error: () => {
            this.isSavingDelivery.set(false);
            this.deliveryDialogError.set(
              this.transloco.translate('dining.restaurants.detail.delivery.errors.save'),
            );
          },
        });
      return;
    }

    if (!this.providerService) {
      this.isSavingDelivery.set(false);
      return;
    }
    const minSubtotalCents =
      this.deliveryWaivedDraft() && this.deliveryMinSubtotalDraft() !== null
        ? toCents(this.deliveryMinSubtotalDraft()!)
        : null;

    this.providerService
      .upsertForRestaurant(rest.id, key, {
        deliveryFeeCents: feeCents,
        waivedBySubscription: this.deliveryWaivedDraft(),
        waiverMinSubtotalCents: minSubtotalCents,
        menuUrl,
      })
      .subscribe({
        next: (saved) => {
          this.isSavingDelivery.set(false);
          this.deliveryDialogVisible.set(false);
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.detail.delivery.toasts.saved', {
              name: saved.providerName,
            }),
          );
          this.service.getById(rest.id).subscribe({
            next: (updated) => this.restaurant.set(updated),
          });
        },
        error: () => {
          this.isSavingDelivery.set(false);
          this.deliveryDialogError.set(
            this.transloco.translate('dining.restaurants.detail.delivery.errors.save'),
          );
        },
      });
  }

  async confirmRemoveDelivery(opt: DisplayDeliveryOption): Promise<void> {
    const rest = this.restaurant();
    if (!rest) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.delivery.removeConfirm.title', {
        name: opt.label,
      }),
      message: this.transloco.translate('dining.restaurants.detail.delivery.removeConfirm.message'),
      acceptLabel: this.transloco.translate(
        'dining.restaurants.detail.delivery.removeConfirm.accept',
      ),
      rejectLabel: this.transloco.translate(
        'dining.restaurants.detail.delivery.removeConfirm.cancel',
      ),
      destructive: true,
    });
    if (!confirmed) return;

    if (opt.isDirect) {
      this.service
        .update(rest.id, {
          offersDirectDelivery: false,
          directDeliveryFeeCents: null,
          directDeliveryUrl: null,
        })
        .subscribe({
          next: (updated) => {
            this.restaurant.set(updated);
            this.toast.showSuccess(
              this.transloco.translate('dining.restaurants.detail.delivery.toasts.removed', {
                name: opt.label,
              }),
            );
          },
          error: () => {
            this.toast.showError(
              this.transloco.translate('dining.restaurants.detail.delivery.errors.remove'),
            );
          },
        });
      return;
    }

    this.providerService?.removeFromRestaurant(rest.id, opt.key).subscribe({
      next: () => {
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.detail.delivery.toasts.removed', {
            name: opt.label,
          }),
        );
        this.service.getById(rest.id).subscribe({
          next: (updated) => this.restaurant.set(updated),
        });
      },
      error: () => {
        this.toast.showError(
          this.transloco.translate('dining.restaurants.detail.delivery.errors.remove'),
        );
      },
    });
  }

  openDish(event: MouseEvent, dish: RestaurantDishDTO): void {
    if (!this.canEdit()) return;
    if (window.getSelection()?.toString()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button, input, select, p-inputnumber')) return;
    void this.router.navigate(['/dining', this.restaurantId(), 'dishes', dish.id, 'edit']);
  }

  async confirmArchive(): Promise<void> {
    const rest = this.restaurant();
    if (!rest) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.archiveConfirm.title', {
        name: rest.name,
      }),
      message: this.transloco.translate('dining.restaurants.detail.archiveConfirm.message'),
      acceptLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.accept'),
      rejectLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.cancel'),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchive(rest.id).subscribe({
      next: (result) => {
        if (result.deleted) {
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.deleted', { name: rest.name }),
          );
          this.router.navigate(['/dining']);
          return;
        }
        this.restaurant.set({ ...rest, archived: true });
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.archived', { name: rest.name }),
        );
      },
      error: () => {
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.archive'));
      },
    });
  }

  restoreRestaurant(): void {
    const rest = this.restaurant();
    if (!rest) return;
    this.service.restore(rest.id).subscribe({
      next: (updated) => {
        this.restaurant.set(updated);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.restored', { name: updated.name }),
        );
      },
      error: () => {
        this.toast.showError(this.transloco.translate('dining.restaurants.errors.restore'));
      },
    });
  }

  orderTypeIcon(orderType: OrderType): string {
    return ORDER_TYPE_ICON[orderType];
  }

  formatDate(dateStr: string): string {
    return formatShortDate(dateStr);
  }

  formatOrderTotal(order: RestaurantOrderSummaryDTO): string {
    return formatCents(order.totalCents, order.currency);
  }

  formatPrice(cents: number | undefined): string {
    if (cents === undefined) {
      return this.transloco.translate('dining.restaurants.detail.dishes.unknownPrice');
    }
    return formatCents(cents);
  }

  formatFee(cents: number | null): string {
    if (cents === null) {
      return this.transloco.translate('dining.restaurants.detail.delivery.feeUnknown');
    }
    return formatCents(cents);
  }
}
