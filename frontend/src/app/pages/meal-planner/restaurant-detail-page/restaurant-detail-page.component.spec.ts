import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import {
  RestaurantDishDTO,
  RestaurantDTO,
  RestaurantOrderSummaryDTO,
} from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { RestaurantDetailPageComponent } from './restaurant-detail-page.component';

const mergedTranslations = {
  ...translations,
  dining: {
    ...translations.dining,
    restaurants: {
      archived: 'Archived',
      orderCountOne: '1 order',
      orderCountOther: '{{count}} orders',
      metaOrdersWithDate: '{{orders}} · last on {{date}}',
      metaOrdersNoDate: '{{orders}}',
      detail: {
        back: 'Restaurants',
        rename: 'Rename',
        moreActions: 'Restaurant actions',
        archive: 'Archive',
        restore: 'Restore',
        notFoundTitle: 'Restaurant not found',
        notFoundDescription: 'This restaurant may have been deleted or belongs to another kitchen.',
        renameDialog: {
          title: 'Rename restaurant',
          nameLabel: 'Restaurant name',
          cancel: 'Cancel',
          submit: 'Save',
        },
        archiveConfirm: {
          title: 'Archive "{{name}}"?',
          message:
            'Archived restaurants are hidden from suggestions. Past meals keep their name and totals.',
          accept: 'Archive',
          cancel: 'Cancel',
        },
        dishes: {
          title: 'Dishes',
          addDish: 'Add dish',
          emptyTitle: 'No saved dishes yet',
          emptyDescription:
            'Dishes and their last-paid prices are saved automatically when you log an order, or you can add one now.',
          colDish: 'Dish',
          colActions: 'Actions',
          unknownPrice: '—',
          priceAria: '{{type}} price for {{dish}}',
          dishActions: 'Actions for {{dish}}',
          rename: 'Rename',
          archive: 'Archive',
          addDialog: {
            title: 'Add dish',
            nameLabel: 'Dish name',
            namePlaceholder: 'e.g. Khao soi',
            cancel: 'Cancel',
            submit: 'Add dish',
          },
          renameDialog: {
            title: 'Rename dish',
            nameLabel: 'Dish name',
            cancel: 'Cancel',
            submit: 'Save',
          },
          archiveConfirm: {
            title: 'Archive "{{name}}"?',
            message: 'Past meals keep this dish name and price. You can add it again anytime.',
            accept: 'Archive',
            cancel: 'Cancel',
          },
        },
        orders: {
          title: 'Recent orders',
          emptyTitle: 'No orders yet',
          emptyDescription: 'Orders planned or logged for this restaurant will appear here.',
          openOrder: 'Edit order from {{date}}',
        },
      },
      toasts: {
        renamed: 'Renamed to {{name}}.',
        archived: 'Archived {{name}}.',
        deleted: 'Deleted {{name}}.',
        restored: 'Restored {{name}}.',
        dishAdded: 'Added {{name}}.',
        dishUpdated: 'Updated {{name}}.',
        dishArchived: 'Archived {{name}}.',
        dishDeleted: 'Deleted {{name}}.',
      },
      errors: {
        rename: 'Could not rename restaurant.',
        archive: 'Could not archive restaurant.',
        restore: 'Could not restore restaurant.',
        dishCreate: 'Could not add dish.',
        dishUpdate: 'Could not update dish.',
        dishArchive: 'Could not archive dish.',
        loadDetail: 'Could not load restaurant details.',
      },
    },
  },
};

