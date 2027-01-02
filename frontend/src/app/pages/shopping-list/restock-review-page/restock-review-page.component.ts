import { CommonModule } from '@angular/common';
import { Component, OnInit, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { Ingredient } from '@models/ingredient.model';
import { IngredientItem, Item } from '@models/items.model';
import { Location } from '@models/location.model';
import { ShoppingItem } from '@models/shopping-list.model';
import { Unit } from '@models/unit.model';
import { IngredientService } from '@services/inventory/ingredient.service';
import { ItemService, ItemSimilarityCandidate } from '@services/inventory/item.service';
import { LocationService } from '@services/inventory/location.service';
import { UnitService } from '@services/inventory/unit.service';
import { ReceiptImportCandidate } from '@services/receipt-import.service';
import { ShoppingListService } from '@services/shopping-list.service';
import { ToastService } from '@services/toast.service';
import {
  BadgeComponent,
  CardComponent,
  EmptyStateComponent,
  FormFieldComponent,
  SegmentedControlComponent,
  SpinnerComponent,
} from '@ui';
import { convertQuantity } from '@utility/itemUtility/UnitConversion';
import { CheckboxModule } from 'primeng/checkbox';
import { DatePickerModule } from 'primeng/datepicker';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { ReceiptImportDialogComponent } from './receipt-import-dialog/receipt-import-dialog.component';

export interface MatchCandidateOption {
  label: string;
  value: string;
}

export interface RestockDraftItem {
  shoppingId: string;
  fromShoppingList?: boolean;
  ingredientId?: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  location: string;
  expirationDate: Date;
  notes: string;
  included: boolean;
  actionMode: 'update' | 'create';
  matchedItemId: string | null;
  matchCandidates: ItemSimilarityCandidate[];
  bestMatch: ItemSimilarityCandidate | null;
  matchTier: 'exact' | 'similar' | 'none';
  isUnitLocked?: boolean;
  userModified?: boolean;
  preserveLocation?: boolean;
  sourceQuantity: number;
  sourceUnit: string;
}

@Component({
  selector: 'pantry-restock-review-page',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    SelectModule,
    DatePickerModule,
    InputNumberModule,
    InputTextModule,
    CheckboxModule,
    BadgeComponent,
    CardComponent,
    EmptyStateComponent,
    FormFieldComponent,
    SegmentedControlComponent,
    SpinnerComponent,
    TranslocoPipe,
    ReceiptImportDialogComponent,
  ],
  templateUrl: './restock-review-page.component.html',
})
export class RestockReviewPageComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly shoppingListService = inject(ShoppingListService);
  private readonly itemService = inject(ItemService);
  private readonly ingredientService = inject(IngredientService);
  private readonly unitService = inject(UnitService);
  private readonly locationService = inject(LocationService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly Math = Math;

  readonly draftItems = signal<RestockDraftItem[]>([]);
  readonly expandedIds = signal<Set<string>>(new Set<string>());
  readonly isSubmitting = signal<boolean>(false);
  readonly receiptDialogVisible = signal<boolean>(false);

  readonly pantryItems = signal<IngredientItem[]>([]);
  readonly availableIngredients = signal<Ingredient[]>([]);
  readonly availableUnits = signal<Unit[]>([]);
  readonly availableLocations = signal<Location[]>([]);

  readonly unitsOptions = signal<string[]>([]);
  readonly locationsOptions = signal<string[]>([]);
  private readonly selectedRestockIds = signal<Set<string> | null>(null);
  private draftsInitialised = false;

  constructor() {
    const ids = this.route?.snapshot.queryParamMap.get('ids');
    if (ids) this.selectedRestockIds.set(new Set(ids.split(',').filter(Boolean)));

    effect(() => {
      const hasLoaded = this.shoppingListService.hasLoaded();
      const shoppingItems = this.shoppingListService.items();
      if (hasLoaded && !this.draftsInitialised) {
        untracked(() => this.initDrafts(shoppingItems));
      }
    });
  }

  ngOnInit(): void {
    if (!this.shoppingListService.hasLoaded() && !this.shoppingListService.isLoading()) {
      this.shoppingListService.loadItemsFromBackend();
    }

    forkJoin({
      items: this.itemService.getIngredientItems().pipe(catchError(() => of([]))),
      ingredients: this.ingredientService.getIngredients().pipe(catchError(() => of([]))),
      units: this.unitService.getUnits().pipe(catchError(() => of([]))),
      locs: this.locationService.getLocations().pipe(catchError(() => of([]))),
    }).subscribe(({ items, ingredients, units, locs }) => {
      if (items) {
        this.pantryItems.set(items);
      }
      if (ingredients) {
        this.availableIngredients.set(ingredients);
      }
      if (units && units.length > 0) {
        this.availableUnits.set(units);
        this.unitsOptions.set(Array.from(new Set(units.map((u) => u.shortName))));
      }
      if (locs && locs.length > 0) {
        this.availableLocations.set(locs);
        this.locationsOptions.set(Array.from(new Set(locs.map((l) => l.name))));
        this.draftItems().forEach((draft) => {
          if (!draft.location) draft.location = this.getDefaultLocationForCategory(draft.category);
        });
      }
      this.reevaluateSimilarityForDrafts();
      this.refreshDrafts();
    });
  }

  private initDrafts(sourceList: ShoppingItem[]): void {
    this.draftsInitialised = true;
    const scoped = this.selectedRestockIds();
    // Explicit ids are the checked items of one store, so unbought items count too.
    const sourceItems: ShoppingItem[] = scoped
      ? sourceList.filter((item) => scoped.has(item.id))
      : sourceList.filter((i) => i.checked);

    const defaultExp = new Date(Date.now() + 14 * 86400000);

    const drafts: RestockDraftItem[] = sourceItems.map((item) => {
      const draft: RestockDraftItem = {
        shoppingId: item.id,
        ingredientId: item.ingredientId,
        name: item.name,
        category: item.category || 'General',
        quantity: item.quantity || 1,
        unit: item.unit || 'pcs',
        location: this.getDefaultLocationForCategory(item.category),
        expirationDate: defaultExp,
        notes: item.recipeName ? `Restocked for recipe: ${item.recipeName}` : '',
        included: true,
        actionMode: 'create',
        matchedItemId: null,
        matchCandidates: [],
        bestMatch: null,
        matchTier: 'none',
        isUnitLocked: false,
        sourceQuantity: item.quantity || 1,
        sourceUnit: item.unit || 'pcs',
      };

      if (this.availableUnits().length > 0) {
        this.fetchBackendSimilarityForDraft(draft);
      }
      return draft;
    });

    this.draftItems.set(drafts);
  }

  private fetchBackendSimilarityForDraft(draft: RestockDraftItem): void {
    if (!draft.name || !draft.name.trim()) {
      draft.matchCandidates = [];
      draft.bestMatch = null;
      draft.matchedItemId = null;
      draft.matchTier = 'none';
      if (!draft.userModified) {
        draft.actionMode = 'create';
      }
      draft.isUnitLocked = false;
      return;
    }

    this.itemService
      .getSimilarIngredientItems(draft.name, 0.45)
      .pipe(catchError(() => of([])))
      .subscribe((candidates) => {
        draft.matchCandidates = candidates;
        if (candidates.length > 0) {
          const best = candidates[0];
          draft.bestMatch = best;
          draft.matchTier = best.tier;
          if (!draft.userModified) {
            draft.matchedItemId = best.item.id;
            draft.actionMode = 'update';
            if (!draft.preserveLocation && best.item.location?.name) {
              draft.location = best.item.location.name;
            }
            this.updateUnitLockForDraft(draft, best.item);
          }
        } else {
          draft.bestMatch = null;
          draft.matchTier = 'none';
          if (!draft.userModified) {
            draft.matchedItemId = null;
            draft.actionMode = 'create';
            this.updateUnitLockForDraft(draft, null);
          }
        }
        this.refreshDrafts();
      });
  }

  /** Drafts are mutated in place by async callbacks; publish a new array so OnPush views re-render. */
  private refreshDrafts(): void {
    this.draftItems.update((items) => [...items]);
  }

  private updateUnitLockForDraft(draft: RestockDraftItem, item: IngredientItem | null): void {
    const ingredients = this.availableIngredients();
    let linkedIng: Ingredient | undefined;

    if (item?.ingredientId) {
      linkedIng = ingredients.find((i) => i.id === item.ingredientId);
    } else if (draft.ingredientId) {
      linkedIng = ingredients.find((i) => i.id === draft.ingredientId);
    } else if (draft.name) {
      linkedIng = ingredients.find((i) => i.name.toLowerCase() === draft.name.trim().toLowerCase());
    }

    const sourceUnit = this.findUnit(draft.sourceUnit);
    const currentUnit = this.findUnit(draft.unit);
    const targetUnit = linkedIng?.defaultUnit ?? item?.unit;
    // Convert from what the draft holds now, so a quantity the user typed survives a mode toggle.
    const converted = targetUnit ? convertQuantity(draft.quantity, currentUnit, targetUnit) : null;

    if (targetUnit && converted !== null) {
      draft.quantity = Math.round(converted * 1000) / 1000;
      draft.unit = targetUnit.shortName || targetUnit.name;
      draft.isUnitLocked = !!linkedIng?.defaultUnit;
    } else {
      // No usable target unit: fall back to the shopping list unit, converting only if it differs.
      const sameAsSource =
        currentUnit && sourceUnit
          ? currentUnit.id === sourceUnit.id
          : draft.unit === draft.sourceUnit;
      if (!sameAsSource) {
        const back = convertQuantity(draft.quantity, currentUnit, sourceUnit);
        draft.quantity = back !== null ? Math.round(back * 1000) / 1000 : draft.sourceQuantity;
      }
      draft.unit = sourceUnit ? sourceUnit.shortName || sourceUnit.name : draft.sourceUnit;
      draft.isUnitLocked = false;
    }

    if (item && draft.actionMode === 'update' && this.getMergeableQuantity(draft, item) === null) {
      draft.actionMode = 'create';
    }
  }

  private findUnit(name: string): Unit | undefined {
    const raw = (name || '').trim().toLowerCase();
    const alias = raw === 'pcs' || raw === 'piece' || raw === 'pieces' || raw === 'pc' ? 'pc' : raw;
    const units = this.availableUnits();
    return (
      units.find((u) => u.shortName.toLowerCase() === raw || u.name.toLowerCase() === raw) ??
      units.find((u) => u.shortName.toLowerCase() === alias || u.name.toLowerCase() === alias)
    );
  }

  private getMergeableQuantity(draft: RestockDraftItem, matched: IngredientItem): number | null {
    const converted = convertQuantity(draft.quantity || 0, this.findUnit(draft.unit), matched.unit);
    return converted === null ? null : matched.quantity + converted;
  }

  private reevaluateSimilarityForDrafts(): void {
    this.draftItems().forEach((draft) => this.fetchBackendSimilarityForDraft(draft));
  }

  onNameChange(draft: RestockDraftItem): void {
    this.fetchBackendSimilarityForDraft(draft);
  }

  onMatchedItemChange(draft: RestockDraftItem): void {
    draft.userModified = true;
    const matched = this.getMatchedItem(draft);
    if (matched) {
      if (matched.location?.name) {
        draft.location = matched.location.name;
      }
      this.updateUnitLockForDraft(draft, matched);
    }
  }

  onActionModeChange(draft: RestockDraftItem, mode: string | undefined): void {
    if (mode === 'update' || mode === 'create') this.setActionMode(draft, mode);
  }

  setActionMode(draft: RestockDraftItem, mode: 'update' | 'create'): void {
    draft.userModified = true;
    draft.actionMode = mode;
    if (mode === 'create') {
      this.updateUnitLockForDraft(draft, null);
    } else if (mode === 'update' && draft.matchedItemId) {
      const matched = this.getMatchedItem(draft);
      this.updateUnitLockForDraft(draft, matched || null);
    }
  }

  matchOptions(draft: RestockDraftItem): MatchCandidateOption[] {
    return draft.matchCandidates.map((c) => ({
      value: c.item.id,
      label: this.transloco.translate('restockReview.matchOption', {
        name: c.item.name,
        quantity: c.item.quantity,
        unit: c.item.unit.name,
        location: c.item.location.name,
        percent: Math.round(c.score * 100),
      }),
    }));
  }

  getMatchedItem(draft: RestockDraftItem): IngredientItem | undefined {
    if (!draft.matchedItemId) return undefined;
    const candidate = draft.matchCandidates.find((c) => c.item.id === draft.matchedItemId);
    if (candidate) return candidate.item;
    return this.pantryItems().find((p) => p.id === draft.matchedItemId);
  }

  getCurrentCandidate(draft: RestockDraftItem): ItemSimilarityCandidate | undefined {
    if (!draft.matchedItemId) return draft.bestMatch || undefined;
    return (
      draft.matchCandidates.find((c) => c.item.id === draft.matchedItemId) ||
      draft.bestMatch ||
      undefined
    );
  }

  getMergedQuantity(draft: RestockDraftItem): number {
    if (draft.actionMode === 'update') {
      const matched = this.getMatchedItem(draft);
      const merged = matched ? this.getMergeableQuantity(draft, matched) : null;
      return merged ?? (draft.quantity || 0);
    }
    return draft.quantity || 0;
  }

  getMergedUnitLabel(draft: RestockDraftItem): string {
    const matched = this.getMatchedItem(draft);
    if (matched && this.getMergeableQuantity(draft, matched) !== null) {
      return matched.unit.shortName || matched.unit.name;
    }
    return draft.unit;
  }

  getDefaultLocationForCategory(category: string): string {
    const names = this.availableLocations().map((l) => l.name);
    const find = (wanted: string) => names.find((n) => n.toLowerCase() === wanted);
    const cat = (category || '').toLowerCase();
    if (
      cat.includes('dairy') ||
      cat.includes('produce') ||
      cat.includes('meat') ||
      cat.includes('seafood')
    ) {
      return find('fridge') ?? find('pantry') ?? names[0] ?? '';
    }
    if (cat.includes('frozen')) {
      return find('freezer') ?? find('pantry') ?? names[0] ?? '';
    }
    return find('pantry') ?? names[0] ?? '';
  }

  setExpirationPreset(draft: RestockDraftItem, daysToAdd: number): void {
    const d = new Date();
    d.setDate(d.getDate() + daysToAdd);
    draft.expirationDate = d;
  }

  toggleAll(checked: boolean): void {
    // Mutate in place: pending similarity callbacks hold references to these draft objects.
    this.draftItems().forEach((draft) => (draft.included = checked));
    this.refreshDrafts();
  }

  isExpanded(shoppingId: string): boolean {
    return this.expandedIds().has(shoppingId);
  }

  toggleExpanded(shoppingId: string): void {
    this.expandedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(shoppingId)) next.delete(shoppingId);
      else next.add(shoppingId);
      return next;
    });
  }

  get selectedCount(): number {
    return this.draftItems().filter((i) => i.included).length;
  }

  get updatingCount(): number {
    return this.draftItems().filter(
      (i) => i.included && i.actionMode === 'update' && i.matchedItemId,
    ).length;
  }

  get creatingCount(): number {
    return this.draftItems().filter(
      (i) => i.included && (i.actionMode === 'create' || !i.matchedItemId),
    ).length;
  }

  confirmRestock(): void {
    const itemsToRestock = this.draftItems().filter((i) => i.included);
    if (itemsToRestock.length === 0) {
      this.toastService.showWarning(this.transloco.translate('restockReview.toasts.selectOne'));
      return;
    }

    const locsList = this.availableLocations();
    const resolved = itemsToRestock.map((draft) => ({
      draft,
      unit: this.findUnit(draft.unit),
      location: locsList.find((l) => l.name.toLowerCase() === (draft.location || '').toLowerCase()),
    }));
    if (resolved.some((r) => !r.unit || !r.location)) {
      this.toastService.showWarning(
        this.transloco.translate('restockReview.toasts.chooseUnitLocation'),
      );
      return;
    }

    this.isSubmitting.set(true);

    interface RestockRequestResult {
      ok: boolean;
      kind: 'update' | 'create';
      drafts: RestockDraftItem[];
    }

    const groupedUpdates = new Map<
      string,
      {
        existingItem: Item;
        location: Location;
        addedQty: number;
        latestExpiration: Date;
        notes: string;
        drafts: RestockDraftItem[];
      }
    >();
    const createEntries: { draft: RestockDraftItem; unit: Unit; location: Location }[] = [];

    for (const { draft, unit, location } of resolved) {
      const matchedUnit = unit as Unit;
      const matchedLoc = location as Location;

      if (draft.actionMode === 'update' && draft.matchedItemId) {
        const existingItem = this.getMatchedItem(draft);
        const convertedAdd = existingItem
          ? convertQuantity(draft.quantity || 0, matchedUnit, existingItem.unit)
          : null;
        if (existingItem && convertedAdd !== null) {
          const expDate =
            draft.expirationDate instanceof Date
              ? draft.expirationDate
              : new Date(draft.expirationDate);
          const group = groupedUpdates.get(existingItem.id);
          if (group) {
            group.addedQty += convertedAdd;
            if (expDate.getTime() < group.latestExpiration.getTime()) {
              group.latestExpiration = expDate;
            }
            group.drafts.push(draft);
          } else {
            groupedUpdates.set(existingItem.id, {
              existingItem,
              location: matchedLoc,
              addedQty: convertedAdd,
              latestExpiration: expDate,
              notes:
                draft.notes ||
                existingItem.notes ||
                `Restocked from shopping list (${draft.category})`,
              drafts: [draft],
            });
          }
          continue;
        }
      }

      createEntries.push({ draft, unit: matchedUnit, location: matchedLoc });
    }

    const restockRequests = [
      ...Array.from(groupedUpdates.values()).map((group) => {
        const updatedItem: Item = {
          id: group.existingItem.id,
          ingredientId: group.existingItem.ingredientId,
          name: group.existingItem.name,
          quantity: group.existingItem.quantity + group.addedQty,
          unit: group.existingItem.unit,
          purchaseDate: new Date(),
          openedDate: group.existingItem.openedDate,
          expirationDate: group.latestExpiration,
          location: group.location,
          photoId: group.existingItem.photoId ?? null,
          notes: group.notes,
        };

        return (
          this.itemService.updateItem
            ? this.itemService.updateItem(updatedItem)
            : this.itemService.updateIngredientItem(updatedItem)
        ).pipe(
          map(() => ({ ok: true, kind: 'update' as const, drafts: group.drafts })),
          catchError(() =>
            of<RestockRequestResult>({ ok: false, kind: 'update', drafts: group.drafts }),
          ),
        );
      }),
      ...createEntries.map(({ draft, unit, location }) => {
        const newItem: Item = {
          id: '',
          ingredientId: draft.ingredientId,
          name: draft.name,
          quantity: draft.quantity,
          unit,
          purchaseDate: new Date(),
          expirationDate:
            draft.expirationDate instanceof Date
              ? draft.expirationDate
              : new Date(draft.expirationDate),
          location,
          notes: draft.notes || `Restocked from shopping list (${draft.category})`,
        };

        return (
          this.itemService.addItem
            ? this.itemService.addItem(newItem)
            : this.itemService.addIngredientItem(newItem)
        ).pipe(
          map(() => ({ ok: true, kind: 'create' as const, drafts: [draft] })),
          catchError(() =>
            of<RestockRequestResult>({ ok: false, kind: 'create', drafts: [draft] }),
          ),
        );
      }),
    ];

    forkJoin(restockRequests).subscribe({
      next: (results) => {
        let updatedCount = 0;
        let createdCount = 0;
        let failedCount = 0;
        const succeededShoppingIds = new Set<string>();

        for (const res of results) {
          if (res.ok) {
            if (res.kind === 'update') updatedCount += res.drafts.length;
            else createdCount += res.drafts.length;
            for (const draft of res.drafts) {
              succeededShoppingIds.add(draft.shoppingId);
              if (draft.fromShoppingList !== false) {
                this.shoppingListService.removeItem(draft.shoppingId);
              }
            }
          } else {
            failedCount += res.drafts.length;
          }
        }

        this.isSubmitting.set(false);

        if (failedCount > 0) {
          this.draftItems.update((items) =>
            items.filter((item) => !succeededShoppingIds.has(item.shoppingId)),
          );
          this.toastService.showError(this.transloco.translate('restockReview.toasts.failure'));
          return;
        }

        this.toastService.showSuccess(
          this.transloco.translate('restockReview.toasts.success', {
            updated: updatedCount,
            created: createdCount,
          }),
          this.transloco.translate('restockReview.toasts.successTitle'),
        );

        this.router.navigate(['/inventory/items']);
      },
      error: () => {
        this.isSubmitting.set(false);
        this.toastService.showError(this.transloco.translate('restockReview.toasts.failure'));
      },
    });
  }

  openReceiptImportDialog(): void {
    this.receiptDialogVisible.set(true);
  }

  onReceiptCandidatesConfirmed(candidates: ReceiptImportCandidate[]): void {
    if (!candidates || candidates.length === 0) return;

    const units = this.availableUnits();
    const locations = this.availableLocations();
    const ingredients = this.availableIngredients();
    const fallbackUnit = this.unitsOptions()[0] || 'pcs';
    const defaultExpMs = 14 * 86400000;

    const newDrafts: RestockDraftItem[] = candidates.map((candidate, index) => {
      const matchedIngredient = candidate.ingredientId
        ? ingredients.find((ing) => ing.id === candidate.ingredientId)
        : undefined;
      const category =
        candidate.ingredientGroupName || matchedIngredient?.ingredientGroup?.name || 'General';

      const resolvedUnit =
        (candidate.unitId !== null ? units.find((u) => u.id === candidate.unitId) : undefined) ??
        this.findUnit(candidate.unitShortName || candidate.unitName || '') ??
        matchedIngredient?.defaultUnit ??
        this.findUnit('pc');
      const unitLabel = resolvedUnit?.shortName || resolvedUnit?.name || fallbackUnit;

      const resolvedLoc =
        (candidate.locationId !== null
          ? locations.find((l) => l.id === candidate.locationId)
          : undefined) ??
        (candidate.locationName
          ? locations.find((l) => l.name.toLowerCase() === candidate.locationName!.toLowerCase())
          : undefined);
      const locationLabel =
        resolvedLoc?.name || candidate.locationName || this.getDefaultLocationForCategory(category);

      const expirationDate = this.parseCalendarDateOrFallback(
        candidate.suggestedExpirationDate,
        defaultExpMs,
      );
      const quantity = candidate.quantity > 0 ? candidate.quantity : 1;

      const draft: RestockDraftItem = {
        shoppingId: `receipt-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        fromShoppingList: false,
        ingredientId: candidate.ingredientId ?? undefined,
        name: candidate.ingredientName || candidate.rawName,
        category,
        quantity,
        unit: unitLabel,
        location: locationLabel,
        expirationDate,
        notes: this.transloco.translate('RECEIPT_IMPORT.DRAFT_NOTE', {
          rawName: candidate.rawName,
        }),
        included: true,
        actionMode: 'create',
        matchedItemId: null,
        matchCandidates: [],
        bestMatch: null,
        matchTier: 'none',
        isUnitLocked: false,
        preserveLocation: Boolean(candidate.locationId !== null || candidate.locationName),
        sourceQuantity: quantity,
        sourceUnit: unitLabel,
      };

      return draft;
    });

    this.draftItems.update((existing) => [...existing, ...newDrafts]);
    newDrafts.forEach((draft) => this.fetchBackendSimilarityForDraft(draft));

    this.toastService.showSuccess(
      this.transloco.translate(
        newDrafts.length === 1
          ? 'RECEIPT_IMPORT.IMPORTED_TOAST_ONE'
          : 'RECEIPT_IMPORT.IMPORTED_TOAST_OTHER',
        { count: newDrafts.length },
      ),
      this.transloco.translate('RECEIPT_IMPORT.IMPORTED_TOAST_TITLE'),
    );
  }

  private parseCalendarDateOrFallback(dateStr: string | null, fallbackOffsetMs: number): Date {
    if (dateStr) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
      if (match) {
        return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      }
      const parsed = new Date(dateStr);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
    return new Date(Date.now() + fallbackOffsetMs);
  }

  goBack(): void {
    this.router.navigate(['/shopping-list']);
  }
}
