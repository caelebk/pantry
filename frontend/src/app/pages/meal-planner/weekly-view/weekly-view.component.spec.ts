import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { DiningOrderDTO } from '@models/dining.model';
import { PlannedMeal } from '@models/meal-planner.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { WeeklyViewComponent } from './weekly-view.component';

const mergedTranslations = {
  ...translations,
  dining: {
    ...translations.dining,
    weekly: {
      eaten: 'Eaten',
      markAsEaten: 'Mark as eaten',
      markAsNotEaten: 'Mark as not eaten',
      markEaten: 'Mark {{name}} as eaten',
      markNotEaten: 'Mark {{name}} as not eaten',
      edit: 'Edit',
      editMeal: 'Edit {{name}}',
      estimateAmount: '· {{prefix}} {{amount}}',
      actualAmount: '· {{amount}}',
    },
  },
};

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const meal = (overrides: Partial<PlannedMeal>): PlannedMeal => ({
  id: 'm1',
  day: 'Monday',
  plannedDate: '2026-11-30',
  mealType: 'Dinner',
  recipeId: 'r1',
  recipeName: 'Spaghetti',
  cooked: false,
  cookedAt: null,
  missingIngredients: [],
  servings: 2,
  ...overrides,
});

const diningOrder = (overrides: Partial<DiningOrderDTO> = {}): DiningOrderDTO => ({
  id: 'ord-1',
  restaurantId: 'rest-1',
  restaurantName: 'Pai Northern Thai',
  orderType: 'delivery',
  orderedOn: '2026-11-30',
  items: [],
  charges: [],
  subtotalCents: 4000,
  chargesCents: 500,
  totalCents: 4500,
  isTotalManual: false,
  currency: 'USD',
  receiptPhotoId: null,
  source: 'manual',
  notes: null,
  ...overrides,
});

