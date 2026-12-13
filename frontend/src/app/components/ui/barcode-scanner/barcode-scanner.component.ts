import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { AlertComponent } from '../alert/alert.component';
import { FormFieldComponent } from '../form-field/form-field.component';
import { SpinnerComponent } from '../spinner/spinner.component';

interface DetectedBarcodeResult {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<DetectedBarcodeResult[]>;
}

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorInstance;

const BARCODE_PATTERN = /^[A-Za-z0-9-]{4,64}$/;
const SCAN_INTERVAL_MS = 220;
const PREFERRED_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

@Component({
  selector: 'pantry-barcode-scanner',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    TranslocoModule,
    DialogModule,
    InputTextModule,
    AlertComponent,
    FormFieldComponent,
    SpinnerComponent,
  ],
  templateUrl: './barcode-scanner.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarcodeScannerComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);

  readonly visible = model<boolean>(false);
  readonly detected = output<string>();

  readonly manualBarcode = signal<string>('');
  readonly manualError = signal<string>('');
  readonly cameraSupported = signal<boolean>(false);
  readonly cameraStarting = signal<boolean>(false);
  readonly cameraActive = signal<boolean>(false);
  readonly cameraError = signal<string | null>(null);

  private readonly videoPreview = viewChild<ElementRef<HTMLVideoElement>>('videoPreview');
  private readonly activeStream = signal<MediaStream | null>(null);
  private scanTimer: ReturnType<typeof setTimeout> | null = null;
  private detector: BarcodeDetectorInstance | null = null;
  private isDestroyed = false;

  constructor() {
    effect(() => {
      const isOpen = this.visible();
      untracked(() => {
        if (isOpen) {
          this.manualError.set('');
          this.cameraError.set(null);
          void this.startCamera();
        } else {
          this.stopCamera();
        }
      });
    });

    effect(() => {
      const videoEl = this.videoPreview()?.nativeElement;
      const stream = this.activeStream();
      if (videoEl && stream && videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
        if (typeof videoEl.play === 'function') {
          Promise.resolve(videoEl.play()).catch(() => undefined);
        }
      }
    });

    this.destroyRef.onDestroy(() => {
      this.isDestroyed = true;
      this.stopCamera();
    });
  }

  onDialogVisibleChange(nextVisible: boolean): void {
    this.visible.set(nextVisible);
    if (!nextVisible) {
      this.stopCamera();
    }
  }

  onManualInput(value: string): void {
    this.manualBarcode.set(value);
    if (this.manualError()) {
      this.manualError.set('');
    }
  }

  submitManual(): void {
    const trimmed = this.manualBarcode().trim();
    if (!BARCODE_PATTERN.test(trimmed)) {
      this.manualError.set(this.transloco.translate('BARCODE.MANUAL_ERROR'));
      return;
    }
    this.manualError.set('');
    this.emitDetected(trimmed);
  }

  close(): void {
    this.stopCamera();
    this.visible.set(false);
  }

  private emitDetected(code: string): void {
    this.stopCamera();
    this.visible.set(false);
    this.detected.emit(code);
  }

  private async startCamera(): Promise<void> {
    if (this.activeStream() || this.cameraStarting()) {
      return;
    }

    const DetectorCtor = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor })
      .BarcodeDetector;
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const supported = Boolean(
      DetectorCtor && mediaDevices && typeof mediaDevices.getUserMedia === 'function',
    );
    this.cameraSupported.set(supported);

    if (!supported || !DetectorCtor || !mediaDevices) {
      return;
    }

    this.cameraStarting.set(true);
    this.cameraError.set(null);

    try {
      const stream = await mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });

      if (this.isDestroyed || !this.visible()) {
        this.stopMediaStream(stream);
        this.cameraStarting.set(false);
        return;
      }

      try {
        this.detector = new DetectorCtor({ formats: PREFERRED_FORMATS });
      } catch {
        this.detector = new DetectorCtor();
      }

      this.activeStream.set(stream);
      this.cameraStarting.set(false);
      this.cameraActive.set(true);
      this.scheduleNextScan();
    } catch (err: unknown) {
      this.cameraStarting.set(false);
      this.cameraActive.set(false);
      const isDenied =
        err instanceof DOMException &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      this.cameraError.set(
        this.transloco.translate(
          isDenied ? 'BARCODE.CAMERA_PERMISSION_DENIED' : 'BARCODE.CAMERA_UNAVAILABLE',
        ),
      );
    }
  }

  private scheduleNextScan(): void {
    if (this.scanTimer !== null) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (!this.visible() || this.isDestroyed || !this.activeStream() || !this.detector) {
      return;
    }
    this.scanTimer = setTimeout(() => {
      void this.scanFrame();
    }, SCAN_INTERVAL_MS);
  }

  private async scanFrame(): Promise<void> {
    this.scanTimer = null;
    if (!this.visible() || this.isDestroyed || !this.activeStream() || !this.detector) {
      return;
    }

    const videoEl = this.videoPreview()?.nativeElement;
    if (videoEl && videoEl.readyState >= 2) {
      try {
        const results = await this.detector.detect(videoEl);
        const match = results
          .map((item) => (typeof item.rawValue === 'string' ? item.rawValue.trim() : ''))
          .find((code) => BARCODE_PATTERN.test(code));
        if (match) {
          this.emitDetected(match);
          return;
        }
      } catch {
        // Ignore transient frame detection errors while streaming.
      }
    }

    this.scheduleNextScan();
  }

  private stopCamera(): void {
    if (this.scanTimer !== null) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    this.detector = null;

    const stream = this.activeStream();
    if (stream) {
      this.stopMediaStream(stream);
      this.activeStream.set(null);
    }

    const videoEl = this.videoPreview()?.nativeElement;
    if (videoEl && videoEl.srcObject) {
      videoEl.srcObject = null;
    }

    this.cameraStarting.set(false);
    this.cameraActive.set(false);
  }

  private stopMediaStream(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped track errors.
      }
    }
  }
}
