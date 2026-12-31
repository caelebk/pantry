import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MenuItem } from 'primeng/api';
import { MenuModule } from 'primeng/menu';

@Component({
  selector: 'pantry-menu-button',
  standalone: true,
  imports: [MenuModule],
  template: `
    <button
      type="button"
      class="btn-icon"
      [disabled]="disabled()"
      [attr.aria-label]="ariaLabel()"
      aria-haspopup="menu"
      (click)="menu.toggle($event)">
      <i [class]="icon()" aria-hidden="true"></i>
    </button>
    <p-menu #menu [popup]="true" appendTo="body" [model]="items()" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MenuButtonComponent {
  readonly icon = input<string>('pi pi-ellipsis-v');
  readonly ariaLabel = input.required<string>();
  readonly items = input.required<MenuItem[]>();
  readonly disabled = input<boolean>(false);
}
