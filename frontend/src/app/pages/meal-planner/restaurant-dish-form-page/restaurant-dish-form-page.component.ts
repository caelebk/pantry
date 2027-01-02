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
import { RestaurantDeliveryProviderDTO } from '@models/delivery-provider.model';
import { OrderType } from '@models/dining.model';
import {
  CreateRestaurantDishDTO,
  RestaurantDishDTO,
  RestaurantDTO,
  UpdateRestaurantDishDTO,
} from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  CardComponent,
  ConfirmDialogService,
  EmptyStateComponent,
  FormFieldComponent,
  PageHeaderComponent,
  SkeletonComponent,
  TooltipComponent,
} from '@ui';
import { fromCents, toCents } from '@utility/dining';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { forkJoin } from 'rxjs';
import { APP_CURRENCY } from '../../../core/config/currency';

const ALL_ORDER_TYPES: OrderType[] = ['restaurant', 'takeout', 'delivery'];

@Component({
  selector: 'pantry-restaurant-dish-form-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InputNumberModule,
    InputTextModule,
    TranslocoPipe,
    AlertComponent,
    CardComponent,
    EmptyStateComponent,
    FormFieldComponent,
    PageHeaderComponent,
    SkeletonComponent,
    TooltipComponent,
  ],
  templateUrl: './restaurant-dish-form-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantDishFormPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(RestaurantService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly APP_CURRENCY = APP_CURRENCY;

  readonly restaurantId = signal<string>('');
  readonly dishId = signal<string | null>(null);
  readonly restaurant = signal<RestaurantDTO | null>(null);
  readonly existingDish = signal<RestaurantDishDTO | null>(null);
  readonly isEditMode = computed(() => this.dishId() !== null);

  readonly backLink = computed(() => {
    const id = this.restaurantId();
    return id ? ['/dining', id] : ['/dining'];
  });

  readonly isLoading = signal<boolean>(true);
  readonly notFound = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly errorMessage = signal<string>('');

  readonly name = signal<string>('');
  private readonly orderTypePrices = signal<Record<OrderType, number | null>>({
    restaurant: null,
    takeout: null,
    delivery: null,
  });
  private readonly providerPrices = signal<Record<string, number | null>>({});

  readonly visibleOrderTypes = computed<OrderType[]>(() => {
    const fulfillment = this.restaurant()?.fulfillment;
    if (!fulfillment) return ALL_ORDER_TYPES;
    return ALL_ORDER_TYPES.filter((type) => fulfillment[type]?.status !== 'unavailable');
  });

  readonly deliveryAvailable = computed(() => {
    const fulfillment = this.restaurant()?.fulfillment;
    return !fulfillment || fulfillment.delivery?.status !== 'unavailable';
  });

  readonly linkedProviders = computed<RestaurantDeliveryProviderDTO[]>(() => {
    if (!this.deliveryAvailable()) return [];
    return this.restaurant()?.deliveryProviders ?? [];
  });

  readonly canSubmit = computed<boolean>(() => Boolean(this.name().trim()) && !this.isSaving());

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const restId = params.get('id') ?? '';
      const dishId = params.get('dishId');
      this.restaurantId.set(restId);
      this.dishId.set(dishId);
      if (!restId) {
        this.notFound.set(true);
        this.isLoading.set(false);
        return;
      }
      this.load(restId, dishId);
    });
  }

  private load(restaurantId: string, dishId: string | null): void {
    this.isLoading.set(true);
    this.notFound.set(false);
    this.errorMessage.set('');

    if (!dishId) {
      this.service.getById(restaurantId).subscribe({
        next: (rest) => {
          this.restaurant.set(rest);
          this.existingDish.set(null);
          this.name.set('');
          this.orderTypePrices.set({ restaurant: null, takeout: null, delivery: null });
          this.providerPrices.set({});
          this.isLoading.set(false);
        },
        error: () => {
          this.notFound.set(true);
          this.isLoading.set(false);
        },
      });
      return;
    }

    forkJoin({
      restaurant: this.service.getById(restaurantId),
      dishes: this.service.listDishes(restaurantId),
    }).subscribe({
      next: ({ restaurant, dishes }) => {
        const dish = dishes.find((d) => d.id === dishId) ?? null;
        this.restaurant.set(restaurant);
        if (!dish) {
          this.notFound.set(true);
          this.isLoading.set(false);
          return;
        }
        this.existingDish.set(dish);
        this.name.set(dish.name);
        this.orderTypePrices.set({
          restaurant:
            dish.prices.restaurant !== undefined ? fromCents(dish.prices.restaurant) : null,
          takeout: dish.prices.takeout !== undefined ? fromCents(dish.prices.takeout) : null,
          delivery: dish.prices.delivery !== undefined ? fromCents(dish.prices.delivery) : null,
        });
        const nextProviderPrices: Record<string, number | null> = {};
        for (const [providerId, cents] of Object.entries(dish.providerPrices ?? {})) {
          nextProviderPrices[providerId] = fromCents(cents);
        }
        this.providerPrices.set(nextProviderPrices);
        this.isLoading.set(false);
      },
      error: () => {
        this.notFound.set(true);
        this.isLoading.set(false);
      },
    });
  }

  orderTypeLabelKey(type: OrderType): string {
    if (type === 'delivery' && this.linkedProviders().length > 0) {
      return 'dining.dishes.form.directDeliveryPrice';
    }
    return `dining.common.orderTypes.${type}`;
  }

  orderTypePrice(type: OrderType): number | null {
    return this.orderTypePrices()[type];
  }

  setOrderTypePrice(type: OrderType, value: number | null): void {
    this.orderTypePrices.update((curr) => ({ ...curr, [type]: value }));
  }

  providerPrice(providerId: string): number | null {
    return this.providerPrices()[providerId] ?? null;
  }

  setProviderPrice(providerId: string, value: number | null): void {
    this.providerPrices.update((curr) => ({ ...curr, [providerId]: value }));
  }

  save(): void {
    if (!this.canSubmit()) return;
    const restId = this.restaurantId();
    const dishId = this.dishId();
    const trimmedName = this.name().trim();

    this.isSaving.set(true);
    this.errorMessage.set('');

    if (!dishId) {
      const prices: Partial<Record<OrderType, number>> = {};
      for (const type of this.visibleOrderTypes()) {
        const val = this.orderTypePrices()[type];
        if (val !== null && val !== undefined) {
          prices[type] = toCents(val);
        }
      }
      const providerPrices: Record<string, number> = {};
      for (const provider of this.linkedProviders()) {
        const val = this.providerPrices()[provider.providerId];
        if (val !== null && val !== undefined) {
          providerPrices[provider.providerId] = toCents(val);
        }
      }
      const dto: CreateRestaurantDishDTO = { name: trimmedName };
      if (Object.keys(prices).length > 0) dto.prices = prices;
      if (Object.keys(providerPrices).length > 0) dto.providerPrices = providerPrices;

      this.service.createDish(restId, dto).subscribe({
        next: (created) => {
          this.isSaving.set(false);
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.dishAdded', {
              name: created.name,
            }),
          );
          void this.router.navigate(['/dining', restId]);
        },
        error: () => {
          this.isSaving.set(false);
          this.errorMessage.set(this.transloco.translate('dining.dishes.form.errors.create'));
        },
      });
      return;
    }

    const existing = this.existingDish();
    const prices: Partial<Record<OrderType, number | null>> = {};
    for (const type of this.visibleOrderTypes()) {
      const val = this.orderTypePrices()[type];
      if (val !== null && val !== undefined) {
        prices[type] = toCents(val);
      } else if (existing?.prices[type] !== undefined) {
        prices[type] = null;
      }
    }
    const providerPrices: Record<string, number | null> = {};
    for (const provider of this.linkedProviders()) {
      const val = this.providerPrices()[provider.providerId];
      if (val !== null && val !== undefined) {
        providerPrices[provider.providerId] = toCents(val);
      } else if (existing?.providerPrices?.[provider.providerId] !== undefined) {
        providerPrices[provider.providerId] = null;
      }
    }

    const dto: UpdateRestaurantDishDTO = { name: trimmedName };
    if (Object.keys(prices).length > 0) dto.prices = prices;
    if (Object.keys(providerPrices).length > 0) dto.providerPrices = providerPrices;

    this.service.updateDish(restId, dishId, dto).subscribe({
      next: (updated) => {
        this.isSaving.set(false);
        this.toast.showSuccess(
          this.transloco.translate('dining.dishes.form.toasts.updated', { name: updated.name }),
        );
        void this.router.navigate(['/dining', restId]);
      },
      error: () => {
        this.isSaving.set(false);
        this.errorMessage.set(this.transloco.translate('dining.dishes.form.errors.update'));
      },
    });
  }

  async confirmArchive(): Promise<void> {
    const restId = this.restaurantId();
    const dish = this.existingDish();
    if (!restId || !dish) return;

    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.dishes.archiveConfirm.title', {
        name: dish.name,
      }),
      message: this.transloco.translate('dining.restaurants.detail.dishes.archiveConfirm.message'),
      acceptLabel: this.transloco.translate(
        'dining.restaurants.detail.dishes.archiveConfirm.accept',
      ),
      rejectLabel: this.transloco.translate(
        'dining.restaurants.detail.dishes.archiveConfirm.cancel',
      ),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchiveDish(restId, dish.id).subscribe({
      next: (result) => {
        const key = result.deleted
          ? 'dining.restaurants.toasts.dishDeleted'
          : 'dining.restaurants.toasts.dishArchived';
        this.toast.showSuccess(this.transloco.translate(key, { name: dish.name }));
        void this.router.navigate(['/dining', restId]);
      },
      error: () => {
        this.errorMessage.set(this.transloco.translate('dining.restaurants.errors.dishArchive'));
      },
    });
  }
}
