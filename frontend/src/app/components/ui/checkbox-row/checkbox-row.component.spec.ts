import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { CheckboxRowComponent, CheckboxRowVariant } from './checkbox-row.component';

@Component({
  standalone: true,
  imports: [CheckboxRowComponent],
  template: `
    <pantry-checkbox-row
      [(checked)]="checked"
      [label]="label()"
      [hint]="hint()"
      [variant]="variant()"
      [disabled]="disabled()"
      inputId="in-stock-check" />
  `,
})
class CheckboxRowHostComponent {
  checked = false;
  readonly label = signal('In stock only');
  readonly hint = signal('Hide depleted items');
  readonly variant = signal<CheckboxRowVariant>('default');
  readonly disabled = signal(false);
}

describe('CheckboxRowComponent', () => {
  let fixture: ComponentFixture<CheckboxRowHostComponent>;
  let host: CheckboxRowHostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CheckboxRowHostComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(CheckboxRowHostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render a 42px hit area with label and hint', () => {
    const labelEl = fixture.nativeElement.querySelector('label') as HTMLLabelElement;
    expect(labelEl).toBeTruthy();
    expect(labelEl.className).toContain('min-h-[42px]');
    expect(labelEl.getAttribute('for')).toBe('in-stock-check');
    expect(labelEl.textContent).toContain('In stock only');
    expect(labelEl.textContent).toContain('Hide depleted items');
  });

  it('should apply checkbox-in-cart class when variant is in-cart', () => {
    const checkbox = fixture.nativeElement.querySelector('p-checkbox') as HTMLElement;
    expect(checkbox.classList.contains('checkbox-in-cart')).toBe(false);

    host.variant.set('in-cart');
    fixture.detectChanges();

    expect(checkbox.classList.contains('checkbox-in-cart')).toBe(true);
  });

  it('should toggle checked model when the native checkbox changes', () => {
    const input = fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(host.checked).toBe(false);

    input.click();
    fixture.detectChanges();

    expect(host.checked).toBe(true);
  });
});
