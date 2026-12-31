import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { QuantityStepperComponent } from './quantity-stepper.component';

describe('QuantityStepperComponent', () => {
  let fixture: ComponentFixture<QuantityStepperComponent>;
  let component: QuantityStepperComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QuantityStepperComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(QuantityStepperComponent);
    component = fixture.componentInstance;
  });

  function getButtons(): { dec: HTMLButtonElement; inc: HTMLButtonElement } {
    const buttons = fixture.nativeElement.querySelectorAll(
      'button',
    ) as NodeListOf<HTMLButtonElement>;
    return { dec: buttons[0], inc: buttons[1] };
  }

  it('increments and decrements using step without floating-point drift', () => {
    fixture.componentRef.setInput('value', 0.1);
    fixture.componentRef.setInput('step', 0.2);
    fixture.detectChanges();

    const { dec, inc } = getButtons();
    inc.click();
    fixture.detectChanges();
    expect(component.value()).toBe(0.3);

    dec.click();
    fixture.detectChanges();
    expect(component.value()).toBe(0.1);
  });

  it('clamps at min and max and disables boundary buttons', () => {
    fixture.componentRef.setInput('min', 0);
    fixture.componentRef.setInput('max', 2);
    fixture.componentRef.setInput('value', 0);
    fixture.detectChanges();

    const { dec, inc } = getButtons();
    expect(dec.disabled).toBe(true);
    expect(inc.disabled).toBe(false);

    fixture.componentRef.setInput('value', 2);
    fixture.detectChanges();
    expect(dec.disabled).toBe(false);
    expect(inc.disabled).toBe(true);

    component.stepBy(1);
    expect(component.value()).toBe(2);

    fixture.componentRef.setInput('value', 0);
    component.stepBy(-1);
    expect(component.value()).toBe(0);
  });

  it('renders the unit when provided', () => {
    fixture.componentRef.setInput('value', 500);
    fixture.componentRef.setInput('unit', 'g');
    fixture.detectChanges();

    const text = (fixture.nativeElement.querySelector('span') as HTMLElement).textContent ?? '';
    expect(text).toContain('500');
    expect(text).toContain('g');
  });

  it('disables both buttons when disabled is true', () => {
    fixture.componentRef.setInput('value', 5);
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();

    const { dec, inc } = getButtons();
    expect(dec.disabled).toBe(true);
    expect(inc.disabled).toBe(true);

    component.stepBy(1);
    expect(component.value()).toBe(5);
  });
});
