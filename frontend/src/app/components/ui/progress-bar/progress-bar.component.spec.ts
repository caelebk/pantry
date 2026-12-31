import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ProgressBarComponent } from './progress-bar.component';

describe('ProgressBarComponent', () => {
  let fixture: ComponentFixture<ProgressBarComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProgressBarComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(ProgressBarComponent);
  });

  it('clamps values below 0 to 0 and above 100 to 100', () => {
    fixture.componentRef.setInput('value', -10);
    fixture.detectChanges();

    const track = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    const fill = track.firstElementChild as HTMLElement;
    expect(track.getAttribute('aria-valuenow')).toBe('0');
    expect(fill.style.width).toBe('0%');

    fixture.componentRef.setInput('value', 150);
    fixture.detectChanges();
    expect(track.getAttribute('aria-valuenow')).toBe('100');
    expect(fill.style.width).toBe('100%');
  });

  it('applies the matching variant color class', () => {
    const cases = [
      ['primary', 'bg-primary-700'],
      ['fresh', 'bg-emerald-600'],
      ['expiring', 'bg-amber-500'],
      ['expired', 'bg-rose-600'],
    ] as const;

    for (const [variant, expectedClass] of cases) {
      fixture.componentRef.setInput('variant', variant);
      fixture.detectChanges();
      const fill = fixture.nativeElement.querySelector('[role="progressbar"] > div') as HTMLElement;
      expect(fill.className).toContain(expectedClass);
    }
  });

  it('applies the matching size class', () => {
    const cases = [
      ['sm', 'h-1.5'],
      ['md', 'h-2'],
      ['lg', 'h-2.5'],
    ] as const;

    for (const [size, expectedClass] of cases) {
      fixture.componentRef.setInput('size', size);
      fixture.detectChanges();
      const track = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
      expect(track.className).toContain(expectedClass);
    }
  });

  it('sets ARIA attributes and respects reduced motion', () => {
    fixture.componentRef.setInput('value', 42);
    fixture.componentRef.setInput('ariaLabel', 'Stock level');
    fixture.detectChanges();

    const track = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    const fill = track.firstElementChild as HTMLElement;
    expect(track.getAttribute('aria-valuemin')).toBe('0');
    expect(track.getAttribute('aria-valuemax')).toBe('100');
    expect(track.getAttribute('aria-valuenow')).toBe('42');
    expect(track.getAttribute('aria-label')).toBe('Stock level');
    expect(fill.className).toContain('motion-reduce:transition-none');
  });
});
