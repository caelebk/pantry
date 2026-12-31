import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { BadgeComponent, CardSurfaceDirective, SpinnerComponent } from '@ui';
import { AuthService } from '../../../../core/services/auth.service';

@Component({
  selector: 'pantry-low-stock-container',
  standalone: true,
  imports: [
    CommonModule,
    RouterLink,
    TranslocoPipe,
    BadgeComponent,
    CardSurfaceDirective,
    SpinnerComponent,
  ],
  templateUrl: './low-stock-container.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LowStockContainerComponent {
  private readonly authService = inject(AuthService, { optional: true });
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );
  readonly items = input.required<LowStockIngredientDTO[]>();
  readonly addingIngredientId = input<string | null>(null);
  readonly addToShoppingList = output<LowStockIngredientDTO>();
}
