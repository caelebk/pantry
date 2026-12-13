import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { BadgeComponent, CardSurfaceDirective, EmptyStateComponent } from '@ui';
import { recipeTotalTime } from '@utility/recipe-metadata';
import { resolveRecipeRanking } from '../../../recipes/recipe-ranking';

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

  expiringRescueCount = computed(
    () => this.rankedRecipes().filter((recipe) => (recipe.expiringMatchCount ?? 0) > 0).length,
  );

  expiringCount(recipe: Recipe): number {
    return recipe.expiringMatchCount ?? 0;
  }
}
