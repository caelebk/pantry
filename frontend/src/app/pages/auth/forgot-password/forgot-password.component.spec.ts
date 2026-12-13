import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { ToastService } from '../../../services/toast.service';
import { ForgotPasswordComponent } from './forgot-password.component';

describe('ForgotPasswordComponent', () => {
  let component: ForgotPasswordComponent;
  let mockAuthService: { forgotPassword: ReturnType<typeof vi.fn> };
  let mockToastService: {
    showSuccess: ReturnType<typeof vi.fn>;
    showError: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockAuthService = {
      forgotPassword: vi.fn().mockReturnValue(
        of({
          success: true,
          message: 'If an account with that email exists, a password reset link has been sent.',
        }),
      ),
    };
    mockToastService = { showSuccess: vi.fn(), showError: vi.fn() };

    TestBed.configureTestingModule({
      imports: [ForgotPasswordComponent],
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
                  FORGOT_PASSWORD: {
                    EMAIL_REQUIRED: 'Please enter your email address.',
                    EMAIL_INVALID: 'Please enter a valid email address.',
                    SUCCESS_MESSAGE:
                      'If an account with that email exists, a password reset link has been sent.',
                    ERROR_TITLE: 'Unable to send reset link',
                    ERROR_MESSAGE:
                      'Something went wrong while requesting a password reset. Please try again.',
                  },
                },
              });
          },
        }),
        { provide: AuthService, useValue: mockAuthService },
        { provide: ToastService, useValue: mockToastService },
      ],
    });

    const fixture = TestBed.createComponent(ForgotPasswordComponent);
    component = fixture.componentInstance;
  });

  it('should create forgot password component', () => {
    expect(component).toBeTruthy();
  });

  it('should mark form touched, focus email, and not submit when invalid', async () => {
    const fixture = TestBed.createComponent(ForgotPasswordComponent);
    fixture.detectChanges();
    fixture.componentInstance.onSubmit();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.forgotForm.touched).toBe(true);
    expect(mockAuthService.forgotPassword).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe('email');
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
  });

  it('should submit valid email and display generic confirmation alert', () => {
    component.forgotForm.setValue({ email: '  chef@pantry.app  ' });
    component.onSubmit();

    expect(mockAuthService.forgotPassword).toHaveBeenCalledWith('chef@pantry.app');
    expect(component.submitted()).toBe(true);
    expect(component.successMessage()).toContain('If an account with that email exists');
    expect(component.isSubmitting()).toBe(false);
  });

  it('should display error message when request fails', () => {
    mockAuthService.forgotPassword.mockReturnValue(
      throwError(() => ({ error: { message: 'Too many request attempts.' } })),
    );
    component.forgotForm.setValue({ email: 'chef@pantry.app' });
    component.onSubmit();

    expect(component.submitted()).toBe(false);
    expect(component.errorMessage()).toBe('Too many request attempts.');
    expect(component.isSubmitting()).toBe(false);
    expect(mockToastService.showError).toHaveBeenCalled();
  });

  it('should render back to login link', () => {
    const fixture = TestBed.createComponent(ForgotPasswordComponent);
    fixture.detectChanges();
    const links = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a'),
    );
    expect(links.some((link) => link.getAttribute('href')?.includes('/auth/login'))).toBe(true);
  });
});
