import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { DeliveryProviderFormPageComponent } from './delivery-provider-form-page.component';

describe('DeliveryProviderFormPageComponent', () => {
  let fixture: ComponentFixture<DeliveryProviderFormPageComponent>;
  let component: DeliveryProviderFormPageComponent;
  let router: Router;
  let mockService: {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    getById: ReturnType<typeof vi.fn>;
    deleteOrArchive: ReturnType<typeof vi.fn>;
    restore: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockService = {
      create: vi.fn().mockReturnValue(
        of({
          id: 'p1',
          name: 'Uber Eats',
          subscriptionName: 'Uber One',
          hasSubscription: true,
          subscriptionStartsOn: null,
          subscriptionExpiresOn: null,
          subscriptionAutoRenew: true,
          subscriptionStatus: 'active',
          subscriptionActive: true,
          defaultDeliveryFeeCents: 399,
          defaultServiceFeePercent: 15,
          archived: false,
          restaurantCount: 0,
        }),
      ),
      update: vi.fn(),
      getById: vi.fn(),
      deleteOrArchive: vi.fn(),
      restore: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [
        DeliveryProviderFormPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(new Map()) } },
        { provide: DeliveryProviderService, useValue: mockService },
        { provide: ToastService, useValue: { showSuccess: vi.fn(), showError: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn().mockResolvedValue(true) } },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(DeliveryProviderFormPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('creates a delivery provider with subscription details', () => {
    component.name.set('Uber Eats');
    component.defaultDeliveryFee.set(3.99);
    component.defaultServiceFeePercent.set(15);
    component.hasSubscription.set(true);
    component.subscriptionName.set('Uber One');
    component.subscriptionAutoRenew.set(true);
    component.save();

    expect(mockService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Uber Eats',
        defaultDeliveryFeeCents: 399,
        defaultServiceFeePercent: 15,
        hasSubscription: true,
        subscriptionName: 'Uber One',
        subscriptionAutoRenew: true,
      }),
    );
    expect(router.navigate).toHaveBeenCalledWith(['/dining/providers']);
  });

  it('blocks submit when subscription start date is after expiry date', () => {
    component.name.set('DoorDash');
    component.hasSubscription.set(true);
    component.subscriptionStartsOn.set(new Date(2027, 5, 1));
    component.subscriptionExpiresOn.set(new Date(2027, 0, 1));
    expect(component.dateOrderInvalid()).toBe(true);
    expect(component.canSubmit()).toBe(false);
  });

  it('renders minimalist icon-only Archive/Restore button in the header row in edit mode', () => {
    component.providerId.set('p1');
    component.existingProvider.set({
      id: 'p1',
      name: 'Uber Eats',
      subscriptionName: null,
      hasSubscription: false,
      subscriptionStartsOn: null,
      subscriptionExpiresOn: null,
      subscriptionAutoRenew: false,
      subscriptionStatus: 'none',
      subscriptionActive: false,
      defaultDeliveryFeeCents: 399,
      defaultServiceFeePercent: null,
      archived: false,
      restaurantCount: 1,
    });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const header = el.querySelector('pantry-page-header')!;
    const archiveBtn = header.querySelector(
      'button[aria-label="Archive"]',
    ) as HTMLButtonElement | null;
    expect(archiveBtn).not.toBeNull();
    expect(archiveBtn?.classList.contains('btn-icon')).toBe(true);
    expect(archiveBtn?.textContent?.trim()).toBe('');
    expect(el.querySelector('form button.btn-danger')).toBeNull();

    component.existingProvider.update((curr) => (curr ? { ...curr, archived: true } : null));
    fixture.detectChanges();
    const restoreBtn = header.querySelector(
      'button[aria-label="Restore"]',
    ) as HTMLButtonElement | null;
    expect(restoreBtn).not.toBeNull();
    expect(restoreBtn?.classList.contains('btn-icon')).toBe(true);
  });
});
