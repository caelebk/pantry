import { effect, inject, Injectable } from '@angular/core';
import { IngredientGroup } from '@models/ingredient-group.model';
import { AuthService } from '../../../core/services/auth.service';

interface CatalogView {
  search: string;
  queryKey?: string;
  group: IngredientGroup | null;
  status: 'all' | 'in-stock' | 'out-of-stock';
  sort: 'name' | 'group' | 'unit' | 'status';
  direction: 'asc' | 'desc';
  page: number;
  pageSize: number;
  scrollTop: number;
}

/** Retains navigation context per kitchen for the lifetime of the app session. */
@Injectable({ providedIn: 'root' })
export class IngredientCatalogStateService {
  private readonly authService = inject(AuthService, { optional: true });
  readonly views = new Map<string, CatalogView>();

  constructor() {
    if (this.authService && typeof this.authService.currentUser === 'function') {
      effect(() => {
        if (!this.authService?.currentUser()) {
          this.views.clear();
        }
      });
    }
  }
}
