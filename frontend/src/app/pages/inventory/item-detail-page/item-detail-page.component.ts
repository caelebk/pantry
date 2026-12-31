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
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem } from '@models/items.model';
import { Store } from '@models/store.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService } from '@services/inventory/item.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { StoreService } from '@services/store.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  AuthImageComponent,
  BadgeComponent,
  BadgeVariant,
  CardComponent,
  ConfirmDialogService,
  EmptyStateComponent,
  FormFieldComponent,
  ImageLightboxComponent,
  SkeletonComponent,
  SpinnerComponent,
  TooltipComponent,
} from '@ui';
import {
  getItemTimeStatus,
  isExpired,
  isExpiringSoon,
  isOutOfStock,
  itemProgress,
} from '@utility/itemUtility/ItemUtility';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { catchError, map, of, Subscription, switchMap } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'pantry-item-detail-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    TranslocoModule,
    DialogModule,
    InputNumberModule,
    InputTextModule,
    SelectModule,
    AlertComponent,
    AuthImageComponent,
    BadgeComponent,
    CardComponent,
    EmptyStateComponent,
    FormFieldComponent,
    ImageLightboxComponent,
    SkeletonComponent,
    SpinnerComponent,
    TooltipComponent,
  ],
  templateUrl: './item-detail-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemDetailPageComponent {
  private deletion?: Subscription;
  private shoppingListSub?: Subscription;
  private storesSub?: Subscription;
  private storesLoaded = false;
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly itemService = inject(ItemService);
  private readonly ingredientService = inject(IngredientService);
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly storeService = inject(StoreService);
  private readonly toastService = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly authService = inject(AuthService);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly reload = signal(0);

  readonly item = signal<IngredientItem | null>(null);
  readonly ingredient = signal<Ingredient | null>(null);
  readonly state = signal<'loading' | 'ready' | 'error' | 'not-found' | 'no-kitchen'>('loading');
  readonly isDeleting = signal(false);
  readonly deleteError = signal(false);
  readonly isAddingToShoppingList = signal(false);
  readonly addedToShoppingList = signal(false);
  readonly displayShoppingDialog = signal(false);
  readonly stores = signal<Store[]>([]);
  readonly shoppingName = signal('');
  readonly shoppingQuantity = signal<number | null>(1);
  readonly shoppingUnit = signal('');
  readonly shoppingEstimatedPrice = signal<number | null>(null);
  readonly selectedStore = signal<Store | null>(null);
  readonly shoppingDialogError = signal<string | null>(null);
  readonly lightboxVisible = signal(false);
  readonly lightboxSrc = signal<string | null>(null);
  readonly lightboxTitle = signal('');
  readonly lightboxCaption = signal<string | null>(null);

  readonly itemId = computed(() => this.params().get('id') ?? '');
  readonly returnParams = computed(() => ({
    returnTo: `/inventory/items/${this.itemId()}`,
  }));
  readonly photoUrl = computed(() => {
    const current = this.item();
    if (!current) return null;
    return current.photoUrl || (current.photoId ? `/api/v1/media/${current.photoId}` : null);
  });
  readonly status = computed<{ variant: BadgeVariant; key: string }>(() => {
    const current = this.item();
    if (!current || isOutOfStock(current)) {
      return { variant: 'neutral', key: 'ingredientDetail.outOfStock' };
    }
    if (isExpired(current)) {
      return { variant: 'expired', key: 'ingredientDetail.expired' };
    }
    if (isExpiringSoon(current)) {
      return { variant: 'expiring', key: 'ingredientDetail.expiring' };
    }
    return { variant: 'fresh', key: 'ingredientDetail.fresh' };
  });
  readonly timeStatus = computed(() => {
    const current = this.item();
    return current ? getItemTimeStatus(current) : null;
  });
  readonly shelfLifeProgress = computed(() => {
    const current = this.item();
    return current ? itemProgress(current) : 0;
  });

  constructor() {
    effect((onCleanup) => {
      this.itemId();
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
      const id = this.itemId();
      this.deletion?.unsubscribe();
      this.shoppingListSub?.unsubscribe();
      this.storesSub?.unsubscribe();
      this.storesLoaded = false;
      this.isDeleting.set(false);
      this.deleteError.set(false);
      this.isAddingToShoppingList.set(false);
      this.addedToShoppingList.set(false);
      this.displayShoppingDialog.set(false);
      this.shoppingDialogError.set(null);
      const kitchen = this.authService.activeKitchen();
      this.reload();
      this.item.set(null);
      this.ingredient.set(null);
      if (!kitchen) {
        this.state.set('no-kitchen');
        return;
      }
      if (!id) {
        this.state.set('not-found');
        return;
      }
      this.state.set('loading');
      const request = this.itemService
        .getIngredientItemById(id)
        .pipe(
          switchMap((loadedItem) => {
            if (!loadedItem.ingredientId) {
              return of({ item: loadedItem, ingredient: null as Ingredient | null });
            }
            return this.ingredientService.getIngredientById(loadedItem.ingredientId).pipe(
              catchError(() => of(null)),
              map((loadedIngredient) => ({ item: loadedItem, ingredient: loadedIngredient })),
            );
          }),
        )
        .subscribe({
          next: ({ item, ingredient }) => {
            this.item.set(item);
            this.ingredient.set(ingredient);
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
        this.deletion?.unsubscribe();
        this.shoppingListSub?.unsubscribe();
        this.storesSub?.unsubscribe();
      });
    });
  }

  retry(): void {
    this.reload.update((value) => value + 1);
  }

  openPhoto(event: Event): void {
    event.stopPropagation();
    const current = this.item();
    const url = this.photoUrl();
    if (!current || !url) return;
    this.lightboxSrc.set(url);
    this.lightboxTitle.set(current.name);
    this.lightboxCaption.set(
      `${current.location.name} · ${current.quantity} ${current.unit.shortName || current.unit.name}`,
    );
    this.lightboxVisible.set(true);
  }

  openShoppingListDialog(): void {
    const current = this.item();
    if (!current || this.isDeleting() || this.addedToShoppingList()) return;
    this.shoppingName.set(current.name);
    this.shoppingQuantity.set(current.quantity > 0 ? current.quantity : 1);
    this.shoppingUnit.set(current.unit.shortName || current.unit.name || 'pcs');
    this.shoppingEstimatedPrice.set(null);
    this.selectedStore.set(null);
    this.shoppingDialogError.set(null);
    this.displayShoppingDialog.set(true);

    if (!this.storesLoaded) {
      this.storesSub?.unsubscribe();
      this.storesSub = this.storeService.getStores().subscribe({
        next: (stores) => {
          this.stores.set(stores.filter((store) => !store.archived));
          this.storesLoaded = true;
        },
        error: () => {
          this.stores.set([]);
        },
      });
    }
  }

  addToShoppingList(): void {
    const current = this.item();
    if (
      !current ||
      this.isAddingToShoppingList() ||
      this.addedToShoppingList() ||
      this.isDeleting()
    )
      return;
    const name = this.shoppingName().trim();
    const qty = this.shoppingQuantity();
    if (!name || qty === null || qty <= 0) {
      this.shoppingDialogError.set(this.transloco.translate('itemDetail.shoppingValidationError'));
      return;
    }

    this.shoppingDialogError.set(null);
    this.isAddingToShoppingList.set(true);
    const store = this.selectedStore();
    this.shoppingListSub = this.shoppingListService
      .createItem({
        ingredientId: current.ingredientId,
        name,
        category: this.ingredient()?.ingredientGroup?.name || 'General',
        quantity: qty,
        unit: this.shoppingUnit().trim() || current.unit.shortName || current.unit.name || 'pcs',
        estimatedPrice: this.shoppingEstimatedPrice() ?? undefined,
        storeId: store?.id,
        storeName: store?.name || undefined,
        source: 'manual',
      })
      .subscribe({
        next: () => {
          this.isAddingToShoppingList.set(false);
          this.addedToShoppingList.set(true);
          this.displayShoppingDialog.set(false);
          this.shoppingListService.loadItemsFromBackend();
          this.toastService.showSuccess(
            this.transloco.translate('itemDetail.shoppingListAddedMessage', { name }),
            this.transloco.translate('itemDetail.shoppingListAddedTitle'),
          );
        },
        error: (err: unknown) => {
          this.isAddingToShoppingList.set(false);
          if (err instanceof HttpErrorResponse && err.status === 409) {
            this.addedToShoppingList.set(true);
            this.displayShoppingDialog.set(false);
            this.toastService.showInfo(
              this.transloco.translate('itemDetail.shoppingListAlreadyMessage', { name }),
            );
            return;
          }
          const message = this.transloco.translate('itemDetail.shoppingListAddFailed', { name });
          this.shoppingDialogError.set(message);
          this.toastService.showError(message);
        },
      });
  }

  async deleteItem(): Promise<void> {
    const current = this.item();
    if (!current || this.isDeleting()) return;
    this.isDeleting.set(true);
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('ingredientDetail.deleteItem', { name: current.name }),
      message: this.transloco.translate('ingredientDetail.deleteConfirm', { name: current.name }),
      acceptLabel: this.transloco.translate('shoppingList.actions.delete'),
      destructive: true,
    });
    if (!confirmed) {
      this.isDeleting.set(false);
      return;
    }
    this.deleteError.set(false);
    this.deletion = this.itemService.removeIngredientItem(current).subscribe({
      next: () => {
        this.isDeleting.set(false);
        this.toastService.showSuccess(this.transloco.translate('ingredientDetail.deleteSuccess'));
        this.router.navigate(['/inventory/items']);
      },
      error: () => {
        this.isDeleting.set(false);
        this.deleteError.set(true);
      },
    });
  }
}
