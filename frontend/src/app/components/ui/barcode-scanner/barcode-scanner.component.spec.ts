import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { BarcodeScannerComponent } from './barcode-scanner.component';

describe('BarcodeScannerComponent', () => {
  let fixture: ComponentFixture<BarcodeScannerComponent>;
  let component: BarcodeScannerComponent;

  const originalBarcodeDetector = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(async () => {
    delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;

    await TestBed.configureTestingModule({
      imports: [
        BarcodeScannerComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { availableLangs: ['en'], defaultLang: 'en' },
          preloadLangs: true,
        }),
      ],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(BarcodeScannerComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    if (originalBarcodeDetector !== undefined) {
      (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = originalBarcodeDetector;
    } else {
      delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
    }

    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('renders manual barcode input and submit button when BarcodeDetector is unsupported', () => {
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();

    const input = document.body.querySelector('#manual-barcode-input') as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(component.cameraSupported()).toBe(false);
  });

  it('validates manual barcode length/characters before emitting', () => {
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();

    const emitted: string[] = [];
    component.detected.subscribe((code) => emitted.push(code));

    component.manualBarcode.set('12');
    component.submitManual();
    fixture.detectChanges();

    expect(emitted).toEqual([]);
    expect(component.manualError()).toBeTruthy();

    component.manualBarcode.set('  012345678905  ');
    component.submitManual();
    fixture.detectChanges();

    expect(emitted).toEqual(['012345678905']);
    expect(component.visible()).toBe(false);
  });

  it('starts camera preview when BarcodeDetector is supported and stops stream on close', async () => {
    const stopSpy = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopSpy }],
    } as unknown as MediaStream;
    const getUserMediaSpy = vi.fn().mockResolvedValue(fakeStream);

    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: getUserMediaSpy },
      configurable: true,
    });

    class MockBarcodeDetector {
      detect = vi.fn().mockResolvedValue([]);
    }
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = MockBarcodeDetector;

    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(getUserMediaSpy).toHaveBeenCalledWith({
      video: { facingMode: 'environment' },
    });

    component.close();
    fixture.detectChanges();

    expect(stopSpy).toHaveBeenCalled();
    expect(component.visible()).toBe(false);
  });

  it('tears down active camera stream on component destroy', async () => {
    const stopSpy = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopSpy }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) },
      configurable: true,
    });

    class MockBarcodeDetector {
      detect = vi.fn().mockResolvedValue([]);
    }
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = MockBarcodeDetector;

    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();

    fixture.destroy();
    expect(stopSpy).toHaveBeenCalled();
  });

  it('shows accessible error alert when camera permission is denied without blocking manual submit', async () => {
    const err = new DOMException('Permission denied', 'NotAllowedError');
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockRejectedValue(err) },
      configurable: true,
    });

    class MockBarcodeDetector {
      detect = vi.fn().mockResolvedValue([]);
    }
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = MockBarcodeDetector;

    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(component.cameraError()).toBeTruthy();

    const emitted: string[] = [];
    component.detected.subscribe((code) => emitted.push(code));
    component.manualBarcode.set('SKU-4242');
    component.submitManual();
    expect(emitted).toEqual(['SKU-4242']);
  });

  it('detects a barcode from the camera stream, emits it, stops stream, and closes dialog', async () => {
    vi.useFakeTimers();
    const stopSpy = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopSpy }],
    } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) },
      configurable: true,
    });

    const detectSpy = vi.fn().mockResolvedValue([{ rawValue: '  8801234567890  ' }]);
    class MockBarcodeDetector {
      detect = detectSpy;
    }
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = MockBarcodeDetector;

    const emitted: string[] = [];
    component.detected.subscribe((code) => emitted.push(code));

    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    const videoEl = document.body.querySelector('video') as HTMLVideoElement;
    expect(videoEl).not.toBeNull();
    Object.defineProperty(videoEl, 'readyState', { value: 4, configurable: true });

    await vi.advanceTimersByTimeAsync(250);
    await Promise.resolve();

    expect(detectSpy).toHaveBeenCalledWith(videoEl);
    expect(emitted).toEqual(['8801234567890']);
    expect(stopSpy).toHaveBeenCalled();
    expect(component.visible()).toBe(false);
    vi.useRealTimers();
  });
});
