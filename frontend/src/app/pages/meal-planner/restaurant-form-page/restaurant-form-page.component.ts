import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { RestaurantDTO, UpdateRestaurantDTO } from '@models/restaurant.model';
import { RestaurantService } from '@services/restaurant.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  CardComponent,
  CheckboxRowComponent,
  ConfirmDialogService,
  EmptyStateComponent,
  FormFieldComponent,
  PageHeaderComponent,
  SkeletonComponent,
  TooltipComponent,
} from '@ui';
import { fromCents, toCents } from '@utility/dining';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { of } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { APP_CURRENCY } from '../../../core/config/currency';

@Component({
  selector: 'pantry-restaurant-form-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InputNumberModule,
    InputTextModule,
    TranslocoPipe,
    AlertComponent,
    CardComponent,
    CheckboxRowComponent,
    EmptyStateComponent,
    FormFieldComponent,
    PageHeaderComponent,
    SkeletonComponent,
    TooltipComponent,
  ],
  templateUrl: './restaurant-form-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RestaurantFormPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(RestaurantService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly APP_CURRENCY = APP_CURRENCY;

  readonly restaurantId = signal<string | null>(null);
  readonly existingRestaurant = signal<RestaurantDTO | null>(null);
  readonly isEditMode = computed(() => this.restaurantId() !== null);

  readonly backLink = computed(() => {
    const id = this.restaurantId();
    return id ? ['/dining', id] : ['/dining'];
  });

  readonly isLoading = signal<boolean>(false);
  readonly notFound = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly errorMessage = signal<string>('');

  // Form fields
  readonly name = signal<string>('');
  readonly dineInChecked = signal<boolean>(false);
  readonly takeoutChecked = signal<boolean>(false);
  readonly deliveryChecked = signal<boolean>(false);
  readonly dineInTouched = signal<boolean>(false);
  readonly takeoutTouched = signal<boolean>(false);
  readonly deliveryTouched = signal<boolean>(false);

  readonly dineInInferred = signal<boolean>(false);
  readonly takeoutInferred = signal<boolean>(false);
  readonly deliveryInferred = signal<boolean>(false);

  readonly offersDirectDelivery = signal<boolean>(false);
  readonly directDeliveryFee = signal<number | null>(null);
  readonly directDeliveryUrl = signal<string>('');

  readonly canSubmit = computed<boolean>(() => Boolean(this.name().trim()) && !this.isSaving());

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const id = params.get('id');
      if (!id) {
        this.restaurantId.set(null);
        this.isLoading.set(false);
        return;
      }
      this.restaurantId.set(id);
      this.loadRestaurant(id);
    });
  }

  private loadRestaurant(id: string): void {
    this.isLoading.set(true);
    this.notFound.set(false);
    this.service.getById(id).subscribe({
      next: (rest) => {
        this.existingRestaurant.set(rest);
        this.name.set(rest.name);
        const f = rest.fulfillment;
        this.dineInChecked.set(f?.restaurant.status === 'available');
        this.takeoutChecked.set(f?.takeout.status === 'available');
        this.deliveryChecked.set(f?.delivery.status === 'available');
        this.dineInInferred.set(Boolean(f?.restaurant.inferred));
        this.takeoutInferred.set(Boolean(f?.takeout.inferred));
        this.deliveryInferred.set(Boolean(f?.delivery.inferred));
        this.dineInTouched.set(false);
        this.takeoutTouched.set(false);
        this.deliveryTouched.set(false);

        this.offersDirectDelivery.set(Boolean(rest.offersDirectDelivery));
        this.directDeliveryFee.set(
          rest.directDeliveryFeeCents !== null && rest.directDeliveryFeeCents !== undefined
            ? fromCents(rest.directDeliveryFeeCents)
            : null,
        );
        this.directDeliveryUrl.set(rest.directDeliveryUrl ?? '');
        this.isLoading.set(false);
      },
      error: () => {
        this.notFound.set(true);
        this.isLoading.set(false);
      },
    });
  }

  onDineInChange(checked: boolean): void {
    this.dineInChecked.set(checked);
    this.dineInTouched.set(true);
    this.dineInInferred.set(false);
  }

  onTakeoutChange(checked: boolean): void {
    this.takeoutChecked.set(checked);
    this.takeoutTouched.set(true);
    this.takeoutInferred.set(false);
  }

  onDeliveryChange(checked: boolean): void {
    this.deliveryChecked.set(checked);
    this.deliveryTouched.set(true);
    this.deliveryInferred.set(false);
  }

  private buildExtraUpdatePayload(): UpdateRestaurantDTO {
    const payload: UpdateRestaurantDTO = {};
    if (this.dineInTouched()) {
      payload.offersDineIn = this.dineInChecked();
    }
    if (this.takeoutTouched()) {
      payload.offersTakeout = this.takeoutChecked();
    }
    if (this.deliveryTouched()) {
      payload.offersDelivery = this.deliveryChecked();
    }

    const existingDirect = Boolean(this.existingRestaurant()?.offersDirectDelivery);
    if (this.isEditMode() || this.offersDirectDelivery() || existingDirect) {
      payload.offersDirectDelivery = this.offersDirectDelivery();
      if (this.offersDirectDelivery()) {
        payload.directDeliveryFeeCents =
          this.directDeliveryFee() !== null ? toCents(this.directDeliveryFee()!) : null;
        payload.directDeliveryUrl = this.directDeliveryUrl().trim() || null;
      } else if (this.isEditMode()) {
        payload.directDeliveryFeeCents = null;
        payload.directDeliveryUrl = null;
      }
    }
    return payload;
  }

  save(): void {
    if (!this.canSubmit()) return;
    const trimmedName = this.name().trim();
    this.isSaving.set(true);
    this.errorMessage.set('');

    const id = this.restaurantId();
    const extra = this.buildExtraUpdatePayload();

    if (id) {
      const payload: UpdateRestaurantDTO = {
        name: trimmedName,
        ...extra,
      };
      this.service.update(id, payload).subscribe({
        next: (updated) => {
          this.isSaving.set(false);
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.renamed', {
              name: updated.name,
            }),
          );
          this.router.navigate(['/dining', updated.id]);
        },
        error: () => {
          this.isSaving.set(false);
          this.errorMessage.set(this.transloco.translate('dining.restaurants.errors.rename'));
        },
      });
      return;
    }

    const hasExtras = Object.keys(extra).length > 0;
    this.service
      .create({ name: trimmedName })
      .pipe(
        switchMap((created) => (hasExtras ? this.service.update(created.id, extra) : of(created))),
      )
      .subscribe({
        next: (saved) => {
          this.isSaving.set(false);
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.created', { name: saved.name }),
          );
          this.router.navigate(['/dining', saved.id]);
        },
        error: () => {
          this.isSaving.set(false);
          this.errorMessage.set(this.transloco.translate('dining.restaurants.errors.create'));
        },
      });
  }

  async confirmArchive(): Promise<void> {
    const rest = this.existingRestaurant();
    if (!rest) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.restaurants.detail.archiveConfirm.title', {
        name: rest.name,
      }),
      message: this.transloco.translate('dining.restaurants.detail.archiveConfirm.message'),
      acceptLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.accept'),
      rejectLabel: this.transloco.translate('dining.restaurants.detail.archiveConfirm.cancel'),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchive(rest.id).subscribe({
      next: (result) => {
        if (result.deleted) {
          this.toast.showSuccess(
            this.transloco.translate('dining.restaurants.toasts.deleted', { name: rest.name }),
          );
          this.router.navigate(['/dining']);
          return;
        }
        this.existingRestaurant.set({ ...rest, archived: true });
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.archived', { name: rest.name }),
        );
      },
      error: () => {
        this.errorMessage.set(this.transloco.translate('dining.restaurants.errors.archive'));
      },
    });
  }

  restore(): void {
    const rest = this.existingRestaurant();
    if (!rest) return;
    this.service.restore(rest.id).subscribe({
      next: (updated) => {
        this.existingRestaurant.set(updated);
        this.toast.showSuccess(
          this.transloco.translate('dining.restaurants.toasts.restored', { name: updated.name }),
        );
      },
      error: () => {
        this.errorMessage.set(this.transloco.translate('dining.restaurants.errors.restore'));
      },
    });
  }
}
