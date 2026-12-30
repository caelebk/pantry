import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { BadgeComponent, FormFieldComponent, SpinnerComponent } from '@ui';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { AiProviderConfigDTO, AiProviderType, VisionSupport } from '../../../models/ai.model';
import { AiAssistantService } from '../../../services/ai-assistant.service';
import { ItemPhotoAssistService } from '../../../services/item-photo-assist.service';
import { ToastService } from '../../../services/toast.service';

interface ProviderPreset {
  id: string;
  labelKey: string;
  name: string;
  providerType: AiProviderType;
  baseUrl: string;
  modelId: string;
}

const PRESETS: ProviderPreset[] = [
  {
    id: 'ollama-local',
    labelKey: 'aiProviders.presetOllamaHost',
    name: 'Ollama (Local)',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'qwen2.5:14b',
  },
  {
    id: 'ollama-docker',
    labelKey: 'aiProviders.presetOllamaDocker',
    name: 'Ollama (Docker Host)',
    providerType: 'openai_compatible',
    baseUrl: 'http://host.docker.internal:11434/v1',
    modelId: 'qwen2.5:14b',
  },
  {
    id: 'lmstudio',
    labelKey: 'aiProviders.presetLmStudio',
    name: 'LM Studio',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:1234/v1',
    modelId: 'local-model',
  },
  {
    id: 'openai',
    labelKey: 'aiProviders.presetOpenAi',
    name: 'OpenAI',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-4o-mini',
  },
  {
    id: 'anthropic',
    labelKey: 'aiProviders.presetAnthropic',
    name: 'Anthropic Claude',
    providerType: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelId: 'claude-sonnet-4-20250514',
  },
  {
    id: 'gemini',
    labelKey: 'aiProviders.presetGemini',
    name: 'Google Gemini',
    providerType: 'openai_compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelId: 'gemini-2.5-flash',
  },
];

