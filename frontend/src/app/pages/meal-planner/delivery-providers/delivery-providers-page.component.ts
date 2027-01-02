import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { DeliveryProviderDTO } from '@models/delivery-provider.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import {
  BadgeComponent,
  DataTablePaginationComponent,
  EmptyStateComponent,
  PageHeaderComponent,
  SearchInputComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SkeletonComponent,
} from '@ui';
import { formatCents } from '@utility/dining';
import { formatShortDate } from '@utility/meal-planner-dates';
import { AuthService } from '../../../core/services/auth.service';

export type ProviderStatusFilter = 'active' | 'all' | 'archived';
export type ProviderSortField = 'name' | 'subscription' | 'fee' | 'restaurants';

@Component({
  selector: 'pantry-delivery-providers-page',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TranslocoPipe,
    BadgeComponent,
    DataTablePaginationComponent,
    EmptyStateComponent,
    PageHeaderComponent,
    SearchInputComponent,
    SegmentedControlComponent,
    SkeletonComponent,
  ],
  templateUrl: './delivery-providers-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeliveryProvidersPageComponent implements OnInit {
  private readonly service = inject(DeliveryProviderService);
  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService, { optional: true });

  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  readonly providers = signal<DeliveryProviderDTO[]>([]);
  readonly isLoading = signal<boolean>(false);
  readonly loadFailed = signal<boolean>(false);
  readonly searchQuery = signal<string>('');
  readonly statusFilter = signal<ProviderStatusFilter>('active');
  readonly sortBy = signal<ProviderSortField>('name');
  readonly sortDirection = signal<'asc' | 'desc'>('asc');
  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(15);

  readonly statusOptions = computed<SegmentedOption<ProviderStatusFilter>[]>(() => [
    { value: 'active', label: this.transloco.translate('dining.providers.filterActive') },
    { value: 'all', label: this.transloco.translate('dining.providers.filterAll') },
    { value: 'archived', label: this.transloco.translate('dining.providers.filterArchived') },
  ]);

  readonly filteredProviders = computed<DeliveryProviderDTO[]>(() => {
    const status = this.statusFilter();
    const query = this.searchQuery().trim().toLocaleLowerCase();
    const field = this.sortBy();
    const dir = this.sortDirection() === 'asc' ? 1 : -1;

    return this.providers()
      .filter((p) => {
        if (status === 'active' && p.archived) return false;
        if (status === 'archived' && !p.archived) return false;
        if (query && !p.name.toLocaleLowerCase().includes(query)) return false;
        return true;
      })
      .sort((a, b) => {
        if (field === 'name') return a.name.localeCompare(b.name) * dir;
        if (field === 'restaurants') {
          const diff = a.restaurantCount - b.restaurantCount;
          return diff !== 0 ? diff * dir : a.name.localeCompare(b.name);
        }
        if (field === 'fee') {
          const aFee = a.defaultDeliveryFeeCents;
          const bFee = b.defaultDeliveryFeeCents;
          if (aFee === null && bFee === null) return a.name.localeCompare(b.name);
          if (aFee === null) return 1;
          if (bFee === null) return -1;
          return aFee !== bFee ? (aFee - bFee) * dir : a.name.localeCompare(b.name);
        }
        // subscription
        const rank = (p: DeliveryProviderDTO): number => {
          if (p.subscriptionStatus === 'active') return 0;
          if (p.subscriptionStatus === 'expiring') return 1;
          if (p.subscriptionStatus === 'expired') return 2;
          return 3;
        };
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff * dir : a.name.localeCompare(b.name);
      });
  });

  readonly displayedProviders = computed<DeliveryProviderDTO[]>(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.filteredProviders().slice(start, start + this.pageSize());
  });

  constructor() {
    effect(() => {
      this.searchQuery();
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
      next: (providers) => {
        this.providers.set(providers);
        this.isLoading.set(false);
      },
      error: () => {
        this.loadFailed.set(true);
        this.isLoading.set(false);
      },
    });
  }

  onStatusFilterChange(status: ProviderStatusFilter): void {
    if (status === this.statusFilter()) return;
    this.statusFilter.set(status);
    this.currentPage.set(1);
    this.load();
  }

  toggleSort(field: ProviderSortField): void {
    if (this.sortBy() === field) {
      this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      this.sortBy.set(field);
      this.sortDirection.set(field === 'restaurants' ? 'desc' : 'asc');
    }
    this.currentPage.set(1);
  }

  ariaSort(field: ProviderSortField): 'ascending' | 'descending' | 'none' {
    if (this.sortBy() !== field) return 'none';
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  openProvider(event: MouseEvent, provider: DeliveryProviderDTO): void {
    const selection = window.getSelection()?.toString();
    if (selection) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button, input, select')) return;
    this.router.navigate(['/dining/providers', provider.id, 'edit']);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.searchQuery.set('');
    if (this.statusFilter() !== 'active') {
      this.statusFilter.set('active');
      this.currentPage.set(1);
      this.load();
    } else {
      this.currentPage.set(1);
    }
  }

  formatFee(cents: number | null): string {
    if (cents === null) return '—';
    return formatCents(cents);
  }

  subscriptionBadgeVariant(provider: DeliveryProviderDTO): 'expiring' | 'expired' | 'neutral' {
    if (provider.subscriptionStatus === 'expiring') return 'expiring';
    if (provider.subscriptionStatus === 'expired') return 'expired';
    return 'neutral';
  }

  subscriptionStatusLabel(provider: DeliveryProviderDTO): string {
    if (provider.subscriptionStatus === 'active') {
      return this.transloco.translate('dining.providers.subActive');
    }
    if (provider.subscriptionStatus === 'expiring') {
      return this.transloco.translate('dining.providers.subExpiring');
    }
    if (provider.subscriptionStatus === 'expired') {
      return this.transloco.translate('dining.providers.subExpired');
    }
    return this.transloco.translate('dining.providers.subNone');
  }

  subscriptionMeta(provider: DeliveryProviderDTO): string {
    if (!provider.hasSubscription) return '';
    if (provider.subscriptionExpiresOn) {
      const date = formatShortDate(provider.subscriptionExpiresOn);
      if (provider.subscriptionStatus === 'expired') {
        return this.transloco.translate('dining.providers.subExpiredOn', { date });
      }
      if (provider.subscriptionAutoRenew) {
        return this.transloco.translate('dining.providers.subRenewsOn', { date });
      }
      return this.transloco.translate('dining.providers.subExpiresOn', { date });
    }
    return provider.subscriptionAutoRenew
      ? this.transloco.translate('dining.providers.subAutoRenew')
      : '';
  }
}
