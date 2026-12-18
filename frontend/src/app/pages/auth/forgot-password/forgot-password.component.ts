import { CommonModule, DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  OnInit,
  signal,
} from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  AlertComponent,
  BadgeComponent,
  CardComponent,
  FormFieldComponent,
  SpinnerComponent,
} from '@ui';
import { InputTextModule } from 'primeng/inputtext';
import { SkilletIconComponent } from '../../../components/skillet-icon/skillet-icon.component';
import { AuthService } from '../../../core/services/auth.service';
import { ThemeService } from '../../../core/services/theme.service';
import { ToastService } from '../../../services/toast.service';

@Component({
  selector: 'pantry-forgot-password',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterLink,
    TranslocoModule,
    InputTextModule,
    AlertComponent,
    BadgeComponent,
    CardComponent,
    FormFieldComponent,
    SkilletIconComponent,
    SpinnerComponent,
  ],
  templateUrl: './forgot-password.component.html',
})
export class ForgotPasswordComponent implements OnInit {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private toastService = inject(ToastService);
  private themeService = inject(ThemeService);
  private transloco = inject(TranslocoService);
  private document = inject(DOCUMENT);
  private injector = inject(Injector);

  readonly isSubmitting = signal(false);
  readonly submitted = signal(false);
  readonly isDarkMode = computed(() => this.themeService.darkMode());
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  private static trimmedEmailValidator(control: AbstractControl) {
    const raw = typeof control.value === 'string' ? control.value.trim() : '';
    if (!raw) return { required: true };
    return Validators.email({ value: raw } as AbstractControl);
  }

  readonly forgotForm = this.fb.group({
    email: ['', [ForgotPasswordComponent.trimmedEmailValidator]],
  });

  ngOnInit() {
    this.themeService.initializeFromDocument();
  }

  toggleTheme() {
    this.themeService.toggle();
  }

  getEmailError(): string | undefined {
    const control = this.forgotForm.get('email');
    if (!control?.touched || !control.invalid) return undefined;
    if (control.hasError('required')) {
      return this.transloco.translate('AUTH.FORGOT_PASSWORD.EMAIL_REQUIRED');
    }
    return this.transloco.translate('AUTH.FORGOT_PASSWORD.EMAIL_INVALID');
  }

  resetFormState() {
    this.submitted.set(false);
    this.successMessage.set(null);
    this.errorMessage.set(null);
  }

  private focusEmailInput() {
    afterNextRender(() => this.document.getElementById('email')?.focus(), {
      injector: this.injector,
    });
  }

  onSubmit() {
    if (this.forgotForm.invalid) {
      this.forgotForm.markAllAsTouched();
      this.focusEmailInput();
      return;
    }

    this.isSubmitting.set(true);
    this.errorMessage.set(null);
    const email = this.forgotForm.value.email!.trim();

    this.authService.forgotPassword(email).subscribe({
      next: (res) => {
        this.isSubmitting.set(false);
        this.submitted.set(true);
        this.successMessage.set(
          res?.message || this.transloco.translate('AUTH.FORGOT_PASSWORD.SUCCESS_MESSAGE'),
        );
      },
      error: (err) => {
        this.isSubmitting.set(false);
        const errorMsg =
          err.error?.message || this.transloco.translate('AUTH.FORGOT_PASSWORD.ERROR_MESSAGE');
        this.errorMessage.set(errorMsg);
        this.toastService.showError(
          errorMsg,
          this.transloco.translate('AUTH.FORGOT_PASSWORD.ERROR_TITLE'),
        );
      },
    });
  }
}
