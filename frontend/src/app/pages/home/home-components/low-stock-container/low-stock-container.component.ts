import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LowStockIngredientDTO } from '@models/ingredient.model';
import { BadgeComponent, CardSurfaceDirective, SpinnerComponent } from '@ui';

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
  readonly items = input.required<LowStockIngredientDTO[]>();
  readonly addingIngredientId = input<string | null>(null);
  readonly addToShoppingList = output<LowStockIngredientDTO>();
}
