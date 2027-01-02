import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { PlannedMeal } from '@models/meal-planner.model';
import { beforeEach, describe, expect, it } from 'vitest';
import { TodayMealsContainerComponent } from './today-meals-container.component';

const translations = {
  home: {
    todayMeals: {
      title: "Today's meals",
      openPlanner: 'Open planner',
      planMeal: 'Plan a meal',
      emptyHint: 'Nothing planned for today yet.',
      cooked: 'Cooked',
      logged: 'Logged',
      ready: 'In stock',
      missingOne: 'Missing 1',
      missingOther: 'Missing {{ count }}',
      orderTypes: {
        restaurant: 'Dine-in',
        takeout: 'Takeout',
        delivery: 'Delivery',
      },
    },
    recipe: {
      minutes: '{{ count }}m',
      servings: '{{ count }} serv',
    },
  },
};

describe('TodayMealsContainerComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        TodayMealsContainerComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
        }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('renders a slim empty prompt with Plan a meal link for editors and Open planner for viewers', () => {
    const fixture = TestBed.createComponent(TodayMealsContainerComponent);
    fixture.componentRef.setInput('meals', []);
    fixture.componentRef.setInput('canEdit', true);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain("Today's meals");
    expect(element.textContent).toContain('Nothing planned for today yet.');
    const editorLink = element.querySelector('a[href="/meal-planner/new"]');
    expect(editorLink?.textContent).toContain('Plan a meal');

    fixture.componentRef.setInput('canEdit', false);
    fixture.detectChanges();
    expect(element.querySelector('a[href="/meal-planner/new"]')).toBeNull();
    expect(element.querySelector('a[href="/meal-planner"]')?.textContent).toContain('Open planner');
  });

  it('sorts meals in canonical order and renders recipe and dining cards with proper badges and links', () => {
    const meals: PlannedMeal[] = [
      {
        id: 'm-dinner',
        day: 'Friday',
        plannedDate: '2027-01-01',
        mealType: 'Dinner',
        recipeId: '',
        recipeName: 'Corner Cafe',
        cooked: true,
        missingIngredients: [],
        diningOrder: {
          id: 'ord-1',
          restaurantId: 'rest-1',
          restaurantName: 'Corner Cafe',
          orderType: 'delivery',
          deliveryProviderId: 'prov-1',
          deliveryProviderName: 'Uber Eats',
          orderedOn: '2027-01-01',
          items: [],
          charges: [],
          subtotalCents: 2000,
          chargesCents: 450,
          totalCents: 2450,
          isTotalManual: false,
          currency: 'USD',
          receiptPhotoId: null,
          source: 'manual',
          notes: null,
        },
      },
      {
        id: 'm-lunch',
        day: 'Friday',
        plannedDate: '2027-01-01',
        mealType: 'Lunch',
        recipeId: 'rec-pasta',
        recipeName: 'Tomato Pasta',
        cooked: false,
        prepTimeMinutes: 20,
        servings: 2,
        missingIngredients: ['Basil', 'Garlic'],
      },
      {
        id: 'm-breakfast',
        day: 'Friday',
        plannedDate: '2027-01-01',
        mealType: 'Breakfast',
        recipeId: 'rec-oats',
        recipeName: 'Overnight Oats',
        cooked: true,
        missingIngredients: [],
      },
    ];

    const fixture = TestBed.createComponent(TodayMealsContainerComponent);
    fixture.componentRef.setInput('meals', meals);
    fixture.componentRef.setInput('missingCountByMealId', { 'm-lunch': 2 });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const links = Array.from(element.querySelectorAll('a.meal-card'));
    expect(links).toHaveLength(3);
    links.forEach((link) => {
      expect(link.classList.contains('sub-card')).toBe(true);
      expect(link.classList.contains('sub-card-hover')).toBe(true);
      expect(link.classList.contains('justify-between')).toBe(false);
    });

    // Order: Breakfast -> Lunch -> Dinner
    expect(links[0].getAttribute('href')).toBe('/recipes/rec-oats');
    expect(links[0].textContent).toContain('Breakfast');
    expect(links[0].textContent).toContain('Overnight Oats');
    expect(links[0].textContent).toContain('Cooked');

    expect(links[1].getAttribute('href')).toBe('/recipes/rec-pasta');
    expect(links[1].textContent).toContain('Lunch');
    expect(links[1].textContent).toContain('Tomato Pasta');
    expect(links[1].textContent).toContain('Missing 2');

    expect(links[2].getAttribute('href')).toBe('/meal-planner/plan?mealId=m-dinner');
    expect(links[2].textContent).toContain('Dinner');
    expect(links[2].textContent).toContain('Corner Cafe');
    expect(links[2].textContent).toContain('Delivery');
    expect(links[2].textContent).toContain('Uber Eats');
    expect(links[2].textContent).toContain('$24.50');
  });
});
