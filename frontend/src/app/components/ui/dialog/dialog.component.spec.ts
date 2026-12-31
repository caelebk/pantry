import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogComponent, DialogSize } from './dialog.component';

@Component({
  standalone: true,
  imports: [DialogComponent],
  template: `
    <pantry-dialog
      header="Edit Item"
      [(visible)]="visible"
      [size]="size()"
      [closeAriaLabel]="'Dismiss dialog'"
      (shown)="onShown()"
      (hidden)="onHidden()">
      <p data-testid="dialog-body">Body content</p>
      <div dialogFooter>
        <button type="button" class="btn-secondary">Cancel</button>
        <button type="button" class="btn-primary">Save</button>
      </div>
    </pantry-dialog>
  `,
})
class DialogHostComponent {
  visible = false;
  readonly size = signal<DialogSize>('md');
  readonly onShown = vi.fn();
  readonly onHidden = vi.fn();
}

describe('DialogComponent', () => {
  let fixture: ComponentFixture<DialogHostComponent>;
  let host: DialogHostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DialogHostComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(DialogHostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    host.visible = false;
    fixture.detectChanges();
  });

  it('should render header, body content, and footer actions when visible', () => {
    host.visible = true;
    fixture.detectChanges();

    const dialog = document.body.querySelector<HTMLElement>('.p-dialog');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('Edit Item');
    expect(dialog?.querySelector('[data-testid="dialog-body"]')?.textContent?.trim()).toBe(
      'Body content',
    );
    expect(dialog?.textContent).toContain('Cancel');
    expect(dialog?.textContent).toContain('Save');

    host.visible = false;
    fixture.detectChanges();
  });

  it('should compute viewport-safe width for each size variant', () => {
    const dialogCmp = fixture.debugElement.children[0].componentInstance as DialogComponent;

    expect(dialogCmp.dialogStyle().width).toBe('min(28rem, calc(100vw - 2rem))');

    host.size.set('sm');
    fixture.detectChanges();
    expect(dialogCmp.dialogStyle().width).toBe('min(24rem, calc(100vw - 2rem))');

    host.size.set('lg');
    fixture.detectChanges();
    expect(dialogCmp.dialogStyle().width).toBe('min(36rem, calc(100vw - 2rem))');

    host.size.set('xl');
    fixture.detectChanges();
    expect(dialogCmp.dialogStyle().width).toBe('min(45rem, calc(100vw - 2rem))');
    expect(dialogCmp.dialogStyle().maxHeight).toBe('calc(100dvh - 2rem)');

    host.visible = false;
    fixture.detectChanges();
  });

  it('should apply the configured closeAriaLabel and emit shown/hidden', async () => {
    host.visible = true;
    fixture.detectChanges();
    await fixture.whenStable();

    const closeBtn = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Dismiss dialog"]',
    );
    expect(closeBtn).toBeTruthy();
    expect(host.onShown).toHaveBeenCalledTimes(1);

    closeBtn?.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(host.visible).toBe(false);
    expect(host.onHidden).toHaveBeenCalledTimes(1);
  });
});