describe('RestaurantDetailPageComponent', () => {
  let fixture: ComponentFixture<RestaurantDetailPageComponent>;
  let component: RestaurantDetailPageComponent;
  let router: Router;
  let mockService: {
    getById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    deleteOrArchive: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
    listDishes: ReturnType<typeof vi.fn>;
    createDish: ReturnType<typeof vi.fn>;
    updateDish: ReturnType<typeof vi.fn>;
    deleteOrArchiveDish: ReturnType<typeof vi.fn>;
    listOrders: ReturnType<typeof vi.fn>;
  };
  let mockConfirm: { confirm: ReturnType<typeof vi.fn> };
  let mockToast: {
    showError: ReturnType<typeof vi.fn>;
    showSuccess: ReturnType<typeof vi.fn>;
  };

  const baseRestaurant: RestaurantDTO = {
    id: 'r1',
    name: 'Pai Northern Thai',
    archived: false,
    dishCount: 1,
    orderCount: 2,
    lastOrderedOn: '2026-12-12',
  };

  const baseDishes: RestaurantDishDTO[] = [
    {
      id: 'd1',
      restaurantId: 'r1',
      name: 'Khao soi',
      archived: false,
      prices: { restaurant: 1700, delivery: 1950 },
    },
  ];

  const baseOrders: RestaurantOrderSummaryDTO[] = [
    {
      id: 'o1',
      mealPlanId: 'mp-1',
      plannedDate: '2026-12-12',
      mealType: 'Dinner',
      restaurantId: 'r1',
      restaurantName: 'Pai Northern Thai',
      orderType: 'delivery',
      orderedOn: '2026-12-12',
      items: [],
      charges: [],
      subtotalCents: 4000,
      chargesCents: 720,
      totalCents: 4720,
      isTotalManual: false,
      currency: 'USD',
      receiptPhotoId: null,
      source: 'manual',
      notes: null,
    },
  ];

  beforeEach(() => {
    mockService = {
      getById: vi.fn().mockReturnValue(of(baseRestaurant)),
      update: vi.fn().mockReturnValue(of({ ...baseRestaurant, name: 'Pai Downtown' })),
      deleteOrArchive: vi.fn().mockReturnValue(of({ archived: true })),
      restore: vi.fn().mockReturnValue(of({ ...baseRestaurant, archived: false })),
      listDishes: vi.fn().mockReturnValue(of(baseDishes)),
      createDish: vi.fn().mockReturnValue(
        of({
          id: 'd2',
          restaurantId: 'r1',
          name: 'Pad thai',
          archived: false,
          prices: {},
        }),
      ),
      updateDish: vi.fn().mockReturnValue(
        of({
          ...baseDishes[0],
          prices: { ...baseDishes[0].prices, takeout: 1625 },
        }),
      ),
      deleteOrArchiveDish: vi.fn().mockReturnValue(of({ archived: true })),
      listOrders: vi.fn().mockReturnValue(of(baseOrders)),
    };
    mockConfirm = { confirm: vi.fn().mockResolvedValue(true) };
    mockToast = { showError: vi.fn(), showSuccess: vi.fn() };

    TestBed.configureTestingModule({
      imports: [
        RestaurantDetailPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: mergedTranslations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(new Map([['id', 'r1']])) },
        },
        { provide: AuthService, useValue: { isEditorOrOwner: () => true } },
        { provide: RestaurantService, useValue: mockService },
        { provide: ConfirmDialogService, useValue: mockConfirm },
        { provide: ToastService, useValue: mockToast },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(RestaurantDetailPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads restaurant, dishes, and recent 10 orders with links to edit meal', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(mockService.getById).toHaveBeenCalledWith('r1');
    expect(mockService.listDishes).toHaveBeenCalledWith('r1');
    expect(mockService.listOrders).toHaveBeenCalledWith('r1', 10);
    expect(el.textContent).toContain('Pai Northern Thai');
    expect(el.textContent).toContain('Khao soi');
    expect(el.textContent).toContain('Delivery');
    expect(el.textContent).toContain('$47.20');
    const orderLink = el.querySelector('a[href="/meal-planner/plan?mealId=mp-1"]');
    expect(orderLink).not.toBeNull();
  });

  it('saves inline price edits via updateDish', () => {
    component.setDraftPrice('d1', 'takeout', 16.25);
    component.commitDishPrice(baseDishes[0], 'takeout');
    expect(mockService.updateDish).toHaveBeenCalledWith('r1', 'd1', {
      prices: { takeout: 1625 },
    });
  });

  it('renames the restaurant via dialog and update()', () => {
    component.openRenameDialog();
    component.renameValue.set('Pai Downtown');
    component.saveRename();
    expect(mockService.update).toHaveBeenCalledWith('r1', { name: 'Pai Downtown' });
    expect(component.restaurant()?.name).toBe('Pai Downtown');
  });

  it('archives after confirmation explaining past meals keep their name', async () => {
    await component.confirmArchive();
    expect(mockConfirm.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        message: expect.stringContaining('Past meals keep their name'),
      }),
    );
    expect(mockService.deleteOrArchive).toHaveBeenCalledWith('r1');
    expect(component.restaurant()?.archived).toBe(true);
  });

  it('navigates back to list when deleteOrArchive returns deleted: true', async () => {
    mockService.deleteOrArchive.mockReturnValue(of({ deleted: true }));
    await component.confirmArchive();
    expect(router.navigate).toHaveBeenCalledWith(['/meal-planner/restaurants']);
  });

  it('restores an archived restaurant', () => {
    component.restaurant.set({ ...baseRestaurant, archived: true });
    component.restoreRestaurant();
    expect(mockService.restore).toHaveBeenCalledWith('r1');
    expect(component.restaurant()?.archived).toBe(false);
  });

  it('adds a new dish via dialog', () => {
    component.openAddDishDialog();
    component.newDishName.set('Pad thai');
    component.createDish();
    expect(mockService.createDish).toHaveBeenCalledWith('r1', { name: 'Pad thai' });
    expect(component.dishes().some((d) => d.name === 'Pad thai')).toBe(true);
  });

  it('archives a dish after confirmation', async () => {
    await component.confirmArchiveDish(baseDishes[0]);
    expect(mockConfirm.confirm).toHaveBeenCalled();
    expect(mockService.deleteOrArchiveDish).toHaveBeenCalledWith('r1', 'd1');
    expect(component.dishes().length).toBe(0);
  });
});
