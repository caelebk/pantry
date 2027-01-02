import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { ShoppingItem } from '@models/shopping-list.model';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShoppingOverviewContainerComponent } from './shopping-overview-container.component';

const translations = {
  home: {
    shopping: {
      title: 'Shopping list',
      openList: 'Open list',
      addItem: 'Add item',
      emptyTitle: 'List is clear',
      emptyDescription: 'Nothing left to pick up right now.',
      moreItems: '+{{ count }} more on list',
      checkedFooterOne: '1 checked item ready to restock',
      checkedFooterOther: '{{ count }} checked items ready to restock',
      restockCta: 'Restock',
    },
  },
};

function makeItem(id: string, name: string, checked = false, storeName?: string): ShoppingItem {
  return {
    id,
    name,
    category: 'General',
    quantity: 2,
    unit: 'pc',
    checked,
    storeName,
  };
}

describe('ShoppingOverviewContainerComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        ShoppingOverviewContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('renders a quiet clear state with Add item link when the list is empty', () => {
    const fixture = TestBed.createComponent(ShoppingOverviewContainerComponent);
    fixture.componentRef.setInput('items', []);
    fixture.componentRef.setInput('canEdit', true);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('List is clear');
    expect(element.querySelector('a[href="/shopping-list/new"]')?.textContent).toContain(
      'Add item',
    );
  });

  it('renders up to 4 unchecked items, +N more indicator, and a restock footer when checked items exist', () => {
    const items: ShoppingItem[] = [
      makeItem('1', 'Milk', false, 'Costco'),
      makeItem('2', 'Eggs', false, 'Trader Joes'),
      makeItem('3', 'Bread', false),
      makeItem('4', 'Butter', false),
      makeItem('5', 'Apples', false),
      makeItem('6', 'Oats', false),
      makeItem('7', 'Spinach', true),
      makeItem('8', 'Tomatoes', true),
    ];

    const fixture = TestBed.createComponent(ShoppingOverviewContainerComponent);
    fixture.componentRef.setInput('items', items);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const rows = Array.from(element.querySelectorAll('a.shopping-row'));
    expect(rows).toHaveLength(4);
    expect(rows[0].textContent).toContain('Milk');
    expect(rows[0].textContent).toContain('2 pc');
    expect(rows[0].textContent).toContain('Costco');
    expect(element.textContent).not.toContain('Apples');
    expect(element.textContent).toContain('+2 more on list');

    const restockLink = element.querySelector('a[href="/shopping-list/restock"]');
    expect(restockLink).not.toBeNull();
    expect(element.textContent).toContain('2 checked items ready to restock');
    expect(restockLink?.textContent).toContain('Restock');
  });
});
