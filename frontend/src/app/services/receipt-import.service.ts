import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ApiResponse } from '@models/http.model';
import { mapResponseData } from '@utility/httpUtility/HttpResponse.operator';
import { Observable } from 'rxjs';

export interface ParseReceiptRequest {
  mediaId?: string;
  imageBase64?: string;
  mimeType?: string;
  providerId?: string;
}

export interface ReceiptImportCandidate {
  rawName: string;
  quantity: number;
  unitId: number | null;
  unitName: string | null;
  unitShortName?: string | null;
  ingredientId: string | null;
  ingredientName: string | null;
  ingredientGroupName?: string | null;
  matchConfidence: number;
  locationId: number | null;
  locationName: string | null;
  suggestedExpirationDate: string | null;
  shelfLifeDays: number | null;
}

export interface ParseReceiptResponse {
  candidates: ReceiptImportCandidate[];
  providerId: string;
  providerName: string;
  modelId: string;
}

@Injectable({
  providedIn: 'root',
})
export class ReceiptImportService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/v1/ai/parse-receipt';

  parseReceipt(request: ParseReceiptRequest): Observable<ParseReceiptResponse> {
    return this.http
      .post<ApiResponse<ParseReceiptResponse>>(this.apiUrl, request)
      .pipe(mapResponseData<ParseReceiptResponse>());
  }
}
