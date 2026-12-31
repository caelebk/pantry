import {
  HttpErrorResponse,
  HttpHandlerFn,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';

const AUTH_BYPASS_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/signup'];

export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
) => {
  const authService = inject(AuthService);
  const token = authService.getAccessToken();
  const activeKitchen = authService.activeKitchen();

  let reqHeaders = req.headers;
  if (token && !reqHeaders.has('Authorization')) {
    reqHeaders = reqHeaders.set('Authorization', `Bearer ${token}`);
  }
  // Preserve explicit per-request X-Kitchen-Id (e.g. offline queue replay for a specific kitchen)
  if (activeKitchen && !reqHeaders.has('X-Kitchen-Id')) {
    reqHeaders = reqHeaders.set('X-Kitchen-Id', activeKitchen.id);
  }

  const authReq = req.clone({
    headers: reqHeaders,
    withCredentials: true,
  });

  return next(authReq).pipe(
    catchError((error) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !AUTH_BYPASS_PATHS.some((path) => req.url.includes(path))
      ) {
        return handle401Error(authReq, next, authService);
      }
      return throwError(() => error);
    }),
  );
};

function handle401Error(
  authReq: HttpRequest<unknown>,
  next: HttpHandlerFn,
  authService: AuthService,
) {
  return authService.refreshSessionShared().pipe(
    switchMap((refreshRes) => {
      // Clone authReq (not raw req) so X-Kitchen-Id and withCredentials are preserved
      const retryReq = authReq.clone({
        setHeaders: {
          Authorization: `Bearer ${refreshRes.accessToken}`,
        },
        withCredentials: true,
      });
      return next(retryReq);
    }),
  );
}