@Component({
  selector: 'pantry-provider-settings-dialog',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoModule,
    DialogModule,
    InputTextModule,
    SelectModule,
    CheckboxModule,
    BadgeComponent,
    FormFieldComponent,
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
      [style]="{ width: 'min(680px, 95vw)' }"
      [header]="'aiProviders.dialogTitle' | transloco">
      <div class="space-y-6">
        <!-- Configured Endpoints List -->
        <section class="space-y-3">
          <h3 class="type-label text-surface-700 dark:text-surface-300">
            {{ 'aiProviders.savedHeading' | transloco }}
          </h3>

          @if (providers().length === 0) {
            <p class="type-meta text-surface-500 dark:text-surface-400">
              {{ 'aiProviders.empty' | transloco }}
            </p>
          } @else {
            <div
              class="divide-y divide-surface-200 dark:divide-surface-800 border border-surface-200 dark:border-surface-800 rounded-xl overflow-hidden">
              @for (p of providers(); track p.id) {
                <div
                  class="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-50/70 dark:bg-surface-900/60">
                  <div class="min-w-0 space-y-0.5">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="type-label text-surface-900 dark:text-white truncate">
                        {{ p.name }}
                      </span>
                      @if (p.isDefault) {
                        <pantry-badge variant="primary">
                          {{ 'aiProviders.defaultBadge' | transloco }}
                        </pantry-badge>
                      }
                      @if (p.visionSupport === 'yes') {
                        <pantry-badge variant="neutral">
                          {{ 'aiProviders.visionBadge' | transloco }}
                        </pantry-badge>
                      }
                    </div>
                    <p class="type-meta text-surface-500 dark:text-surface-400 truncate font-mono">
                      {{ p.modelId }} · {{ p.baseUrl }}
                    </p>
                    <p class="type-meta text-surface-500 dark:text-surface-400">
                      @if (p.hasApiKey) {
                        {{
                          'aiProviders.keyConfigured' | transloco: { hint: p.apiKeyHint || '****' }
                        }}
                      } @else {
                        {{ 'aiProviders.noKey' | transloco }}
                      }
                    </p>
                  </div>

                  @if (canManage()) {
                    <div class="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        (click)="onTestSaved(p)"
                        [disabled]="testingId() === p.id"
                        class="btn-secondary">
                        @if (testingId() === p.id) {
                          <pantry-spinner size="sm" />
                        } @else {
                          {{ 'aiProviders.testBtn' | transloco }}
                        }
                      </button>
                      <button type="button" (click)="startEdit(p)" class="btn-ghost">
                        {{ 'aiProviders.editBtn' | transloco }}
                      </button>
                      <button type="button" (click)="onDelete(p)" class="btn-danger">
                        {{ 'aiProviders.deleteBtn' | transloco }}
                      </button>
                    </div>
                  }
                </div>
              }
            </div>
          }
        </section>

        @if (!canManage()) {
          <p class="type-meta text-surface-500 dark:text-surface-400">
            {{ 'assistant.ownerOnlyConfig' | transloco }}
          </p>
        } @else {
          <!-- Add / Edit Form -->
          <section class="pt-4 border-t border-surface-200 dark:border-surface-800 space-y-4">
            <h3 class="type-section-title text-surface-900 dark:text-white">
              {{ (editingId() ? 'aiProviders.editHeading' : 'aiProviders.addHeading') | transloco }}
            </h3>

            @if (!editingId()) {
              <div class="space-y-1.5">
                <span class="type-label text-surface-600 dark:text-surface-300">
                  {{ 'aiProviders.presetLabel' | transloco }}
                </span>
                <div class="flex flex-wrap gap-2">
                  @for (preset of presets; track preset.id) {
                    <button
                      type="button"
                      (click)="applyPreset(preset)"
                      class="btn-secondary text-xs">
                      {{ preset.labelKey | transloco }}
                    </button>
                  }
                </div>
              </div>
            }

            <form [formGroup]="form" (ngSubmit)="onSave()" class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <pantry-form-field
                  [label]="'aiProviders.nameLabel' | transloco"
                  forId="ai-provider-name"
                  [required]="true">
                  <input
                    pInputText
                    id="ai-provider-name"
                    type="text"
                    formControlName="name"
                    [placeholder]="'aiProviders.namePlaceholder' | transloco"
                    class="w-full" />
                </pantry-form-field>

                <pantry-form-field
                  [label]="'aiProviders.typeLabel' | transloco"
                  forId="ai-provider-type"
                  [required]="true">
                  <p-select
                    inputId="ai-provider-type"
                    formControlName="providerType"
                    [options]="providerTypeOptions()"
                    optionLabel="label"
                    optionValue="value"
                    appendTo="body"
                    styleClass="w-full" />
                </pantry-form-field>
              </div>

              <pantry-form-field
                [label]="'aiProviders.baseUrlLabel' | transloco"
                [hint]="'aiProviders.baseUrlHint' | transloco"
                forId="ai-provider-url"
                [required]="true">
                <input
                  pInputText
                  id="ai-provider-url"
                  type="url"
                  formControlName="baseUrl"
                  [placeholder]="'aiProviders.baseUrlPlaceholder' | transloco"
                  class="w-full" />
              </pantry-form-field>

              <pantry-form-field
                [label]="'aiProviders.apiKeyLabel' | transloco"
                [hint]="editingId() ? ('aiProviders.apiKeyEditHint' | transloco) : ''"
                forId="ai-provider-key">
                <input
                  pInputText
                  id="ai-provider-key"
                  type="password"
                  autocomplete="off"
                  formControlName="apiKey"
                  [placeholder]="'aiProviders.apiKeyPlaceholder' | transloco"
                  class="w-full" />
              </pantry-form-field>

              <div class="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
                <pantry-form-field
                  [label]="'aiProviders.modelIdLabel' | transloco"
                  forId="ai-provider-model"
                  [required]="true">
                  @if (discoveredModels().length > 0) {
                    <p-select
                      inputId="ai-provider-model"
                      formControlName="modelId"
                      [options]="discoveredModelOptions()"
                      optionLabel="label"
                      optionValue="value"
                      [editable]="true"
                      [filter]="true"
                      appendTo="body"
                      styleClass="w-full" />
                  } @else {
                    <input
                      pInputText
                      id="ai-provider-model"
                      type="text"
                      formControlName="modelId"
                      [placeholder]="'aiProviders.modelIdPlaceholder' | transloco"
                      class="w-full" />
                  }
                </pantry-form-field>

                <button
                  type="button"
                  (click)="onDiscoverModels()"
                  [disabled]="discovering() || !form.controls.baseUrl.value"
                  class="btn-secondary">
                  @if (discovering()) {
                    <pantry-spinner size="sm" />
                  } @else {
                    {{ 'aiProviders.discoverBtn' | transloco }}
                  }
                </button>
              </div>

              <div class="space-y-1">
                <label
                  for="ai-provider-vision"
                  class="flex min-h-[42px] items-center gap-3 cursor-pointer select-none">
                  <p-checkbox
                    inputId="ai-provider-vision"
                    formControlName="visionEnabled"
                    [binary]="true"
                    (onChange)="visionTouched.set(true)" />
                  <span class="type-label text-surface-700 dark:text-surface-300">
                    {{ 'aiProviders.visionLabel' | transloco }}
                  </span>
                </label>
                <p class="type-meta text-surface-500 dark:text-surface-400">
                  @switch (visionSupportStatus()) {
                    @case ('yes') {
                      {{ 'aiProviders.visionDetectedYes' | transloco }}
                    }
                    @case ('no') {
                      {{ 'aiProviders.visionDetectedNo' | transloco }}
                    }
                    @default {
                      {{ 'aiProviders.visionUnknown' | transloco }}
                    }
                  }
                </p>
              </div>

              <div class="flex items-center gap-2.5 pt-1">
                <p-checkbox
                  inputId="ai-provider-default"
                  formControlName="isDefault"
                  [binary]="true" />
                <label
                  for="ai-provider-default"
                  class="type-label text-surface-700 dark:text-surface-300 cursor-pointer">
                  {{ 'aiProviders.setDefaultLabel' | transloco }}
                </label>
              </div>

              <div class="flex items-center justify-end gap-3 pt-2">
                @if (editingId()) {
                  <button type="button" (click)="resetForm()" class="btn-secondary">
                    {{ 'aiProviders.cancelBtn' | transloco }}
                  </button>
                }
                <button
                  type="submit"
                  [disabled]="form.invalid || saving()"
                  class="btn-primary inline-flex items-center gap-2">
                  @if (saving()) {
                    <pantry-spinner size="sm" />
                  }
                  <span>{{ 'aiProviders.saveBtn' | transloco }}</span>
                </button>
              </div>
            </form>
          </section>
        }
      </div>
    </p-dialog>
  `,
})
export class ProviderSettingsDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly aiService = inject(AiAssistantService);
  private readonly itemPhotoAssistService = inject(ItemPhotoAssistService);
  private readonly toast = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  readonly visible = model(false);
  readonly providers = input<AiProviderConfigDTO[]>([]);
  readonly canManage = input(false);
  readonly changed = output<void>();

  readonly presets = PRESETS;
  readonly editingId = signal<string | null>(null);
  readonly saving = signal(false);
  readonly discovering = signal(false);
  readonly testingId = signal<string | null>(null);
  readonly discoveredModels = signal<string[]>([]);
  readonly visionSupportStatus = signal<VisionSupport>('unknown');
  readonly visionTouched = signal(false);

  readonly providerTypeOptions = computed(() => [
    {
      label: this.transloco.translate('aiProviders.typeOpenAi'),
      value: 'openai_compatible' as AiProviderType,
    },
    {
      label: this.transloco.translate('aiProviders.typeAnthropic'),
      value: 'anthropic' as AiProviderType,
    },
  ]);

  readonly discoveredModelOptions = computed(() =>
    this.discoveredModels().map((m) => ({ label: m, value: m })),
  );

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    providerType: ['openai_compatible' as AiProviderType, Validators.required],
    baseUrl: ['http://localhost:11434/v1', Validators.required],
    modelId: ['', Validators.required],
    apiKey: [''],
    isDefault: [true],
    visionEnabled: [false],
  });

  applyPreset(preset: ProviderPreset): void {
    this.discoveredModels.set([]);
    this.form.patchValue({
      name: preset.name,
      providerType: preset.providerType,
      baseUrl: preset.baseUrl,
      modelId: preset.modelId,
    });
  }

  startEdit(provider: AiProviderConfigDTO): void {
    this.editingId.set(provider.id);
    this.discoveredModels.set([]);
    this.visionSupportStatus.set(provider.visionSupport ?? 'unknown');
    this.visionTouched.set(false);
    this.form.patchValue({
      name: provider.name,
      providerType: provider.providerType,
      baseUrl: provider.baseUrl,
      modelId: provider.modelId,
      apiKey: '',
      isDefault: provider.isDefault,
      visionEnabled: provider.visionSupport === 'yes',
    });
  }

  resetForm(): void {
    this.editingId.set(null);
    this.discoveredModels.set([]);
    this.visionSupportStatus.set('unknown');
    this.visionTouched.set(false);
    this.form.reset({
      name: '',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: '',
      apiKey: '',
      isDefault: this.providers().length === 0,
      visionEnabled: false,
    });
  }

  onDiscoverModels(): void {
    const { providerType, baseUrl, apiKey } = this.form.getRawValue();
    this.discovering.set(true);
    this.aiService.discoverModels(providerType, baseUrl, apiKey || undefined).subscribe({
      next: (res) => {
        this.discovering.set(false);
        if (res.reachable) {
          this.discoveredModels.set(res.models);
          if (res.models.length > 0 && !this.form.controls.modelId.value) {
            this.form.controls.modelId.setValue(res.models[0]);
          }
          this.toast.showSuccess(
            this.transloco.translate('aiProviders.testSuccess', { count: res.models.length }),
          );
        } else {
          this.toast.showError(
            this.transloco.translate('aiProviders.testFailed', {
              error: res.error || 'Unreachable',
            }),
          );
        }
      },
      error: (err) => {
        this.discovering.set(false);
        this.toast.showError(
          this.transloco.translate('aiProviders.testFailed', {
            error: err?.error?.message || 'Error',
          }),
        );
      },
    });
  }

  onTestSaved(provider: AiProviderConfigDTO): void {
    this.testingId.set(provider.id);
    this.aiService.testProvider(provider.id).subscribe({
      next: (res) => {
        this.testingId.set(null);
        if (res.reachable) {
          this.itemPhotoAssistService.invalidateCapabilities();
          this.toast.showSuccess(
            this.transloco.translate('aiProviders.testSuccess', { count: res.models.length }),
          );
        } else {
          this.toast.showError(
            this.transloco.translate('aiProviders.testFailed', {
              error: res.error || 'Unreachable',
            }),
          );
        }
      },
      error: (err) => {
        this.testingId.set(null);
        this.toast.showError(
          this.transloco.translate('aiProviders.testFailed', {
            error: err?.error?.message || 'Error',
          }),
        );
      },
    });
  }

  onSave(): void {
    if (this.form.invalid) return;
    const raw = this.form.getRawValue();
    this.saving.set(true);

    const id = this.editingId();
    const visionPatch = this.visionTouched()
      ? { visionSupport: (raw.visionEnabled ? 'yes' : 'no') as VisionSupport }
      : {};
    const request$ = id
      ? this.aiService.updateProvider(id, {
          name: raw.name,
          providerType: raw.providerType,
          baseUrl: raw.baseUrl,
          modelId: raw.modelId,
          ...(raw.apiKey.trim() ? { apiKey: raw.apiKey.trim() } : {}),
          isDefault: raw.isDefault,
          ...visionPatch,
        })
      : this.aiService.createProvider({
          name: raw.name,
          providerType: raw.providerType,
          baseUrl: raw.baseUrl,
          modelId: raw.modelId,
          ...(raw.apiKey.trim() ? { apiKey: raw.apiKey.trim() } : {}),
          isDefault: raw.isDefault,
          ...visionPatch,
        });

    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.itemPhotoAssistService.invalidateCapabilities();
        this.toast.showSuccess(this.transloco.translate('aiProviders.savedToast'));
        this.resetForm();
        this.changed.emit();
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.showError(err?.error?.message || 'Failed to save endpoint.');
      },
    });
  }

  onDelete(provider: AiProviderConfigDTO): void {
    this.aiService.deleteProvider(provider.id).subscribe({
      next: () => {
        this.itemPhotoAssistService.invalidateCapabilities();
        this.toast.showSuccess(this.transloco.translate('aiProviders.deletedToast'));
        if (this.editingId() === provider.id) this.resetForm();
        this.changed.emit();
      },
      error: (err) => {
        this.toast.showError(err?.error?.message || 'Failed to delete endpoint.');
      },
    });
  }
}
