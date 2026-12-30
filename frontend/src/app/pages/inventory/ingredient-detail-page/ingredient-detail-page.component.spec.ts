import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientItemDTO } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { MediaService } from '@services/media.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { ConfirmationService } from 'primeng/api';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { IngredientDetailPageComponent } from './ingredient-detail-page.component';
const units = [
  { id: 1, name: 'Gram', shortName: 'g', type: UnitType.Weight, toBaseFactor: 1 },
  { id: 2, name: 'Millilitre', shortName: 'ml', type: UnitType.Volume, toBaseFactor: 1 },
];
const dto = (
  id: string,
  quantity: number,
  unitId = 1,
  expirationDate?: string,
): IngredientItemDTO => ({
  id,
  quantity,
  unitId,
  ingredientId: 'rice',
  label: id,
  locationId: 1,
  purchaseDate: '2026-01-01',
  expirationDate,
});
describe('IngredientDetailPageComponent', () => {
  let fixture: ComponentFixture<IngredientDetailPageComponent>;
  let component: IngredientDetailPageComponent;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let kitchen: ReturnType<typeof signal<{ id: string } | null>>;
  let ingredients: {
    getIngredientById: ReturnType<typeof vi.fn>;
    getItemsByIngredientId: ReturnType<typeof vi.fn>;
    deleteIngredient: ReturnType<typeof vi.fn>;
  };
  let toastService: { showSuccess: ReturnType<typeof vi.fn>; showError: ReturnType<typeof vi.fn> };
  let itemService: { removeIngredientItem: ReturnType<typeof vi.fn> };
  let confirmDialog: {
    confirm: ReturnType<typeof vi.fn>;
    confirmationService: ConfirmationService;
  };
  beforeEach(async () => {
    params = new BehaviorSubject(convertToParamMap({ id: 'rice' }));
    kitchen = signal<{ id: string } | null>({ id: 'kitchen-one' });
    ingredients = {
      getIngredientById: vi.fn(() => of({ id: 'rice', name: 'Rice', defaultUnit: units[0] })),
      getItemsByIngredientId: vi.fn(() =>
        of([dto('bag', 250), dto('jar', 500), dto('liquid', 100, 2), dto('empty', 0)]),
      ),
      deleteIngredient: vi.fn(() => of(true)),
    };
    toastService = { showSuccess: vi.fn(), showError: vi.fn() };
    itemService = { removeIngredientItem: vi.fn(() => of(undefined)) };
    confirmDialog = {
      confirm: vi.fn(() => Promise.resolve(true)),
      confirmationService: new ConfirmationService(),
    };
    await TestBed.configureTestingModule({
      imports: [
        IngredientDetailPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: params, snapshot: { paramMap: params.value } },
        },
        { provide: AuthService, useValue: { activeKitchen: kitchen } },
        { provide: IngredientService, useValue: ingredients },
        { provide: UnitService, useValue: { getUnits: () => of(units) } },
        {
          provide: LocationService,
          useValue: { getLocations: () => of([{ id: 1, name: 'Pantry' }]) },
        },
        { provide: ItemService, useValue: itemService },
        { provide: ConfirmDialogService, useValue: confirmDialog },
        { provide: ToastService, useValue: toastService },
        {
          provide: MediaService,
          useValue: { getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)) },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(IngredientDetailPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });
  afterEach(() => vi.restoreAllMocks());
  it('opens detail at the top of the shell scroll container', () => {
    fixture.destroy();
    fixture = TestBed.createComponent(IngredientDetailPageComponent);
    const scrollContainer = document.createElement('div');
    const main = document.createElement('main');
    scrollContainer.appendChild(main);
    main.appendChild(fixture.nativeElement);
    scrollContainer.scrollTop = 420;
    fixture.detectChanges();
    expect(scrollContainer.scrollTop).toBe(0);
    scrollContainer.scrollTop = 280;
    params.next(convertToParamMap({ id: 'flour' }));
    fixture.detectChanges();
    expect(scrollContainer.scrollTop).toBe(0);
  });

  it('loads selected items and keeps incompatible unit totals separate', () => {
    expect(ingredients.getItemsByIngredientId).toHaveBeenCalledWith('rice');
    expect(component.stock()).toEqual([
      { quantity: 750, unit: 'g' },
      { quantity: 100, unit: 'ml' },
    ]);
    expect(component.state()).toBe('ready');
    expect(fixture.nativeElement.querySelector('h1').textContent).toContain('Rice');
    expect(fixture.nativeElement.querySelector('a[href*="items/new"]').href).toContain(
      'ingredientId=rice',
    );
  });
  it('excludes expired quantity from the total stock', () => {
    ingredients.getItemsByIngredientId.mockReturnValue(
      of([dto('fresh', 250), dto('old', 500, 1, '2020-01-01')]),
    );
    component.retry();
    fixture.detectChanges();
    expect(component.stock()).toEqual([{ quantity: 250, unit: 'g' }]);
  });
  it('treats a malformed id (400) as not found', () => {
    ingredients.getIngredientById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 400 })),
    );
    component.retry();
    fixture.detectChanges();
    expect(component.state()).toBe('not-found');
  });
  it('cancels old requests and clears data when the kitchen changes', () => {
    const pending = new Subject<IngredientItemDTO[]>();
    ingredients.getItemsByIngredientId.mockReturnValue(pending);
    component.retry();
    fixture.detectChanges();
    expect(pending.observed).toBe(true);
    kitchen.set(null);
    fixture.detectChanges();
    expect(pending.observed).toBe(false);
    expect(component.items()).toEqual([]);
    expect(component.state()).toBe('no-kitchen');
  });
  it('reloads on route changes with the new editor return path', () => {
    params.next(convertToParamMap({ id: 'flour' }));
    fixture.detectChanges();
    expect(ingredients.getIngredientById).toHaveBeenCalledWith('flour');
    expect(component.returnParams()).toEqual({ returnTo: '/inventory/ingredients/flour' });
  });
  it('distinguishes not found from retryable failure', () => {
    ingredients.getIngredientById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    component.retry();
    fixture.detectChanges();
    expect(component.state()).toBe('not-found');
    ingredients.getIngredientById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    component.retry();
    fixture.detectChanges();
    expect(component.state()).toBe('error');
  });
  it('shows empty state when the ingredient has no items', () => {
    ingredients.getItemsByIngredientId.mockReturnValue(of([]));
    component.retry();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No ingredient items yet');
    expect(fixture.nativeElement.querySelector('table')).toBeNull();
  });
  it('does not delete when the confirmation is cancelled', async () => {
    confirmDialog.confirm.mockResolvedValue(false);
    await component.deleteItem(component.items()[0]);
    expect(confirmDialog.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: true }),
    );
    expect(itemService.removeIngredientItem).not.toHaveBeenCalled();
    expect(component.deletingId()).toBeNull();
  });
  it('blocks duplicate deletion and retains the item after failure', async () => {
    const deletion = new Subject<void>();
    itemService.removeIngredientItem.mockReturnValue(deletion);
    const item = component.items()[0];
    const first = component.deleteItem(item);
    const second = component.deleteItem(item);
    await Promise.all([first, second]);
    expect(itemService.removeIngredientItem).toHaveBeenCalledTimes(1);
    deletion.error(new Error('Failed'));
    expect(component.items()).toContain(item);
    expect(component.deleteError()).toBe(true);
    expect(component.deletingId()).toBeNull();
  });

  it('renders item photo thumbnails when items include photoUrl or photoId', () => {
    ingredients.getItemsByIngredientId.mockReturnValue(
      of([
        {
          ...dto('bag', 250),
          photoId: 'item-img-1',
          photoUrl: '/api/v1/media/item-img-1',
        },
      ]),
    );
    component.retry();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('tbody tr pantry-auth-image')).toBeNull();
    const photoBtn = fixture.nativeElement.querySelector(
      'tbody tr button.btn-icon-sm',
    ) as HTMLButtonElement | null;
    expect(photoBtn).not.toBeNull();
    expect(photoBtn?.querySelector('i.pi-image')).not.toBeNull();

    photoBtn!.click();
    fixture.detectChanges();
    expect(component.lightboxVisible()).toBe(true);
    expect(component.lightboxSrc()).toBe('/api/v1/media/item-img-1');
  });

  it('renders bare borderless icon-only Edit and Delete controls in the header and rows', () => {
    const editLink = fixture.nativeElement.querySelector(
      'header a[aria-label="Edit ingredient"]',
    ) as HTMLAnchorElement;
    const deleteBtn = fixture.nativeElement.querySelector(
      'header button[aria-label="Delete ingredient"]',
    ) as HTMLButtonElement;

    expect(editLink).toBeTruthy();
    expect(editLink.textContent?.trim()).toBe('');
    expect(editLink.className).toContain('btn-icon');
    expect(editLink.className).toContain('!border-transparent');

    expect(deleteBtn).toBeTruthy();
    expect(deleteBtn.textContent?.trim()).toBe('');
    expect(deleteBtn.className).toContain('btn-icon');
    expect(deleteBtn.className).toContain('!border-transparent');

    const rowControls = Array.from<HTMLElement>(
      fixture.nativeElement.querySelectorAll('tbody tr .btn-icon'),
    );
    expect(rowControls.length).toBeGreaterThan(0);
    for (const control of rowControls) {
      expect(control.className).toContain('!border-transparent');
    }
  });

  it('confirms, deletes the ingredient, shows a toast, and navigates to /inventory/ingredients', async () => {
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const deleteBtn = fixture.nativeElement.querySelector(
      'header button[aria-label="Delete ingredient"]',
    ) as HTMLButtonElement;
    deleteBtn.click();

    await vi.waitFor(() => {
      expect(ingredients.deleteIngredient).toHaveBeenCalledWith('rice');
    });

    expect(confirmDialog.confirm).toHaveBeenCalledWith({
      title: 'Delete "Rice"?',
      message: 'This ingredient will be permanently deleted from your catalog.',
      acceptLabel: 'Delete',
      destructive: true,
    });
    expect(toastService.showSuccess).toHaveBeenCalledWith('Ingredient "Rice" deleted.');
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/ingredients']);
  });

  it('cancels ingredient deletion without calling the API and shows error toast on failure', async () => {
    confirmDialog.confirm.mockResolvedValueOnce(false);
    await component.deleteIngredient();
    expect(ingredients.deleteIngredient).not.toHaveBeenCalled();

    ingredients.deleteIngredient.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    await component.deleteIngredient();
    expect(toastService.showError).toHaveBeenCalledWith(
      'Unable to delete this ingredient. Try again.',
    );
    expect(component.isDeletingIngredient()).toBe(false);
  });
});
