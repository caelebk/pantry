import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  DigestFrequency,
  DigestPreview,
  NotificationPreferences,
} from '@models/notification.model';
import { NotificationService } from '@services/notification.service';
import { ToastService } from '@services/toast.service';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  FormFieldComponent,
  SkeletonComponent,
  SpinnerComponent,
} from '@ui';
import { CheckboxModule } from 'primeng/checkbox';
import { InputNumberModule } from 'primeng/inputnumber';
import { SelectModule } from 'primeng/select';
import { AuthService } from '../../../core/services/auth.service';

function integerValidator(control: AbstractControl): ValidationErrors | null {
  const val = control.value;
  if (val === null || val === undefined || val === '') return null;
  return Number.isInteger(val) ? null : { integer: true };
}

@Component({
  selector: 'pantry-notification-preferences-card',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoModule,
    CheckboxModule,
    InputNumberModule,
    SelectModule,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    FormFieldComponent,
    SkeletonComponent,
    SpinnerComponent,
  ],
  templateUrl: './notification-preferences-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationPreferencesCardComponent {
  private readonly authService = inject(AuthService);
  private readonly notificationService = inject(NotificationService);
  private readonly toastService = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  private readonly fb = inject(FormBuilder);

  private readonly activeLang = toSignal(this.transloco.langChanges$);

  readonly activeKitchen = this.authService.activeKitchen;
  readonly preferences = signal<NotificationPreferences | null>(null);
  readonly isLoading = signal(false);
  readonly loadFailed = signal(false);
  readonly isSaving = signal(false);
  readonly saveError = signal('');

  readonly previewExpanded = signal(false);
  readonly isLoadingPreview = signal(false);
  readonly previewError = signal('');
  readonly preview = signal<DigestPreview | null>(null);

  readonly isSendingTest = signal(false);
  readonly testError = signal('');
  readonly testSuccess = signal('');

  readonly form = this.fb.group({
    digestEnabled: [false],
    digestFrequency: ['daily' as DigestFrequency, [Validators.required]],
    digestHour: [8, [Validators.required, Validators.min(0), Validators.max(23), integerValidator]],
    expiryWindowDays: [
      3,
      [Validators.required, Validators.min(1), Validators.max(30), integerValidator],
    ],
    includeTonightDinner: [true],
  });

  readonly frequencyOptions = computed(() => {
    this.activeLang();
    return [
      {
        value: 'daily' as DigestFrequency,
        label: this.transloco.translate('NOTIFICATIONS.FREQUENCY_DAILY'),
      },
      {
        value: 'weekly' as DigestFrequency,
        label: this.transloco.translate('NOTIFICATIONS.FREQUENCY_WEEKLY'),
      },
    ];
  });

  readonly hourOptions = computed(() => {
    this.activeLang();
    return Array.from({ length: 24 }, (_, hour) => ({
      value: hour,
      label: this.transloco.translate('NOTIFICATIONS.HOUR_OPTION', {
        hour: String(hour).padStart(2, '0'),
      }),
    }));
  });

  constructor() {
    effect(() => {
      const kitchenId = this.activeKitchen()?.id ?? null;
      untracked(() => {
        this.previewExpanded.set(false);
        this.preview.set(null);
        this.previewError.set('');
        this.saveError.set('');
        this.testError.set('');
        this.testSuccess.set('');
        if (kitchenId) {
          this.loadPreferences(kitchenId);
        } else {
          this.preferences.set(null);
          this.isLoading.set(false);
          this.loadFailed.set(false);
        }
      });
    });
  }

  loadPreferences(expectedKitchenId = this.activeKitchen()?.id ?? null): void {
    if (!expectedKitchenId) return;
    this.isLoading.set(true);
    this.loadFailed.set(false);

    this.notificationService.getPreferences().subscribe({
      next: (prefs) => {
        if ((this.activeKitchen()?.id ?? null) !== expectedKitchenId) return;
        this.preferences.set(prefs);
        this.form.patchValue({
          digestEnabled: prefs.digestEnabled,
          digestFrequency: prefs.digestFrequency,
          digestHour: prefs.digestHour,
          expiryWindowDays: prefs.expiryWindowDays,
          includeTonightDinner: prefs.includeTonightDinner,
        });
        this.form.markAsPristine();
        this.isLoading.set(false);
      },
      error: () => {
        if ((this.activeKitchen()?.id ?? null) !== expectedKitchenId) return;
        this.loadFailed.set(true);
        this.isLoading.set(false);
      },
    });
  }

  onSave(): void {
    if (!this.activeKitchen()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const raw = this.form.getRawValue();
    this.isSaving.set(true);
    this.saveError.set('');

    this.notificationService
      .updatePreferences({
        digestEnabled: Boolean(raw.digestEnabled),
        digestFrequency: raw.digestFrequency ?? 'daily',
        digestHour: Number(raw.digestHour ?? 8),
        expiryWindowDays: Number(raw.expiryWindowDays ?? 3),
        includeTonightDinner: Boolean(raw.includeTonightDinner),
      })
      .subscribe({
        next: (updated) => {
          this.preferences.set(updated);
          this.form.patchValue({
            digestEnabled: updated.digestEnabled,
            digestFrequency: updated.digestFrequency,
            digestHour: updated.digestHour,
            expiryWindowDays: updated.expiryWindowDays,
            includeTonightDinner: updated.includeTonightDinner,
          });
          this.form.markAsPristine();
          this.isSaving.set(false);
          this.toastService.showSuccess(
            this.transloco.translate('NOTIFICATIONS.SAVE_SUCCESS', {
              kitchen: this.activeKitchen()?.name ?? '',
            }),
            this.transloco.translate('NOTIFICATIONS.SAVE_SUCCESS_TITLE'),
          );
          if (this.previewExpanded()) {
            this.loadPreview();
          }
        },
        error: (err) => {
          this.isSaving.set(false);
          const msg = err?.error?.message || this.transloco.translate('NOTIFICATIONS.SAVE_ERROR');
          this.saveError.set(msg);
          this.toastService.showError(msg, this.transloco.translate('profile.toasts.error'));
        },
      });
  }

  onTogglePreview(): void {
    if (this.previewExpanded()) {
      this.previewExpanded.set(false);
      return;
    }
    this.previewExpanded.set(true);
    this.loadPreview();
  }

  loadPreview(): void {
    if (!this.activeKitchen()) return;
    this.isLoadingPreview.set(true);
    this.previewError.set('');

    this.notificationService.getDigestPreview().subscribe({
      next: (data) => {
        this.preview.set(data);
        this.isLoadingPreview.set(false);
      },
      error: (err) => {
        this.isLoadingPreview.set(false);
        this.previewError.set(
          err?.error?.message || this.transloco.translate('NOTIFICATIONS.PREVIEW_ERROR'),
        );
      },
    });
  }

  onSendTestDigest(): void {
    const kitchen = this.activeKitchen();
    if (!kitchen || this.isSendingTest()) return;

    this.isSendingTest.set(true);
    this.testError.set('');
    this.testSuccess.set('');

    this.notificationService.sendTestDigest().subscribe({
      next: (res) => {
        this.isSendingTest.set(false);
        this.preview.set(res.preview);
        this.previewExpanded.set(true);

        if (res.sent) {
          const msg = this.transloco.translate('NOTIFICATIONS.TEST_SENT_MESSAGE', {
            kitchen: kitchen.name,
          });
          this.testSuccess.set(msg);
          this.toastService.showSuccess(
            msg,
            this.transloco.translate('NOTIFICATIONS.TEST_SENT_TITLE'),
          );
        } else {
          const msg = this.transloco.translate('NOTIFICATIONS.TEST_FAILED');
          this.testError.set(msg);
          this.toastService.showError(msg, this.transloco.translate('profile.toasts.error'));
        }
      },
      error: (err) => {
        this.isSendingTest.set(false);
        const msg = err?.error?.message || this.transloco.translate('NOTIFICATIONS.TEST_FAILED');
        this.testError.set(msg);
        this.toastService.showError(msg, this.transloco.translate('profile.toasts.error'));
      },
    });
  }
}
