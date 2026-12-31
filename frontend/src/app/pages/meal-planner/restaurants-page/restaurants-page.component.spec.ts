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

const mergedTranslations = {
  ...translations,
  dining: {
    ...translations.dining,
    restaurants: {
      title: 'Restaurants',
      addRestaurant: 'Add restaurant',
      searchPlaceholder: 'Search restaurants...',
      searchAria: 'Search restaurants',
      showArchived: 'Show archived',
      archived: 'Archived',
      orderCountOne: '1 order',
      orderCountOther: '{{count}} orders',
      metaOrdersWithDate: '{{orders}} · last on {{date}}',
      metaOrdersNoDate: '{{orders}}',
      viewDetails: 'View details for {{name}}',
      emptyTitle: "No restaurants yet. They're saved automatically when you plan a meal out.",
      emptyDescription: 'Or add a favorite spot now to track dishes and prices.',
      noResultsTitle: 'No matching restaurants',
      noResultsDescription: 'Try a different search or show archived restaurants.',
      clearSearch: 'Clear search',
      loadErrorTitle: 'Could not load restaurants',
      loadErrorDescription: 'Try again to refresh your saved restaurants.',
      retry: 'Try again',
      addDialog: {
        title: 'Add restaurant',
        nameLabel: 'Restaurant name',
        namePlaceholder: 'e.g. Pai Northern Thai',
        cancel: 'Cancel',
        submit: 'Add restaurant',
      },
      toasts: { created: 'Added {{name}}.' },
      errors: {
        load: 'Could not load restaurants.',
        create: 'Could not add restaurant.',
      },
    },
  },
};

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
          langs: { en: mergedTranslations },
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

  it('loads and displays restaurants with order metadata and links to detail pages', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(mockService.list).toHaveBeenCalledWith(false);
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).toContain('12 orders · last on Dec 12');
    expect(el.textContent).toContain('Chipotle');
    expect(el.textContent).toContain('1 order');
    const detailLink = el.querySelector('a[href="/meal-planner/restaurants/r1"]');
    expect(detailLink).not.toBeNull();
  });

  it('filters restaurants by search query', () => {
    component.searchQuery.set('pai');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).not.toContain('Chipotle');
  });

  it('reloads with includeArchived when Show archived is toggled', () => {
    component.onShowArchivedChange(true);
    fixture.detectChanges();
    expect(mockService.list).toHaveBeenCalledWith(true);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Old Ramen Spot');
    expect(el.textContent).toContain('Archived');
  });

  it('opens the add dialog, creates a restaurant, and closes it', () => {
    component.openAddDialog();
    expect(component.addDialogVisible()).toBe(true);
    component.newRestaurantName.set('Sushi Bar');
    component.createRestaurant();
    expect(mockService.create).toHaveBeenCalledWith({ name: 'Sushi Bar' });
    expect(component.addDialogVisible()).toBe(false);
    expect(component.newRestaurantName()).toBe('');
  });

  it('shows inline error in dialog when create fails', () => {
    mockService.create.mockReturnValue(throwError(() => new Error('Duplicate')));
    component.openAddDialog();
    component.newRestaurantName.set('Chipotle');
    component.createRestaurant();
    expect(component.addDialogVisible()).toBe(true);
    expect(component.addError()).toBe('Could not add restaurant.');
  });

  it('renders the canonical empty state when there are no restaurants', () => {
    mockService.list.mockReturnValue(of([]));
    component.load();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      "No restaurants yet. They're saved automatically when you plan a meal out.",
    );
  });
});
