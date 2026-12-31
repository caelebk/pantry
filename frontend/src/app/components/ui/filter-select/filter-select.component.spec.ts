import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { beforeEach, describe, expect, it } from 'vitest';
import { FilterSelectComponent, FilterSelectOption } from './filter-select.component';

const OPTIONS: readonly FilterSelectOption[] = [
  { label: 'All locations', value: 'all' },
  { label: 'Fridge', value: 'fridge' },
  { label: 'Pantry', value: 'pantry' },
];

describe('FilterSelectComponent', () => {
  let fixture: ComponentFixture<FilterSelectComponent<string>>;
  let component: FilterSelectComponent<string>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FilterSelectComponent],
      providers: [provideNoopAnimations()],
    }).compileComponents();

    fixture = TestBed.createComponent(FilterSelectComponent<string>);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('label', 'Location');
    fixture.componentRef.setInput('options', OPTIONS);
    fixture.componentRef.setInput('defaultValue', 'all');
  });

  it('renders the descriptor label and selected option label', async () => {
    fixture.componentRef.setInput('value', 'fridge');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Location:');
    expect(text).toContain('Fridge');
  });

  it('resets value to defaultValue when cleared to null', () => {
    fixture.componentRef.setInput('value', 'pantry');
    fixture.detectChanges();
    expect(component.value()).toBe('pantry');

    component.onValueChange(null);
    fixture.detectChanges();

    expect(component.value()).toBe('all');
  });

  it('keeps null when no defaultValue is provided', () => {
    fixture.componentRef.setInput('defaultValue', null);
    fixture.componentRef.setInput('value', 'pantry');
    fixture.detectChanges();

    component.onValueChange(null);
    fixture.detectChanges();

    expect(component.value()).toBeNull();
  });
});
