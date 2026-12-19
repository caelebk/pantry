import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { StoresPageComponent } from './stores-page.component';

describe('StoresPageComponent', () => {
  let component: StoresPageComponent;
  let mockStoreService: {
    getStores: ReturnType<typeof vi.fn>;
    createStore: ReturnType<typeof vi.fn>;
    updateStore: ReturnType<typeof vi.fn>;
    archiveStore: ReturnType<typeof vi.fn>;
    getGroupOrder: ReturnType<typeof vi.fn>;
    updateGroupOrder: ReturnType<typeof vi.fn>;
  };
  let mockGroupService: {
    getIngredientGroups: ReturnType<typeof vi.fn>;
  };
  let router: Router;
  let mockToast: { showError: ReturnType<typeof vi.fn>; showSuccess: ReturnType<typeof vi.fn> };
  let fixture: ComponentFixture<StoresPageComponent>;

  const mockStores = [
    { id: 's1', name: "Trader Joe's", archived: false, kitchenId: 'k1', createdAt: new Date() },
    { id: 's2', name: 'Costco', archived: true, kitchenId: 'k1', createdAt: new Date() },
  ];

  const mockGroups = [
    { id: 1, name: 'Dairy', ingredientCategoryName: 'Protein & Dairy' },
    { id: 2, name: 'Produce', ingredientCategoryName: 'Fiber & Produce' },
    { id: 3, name: 'Bakery' },
  ];

  const mockTranslations = {
    ...translations,
    STORES: {
      AISLE_ORDER: {
        BUTTON: 'Aisle order',
        OPEN_ARIA: 'Configure aisle order for {{name}}',
        DIALOG_TITLE: 'Aisle order — {{name}}',
        HINT: 'Drag-free ordering for store aisles.',
        MOVE_UP_ARIA: 'Move {{name}} up',
        MOVE_DOWN_ARIA: 'Move {{name}} down',
        SAVE: 'Save order',
        CANCEL: 'Cancel',
        SAVED_TOAST: 'Aisle order saved.',
        LOAD_ERROR: 'Could not load aisle order.',
        SAVE_ERROR: 'Could not save aisle order.',
        RETRY: 'Try again',
        EMPTY_GROUPS: 'No ingredient groups yet',
        EMPTY_GROUPS_DESC: 'Create ingredient groups first.',
      },
    },
  };

  beforeEach(() => {
    mockToast = { showError: vi.fn(), showSuccess: vi.fn() };
    mockStoreService = {
      getStores: vi.fn().mockReturnValue(of(mockStores)),
      createStore: vi.fn().mockReturnValue(of({ id: 's3', name: 'Whole Foods' })),
      updateStore: vi.fn().mockReturnValue(of({ id: 's1', name: "Trader Joe's Express" })),
      archiveStore: vi.fn().mockReturnValue(of({ id: 's1', archived: true })),
      getGroupOrder: vi.fn().mockReturnValue(of(['2'])),
      updateGroupOrder: vi.fn().mockReturnValue(of(['1', '2', '3'])),
    };
    mockGroupService = {
      getIngredientGroups: vi.fn().mockReturnValue(of(mockGroups)),
    };

    TestBed.configureTestingModule({
      imports: [
        StoresPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: mockTranslations },
          preloadLangs: true,
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: StoreService, useValue: mockStoreService },
        { provide: IngredientGroupService, useValue: mockGroupService },
        { provide: ToastService, useValue: mockToast },
      ],
    });

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockImplementation(async () => true);

    fixture = TestBed.createComponent(StoresPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and load stores list', () => {
    expect(component).toBeTruthy();
    expect(mockStoreService.getStores).toHaveBeenCalled();
    expect(component.stores().length).toBe(2);
    expect(fixture.nativeElement.textContent).toContain('2 stores');
  });

  it('should create new store and reset input field', () => {
    component.newStoreName.set('Whole Foods');
    component.createStore();

    expect(mockStoreService.createStore).toHaveBeenCalledWith('Whole Foods');
    expect(component.newStoreName()).toBe('');
  });

  it('should toggle inline editing for a store', () => {
    component.startEditing(mockStores[0]);
    expect(component.editingStoreId()).toBe('s1');

    component.cancelEditing();
    expect(component.editingStoreId()).toBeNull();
  });

  it('should toast and keep input when create fails', () => {
    mockStoreService.createStore.mockReturnValue(throwError(() => new Error('fail')));
    component.newStoreName.set('Whole Foods');
    component.createStore();

    expect(mockToast.showError).toHaveBeenCalledTimes(1);
    expect(component.newStoreName()).toBe('Whole Foods');
    expect(component.isCreating()).toBe(false);
  });

  it('should toast and stay in edit mode when rename fails', () => {
    mockStoreService.updateStore.mockReturnValue(throwError(() => new Error('fail')));
    component.startEditing(mockStores[0]);
    component.setDraftName('s1', 'New Name');
    component.save(mockStores[0]);

    expect(mockToast.showError).toHaveBeenCalledTimes(1);
    expect(component.editingStoreId()).toBe('s1');
    expect(component.draftNames()['s1']).toBe('New Name');
  });

  it('should toast when archive fails', () => {
    mockStoreService.updateStore.mockReturnValue(throwError(() => new Error('fail')));
    component.archive(mockStores[0]);

    expect(mockToast.showError).toHaveBeenCalledTimes(1);
  });

  it('should focus the input on edit start and the rename button on cancel', async () => {
    const root = fixture.nativeElement as HTMLElement;
    component.startEditing(mockStores[0]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('input[data-edit-input]'));
    expect(root.querySelector('[data-rename-id="s1"]')).toBeNull();

    component.cancelEditing();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).toBe(root.querySelector('[data-rename-id="s1"]'));
  });

  it('opens aisle order dialog with saved groups first and unlisted alphabetically, reorders, and saves', () => {
    component.openAisleOrder(mockStores[0]);
    fixture.detectChanges();

    expect(component.aisleDialogVisible()).toBe(true);
    expect(mockGroupService.getIngredientGroups).toHaveBeenCalled();
    expect(mockStoreService.getGroupOrder).toHaveBeenCalledWith('s1');
    // Saved order is ['2'] (Produce), remaining alphabetical: Bakery (3), Dairy (1)
    expect(component.orderedGroups().map((g) => g.name)).toEqual(['Produce', 'Bakery', 'Dairy']);

    // Move Dairy up twice to top
    component.moveGroup(2, -1);
    component.moveGroup(1, -1);
    expect(component.orderedGroups().map((g) => g.name)).toEqual(['Dairy', 'Produce', 'Bakery']);

    component.saveAisleOrder();
    expect(mockStoreService.updateGroupOrder).toHaveBeenCalledWith('s1', ['1', '2', '3']);
    expect(component.aisleDialogVisible()).toBe(false);
    expect(mockToast.showSuccess).toHaveBeenCalled();
  });

  it('renders accessible Up/Down btn-icon controls with boundary disabled states', () => {
    const openBtn = fixture.nativeElement.querySelector(
      '[data-aisle-order-id="s1"]',
    ) as HTMLButtonElement;
    expect(openBtn).not.toBeNull();
    openBtn.click();
    fixture.detectChanges();

    const upBtns = document.body.querySelectorAll<HTMLButtonElement>('[data-move-up-id]');
    const downBtns = document.body.querySelectorAll<HTMLButtonElement>('[data-move-down-id]');
    expect(upBtns.length).toBe(3);
    expect(downBtns.length).toBe(3);

    expect(upBtns[0].disabled).toBe(true);
    expect(upBtns[0].classList.contains('btn-icon')).toBe(true);
    expect(upBtns[0].getAttribute('aria-label')).toContain('Produce');

    expect(downBtns[2].disabled).toBe(true);
    expect(downBtns[2].classList.contains('btn-icon')).toBe(true);

    upBtns[1].click();
    fixture.detectChanges();
    expect(component.orderedGroups().map((g) => g.name)).toEqual(['Bakery', 'Produce', 'Dairy']);
  });
});
