import { CommonModule, DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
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

const SPECIAL_CHAR_REGEX = /[!@#$%^&*()_+=[\]{};':"\\|,.<>/?~`-]/;

@Component({
  selector: 'pantry-reset-password',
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
  templateUrl: './reset-password.component.html',
})
export class ResetPasswordComponent implements OnInit {
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private authService = inject(AuthService);
  private toastService = inject(ToastService);
  private themeService = inject(ThemeService);
  private transloco = inject(TranslocoService);
  private document = inject(DOCUMENT);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  readonly showNewPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  readonly isSubmitting = signal(false);
  readonly resetSuccess = signal(false);
  readonly hasTokenFromQuery = signal(false);
  readonly isDarkMode = computed(() => this.themeService.darkMode());
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);

  private static strongPasswordValidator(control: AbstractControl) {
    const val = control.value || '';
    if (!val) return null;
    const hasUpper = /[A-Z]/.test(val);
    const hasLower = /[a-z]/.test(val);
    const hasNum = /[0-9]/.test(val);
    const hasSpecial = SPECIAL_CHAR_REGEX.test(val);
    const hasValidLength = val.length >= 8 && val.length <= 128;

    if (hasUpper && hasLower && hasNum && hasSpecial && hasValidLength) {
      return null;
    }
    return { strongPassword: true };
  }

  private static passwordsMatchValidator(group: AbstractControl) {
    const newPassword = group.get('newPassword')?.value || '';
    const confirmPassword = group.get('confirmPassword')?.value || '';
    if (!confirmPassword) return null;
    return newPassword === confirmPassword ? null : { passwordMismatch: true };
  }

  readonly resetForm = this.fb.group(
    {
      token: ['', [Validators.required]],
      newPassword: ['', [Validators.required, ResetPasswordComponent.strongPasswordValidator]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: ResetPasswordComponent.passwordsMatchValidator },
  );

  ngOnInit() {
    this.themeService.initializeFromDocument();

    const initialToken = this.route.snapshot.queryParamMap.get('token')?.trim() || '';
    if (initialToken) {
      this.hasTokenFromQuery.set(true);
      this.resetForm.patchValue({ token: initialToken });
    }

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const token = params.get('token')?.trim() || '';
      if (token) {
        this.hasTokenFromQuery.set(true);
        this.resetForm.patchValue({ token });
      }
    });
  }

  toggleTheme() {
    this.themeService.toggle();
  }

  toggleNewPasswordVisibility() {
    this.showNewPassword.update((val) => !val);
  }

  toggleConfirmPasswordVisibility() {
    this.showConfirmPassword.update((val) => !val);
  }

  showManualTokenField() {
    this.hasTokenFromQuery.set(false);
    afterNextRender(() => this.document.getElementById('token')?.focus(), {
      injector: this.injector,
    });
  }

  passwordValue(): string {
    return this.resetForm.get('newPassword')?.value || '';
  }

  hasMinLength(): boolean {
    return this.passwordValue().length >= 8;
  }

  hasUpperCase(): boolean {
    return /[A-Z]/.test(this.passwordValue());
  }

  hasLowerCase(): boolean {
    return /[a-z]/.test(this.passwordValue());
  }

  hasNumber(): boolean {
    return /[0-9]/.test(this.passwordValue());
  }

  hasSpecial(): boolean {
    return SPECIAL_CHAR_REGEX.test(this.passwordValue());
  }

  passwordScore(): number {
    let score = 0;
    if (this.hasMinLength()) score++;
    if (this.hasUpperCase()) score++;
    if (this.hasLowerCase()) score++;
    if (this.hasNumber()) score++;
    if (this.hasSpecial()) score++;
    return score;
  }

  getTokenError(): string | undefined {
    const control = this.resetForm.get('token');
    if (!control?.touched || !control.invalid) return undefined;
    return this.transloco.translate('AUTH.RESET_PASSWORD.TOKEN_REQUIRED');
  }

  getNewPasswordError(): string | undefined {
    const control = this.resetForm.get('newPassword');
    if (!control?.touched || !control.invalid) return undefined;
    if (control.hasError('required')) {
      return this.transloco.translate('AUTH.RESET_PASSWORD.NEW_PASSWORD_REQUIRED');
    }
    return this.transloco.translate('AUTH.RESET_PASSWORD.NEW_PASSWORD_INVALID');
  }

  getConfirmPasswordError(): string | undefined {
    const control = this.resetForm.get('confirmPassword');
    if (!control?.touched) return undefined;
    if (control.hasError('required')) {
      return this.transloco.translate('AUTH.RESET_PASSWORD.CONFIRM_PASSWORD_REQUIRED');
    }
    if (this.resetForm.hasError('passwordMismatch')) {
      return this.transloco.translate('AUTH.RESET_PASSWORD.PASSWORD_MISMATCH');
    }
    return undefined;
  }

  private focusFirstInvalid() {
    let targetId: string | null = null;
    if (!this.hasTokenFromQuery() && this.resetForm.get('token')?.invalid) {
      targetId = 'token';
    } else if (this.resetForm.get('newPassword')?.invalid) {
      targetId = 'newPassword';
    } else if (
      this.resetForm.get('confirmPassword')?.invalid ||
      this.resetForm.hasError('passwordMismatch')
    ) {
      targetId = 'confirmPassword';
    }

    if (!targetId) return;
    const id = targetId;
    afterNextRender(() => this.document.getElementById(id)?.focus(), {
      injector: this.injector,
    });
  }

  onSubmit() {
    if (this.resetForm.invalid) {
      this.resetForm.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    this.isSubmitting.set(true);
    this.errorMessage.set(null);

    const token = this.resetForm.value.token!.trim();
    const newPassword = this.resetForm.value.newPassword!;

    this.authService.resetPassword(token, newPassword).subscribe({
      next: (res) => {
        this.isSubmitting.set(false);
        this.resetSuccess.set(true);
        const msg = res?.message || this.transloco.translate('AUTH.RESET_PASSWORD.SUCCESS_MESSAGE');
        this.successMessage.set(msg);
        this.toastService.showSuccess(msg);
      },
      error: (err) => {
        this.isSubmitting.set(false);
        const errorMsg =
          err.error?.message || this.transloco.translate('AUTH.RESET_PASSWORD.ERROR_MESSAGE');
        this.errorMessage.set(errorMsg);
        this.toastService.showError(
          errorMsg,
          this.transloco.translate('AUTH.RESET_PASSWORD.ERROR_TITLE'),
        );
      },
    });
  }
}
