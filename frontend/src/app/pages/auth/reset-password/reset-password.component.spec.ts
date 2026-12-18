import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../services/toast.service';
import { ResetPasswordComponent } from './reset-password.component';

describe('ResetPasswordComponent', () => {
  let queryParamMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let mockAuthService: { resetPassword: ReturnType<typeof vi.fn> };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  function setup(initialParams: Record<string, string> = { token: 'query-token-123' }) {
    queryParamMap$ = new BehaviorSubject(convertToParamMap(initialParams));
    mockAuthService = {
      resetPassword: vi.fn().mockReturnValue(
        of({
          success: true,
          message: 'Password reset successfully. You can now sign in with your new password.',
        }),
      ),
    };
    mockToastService = { showSuccess: vi.fn(), showError: vi.fn() };

    TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: ['en'], defaultLang: 'en' },
          loader: class {
            getTranslation = () =>
              of({
                AUTH: {
                  RESET_PASSWORD: {
                    TOKEN_REQUIRED: 'Password reset token is required.',
                    NEW_PASSWORD_REQUIRED: 'New password is required.',
                    NEW_PASSWORD_INVALID: 'Please meet all password requirements below.',
                    CONFIRM_PASSWORD_REQUIRED: 'Please confirm your new password.',
                    PASSWORD_MISMATCH: 'Passwords do not match.',
                    SUCCESS_MESSAGE:
                      'Your password has been reset. You can now sign in with your new password.',
                    ERROR_TITLE: 'Password reset failed',
                    ERROR_MESSAGE:
                      'Unable to reset password. Your reset link may be invalid or expired.',
                  },
                },
              });
          },
        }),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap(initialParams) },
            queryParamMap: queryParamMap$.asObservable(),
          },
        },
        { provide: AuthService, useValue: mockAuthService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    const fixture = TestBed.createComponent(ResetPasswordComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('should read ?token= query param and hide manual token field', () => {
    const fixture = setup({ token: 'abc-token-from-url' });
    const component = fixture.componentInstance;

    expect(component.hasTokenFromQuery()).toBe(true);
    expect(component.resetForm.get('token')?.value).toBe('abc-token-from-url');
    const tokenInput = (fixture.nativeElement as HTMLElement).querySelector('#token');
    expect(tokenInput).toBeNull();
  });

  it('should show manual token input when ?token= query param is missing', () => {
    const fixture = setup({});
    const component = fixture.componentInstance;

    expect(component.hasTokenFromQuery()).toBe(false);
    const tokenInput = (fixture.nativeElement as HTMLElement).querySelector('#token');
    expect(tokenInput).not.toBeNull();
  });

  it('should reject mismatched passwords and weak passwords without calling service', () => {
    const fixture = setup({ token: 'valid-token' });
    const component = fixture.componentInstance;

    component.resetForm.patchValue({
      newPassword: 'weak',
      confirmPassword: 'weak',
    });
    component.onSubmit();
    expect(component.resetForm.invalid).toBe(true);
    expect(mockAuthService.resetPassword).not.toHaveBeenCalled();

    component.resetForm.patchValue({
      newPassword: 'StrongPassword123!',
      confirmPassword: 'DifferentPassword123!',
    });
    component.onSubmit();
    expect(component.resetForm.hasError('passwordMismatch')).toBe(true);
    expect(mockAuthService.resetPassword).not.toHaveBeenCalled();
  });

  it('should submit valid reset request and show sign-in link on success', () => {
    const fixture = setup({ token: 'valid-token-456' });
    const component = fixture.componentInstance;

    component.resetForm.patchValue({
      newPassword: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
    });
    component.onSubmit();
    fixture.detectChanges();

    expect(mockAuthService.resetPassword).toHaveBeenCalledWith(
      'valid-token-456',
      'StrongPassword123!',
    );
    expect(component.resetSuccess()).toBe(true);
    expect(mockToastService.showSuccess).toHaveBeenCalled();

    const links = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a'),
    );
    expect(links.some((link) => link.getAttribute('href')?.includes('/auth/login'))).toBe(true);
  });

  it('should support manual token paste when ?token= is absent', () => {
    const fixture = setup({});
    const component = fixture.componentInstance;

    component.resetForm.setValue({
      token: '  pasted-token-789  ',
      newPassword: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
    });
    component.onSubmit();

    expect(mockAuthService.resetPassword).toHaveBeenCalledWith(
      'pasted-token-789',
      'StrongPassword123!',
    );
    expect(component.resetSuccess()).toBe(true);
  });

  it('should display error message and allow requesting a new link on failure', () => {
    const fixture = setup({ token: 'expired-token' });
    const component = fixture.componentInstance;

    mockAuthService.resetPassword.mockReturnValue(
      throwError(() => ({ error: { message: 'Invalid or expired password reset link.' } })),
    );

    component.resetForm.patchValue({
      newPassword: 'StrongPassword123!',
      confirmPassword: 'StrongPassword123!',
    });
    component.onSubmit();
    fixture.detectChanges();

    expect(component.resetSuccess()).toBe(false);
    expect(component.errorMessage()).toBe('Invalid or expired password reset link.');
    expect(component.isSubmitting()).toBe(false);
    expect(mockToastService.showError).toHaveBeenCalled();

    const links = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a'),
    );
    expect(links.some((link) => link.getAttribute('href')?.includes('/auth/forgot-password'))).toBe(
      true,
    );
  });
});
