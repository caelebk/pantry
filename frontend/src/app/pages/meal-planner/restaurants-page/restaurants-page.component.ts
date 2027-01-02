import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { OrderType } from '@models/dining.model';
import { RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import {
  BadgeComponent,
  DataTablePaginationComponent,
  EmptyStateComponent,
  FilterSelectComponent,
  FilterSelectOption,
  PageHeaderComponent,
  SearchInputComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SkeletonComponent,
  TooltipComponent,
} from '@ui';
import { ORDER_TYPE_ICON } from '@utility/dining';
import { formatShortDate } from '@utility/meal-planner-dates';
import { AuthService } from '../../../core/services/auth.service';

export type RestaurantStatusFilter = 'active' | 'all' | 'archived';
export type RestaurantSortField = 'name' | 'dishes' | 'orders' | 'lastOrdered';

@Component({
  selector: 'pantry-restaurants-page',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TranslocoPipe,
    BadgeComponent,
    DataTablePaginationComponent,
    EmptyStateComponent,
    FilterSelectComponent,
    PageHeaderComponent,
    SearchInputComponent,
    SegmentedControlComponent,
    SkeletonComponent,
    TooltipComponent,
  ],
  templateUrl: './restaurants-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantsPageComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly service = inject(RestaurantService);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService, { optional: true });

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly restaurants = signal<RestaurantDTO[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly loadFailed = signal<boolean>(false);
  readonly orderTypes: readonly OrderType[] = ['restaurant', 'takeout', 'delivery'];
  readonly searchQuery = signal<string>('');
  readonly statusFilter = signal<RestaurantStatusFilter>('active');
  readonly fulfillmentFilter = signal<'all' | OrderType>('all');
  readonly sortBy = signal<RestaurantSortField>('lastOrdered');
  readonly sortDirection = signal<'asc' | 'desc'>('desc');
  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(15);

  readonly statusOptions = computed<SegmentedOption<RestaurantStatusFilter>[]>(() => [
    { value: 'active', label: this.transloco.translate('dining.restaurants.filterActive') },
    { value: 'all', label: this.transloco.translate('dining.restaurants.filterAll') },
    { value: 'archived', label: this.transloco.translate('dining.restaurants.filterArchived') },
  ]);

  readonly fulfillmentFilterOptions = computed<FilterSelectOption<'all' | OrderType>[]>(() => [
    { value: 'all', label: this.transloco.translate('common.all') },
    { value: 'restaurant', label: this.transloco.translate('dining.common.orderTypes.restaurant') },
    { value: 'takeout', label: this.transloco.translate('dining.common.orderTypes.takeout') },
    { value: 'delivery', label: this.transloco.translate('dining.common.orderTypes.delivery') },
  ]);

  readonly filteredRestaurants = computed<RestaurantDTO[]>(() => {
    const status = this.statusFilter();
    const fulfillment = this.fulfillmentFilter();
    const query = this.searchQuery().trim().toLocaleLowerCase();
    const field = this.sortBy();
    const dir = this.sortDirection() === 'asc' ? 1 : -1;

    const filtered = this.restaurants().filter((r) => {
      if (status === 'active' && r.archived) return false;
      if (status === 'archived' && !r.archived) return false;
      if (fulfillment !== 'all' && r.fulfillment?.[fulfillment]?.status !== 'available') {
        return false;
      }
      if (query && !r.name.toLocaleLowerCase().includes(query)) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (field) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'dishes':
          return (a.dishCount - b.dishCount) * dir || a.name.localeCompare(b.name);
        case 'orders':
          return (a.orderCount - b.orderCount) * dir || a.name.localeCompare(b.name);
        case 'lastOrdered': {
          if (a.lastOrderedOn && b.lastOrderedOn) {
            const dateCmp = a.lastOrderedOn.localeCompare(b.lastOrderedOn) * dir;
            if (dateCmp !== 0) return dateCmp;
          } else if (a.lastOrderedOn && !b.lastOrderedOn) {
            return -1;
          } else if (!a.lastOrderedOn && b.lastOrderedOn) {
            return 1;
          }
          return b.orderCount - a.orderCount || a.name.localeCompare(b.name);
        }
      }
    });
  });

  readonly displayedRestaurants = computed<RestaurantDTO[]>(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.filteredRestaurants().slice(start, start + this.pageSize());
  });

  constructor() {
    effect(() => {
      this.searchQuery();
      this.fulfillmentFilter();
      untracked(() => this.currentPage.set(1));
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    this.service.list(this.statusFilter() !== 'active').subscribe({
      next: (restaurants) => {
        this.restaurants.set(restaurants);
        this.isLoading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.isLoading.set(false);
      },
    });
  }

  onStatusFilterChange(status: RestaurantStatusFilter): void {
    this.statusFilter.set(status);
    this.currentPage.set(1);
    this.load();
  }

  toggleSort(field: RestaurantSortField): void {
    if (this.sortBy() === field) {
      this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      this.sortBy.set(field);
      this.sortDirection.set(field === 'name' ? 'asc' : 'desc');
    }
    this.currentPage.set(1);
  }

  ariaSort(field: RestaurantSortField): 'ascending' | 'descending' | 'none' {
    if (this.sortBy() !== field) return 'none';
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  openRestaurant(event: MouseEvent, restaurant: RestaurantDTO): void {
    if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
    if ((event.target as HTMLElement | null)?.closest('a, button, input, select')) return;
    this.router.navigate(['/dining', restaurant.id]);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.searchQuery.set('');
    this.fulfillmentFilter.set('all');
    if (this.statusFilter() !== 'active') {
      this.onStatusFilterChange('active');
    } else {
      this.currentPage.set(1);
    }
  }

  orderTypeIcon(type: OrderType): string {
    return ORDER_TYPE_ICON[type];
  }

  fulfillmentTooltip(restaurant: RestaurantDTO, type: OrderType): string {
    const opt = restaurant.fulfillment?.[type];
    const typeLabel = this.transloco.translate(`dining.common.orderTypes.${type}`);
    return this.transloco.translate(
      opt?.inferred
        ? 'dining.restaurants.fulfillment.inferredTooltip'
        : 'dining.restaurants.fulfillment.availableTooltip',
      { type: typeLabel },
    );
  }

  formatLastOrdered(date: string | null): string {
    return date
      ? formatShortDate(date)
      : this.transloco.translate('dining.restaurants.neverOrdered');
  }

  dishMeta(restaurant: RestaurantDTO): string {
    return this.transloco.translate(
      restaurant.dishCount === 1
        ? 'dining.restaurants.dishCountOne'
        : 'dining.restaurants.dishCountOther',
      { count: restaurant.dishCount },
    );
  }

  orderMeta(restaurant: RestaurantDTO): string {
    const orders = this.transloco.translate(
      restaurant.orderCount === 1
        ? 'dining.restaurants.orderCountOne'
        : 'dining.restaurants.orderCountOther',
      { count: restaurant.orderCount },
    );
    if (restaurant.lastOrderedOn) {
      return this.transloco.translate('dining.restaurants.metaOrdersWithDate', {
        orders,
        date: formatShortDate(restaurant.lastOrderedOn),
      });
    }
    return this.transloco.translate('dining.restaurants.metaOrdersNoDate', { orders });
  }
}
