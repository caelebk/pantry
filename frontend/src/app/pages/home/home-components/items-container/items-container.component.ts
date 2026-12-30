import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  EventEmitter,
  inject,
  input,
  Output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoModule } from '@jsverse/transloco';
import { Item, ItemTimeStatus } from '@models/items.model';
import { BadgeComponent, CardSurfaceDirective, EmptyStateComponent } from '@ui';
import { getItemTimeStatus, sortItemsByExpirationDate } from '@utility/itemUtility/ItemUtility';
import { AuthService } from '../../../../core/services/auth.service';

@Component({
  selector: 'pantry-items-container',
  standalone: true,
  imports: [
    CommonModule,
    TranslocoModule,
    BadgeComponent,
    CardSurfaceDirective,
    EmptyStateComponent,
    RouterLink,
  ],
  templateUrl: './items-container.component.html',
  styleUrls: ['./items-container.component.scss'],
  host: { class: 'block flex-1' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItemsContainerComponent {
  readonly maxVisibleItems = 4;
  private readonly authService = inject(AuthService, { optional: true });
  readonly canEdit = computed(() =>
    this.authService?.isEditorOrOwner ? this.authService.isEditorOrOwner() : true,
  );

  items = input.required<Item[]>();
  titleKey = input.required<string>();
  footerMessageKey = input.required<string>();
  embedded = input<boolean>(false);

  @Output() removeItem = new EventEmitter<Item>();

  visibleItems = computed(() => {
    const sortedItems = sortItemsByExpirationDate(this.items());
    return sortedItems.slice(0, this.maxVisibleItems);
  });

  hiddenItemsCount = computed(() => Math.max(0, this.items().length - this.maxVisibleItems));
  getItemTimeDifference(item: Item): ItemTimeStatus {
    return getItemTimeStatus(item);
  }

  onRemoveItem(item: Item, event: MouseEvent): void {
    event.stopPropagation();
    this.removeItem.emit(item);
  }
}
