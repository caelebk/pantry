import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { AiCapabilitiesDTO } from '@models/ai.model';
import { DiningReceiptSuggestionDTO, ParseDiningReceiptRequestDTO } from '@models/dining.model';
import { ApiResponse } from '@models/http.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';
import { ItemPhotoAssistService } from './item-photo-assist.service';

@Injectable({
  providedIn: 'root',
})
export class DiningReceiptService {
  private readonly http = inject(HttpClient);
  private readonly itemPhotoAssist = inject(ItemPhotoAssistService);
  private readonly parseUrl = '/api/v1/ai/parse-dining-receipt';

  getCapabilities(): Observable<AiCapabilitiesDTO> {
    return this.itemPhotoAssist.getCapabilities();
  }

  parse(
    request: ParseDiningReceiptRequestDTO,
    abortSignal?: AbortSignal,
  ): Observable<DiningReceiptSuggestionDTO> {
    const request$ = this.http
      .post<ApiResponse<DiningReceiptSuggestionDTO>>(this.parseUrl, request)
      .pipe(mapResponseData<DiningReceiptSuggestionDTO>());

    if (!abortSignal) {
      return request$;
    }

    return new Observable<DiningReceiptSuggestionDTO>((subscriber) => {
      if (abortSignal.aborted) {
        subscriber.error(new DOMException('The operation was aborted.', 'AbortError'));
        return undefined;
      }

      const subscription = request$.subscribe({
        next: (value) => subscriber.next(value),
        error: (err) => subscriber.error(err),
        complete: () => subscriber.complete(),
      });

      const onAbort = (): void => {
        subscription.unsubscribe();
        subscriber.error(new DOMException('The operation was aborted.', 'AbortError'));
      };

      abortSignal.addEventListener('abort', onAbort, { once: true });

      return () => {
        abortSignal.removeEventListener('abort', onAbort);
        subscription.unsubscribe();
      };
    });
  }
}
