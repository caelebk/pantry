import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { RestaurantsPageComponent } from './restaurants-page.component';

describe('RestaurantsPageComponent', () => {
  let fixture: ComponentFixture<RestaurantsPageComponent>;
  let component: RestaurantsPageComponent;
  let mockService: {
    list: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };
  let mockToast: {
    showError: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
  };

  const activeRestaurants: RestaurantDTO[] = [
    {
      id: 'r1',
      name: 'Pai Northern Thai',
      archived: false,
      dishCount: 4,
      orderCount: 12,
      lastOrderedOn: '2026-12-12',
    },
    {
      id: 'r2',
      name: 'Chipotle',
      archived: false,
      dishCount: 2,
      orderCount: 1,
      lastOrderedOn: null,
    },
  ];

  const withArchived: RestaurantDTO[] = [
    ...activeRestaurants,
    {
      id: 'r3',
      name: 'Old Ramen Spot',
      archived: true,
      dishCount: 1,
      orderCount: 3,
      lastOrderedOn: '2026-09-01',
    },
  ];

  beforeEach(() => {
    mockService = {
      list: vi.fn((includeArchived?: boolean) =>
        of(includeArchived ? withArchived : activeRestaurants),
      ),
      create: vi.fn().mockReturnValue(
        of({
          id: 'r4',
          name: 'Sushi Bar',
          archived: false,
          dishCount: 0,
          orderCount: 0,
          lastOrderedOn: null,
        }),
      ),
    };
    mockToast = { showError: vi.fn(), showSuccess: vi.fn() };

    TestBed.configureTestingModule({
      imports: [
        RestaurantsPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: { isEditorOrOwner: () => true } },
        { provide: RestaurantService, useValue: mockService },
        { provide: ToastService, useValue: mockToast },
      ],
    });

    fixture = TestBed.createComponent(RestaurantsPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders a desktop table with columns, stats, formatted dates, and detail links', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(mockService.list).toHaveBeenCalledWith(false);

    const table = el.querySelector('table');
    expect(table).not.toBeNull();

    const headers = Array.from(table?.querySelectorAll('thead th') ?? []).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual([
      'Restaurant',
      'Options',
      'Dishes',
      'Orders',
      'Last ordered',
      'Status',
    ]);

    expect(table?.textContent).toContain('Pai Northern Thai');
    expect(table?.textContent).toContain('4');
    expect(table?.textContent).toContain('12');
    expect(table?.textContent).toContain('Dec 12');
    expect(table?.textContent).toContain('Chipotle');
    expect(table?.textContent).toContain('Never');

    const detailLink = el.querySelector('a[href="/dining/r1"]');
    expect(detailLink).not.toBeNull();
  });

  it('filters restaurants by search query case-insensitively and resets currentPage to 1', () => {
    component.currentPage.set(2);
    component.searchQuery.set('PAI');
    fixture.detectChanges();

    expect(component.currentPage()).toBe(1);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).not.toContain('Chipotle');
  });

  it('supports segmented status filter (active, all, archived)', () => {
    expect(component.statusFilter()).toBe('active');

    component.onStatusFilterChange('all');
    fixture.detectChanges();
    expect(mockService.list).toHaveBeenCalledWith(true);
    let el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).toContain('Old Ramen Spot');
    expect(el.textContent).toContain('Archived');

    component.onStatusFilterChange('archived');
    fixture.detectChanges();
    expect(mockService.list).toHaveBeenCalledWith(true);
    el = fixture.nativeElement;
    expect(el.textContent).toContain('Old Ramen Spot');
    expect(el.textContent).not.toContain('Pai Northern Thai');

    component.onStatusFilterChange('active');
    fixture.detectChanges();
    expect(mockService.list).toHaveBeenLastCalledWith(false);
    el = fixture.nativeElement;
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).not.toContain('Old Ramen Spot');
  });

  it('sorts restaurants by column with aria-sort state', () => {
    expect(component.sortBy()).toBe('lastOrdered');
    expect(component.sortDirection()).toBe('desc');

    component.toggleSort('name');
    fixture.detectChanges();
    expect(component.ariaSort('name')).toBe('ascending');
    expect(component.displayedRestaurants().map((r) => r.name)).toEqual([
      'Chipotle',
      'Pai Northern Thai',
    ]);

    component.toggleSort('name');
    fixture.detectChanges();
    expect(component.ariaSort('name')).toBe('descending');
    expect(component.displayedRestaurants().map((r) => r.name)).toEqual([
      'Pai Northern Thai',
      'Chipotle',
    ]);

    component.toggleSort('dishes');
    fixture.detectChanges();
    expect(component.displayedRestaurants().map((r) => r.dishCount)).toEqual([4, 2]);

    component.toggleSort('orders');
    fixture.detectChanges();
    expect(component.displayedRestaurants().map((r) => r.orderCount)).toEqual([12, 1]);
  });

  it('displays pagination and slices displayedRestaurants according to currentPage and pageSize', () => {
    const manyRestaurants: RestaurantDTO[] = Array.from({ length: 15 }, (_, i) => ({
      id: `r-${i + 1}`,
      name: `Restaurant ${String(i + 1).padStart(2, '0')}`,
      archived: false,
      dishCount: i + 1,
      orderCount: 15 - i,
      lastOrderedOn: '2026-12-01',
    }));
    mockService.list.mockReturnValue(of(manyRestaurants));
    component.load();
    component.toggleSort('name');
    component.pageSize.set(5);
    component.currentPage.set(2);
    fixture.detectChanges();

    const pagination = fixture.nativeElement.querySelector('pantry-data-table-pagination');
    expect(pagination).not.toBeNull();
    expect(component.displayedRestaurants()).toHaveLength(5);
    expect(component.displayedRestaurants()[0].name).toBe('Restaurant 06');
    expect(component.displayedRestaurants()[4].name).toBe('Restaurant 10');
  });

  it('links Add restaurant CTA to /dining/new', () => {
    const el: HTMLElement = fixture.nativeElement;
    const addLink = el.querySelector('a[href="/dining/new"]');
    expect(addLink).not.toBeNull();
    expect(addLink?.textContent).toContain('Add restaurant');
  });

  it('renders the canonical empty state when there are no restaurants', () => {
    mockService.list.mockReturnValue(of([]));
    component.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      "No restaurants yet. They're saved automatically when you plan a meal out.",
    );
  });

  it('renders load error state with retry button when service.list errors', () => {
    mockService.list.mockReturnValue(throwError(() => new Error('Network error')));
    component.load();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Could not load restaurants');
    expect(el.textContent).toContain('Try again');

    mockService.list.mockReturnValue(of(activeRestaurants));
    const retryButton = Array.from(el.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Try again'),
    );
    expect(retryButton).toBeDefined();
    retryButton?.click();
    fixture.detectChanges();

    expect(el.textContent).toContain('Pai Northern Thai');
  });

  it('filters restaurants by fulfillment option and renders subtle fulfillment icons', () => {
    mockService.list.mockReturnValue(
      of([
        {
          ...activeRestaurants[0],
          fulfillment: {
            restaurant: { status: 'available', inferred: false },
            takeout: { status: 'available', inferred: true },
            delivery: { status: 'unavailable', inferred: false },
          },
        },
        {
          ...activeRestaurants[1],
          fulfillment: {
            restaurant: { status: 'unavailable', inferred: false },
            takeout: { status: 'available', inferred: false },
            delivery: { status: 'available', inferred: false },
          },
        },
      ]),
    );
    component.load();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[aria-label="Dine-in"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Takeout (inferred from past orders)"]')).not.toBeNull();

    component.fulfillmentFilter.set('delivery');
    fixture.detectChanges();
    expect(component.displayedRestaurants().map((r) => r.name)).toEqual(['Chipotle']);

    component.resetFilters();
    fixture.detectChanges();
    expect(component.fulfillmentFilter()).toBe('all');
    expect(component.displayedRestaurants()).toHaveLength(2);
  });
});
