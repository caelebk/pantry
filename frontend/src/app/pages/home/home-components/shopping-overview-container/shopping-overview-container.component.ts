import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { ShoppingItem } from '@models/shopping-list.model';
import { BadgeComponent, CardSurfaceDirective, EmptyStateComponent } from '@ui';

const MAX_VISIBLE_ITEMS = 4;

@Component({
  selector: 'pantry-shopping-overview-container',
  standalone: true,
  imports: [RouterLink, TranslocoModule, BadgeComponent, CardSurfaceDirective, EmptyStateComponent],
  templateUrl: './shopping-overview-container.component.html',
  host: { class: 'block h-full' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShoppingOverviewContainerComponent {
  items = input<ShoppingItem[]>([]);
  canEdit = input<boolean>(true);

  uncheckedItems = computed(() => this.items().filter((item) => !item.checked));
  checkedCount = computed(() => this.items().filter((item) => item.checked).length);
  visibleItems = computed(() => this.uncheckedItems().slice(0, MAX_VISIBLE_ITEMS));
  hiddenCount = computed(() => Math.max(0, this.uncheckedItems().length - MAX_VISIBLE_ITEMS));
}