describe('WeeklyViewComponent', () => {
  let missing: Record<string, string[] | null>;
  const service = {
    days,
    toggleCooked: vi.fn(),
    removeMealPlan: vi.fn(),
    missingFor: (m: PlannedMeal) => missing[m.id] ?? null,
  };

  const setup = (meals: PlannedMeal[], todayDate = '2026-12-02', weekStartDate = '2026-11-30') => {
    const fixture = TestBed.createComponent(WeeklyViewComponent);
    fixture.componentInstance.todayDate.set(todayDate);
    fixture.componentInstance.weekStartDate = weekStartDate;
    fixture.componentInstance.meals = meals;
    fixture.detectChanges();
    return fixture;
  };

  beforeEach(() => {
    missing = {};
    service.toggleCooked.mockClear();
    service.removeMealPlan.mockClear();
    TestBed.configureTestingModule({
      imports: [
        TranslocoTestingModule.forRoot({
          langs: { en: mergedTranslations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MealPlannerService, useValue: service },
      ],
    });
  });

  it('renders a table with 4 meal type rows, 7 day columns, and formatted dates', () => {
    const el: HTMLElement = setup([], '2026-11-30', '2026-11-30').nativeElement;
    const headers = [...el.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers.length).toBe(8);
    expect(headers[0]).toBe('Meal');
    days.forEach((day, idx) => expect(headers[idx + 1]).toContain(day));
    expect(headers[1]).toContain('Nov 30');
    expect(headers[7]).toContain('Dec 6');
    const rows = el.querySelectorAll('tbody tr');
    expect(rows.length).toBe(4);
    rows.forEach((row) => expect(row.querySelectorAll('td').length).toBe(7));
    expect(
      [...rows].map((row) => row.querySelector('th[scope="row"]')?.textContent?.trim()),
    ).toEqual(['Breakfast', 'Lunch', 'Dinner', 'Snacks']);
  });

  it('puts meals in the right cell by exact date and ignores other weeks', () => {
    missing = { m1: ['Basil'], mOtherWeek: [] };
    const el: HTMLElement = setup(
      [
        meal({ day: 'Tuesday', plannedDate: '2026-12-01', mealType: 'Lunch' }),
        meal({
          id: 'mOtherWeek',
          day: 'Monday',
          plannedDate: '2026-11-23',
          mealType: 'Dinner',
          recipeName: 'Old Week Stew',
        }),
      ],
      '2026-11-30',
    ).nativeElement;
    const cell = el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[1];
    expect(cell.textContent).toContain('Spaghetti');
    expect(cell.textContent).toContain('1 missing');
    expect(cell.querySelector('span.whitespace-nowrap')?.textContent).toContain('1 missing');
    expect(cell.querySelector('a')?.getAttribute('href')).toBe('/recipes/r1');
    expect(el.querySelectorAll('tbody tr')[0].textContent).not.toContain('Spaghetti');
    expect(el.textContent).not.toContain('Old Week Stew');
  });

  it('shows stock status only when stock is known', () => {
    missing = { m1: [], m2: null };
    const el: HTMLElement = setup(
      [meal({ id: 'm1' }), meal({ id: 'm2', mealType: 'Lunch', recipeName: 'Soup' })],
      '2026-11-30',
    ).nativeElement;
    const dinnerMondayCell = el.querySelectorAll('tbody tr')[2].querySelectorAll('td')[0];
    const lunchMondayCell = el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[0];
    expect(dinnerMondayCell.textContent).toContain('In stock');
    expect(lunchMondayCell.textContent).not.toContain('In stock');
    expect(lunchMondayCell.textContent).not.toContain('missing');
  });

  it('renders dining cells with order type icon, label, estimate vs actual total, and no stock status', () => {
    missing = { mDiningPlanned: ['Garlic'], mDiningEaten: [] };
    const el: HTMLElement = setup(
      [
        meal({
          id: 'mDiningPlanned',
          recipeId: '',
          recipeName: 'Pai Northern Thai',
          mealType: 'Dinner',
          plannedDate: '2026-12-03',
          day: 'Thursday',
          cooked: false,
          diningOrder: diningOrder({
            orderType: 'delivery',
            totalCents: 4500,
          }),
        }),
        meal({
          id: 'mDiningEaten',
          recipeId: '',
          recipeName: 'Khao San Road',
          mealType: 'Lunch',
          plannedDate: '2026-12-01',
          day: 'Tuesday',
          cooked: true,
          diningOrder: diningOrder({
            id: 'ord-2',
            restaurantName: 'Khao San Road',
            orderType: 'restaurant',
            totalCents: 4720,
          }),
        }),
        meal({
          id: 'mTagOnly',
          recipeId: 'r-tag',
          recipeName: 'Homemade Pizza',
          mealType: 'Lunch',
          plannedDate: '2026-12-03',
          day: 'Thursday',
          tags: ['Delivery', 'Takeout', 'Restaurant'],
          diningOrder: null,
        }),
      ],
      '2026-12-02',
    ).nativeElement;

    const plannedCell = el.querySelectorAll('tbody tr')[2].querySelectorAll('td')[3];
    expect(plannedCell.textContent).toContain('Pai Northern Thai');
    expect(plannedCell.textContent).toContain('Delivery');
    expect(plannedCell.textContent).toContain('Est. $45.00');
    expect(plannedCell.querySelector('i.pi-truck')).not.toBeNull();
    expect(plannedCell.textContent).not.toContain('missing');
    expect(plannedCell.textContent).not.toContain('In stock');
    expect(plannedCell.textContent).not.toContain('Eaten');
    expect(plannedCell.querySelector('.tabular-nums')).not.toBeNull();
    expect(plannedCell.querySelector('[title="Pai Northern Thai"]')).not.toBeNull();

    const eatenCell = el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[1];
    expect(eatenCell.textContent).toContain('Khao San Road');
    expect(eatenCell.textContent).toContain('Dine-in');
    expect(eatenCell.textContent).toContain('$47.20');
    expect(eatenCell.textContent).not.toContain('Est.');
    expect(eatenCell.textContent).toContain('Eaten');
    expect(eatenCell.querySelector('i.pantry-icon-utensils')).not.toBeNull();
    expect(eatenCell.textContent).not.toContain('Cooked');
    expect(eatenCell.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe(
      'Mark Khao San Road as not eaten',
    );

    // Legacy tags must NEVER trigger dining cell rendering
    const tagOnlyCell = el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[3];
    expect(tagOnlyCell.textContent).toContain('Homemade Pizza');
    expect(tagOnlyCell.querySelector('i.pi-truck')).toBeNull();
    expect(tagOnlyCell.querySelector('i.pi-shopping-bag')).toBeNull();
    expect(tagOnlyCell.querySelector('i.pantry-icon-utensils')).toBeNull();
  });

  it('uses takeout icon pi-shopping-bag for takeout orders and omits price when totalCents is 0', () => {
    const el: HTMLElement = setup(
      [
        meal({
          id: 'mTakeout',
          recipeId: '',
          recipeName: 'Chipotle',
          diningOrder: diningOrder({
            restaurantName: 'Chipotle',
            orderType: 'takeout',
            totalCents: 0,
          }),
        }),
      ],
      '2026-11-30',
    ).nativeElement;

    const cell = el.querySelectorAll('tbody tr')[2].querySelectorAll('td')[0];
    expect(cell.textContent).toContain('Takeout');
    expect(cell.querySelector('i.pi-shopping-bag')).not.toBeNull();
    expect(cell.textContent).not.toContain('$0.00');
  });

  it('provides Edit link and Mark as eaten action (never Cook mode) for dining meals', () => {
    const fixture = setup([
      meal({
        id: 'mDining',
        recipeId: '',
        recipeName: 'Pai Northern Thai',
        cooked: false,
        diningOrder: diningOrder(),
      }),
    ]);
    const cookRequested = vi.fn();
    fixture.componentInstance.cookMealRequested.subscribe(cookRequested);

    const cell = fixture.nativeElement.querySelectorAll('tbody tr')[2].querySelectorAll('td')[0];
    const editLink = cell.querySelector(
      'a[aria-label="Edit Pai Northern Thai"]',
    ) as HTMLAnchorElement;
    expect(editLink).not.toBeNull();
    expect(editLink.getAttribute('href')).toBe('/meal-planner/plan?mealId=mDining');

    const eatenBtn = cell.querySelector(
      'button[aria-label="Mark Pai Northern Thai as eaten"]',
    ) as HTMLButtonElement;
    expect(eatenBtn).not.toBeNull();
    expect(eatenBtn.getAttribute('title')).toBe('Mark as eaten');
    eatenBtn.click();
    expect(cookRequested).not.toHaveBeenCalled();
    expect(service.toggleCooked).toHaveBeenCalledWith('mDining');

    // Phone list also shows 42px Edit and Mark as eaten actions
    const phoneItem = fixture.nativeElement.querySelectorAll('ul > li')[0];
    const phoneEditLink = phoneItem.querySelector(
      'a[aria-label="Edit Pai Northern Thai"]',
    ) as HTMLAnchorElement;
    expect(phoneEditLink?.classList.contains('btn-icon')).toBe(true);
    expect(phoneEditLink?.getAttribute('href')).toBe('/meal-planner/plan?mealId=mDining');
    const phoneEatenBtn = phoneItem.querySelector(
      'button[aria-label="Mark Pai Northern Thai as eaten"]',
    ) as HTMLButtonElement;
    expect(phoneEatenBtn?.classList.contains('btn-icon')).toBe(true);
  });

  it('visually indicates past columns and past meals on the calendar', () => {
    missing = { mPastUncooked: ['Basil'], mPastCooked: ['Basil'], mUpcoming: ['Basil'] };
    const el: HTMLElement = setup(
      [
        meal({
          id: 'mPastUncooked',
          day: 'Monday',
          plannedDate: '2026-11-30',
          mealType: 'Dinner',
          recipeName: 'Monday Tacos',
          cooked: false,
        }),
        meal({
          id: 'mPastCooked',
          day: 'Tuesday',
          plannedDate: '2026-12-01',
          mealType: 'Dinner',
          recipeName: 'Tuesday Curry',
          cooked: true,
        }),
        meal({
          id: 'mUpcoming',
          day: 'Thursday',
          plannedDate: '2026-12-03',
          mealType: 'Dinner',
          recipeName: 'Thursday Pasta',
          cooked: false,
        }),
      ],
      '2026-12-02',
      '2026-11-30',
    ).nativeElement;

    const headerCells = el.querySelectorAll('thead th');
    expect(headerCells[1].getAttribute('data-past')).toBe('true'); // Monday
    expect(headerCells[2].getAttribute('data-past')).toBe('true'); // Tuesday
    expect(headerCells[3].getAttribute('data-past')).toBeNull(); // Wednesday (today)
    expect(headerCells[4].getAttribute('data-past')).toBeNull(); // Thursday (upcoming)

    const dinnerRowCells = el.querySelectorAll('tbody tr')[2].querySelectorAll('td');
    // Past uncooked meal: recessed column, muted link, shows Past indicator instead of N missing
    expect(dinnerRowCells[0].getAttribute('data-past')).toBe('true');
    expect(dinnerRowCells[0].textContent).toContain('Past');
    expect(dinnerRowCells[0].textContent).not.toContain('1 missing');
    expect(dinnerRowCells[0].querySelector('i.pi-history')).not.toBeNull();
    expect(dinnerRowCells[0].querySelector('a')?.className).toContain('text-surface-600');

    // Past cooked meal: recessed column, keeps Cooked + strikethrough
    expect(dinnerRowCells[1].getAttribute('data-past')).toBe('true');
    expect(dinnerRowCells[1].textContent).toContain('Cooked');
    expect(dinnerRowCells[1].querySelector('a')?.className).toContain('line-through');

    // Upcoming meal: not past, shows 1 missing and full-contrast title
    expect(dinnerRowCells[3].getAttribute('data-past')).toBeNull();
    expect(dinnerRowCells[3].textContent).toContain('1 missing');
    expect(dinnerRowCells[3].querySelector('a')?.className).toContain('text-surface-900');

    // Mobile list also marks past days
    const mobileDays = el.querySelectorAll('ul > li');
    expect(mobileDays[0].getAttribute('data-past')).toBe('true');
    expect(mobileDays[2].getAttribute('data-past')).toBeNull();
  });

  it('marks cooked meals', () => {
    const el: HTMLElement = setup([meal({ cooked: true })]).nativeElement;
    const cell = el.querySelectorAll('tbody tr')[2].querySelectorAll('td')[0];
    expect(cell.textContent).toContain('Cooked');
    const link = cell.querySelector('a');
    expect(link?.className).toContain('line-through');
    expect(link?.classList.contains('transition-[color,opacity]')).toBe(true);
    expect(link?.classList.contains('motion-reduce:transition-none')).toBe(true);
    const statusEl = cell.querySelector('span.whitespace-nowrap');
    expect(statusEl?.classList.contains('transition-[color,opacity]')).toBe(true);
    expect(statusEl?.classList.contains('motion-reduce:transition-none')).toBe(true);
    expect(cell.querySelector('button[aria-pressed="true"]')?.getAttribute('aria-label')).toBe(
      'Mark Spaghetti as not cooked',
    );
    expect(cell.querySelector('button[aria-pressed="true"] i')?.className).toContain('pi-undo');
  });

  it('marks today on the column header only when viewing the current week', () => {
    const el: HTMLElement = setup([], '2026-12-02', '2026-11-30').nativeElement;
    const current = el.querySelectorAll('thead th[aria-current="date"]');
    expect(current.length).toBe(1);
    expect(current[0].textContent).toContain('Wednesday');
    expect(current[0].textContent).toContain('Today');
    expect(el.querySelector('thead th:nth-child(2)')?.textContent).not.toContain('Today');
    expect(el.querySelectorAll('tbody th[aria-current="date"]').length).toBe(0);

    // Viewing last week should not highlight Wednesday as Today
    const pastWeekEl: HTMLElement = setup([], '2026-12-02', '2026-11-23').nativeElement;
    expect(pastWeekEl.querySelectorAll('thead th[aria-current="date"]').length).toBe(0);
    expect(pastWeekEl.textContent).not.toContain('Today');
  });

  it('emits date, day, and meal type from an empty cell', () => {
    const fixture = setup([], '2026-12-02', '2026-11-30');
    const requested = vi.fn();
    fixture.componentInstance.addMealRequested.subscribe(requested);
    const button = fixture.nativeElement
      .querySelectorAll('tbody tr')[2]
      .querySelectorAll('td')[2]
      .querySelector('button') as HTMLButtonElement;
    expect(button.textContent?.trim()).toBe('Add dinner');
    button.click();
    expect(requested).toHaveBeenCalledWith({
      date: '2026-12-02',
      day: 'Wednesday',
      mealType: 'Dinner',
    });
  });

  it('emits cookMealRequested for uncooked meals with a recipeId and falls back to toggleCooked otherwise', () => {
    const fixture = setup([
      meal({ id: 'm1', recipeId: 'r1', recipeName: 'Spaghetti', cooked: false }),
      meal({
        id: 'm2',
        mealType: 'Lunch',
        recipeId: '',
        recipeName: 'Custom Meal',
        cooked: false,
      }),
    ]);
    const cookRequested = vi.fn();
    fixture.componentInstance.cookMealRequested.subscribe(cookRequested);

    const el: HTMLElement = fixture.nativeElement;
    const dinnerCell = el.querySelectorAll('tbody tr')[2].querySelectorAll('td')[0];
    (
      dinnerCell.querySelector('[aria-label="Mark Spaghetti as cooked"]') as HTMLButtonElement
    ).click();
    expect(cookRequested).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'm1', recipeId: 'r1' }),
    );
    expect(service.toggleCooked).not.toHaveBeenCalled();

    const lunchCell = el.querySelectorAll('tbody tr')[1].querySelectorAll('td')[0];
    (
      lunchCell.querySelector('[aria-label="Mark Custom Meal as cooked"]') as HTMLButtonElement
    ).click();
    expect(service.toggleCooked).toHaveBeenCalledWith('m2');

    (
      dinnerCell.querySelector('[aria-label="Remove Spaghetti from plan"]') as HTMLButtonElement
    ).click();
    expect(service.removeMealPlan).toHaveBeenCalledWith('m1');
  });

  it('lists days with only filled meals on phones and emits the date and day for add', () => {
    const fixture = setup([meal({ day: 'Thursday', plannedDate: '2026-12-03' })]);
    const requested = vi.fn();
    fixture.componentInstance.addMealRequested.subscribe(requested);
    const items = fixture.nativeElement.querySelectorAll('ul > li');
    expect(items.length).toBe(7);
    expect(items[3].textContent).toContain('Dinner');
    expect(items[3].textContent).toContain('Spaghetti');
    expect(items[3].textContent).not.toContain('Nothing planned');
    expect(items[0].textContent).toContain('Nothing planned');
    const removeBtn = items[3].querySelector('[aria-label="Remove Spaghetti from plan"]');
    expect(removeBtn?.classList.contains('btn-icon')).toBe(true);
    expect(removeBtn?.classList.contains('active:scale-95')).toBe(true);
    expect(removeBtn?.classList.contains('motion-reduce:transform-none')).toBe(true);
    (items[3].querySelector('[aria-label="Add a meal for Thursday"]') as HTMLButtonElement).click();
    expect(requested).toHaveBeenCalledWith({
      date: '2026-12-03',
      day: 'Thursday',
      mealType: undefined,
    });
  });

  it('reveals empty-cell add buttons vertically by column rather than horizontally by row', () => {
    const el: HTMLElement = setup([]).nativeElement;
    const table = el.querySelector('table.meal-calendar');
    expect(table).not.toBeNull();

    const rows = Array.from(el.querySelectorAll('tbody tr'));
    for (const row of rows) {
      expect(row.classList.contains('group')).toBe(false);
    }

    const addButton = el.querySelector('tbody td button.meal-calendar__add');
    expect(addButton).not.toBeNull();
    expect(addButton?.classList.contains('cursor-pointer')).toBe(true);
    expect(addButton?.classList.contains('opacity-45')).toBe(true);
    expect(addButton?.classList.contains('opacity-0')).toBe(false);
    expect(addButton?.classList.contains('group-hover:opacity-100')).toBe(false);

    const scss = readFileSync(
      resolve(process.cwd(), 'src/app/pages/meal-planner/weekly-view/weekly-view.component.scss'),
      'utf8',
    );
    expect(scss).toContain('.meal-calendar:has(');
    expect(scss).toContain('.meal-calendar__add');
  });
});
