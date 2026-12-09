import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SafeMarkdownComponent } from './safe-markdown.component';

describe('SafeMarkdownComponent', () => {
  let fixture: ComponentFixture<SafeMarkdownComponent>;
  let element: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SafeMarkdownComponent],
    });
    fixture = TestBed.createComponent(SafeMarkdownComponent);
    element = fixture.nativeElement as HTMLElement;
  });

  function renderMarkdown(markdown: string): void {
    fixture.componentRef.setInput('content', markdown);
    fixture.detectChanges();
  }

  it('should create component', () => {
    renderMarkdown('Hello');
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('renders headings as bold paragraph blocks', () => {
    renderMarkdown('# Kitchen Summary\n## Expiring Items\n### Next Steps');

    const headings = Array.from(element.querySelectorAll('p.font-semibold'));
    expect(headings.map((h) => h.textContent?.trim())).toEqual([
      'Kitchen Summary',
      'Expiring Items',
      'Next Steps',
    ]);
  });

  it('renders bold inline text and inline code inside paragraphs', () => {
    renderMarkdown('Use **Milk** before `2026-12-10` for **best** taste.');

    const paragraph = element.querySelector('p');
    expect(paragraph).not.toBeNull();
    const strongs = Array.from(paragraph?.querySelectorAll('strong') ?? []);
    expect(strongs.map((s) => s.textContent)).toEqual(['Milk', 'best']);

    const code = paragraph?.querySelector('code');
    expect(code?.textContent).toBe('2026-12-10');
  });

  it('renders bullet lists with inline formatting', () => {
    renderMarkdown('- **Chicken Breast**\n* Check `fridge` shelf');

    const list = element.querySelector('ul');
    expect(list).not.toBeNull();
    const items = Array.from(list?.querySelectorAll('li') ?? []);
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('strong')?.textContent).toBe('Chicken Breast');
    expect(items[1].querySelector('code')?.textContent).toBe('fridge');
  });

  it('renders numbered lists with inline formatting', () => {
    renderMarkdown('1. Prep **onions**\n2. Simmer for `15m`');

    const list = element.querySelector('ol');
    expect(list).not.toBeNull();
    const items = Array.from(list?.querySelectorAll('li') ?? []);
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('strong')?.textContent).toBe('onions');
    expect(items[1].querySelector('code')?.textContent).toBe('15m');
  });

  it('renders fenced code blocks inside pre and code elements', () => {
    renderMarkdown('```json\n{"item": "Gala Apple", "qty": 4}\n```');

    const pre = element.querySelector('pre');
    const code = pre?.querySelector('code');
    expect(pre).not.toBeNull();
    expect(code?.textContent).toBe('{"item": "Gala Apple", "qty": 4}');
  });

  it('renders raw HTML tags as safe text and never injects HTML elements', () => {
    const payload = [
      '# <script>alert(1)</script>',
      '',
      'Hello <script>alert(1)</script> and <img src="x" onerror="alert(1)">',
      '',
      '- <script>alert(1)</script>',
    ].join('\n');

    renderMarkdown(payload);

    expect(element.querySelector('script')).toBeNull();
    expect(element.querySelector('img')).toBeNull();
    expect(element.textContent).toContain('<script>alert(1)</script>');
    expect(element.textContent).toContain('<img src="x" onerror="alert(1)">');
  });
});
