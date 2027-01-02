import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { RestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { RestaurantFormPageComponent } from './restaurant-form-page.component';

describe('RestaurantFormPageComponent', () => {
  let fixture: ComponentFixture<RestaurantFormPageComponent>;
  let component: RestaurantFormPageComponent;
  let router: Router;
  let mockService: {
    getById: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    deleteOrArchive: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
  };
  let mockConfirm: { confirm: ReturnType<typeof vi.fn> };

  const baseRestaurant: RestaurantDTO = {
    id: 'r1',
    name: 'Pai Northern Thai',
    archived: false,
    dishCount: 2,
    orderCount: 5,
    lastOrderedOn: '2026-12-12',
    fulfillment: {
      restaurant: { status: 'available', inferred: false },
      takeout: { status: 'available', inferred: true },
      delivery: { status: 'unavailable', inferred: false },
    },
    offersDirectDelivery: true,
    directDeliveryFeeCents: 399,
    directDeliveryUrl: 'https://pai.example.com/order',
  };

  function setup(routeId?: string): void {
    const paramMap = routeId ? new Map([['id', routeId]]) : new Map<string, string>();
    TestBed.configureTestingModule({
      imports: [
        RestaurantFormPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(paramMap) } },
        { provide: RestaurantService, useValue: mockService },
        { provide: ToastService, useValue: { showSuccess: vi.fn(), showError: vi.fn() } },
        { provide: ConfirmDialogService, useValue: mockConfirm },
      ],
    });
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(RestaurantFormPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    mockService = {
      getById: vi.fn().mockReturnValue(of(baseRestaurant)),
      create: vi.fn().mockReturnValue(of({ ...baseRestaurant, id: 'r-new', name: 'Sushi Zen' })),
      update: vi.fn().mockImplementation((id: string, dto: Record<string, unknown>) =>
        of({
          ...baseRestaurant,
          id,
          name: (dto['name'] as string) ?? baseRestaurant.name,
        }),
      ),
      deleteOrArchive: vi.fn().mockReturnValue(of({ archived: true })),
      restore: vi.fn().mockReturnValue(of({ ...baseRestaurant, archived: false })),
    };
    mockConfirm = { confirm: vi.fn().mockResolvedValue(true) };
  });

  it('creates a restaurant with name only and navigates to its detail page', () => {
    setup();
    component.name.set('Sushi Zen');
    component.save();

    expect(mockService.create).toHaveBeenCalledWith({ name: 'Sushi Zen' });
    expect(mockService.update).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r-new']);
  });

  it('chains update on create when fulfillment or direct delivery fields are set', () => {
    setup();
    component.name.set('Sushi Zen');
    component.onTakeoutChange(true);
    component.offersDirectDelivery.set(true);
    component.directDeliveryFee.set(4.5);
    component.directDeliveryUrl.set('https://sushi.example.com');
    component.save();

    expect(mockService.create).toHaveBeenCalledWith({ name: 'Sushi Zen' });
    expect(mockService.update).toHaveBeenCalledWith('r-new', {
      offersTakeout: true,
      offersDirectDelivery: true,
      directDeliveryFeeCents: 450,
      directDeliveryUrl: 'https://sushi.example.com',
    });
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r-new']);
  });

  it('renders edit mode following canonical form template with icon-only Archive/Restore and bottom footer', () => {
    setup('r1');
    const el: HTMLElement = fixture.nativeElement;

    expect(component.name()).toBe('Pai Northern Thai');
    expect(component.dineInChecked()).toBe(true);
    expect(component.takeoutInferred()).toBe(true);
    expect(component.deliveryChecked()).toBe(false);
    expect(component.offersDirectDelivery()).toBe(true);
    expect(component.directDeliveryFee()).toBe(3.99);

    const header = el.querySelector('pantry-page-header')!;
    const archiveBtn = header.querySelector(
      'button[aria-label="Archive"]',
    ) as HTMLButtonElement | null;
    expect(archiveBtn).not.toBeNull();
    expect(archiveBtn?.classList.contains('btn-icon')).toBe(true);
    expect(el.querySelector('form button.btn-danger')).toBeNull();

    const footerSubmit = el.querySelector('form button.btn-primary[type="submit"]');
    const footerCancel = el.querySelector('form a.btn-secondary');
    expect(footerSubmit).not.toBeNull();
    expect(footerCancel?.getAttribute('href')).toBe('/dining/r1');
  });

  it('updates restaurant in edit mode and shows inline error on failure', () => {
    setup('r1');
    component.name.set('Pai Downtown');
    component.onDeliveryChange(true);
    component.save();

    expect(mockService.update).toHaveBeenCalledWith('r1', {
      name: 'Pai Downtown',
      offersDelivery: true,
      offersDirectDelivery: true,
      directDeliveryFeeCents: 399,
      directDeliveryUrl: 'https://pai.example.com/order',
    });
    expect(router.navigate).toHaveBeenCalledWith(['/dining', 'r1']);

    mockService.update.mockReturnValue(throwError(() => new Error('Conflict')));
    component.save();
    expect(component.errorMessage()).toBe('Could not rename restaurant.');
  });
});
