import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { OrderType } from '@models/dining.model';
import { MealType, PlannedMeal } from '@models/meal-planner.model';
import { BadgeComponent, CardSurfaceDirective } from '@ui';
import { formatCents } from '@utility/dining';

const MEAL_TYPE_ORDER: Record<MealType, number> = {
  Breakfast: 0,
  Lunch: 1,
  Dinner: 2,
  Snacks: 3,
};

@Component({
  selector: 'pantry-today-meals-container',
  standalone: true,
  imports: [RouterLink, TranslocoModule, BadgeComponent, CardSurfaceDirective],
  templateUrl: './today-meals-container.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TodayMealsContainerComponent {
  meals = input<PlannedMeal[]>([]);
  missingCountByMealId = input<Record<string, number>>({});
  canEdit = input<boolean>(true);

  sortedMeals = computed(() =>
    [...this.meals()].sort(
      (a, b) => (MEAL_TYPE_ORDER[a.mealType] ?? 99) - (MEAL_TYPE_ORDER[b.mealType] ?? 99),
    ),
  );

  formatTotal(cents: number): string {
    return formatCents(cents);
  }

  orderTypeKey(orderType: OrderType): string {
    return `home.todayMeals.orderTypes.${orderType}`;
  }

  missingCount(meal: PlannedMeal): number | null {
    if (meal.diningOrder || !meal.recipeId) return null;
    const map = this.missingCountByMealId();
    return Object.prototype.hasOwnProperty.call(map, meal.id) ? map[meal.id] : null;
  }
}
