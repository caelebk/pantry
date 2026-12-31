import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { Item } from '@models/items.model';
import { Recipe } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import { buildAvailableBaseMap, recipeAvailability } from '@utility/recipe-stock';
import { SelectModule } from 'primeng/select';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { IngredientService } from '../../services/inventory/ingredient.service';
import { ItemService } from '../../services/inventory/item.service';
import { UnitService } from '../../services/inventory/unit.service';
import { RecipeService } from '../../services/recipe.service';
import { ImportRecipeDialogComponent } from './recipe-components/import-recipe-dialog/import-recipe-dialog.component';
import { RecipeCardComponent } from './recipe-components/recipe-card/recipe-card.component';
import { resolveRecipeRanking } from './recipe-ranking';

export type RecipeSortOption =
  | 'availability'
  | 'priority'
  | 'time-asc'
  | 'time-desc'
  | 'difficulty-asc'
  | 'difficulty-desc'
  | 'name-asc';

export type AvailabilityFilterOption = 'all' | 'makeable' | 'partial';
export type DifficultyFilterOption = 'all' | 'easy' | 'medium' | 'hard';

import {
  EmptyStateComponent,
  SearchInputComponent,
  SegmentedControlComponent,
  SkeletonComponent,
} from '@ui';
import { listItemMotion } from '@utility/animationUtility/animations';

