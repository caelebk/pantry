import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { ConfirmDialogService } from '@ui';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { KitchenCreateDialogComponent } from '../../components/kitchen-create-dialog/kitchen-create-dialog.component';
import { AuthService } from '../../core/services/auth.service';
import { PALETTE_STORAGE_KEY, ThemeService } from '../../core/services/theme.service';
import { ToastService } from '../../services/toast.service';
import { ProfileComponent } from './profile.component';

describe('Profile kitchen actions', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { navigate: vi.fn() } },
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTransloco({ config: { availableLangs: ['en'], defaultLang: 'en' } }),
      ],
    });
    vi.spyOn(TestBed.inject(AuthService), 'getActiveSessions').mockReturnValue(of([]));
    TestBed.inject(AuthService).userKitchens.set([
      { id: 'first', name: 'Shared kitchen', role: 'editor', isPrimary: false, memberCount: 2 },
      { id: 'second', name: 'Personal kitchen', role: 'owner', isPrimary: true, memberCount: 1 },
    ]);
  });
  it('uses the shared creation dialog from the accessible Profile trigger', () => {
    const fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-create-kitchen]',
    );
    expect(button).not.toBeNull();
    button?.click();
    fixture.detectChanges();
    const dialog = fixture.debugElement.query(By.directive(KitchenCreateDialogComponent))
      .componentInstance as KitchenCreateDialogComponent;
    expect(dialog.visible()).toBe(true);
  });
  it('selects memberships with native buttons and keeps Manage a separate action', () => {
    const fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      '[data-select-kitchen]',
    );
    expect(buttons).toHaveLength(2);
    buttons[0].click();
    fixture.detectChanges();
    expect(TestBed.inject(AuthService).activeKitchen()?.id).toBe('first');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[0].querySelector('button')).toBeNull();
  });
  it('uses flex column gap spacing between stacked cards so custom elements do not collapse', () => {
    const fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const cards = Array.from(root.querySelectorAll('pantry-card'));
    expect(cards.length).toBeGreaterThanOrEqual(4);

    // The left column wraps Personal Info, Change Password, and Active Sessions cards.
    const leftColumn = cards[0].parentElement;
    expect(leftColumn?.classList.contains('flex')).toBe(true);
    expect(leftColumn?.classList.contains('flex-col')).toBe(true);
    expect(leftColumn?.classList.contains('gap-6')).toBe(true);
    expect(leftColumn?.classList.contains('space-y-6')).toBe(false);
  });
  describe('Log Out Other Devices', () => {
    function setup(accept = true) {
      const fixture = TestBed.createComponent(ProfileComponent);
      fixture.detectChanges();
      const component = fixture.componentInstance;
      const confirmSpy = vi
        .spyOn(TestBed.inject(ConfirmDialogService), 'confirm')
        .mockResolvedValue(accept);
      const errorSpy = vi.spyOn(TestBed.inject(ToastService), 'showError');
      return { component, confirmSpy, errorSpy };
    }

    it('asks for a destructive confirmation and does not revoke until accepted', async () => {
      const { component, confirmSpy } = setup(false);
      const revoke = vi.spyOn(TestBed.inject(AuthService), 'revokeAllSessions');
      component.onRevokeAllSessions();
      await Promise.resolve();
      expect(confirmSpy).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }));
      expect(revoke).not.toHaveBeenCalled();
    });

    it('does not reload sessions on success (auth is cleared)', async () => {
      const { component } = setup();
      const auth = TestBed.inject(AuthService);
      vi.spyOn(auth, 'revokeAllSessions').mockReturnValue(of(undefined));
      const load = vi.spyOn(component, 'loadSessions');
      component.onRevokeAllSessions();
      await Promise.resolve();
      expect(load).not.toHaveBeenCalled();
    });

    it('shows an error toast on failure', async () => {
      const { component, errorSpy } = setup();
      vi.spyOn(TestBed.inject(AuthService), 'revokeAllSessions').mockReturnValue(
        throwError(() => ({ error: {} })),
      );
      component.onRevokeAllSessions();
      await Promise.resolve();
      await Promise.resolve();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe('Color palette selector', () => {
    beforeEach(() => {
      localStorage.removeItem(PALETTE_STORAGE_KEY);
      delete document.documentElement.dataset['palette'];
    });

    it('renders all 4 palettes with ember selected by default', () => {
      const fixture = TestBed.createComponent(ProfileComponent);
      fixture.detectChanges();
      const radios = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
        '[data-palette-option]',
      );
      expect(radios).toHaveLength(4);
      expect(radios[0].getAttribute('data-palette-option')).toBe('ember');
      expect(radios[0].getAttribute('aria-checked')).toBe('true');
    });

    it('previews a palette immediately on click and persists it when saving profile', () => {
      const auth = TestBed.inject(AuthService);
      const theme = TestBed.inject(ThemeService);
      auth.currentUser.set({
        id: 'u1',
        email: 'chef@pantry.app',
        fullName: 'Chef',
        globalRole: 'user',
        themePreference: 'system',
        colorPalette: 'ember',
      });
      const updateSpy = vi.spyOn(auth, 'updateProfile').mockReturnValue(
        of({
          id: 'u1',
          email: 'chef@pantry.app',
          fullName: 'Chef',
          globalRole: 'user',
          themePreference: 'system',
          colorPalette: 'ocean',
        }),
      );

      const fixture = TestBed.createComponent(ProfileComponent);
      fixture.detectChanges();

      const oceanBtn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        '[data-palette-option="ocean"]',
      );
      expect(oceanBtn).not.toBeNull();
      oceanBtn?.click();
      fixture.detectChanges();

      expect(oceanBtn?.getAttribute('aria-checked')).toBe('true');
      expect(theme.colorPalette()).toBe('ocean');
      expect(document.documentElement.dataset['palette']).toBe('ocean');

      fixture.componentInstance.onSaveProfile();
      expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ colorPalette: 'ocean' }));
      expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe('ocean');
    });

    it('restores the saved palette if destroyed before saving a previewed change', () => {
      const auth = TestBed.inject(AuthService);
      const theme = TestBed.inject(ThemeService);
      auth.currentUser.set({
        id: 'u1',
        email: 'chef@pantry.app',
        fullName: 'Chef',
        globalRole: 'user',
        themePreference: 'system',
        colorPalette: 'ember',
      });

      const fixture = TestBed.createComponent(ProfileComponent);
      fixture.detectChanges();

      const sageBtn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        '[data-palette-option="sage"]',
      );
      sageBtn?.click();
      fixture.detectChanges();
      expect(theme.colorPalette()).toBe('sage');

      fixture.destroy();
      expect(theme.colorPalette()).toBe('ember');
      expect(document.documentElement.dataset['palette']).toBe('ember');
    });
  });

  it('mounts the digest notification preferences card in the profile layout', () => {
    const fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    const card = (fixture.nativeElement as HTMLElement).querySelector(
      'pantry-notification-preferences-card',
    );
    expect(card).not.toBeNull();
  });
});
