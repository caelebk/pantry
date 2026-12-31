import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { UnitType } from '@models/unit.model';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { ItemsContainerComponent } from './items-container.component';

const item: Item = {
  id: 'stock-1',
  name: 'Expired tomatoes',
  quantity: 2,
  unit: { id: 1, name: 'pieces', shortName: 'pcs', type: UnitType.Count, toBaseFactor: 1 },
  location: { id: 1, name: 'Fridge' },
  purchaseDate: new Date('2020-01-01'),
  expirationDate: new Date('2020-01-02'),
  notes: '',
};

describe('Home stock rows', () => {
  async function render(items: Item[] = [item]) {
    await TestBed.configureTestingModule({
      imports: [
        ItemsContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: {
            en: {
              home: { stock: { editItem: 'Edit {{ name }}', removeItem: 'Remove {{ name }}' } },
            },
          },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: { isEditorOrOwner: signal(true) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ItemsContainerComponent);
    fixture.componentRef.setInput('items', items);
    fixture.componentRef.setInput('titleKey', 'home.stock.title');
    fixture.componentRef.setInput('footerMessageKey', 'home.stock.more');
    fixture.detectChanges();
    return fixture;
  }
  it('keeps expired names readable and links each hoverable row to its item detail page without inline actions', async () => {
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h4')?.className).not.toContain('line-through');
    const row = element.querySelector<HTMLAnchorElement>('a.stock-row');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('href')).toBe('/inventory/items/stock-1');
    expect(row?.classList.contains('hover:bg-surface-100/80')).toBe(true);
    expect(row?.classList.contains('dark:hover:bg-surface-700/50')).toBe(true);
    expect(element.querySelector('a[href="/inventory/items/stock-1/edit"]')).toBeNull();
    expect(element.querySelector('button[aria-label="Remove Expired tomatoes"]')).toBeNull();
  });
  it('does not reorder the input array while sorting the preview', async () => {
    const later = { ...item, id: 'later', expirationDate: new Date('2021-01-01') };
    const sooner = { ...item, id: 'sooner', expirationDate: new Date('2020-01-01') };
    const source = [later, sooner];
    await render(source);
    expect(source).toEqual([later, sooner]);
  });
  it('provides a canonical empty state', async () => {
    const fixture = await render([]);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('pantry-empty-state')).not.toBeNull();
  });
  it('bounds the Home preview and links remaining stock to inventory', async () => {
    const fixture = await render(
      Array.from({ length: 5 }, (_, i) => ({ ...item, id: `stock-${i}` })),
    );
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('.stock-row')).toHaveLength(4);
    expect(element.querySelector('a[href="/inventory/items"]')).not.toBeNull();
    expect(element.querySelector('a[href="/inventory/items"]')?.textContent).toContain('+1');
  });

  it('aligns its header height and fills card height consistently with Recipes Available', async () => {
    const fixture = await render();
    const element = fixture.nativeElement as HTMLElement;
    const card = element.querySelector('.stock-panel');
    expect(card?.classList.contains('glass-card')).toBe(true);
    expect(card?.classList.contains('h-full')).toBe(true);
    expect(card?.classList.contains('flex')).toBe(true);
    const header = card?.firstElementChild;
    expect(header?.classList.contains('min-h-[42px]')).toBe(true);
  });
});
