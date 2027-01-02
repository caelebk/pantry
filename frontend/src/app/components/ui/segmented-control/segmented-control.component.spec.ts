import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { SegmentedControlComponent } from './segmented-control.component';

describe('SegmentedControlComponent', () => {
  let fixture: ComponentFixture<SegmentedControlComponent<string>>;

  const radios = (): HTMLButtonElement[] =>
    Array.from(fixture.nativeElement.querySelectorAll('[role="radio"]'));

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SegmentedControlComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(SegmentedControlComponent<string>);
    fixture.componentRef.setInput('options', [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta', icon: 'pi pi-star' },
      { value: 'c', label: 'Gamma' },
    ]);
    fixture.componentRef.setInput('value', 'b');
    fixture.componentRef.setInput('ariaLabel', 'Greek');
    fixture.detectChanges();
  });

  it('should render a radiogroup with aria-checked and a roving tabindex', () => {
    expect(fixture.nativeElement.querySelector('[role="radiogroup"]')).toBeTruthy();
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
  });

  it('should make the first option the tab stop without a selection', () => {
    fixture.componentRef.setInput('value', undefined);
    fixture.detectChanges();
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('should keep targets at least 42px and style selection with primary', () => {
    const group = fixture.nativeElement.querySelector('[role="radiogroup"]') as HTMLElement;
    expect(group.className).toContain('p-0');
    expect(group.className).toContain('ring-1');
    expect(radios()[0].className).toContain('min-h-[42px]');
    expect(radios()[0].className).toContain('whitespace-nowrap');
    expect(radios()[1].className).toContain('text-white');
    expect(radios()[1].className).toContain('font-semibold');
  });

  it('should select on click', () => {
    radios()[2].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('c');
  });

  it('should move selection and focus with arrow keys and wrap around', () => {
    radios()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('c');
    expect(document.activeElement).toBe(radios()[2]);

    radios()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('a');

    radios()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('c');
  });

  it('should not change value when disabled', () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();
    fixture.componentInstance.select('a');
    expect(fixture.componentInstance.value()).toBe('b');
  });

  it('should disable individual options and skip them during keyboard navigation', () => {
    fixture.componentRef.setInput('options', [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta', disabled: true },
      { value: 'c', label: 'Gamma' },
    ]);
    fixture.componentRef.setInput('value', 'a');
    fixture.detectChanges();

    expect(radios()[1].disabled).toBe(true);
    fixture.componentInstance.select('b');
    expect(fixture.componentInstance.value()).toBe('a');

    radios()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('c');
    expect(document.activeElement).toBe(radios()[2]);

    radios()[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.value()).toBe('a');
  });

  it('should keep fallback active button styling when width is 0 and slide the pill when measured', async () => {
    expect(fixture.nativeElement.querySelector('[data-testid="segmented-pill"]')).toBeNull();
    expect(radios()[1].className).toContain('bg-primary-700');
    expect(radios()[1].className).toContain('border-primary-700');

    const rects = [
      { left: 0, width: 72 },
      { left: 74, width: 84 },
      { left: 160, width: 96 },
    ];
    radios().forEach((btn, i) => {
      Object.defineProperty(btn, 'offsetLeft', { configurable: true, value: rects[i].left });
      Object.defineProperty(btn, 'offsetWidth', { configurable: true, value: rects[i].width });
    });

    // Trigger re-measurement via selection change
    radios()[0].click();
    fixture.detectChanges();

    const pill = fixture.nativeElement.querySelector(
      '[data-testid="segmented-pill"]',
    ) as HTMLElement | null;
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('aria-hidden')).toBe('true');
    expect(pill?.className).toContain('pointer-events-none');
    expect(pill?.className).toContain('motion-reduce:transition-none');
    expect(pill?.style.transform).toBe('translate3d(0px, 0, 0)');
    expect(pill?.style.width).toBe('72px');
    expect(radios()[0].className).toContain('relative');
    expect(radios()[0].className).toContain('z-10');
    expect(radios()[0].className).not.toContain('bg-primary-700');

    // Wait a frame so pillAnimated transitions from false -> true after initial measurement
    await new Promise((resolve) => setTimeout(resolve, 25));
    fixture.detectChanges();
    expect(fixture.componentInstance.pillAnimated()).toBe(true);
    expect(pill?.className).toContain('transition-[transform,width]');

    // Select third option and verify pill slides to its coordinates
    radios()[2].click();
    fixture.detectChanges();
    expect(pill?.style.transform).toBe('translate3d(160px, 0, 0)');
    expect(pill?.style.width).toBe('96px');

    // Clearing selection hides the pill
    fixture.componentRef.setInput('value', undefined);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="segmented-pill"]')).toBeNull();
  });
});
