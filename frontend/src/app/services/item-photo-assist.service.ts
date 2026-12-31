import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { ApiResponse } from '@models/http.model';
import {
  AnalyzeItemPhotoRequestDTO,
  ItemPhotoSuggestionDTO,
} from '@models/item-photo-suggestion.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable, throwError } from 'rxjs';
import { catchError, shareReplay } from 'rxjs/operators';
import { AuthService } from '../core/services/auth.service';

@Injectable({
  providedIn: 'root',
})
export class ItemPhotoAssistService {
  private readonly http = inject(HttpClient);
  private readonly authService = inject(AuthService);
  private readonly capabilitiesUrl = '/api/v1/ai/capabilities';
  private readonly analyzeUrl = '/api/v1/ai/analyze-item-photo';

  private capabilitiesCache$?: Observable<AiCapabilitiesDTO>;
  private cacheKitchenId?: string;

  private get activeKitchenId(): string {
    return this.authService.activeKitchen()?.id ?? '';
  }

  getCapabilities(): Observable<AiCapabilitiesDTO> {
    const kitchenId = this.activeKitchenId;
    if (!this.capabilitiesCache$ || this.cacheKitchenId !== kitchenId) {
      this.cacheKitchenId = kitchenId;
      this.capabilitiesCache$ = this.http
        .get<ApiResponse<AiCapabilitiesDTO>>(this.capabilitiesUrl)
        .pipe(
          mapResponseData<AiCapabilitiesDTO>(),
          catchError((err) => {
            if (this.cacheKitchenId === kitchenId) {
              this.capabilitiesCache$ = undefined;
            }
            return throwError(() => err);
          }),
          shareReplay(1),
        );
    }
    return this.capabilitiesCache$;
  }

  invalidateCapabilities(): void {
    this.capabilitiesCache$ = undefined;
    this.cacheKitchenId = undefined;
  }

  analyzePhoto(mediaId: string, providerId?: string): Observable<ItemPhotoSuggestionDTO> {
    const body: AnalyzeItemPhotoRequestDTO = {
      mediaId,
      ...(providerId ? { providerId } : {}),
    };
    return this.http
      .post<ApiResponse<ItemPhotoSuggestionDTO>>(this.analyzeUrl, body)
      .pipe(mapResponseData<ItemPhotoSuggestionDTO>());
  }
}
