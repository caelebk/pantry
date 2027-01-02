import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { Unit, UnitType } from '@models/unit.model';
import { describe, expect, it, vi } from 'vitest';
import { CookableRecipesContainerComponent } from './cookable-recipes-container.component';

describe('Home recipe metadata', () => {
  async function render(recipe: Recipe) {
    await TestBed.configureTestingModule({
      imports: [
        CookableRecipesContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: { home: { recipe: { minutes: '{{ count }}m', servings: '{{ count }} serv' } } },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();
    const fixture = TestBed.createComponent(CookableRecipesContainerComponent);
    fixture.componentRef.setInput('recipes', [recipe]);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  it('omits unknown time and servings without inventing defaults', async () => {
    const element = await render({ id: 'unknown', name: 'Unknown recipe' });
    expect(element.querySelector('.pi-clock')).toBeNull();
    expect(element.querySelector('.pi-users')).toBeNull();
  });
  it('retains explicitly recorded zero values', async () => {
    const element = await render({
      id: 'zero',
      name: 'Zero recipe',
      prepTime: 0,
      cookTime: 0,
      servings: 0,
    });
    expect(element.querySelector('.pi-clock')?.parentElement?.textContent).toContain('0m');
    expect(element.querySelector('.pi-users')?.parentElement?.textContent).toContain('0 serv');
  });
  it('exposes a recipe as a native navigable link', async () => {
    const element = await render({ id: 'recipe-1', name: 'Dinner' });
    const link = element.querySelector('a[href="/recipes/recipe-1"]');
    expect(link?.textContent).toContain('Dinner');
    expect(element.querySelector('a[href="/recipes"]')).not.toBeNull();
  });

  it('gives recipe rows a visible hover and focus state in light and dark themes', async () => {
    const element = await render({ id: 'recipe-1', name: 'Dinner' });
    const link = element.querySelector('a.recipe-row');
    expect(link?.classList.contains('group')).toBe(true);
    expect(link?.classList.contains('px-3')).toBe(true);
    expect(link?.classList.contains('-mx-3')).toBe(false);
    expect(link?.classList.contains('hover:bg-surface-100/80')).toBe(true);
    expect(link?.classList.contains('dark:hover:bg-surface-700/50')).toBe(true);
    expect(link?.classList.contains('focus-visible:ring-2')).toBe(true);
    const chevron = link?.querySelector('i.pi-chevron-right');
    expect(chevron?.classList.contains('group-hover:text-surface-700')).toBe(true);
    expect(chevron?.classList.contains('dark:group-hover:text-surface-200')).toBe(true);
    expect(chevron?.classList.contains('group-hover:translate-x-0.5')).toBe(false);
  });

  it('stretches its card to full height with a 42px-aligned header and no nested scroll trap', async () => {
    const element = await render({ id: 'recipe-1', name: 'Dinner' });
    const card = element.querySelector('.glass-card');
    expect(card?.classList.contains('h-full')).toBe(true);
    expect(card?.classList.contains('flex')).toBe(true);
    expect(card?.classList.contains('flex-col')).toBe(true);
    expect(card?.classList.contains('lg:max-h-[480px]')).toBe(false);
    expect(element.querySelector('.overflow-y-auto')).toBeNull();
    const header = card?.firstElementChild;
    expect(header?.classList.contains('min-h-[42px]')).toBe(true);
  });

  it('surfaces expiry-rescuing recipes first and shows accessible use-it-up badges', async () => {
    await TestBed.configureTestingModule({
      imports: [
        CookableRecipesContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              home: {
                cookSpotlight: {
                  title: 'Recipes available',
                  useItUpHint: 'Top picks prioritize ingredients expiring soon',
                },
                recipe: {
                  browseAll: 'Browse recipes',
                  minutes: '{{ count }}m',
                  servings: '{{ count }} serv',
                },
              },
              recipes: {
                browse: {
                  useItUpBadgeOne: 'Uses 1 expiring item',
                  useItUpBadgeOther: 'Uses {{count}} expiring items',
                },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(CookableRecipesContainerComponent);
    fixture.componentRef.setInput('recipes', [
      { id: 'fresh', name: 'Fresh Pasta', expiringMatchCount: 0, useItUpScore: 100 },
      { id: 'rescue', name: 'Rescue Soup', expiringMatchCount: 2, useItUpScore: 2300 },
      { id: 'one', name: 'Quick Toast', expiringMatchCount: 1, useItUpScore: 1200 },
    ] as Recipe[]);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const rows = Array.from(element.querySelectorAll('a.recipe-row h4')).map((h) =>
      h.textContent?.trim(),
    );
    expect(rows).toEqual(['Rescue Soup', 'Quick Toast', 'Fresh Pasta']);

    const badges = Array.from(element.querySelectorAll('pantry-badge'));
    expect(badges).toHaveLength(2);
    expect(badges[0].textContent?.trim()).toContain('Uses 2 expiring items');
    expect(badges[0].querySelector('i.pi.pi-clock[aria-hidden="true"]')).not.toBeNull();
    expect(badges[1].textContent?.trim()).toContain('Uses 1 expiring item');
    expect(element.textContent).toContain('Top picks prioritize ingredients expiring soon');
  });

  it('shows up to three almost-ready recipes missing 1-2 ingredients when ready slots remain', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));
    try {
      const unit: Unit = {
        id: 1,
        name: 'gram',
        shortName: 'g',
        type: UnitType.Weight,
        toBaseFactor: 1,
      };
      const pantryItems: Item[] = [
        {
          id: 'i-eggs',
          ingredientId: 'eggs',
          name: 'Eggs',
          quantity: 200,
          unit,
          location: { id: 1, name: 'Fridge' },
          purchaseDate: new Date('2026-10-01T12:00:00Z'),
          expirationDate: new Date('2026-10-05T12:00:00Z'),
          notes: '',
        },
        {
          id: 'i-rice',
          ingredientId: 'rice',
          name: 'Rice',
          quantity: 500,
          unit,
          location: { id: 2, name: 'Pantry' },
          purchaseDate: new Date('2026-09-01T12:00:00Z'),
          expirationDate: new Date('2027-06-01T12:00:00Z'),
          notes: '',
        },
        {
          id: 'i-soy',
          ingredientId: 'soy',
          name: 'Soy sauce',
          quantity: 200,
          unit,
          location: { id: 2, name: 'Pantry' },
          purchaseDate: new Date('2026-09-01T12:00:00Z'),
          expirationDate: new Date('2027-06-01T12:00:00Z'),
          notes: '',
        },
      ];

      const readyRecipe: Recipe = {
        id: 'ready-1',
        name: 'Egg Fried Rice',
        ingredients: [
          { ingredientId: 'eggs', quantity: 100, unitId: 1 },
          { ingredientId: 'rice', quantity: 100, unitId: 1 },
        ],
      };
      const allRecipes: Recipe[] = [
        readyRecipe,
        {
          id: 'miss-3',
          name: 'Too Far Off',
          ingredients: [
            { ingredientId: 'eggs', quantity: 100, unitId: 1 },
            { ingredientId: 'a', quantity: 10, unitId: 1 },
            { ingredientId: 'b', quantity: 10, unitId: 1 },
            { ingredientId: 'c', quantity: 10, unitId: 1 },
          ],
        },
        {
          id: 'miss-2-fresh',
          name: 'Two Away Fresh',
          ingredients: [
            { ingredientId: 'rice', quantity: 100, unitId: 1 },
            { ingredientId: 'a', quantity: 10, unitId: 1 },
            { ingredientId: 'b', quantity: 10, unitId: 1 },
          ],
        },
        {
          id: 'miss-1-plain',
          name: 'One Away Plain',
          ingredients: [
            { ingredientId: 'rice', quantity: 100, unitId: 1 },
            { ingredientId: 'soy', quantity: 10, unitId: 1 },
            { ingredientId: 'scallion', quantity: 10, unitId: 1 },
          ],
        },
        {
          id: 'miss-1-exp',
          name: 'One Away Expiring',
          ingredients: [
            { ingredientId: 'eggs', quantity: 100, unitId: 1 },
            { ingredientId: 'rice', quantity: 100, unitId: 1 },
            { ingredientId: 'peas', quantity: 50, unitId: 1 },
          ],
        },
        {
          id: 'no-ings',
          name: 'Empty Recipe',
          ingredients: [],
        },
      ];

      await TestBed.configureTestingModule({
        imports: [
          CookableRecipesContainerComponent,
          TranslocoTestingModule.forRoot({
            langs: {
              en: {
                home: {
                  cookSpotlight: {
                    title: 'Recipes available',
                    almostReadyTitle: 'Almost ready',
                    missingOne: 'Missing 1 ingredient',
                    missingOther: 'Missing {{ count }} ingredients',
                    useItUpHint: 'Top picks prioritize ingredients expiring soon',
                  },
                  recipe: {
                    browseAll: 'Browse recipes',
                    emptyTitle: 'No recipes ready yet',
                    emptyDescription: 'Browse recipes to find your next meal.',
                    minutes: '{{ count }}m',
                    servings: '{{ count }} serv',
                  },
                },
                recipes: {
                  browse: {
                    useItUpBadgeOne: 'Uses 1 expiring item',
                    useItUpBadgeOther: 'Uses {{count}} expiring items',
                  },
                },
              },
            },
            translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          }),
        ],
        providers: [provideRouter([])],
      }).compileComponents();

      const fixture = TestBed.createComponent(CookableRecipesContainerComponent);
      fixture.componentRef.setInput('recipes', [readyRecipe]);
      fixture.componentRef.setInput('allRecipes', allRecipes);
      fixture.componentRef.setInput('units', [unit]);
      fixture.componentRef.setInput('pantryItems', pantryItems);
      fixture.detectChanges();

      const element = fixture.nativeElement as HTMLElement;
      expect(element.textContent).toContain('Almost ready');
      const almostRows = Array.from(element.querySelectorAll('a.almost-ready-row'));
      expect(almostRows).toHaveLength(3);
      expect(almostRows.map((row) => row.querySelector('h5')?.textContent?.trim())).toEqual([
        'One Away Expiring',
        'One Away Plain',
        'Two Away Fresh',
      ]);
      expect(almostRows[0].textContent).toContain('Missing 1 ingredient');
      expect(almostRows[0].textContent).toContain('Uses 1 expiring item');
      expect(almostRows[2].textContent).toContain('Missing 2 ingredients');
      expect(element.textContent).not.toContain('Too Far Off');
      expect(element.textContent).not.toContain('Empty Recipe');
      expect(almostRows[0].classList.contains('dark:hover:bg-surface-700/50')).toBe(true);
      expect(
        almostRows[0]
          .querySelector('i.pi-chevron-right')
          ?.classList.contains('group-hover:translate-x-0.5'),
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hides the almost-ready subsection when four or more recipes are already ready', async () => {
    const unit: Unit = {
      id: 1,
      name: 'gram',
      shortName: 'g',
      type: UnitType.Weight,
      toBaseFactor: 1,
    };
    const readyRecipes: Recipe[] = ['r1', 'r2', 'r3', 'r4'].map((id) => ({
      id,
      name: `Ready ${id}`,
      ingredients: [{ ingredientId: 'rice', quantity: 10, unitId: 1 }],
    }));
    const almost: Recipe = {
      id: 'miss-1',
      name: 'Almost One',
      ingredients: [{ ingredientId: 'missing', quantity: 10, unitId: 1 }],
    };

    await TestBed.configureTestingModule({
      imports: [
        CookableRecipesContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              home: {
                cookSpotlight: {
                  title: 'Recipes available',
                  almostReadyTitle: 'Almost ready',
                  missingOne: 'Missing 1 ingredient',
                  missingOther: 'Missing {{ count }} ingredients',
                },
                recipe: { browseAll: 'Browse recipes' },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(CookableRecipesContainerComponent);
    fixture.componentRef.setInput('recipes', readyRecipes);
    fixture.componentRef.setInput('allRecipes', [...readyRecipes, almost]);
    fixture.componentRef.setInput('units', [unit]);
    fixture.componentRef.setInput('pantryItems', []);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('a.almost-ready-row')).toHaveLength(0);
    expect(element.textContent).not.toContain('Almost ready');
  });

  it('shows almost-ready recipes instead of the empty state when zero recipes are fully ready', async () => {
    const unit: Unit = {
      id: 1,
      name: 'gram',
      shortName: 'g',
      type: UnitType.Weight,
      toBaseFactor: 1,
    };
    const almost: Recipe = {
      id: 'miss-1',
      name: 'Almost Dinner',
      ingredients: [{ ingredientId: 'missing', quantity: 10, unitId: 1 }],
    };

    await TestBed.configureTestingModule({
      imports: [
        CookableRecipesContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              home: {
                cookSpotlight: {
                  title: 'Recipes available',
                  almostReadyTitle: 'Almost ready',
                  missingOne: 'Missing 1 ingredient',
                  missingOther: 'Missing {{ count }} ingredients',
                },
                recipe: {
                  browseAll: 'Browse recipes',
                  emptyTitle: 'No recipes ready yet',
                  emptyDescription: 'Browse recipes to find your next meal.',
                },
              },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(CookableRecipesContainerComponent);
    fixture.componentRef.setInput('recipes', []);
    fixture.componentRef.setInput('allRecipes', [almost]);
    fixture.componentRef.setInput('units', [unit]);
    fixture.componentRef.setInput('pantryItems', []);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-empty-state')).toBeNull();
    expect(element.querySelectorAll('a.almost-ready-row')).toHaveLength(1);
    expect(element.textContent).toContain('Almost Dinner');
  });
});
