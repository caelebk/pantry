import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from './auth.service';

@Component({ standalone: true, template: '' })
class DummyLoginComponent {}

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        AuthService,
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'auth/login', component: DummyLoginComponent }]),
      ],
    });

    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should initialize with null access token and unauthenticated status', () => {
    expect(service.getAccessToken()).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
  });

  it('should store access token in memory when setAccessToken is called', () => {
    service.setAccessToken('test-access-token-123');
    expect(service.getAccessToken()).toBe('test-access-token-123');
  });

  it('should perform signup and update user signal state', () => {
    const mockSignupResponse = {
      status: 'success',
      data: {
        user: { id: 'usr_1', email: 'test@pantry.app', fullName: 'Test Chef', globalRole: 'user' },
        accessToken: 'signed-access-token',
        expiresIn: 900,
      },
    };

    service
      .signup({ email: 'test@pantry.app', password: 'Password123!', fullName: 'Test Chef' })
      .subscribe((res) => {
        expect(res.accessToken).toBe('signed-access-token');
        expect(service.currentUser()?.email).toBe('test@pantry.app');
      });

    const req = httpMock.expectOne('/api/v1/auth/signup');
    expect(req.request.method).toBe('POST');
    req.flush(mockSignupResponse);

    const profileReq = httpMock.expectOne('/api/v1/me/profile');
    profileReq.flush({
      status: 'success',
      data: {
        user: mockSignupResponse.data.user,
        memberships: [
          { id: 'ktc_1', name: 'Personal Kitchen', role: 'owner', createdAt: '', updatedAt: '' },
        ],
      },
    });
  });

  it('should clear auth state on logout', () => {
    service.setAccessToken('token-123');
    service.logout().subscribe();

    const req = httpMock.expectOne('/api/v1/auth/logout');
    expect(req.request.method).toBe('POST');
    req.flush({});

    expect(service.getAccessToken()).toBeNull();
    expect(service.currentUser()).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
  });

  it('should set active kitchen, update localStorage, and navigate to home page', () => {
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate');
    const mockKitchen = {
      id: 'ktc_99',
      name: 'Bistro Haven',
      role: 'owner',
      createdAt: '',
      updatedAt: '',
    };

    service.setActiveKitchen(mockKitchen);

    expect(service.activeKitchen()).toEqual(mockKitchen);
    expect(localStorage.getItem('activeKitchenId')).toBe('ktc_99');
    expect(navigateSpy).toHaveBeenCalledWith(['/home']);
  });

  it('should post forgotPassword request and unwrap response data', () => {
    let response: { success: boolean; message: string } | undefined;
    service.forgotPassword('chef@pantry.app').subscribe((res) => {
      response = res;
    });

    const req = httpMock.expectOne('/api/v1/auth/forgot-password');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'chef@pantry.app' });
    req.flush({
      status: 'success',
      data: {
        success: true,
        message: 'If an account with that email exists, a password reset link has been sent.',
      },
    });

    expect(response).toEqual({
      success: true,
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  });

  it('should post resetPassword request and unwrap response data', () => {
    let response: { success: boolean; message: string } | undefined;
    service.resetPassword('reset-tok-123', 'NewStrongPassword123!').subscribe((res) => {
      response = res;
    });

    const req = httpMock.expectOne('/api/v1/auth/reset-password');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      token: 'reset-tok-123',
      newPassword: 'NewStrongPassword123!',
    });
    req.flush({
      status: 'success',
      data: {
        success: true,
        message: 'Password reset successfully.',
      },
    });

    expect(response).toEqual({
      success: true,
      message: 'Password reset successfully.',
    });
  });
});
