import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { DisclosureComponent, DisclosureVariant } from './disclosure.component';

@Component({
  standalone: true,
  imports: [DisclosureComponent],
  template: `
    <pantry-disclosure
      label="Nutrition facts"
      meta="Optional"
      [(open)]="open"
      [variant]="variant()">
      <p data-testid="disclosure-body">Calories: 240 kcal</p>
    </pantry-disclosure>
  `,
})
class DisclosureHostComponent {
  open = false;
  readonly variant = signal<DisclosureVariant>('ghost');
}

describe('DisclosureComponent', () => {
  let fixture: ComponentFixture<DisclosureHostComponent>;
  let host: DisclosureHostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DisclosureHostComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(DisclosureHostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render trigger with 42px hit target, label, meta, and aria attributes', () => {
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const panel = fixture.nativeElement.querySelector('.pantry-disclosure-panel') as HTMLElement;

    expect(trigger).toBeTruthy();
    expect(trigger.className).toContain('min-h-[42px]');
    expect(trigger.textContent).toContain('Nutrition facts');
    expect(trigger.textContent).toContain('Optional');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.classList.contains('pantry-disclosure-panel--open')).toBe(false);
  });

  it('should toggle aria-expanded, open model, and panel open class on click', () => {
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const panel = fixture.nativeElement.querySelector('.pantry-disclosure-panel') as HTMLElement;
    const chevron = trigger.querySelector('.pantry-disclosure-chevron') as HTMLElement;

    trigger.click();
    fixture.detectChanges();

    expect(host.open).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(panel.classList.contains('pantry-disclosure-panel--open')).toBe(true);
    expect(chevron.classList.contains('rotate-180')).toBe(true);

    trigger.click();
    fixture.detectChanges();

    expect(host.open).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(panel.classList.contains('pantry-disclosure-panel--open')).toBe(false);
    expect(chevron.classList.contains('rotate-180')).toBe(false);
  });
});
