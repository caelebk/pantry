import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Kitchen } from '../models/auth.model';
import { AuthService } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpMock: HttpTestingController;
  let authService: AuthService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    http = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
    authService = TestBed.inject(AuthService);
    authService.setAccessToken('expired-token');
    authService.activeKitchen.set({ id: 'secondary-kitchen' } as Kitchen);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('preserves X-Kitchen-Id and withCredentials on 401 refresh retry', async () => {
    const reqPromise = firstValueFrom(http.get('/api/v1/recipes'));

    const initialReq = httpMock.expectOne('/api/v1/recipes');
    expect(initialReq.request.headers.get('X-Kitchen-Id')).toBe('secondary-kitchen');
    expect(initialReq.request.withCredentials).toBe(true);
    initialReq.flush({ message: 'Expired' }, { status: 401, statusText: 'Unauthorized' });

    const refreshReq = httpMock.expectOne('/api/v1/auth/refresh');
    expect(refreshReq.request.withCredentials).toBe(true);
    refreshReq.flush({
      status: 'success',
      data: { accessToken: 'fresh-token', expiresIn: 900 },
    });

    const retryReq = httpMock.expectOne('/api/v1/recipes');
    expect(retryReq.request.headers.get('Authorization')).toBe('Bearer fresh-token');
    expect(retryReq.request.headers.get('X-Kitchen-Id')).toBe('secondary-kitchen');
    expect(retryReq.request.withCredentials).toBe(true);
    retryReq.flush({ status: 'success', data: [] });

    await reqPromise;
  });

  it('rejects all concurrent 401 subscribers cleanly when refresh fails', async () => {
    const p1 = firstValueFrom(http.get('/api/v1/recipes'));
    const p2 = firstValueFrom(http.get('/api/v1/stores'));

    const r1 = httpMock.expectOne('/api/v1/recipes');
    const r2 = httpMock.expectOne('/api/v1/stores');
    r1.flush({ message: 'Expired' }, { status: 401, statusText: 'Unauthorized' });
    r2.flush({ message: 'Expired' }, { status: 401, statusText: 'Unauthorized' });

    // Only one refresh call is issued (single-flight)
    const refreshReq = httpMock.expectOne('/api/v1/auth/refresh');
    refreshReq.flush({ message: 'Invalid refresh' }, { status: 401, statusText: 'Unauthorized' });

    const [res1, res2] = await Promise.allSettled([p1, p2]);
    expect(res1.status).toBe('rejected');
    expect(res2.status).toBe('rejected');
    expect(authService.getAccessToken()).toBeNull();
    expect(authService.activeKitchen()).toBeNull();
  });
});
