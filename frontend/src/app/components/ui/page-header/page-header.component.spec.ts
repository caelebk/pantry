import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PageHeaderComponent } from './page-header.component';

@Component({
  standalone: true,
  imports: [PageHeaderComponent],
  template: `
    <pantry-page-header
      [title]="title()"
      [subtitle]="subtitle()"
      [backLabel]="backLabel()"
      [backAriaLabel]="backAriaLabel()"
      [backLink]="backLink()"
      [centered]="centered()"
      (backClick)="onBackClick()">
      <span headerMeta data-testid="meta">Updated today</span>
      <button headerActions type="button" class="btn-primary" data-testid="action">Add</button>
    </pantry-page-header>
  `,
})
class PageHeaderHostComponent {
  readonly title = signal('Inventory');
  readonly subtitle = signal('Manage your kitchen stock');
  readonly backLabel = signal('Back to kitchens');
  readonly backAriaLabel = signal('');
  readonly backLink = signal<string | readonly unknown[] | null>(null);
  readonly centered = signal(false);
  readonly onBackClick = vi.fn();
}

describe('PageHeaderComponent', () => {
  let fixture: ComponentFixture<PageHeaderHostComponent>;
  let host: PageHeaderHostComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PageHeaderHostComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(PageHeaderHostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render title, subtitle, headerMeta, and headerActions', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h1.type-page-title')?.textContent?.trim()).toBe('Inventory');
    expect(el.textContent).toContain('Manage your kitchen stock');
    expect(el.querySelector('[data-testid="meta"]')?.textContent?.trim()).toBe('Updated today');
    expect(el.querySelector('[data-testid="action"]')?.textContent?.trim()).toBe('Add');
  });

  it('should render a back button and emit backClick when clicked', () => {
    const backBtn = fixture.nativeElement.querySelector('button.btn-ghost') as HTMLButtonElement;
    expect(backBtn).toBeTruthy();
    expect(backBtn.textContent?.trim()).toBe('Back to kitchens');
    expect(backBtn.className).toContain('-ms-3.5');
    expect(backBtn.className).toContain('min-h-[42px]');

    backBtn.click();
    expect(host.onBackClick).toHaveBeenCalledTimes(1);
  });

  it('should render a router link when backLink is provided, keep back flush-left, and center title row when centered is true', () => {
    host.backLink.set('/kitchens');
    host.centered.set(true);
    fixture.detectChanges();

    const backAnchor = fixture.nativeElement.querySelector('a.btn-ghost') as HTMLAnchorElement;
    expect(backAnchor).toBeTruthy();
    expect(backAnchor.getAttribute('href')).toBe('/kitchens');

    const [backRow, headerWrapper] = Array.from(
      fixture.nativeElement.querySelectorAll('pantry-page-header > div'),
    ) as HTMLElement[];
    expect(backRow.className).toBe('w-full');
    expect(backRow.contains(backAnchor)).toBe(true);
    expect(headerWrapper.className).toContain('md:w-[50vw]');
    expect(headerWrapper.className).toContain('mx-auto');
    expect(headerWrapper.contains(backAnchor)).toBe(false);
  });
});
