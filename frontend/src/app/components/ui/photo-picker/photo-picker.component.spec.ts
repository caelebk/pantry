import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { MediaService } from '../../../services/media.service';
import { ConfirmDialogService } from '../confirm-dialog/confirm-dialog.service';
import { AuthImageComponent } from './auth-image.component';
import { PhotoPickerComponent } from './photo-picker.component';

describe('AuthImageComponent', () => {
  let mockMediaService: {
    getObjectUrl: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    mockMediaService = {
      getObjectUrl: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [
        AuthImageComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [{ provide: MediaService, useValue: mockMediaService }],
    }).compileComponents();
  });

  it('renders fallback placeholder when src is empty', () => {
    const fixture = TestBed.createComponent(AuthImageComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('i.pi-image')).not.toBeNull();
    expect(mockMediaService.getObjectUrl).not.toHaveBeenCalled();
  });

  it('shows spinner while loading and renders authenticated blob URL image on success', () => {
    const pending$ = new Subject<string>();
    mockMediaService.getObjectUrl.mockReturnValue(pending$);

    const fixture = TestBed.createComponent(AuthImageComponent);
    fixture.componentRef.setInput('src', '/api/v1/media/abc');
    fixture.componentRef.setInput('alt', 'Pasta dish');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('pantry-spinner')).not.toBeNull();

    pending$.next('blob:http://localhost/photo-abc');
    pending$.complete();
    fixture.detectChanges();

    expect(el.querySelector('pantry-spinner')).toBeNull();
    const img = el.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe('blob:http://localhost/photo-abc');
    expect(img.getAttribute('alt')).toBe('Pasta dish');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
  });

  it('shows fallback placeholder when authenticated fetch errors', () => {
    mockMediaService.getObjectUrl.mockReturnValue(throwError(() => new Error('404')));

    const fixture = TestBed.createComponent(AuthImageComponent);
    fixture.componentRef.setInput('src', '/api/v1/media/missing');
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('i.pi-image')).not.toBeNull();
  });
});

describe('PhotoPickerComponent', () => {
  let fixture: ComponentFixture<PhotoPickerComponent>;
  let component: PhotoPickerComponent;
  let mockMediaService: {
    uploadPhoto: ReturnType<typeof vi.fn>;
    deletePhoto: ReturnType<typeof vi.fn>;
    getObjectUrl: ReturnType<typeof vi.fn>;
  };

  let mockConfirmDialog: {
    confirm: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    mockMediaService = {
      uploadPhoto: vi.fn(),
      deletePhoto: vi.fn(() => of(undefined)),
      getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)),
    };
    mockConfirmDialog = {
      confirm: vi.fn(() => Promise.resolve(true)),
    };

    await TestBed.configureTestingModule({
      imports: [
        PhotoPickerComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: MediaService, useValue: mockMediaService },
        { provide: ConfirmDialogService, useValue: mockConfirmDialog },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PhotoPickerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('renders file input with accepted image MIME types and mobile camera capture input', () => {
    const el = fixture.nativeElement as HTMLElement;
    const inputs = Array.from(el.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
    expect(inputs.length).toBe(2);
    expect(inputs[0].accept).toBe('image/jpeg,image/png,image/webp');
    expect(inputs[1].accept).toBe('image/jpeg,image/png,image/webp');
    expect(inputs[1].getAttribute('capture')).toBe('environment');
  });

  it('rejects unsupported file types with an accessible alert without uploading', () => {
    const badFile = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' });
    const fileInput = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [badFile], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(mockMediaService.uploadPhoto).not.toHaveBeenCalled();
    const alert = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
    expect(alert).not.toBeNull();
  });

  it('shows spinner during upload, updates preview, and emits photoChange on success', () => {
    const upload$ = new Subject<{
      id: string;
      url: string;
      mimeType: string;
      byteSize: number;
      createdAt: string;
    }>();
    mockMediaService.uploadPhoto.mockReturnValue(upload$);

    const emitted: { photoId: string | null; photoUrl: string | null }[] = [];
    component.photoChange.subscribe((val) => emitted.push(val));

    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'dish.jpg', {
      type: 'image/jpeg',
    });
    const fileInput = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [validFile], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    expect(component.uploading()).toBe(true);
    expect(fixture.nativeElement.querySelector('pantry-spinner')).not.toBeNull();

    upload$.next({
      id: 'media-123',
      url: '/api/v1/media/media-123',
      mimeType: 'image/jpeg',
      byteSize: 3,
      createdAt: '2026-12-12T00:00:00.000Z',
    });
    upload$.complete();
    fixture.detectChanges();

    expect(component.uploading()).toBe(false);
    expect(component.photoId()).toBe('media-123');
    expect(component.photoUrl()).toBe('/api/v1/media/media-123');
    expect(emitted).toEqual([{ photoId: 'media-123', photoUrl: '/api/v1/media/media-123' }]);
    expect(fixture.nativeElement.querySelector('pantry-auth-image img')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('button.btn-danger')).not.toBeNull();
  });

  it('confirms before removing photo and deletes newly uploaded unlinked asset when accepted', async () => {
    mockMediaService.uploadPhoto.mockReturnValue(
      of({
        id: 'media-new',
        url: '/api/v1/media/media-new',
        mimeType: 'image/jpeg',
        byteSize: 3,
        createdAt: '2026-12-12T00:00:00.000Z',
      }),
    );

    const validFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'dish.jpg', {
      type: 'image/jpeg',
    });
    const fileInput = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { value: [validFile], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    mockConfirmDialog.confirm.mockResolvedValueOnce(false);
    const removeBtn = fixture.nativeElement.querySelector('button.btn-danger') as HTMLButtonElement;
    removeBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.photoId()).toBe('media-new');
    expect(mockMediaService.deletePhoto).not.toHaveBeenCalled();

    mockConfirmDialog.confirm.mockResolvedValueOnce(true);
    removeBtn.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.photoId()).toBeNull();
    expect(component.photoUrl()).toBeNull();
    expect(mockMediaService.deletePhoto).toHaveBeenCalledWith('media-new');
  });

  it('opens the image lightbox when clicking the photo preview', () => {
    component.photoUrl.set('/api/v1/media/media-1');
    fixture.detectChanges();

    const previewButton = fixture.nativeElement.querySelector(
      'button.cursor-zoom-in',
    ) as HTMLButtonElement;
    expect(previewButton).not.toBeNull();
    previewButton.click();
    fixture.detectChanges();

    expect(component.lightboxVisible()).toBe(true);
  });
});
