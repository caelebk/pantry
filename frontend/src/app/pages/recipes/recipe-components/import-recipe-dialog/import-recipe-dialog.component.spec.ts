import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { MediaService } from '@services/media.service';
import { ImportedRecipeDraftDTO, RecipeImportService } from '@services/recipe-import.service';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../../public/i18n/en.json';
import { ImportRecipeDialogComponent } from './import-recipe-dialog.component';

const RECIPE_IMPORT_TRANSLATIONS = {
  IMPORT_BUTTON: 'Import recipe',
  IMPORT_BUTTON_SHORT: 'Import',
  DIALOG_TITLE: 'Import recipe',
  MODE_ARIA: 'Recipe import source',
  MODE_URL: 'From URL',
  MODE_PHOTO: 'From photo',
  URL_LABEL: 'Recipe URL',
  URL_PLACEHOLDER: 'https://example.com/recipes/tuscan-chicken',
  URL_HINT:
    'Reads structured recipe metadata when available, or extracts it with your AI endpoint.',
  URL_REQUIRED: 'Enter a recipe URL to import.',
  URL_INVALID: 'Enter a valid http:// or https:// URL.',
  PHOTO_LABEL: 'Cookbook or recipe photo',
  PHOTO_HINT: "Upload or snap a clear photo of a recipe page. Uses your kitchen's vision AI model.",
  PHOTO_REQUIRED: 'Upload or take a photo of the recipe first.',
  IMPORTING_URL: 'Importing recipe...',
  IMPORTING_PHOTO: 'Reading recipe photo...',
  IMPORT_SUBMIT: 'Import draft',
  CANCEL: 'Cancel',
  IMPORT_ERROR: 'Could not import a recipe from this source. Check your input and try again.',
  UNMATCHED_ALERT_TITLE: 'Unmatched ingredients from import',
  UNMATCHED_ALERT_HINT:
    'These ingredients are not in your catalog yet. Quick-create them or pick an existing ingredient below.',
  QUICK_CREATE_ACTION: 'Quick create',
  DISMISS_SUGGESTION: 'Dismiss {{name}}',
  DISMISS_ALL_SUGGESTIONS: 'Dismiss unmatched ingredients notice',
  IMPORTED_BANNER_TITLE: 'Imported recipe draft',
  IMPORTED_BANNER_URL: 'Review the extracted details from {{source}} before saving.',
  IMPORTED_BANNER_PHOTO: 'Review the details extracted from your recipe photo before saving.',
};

describe('ImportRecipeDialogComponent', () => {
  let fixture: ComponentFixture<ImportRecipeDialogComponent>;
  let component: ImportRecipeDialogComponent;
  let mockImportService: { importRecipe: ReturnType<typeof vi.fn> };
  let mockMediaService: {
    uploadPhoto: ReturnType<typeof vi.fn>;
    deletePhoto: ReturnType<typeof vi.fn>;
    getObjectUrl: ReturnType<typeof vi.fn>;
  };
  let mockRouter: { navigate: ReturnType<typeof vi.fn> };

  const sampleDraft: ImportedRecipeDraftDTO = {
    name: 'Tuscan Garlic Pasta',
    description: 'Simple pasta',
    servings: 4,
    prepTimeMinutes: 10,
    cookTimeMinutes: 20,
    difficulty: 'Easy',
    sourceUrl: 'https://recipes.example.com/pasta',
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
    steps: ['Boil pasta.', 'Toss with olive oil.'],
    extractionMethod: 'json_ld',
  };

  beforeEach(async () => {
    mockImportService = {
      importRecipe: vi.fn(() => of(sampleDraft)),
    };
    mockMediaService = {
      uploadPhoto: vi.fn(),
      deletePhoto: vi.fn(() => of(undefined)),
      getObjectUrl: vi.fn(() => of('blob:mock-preview')),
    };
    mockRouter = {
      navigate: vi.fn(() => Promise.resolve(true)),
    };

    await TestBed.configureTestingModule({
      imports: [
        ImportRecipeDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: { ...translations, RECIPE_IMPORT: RECIPE_IMPORT_TRANSLATIONS } },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: RecipeImportService, useValue: mockImportService },
        { provide: MediaService, useValue: mockMediaService },
        { provide: Router, useValue: mockRouter },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ImportRecipeDialogComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.componentRef.setInput('visible', false);
    fixture.detectChanges();
    fixture.destroy();
  });

  const openDialog = () => {
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
  };

  it('validates URL input before calling RecipeImportService', () => {
    openDialog();

    component.submitImport();
    fixture.detectChanges();
    expect(mockImportService.importRecipe).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Enter a recipe URL to import.');

    component.urlInput.set('not-a-url');
    component.submitImport();
    fixture.detectChanges();
    expect(mockImportService.importRecipe).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Enter a valid http:// or https:// URL.');
  });

  it('shows spinner while importing from URL and navigates to /recipes/new with importedDraft state', () => {
    const pending$ = new Subject<ImportedRecipeDraftDTO>();
    mockImportService.importRecipe.mockReturnValue(pending$);

    const visibleSpy = vi.fn();
    component.visibleChange.subscribe(visibleSpy);

    openDialog();
    component.urlInput.set('https://recipes.example.com/pasta');
    component.submitImport();
    fixture.detectChanges();

    expect(component.isImporting()).toBe(true);
    expect(mockImportService.importRecipe).toHaveBeenCalledWith({
      mode: 'url',
      url: 'https://recipes.example.com/pasta',
    });
    expect(document.body.querySelector('pantry-spinner')).not.toBeNull();

    pending$.next(sampleDraft);
    pending$.complete();
    fixture.detectChanges();

    expect(component.isImporting()).toBe(false);
    expect(visibleSpy).toHaveBeenCalledWith(false);
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/recipes/new'], {
      state: { importedDraft: sampleDraft },
    });
  });

  it('switches to From photo mode with pantry-photo-picker and imports uploaded mediaId', () => {
    openDialog();

    const photoRadio = Array.from(document.body.querySelectorAll('[role="radio"]')).find((el) =>
      el.textContent?.includes('From photo'),
    ) as HTMLElement;
    expect(photoRadio).toBeTruthy();
    photoRadio.click();
    fixture.detectChanges();

    expect(component.mode()).toBe('photo');
    expect(document.body.querySelector('pantry-photo-picker')).not.toBeNull();

    // Submitting without photo shows inline error
    component.submitImport();
    fixture.detectChanges();
    expect(mockImportService.importRecipe).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Upload or take a photo of the recipe first.');

    // Simulate photo uploaded
    component.photoId.set('media-77');
    component.photoUrl.set('/api/v1/media/media-77');
    component.submitImport();
    fixture.detectChanges();

    expect(mockImportService.importRecipe).toHaveBeenCalledWith({
      mode: 'photo',
      mediaId: 'media-77',
    });
    expect(mockRouter.navigate).toHaveBeenCalledWith(['/recipes/new'], {
      state: { importedDraft: sampleDraft },
    });
  });

  it('displays server error inside pantry-alert and retains input on failure', () => {
    mockImportService.importRecipe.mockReturnValue(
      throwError(() => ({ error: { message: 'No AI model endpoint is configured.' } })),
    );

    openDialog();
    component.urlInput.set('https://recipes.example.com/no-schema');
    component.submitImport();
    fixture.detectChanges();

    expect(component.isImporting()).toBe(false);
    expect(component.urlInput()).toBe('https://recipes.example.com/no-schema');
    const alert = document.body.querySelector('pantry-alert [role="alert"]');
    expect(alert?.textContent).toContain('No AI model endpoint is configured.');
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });
});
