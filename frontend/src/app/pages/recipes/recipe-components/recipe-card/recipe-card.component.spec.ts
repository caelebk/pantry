import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoService, TranslocoTestingModule } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Unit } from '@models/unit.model';
import { of } from 'rxjs';
import { vi } from 'vitest';
import en from '../../../../../../public/i18n/en.json';
import { MediaService } from '../../../../services/media.service';
import { RecipeCardComponent } from './recipe-card.component';

describe('RecipeCardComponent browse summaries', () => {
  let component: RecipeCardComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: TranslocoService, useValue: { translate: vi.fn() } }],
    });
    component = TestBed.runInInjectionContext(() => new RecipeCardComponent());
    component.recipe = {
      id: 'recipe',
      name: 'Soup',
      ingredients: [
        { ingredientId: 'tomato', quantity: 0.5, unitId: 1 },
        { ingredientId: 'onion', quantity: 2 },
      ],
    };
    component.ingredientMap.set('tomato', { name: 'Tomatoes' } as Ingredient);
    component.ingredientMap.set('onion', { name: 'Onions' } as Ingredient);
  });

  afterEach(() => vi.useRealTimers());

  it('does not imply a complete cooking time from partial or invalid time data', () => {
    expect(component.totalTime).toBeNull();
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.timeNotSet', count: null });
    component.recipe.prepTime = 0;
    expect(component.totalTime).toBeNull();
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.prepMinutes', count: 0 });
    component.recipe.cookTime = 15;
    expect(component.totalTime).toBe(15);
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.totalMinutes', count: 15 });
    component.recipe.prepTime = -1;
    expect(component.totalTime).toBeNull();
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.cookMinutes', count: 15 });
    component.recipe.prepTime = NaN;
    component.recipe.cookTime = Infinity;
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.timeNotSet', count: null });
    component.recipe.prepTime = 0;
    component.recipe.cookTime = 0;
    expect(component.totalTime).toBe(0);
    expect(component.timeSummary).toEqual({ key: 'recipes.browse.totalMinutes', count: 0 });
  });

  it('leaves unknown difficulty unset and falls back to known IDs', () => {
    expect(component.difficultyKey).toBeNull();
    component.recipe.difficulty = 'Unknown';
    expect(component.difficultyKey).toBeNull();
    component.recipe.difficultyId = 2;
    expect(component.difficultyKey).toBe('recipes.browse.difficultyMedium');
    component.recipe.difficulty = ' Easy ';
    expect(component.difficultyKey).toBe('recipes.browse.difficultyEasy');
    component.recipe.difficulty = '';
    component.recipe.difficultyId = 99;
    expect(component.difficultyKey).toBeNull();
  });

  it('distinguishes absent, insufficient and expired shortages with base-unit quantities', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 9, 10));
    component.unitMap.set(1, { toBaseFactor: 1000 } as Unit);
    component.availableBaseMap.set('tomato', 450);
    component.recipe.ingredients!.push({ ingredientId: 'salt', quantity: 1 });
    component.pantryItems = [
      { ingredientId: 'onion', name: 'Onion', quantity: 1, expirationDate: new Date(2026, 9, 8) },
    ] as Item[];
    expect(component.shortages).toEqual([
      { ingredientId: 'tomato', name: 'Tomatoes', reason: 'insufficient' },
      { ingredientId: 'onion', name: 'Onions', reason: 'expired' },
      { ingredientId: 'salt', name: 'salt', reason: 'absent' },
    ]);
    component.availableBaseMap.set('tomato', 500);
    component.availableBaseMap.set('onion', 2);
    component.availableBaseMap.set('salt', 1);
    expect(component.shortages).toEqual([]);
    expect(component.ingredientStats.isFullyMakeable).toBe(true);
  });

  it('reports stock counts and a bounded percentage for the progress bar', () => {
    component.unitMap.set(1, { toBaseFactor: 1000 } as Unit);
    component.availableBaseMap.set('tomato', 500);
    expect(component.ingredientStats).toEqual({
      availableCount: 1,
      totalCount: 2,
      percentage: 50,
      isFullyMakeable: false,
    });
    component.availableBaseMap.set('onion', 1);
    expect(component.ingredientStats).toEqual({
      availableCount: 1,
      totalCount: 2,
      percentage: 50,
      isFullyMakeable: false,
    });
    component.availableBaseMap.set('onion', 2);
    expect(component.ingredientStats).toEqual({
      availableCount: 2,
      totalCount: 2,
      percentage: 100,
      isFullyMakeable: true,
    });
    component.recipe.ingredients!.push({ ingredientId: 'salt', quantity: 1 });
    component.availableBaseMap.set('salt', 1);
    expect(component.ingredientStats).toEqual({
      availableCount: 3,
      totalCount: 3,
      percentage: 100,
      isFullyMakeable: true,
    });
    component.availableBaseMap.delete('onion');
    expect(component.ingredientStats).toEqual({
      availableCount: 2,
      totalCount: 3,
      percentage: 67,
      isFullyMakeable: false,
    });
    component.recipe.ingredients = [];
    expect(component.ingredientStats).toEqual({
      availableCount: 0,
      totalCount: 0,
      percentage: 100,
      isFullyMakeable: true,
    });
  });
});

