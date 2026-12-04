import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { RouterOutlet, provideRouter } from '@angular/router';
import { provideTransloco } from '@jsverse/transloco';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, vi } from 'vitest';
import { AppComponent } from './app.component';
import { AuthService } from './core/services/auth.service';

describe('AppComponent', () => {
  let component: AppComponent;
  let fixture: ComponentFixture<AppComponent>;
  let reducedMotion: boolean;
  let mediaListeners: Set<EventListener>;

  const mockAuthService = {
    currentUser: signal(null),
    activeKitchen: signal(null),
    userKitchens: signal([]),
    activeKitchenId: signal(null),
    logout: vi.fn(),
  };

  const setReducedMotion = (matches: boolean) => {
    reducedMotion = matches;
    mediaListeners.forEach((listener) => listener({ matches } as unknown as MediaQueryListEvent));
  };

  beforeEach(async () => {
    reducedMotion = false;
    mediaListeners = new Set();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        get matches() {
          return reducedMotion;
        },
        addEventListener: (_type: string, listener: EventListener) => mediaListeners.add(listener),
        removeEventListener: (_type: string, listener: EventListener) =>
          mediaListeners.delete(listener),
      })),
    );
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideNoopAnimations(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTransloco({
          config: { availableLangs: ['en'], defaultLang: 'en' },
        }),
        { provide: AuthService, useValue: mockAuthService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('should create the component', () => {
    expect(component).toBeTruthy();
  });

  it('renders a static atmosphere with no canvas or animated waves', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('canvas')).toBeNull();
    expect(element.querySelector('.ambient-wave')).toBeNull();
    expect(element.querySelector('.shell-atmosphere')).not.toBeNull();
    expect(element.querySelector('.spotlight-glow')).toBeNull();
    expect(element.querySelector('.dot-grid-pattern-overlay')).toBeNull();
  });

  it('paints the shell background without radial or linear gradients', () => {
    const styles = readFileSync(resolve(process.cwd(), 'src/styles.scss'), 'utf8');
    const atmosphereBlocks = styles.match(/\.shell-atmosphere\s*\{[^}]*\}/g) ?? [];
    expect(atmosphereBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of atmosphereBlocks) {
      expect(block).not.toMatch(/(?:radial|linear|conic)-gradient\(/);
    }
  });

  it('puts a skip link before the navigation that focuses the main region', () => {
    const element = fixture.nativeElement as HTMLElement;
    const skip = element.querySelector<HTMLAnchorElement>('a[href="#main"]')!;
    const main = element.querySelector<HTMLElement>('main#main')!;
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(
      skip.compareDocumentPosition(element.querySelector('pantry-sidebar')!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    document.body.appendChild(element);
    skip.click();
    expect(document.activeElement).toBe(main);
    element.remove();
  });

  it('tracks the reduced-motion preference and stops listening on destroy', () => {
    expect(component.reducedMotion()).toBe(false);
    setReducedMotion(true);
    expect(component.reducedMotion()).toBe(true);
    setReducedMotion(false);
    expect(component.reducedMotion()).toBe(false);
    fixture.destroy();
    expect(mediaListeners.size).toBe(0);
  });

  it('returns __init__ when the router outlet is inactive and resolves the route animation key when active', () => {
    expect(component.prepareRoute({ isActivated: false } as unknown as RouterOutlet)).toBe(
      '__init__',
    );
    expect(
      component.prepareRoute({
        isActivated: true,
        activatedRouteData: { animation: 'ShoppingListPage' },
      } as unknown as RouterOutlet),
    ).toBe('ShoppingListPage');
    expect(
      component.prepareRoute({
        isActivated: true,
        activatedRouteData: {},
        activatedRoute: { routeConfig: { path: 'fallback' } },
      } as unknown as RouterOutlet),
    ).toBe('fallback');
  });

  it('computes directional routeTransitionState for drill-down, back, and tab switches', () => {
    component.onRouteActivate({
      isActivated: true,
      activatedRouteData: { animation: 'RecipesPage', depth: 0, tabOrder: 2 },
    } as unknown as RouterOutlet);
    expect(component.routeTransitionState().value).toBe('RecipesPage');

    component.onRouteActivate({
      isActivated: true,
      activatedRouteData: { animation: 'RecipeDetailPage', depth: 1, tabOrder: 2 },
    } as unknown as RouterOutlet);
    expect(component.routeTransitionState()).toEqual({
      value: 'RecipeDetailPage',
      params: { enterX: '16px', enterY: '0px', leaveX: '-10px', leaveY: '0px' },
    });

    component.onRouteActivate({
      isActivated: true,
      activatedRouteData: { animation: 'RecipesPage', depth: 0, tabOrder: 2 },
    } as unknown as RouterOutlet);
    expect(component.routeTransitionState()).toEqual({
      value: 'RecipesPage',
      params: { enterX: '-16px', enterY: '0px', leaveX: '10px', leaveY: '0px' },
    });

    component.onRouteActivate({
      isActivated: true,
      activatedRouteData: { animation: 'ShoppingListPage', depth: 0, tabOrder: 3 },
    } as unknown as RouterOutlet);
    expect(component.routeTransitionState()).toEqual({
      value: 'ShoppingListPage',
      params: { enterX: '0px', enterY: '8px', leaveX: '0px', leaveY: '-4px' },
    });
  });
});
