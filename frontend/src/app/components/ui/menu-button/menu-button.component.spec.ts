import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MenuItem } from 'primeng/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MenuButtonComponent } from './menu-button.component';

describe('MenuButtonComponent', () => {
  let fixture: ComponentFixture<MenuButtonComponent>;
  const items: MenuItem[] = [
    { label: 'Edit', icon: 'pi pi-pencil', command: vi.fn() },
    { label: 'Delete', icon: 'pi pi-trash', command: vi.fn() },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MenuButtonComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(MenuButtonComponent);
    fixture.componentRef.setInput('ariaLabel', 'More actions');
    fixture.componentRef.setInput('items', items);
    fixture.detectChanges();
  });

  it('renders trigger button with aria-label, default icon, and aria-haspopup', () => {
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const icon = button.querySelector('i') as HTMLElement;

    expect(button.getAttribute('aria-label')).toBe('More actions');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(icon.className).toContain('pi pi-ellipsis-v');
  });

  it('respects custom icon and disabled state', () => {
    fixture.componentRef.setInput('icon', 'pi pi-cog');
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    const icon = button.querySelector('i') as HTMLElement;
    expect(icon.className).toContain('pi pi-cog');
    expect(button.disabled).toBe(true);
  });

  it('toggles the popup menu when the trigger button is clicked', async () => {
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
    await fixture.whenStable();

    const menuEl = document.body.querySelector('.p-menu');
    expect(menuEl).not.toBeNull();
    expect(menuEl?.textContent).toContain('Edit');
    expect(menuEl?.textContent).toContain('Delete');

    button.click();
    fixture.detectChanges();
    await fixture.whenStable();
  });
});
