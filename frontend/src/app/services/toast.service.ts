import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { BehaviorSubject, Observable } from 'rxjs';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  type: ToastType;
  title?: string;
  message: string;
  duration?: number;
  action?: ToastAction;
}

const DEFAULT_TOAST_DURATIONS_MS: Record<ToastType, number> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 0, // Persistent until dismissed (DESIGN.md → Notifications)
};
const ACTION_TOAST_MIN_DURATION_MS = 5000;

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  private readonly transloco = inject(TranslocoService);
  private readonly toasts$ = new BehaviorSubject<Toast[]>([]);

  getToasts(): Observable<Toast[]> {
    return this.toasts$.asObservable();
  }

  show(toast: Omit<Toast, 'id'>): void {
    const id = Math.random().toString(36).substring(2, 9);
    const defaultDuration = DEFAULT_TOAST_DURATIONS_MS[toast.type];
    const resolvedDuration =
      toast.duration ??
      (toast.action && defaultDuration > 0
        ? Math.max(defaultDuration, ACTION_TOAST_MIN_DURATION_MS)
        : defaultDuration);

    const newToast: Toast = {
      id,
      ...toast,
      duration: resolvedDuration,
    };

    this.toasts$.next([...this.toasts$.value, newToast]);

    if (newToast.duration && newToast.duration > 0) {
      setTimeout(() => {
        this.remove(id);
      }, newToast.duration);
    }
  }

  private t(key: 'success' | 'error' | 'warning' | 'info'): string {
    return this.transloco.translate(`common.${key}`);
  }

  showSuccess(message: string, title?: string): void {
    this.show({ type: 'success', title: title ?? this.t('success'), message });
  }

  showError(message: string, title?: string): void {
    this.show({ type: 'error', title: title ?? this.t('error'), message });
  }

  showWarning(message: string, title?: string): void {
    this.show({ type: 'warning', title: title ?? this.t('warning'), message });
  }

  showInfo(message: string, title?: string): void {
    this.show({ type: 'info', title: title ?? this.t('info'), message });
  }

  remove(id: string): void {
    this.toasts$.next(this.toasts$.value.filter((t) => t.id !== id));
  }
}
