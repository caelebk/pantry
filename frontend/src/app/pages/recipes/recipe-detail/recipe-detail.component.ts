import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { SubstitutionSuggestion } from '@models/inventory.models';
import { Item } from '@models/items.model';
import { Recipe, RecipeIngredientDTO } from '@models/recipe.model';
import { Unit } from '@models/unit.model';
import {
  AuthImageComponent,
  BadgeComponent,
  CardComponent,
  CardSurfaceDirective,
  ConfirmDialogService,
  EmptyStateComponent,
  ImageLightboxComponent,
  SkeletonComponent,
  SpinnerComponent,
  TooltipComponent,
} from '@ui';
import { buildAvailableBaseMap, isIngredientAvailable } from '@utility/recipe-stock';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { IngredientService } from '../../../services/inventory/ingredient.service';
import { ItemService } from '../../../services/inventory/item.service';
import { UnitService } from '../../../services/inventory/unit.service';
import { RecipeService } from '../../../services/recipe.service';
import { ToastService } from '../../../services/toast.service';
import { CookRecipeDialogComponent } from '../recipe-components/cook-recipe-dialog/cook-recipe-dialog.component';

@Component({
  selector: 'pantry-recipe-detail',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslocoModule,
    CheckboxModule,
    DialogModule,
    SpinnerComponent,
    EmptyStateComponent,
    BadgeComponent,
    CardComponent,
    CardSurfaceDirective,
    SkeletonComponent,
    AuthImageComponent,
    ImageLightboxComponent,
    TooltipComponent,
    CookRecipeDialogComponent,
  ],
  templateUrl: './recipe-detail.component.html',
  styleUrl: './recipe-detail.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecipeDetailComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly recipeService = inject(RecipeService);
  private readonly ingredientService = inject(IngredientService);
  private readonly unitService = inject(UnitService);
  private readonly itemService = inject(ItemService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService, { optional: true });
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  recipe: Recipe | null = null;
  isLoading = true;
  loadFailed = false;

  ingredientMap = new Map<string, Ingredient>();
  unitMap = new Map<number, Unit>();
  availableBaseMap = new Map<string, number>();
  pantryItems: Item[] = [];

  activeSubstitutionIngredient: { ingredientId: string; name: string } | null = null;
  activeSubstitutionSuggestions: SubstitutionSuggestion[] = [];
  isLoadingSubstitutions = false;

  readonly cookDialogVisible = signal<boolean>(false);
  readonly initialCookServings = signal<number>(1);
  readonly lightboxVisible = signal<boolean>(false);
  private pendingOpenCook = false;

  readonly checkedIngredients = signal<Set<string>>(new Set());
  readonly checkedSteps = signal<Set<number>>(new Set());
  readonly hasCookProgress = computed(
    () => this.checkedIngredients().size > 0 || this.checkedSteps().size > 0,
  );

  openSubstitutionModal(event: Event, ing: { ingredientId: string }): void {
    event.stopPropagation();
    const ingredientObj = this.ingredientMap.get(ing.ingredientId);
    const name: string =
      ingredientObj?.name || this.transloco.translate<string>('recipeDetail.ingredientFallback');
    this.activeSubstitutionIngredient = { ingredientId: ing.ingredientId, name };
    this.isLoadingSubstitutions = true;
    this.activeSubstitutionSuggestions = [];

    this.ingredientService.getSubstitutions(ing.ingredientId).subscribe({
      next: (subs) => {
        this.activeSubstitutionSuggestions = subs;
        this.isLoadingSubstitutions = false;
        this.cdr.markForCheck();
      },
      error: (err) => {
        console.error('Failed to load substitutions', err);
        this.isLoadingSubstitutions = false;
        this.cdr.markForCheck();
      },
    });
  }

  closeSubstitutionModal(): void {
    this.activeSubstitutionIngredient = null;
    this.activeSubstitutionSuggestions = [];
    this.cdr.markForCheck();
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.router.navigate(['/recipes']);
      return;
    }

    const rawServings = Number(this.route.snapshot.queryParamMap?.get('servings'));
    if (Number.isFinite(rawServings) && rawServings > 0) {
      this.initialCookServings.set(rawServings);
    }

    if (this.route.snapshot.queryParamMap?.get('openCook') === 'true') {
      this.pendingOpenCook = true;
    }

    this.route.queryParamMap?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const servingsParam = Number(params.get('servings'));
      if (Number.isFinite(servingsParam) && servingsParam > 0) {
        this.initialCookServings.set(servingsParam);
      }
      if (params.get('openCook') === 'true') {
        if (this.recipe && !this.isLoading) {
          this.cookDialogVisible.set(true);
        } else {
          this.pendingOpenCook = true;
        }
      }
    });

    this.load(id);
  }

  retryLoad(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (id) this.load(id);
  }

  private load(id: string): void {
    this.isLoading = true;
    this.loadFailed = false;
    this.recipe = null;
    this.checkedIngredients.set(new Set());
    this.checkedSteps.set(new Set());

    forkJoin({
      recipe: this.recipeService.getRecipeById(id),
      ingredients: this.ingredientService.getIngredients(),
      units: this.unitService.getUnits(),
      items: this.itemService.getItems(),
    }).subscribe({
      next: ({ recipe, ingredients, units, items }) => {
        this.recipe = recipe;
        this.ingredientMap = new Map(ingredients.map((ing) => [ing.id, ing]));
        this.unitMap = new Map(units.map((u) => [u.id, u]));
        this.pantryItems = items;

        this.availableBaseMap = buildAvailableBaseMap(items);
        this.isLoading = false;
        if (this.pendingOpenCook) {
          this.pendingOpenCook = false;
          this.cookDialogVisible.set(true);
        }
        this.cdr.markForCheck();
      },
      error: (err) => {
        console.error('Failed to load recipe details', err);
        // Only a missing or malformed recipe id is "not found"; anything else is a load error.
        this.loadFailed = !(
          err instanceof HttpErrorResponse &&
          (err.status === 404 || err.status === 400)
        );
        this.isLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  onIngredientClick(ing: { ingredientId: string }): void {
    this.router.navigate(['/inventory/ingredients', ing.ingredientId]);
  }

  ingredientRowKey(ing: RecipeIngredientDTO, index: number): string {
    return `${ing.ingredientOrder ?? index}:${ing.ingredientId}`;
  }

  isIngredientChecked(key: string): boolean {
    return this.checkedIngredients().has(key);
  }

  toggleIngredientChecked(key: string): void {
    this.checkedIngredients.update((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  isStepChecked(index: number): boolean {
    return this.checkedSteps().has(index);
  }

  toggleStepChecked(index: number): void {
    this.checkedSteps.update((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  resetCookProgress(): void {
    this.checkedIngredients.set(new Set());
    this.checkedSteps.set(new Set());
  }

  private isKnownTime(value: number | undefined): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  }

  get timeSummaryText(): string | null {
    if (!this.recipe) return null;
    const { prepTime, cookTime } = this.recipe;
    const hasPrep = this.isKnownTime(prepTime);
    const hasCook = this.isKnownTime(cookTime);

    if (hasPrep && hasCook) {
      const total = prepTime + cookTime;
      if (prepTime > 0 || cookTime > 0) {
        return this.transloco.translate('recipeDetail.timeBreakdown', {
          total,
          prep: prepTime,
          cook: cookTime,
        });
      }
      return this.transloco.translate('recipeDetail.minutes', { count: 0 });
    }
    if (hasPrep) {
      return this.transloco.translate('recipeDetail.prepMinutes', { count: prepTime });
    }
    if (hasCook) {
      return this.transloco.translate('recipeDetail.cookMinutes', { count: cookTime });
    }
    return null;
  }

  get difficultyLabel(): string | null {
    const key = this.difficultyKey;
    if (key) return this.transloco.translate(key);
    return this.recipe?.difficulty?.trim() || null;
  }

  get difficultyKey(): string | null {
    if (!this.recipe) return null;
    const labelKeys: Record<string, string> = {
      easy: 'recipes.browse.difficultyEasy',
      medium: 'recipes.browse.difficultyMedium',
      hard: 'recipes.browse.difficultyHard',
    };
    const knownLabel = labelKeys[this.recipe.difficulty?.trim().toLowerCase() || ''];
    if (knownLabel) return knownLabel;
    if (this.recipe.difficulty) return null;
    switch (this.recipe.difficultyId) {
      case 1:
        return labelKeys['easy'];
      case 2:
        return labelKeys['medium'];
      case 3:
        return labelKeys['hard'];
      default:
        return null;
    }
  }

  getIngredientName(ing: { ingredientId: string }): string {
    return this.ingredientMap.get(ing.ingredientId)?.name || ing.ingredientId;
  }

  getIngredientAmount(ing: { quantity: number; unitId?: number | null }): string {
    const unitName = ing.unitId
      ? this.unitMap.get(ing.unitId)?.shortName || this.unitMap.get(ing.unitId)?.name || ''
      : '';
    return unitName ? `${ing.quantity} ${unitName}` : `${ing.quantity}`;
  }

  getIngredientDisplay(ing: {
    ingredientId: string;
    quantity: number;
    unitId?: number | null;
  }): string {
    return `${this.getIngredientAmount(ing)} ${this.getIngredientName(ing)}`.trim();
  }

  getIngredientAvailability(ing: {
    ingredientId: string;
    quantity: number;
    unitId?: number | null;
  }): {
    isAvailable: boolean;
  } {
    return {
      isAvailable: isIngredientAvailable(ing, this.unitMap, this.availableBaseMap),
    };
  }

  get sortedIngredients(): RecipeIngredientDTO[] {
    if (!this.recipe || !this.recipe.ingredients) return [];
    return [...this.recipe.ingredients].sort((a, b) => {
      const availA = this.getIngredientAvailability(a).isAvailable ? 1 : 0;
      const availB = this.getIngredientAvailability(b).isAvailable ? 1 : 0;
      return availA - availB; // Missing comes FIRST
    });
  }

  get inStockIngredientCount(): number {
    return this.sortedIngredients.filter((ing) => this.getIngredientAvailability(ing).isAvailable)
      .length;
  }

  get totalTime(): number {
    if (!this.recipe) return 0;
    return (this.recipe.prepTime || 0) + (this.recipe.cookTime || 0);
  }

  get resolvedPhotoUrl(): string | null {
    if (!this.recipe) return null;
    if (this.recipe.photoUrl) return this.recipe.photoUrl;
    if (this.recipe.photoId) return `/api/v1/media/${this.recipe.photoId}`;
    return null;
  }

  openHeroPhoto(event: Event): void {
    event.stopPropagation();
    if (!this.resolvedPhotoUrl) return;
    this.lightboxVisible.set(true);
  }

  goBack(): void {
    this.router.navigate(['/recipes']);
  }

  goToEdit(): void {
    if (this.recipe) {
      this.router.navigate(['/recipes', this.recipe.id, 'edit']);
    }
  }

  openCookDialog(): void {
    if (!this.recipe) return;
    this.cookDialogVisible.set(true);
  }

  onRecipeCooked(): void {
    this.itemService
      .getItems()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (items) => {
          this.pantryItems = items;
          this.availableBaseMap = buildAvailableBaseMap(items);
          this.cdr.markForCheck();
        },
        error: (err) => {
          console.error('Failed to refresh stock after cooking', err);
        },
      });
  }

  async deleteRecipe(): Promise<void> {
    const recipe = this.recipe;
    if (!recipe) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('recipeDetail.deleteConfirmTitle'),
      message: this.transloco.translate('recipeDetail.deleteConfirmMessage', {
        name: recipe.name,
      }),
      acceptLabel: this.transloco.translate('recipeDetail.deleteRecipe'),
      destructive: true,
    });
    if (!confirmed) return;
    this.recipeService.deleteRecipe(recipe.id).subscribe({
      next: () => this.router.navigate(['/recipes']),
      error: (err) => {
        console.error('Failed to delete recipe', err);
        this.toastService.showError(this.transloco.translate('recipeDetail.deleteFailed'));
      },
    });
  }
}
