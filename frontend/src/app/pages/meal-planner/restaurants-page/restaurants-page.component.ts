import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  CheckboxRowComponent,
  DialogComponent,
  EmptyStateComponent,
  FormFieldComponent,
  PageHeaderComponent,
  SearchInputComponent,
  SkeletonComponent,
} from '@ui';
import { formatShortDate } from '@utility/meal-planner-dates';
import { InputTextModule } from 'primeng/inputtext';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'pantry-restaurants-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InputTextModule,
    TranslocoPipe,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    CheckboxRowComponent,
    DialogComponent,
    EmptyStateComponent,
    FormFieldComponent,
    PageHeaderComponent,
    SearchInputComponent,
    SkeletonComponent,
  ],
  templateUrl: './restaurants-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantsPageComponent implements OnInit {
  private readonly service = inject(RestaurantService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService, { optional: true });

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly restaurants = signal<RestaurantDTO[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly loadFailed = signal<boolean>(false);
  readonly searchQuery = signal<string>('');
  readonly showArchived = signal<boolean>(false);

  readonly addDialogVisible = signal<boolean>(false);
  readonly newRestaurantName = signal<string>('');
  readonly isCreating = signal<boolean>(false);
  readonly addError = signal<string>('');

  readonly filteredRestaurants = computed<RestaurantDTO[]>(() => {
    const query = this.searchQuery().trim().toLocaleLowerCase();
    const list = this.restaurants();
    if (!query) return list;
    return list.filter((r) => r.name.toLocaleLowerCase().includes(query));
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.isLoading.set(true);
    this.loadFailed.set(false);
    this.service.list(this.showArchived()).subscribe({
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

  onShowArchivedChange(checked: boolean): void {
    this.showArchived.set(checked);
    this.load();
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  openAddDialog(): void {
    this.newRestaurantName.set('');
    this.addError.set('');
    this.addDialogVisible.set(true);
  }

  closeAddDialog(): void {
    if (this.isCreating()) return;
    this.addDialogVisible.set(false);
    this.addError.set('');
  }

  createRestaurant(): void {
    const name = this.newRestaurantName().trim();
    if (!name || this.isCreating()) return;

    this.isCreating.set(true);
    this.addError.set('');
    this.service.create({ name }).subscribe({
      next: (created) => {
        this.newRestaurantName.set('');
        this.isCreating.set(false);
        this.addDialogVisible.set(false);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.created', { name: created.name }),
        );
        this.load();
      },
      error: () => {
        this.isCreating.set(false);
        this.addError.set(this.transloco.translate('dining.restaurants.errors.create'));
      },
    });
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
