import { CommonModule } from '@angular/common';
import {
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { IngredientGroup } from '@models/ingredient-group.model';
import { Store } from '@models/store.model';
import { IngredientGroupService } from '@services/inventory/ingredient-group.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  EmptyStateComponent,
  FormFieldComponent,
  SpinnerComponent,
} from '@ui';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { forkJoin } from 'rxjs';

@Component({
  selector: 'pantry-stores-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    DialogModule,
    InputTextModule,
    TranslocoPipe,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    EmptyStateComponent,
    FormFieldComponent,
    SpinnerComponent,
  ],
  templateUrl: './stores-page.component.html',
})
export class StoresPageComponent implements OnInit {
  private readonly service = inject(StoreService);
  private readonly ingredientGroupService = inject(IngredientGroupService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly stores = signal<Store[]>([]);
  readonly draftNames = signal<Record<string, string>>({});
  readonly newStoreName = signal<string>('');
  readonly isCreating = signal<boolean>(false);
  readonly editingStoreId = signal<string | null>(null);

  readonly aisleDialogVisible = signal<boolean>(false);
  readonly aisleStore = signal<Store | null>(null);
  readonly orderedGroups = signal<IngredientGroup[]>([]);
  readonly isLoadingOrder = signal<boolean>(false);
  readonly isSavingOrder = signal<boolean>(false);
  readonly aisleLoadError = signal<string | null>(null);
  readonly aisleSaveError = signal<string | null>(null);

  private lastAisleOpenerId: string | null = null;

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.service.getStores().subscribe((stores) => {
      this.stores.set(stores);
      this.draftNames.set(Object.fromEntries(stores.map((store) => [store.id, store.name])));
    });
  }

  startEditing(store: Store): void {
    this.setDraftName(store.id, store.name);
    this.editingStoreId.set(store.id);
    afterNextRender(
      () =>
        this.host.nativeElement.querySelector<HTMLInputElement>('input[data-edit-input]')?.focus(),
      { injector: this.injector },
    );
  }

  cancelEditing(): void {
    const id = this.editingStoreId();
    this.editingStoreId.set(null);
    if (id) this.focusRenameButton(id);
  }

  private focusRenameButton(id: string): void {
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(`[data-rename-id="${CSS.escape(id)}"]`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  private focusAisleOrderButton(id: string): void {
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(`[data-aisle-order-id="${CSS.escape(id)}"]`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  private showError(key: string): void {
    this.toast.showError(this.transloco.translate(key));
  }

  createStore(): void {
    const name = this.newStoreName().trim();
    if (!name || this.isCreating()) return;

    this.isCreating.set(true);
    this.service.createStore(name).subscribe({
      next: () => {
        this.newStoreName.set('');
        this.isCreating.set(false);
        this.load();
      },
      error: () => {
        this.isCreating.set(false);
        this.showError('stores.errors.create');
      },
    });
  }

  save(store: Store): void {
    const name = this.draftNames()[store.id]?.trim();
    if (!name) return;
    this.service.updateStore(store.id, { name }).subscribe({
      next: () => {
        this.editingStoreId.set(null);
        this.focusRenameButton(store.id);
        this.load();
      },
      error: () => this.showError('stores.errors.rename'),
    });
  }

  setDraftName(id: string, name: string): void {
    this.draftNames.update((draft) => ({ ...draft, [id]: name }));
  }

  archive(store: Store): void {
    this.service.updateStore(store.id, { archived: !store.archived }).subscribe({
      next: () => this.load(),
      error: () => this.showError('stores.errors.archive'),
    });
  }

  openAisleOrder(store: Store): void {
    this.lastAisleOpenerId = store.id;
    this.aisleStore.set(store);
    this.aisleLoadError.set(null);
    this.aisleSaveError.set(null);
    this.orderedGroups.set([]);
    this.aisleDialogVisible.set(true);
    this.loadAisleOrder(store.id);
  }

  retryLoadAisleOrder(): void {
    const store = this.aisleStore();
    if (store) {
      this.loadAisleOrder(store.id);
    }
  }

  private loadAisleOrder(storeId: string): void {
    this.isLoadingOrder.set(true);
    this.aisleLoadError.set(null);

    forkJoin({
      groups: this.ingredientGroupService.getIngredientGroups(),
      savedOrder: this.service.getGroupOrder(storeId),
    }).subscribe({
      next: ({ groups, savedOrder }) => {
        this.orderedGroups.set(this.mergeGroupOrder(groups, savedOrder));
        this.isLoadingOrder.set(false);
      },
      error: () => {
        this.isLoadingOrder.set(false);
        this.aisleLoadError.set(this.transloco.translate('STORES.AISLE_ORDER.LOAD_ERROR'));
      },
    });
  }

  private mergeGroupOrder(groups: IngredientGroup[], savedOrder: string[]): IngredientGroup[] {
    const byId = new Map<string, IngredientGroup>();
    for (const group of groups) {
      byId.set(String(group.id), group);
    }

    const ordered: IngredientGroup[] = [];
    const seen = new Set<string>();
    for (const rawId of savedOrder) {
      const id = String(rawId);
      const group = byId.get(id);
      if (group && !seen.has(id)) {
        ordered.push(group);
        seen.add(id);
      }
    }

    const remaining = groups
      .filter((group) => !seen.has(String(group.id)))
      .sort((a, b) => a.name.localeCompare(b.name));

    return [...ordered, ...remaining];
  }

  moveGroup(index: number, delta: -1 | 1): void {
    const list = [...this.orderedGroups()];
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= list.length) return;

    const [moved] = list.splice(index, 1);
    list.splice(targetIndex, 0, moved);
    this.orderedGroups.set(list);

    // Keep keyboard focus on an enabled boundary button if the clicked button became disabled
    if (delta === -1 && targetIndex === 0) {
      afterNextRender(
        () =>
          document
            .querySelector<HTMLElement>(`[data-move-down-id="${CSS.escape(String(moved.id))}"]`)
            ?.focus(),
        { injector: this.injector },
      );
    } else if (delta === 1 && targetIndex === list.length - 1) {
      afterNextRender(
        () =>
          document
            .querySelector<HTMLElement>(`[data-move-up-id="${CSS.escape(String(moved.id))}"]`)
            ?.focus(),
        { injector: this.injector },
      );
    }
  }

  saveAisleOrder(): void {
    const store = this.aisleStore();
    if (!store || this.isSavingOrder()) return;

    this.isSavingOrder.set(true);
    this.aisleSaveError.set(null);
    const groupIds = this.orderedGroups().map((group) => String(group.id));

    this.service.updateGroupOrder(store.id, groupIds).subscribe({
      next: () => {
        this.isSavingOrder.set(false);
        this.aisleDialogVisible.set(false);
        this.toast.showSuccess(this.transloco.translate('STORES.AISLE_ORDER.SAVED_TOAST'));
      },
      error: () => {
        this.isSavingOrder.set(false);
        this.aisleSaveError.set(this.transloco.translate('STORES.AISLE_ORDER.SAVE_ERROR'));
      },
    });
  }

  onAisleDialogVisibleChange(visible: boolean): void {
    if (!visible && this.isSavingOrder()) return;
    this.aisleDialogVisible.set(visible);
  }

  onAisleDialogHide(): void {
    if (this.lastAisleOpenerId) {
      const id = this.lastAisleOpenerId;
      this.lastAisleOpenerId = null;
      this.focusAisleOrderButton(id);
    }
  }

  goBack(): void {
    this.router.navigate(['/shopping-list']);
  }
}
