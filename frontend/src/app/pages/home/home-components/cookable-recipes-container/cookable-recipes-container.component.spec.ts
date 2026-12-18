import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Recipe } from '@models/recipe.model';
import { describe, expect, it } from 'vitest';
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

  it('stretches its card to full height with a 42px-aligned header', async () => {
    const element = await render({ id: 'recipe-1', name: 'Dinner' });
    const card = element.querySelector('.glass-card');
    expect(card?.classList.contains('h-full')).toBe(true);
    expect(card?.classList.contains('flex')).toBe(true);
    expect(card?.classList.contains('flex-col')).toBe(true);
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
});
