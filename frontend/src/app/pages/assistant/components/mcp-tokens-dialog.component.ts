import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  BadgeComponent,
  FormFieldComponent,
  SegmentedControlComponent,
  SegmentedOption,
  SpinnerComponent,
} from '@ui';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { ApiTokenDTO, ApiTokenScope } from '../../../models/ai.model';
import { AiAssistantService } from '../../../services/ai-assistant.service';
import { ToastService } from '../../../services/toast.service';

@Component({
  selector: 'pantry-mcp-tokens-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoModule,
    DialogModule,
    InputTextModule,
    SelectModule,
    BadgeComponent,
    FormFieldComponent,
    SegmentedControlComponent,
    SpinnerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p-dialog
      [(visible)]="visible"
      [modal]="true"
      [draggable]="false"
      [resizable]="false"
      appendTo="body"
      [style]="{ width: 'min(700px, 95vw)' }"
      [header]="'mcpTokens.dialogTitle' | transloco">
      <div class="space-y-6">
        <p class="type-body text-surface-600 dark:text-surface-300">
          {{ 'mcpTokens.intro' | transloco }}
        </p>

        <!-- Newly Minted Token One-Time Display -->
        @if (newlyCreatedToken()) {
          <div class="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="type-label text-emerald-700 dark:text-emerald-300">
                {{ 'mcpTokens.newTokenTitle' | transloco }}
              </span>
              <button type="button" (click)="copyText(newlyCreatedToken()!)" class="btn-secondary">
                {{ 'mcpTokens.copyBtn' | transloco }}
              </button>
            </div>
            <p class="type-meta text-surface-600 dark:text-surface-300">
              {{ 'mcpTokens.newTokenDesc' | transloco }}
            </p>
            <code
              class="block p-2.5 rounded-lg bg-white dark:bg-surface-950 border border-surface-200 dark:border-surface-800 font-mono text-xs break-all text-surface-900 dark:text-surface-100"
              >{{ newlyCreatedToken() }}</code
            >
          </div>
        }

        <!-- Mint Token Form -->
        <form [formGroup]="form" (ngSubmit)="onCreateToken()" class="space-y-4">
          <h3 class="type-section-title text-surface-900 dark:text-white">
            {{ 'mcpTokens.mintHeading' | transloco }}
          </h3>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <pantry-form-field
              [label]="'mcpTokens.nameLabel' | transloco"
              forId="mcp-token-name"
              [required]="true">
              <input
                pInputText
                id="mcp-token-name"
                type="text"
                formControlName="name"
                [placeholder]="'mcpTokens.namePlaceholder' | transloco"
                class="w-full" />
            </pantry-form-field>

            <pantry-form-field
              [label]="'mcpTokens.scopeLabel' | transloco"
              forId="mcp-token-scope"
              [required]="true">
              <p-select
                inputId="mcp-token-scope"
                formControlName="scope"
                [options]="scopeOptions()"
                optionLabel="label"
                optionValue="value"
                appendTo="body"
                styleClass="w-full" />
            </pantry-form-field>
          </div>

          <div class="flex justify-end">
            <button
              type="submit"
              [disabled]="form.invalid || creating()"
              class="btn-primary inline-flex items-center gap-2">
              @if (creating()) {
                <pantry-spinner size="sm" />
              }
              <span>{{ 'mcpTokens.createBtn' | transloco }}</span>
            </button>
          </div>
        </form>

        <!-- Active Tokens List -->
        <section class="pt-4 border-t border-surface-200 dark:border-surface-800 space-y-3">
          <h3 class="type-label text-surface-700 dark:text-surface-300">
            {{ 'mcpTokens.activeTokensHeading' | transloco }}
          </h3>

          @if (loading()) {
            <div class="py-4 flex justify-center">
              <pantry-spinner size="sm" />
            </div>
          } @else if (tokens().length === 0) {
            <p class="type-meta text-surface-500 dark:text-surface-400">
              {{ 'mcpTokens.noTokens' | transloco }}
            </p>
          } @else {
            <div
              class="divide-y divide-surface-200 dark:divide-surface-800 border border-surface-200 dark:border-surface-800 rounded-xl overflow-hidden">
              @for (t of tokens(); track t.id) {
                <div
                  class="p-3 flex items-center justify-between gap-3 bg-surface-50/70 dark:bg-surface-900/60">
                  <div class="min-w-0 space-y-0.5">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="type-label text-surface-900 dark:text-white">{{ t.name }}</span>
                      <pantry-badge variant="neutral">{{ t.scope }}</pantry-badge>
                    </div>
                    <p class="type-meta text-surface-500 dark:text-surface-400 font-mono">
                      {{ t.tokenPrefix }}... ·
                      @if (t.lastUsedAt) {
                        {{ 'mcpTokens.lastUsed' | transloco: { date: t.lastUsedAt } }}
                      } @else {
                        {{ 'mcpTokens.neverUsed' | transloco }}
                      }
                    </p>
                  </div>
                  <button type="button" (click)="onRevoke(t)" class="btn-danger shrink-0">
                    {{ 'mcpTokens.revokeBtn' | transloco }}
                  </button>
                </div>
              }
            </div>
          }
        </section>

        <!-- Copy-Paste MCP / Hermes Config -->
        <section class="pt-4 border-t border-surface-200 dark:border-surface-800 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 class="type-label text-surface-700 dark:text-surface-300">
              {{ 'mcpTokens.configHeading' | transloco }}
            </h3>
            <pantry-segmented-control
              [options]="transportOptions()"
              [value]="configTab()"
              (valueChange)="configTab.set($event ?? 'http')" />
          </div>

          <p class="type-meta text-surface-500 dark:text-surface-400">
            {{
              (configTab() === 'http' ? 'mcpTokens.httpHint' : 'mcpTokens.stdioHint') | transloco
            }}
          </p>

          <div class="relative">
            <pre
              class="p-3.5 rounded-xl bg-surface-100 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 overflow-x-auto text-xs font-mono text-surface-800 dark:text-surface-200"><code>{{ configSnippet() }}</code></pre>
            <button
              type="button"
              (click)="copyText(configSnippet())"
              class="btn-secondary absolute top-2.5 right-2.5">
              {{ 'mcpTokens.copyBtn' | transloco }}
            </button>
          </div>
        </section>
      </div>
    </p-dialog>
  `,
})
export class McpTokensDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly aiService = inject(AiAssistantService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly visible = model(false);
  readonly canWrite = input(true);

  readonly tokens = signal<ApiTokenDTO[]>([]);
  readonly loading = signal(false);
  readonly creating = signal(false);
  readonly newlyCreatedToken = signal<string | null>(null);
  readonly configTab = signal<'http' | 'stdio'>('http');

  readonly form = this.fb.nonNullable.group({
    name: ['Hermes Agent', [Validators.required, Validators.minLength(2)]],
    scope: ['read_write' as ApiTokenScope, Validators.required],
  });

  readonly scopeOptions = computed(() => {
    const base: { label: string; value: ApiTokenScope }[] = [
      { label: this.transloco.translate('mcpTokens.scopeRead'), value: 'read' },
    ];
    if (this.canWrite()) {
      base.push(
        { label: this.transloco.translate('mcpTokens.scopeReadWrite'), value: 'read_write' },
        {
          label: this.transloco.translate('mcpTokens.scopeDestructive'),
          value: 'read_write_destructive',
        },
      );
    }
    return base;
  });

  readonly transportOptions = computed<SegmentedOption<'http' | 'stdio'>[]>(() => [
    { label: this.transloco.translate('mcpTokens.httpTabLabel'), value: 'http' },
    { label: this.transloco.translate('mcpTokens.stdioTabLabel'), value: 'stdio' },
  ]);

  readonly configSnippet = computed(() => {
    const tokenPlaceholder = this.newlyCreatedToken() || 'pnt_YOUR_TOKEN_HERE';
    if (this.configTab() === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            pantry: {
              url: 'http://host.docker.internal:8000/api/v1/mcp',
              headers: {
                Authorization: `Bearer ${tokenPlaceholder}`,
              },
            },
          },
        },
        null,
        2,
      );
    }

    return JSON.stringify(
      {
        mcpServers: {
          pantry: {
            command: 'deno',
            args: ['task', 'mcp'],
            cwd: '/path/to/pantry/backend',
            env: {
              PANTRY_API_URL: 'http://localhost:8000/api/v1/mcp',
              PANTRY_API_TOKEN: tokenPlaceholder,
            },
          },
        },
      },
      null,
      2,
    );
  });

  constructor() {
    effect(() => {
      if (this.visible()) {
        this.loadTokens();
        if (!this.canWrite()) {
          this.form.controls.scope.setValue('read');
        }
      } else {
        this.newlyCreatedToken.set(null);
      }
    });
  }

  private loadTokens(): void {
    this.loading.set(true);
    this.aiService.listTokens().subscribe({
      next: (list) => {
        this.tokens.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
      },
    });
  }

  onCreateToken(): void {
    if (this.form.invalid) return;
    const raw = this.form.getRawValue();
    this.creating.set(true);
    this.aiService.createToken({ name: raw.name, scope: raw.scope }).subscribe({
      next: (res) => {
        this.creating.set(false);
        this.newlyCreatedToken.set(res.rawToken);
        this.toast.showSuccess(this.transloco.translate('mcpTokens.createdToast'));
        this.loadTokens();
      },
      error: (err) => {
        this.creating.set(false);
        this.toast.showError(err?.error?.message || 'Failed to generate token.');
      },
    });
  }

  onRevoke(token: ApiTokenDTO): void {
    this.aiService.revokeToken(token.id).subscribe({
      next: () => {
        this.toast.showSuccess(this.transloco.translate('mcpTokens.revokedToast'));
        this.tokens.update((list) => list.filter((t) => t.id !== token.id));
      },
      error: (err) => {
        this.toast.showError(err?.error?.message || 'Failed to revoke token.');
      },
    });
  }

  copyText(text: string): void {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => {
          this.toast.showSuccess(this.transloco.translate('mcpTokens.copiedToast'));
        })
        .catch(() => {
          this.fallbackCopy(text);
        });
      return;
    }
    this.fallbackCopy(text);
  }

  private fallbackCopy(text: string): void {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
      this.toast.showSuccess(this.transloco.translate('mcpTokens.copiedToast'));
    } catch {
      this.toast.showError('Clipboard unavailable in this browser context.');
    } finally {
      document.body.removeChild(textarea);
    }
  }
}
