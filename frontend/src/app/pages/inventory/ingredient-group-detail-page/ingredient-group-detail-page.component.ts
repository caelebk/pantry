import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Ingredient } from '@models/ingredient.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ToastService } from '@services/toast.service';
import {
  BadgeComponent,
  CardComponent,
  ConfirmDialogService,
  EmptyStateComponent,
  SearchInputComponent,
  SkeletonComponent,
  SpinnerComponent,
  TooltipComponent,
} from '@ui';
import { DialogModule } from 'primeng/dialog';
import { forkJoin, Subscription } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';

interface AssignableIngredientOption {
  id: string;
  name: string;
  groupName: string;
}

@Component({
  selector: 'pantry-ingredient-group-detail-page',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    TranslocoModule,
    DialogModule,
    BadgeComponent,
    CardComponent,
    EmptyStateComponent,
    SearchInputComponent,
    SkeletonComponent,
    SpinnerComponent,
    TooltipComponent,
  ],
  templateUrl: './ingredient-group-detail-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IngredientGroupDetailPageComponent {
  private mutation?: Subscription;
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly groupService = inject(IngredientGroupService);
  private readonly ingredientService = inject(IngredientService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly reload = signal(0);

  readonly state = signal<'loading' | 'ready' | 'error' | 'not-found' | 'no-kitchen'>('loading');
  readonly group = signal<IngredientGroup | null>(null);
  readonly allIngredients = signal<Ingredient[]>([]);
  readonly addDialogVisible = signal(false);
  readonly assignSearchQuery = signal('');
  readonly selectedIngredientIds = signal<Set<string>>(new Set());
  readonly isAssigning = signal(false);
  readonly isDeletingGroup = signal(false);
  readonly mutatingIngredientId = signal<string | null>(null);

  readonly groupId = computed(() => {
    const raw = this.params().get('id');
    const numeric = raw ? Number(raw) : NaN;
    return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
  });

  readonly groupIngredients = computed(() => {
    const id = this.groupId();
    if (!id) return [];
    return this.allIngredients()
      .filter((ingredient) => (ingredient.ingredientGroup ?? ingredient.category)?.id === id)
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly assignableOptions = computed<AssignableIngredientOption[]>(() => {
    const id = this.groupId();
    if (!id) return [];
    return this.allIngredients()
      .filter((ingredient) => (ingredient.ingredientGroup ?? ingredient.category)?.id !== id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((ingredient) => ({
        id: ingredient.id,
        name: ingredient.name,
        groupName: (ingredient.ingredientGroup ?? ingredient.category)?.name ?? '',
      }));
  });

  readonly filteredAssignableOptions = computed<AssignableIngredientOption[]>(() => {
    const query = this.assignSearchQuery().trim().toLowerCase();
    const options = this.assignableOptions();
    if (!query) return options;
    const unassignedLabel = this.transloco.translate('groupDetail.assignUnassigned').toLowerCase();
    return options.filter((option) => {
      const groupLabel = (option.groupName || unassignedLabel).toLowerCase();
      return option.name.toLowerCase().includes(query) || groupLabel.includes(query);
    });
  });

  readonly selectedCount = computed(() => this.selectedIngredientIds().size);

  readonly returnParams = computed(() => ({
    returnTo: `/inventory/groups/${this.groupId()}`,
  }));

  readonly addIngredientParams = computed(() => ({
    ...this.returnParams(),
    groupId: this.groupId(),
  }));

  constructor() {
    effect((onCleanup) => {
      this.groupId();
      const render = afterNextRender(
        {
          write: () => {
            const scrollContainer = this.element.nativeElement.closest('main')?.parentElement;
            if (scrollContainer) scrollContainer.scrollTop = 0;
          },
        },
        { injector: this.injector },
      );
      onCleanup(() => render.destroy());
    });

    effect((onCleanup) => {
      const id = this.groupId();
      this.mutation?.unsubscribe();
      this.isAssigning.set(false);
      this.isDeletingGroup.set(false);
      this.mutatingIngredientId.set(null);
      this.addDialogVisible.set(false);
      this.assignSearchQuery.set('');
      this.selectedIngredientIds.set(new Set());
      const kitchen = this.authService.activeKitchen();
      this.reload();
      this.group.set(null);
      this.allIngredients.set([]);

      if (!kitchen) {
        this.state.set('no-kitchen');
        return;
      }
      if (!id) {
        this.state.set('not-found');
        return;
      }

      this.state.set('loading');
      const request = forkJoin({
        group: this.groupService.getIngredientGroupById(id),
        ingredients: this.ingredientService.getIngredients(),
      }).subscribe({
        next: ({ group, ingredients }) => {
          this.group.set(group);
          this.allIngredients.set(ingredients);
          this.state.set('ready');
        },
        error: (error: unknown) => {
          this.state.set(
            error instanceof HttpErrorResponse && (error.status === 404 || error.status === 400)
              ? 'not-found'
              : 'error',
          );
        },
      });

      onCleanup(() => {
        request.unsubscribe();
        this.mutation?.unsubscribe();
      });
    });
  }

  retry(): void {
    this.reload.update((value) => value + 1);
  }

  parLevelUnit(ingredient: Ingredient): string {
    return (
      ingredient.parLevelUnit?.shortName ||
      ingredient.parLevelUnit?.name ||
      ingredient.defaultUnit?.shortName ||
      ingredient.defaultUnit?.name ||
      ''
    );
  }

  onRowClick(event: MouseEvent, ingredientId: string): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('a, button')) return;
    this.router.navigate(['/inventory/ingredients', ingredientId]);
  }

  openAddDialog(): void {
    this.assignSearchQuery.set('');
    this.selectedIngredientIds.set(new Set());
    this.addDialogVisible.set(true);
  }

  closeAddDialog(): void {
    if (this.isAssigning()) return;
    this.addDialogVisible.set(false);
    this.assignSearchQuery.set('');
    this.selectedIngredientIds.set(new Set());
  }

  onAddDialogVisibleChange(visible: boolean): void {
    if (!visible) {
      this.closeAddDialog();
      return;
    }
    this.addDialogVisible.set(true);
  }

  toggleIngredientSelection(id: string): void {
    this.selectedIngredientIds.update((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  isIngredientSelected(id: string): boolean {
    return this.selectedIngredientIds().has(id);
  }

  assignSelectedIngredients(): void {
    const group = this.group();
    const ids = Array.from(this.selectedIngredientIds());
    if (!group || ids.length === 0 || this.isAssigning()) return;

    this.isAssigning.set(true);

    this.mutation = forkJoin(
      ids.map((id) => this.ingredientService.updateIngredient(id, { ingredientGroupId: group.id })),
    ).subscribe({
      next: () => {
        this.groupService.invalidateCache();
        this.isAssigning.set(false);
        this.addDialogVisible.set(false);
        this.assignSearchQuery.set('');
        this.selectedIngredientIds.set(new Set());

        const message =
          ids.length === 1
            ? this.transloco.translate('groupDetail.assignSuccess', {
                name:
                  this.allIngredients().find((candidate) => candidate.id === ids[0])?.name ?? '',
                group: group.name,
              })
            : this.transloco.translate('groupDetail.assignSuccessMany', {
                count: ids.length,
                group: group.name,
              });
        this.toastService.showSuccess(message);
        this.retry();
      },
      error: () => {
        this.isAssigning.set(false);
        this.toastService.showError(this.transloco.translate('groupDetail.assignError'));
      },
    });
  }

  async removeFromGroup(ingredient: Ingredient): Promise<void> {
    const group = this.group();
    if (!group || this.mutatingIngredientId()) return;

    this.mutatingIngredientId.set(ingredient.id);
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('groupDetail.removeConfirmTitle', {
        name: ingredient.name,
        group: group.name,
      }),
      message: this.transloco.translate('groupDetail.removeConfirmMessage'),
      acceptLabel: this.transloco.translate('groupDetail.removeConfirmAccept'),
      destructive: false,
    });
    if (!confirmed) {
      this.mutatingIngredientId.set(null);
      return;
    }

    this.mutation = this.ingredientService
      .updateIngredient(ingredient.id, { ingredientGroupId: null })
      .subscribe({
        next: () => {
          this.groupService.invalidateCache();
          this.mutatingIngredientId.set(null);
          this.toastService.showSuccess(
            this.transloco.translate('groupDetail.removeSuccess', {
              name: ingredient.name,
              group: group.name,
            }),
          );
          this.retry();
        },
        error: () => {
          this.mutatingIngredientId.set(null);
          this.toastService.showError(this.transloco.translate('groupDetail.removeError'));
        },
      });
  }

  async deleteGroup(): Promise<void> {
    const group = this.group();
    if (!group || this.isDeletingGroup()) return;
    if (this.groupIngredients().length > 0) {
      this.toastService.showError(this.transloco.translate('groupDetail.deleteBlockedHint'));
      return;
    }

    this.isDeletingGroup.set(true);
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('groupDetail.deleteConfirmTitle', { name: group.name }),
      message: this.transloco.translate('groupDetail.deleteConfirmMessage'),
      acceptLabel: this.transloco.translate('shoppingList.actions.delete'),
      destructive: true,
    });
    if (!confirmed) {
      this.isDeletingGroup.set(false);
      return;
    }

    this.mutation = this.groupService.deleteIngredientGroup(group.id).subscribe({
      next: () => {
        this.isDeletingGroup.set(false);
        this.toastService.showSuccess(
          this.transloco.translate('groupDetail.deleteSuccess', { name: group.name }),
        );
        this.router.navigate(['/inventory/groups']);
      },
      error: () => {
        this.isDeletingGroup.set(false);
        this.toastService.showError(this.transloco.translate('groupDetail.deleteError'));
      },
    });
  }
}
