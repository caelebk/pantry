import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  EventEmitter,
  inject,
  Input,
  Output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { OrderType } from '@models/dining.model';
import { DayOfWeek, MealType, PlannedMeal } from '@models/meal-planner.model';
import { MealPlannerService } from '@services/meal-planner.service';
import { CardComponent } from '@ui';
import { listItemMotion } from '@utility/animationUtility/animations';
import { formatCents, ORDER_TYPE_ICON } from '@utility/dining';
import {
  formatShortDate,
  getMondayOfWeek,
  getWeekDates,
  toDateString,
} from '@utility/meal-planner-dates';

@Component({
  selector: 'pantry-weekly-view',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, TranslocoModule, CardComponent],
  templateUrl: './weekly-view.component.html',
  styleUrl: './weekly-view.component.scss',
  animations: [listItemMotion],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WeeklyViewComponent {
  readonly mealPlannerService = inject(MealPlannerService);

  readonly mealsInput = signal<PlannedMeal[]>([]);
  readonly weekStartInput = signal<string>(getMondayOfWeek(new Date()));

  @Input() set meals(val: PlannedMeal[]) {
    this.mealsInput.set(val || []);
  }
  get meals(): PlannedMeal[] {
    return this.mealsInput();
  }

  @Input() set weekStartDate(val: string) {
    if (val) this.weekStartInput.set(val);
  }
  get weekStartDate(): string {
    return this.weekStartInput();
  }

  @Output() addMealRequested = new EventEmitter<{
    date: string;
    day: DayOfWeek;
    mealType?: MealType;
  }>();

  @Output() cookMealRequested = new EventEmitter<PlannedMeal>();

  readonly mealTypes: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];

  /** The current local calendar date (YYYY-MM-DD). Override in tests as needed. */
  readonly todayDate = signal<string>(toDateString(new Date()));

  readonly weekColumns = computed(() => {
    const today = this.todayDate();
    return getWeekDates(this.weekStartInput()).map((entry) => ({
      ...entry,
      shortDate: formatShortDate(entry.dateStr),
      isPast: entry.dateStr < today,
    }));
  });

  readonly mealsBySlotMap = computed(() => {
    const map = new Map<string, PlannedMeal[]>();
    for (const m of this.mealsInput()) {
      const key = `${m.plannedDate}_${m.mealType}`;
      const list = map.get(key) || [];
      list.push(m);
      map.set(key, list);
    }
    return map;
  });

  readonly mealsByDateMap = computed(() => {
    const map = new Map<string, PlannedMeal[]>();
    for (const m of this.mealsInput()) {
      const list = map.get(m.plannedDate) || [];
      list.push(m);
      map.set(m.plannedDate, list);
    }
    return map;
  });

  getMealsForDate(dateStr: string): PlannedMeal[] {
    return this.mealsByDateMap().get(dateStr) || [];
  }

  getMealsForSlot(dateStr: string, mealType: MealType): PlannedMeal[] {
    return this.mealsBySlotMap().get(`${dateStr}_${mealType}`) || [];
  }

  onRequestAdd(date: string, day: DayOfWeek, mealType?: MealType): void {
    this.addMealRequested.emit({ date, day, mealType });
  }

  toggleCooked(id: string): void {
    this.mealPlannerService.toggleCooked(id);
  }

  onCookButtonClick(meal: PlannedMeal): void {
    if (!this.isDiningMeal(meal) && !meal.cooked && meal.recipeId) {
      this.cookMealRequested.emit(meal);
      return;
    }
    this.mealPlannerService.toggleCooked(meal.id);
  }

  removeMeal(id: string): void {
    this.mealPlannerService.removeMealPlan(id);
  }

  missingFor(meal: PlannedMeal): string[] | null {
    return this.mealPlannerService.missingFor(meal);
  }

  isPastMeal(meal: PlannedMeal): boolean {
    return meal.plannedDate < this.todayDate();
  }

  isDiningMeal(meal: PlannedMeal): boolean {
    return meal.diningOrder != null;
  }

  orderTypeIcon(orderType: OrderType): string {
    return ORDER_TYPE_ICON[orderType];
  }

  formatDiningTotal(meal: PlannedMeal): string {
    const order = meal.diningOrder;
    if (!order) return '';
    return formatCents(order.totalCents, order.currency);
  }

  mealDisplayName(meal: PlannedMeal): string {
    return meal.diningOrder ? meal.diningOrder.restaurantName : meal.recipeName;
  }
}
