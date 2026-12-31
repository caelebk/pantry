import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import {
  ActivatedRoute,
  convertToParamMap,
  ParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Ingredient } from '@models/ingredient.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { IngredientGroupDetailPageComponent } from './ingredient-group-detail-page.component';

describe('IngredientGroupDetailPageComponent', () => {
  let fixture: ComponentFixture<IngredientGroupDetailPageComponent>;
  let component: IngredientGroupDetailPageComponent;
  let paramMap$: BehaviorSubject<ParamMap>;
  let activeKitchen: ReturnType<typeof signal<{ id: string; name: string } | null>>;
  let groupService: {
    getIngredientGroupById: ReturnType<typeof vi.fn>;
    deleteIngredientGroup: ReturnType<typeof vi.fn>;
    invalidateCache: ReturnType<typeof vi.fn>;
  };
  let ingredientService: {
    getIngredients: ReturnType<typeof vi.fn>;
    updateIngredient: ReturnType<typeof vi.fn>;
  };
  let confirmDialog: { confirm: ReturnType<typeof vi.fn> };
  let toastService: { showSuccess: ReturnType<typeof vi.fn>; showError: ReturnType<typeof vi.fn> };
  let router: Router;

  const mockGroup: IngredientGroup = {
    id: 1,
    name: 'Juice',
    ingredientCategoryId: 10,
    ingredientCategoryName: 'Beverages',
    inStockCount: 3,
    expiringCount: 1,
    expiredCount: 2,
  };

  const mockIngredients: Ingredient[] = [
    {
      id: 'ing-1',
      name: 'Orange Juice',
      ingredientGroup: mockGroup,
      defaultUnit: { id: 1, name: 'Liter', shortName: 'L', type: 'volume', toBaseFactor: 1000 },
      parLevelQuantity: 2,
      parLevelUnit: { id: 1, name: 'Liter', shortName: 'L', type: 'volume', toBaseFactor: 1000 },
    },
    {
      id: 'ing-2',
      name: 'Apple Juice',
      ingredientGroup: mockGroup,
      defaultUnit: { id: 1, name: 'Liter', shortName: 'L', type: 'volume', toBaseFactor: 1000 },
    },
    {
      id: 'ing-3',
      name: 'Coffee Beans',
      ingredientGroup: { id: 2, name: 'Coffee & Tea' },
      defaultUnit: { id: 2, name: 'Kilogram', shortName: 'kg', type: 'weight', toBaseFactor: 1000 },
    },
    {
      id: 'ing-4',
      name: 'Sparkling Water',
      defaultUnit: { id: 1, name: 'Liter', shortName: 'L', type: 'volume', toBaseFactor: 1000 },
    },
  ];

  async function createComponent(initialId = '1') {
    paramMap$ = new BehaviorSubject<ParamMap>(convertToParamMap({ id: initialId }));
    activeKitchen = signal<{ id: string; name: string } | null>({ id: 'k-1', name: 'Home' });
    groupService = {
      getIngredientGroupById: vi.fn().mockReturnValue(of(mockGroup)),
      deleteIngredientGroup: vi.fn().mockReturnValue(of(true)),
      invalidateCache: vi.fn(),
    };
    ingredientService = {
      getIngredients: vi.fn().mockReturnValue(of(mockIngredients)),
      updateIngredient: vi.fn().mockReturnValue(of({})),
    };
    confirmDialog = {
      confirm: vi.fn().mockResolvedValue(true),
    };
    toastService = {
      showSuccess: vi.fn(),
      showError: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        IngredientGroupDetailPageComponent,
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
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: paramMap$.value },
          },
        },
        { provide: AuthService, useValue: { activeKitchen } },
        { provide: IngredientGroupService, useValue: groupService },
        { provide: IngredientService, useValue: ingredientService },
        { provide: ConfirmDialogService, useValue: confirmDialog },
        { provide: ToastService, useValue: toastService },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(IngredientGroupDetailPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state while requests are pending', async () => {
    paramMap$ = new BehaviorSubject<ParamMap>(convertToParamMap({ id: '1' }));
    activeKitchen = signal({ id: 'k-1', name: 'Home' });
    const group$ = new Subject<IngredientGroup>();
    const ingredients$ = new Subject<Ingredient[]>();
    groupService = {
      getIngredientGroupById: vi.fn().mockReturnValue(group$.asObservable()),
      deleteIngredientGroup: vi.fn(),
      invalidateCache: vi.fn(),
    };
    ingredientService = {
      getIngredients: vi.fn().mockReturnValue(ingredients$.asObservable()),
      updateIngredient: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        IngredientGroupDetailPageComponent,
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
          useValue: {
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: paramMap$.value },
          },
        },
        { provide: AuthService, useValue: { activeKitchen } },
        { provide: IngredientGroupService, useValue: groupService },
        { provide: IngredientService, useValue: ingredientService },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn() } },
        { provide: ToastService, useValue: { showSuccess: vi.fn(), showError: vi.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(IngredientGroupDetailPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    expect(component.state()).toBe('loading');
    expect(fixture.nativeElement.querySelector('pantry-skeleton')).toBeTruthy();

    group$.next(mockGroup);
    group$.complete();
    ingredients$.next(mockIngredients);
    ingredients$.complete();
    fixture.detectChanges();

    expect(component.state()).toBe('ready');
  });

  it('renders no-kitchen state when activeKitchen is null', async () => {
    await createComponent('1');
    activeKitchen.set(null);
    fixture.detectChanges();

    expect(component.state()).toBe('no-kitchen');
    expect(fixture.nativeElement.textContent).toContain('Choose a kitchen');
  });

  it('renders not-found state for invalid group id', async () => {
    await createComponent('abc');

    expect(component.state()).toBe('not-found');
    expect(groupService.getIngredientGroupById).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Ingredient group not found');
  });

  it('renders not-found state when API returns 404', async () => {
    await createComponent('1');
    groupService.getIngredientGroupById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    component.retry();
    fixture.detectChanges();

    expect(component.state()).toBe('not-found');
  });

  it('renders error state on server failure and retries loading', async () => {
    await createComponent('1');
    groupService.getIngredientGroupById.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    component.retry();
    fixture.detectChanges();

    expect(component.state()).toBe('error');
    expect(fixture.nativeElement.textContent).toContain('Unable to load this ingredient group');

    groupService.getIngredientGroupById.mockReturnValue(of(mockGroup));
    component.retry();
    fixture.detectChanges();

    expect(component.state()).toBe('ready');
  });

  it('renders header, summary stats, edit link, and add ingredient link with query params', async () => {
    await createComponent('1');
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Juice');
    expect(el.textContent).toContain('Beverages');

    const editLink = el.querySelector(
      'a[href="/inventory/groups/1/edit?returnTo=%2Finventory%2Fgroups%2F1"]',
    );
    expect(editLink).toBeTruthy();
    expect(editLink?.textContent?.trim()).toBe('');
    expect(editLink?.getAttribute('aria-label')).toBe('Edit group');

    const deleteBtn = el.querySelector('header button[aria-label="Delete group"]');
    expect(deleteBtn?.textContent?.trim()).toBe('');
    expect(deleteBtn?.getAttribute('aria-label')).toBe('Delete group');

    const addLink = el.querySelector(
      'a[href="/inventory/ingredients/new?returnTo=%2Finventory%2Fgroups%2F1&groupId=1"]',
    );
    expect(addLink).toBeTruthy();

    const summaryText = el.querySelector('dl')?.textContent ?? '';
    expect(summaryText).toContain('Ingredients');
    expect(summaryText).toContain('2');
    expect(summaryText).toContain('In stock');
    expect(summaryText).toContain('3');
    expect(summaryText).toContain('Expiring soon');
    expect(summaryText).toContain('1');
    expect(summaryText).toContain('Expired');
    expect(summaryText).toContain('2');

    // Alphabetically sorted ingredients belonging to group 1
    expect(component.groupIngredients().map((i) => i.name)).toEqual([
      'Apple Juice',
      'Orange Juice',
    ]);
  });

  it('renders Unclassified label when group has no parent category', async () => {
    await createComponent('1');
    groupService.getIngredientGroupById.mockReturnValue(
      of({ id: 1, name: 'Misc', inStockCount: 0 }),
    );
    component.retry();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Unclassified');
  });

  it('renders minimalist ingredient list rows without table or redundant pencil icons', async () => {
    await createComponent('1');
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('table')).toBeNull();
    expect(el.querySelector('pantry-alert')).toBeNull();

    const rows = Array.from(el.querySelectorAll('section ul > li'));
    expect(rows).toHaveLength(2);

    // Apple Juice (no par level): no "Not set", shows default unit, no pencil icon
    expect(rows[0].textContent).toContain('Apple Juice');
    expect(rows[0].textContent).toContain('Liter');
    expect(rows[0].textContent).not.toContain('Not set');
    expect(rows[0].textContent).not.toContain('Par:');
    expect(rows[0].querySelector('.pi-pencil')).toBeNull();
    expect(rows[0].querySelector('.pi-times')).toBeTruthy();

    // Orange Juice (par level 2 L): shows par level
    expect(rows[1].textContent).toContain('Orange Juice');
    expect(rows[1].textContent).toContain('Liter');
    expect(rows[1].textContent).toContain('Par: 2 L');
    expect(rows[1].querySelector('.pi-pencil')).toBeNull();

    // Clicking the row navigates to ingredient detail
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    (rows[0] as HTMLElement).click();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/ingredients', 'ing-2']);

    // Clicking the remove button does not trigger row navigation
    navigateSpy.mockClear();
    const removeBtn = rows[0].querySelector('button.btn-icon') as HTMLButtonElement;
    removeBtn.click();
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('shows Add existing button only when assignable ingredients exist', async () => {
    await createComponent('1');
    const getAddExistingBtn = () =>
      Array.from(fixture.nativeElement.querySelectorAll('section button')).find((b) =>
        (b as HTMLElement).textContent?.includes('Add existing'),
      ) as HTMLButtonElement | undefined;

    expect(getAddExistingBtn()).toBeTruthy();

    ingredientService.getIngredients.mockReturnValue(
      of(mockIngredients.filter((i) => i.ingredientGroup?.id === 1)),
    );
    component.retry();
    fixture.detectChanges();

    expect(getAddExistingBtn()).toBeUndefined();
  });

  it('shows blocked hint toast when clicking Delete on a non-empty group', async () => {
    await createComponent('1');
    const deleteBtn = fixture.nativeElement.querySelector(
      'header button[aria-label="Delete group"]',
    ) as HTMLButtonElement;

    expect(deleteBtn).toBeTruthy();
    expect(deleteBtn.disabled).toBe(false);
    const deleteTooltip = deleteBtn.closest('pantry-tooltip') as HTMLElement;
    deleteTooltip.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(deleteTooltip.querySelector('[role="tooltip"]')?.textContent).toContain(
      'Remove or reassign all ingredients',
    );

    deleteBtn.click();
    fixture.detectChanges();

    expect(toastService.showError).toHaveBeenCalledWith(
      'Remove or reassign all ingredients before deleting this group.',
    );
    expect(confirmDialog.confirm).not.toHaveBeenCalled();
    expect(groupService.deleteIngredientGroup).not.toHaveBeenCalled();
  });

  it('confirms, deletes empty group, shows toast, and navigates to /inventory/groups', async () => {
    await createComponent('1');
    ingredientService.getIngredients.mockReturnValue(
      of(mockIngredients.filter((i) => i.ingredientGroup?.id !== 1)),
    );
    component.retry();
    fixture.detectChanges();

    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const deleteBtn = fixture.nativeElement.querySelector(
      'header button[aria-label="Delete group"]',
    ) as HTMLButtonElement;
    expect(deleteBtn.disabled).toBe(false);

    deleteBtn.click();
    await vi.waitFor(() => {
      expect(groupService.deleteIngredientGroup).toHaveBeenCalledWith(1);
    });

    expect(confirmDialog.confirm).toHaveBeenCalledWith({
      title: 'Delete "Juice"?',
      message: 'This ingredient group will be permanently deleted.',
      acceptLabel: 'Delete',
      destructive: true,
    });
    expect(toastService.showSuccess).toHaveBeenCalledWith('Ingredient group "Juice" deleted.');
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/groups']);
  });

  it('shows error toast when deleting the group fails', async () => {
    await createComponent('1');
    ingredientService.getIngredients.mockReturnValue(of([]));
    groupService.deleteIngredientGroup.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409 })),
    );
    component.retry();
    fixture.detectChanges();

    await component.deleteGroup();
    fixture.detectChanges();

    expect(toastService.showError).toHaveBeenCalledWith(
      'Unable to delete this ingredient group. Make sure no ingredients belong to it and try again.',
    );
    expect(component.isDeletingGroup()).toBe(false);
  });

  it('opens Add existing dialog, filters assignable options, and assigns a single ingredient', async () => {
    await createComponent('1');

    component.openAddDialog();
    fixture.detectChanges();
    expect(component.addDialogVisible()).toBe(true);
    expect(component.filteredAssignableOptions().map((o) => o.name)).toEqual([
      'Coffee Beans',
      'Sparkling Water',
    ]);

    component.assignSearchQuery.set('coffee');
    expect(component.filteredAssignableOptions().map((o) => o.name)).toEqual(['Coffee Beans']);

    component.assignSearchQuery.set('unassigned');
    expect(component.filteredAssignableOptions().map((o) => o.name)).toEqual(['Sparkling Water']);

    component.assignSearchQuery.set('zzznomatch');
    expect(component.filteredAssignableOptions()).toHaveLength(0);

    component.assignSearchQuery.set('');
    component.toggleIngredientSelection('ing-4');
    expect(component.selectedCount()).toBe(1);

    component.assignSelectedIngredients();
    fixture.detectChanges();

    expect(ingredientService.updateIngredient).toHaveBeenCalledWith('ing-4', {
      ingredientGroupId: 1,
    });
    expect(groupService.invalidateCache).toHaveBeenCalled();
    expect(toastService.showSuccess).toHaveBeenCalledWith('Added "Sparkling Water" to Juice.');
    expect(component.addDialogVisible()).toBe(false);
    expect(component.selectedCount()).toBe(0);
    expect(component.assignSearchQuery()).toBe('');
    expect(groupService.getIngredientGroupById).toHaveBeenCalledTimes(2);
  });

  it('multi-selects and assigns multiple ingredients via the dialog', async () => {
    await createComponent('1');

    component.openAddDialog();
    component.toggleIngredientSelection('ing-3');
    component.toggleIngredientSelection('ing-4');
    expect(component.selectedCount()).toBe(2);

    component.assignSelectedIngredients();
    fixture.detectChanges();

    expect(ingredientService.updateIngredient).toHaveBeenCalledTimes(2);
    expect(ingredientService.updateIngredient).toHaveBeenCalledWith('ing-3', {
      ingredientGroupId: 1,
    });
    expect(ingredientService.updateIngredient).toHaveBeenCalledWith('ing-4', {
      ingredientGroupId: 1,
    });
    expect(groupService.invalidateCache).toHaveBeenCalled();
    expect(toastService.showSuccess).toHaveBeenCalledWith('Added 2 ingredients to Juice.');
    expect(component.addDialogVisible()).toBe(false);
    expect(component.selectedCount()).toBe(0);
    expect(groupService.getIngredientGroupById).toHaveBeenCalledTimes(2);
  });

  it('shows error toast when assigning existing ingredients fails', async () => {
    await createComponent('1');
    ingredientService.updateIngredient.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );

    component.openAddDialog();
    component.toggleIngredientSelection('ing-4');
    component.assignSelectedIngredients();
    fixture.detectChanges();

    expect(toastService.showError).toHaveBeenCalledWith(
      'Unable to add this ingredient to the group. Try again.',
    );
    expect(component.isAssigning()).toBe(false);
  });

  it('confirms and removes an ingredient from the group, invalidates cache, toasts, and reloads', async () => {
    await createComponent('1');

    await component.removeFromGroup(mockIngredients[0]);
    fixture.detectChanges();

    expect(confirmDialog.confirm).toHaveBeenCalledWith({
      title: 'Remove "Orange Juice" from Juice?',
      message:
        'The ingredient will stay in your catalog as unassigned and none of its stock items will be deleted.',
      acceptLabel: 'Remove from group',
      destructive: false,
    });
    expect(ingredientService.updateIngredient).toHaveBeenCalledWith('ing-1', {
      ingredientGroupId: null,
    });
    expect(groupService.invalidateCache).toHaveBeenCalled();
    expect(toastService.showSuccess).toHaveBeenCalledWith('Removed "Orange Juice" from Juice.');
    expect(groupService.getIngredientGroupById).toHaveBeenCalledTimes(2);
  });

  it('shows error toast when removing an ingredient fails', async () => {
    await createComponent('1');
    ingredientService.updateIngredient.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );

    await component.removeFromGroup(mockIngredients[0]);
    fixture.detectChanges();

    expect(toastService.showError).toHaveBeenCalledWith(
      'Unable to remove this ingredient from the group. Try again.',
    );
    expect(component.mutatingIngredientId()).toBeNull();
  });
});
