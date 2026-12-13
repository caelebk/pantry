import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ImportedRecipeDraftDTO, RecipeImportService } from './recipe-import.service';

describe('RecipeImportService', () => {
  let service: RecipeImportService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), RecipeImportService],
    });
    service = TestBed.inject(RecipeImportService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('posts URL import payload to POST /api/v1/ai/import-recipe and unwraps draft data', async () => {
    const draft: ImportedRecipeDraftDTO = {
      name: 'Garlic Pasta',
      description: 'Quick dinner',
      servings: 4,
      prepTimeMinutes: 10,
      cookTimeMinutes: 15,
      difficulty: 'Easy',
      sourceUrl: 'https://recipes.example.com/garlic-pasta',
      ingredients: [
        {
          rawText: '2 tbsp olive oil',
          quantity: 2,
          unitId: 2,
          unitName: 'tbsp',
          ingredientId: 'ing-1',
          ingredientName: 'Olive Oil',
          matchConfidence: 1,
          suggestedNewIngredientName: null,
        },
      ],
      steps: ['Boil pasta.', 'Toss with garlic oil.'],
      extractionMethod: 'json_ld',
    };

    const promise = firstValueFrom(
      service.importRecipe({ mode: 'url', url: 'https://recipes.example.com/garlic-pasta' }),
    );

    const req = httpMock.expectOne('/api/v1/ai/import-recipe');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      mode: 'url',
      url: 'https://recipes.example.com/garlic-pasta',
    });

    req.flush({ status: 'success', data: draft });

    const result = await promise;
    expect(result).toEqual(draft);
  });

  it('posts photo import payload to POST /api/v1/ai/import-recipe', async () => {
    const draft: ImportedRecipeDraftDTO = {
      name: 'Cookbook Soup',
      description: '',
      servings: 2,
      prepTimeMinutes: 5,
      cookTimeMinutes: 25,
      difficulty: 'Medium',
      photoId: 'media-1',
      ingredients: [],
      steps: ['Simmer gently.'],
      extractionMethod: 'ai_photo',
    };

    const promise = firstValueFrom(
      service.importRecipe({ mode: 'photo', mediaId: 'media-1', providerId: 'prov-1' }),
    );

    const req = httpMock.expectOne('/api/v1/ai/import-recipe');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      mode: 'photo',
      mediaId: 'media-1',
      providerId: 'prov-1',
    });

    req.flush({ status: 'success', data: draft });
    expect(await promise).toEqual(draft);
  });
});
