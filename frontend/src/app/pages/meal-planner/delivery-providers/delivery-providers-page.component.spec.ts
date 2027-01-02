import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DeliveryProviderDTO } from '@models/delivery-provider.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
import { of } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { DeliveryProvidersPageComponent } from './delivery-providers-page.component';

describe('DeliveryProvidersPageComponent', () => {
  let fixture: ComponentFixture<DeliveryProvidersPageComponent>;
  let component: DeliveryProvidersPageComponent;
  let mockService: { list: ReturnType<typeof vi.fn> };

  const activeProviders: DeliveryProviderDTO[] = [
    {
      id: 'p1',
      name: 'Uber Eats',
      subscriptionName: 'Uber One',
      hasSubscription: true,
      subscriptionStartsOn: '2026-01-01',
      subscriptionExpiresOn: '2027-01-05',
      subscriptionAutoRenew: false,
      subscriptionStatus: 'expiring',
      subscriptionActive: true,
      defaultDeliveryFeeCents: 399,
      defaultServiceFeePercent: 15,
      archived: false,
      restaurantCount: 3,
    },
    {
      id: 'p2',
      name: 'DoorDash',
      subscriptionName: null,
      hasSubscription: false,
      subscriptionStartsOn: null,
      subscriptionExpiresOn: null,
      subscriptionAutoRenew: false,
      subscriptionStatus: 'none',
      subscriptionActive: false,
      defaultDeliveryFeeCents: 499,
      defaultServiceFeePercent: null,
      archived: false,
      restaurantCount: 0,
    },
  ];

  beforeEach(() => {
    mockService = {
      list: vi.fn().mockReturnValue(of(activeProviders)),
    };

    TestBed.configureTestingModule({
      imports: [
        DeliveryProvidersPageComponent,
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
        { provide: DeliveryProviderService, useValue: mockService },
      ],
    });

    fixture = TestBed.createComponent(DeliveryProvidersPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders providers table with subscription status and default fee', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('Uber Eats');
    expect(el.textContent).toContain('Uber One');
    expect(el.textContent).toContain('Expiring soon');
    expect(el.textContent).toContain('$3.99');
    expect(el.textContent).toContain('DoorDash');
  });

  it('filters providers by search query', () => {
    component.searchQuery.set('door');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('DoorDash');
    expect(el.textContent).not.toContain('Uber Eats');
  });
});
