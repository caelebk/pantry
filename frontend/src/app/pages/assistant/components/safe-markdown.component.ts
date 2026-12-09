import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

interface InlineSegment {
  kind: 'text' | 'strong' | 'code';
  value: string;
}

type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; segments: InlineSegment[] }
  | { kind: 'paragraph'; segments: InlineSegment[] }
  | { kind: 'ul'; items: InlineSegment[][] }
  | { kind: 'ol'; items: InlineSegment[][] }
  | { kind: 'code'; language: string; code: string };

function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const regex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      segments.push({ kind: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ kind: 'strong', value: token.slice(2, -2) });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', value: text.slice(lastIndex) });
  }
  return segments;
}

function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const language = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      blocks.push({ kind: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 3) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, segments: parseInline(headingMatch[2].trim()) });
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*[-*]\s+/, '').trim()));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: InlineSegment[][] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(parseInline(lines[i].replace(/^\s*\d+\.\s+/, '').trim()));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ kind: 'paragraph', segments: parseInline(paraLines.join(' ')) });
  }

  return blocks;
}

@Component({
  selector: 'pantry-safe-markdown',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="space-y-2.5 text-sm leading-relaxed text-surface-900 dark:text-surface-100 max-w-[70ch]">
      @for (block of blocks(); track $index) {
        @switch (block.kind) {
          @case ('heading') {
            <p class="font-semibold text-surface-900 dark:text-white pt-1">
              @for (seg of block.segments; track $index) {
                @if (seg.kind === 'strong') {
                  <strong class="font-semibold">{{ seg.value }}</strong>
                } @else if (seg.kind === 'code') {
                  <code
                    class="px-1.5 py-0.5 rounded-md bg-surface-100 dark:bg-surface-800 font-mono text-xs"
                    >{{ seg.value }}</code
                  >
                } @else {
                  <span>{{ seg.value }}</span>
                }
              }
            </p>
          }
          @case ('paragraph') {
            <p class="whitespace-pre-wrap break-words">
              @for (seg of block.segments; track $index) {
                @if (seg.kind === 'strong') {
                  <strong class="font-semibold text-surface-950 dark:text-white">{{
                    seg.value
                  }}</strong>
                } @else if (seg.kind === 'code') {
                  <code
                    class="px-1.5 py-0.5 rounded-md bg-surface-100 dark:bg-surface-800 font-mono text-xs"
                    >{{ seg.value }}</code
                  >
                } @else {
                  <span>{{ seg.value }}</span>
                }
              }
            </p>
          }
          @case ('ul') {
            <ul class="list-disc pl-5 space-y-1">
              @for (item of block.items; track $index) {
                <li>
                  @for (seg of item; track $index) {
                    @if (seg.kind === 'strong') {
                      <strong class="font-semibold text-surface-950 dark:text-white">{{
                        seg.value
                      }}</strong>
                    } @else if (seg.kind === 'code') {
                      <code
                        class="px-1.5 py-0.5 rounded-md bg-surface-100 dark:bg-surface-800 font-mono text-xs"
                        >{{ seg.value }}</code
                      >
                    } @else {
                      <span>{{ seg.value }}</span>
                    }
                  }
                </li>
              }
            </ul>
          }
          @case ('ol') {
            <ol class="list-decimal pl-5 space-y-1">
              @for (item of block.items; track $index) {
                <li>
                  @for (seg of item; track $index) {
                    @if (seg.kind === 'strong') {
                      <strong class="font-semibold text-surface-950 dark:text-white">{{
                        seg.value
                      }}</strong>
                    } @else if (seg.kind === 'code') {
                      <code
                        class="px-1.5 py-0.5 rounded-md bg-surface-100 dark:bg-surface-800 font-mono text-xs"
                        >{{ seg.value }}</code
                      >
                    } @else {
                      <span>{{ seg.value }}</span>
                    }
                  }
                </li>
              }
            </ol>
          }
          @case ('code') {
            <pre
              class="p-3 rounded-xl bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 overflow-x-auto text-xs font-mono text-surface-800 dark:text-surface-200"><code>{{ block.code }}</code></pre>
          }
        }
      }
    </div>
  `,
})
export class SafeMarkdownComponent {
  readonly content = input.required<string>();
  readonly blocks = computed(() => parseMarkdown(this.content() || ''));
}