describe('RecipeCardComponent layout', () => {
  it('places time, servings, and difficulty in the header and omits the needed badge above the stock row', async () => {
    await TestBed.configureTestingModule({
      imports: [
        RecipeCardComponent,
        TranslocoTestingModule.forRoot({
          langs: { en },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(RecipeCardComponent);
    const card = fixture.componentInstance;
    card.recipe = {
      id: 'r1',
      name: 'Spinach Salad',
      description: 'Fresh salad.',
      prepTime: 10,
      cookTime: 15,
      servings: 2,
      difficulty: 'Easy',
      ingredients: [{ ingredientId: 'spinach', quantity: 100 }],
    };
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const header = root.querySelector('.recipe-card__header')!;
    const meta = header.querySelector('.recipe-card__meta');
    expect(meta).not.toBeNull();
    expect(meta?.textContent).toContain('25 min total');
    expect(meta?.textContent).toContain('2 servings');
    expect(meta?.textContent).toContain('Easy');
    expect(header.querySelector('pantry-badge')).toBeNull();

    expect(root.querySelector('pantry-badge')).toBeNull();
    const stock = root.querySelector('.recipe-card__stock')!;
    expect(stock.textContent).toContain('0 of 1 in stock');
    expect(root.querySelector('pantry-auth-image')).toBeNull();
  });

  it('renders a thumbnail via pantry-auth-image when recipe has photoUrl or photoId', async () => {
    await TestBed.configureTestingModule({
      imports: [
        RecipeCardComponent,
        TranslocoTestingModule.forRoot({
          langs: { en },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideRouter([]),
        {
          provide: MediaService,
          useValue: { getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RecipeCardComponent);
    const card = fixture.componentInstance;
    card.recipe = {
      id: 'r2',
      name: 'Herb Soup',
      photoId: 'media-2',
      photoUrl: '/api/v1/media/media-2',
      ingredients: [],
    };
    fixture.detectChanges();

    const img = fixture.nativeElement.querySelector('pantry-auth-image img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('blob:mock:/api/v1/media/media-2');
  });

  it('renders an accessible expiry-rescue badge with icon and text when expiringMatchCount > 0', async () => {
    await TestBed.configureTestingModule({
      imports: [
        RecipeCardComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              ...en,
              recipes: {
                ...en.recipes,
                browse: {
                  ...en.recipes.browse,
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

    const fixture = TestBed.createComponent(RecipeCardComponent);
    const card = fixture.componentInstance;
    card.recipe = {
      id: 'r3',
      name: 'Rescue Frittata',
      expiringMatchCount: 3,
      ingredients: [{ ingredientId: 'spinach', quantity: 100 }],
    };
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('pantry-badge');
    expect(badge).not.toBeNull();
    expect(badge?.textContent?.trim()).toContain('Uses 3 expiring items');
    expect(badge?.querySelector('i.pi.pi-clock[aria-hidden="true"]')).not.toBeNull();
  });

  it('computes expiry-rescue badge from non-expired items within 7 days and ignores expired or >7d items', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-03T12:00:00Z'));

    await TestBed.configureTestingModule({
      imports: [
        RecipeCardComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              ...en,
              recipes: {
                ...en.recipes,
                browse: {
                  ...en.recipes.browse,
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

    const fixture = TestBed.createComponent(RecipeCardComponent);
    const card = fixture.componentInstance;
    card.recipe = {
      id: 'r4',
      name: 'Tomato Toast',
      ingredients: [
        { ingredientId: 'tomato', quantity: 100 },
        { ingredientId: 'spinach', quantity: 50 },
        { ingredientId: 'rice', quantity: 100 },
      ],
    };
    card.pantryItems = [
      // Tomato expires in 2 days (counts as 1)
      {
        id: 'i1',
        ingredientId: 'tomato',
        name: 'Tomatoes',
        quantity: 200,
        expirationDate: new Date('2026-10-05T12:00:00Z'),
      },
      // Second tomato batch expires in 4 days (same distinct ingredient -> still 1)
      {
        id: 'i2',
        ingredientId: 'tomato',
        name: 'Tomatoes 2',
        quantity: 100,
        expirationDate: new Date('2026-10-07T12:00:00Z'),
      },
      // Expired spinach -> excluded
      {
        id: 'i3',
        ingredientId: 'spinach',
        name: 'Spinach',
        quantity: 100,
        expirationDate: new Date('2026-10-01T12:00:00Z'),
      },
      // Fresh rice (20 days) -> excluded
      {
        id: 'i4',
        ingredientId: 'rice',
        name: 'Rice',
        quantity: 500,
        expirationDate: new Date('2026-10-23T12:00:00Z'),
      },
    ] as Item[];
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('pantry-badge');
    expect(badge).not.toBeNull();
    expect(badge?.textContent?.trim()).toContain('Uses 1 expiring item');
    vi.useRealTimers();
  });
});