@Component({
  selector: 'pantry-recipes',
  standalone: true,
  imports: [
    CommonModule,
    TranslocoModule,
    FormsModule,
    RecipeCardComponent,
    ImportRecipeDialogComponent,
    SelectModule,
    SkeletonComponent,
    SearchInputComponent,
    SegmentedControlComponent,
    EmptyStateComponent,
  ],
  templateUrl: './recipes.component.html',
  styleUrl: './recipes.component.scss',
  animations: [listItemMotion],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipesComponent {
  private readonly transloco = inject(TranslocoService);

  localizedOptions<T>(options: { label: string; value: T }[]): { label: string; value: T }[] {
    return options.map((option) => ({ ...option, label: this.transloco.translate(option.label) }));
  }

  private readonly recipeService = inject(RecipeService);
  private readonly itemService = inject(ItemService);
  private readonly unitService = inject(UnitService);
  private readonly ingredientService = inject(IngredientService);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );
  private readonly cdr = inject(ChangeDetectorRef);

  constructor() {
    effect(() => {
      const activeKitchen = this.authService.activeKitchen();
      if (activeKitchen) {
        this.loadData();
      }
    });
  }

  recipes: Recipe[] = [];
  pantryItems: Item[] = [];
  units: Unit[] = [];
  ingredients: Ingredient[] = [];

  unitMap = new Map<number, Unit>();
  ingredientMap = new Map<string, Ingredient>();
  availableBaseMap = new Map<string, number>();

  isLoading = false;
  loadFailed = false;
  private filteredRecipesCache: Recipe[] | null = null;
  private filteredRecipesCacheKey = '';
  private filteredRecipesCacheSource: Recipe[] | null = null;
  private filteredRecipesCacheItems: Item[] | null = null;

  // Filter & Sort Controls
  searchQuery = '';
  sortBy: RecipeSortOption = 'availability';
  useItUp = false;
  availabilityFilter: AvailabilityFilterOption = 'all';
  difficultyFilter: DifficultyFilterOption = 'all';
  maxTimeFilter = 0; // 0 means any time

  availabilityOptions: { label: string; value: AvailabilityFilterOption }[] = [
    { label: 'recipes.browse.all', value: 'all' },
    { label: 'recipes.browse.readyFilter', value: 'makeable' },
    { label: 'recipes.browse.missingFilter', value: 'partial' },
  ];

  sortOptions: { label: string; value: RecipeSortOption }[] = [
    { label: 'recipes.browse.mostAvailable', value: 'availability' },
    { label: 'recipes.browse.quickest', value: 'time-asc' },
    { label: 'recipes.browse.longest', value: 'time-desc' },
    { label: 'recipes.browse.easyFirst', value: 'difficulty-asc' },
    { label: 'recipes.browse.hardFirst', value: 'difficulty-desc' },
    { label: 'recipes.browse.nameSort', value: 'name-asc' },
  ];

  difficultyOptions: { label: string; value: DifficultyFilterOption }[] = [
    { label: 'recipes.browse.all', value: 'all' },
    { label: 'recipes.browse.easy', value: 'easy' },
    { label: 'recipes.browse.medium', value: 'medium' },
    { label: 'recipes.browse.hard', value: 'hard' },
  ];

  timeOptions: { label: string; value: number }[] = [
    { label: 'recipes.browse.anyTime', value: 0 },
    { label: 'recipes.browse.time15', value: 15 },
    { label: 'recipes.browse.time30', value: 30 },
    { label: 'recipes.browse.time60', value: 60 },
  ];

  loadData(): void {
    this.isLoading = true;
    this.loadFailed = false;
    forkJoin({
      recipes: this.recipeService.getRecipes(),
      items: this.itemService.getItems(),
      units: this.unitService.getUnits(),
      ingredients: this.ingredientService.getIngredients(),
    }).subscribe({
      next: ({ recipes, items, units, ingredients }) => {
        this.recipes = recipes;
        this.pantryItems = items;
        this.units = units;
        this.ingredients = ingredients;

        this.unitMap = new Map(units.map((u) => [u.id, u]));
        this.ingredientMap = new Map(ingredients.map((ing) => [ing.id, ing]));
        this.buildAvailableBaseMap();
        this.isLoading = false;
        this.cdr.markForCheck();
      },
      error: (err) => {
        this.loadFailed = true;
        console.error('Failed to load recipe data', err);
        this.isLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  private buildAvailableBaseMap(): void {
    this.availableBaseMap = buildAvailableBaseMap(this.pantryItems);
  }

  getRecipeAvailability(recipe: Recipe): {
    availableCount: number;
    totalCount: number;
    percentage: number;
    isFullyMakeable: boolean;
  } {
    return recipeAvailability(recipe.ingredients || [], this.unitMap, this.availableBaseMap);
  }

  getRecipePriorityScore(recipe: Recipe): {
    score: number;
    minDays: number;
    expiringCount: number;
  } {
    const percentage = this.getRecipeAvailability(recipe).percentage;
    const metrics = resolveRecipeRanking(recipe, this.pantryItems, percentage);
    return {
      score: metrics.useItUpScore,
      minDays: metrics.soonestExpiringDays ?? 999,
      expiringCount: metrics.expiringMatchCount,
    };
  }

  getDifficultyValue(recipe: Recipe): number {
    if (recipe.difficultyId) return recipe.difficultyId;
    const text = (recipe.difficulty || '').toLowerCase();
    if (text.includes('easy')) return 1;
    if (text.includes('medium')) return 2;
    if (text.includes('hard')) return 3;
    return 1;
  }

  getTotalTime(recipe: Recipe): number {
    return (recipe.prepTime || 0) + (recipe.cookTime || 0);
  }

  get filteredRecipes(): Recipe[] {
    const cacheKey = [
      this.searchQuery,
      this.sortBy,
      this.useItUp,
      this.availabilityFilter,
      this.difficultyFilter,
      this.maxTimeFilter,
    ].join('|');
    if (
      this.filteredRecipesCacheSource === this.recipes &&
      this.filteredRecipesCacheItems === this.pantryItems &&
      this.filteredRecipesCacheKey === cacheKey
    ) {
      return this.filteredRecipesCache || [];
    }

    let list = [...this.recipes];

    // 1. Search filter
    const term = this.searchQuery.toLowerCase().trim();
    if (term) {
      list = list.filter((r) => {
        const nameMatch = r.name.toLowerCase().includes(term);
        const descMatch = r.description?.toLowerCase().includes(term);
        const ingMatch = r.ingredients?.some((ing) => {
          const ingName = this.ingredientMap.get(ing.ingredientId)?.name.toLowerCase() || '';
          return ingName.includes(term);
        });
        return nameMatch || descMatch || ingMatch;
      });
    }

    // 2. Availability filter
    if (this.availabilityFilter === 'makeable') {
      list = list.filter((r) => this.getRecipeAvailability(r).isFullyMakeable);
    } else if (this.availabilityFilter === 'partial') {
      list = list.filter((r) => !this.getRecipeAvailability(r).isFullyMakeable);
    }

    // 3. Difficulty filter
    if (this.difficultyFilter !== 'all') {
      list = list.filter((r) => {
        const val = this.getDifficultyValue(r);
        if (this.difficultyFilter === 'easy') return val === 1;
        if (this.difficultyFilter === 'medium') return val === 2;
        if (this.difficultyFilter === 'hard') return val === 3;
        return true;
      });
    }

    // 4. Max time filter
    if (this.maxTimeFilter > 0) {
      list = list.filter((r) => this.getTotalTime(r) <= this.maxTimeFilter);
    }

    // 5. Sorting
    const sorted = list.sort((a, b) => {
      switch (this.sortBy) {
        case 'priority': {
          const rankA = this.getRecipePriorityScore(a);
          const rankB = this.getRecipePriorityScore(b);
          if (rankB.score !== rankA.score) return rankB.score - rankA.score;
          if (rankB.expiringCount !== rankA.expiringCount) {
            return rankB.expiringCount - rankA.expiringCount;
          }
          if (rankA.minDays !== rankB.minDays) return rankA.minDays - rankB.minDays;
          const availA = this.getRecipeAvailability(a).isFullyMakeable ? 1 : 0;
          const availB = this.getRecipeAvailability(b).isFullyMakeable ? 1 : 0;
          if (availB !== availA) return availB - availA;
          return a.name.localeCompare(b.name);
        }
        case 'availability': {
          const availA = this.getRecipeAvailability(a);
          const availB = this.getRecipeAvailability(b);
          if (availA.isFullyMakeable !== availB.isFullyMakeable) {
            return availB.isFullyMakeable ? 1 : -1;
          }
          if (availB.percentage !== availA.percentage) {
            return availB.percentage - availA.percentage;
          }
          return a.name.localeCompare(b.name);
        }
        case 'time-asc': {
          const timeA = this.getTotalTime(a);
          const timeB = this.getTotalTime(b);
          if (timeA !== timeB) return timeA - timeB;
          return a.name.localeCompare(b.name);
        }
        case 'time-desc': {
          const timeA = this.getTotalTime(a);
          const timeB = this.getTotalTime(b);
          if (timeB !== timeA) return timeB - timeA;
          return a.name.localeCompare(b.name);
        }
        case 'difficulty-asc': {
          const diffA = this.getDifficultyValue(a);
          const diffB = this.getDifficultyValue(b);
          if (diffA !== diffB) return diffA - diffB;
          return a.name.localeCompare(b.name);
        }
        case 'difficulty-desc': {
          const diffA = this.getDifficultyValue(a);
          const diffB = this.getDifficultyValue(b);
          if (diffB !== diffA) return diffB - diffA;
          return a.name.localeCompare(b.name);
        }
        case 'name-asc':
        default:
          return a.name.localeCompare(b.name);
      }
    });

    if (this.useItUp && this.sortBy !== 'priority') {
      sorted.sort((a, b) => {
        const rankA = this.getRecipePriorityScore(a);
        const rankB = this.getRecipePriorityScore(b);
        if (rankB.score !== rankA.score) return rankB.score - rankA.score;
        if (rankB.expiringCount !== rankA.expiringCount) {
          return rankB.expiringCount - rankA.expiringCount;
        }
        if (rankA.minDays !== rankB.minDays) return rankA.minDays - rankB.minDays;
        return 0;
      });
    }

    this.filteredRecipesCacheSource = this.recipes;
    this.filteredRecipesCacheItems = this.pantryItems;
    this.filteredRecipesCacheKey = cacheKey;
    this.filteredRecipesCache = sorted;
    return sorted;
  }

  toggleUseItUp(): void {
    this.useItUp = !this.useItUp;
  }

  get hasActiveFilters(): boolean {
    return (
      this.searchQuery !== '' ||
      this.useItUp ||
      this.availabilityFilter !== 'all' ||
      this.difficultyFilter !== 'all' ||
      this.maxTimeFilter > 0 ||
      this.sortBy !== 'availability'
    );
  }

  resetFilters(): void {
    this.searchQuery = '';
    this.sortBy = 'availability';
    this.useItUp = false;
    this.availabilityFilter = 'all';
    this.difficultyFilter = 'all';
    this.maxTimeFilter = 0;
  }

  setAvailabilityFilter(mode: AvailabilityFilterOption): void {
    this.availabilityFilter = mode;
  }

  readonly displayImportDialog = signal<boolean>(false);

  goToCreateRecipe(): void {
    this.router.navigate(['/recipes/new']);
  }

  openImportDialog(): void {
    this.displayImportDialog.set(true);
  }
}
