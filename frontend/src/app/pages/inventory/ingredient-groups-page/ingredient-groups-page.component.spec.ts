import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { IngredientCategoryService } from '@services/inventory/ingredient-category.service';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { ToastService } from '@services/toast.service';
import { ConfirmDialogService } from '@ui';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AuthService } from '../../../core/services/auth.service';
import { IngredientGroupsPageComponent } from './ingredient-groups-page.component';

const groups = [
  {
    id: 1,
    name: 'Beans',
    ingredientCategoryId: 1,
    inStockCount: 5,
    expiringCount: 2,
    expiredCount: 1,
  },
  {
    id: 2,
    name: 'Empty group',
    ingredientCategoryId: 1,
    inStockCount: 0,
    expiringCount: 0,
    expiredCount: 0,
  },
  { id: 3, name: 'Unsorted' },
  { id: 4, name: 'Orphan', ingredientCategoryId: 999 },
];

describe('IngredientGroupsPageComponent', () => {
  let fixture: ComponentFixture<IngredientGroupsPageComponent>;
  let kitchen: ReturnType<typeof signal<{ id: string } | null>>;
  let groupService: { getIngredientGroups: ReturnType<typeof vi.fn> };
  let categoryService: {
    getIngredientCategories: ReturnType<typeof vi.fn>;
    deleteIngredientCategory: ReturnType<typeof vi.fn>;
  };
  let ingredientService: { getIngredients: ReturnType<typeof vi.fn> };
  let itemService: { getItems: ReturnType<typeof vi.fn> };
  let confirmDialog: { confirm: ReturnType<typeof vi.fn> };
  let toastService: { showSuccess: ReturnType<typeof vi.fn>; showError: ReturnType<typeof vi.fn> };

  function expandCategories(): void {
    for (const button of fixture.nativeElement.querySelectorAll('section h2 button')) {
      if (button.getAttribute('aria-expanded') === 'false') button.click();
    }
    fixture.detectChanges();
  }

  beforeEach(async () => {
    kitchen = signal<{ id: string } | null>({ id: 'one' });
    groupService = { getIngredientGroups: vi.fn(() => of(groups)) };
    categoryService = {
      getIngredientCategories: vi.fn(() =>
        of([
          {
            id: 1,
            name: 'Protein',
            icon: 'pi pi-heart',
            color: '#ef4444',
            description: 'Meat, seafood, eggs, and plant-based proteins.',
          },
          { id: 2, name: 'Produce', icon: '🥬' },
        ]),
      ),
      deleteIngredientCategory: vi.fn(() => of({ deleted: true })),
    };
    ingredientService = {
      getIngredients: vi.fn(() => of([{ id: 'bean', name: 'Lentil', ingredientGroup: groups[0] }])),
    };
    itemService = { getItems: vi.fn() };
    confirmDialog = { confirm: vi.fn(() => Promise.resolve(true)) };
    toastService = { showSuccess: vi.fn(), showError: vi.fn() };
    await TestBed.configureTestingModule({
      imports: [
        IngredientGroupsPageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: AuthService, useValue: { activeKitchen: kitchen } },
        { provide: IngredientGroupService, useValue: groupService },
        { provide: IngredientService, useValue: ingredientService },
        { provide: ItemService, useValue: itemService },
        { provide: IngredientCategoryService, useValue: categoryService },
        { provide: ConfirmDialogService, useValue: confirmDialog },
        { provide: ToastService, useValue: toastService },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(IngredientGroupsPageComponent);
    fixture.detectChanges();
  });

  it('shows counts, empty groups and unclassified groups without requesting items', () => {
    expandCategories();
    const rows = fixture.nativeElement.querySelectorAll('li');
    expect(rows.length).toBe(4);
    expect(rows[0].textContent).toContain('1 ingredient');
    expect(rows[1].textContent).toContain('0 ingredients');
    expect(fixture.nativeElement.textContent).toContain('Unclassified');
    expect(fixture.nativeElement.textContent).toContain('Orphan');
    expect(itemService.getItems).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('section i.pi-heart')).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain('🥬');
    expect(fixture.nativeElement.textContent).not.toContain('pi pi-heart');
    expect(fixture.componentInstance.iconClass('pi pi-not-a-real-icon')).toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/inventory/groups/1"]')).toBeTruthy();
  });

  it('starts collapsed and lets each category independently show and hide its groups', async () => {
    const buttons: HTMLButtonElement[] = Array.from(
      fixture.nativeElement.querySelectorAll('section h2 button'),
    );
    expect(buttons).toHaveLength(3);
    expect(buttons.every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true);
    for (const button of buttons) {
      const panelId = button.getAttribute('aria-controls');
      expect(panelId).toBeTruthy();
      expect(fixture.nativeElement.querySelector(`[id="${panelId}"]`)?.hidden).toBe(true);
    }
    expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(0);
    const protein = buttons.find((button) => button.textContent?.includes('Protein'))!;
    const proteinChevron = protein.querySelector('i.pi-chevron-right');
    expect(proteinChevron).toBeTruthy();
    expect(proteinChevron?.classList.contains('rotate-90')).toBe(false);
    protein.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(protein.getAttribute('aria-expanded')).toBe('true');
    expect(proteinChevron?.classList.contains('rotate-90')).toBe(true);
    expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(2);
    const panelId = protein.getAttribute('aria-controls')!;
    const panel = fixture.nativeElement.querySelector(`[id="${panelId}"]`);
    expect(panel).toBeTruthy();
    expect(panel?.hidden).toBe(false);
    expect(panel?.querySelector('ul')).toBeTruthy();
    expect(
      buttons.filter((button) => button.getAttribute('aria-expanded') === 'true'),
    ).toHaveLength(1);
    protein.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(protein.getAttribute('aria-expanded')).toBe('false');
    expect(proteinChevron?.classList.contains('rotate-90')).toBe(false);
    expect(panel?.hidden).toBe(true);
    expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(0);
  });

  it('opens search matches, allows collapse during search, and restores prior expansion after clearing', async () => {
    const protein: HTMLButtonElement = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('section h2 button'),
    ).find((button) => button.textContent?.includes('Protein'))!;
    expect(protein).toBeTruthy();
    protein.click();
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('input');
    input.value = 'unsorted';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const unclassified: HTMLButtonElement =
      fixture.nativeElement.querySelector('section h2 button');
    expect(unclassified.getAttribute('aria-expanded')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Unsorted');
    unclassified.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(unclassified.getAttribute('aria-expanded')).toBe('false');
    expect(fixture.nativeElement.querySelectorAll('li')).toHaveLength(0);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const restored = Array.from<HTMLButtonElement>(
      fixture.nativeElement.querySelectorAll('section h2 button'),
    );
    expect(
      restored
        .find((button) => button.textContent?.includes('Protein'))
        ?.getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      restored
        .find((button) => button.textContent?.includes('Unclassified'))
        ?.getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('searches categories and groups while retaining parent context and empty matches', () => {
    const input = fixture.nativeElement.querySelector('input');
    input.value = 'empty';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Protein');
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(1);
    input.value = 'protein';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(2);
    input.value = 'missing';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No matching categories or groups');
  });

  it('waits for all data and cancels pending loads when the kitchen changes', () => {
    const pending = new Subject<typeof groups>();
    groupService.getIngredientGroups.mockReturnValue(pending);
    fixture.componentInstance.retry();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
    expect(pending.observed).toBe(true);
    kitchen.set(null);
    fixture.detectChanges();
    expect(pending.observed).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Select a kitchen');
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
  });

  it('shows a retryable error without partial data and recovers after retry', () => {
    ingredientService.getIngredients.mockReturnValue(throwError(() => new Error('failed')));
    fixture.componentInstance.retry();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Unable to load categories and groups');
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(0);
    ingredientService.getIngredients.mockReturnValue(of([]));
    fixture.nativeElement.querySelector('pantry-empty-state button').click();
    fixture.detectChanges();
    expandCategories();
    expect(fixture.nativeElement.querySelectorAll('li').length).toBe(4);
  });

  it('displays category description in the header and applies category color as border', () => {
    expandCategories();
    const sections = fixture.nativeElement.querySelectorAll('section.taxonomy-section');
    const section = Array.from(sections).find((s: Element) =>
      s.textContent?.includes('Protein'),
    ) as HTMLElement;
    expect(section).toBeTruthy();
    expect(section.style.borderLeftColor).toBe('rgb(239, 68, 68)'); // Hex #ef4444 converts to rgb in style

    // The description should be in the header span
    const headerSpan = section.querySelector('h2 button span.basis-full');
    expect(headerSpan).toBeTruthy();
    expect(headerSpan.textContent).toContain('Meat, seafood, eggs, and plant-based proteins.');
    expect(headerSpan.title).toBe('Meat, seafood, eggs, and plant-based proteins.');
  });

  it('renders stock micro-stats when count > 0 and omits them when count is 0', () => {
    expandCategories();
    const rows = fixture.nativeElement.querySelectorAll('li');
    expect(rows.length).toBeGreaterThan(1);

    // Group 1 (Beans) has 1 expired, 2 expiring, and 5 in-stock
    const beansRow = Array.from(rows).find((r: Element) =>
      r.textContent?.includes('5 in stock'),
    ) as HTMLElement;
    expect(beansRow).toBeTruthy();
    expect(beansRow.textContent).toContain('1 expired');
    expect(beansRow.textContent).toContain('2 expiring');

    // Group 2 (Empty group) has 0 in-stock, 0 expiring, 0 expired, shouldn't show text
    const emptyRow = Array.from(rows).find(
      (r: Element) =>
        !r.textContent?.includes('expired') &&
        !r.textContent?.includes('in stock') &&
        !r.textContent?.includes('expiring') &&
        r.textContent?.includes('0 ingredients'),
    ) as HTMLElement;
    expect(emptyRow).toBeTruthy();
  });

  it('navigates to ingredient group detail page when clicking anywhere on a group row', () => {
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate');
    expandCategories();
    const rows: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('li'));
    const beansRow = rows.find((r) => r.textContent?.includes('Beans'))!;
    expect(beansRow).toBeTruthy();

    beansRow.click();
    expect(navigateSpy).toHaveBeenCalledWith(['/inventory/groups', 1]);
  });

  it('renders badges in order: expired -> expiring -> in stock -> n ingredients', () => {
    expandCategories();
    const rows = fixture.nativeElement.querySelectorAll('li');
    const beansRow = Array.from(rows).find((r: Element) =>
      r.textContent?.includes('Beans'),
    ) as HTMLElement;
    expect(beansRow).toBeTruthy();

    const badges = Array.from(beansRow.querySelectorAll('pantry-badge'));
    expect(badges.length).toBe(4);
    expect(badges[0].textContent).toContain('1 expired');
    expect(badges[1].textContent).toContain('2 expiring');
    expect(badges[2].textContent).toContain('5 in stock');
    expect(badges[3].textContent).toContain('1 ingredient');
    expect(badges[3].querySelector('span')?.className).not.toContain('border');
  });

  it('renders Add category as the primary header CTA and empty state CTA', () => {
    const headerLink = fixture.nativeElement.querySelector(
      'header.page-header a[href="/inventory/categories/new"]',
    ) as HTMLAnchorElement | null;
    expect(headerLink).toBeTruthy();
    expect(headerLink?.classList.contains('btn-primary')).toBe(true);
    expect(headerLink?.textContent).toContain('Add category');

    categoryService.getIngredientCategories.mockReturnValue(of([]));
    groupService.getIngredientGroups.mockReturnValue(of([]));
    fixture.componentInstance.retry();
    fixture.detectChanges();

    const emptyCta = fixture.nativeElement.querySelector(
      'pantry-empty-state a[href="/inventory/categories/new"]',
    ) as HTMLAnchorElement | null;
    expect(emptyCta).toBeTruthy();
    expect(emptyCta?.textContent).toContain('Add category');
  });

  it('renders edit and delete actions inside the expanded panel on real categories only', () => {
    const sectionsCollapsed = Array.from<HTMLElement>(
      fixture.nativeElement.querySelectorAll('section.taxonomy-section'),
    );
    const proteinCollapsed = sectionsCollapsed.find((s) => s.textContent?.includes('Protein'))!;
    expect(proteinCollapsed.querySelector('a[href="/inventory/categories/1/edit"]')).toBeNull();
    expect(
      proteinCollapsed.querySelector('button[aria-label="Delete category Protein"]'),
    ).toBeNull();

    expandCategories();
    const sections = Array.from<HTMLElement>(
      fixture.nativeElement.querySelectorAll('section.taxonomy-section'),
    );
    const proteinSection = sections.find((s) => s.textContent?.includes('Protein'))!;
    const unclassifiedSection = sections.find((s) => s.textContent?.includes('Unclassified'))!;

    const editLink = proteinSection.querySelector(
      'a[href="/inventory/categories/1/edit"]',
    ) as HTMLAnchorElement | null;
    const deleteButton = proteinSection.querySelector(
      'button[aria-label="Delete category Protein"]',
    ) as HTMLButtonElement | null;
    const toggleButton = proteinSection.querySelector('h2 button')!;

    expect(editLink).toBeTruthy();
    expect(deleteButton).toBeTruthy();
    expect(toggleButton.contains(editLink)).toBe(false);
    expect(toggleButton.contains(deleteButton)).toBe(false);

    expect(unclassifiedSection.querySelector('a[href*="/inventory/categories/"]')).toBeNull();
    expect(unclassifiedSection.querySelector('button[aria-label^="Delete category"]')).toBeNull();
  });

  it('renders inline Add ingredient group links with categoryId inside expanded categories only', () => {
    expandCategories();
    const sections = Array.from<HTMLElement>(
      fixture.nativeElement.querySelectorAll('section.taxonomy-section'),
    );
    const proteinSection = sections.find((s) => s.textContent?.includes('Protein'))!;
    const produceSection = sections.find((s) => s.textContent?.includes('Produce'))!;
    const unclassifiedSection = sections.find((s) => s.textContent?.includes('Unclassified'))!;

    const proteinAdd = proteinSection.querySelector(
      'a[href="/inventory/groups/new?categoryId=1&from=groups"]',
    );
    const produceAdd = produceSection.querySelector(
      'a[href="/inventory/groups/new?categoryId=2&from=groups"]',
    );

    expect(proteinAdd).toBeTruthy();
    expect(proteinAdd?.classList.contains('btn-primary')).toBe(true);
    expect(proteinAdd?.parentElement?.classList.contains('justify-end')).toBe(true);
    expect(proteinAdd?.getAttribute('aria-label')).toBe('Add ingredient group to Protein');
    expect(produceAdd).toBeTruthy();
    expect(produceAdd?.classList.contains('btn-primary')).toBe(true);
    expect(produceAdd?.classList.contains('ms-auto')).toBe(true);
    expect(produceAdd?.getAttribute('aria-label')).toBe('Add ingredient group to Produce');
    expect(unclassifiedSection.querySelector('a[href^="/inventory/groups/new"]')).toBeNull();
  });

  it('does not render an inline edit link on group rows', () => {
    expandCategories();

    const editLink = fixture.nativeElement.querySelector('li a[href*="/edit"]');
    expect(editLink).toBeNull();
  });

  it('confirms category deletion with group-count-specific copy, deletes, toasts, and refreshes', async () => {
    expandCategories();
    const deleteButton = fixture.nativeElement.querySelector(
      'button[aria-label="Delete category Protein"]',
    ) as HTMLButtonElement;
    deleteButton.click();

    await vi.waitFor(() => {
      expect(toastService.showSuccess).toHaveBeenCalledWith('Category "Protein" deleted.');
    });
    expect(confirmDialog.confirm).toHaveBeenCalledWith({
      title: 'Delete "Protein"?',
      message:
        'Its 2 ingredient groups will move to Unclassified. No groups or ingredients will be deleted.',
      acceptLabel: 'Delete category',
      destructive: true,
    });
    expect(categoryService.deleteIngredientCategory).toHaveBeenCalledWith(1);
    fixture.detectChanges();
    expect(categoryService.getIngredientCategories).toHaveBeenCalledTimes(2);
  });

  it('uses empty and singular deletion messages and respects cancel and errors', async () => {
    expandCategories();
    confirmDialog.confirm.mockResolvedValueOnce(false);
    const produceDelete = fixture.nativeElement.querySelector(
      'button[aria-label="Delete category Produce"]',
    ) as HTMLButtonElement;
    produceDelete.click();
    await fixture.whenStable();

    expect(confirmDialog.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Delete "Produce"?',
        message: 'This category has no ingredient groups. This action cannot be undone.',
        destructive: true,
      }),
    );
    expect(categoryService.deleteIngredientCategory).not.toHaveBeenCalled();

    groupService.getIngredientGroups.mockReturnValue(
      of([{ id: 10, name: 'Leafy', ingredientCategoryId: 2 }]),
    );
    fixture.componentInstance.retry();
    fixture.detectChanges();
    expandCategories();

    categoryService.deleteIngredientCategory.mockReturnValueOnce(
      throwError(() => new Error('boom')),
    );
    const updatedProduceDelete = fixture.nativeElement.querySelector(
      'button[aria-label="Delete category Produce"]',
    ) as HTMLButtonElement;
    updatedProduceDelete.click();

    await vi.waitFor(() => {
      expect(toastService.showError).toHaveBeenCalledWith('Unable to delete ingredient category.');
    });
    expect(confirmDialog.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message:
          'Its 1 ingredient group will move to Unclassified. No groups or ingredients will be deleted.',
      }),
    );
  });
});
