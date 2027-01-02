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
import { DeliveryProviderDTO } from '@models/delivery-provider.model';
import { DeliveryProviderService } from '@services/delivery-provider.service';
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
import { DatePickerModule } from 'primeng/datepicker';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { APP_CURRENCY } from '../../../core/config/currency';

function formatIsoDate(date: Date | null): string | null {
  if (!date || Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoDate(raw: string | null): Date | null {
  if (!raw) return null;
  const [y, m, d] = raw.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

@Component({
  selector: 'pantry-delivery-provider-form-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    DatePickerModule,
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
  templateUrl: './delivery-provider-form-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeliveryProviderFormPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(DeliveryProviderService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly APP_CURRENCY = APP_CURRENCY;

  readonly providerId = signal<string | null>(null);
  readonly existingProvider = signal<DeliveryProviderDTO | null>(null);
  readonly isEditMode = computed(() => this.providerId() !== null);

  readonly isLoading = signal<boolean>(false);
  readonly notFound = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly errorMessage = signal<string>('');

  // Form fields
  readonly name = signal<string>('');
  readonly defaultDeliveryFee = signal<number | null>(null);
  readonly defaultServiceFeePercent = signal<number | null>(null);
  readonly hasSubscription = signal<boolean>(false);
  readonly subscriptionName = signal<string>('');
  readonly subscriptionStartsOn = signal<Date | null>(null);
  readonly subscriptionExpiresOn = signal<Date | null>(null);
  readonly subscriptionAutoRenew = signal<boolean>(false);

  readonly dateOrderInvalid = computed<boolean>(() => {
    const start = formatIsoDate(this.subscriptionStartsOn());
    const end = formatIsoDate(this.subscriptionExpiresOn());
    return Boolean(this.hasSubscription() && start && end && start > end);
  });

  readonly canSubmit = computed<boolean>(
    () => Boolean(this.name().trim()) && !this.dateOrderInvalid() && !this.isSaving(),
  );

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const id = params.get('id');
      if (!id) {
        this.providerId.set(null);
        this.isLoading.set(false);
        return;
      }
      this.providerId.set(id);
      this.loadProvider(id);
    });
  }

  private loadProvider(id: string): void {
    this.isLoading.set(true);
    this.notFound.set(false);
    this.service.getById(id).subscribe({
      next: (provider) => {
        this.existingProvider.set(provider);
        this.name.set(provider.name);
        this.defaultDeliveryFee.set(
          provider.defaultDeliveryFeeCents !== null
            ? fromCents(provider.defaultDeliveryFeeCents)
            : null,
        );
        this.defaultServiceFeePercent.set(provider.defaultServiceFeePercent);
        this.hasSubscription.set(provider.hasSubscription);
        this.subscriptionName.set(provider.subscriptionName ?? '');
        this.subscriptionStartsOn.set(parseIsoDate(provider.subscriptionStartsOn));
        this.subscriptionExpiresOn.set(parseIsoDate(provider.subscriptionExpiresOn));
        this.subscriptionAutoRenew.set(provider.subscriptionAutoRenew);
        this.isLoading.set(false);
      },
      error: () => {
        this.notFound.set(true);
        this.isLoading.set(false);
      },
    });
  }

  save(): void {
    if (!this.canSubmit()) return;
    this.isSaving.set(true);
    this.errorMessage.set('');

    const payload = {
      name: this.name().trim(),
      defaultDeliveryFeeCents:
        this.defaultDeliveryFee() !== null ? toCents(this.defaultDeliveryFee()!) : null,
      defaultServiceFeePercent: this.defaultServiceFeePercent(),
      hasSubscription: this.hasSubscription(),
      subscriptionName: this.hasSubscription() ? this.subscriptionName().trim() || null : null,
      subscriptionStartsOn: this.hasSubscription()
        ? formatIsoDate(this.subscriptionStartsOn())
        : null,
      subscriptionExpiresOn: this.hasSubscription()
        ? formatIsoDate(this.subscriptionExpiresOn())
        : null,
      subscriptionAutoRenew: this.hasSubscription() ? this.subscriptionAutoRenew() : false,
    };

    const id = this.providerId();
    const request$ = id ? this.service.update(id, payload) : this.service.create(payload);

    request$.subscribe({
      next: (saved) => {
        this.isSaving.set(false);
        this.toast.showSuccess(
          this.transloco.translate(
            id ? 'dining.providers.toasts.updated' : 'dining.providers.toasts.created',
            { name: saved.name },
          ),
        );
        this.router.navigate(['/dining/providers']);
      },
      error: () => {
        this.isSaving.set(false);
        this.errorMessage.set(
          this.transloco.translate(
            id ? 'dining.providers.errors.update' : 'dining.providers.errors.create',
          ),
        );
      },
    });
  }

  async confirmArchive(): Promise<void> {
    const provider = this.existingProvider();
    if (!provider) return;
    const confirmed = await this.confirmDialog.confirm({
      title: this.transloco.translate('dining.providers.form.archiveConfirm.title', {
        name: provider.name,
      }),
      message: this.transloco.translate('dining.providers.form.archiveConfirm.message'),
      acceptLabel: this.transloco.translate('dining.providers.form.archiveConfirm.accept'),
      rejectLabel: this.transloco.translate('dining.providers.form.archiveConfirm.cancel'),
      destructive: true,
    });
    if (!confirmed) return;

    this.service.deleteOrArchive(provider.id).subscribe({
      next: (result) => {
        this.toast.showSuccess(
          this.transloco.translate(
            result.deleted ? 'dining.providers.toasts.deleted' : 'dining.providers.toasts.archived',
            { name: provider.name },
          ),
        );
        this.router.navigate(['/dining/providers']);
      },
      error: () => {
        this.errorMessage.set(this.transloco.translate('dining.providers.errors.archive'));
      },
    });
  }

  restore(): void {
    const provider = this.existingProvider();
    if (!provider) return;
    this.service.restore(provider.id).subscribe({
      next: (updated) => {
        this.existingProvider.set(updated);
        this.toast.showSuccess(
          this.transloco.translate('dining.providers.toasts.restored', { name: updated.name }),
        );
      },
      error: () => {
        this.errorMessage.set(this.transloco.translate('dining.providers.errors.restore'));
      },
    });
  }
}
