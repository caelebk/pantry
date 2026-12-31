import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { TooltipComponent, TooltipPosition } from './tooltip.component';

@Component({
  standalone: true,
  imports: [TooltipComponent],
  template: `
    <pantry-tooltip [text]="text" [position]="position" [disabled]="disabled">
      <button type="button" class="btn-icon" aria-label="Edit">
        <i class="pi pi-pencil"></i>
      </button>
    </pantry-tooltip>
  `,
})
class TestHostComponent {
  text = 'Edit recipe';
  position: TooltipPosition = 'top';
  disabled = false;
}

describe('TooltipComponent', () => {
  async function createFixture(
    overrides: Partial<Pick<TestHostComponent, 'text' | 'position' | 'disabled'>> = {},
  ): Promise<ComponentFixture<TestHostComponent>> {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(TestHostComponent);
    Object.assign(fixture.componentInstance, overrides);
    fixture.detectChanges();
    return fixture;
  }

  it('is hidden by default and shows on hover and hides on mouseleave', async () => {
    const fixture = await createFixture();
    const host = fixture.nativeElement.querySelector('pantry-tooltip') as HTMLElement;

    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    host.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();

    const tip = host.querySelector('[role="tooltip"]');
    expect(tip).not.toBeNull();
    expect(tip?.textContent?.trim()).toBe('Edit recipe');

    host.dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('shows on focusin, hides on focusout, and hides on Escape', async () => {
    const fixture = await createFixture();
    const host = fixture.nativeElement.querySelector('pantry-tooltip') as HTMLElement;

    host.dispatchEvent(new FocusEvent('focusin'));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).not.toBeNull();

    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();

    host.dispatchEvent(new FocusEvent('focusin'));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).not.toBeNull();

    host.dispatchEvent(new FocusEvent('focusout'));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
  });

  it('respects position classes and disabled state', async () => {
    const fixture = await createFixture({ position: 'bottom' });
    const host = fixture.nativeElement.querySelector('pantry-tooltip') as HTMLElement;

    host.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')?.className).toContain('top-full');

    fixture.componentInstance.disabled = true;
    fixture.detectChanges();
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
  });
});
