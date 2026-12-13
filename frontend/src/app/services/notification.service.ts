import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import {
  DigestPreview,
  NotificationPreferences,
  SendTestDigestResponse,
  UpdateNotificationPreferencesRequest,
} from '@models/notification.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/v1/notifications';

  getPreferences(): Observable<NotificationPreferences> {
    return this.http
      .get<ApiResponse<NotificationPreferences>>(`${this.apiUrl}/preferences`)
      .pipe(mapResponseData<NotificationPreferences>());
  }

  updatePreferences(
    payload: UpdateNotificationPreferencesRequest,
  ): Observable<NotificationPreferences> {
    return this.http
      .put<ApiResponse<NotificationPreferences>>(`${this.apiUrl}/preferences`, payload)
      .pipe(mapResponseData<NotificationPreferences>());
  }

  getDigestPreview(): Observable<DigestPreview> {
    return this.http
      .get<ApiResponse<DigestPreview>>(`${this.apiUrl}/digest-preview`)
      .pipe(mapResponseData<DigestPreview>());
  }

  sendTestDigest(): Observable<SendTestDigestResponse> {
    return this.http
      .post<ApiResponse<SendTestDigestResponse>>(`${this.apiUrl}/send-test-digest`, {})
      .pipe(mapResponseData<SendTestDigestResponse>());
  }
}
