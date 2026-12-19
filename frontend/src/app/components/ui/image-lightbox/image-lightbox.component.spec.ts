import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaService } from '../../../services/media.service';
import { ImageLightboxComponent } from './image-lightbox.component';

describe('ImageLightboxComponent', () => {
  let mockMediaService: { getObjectUrl: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    mockMediaService = {
      getObjectUrl: vi.fn((url: string) => of(`blob:mock:${url}`)),
    };

    await TestBed.configureTestingModule({
      imports: [ImageLightboxComponent],
      providers: [provideNoopAnimations(), { provide: MediaService, useValue: mockMediaService }],
    }).compileComponents();
  });

  it('does not render image content when closed', () => {
    const fixture = TestBed.createComponent(ImageLightboxComponent);
    fixture.componentRef.setInput('src', '/api/v1/media/photo-1');
    fixture.componentRef.setInput('title', 'Fresh Basil');
    fixture.detectChanges();

    expect(document.body.querySelector('pantry-auth-image img')).toBeNull();
  });

  it('renders full object-contain image and caption when open', () => {
    const fixture = TestBed.createComponent(ImageLightboxComponent);
    fixture.componentRef.setInput('src', '/api/v1/media/photo-1');
    fixture.componentRef.setInput('title', 'Fresh Basil');
    fixture.componentRef.setInput('caption', 'Fridge · 1 bunch');
    fixture.componentInstance.visible.set(true);
    fixture.detectChanges();

    const img = document.body.querySelector('pantry-auth-image img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('blob:mock:/api/v1/media/photo-1');
    expect(img?.className).toContain('object-contain');
    expect(document.body.textContent).toContain('Fridge · 1 bunch');

    fixture.destroy();
  });

  it('restores focus to returnFocusTo element on hide', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open photo';
    document.body.appendChild(opener);
    const focusSpy = vi.spyOn(opener, 'focus');

    const fixture = TestBed.createComponent(ImageLightboxComponent);
    fixture.componentRef.setInput('src', '/api/v1/media/photo-1');
    fixture.componentRef.setInput('returnFocusTo', opener);
    fixture.componentInstance.visible.set(true);
    fixture.detectChanges();

    fixture.componentInstance.onDialogHide();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(focusSpy).toHaveBeenCalled();

    opener.remove();
    fixture.destroy();
  });
});
