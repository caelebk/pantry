import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { BadgeComponent, CardSurfaceDirective, EmptyStateComponent } from '@ui';
import { recipeTotalTime } from '@utility/recipe-metadata';
import { buildAvailableBaseMap, recipeAvailability } from '@utility/recipe-stock';
import { resolveRecipeRanking } from '../../../recipes/recipe-ranking';

interface AlmostReadyRecipe extends Recipe {
  missingCount: number;
  availabilityPercentage: number;
}

const MAX_SPOTLIGHT_ROWS = 4;
const MAX_ALMOST_READY_ROWS = 3;
const MAX_ALMOST_READY_MISSING = 2;

@Component({
  selector: 'pantry-cookable-recipes-container',
  standalone: true,
  imports: [
    CommonModule,
    TranslocoModule,
    BadgeComponent,
    CardSurfaceDirective,
    EmptyStateComponent,
    RouterLink,
  ],
  templateUrl: './cookable-recipes-container.component.html',
  styleUrls: ['./cookable-recipes-container.component.scss'],
  host: { class: 'block h-full' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CookableRecipesContainerComponent {
  readonly totalTime = recipeTotalTime;

  recipes = input<Recipe[]>([]);
  allRecipes = input<Recipe[]>([]);
  units = input<Unit[]>([]);
  pantryItems = input<Item[]>([]);

  rankedRecipes = computed(() => {
    const items = this.pantryItems();
    const enriched = this.recipes().map((recipe) => {
      const metrics = resolveRecipeRanking(recipe, items, 100);
      return {
        ...recipe,
        ...metrics,
      };
    });

    return enriched.sort((a, b) => {
      const scoreDiff = (b.useItUpScore ?? 0) - (a.useItUpScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.expiringMatchCount ?? 0) - (a.expiringMatchCount ?? 0);
    });
  });

  almostReadyRecipes = computed<AlmostReadyRecipe[]>(() => {
    const readyRecipes = this.rankedRecipes();
    const limit = Math.min(MAX_ALMOST_READY_ROWS, MAX_SPOTLIGHT_ROWS - readyRecipes.length);
    if (limit <= 0) return [];

    const candidates = this.allRecipes();
    if (candidates.length === 0) return [];

    const readyIds = new Set(readyRecipes.map((recipe) => recipe.id));
    const items = this.pantryItems();
    const unitMap = new Map(this.units().map((unit) => [unit.id, unit]));
    const availableBaseMap = buildAvailableBaseMap(items);

    return candidates
      .filter((recipe) => !readyIds.has(recipe.id))
      .map((recipe) => {
        const ingredients = recipe.ingredients ?? [];
        const availability = recipeAvailability(ingredients, unitMap, availableBaseMap);
        const missingCount = availability.totalCount - availability.availableCount;
        const metrics = resolveRecipeRanking(recipe, items, availability.percentage);
        return {
          ...recipe,
          ...metrics,
          missingCount,
          availabilityPercentage: availability.percentage,
          totalIngredients: availability.totalCount,
        };
      })
      .filter(
        (entry) =>
          entry.totalIngredients > 0 &&
          entry.missingCount >= 1 &&
          entry.missingCount <= MAX_ALMOST_READY_MISSING,
      )
      .sort((a, b) => {
        if (a.missingCount !== b.missingCount) return a.missingCount - b.missingCount;
        const scoreDiff = (b.useItUpScore ?? 0) - (a.useItUpScore ?? 0);
        if (scoreDiff !== 0) return scoreDiff;
        if (b.availabilityPercentage !== a.availabilityPercentage) {
          return b.availabilityPercentage - a.availabilityPercentage;
        }
        return a.name.localeCompare(b.name);
      })
      .slice(0, limit);
  });

  expiringRescueCount = computed(
    () => this.rankedRecipes().filter((recipe) => (recipe.expiringMatchCount ?? 0) > 0).length,
  );

  expiringCount(recipe: Recipe): number {
    return recipe.expiringMatchCount ?? 0;
  }
}
