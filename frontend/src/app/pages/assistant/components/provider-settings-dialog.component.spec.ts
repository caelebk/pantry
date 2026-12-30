import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslocoTestingModule } from '@jsverse/transloco';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import translations from '../../../../../public/i18n/en.json';
import { AiProviderConfigDTO } from '../../../models/ai.model';
import { AiAssistantService } from '../../../services/ai-assistant.service';
import { ItemPhotoAssistService } from '../../../services/item-photo-assist.service';
import { ToastService } from '../../../services/toast.service';
import { ProviderSettingsDialogComponent } from './provider-settings-dialog.component';

function makeProvider(overrides: Partial<AiProviderConfigDTO> = {}): AiProviderConfigDTO {
  return {
    id: 'prov-1',
    kitchenId: 'kitchen-1',
    name: 'Local Ollama',
    providerType: 'openai_compatible',
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'llama3.2-vision',
    hasApiKey: false,
    isDefault: true,
    temperature: 0.2,
    visionSupport: 'yes',
    isLocal: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('ProviderSettingsDialogComponent', () => {
  let fixture: ComponentFixture<ProviderSettingsDialogComponent>;
  let component: ProviderSettingsDialogComponent;

  const mockAiService = {
    createProvider: vi.fn(),
    updateProvider: vi.fn(),
    deleteProvider: vi.fn(),
    testProvider: vi.fn(),
    discoverModels: vi.fn(),
  };

  const mockItemPhotoAssistService = {
    invalidateCapabilities: vi.fn(),
  };

  const mockToastService = {
    showSuccess: vi.fn(),
    showError: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockAiService.createProvider.mockReturnValue(of(makeProvider({ id: 'prov-new' })));
    mockAiService.updateProvider.mockReturnValue(of(makeProvider()));
    mockAiService.deleteProvider.mockReturnValue(of({ deleted: true }));
    mockAiService.testProvider.mockReturnValue(of({ reachable: true, models: ['m1'] }));

    await TestBed.configureTestingModule({
      imports: [
        ProviderSettingsDialogComponent,
        TranslocoTestingModule.forRoot({
          langs: { en: translations },
          translocoConfig: { defaultLang: 'en', availableLangs: ['en'] },
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: AiAssistantService, useValue: mockAiService },
        { provide: ItemPhotoAssistService, useValue: mockItemPhotoAssistService },
        { provide: ToastService, useValue: mockToastService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProviderSettingsDialogComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('canManage', true);
    fixture.componentRef.setInput('visible', true);
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('shows the Vision badge only for providers with visionSupport === "yes"', () => {
    fixture.componentRef.setInput('providers', [
      makeProvider({ id: 'p-yes', name: 'Vision Model', visionSupport: 'yes' }),
      makeProvider({ id: 'p-no', name: 'Text Model', visionSupport: 'no' }),
      makeProvider({ id: 'p-unknown', name: 'Unknown Model', visionSupport: 'unknown' }),
    ]);
    fixture.detectChanges();

    const badges = Array.from(document.body.querySelectorAll('pantry-badge')).filter(
      (el) => el.textContent?.trim() === translations.aiProviders.visionBadge,
    );
    expect(badges).toHaveLength(1);
    expect(badges[0].closest('div')?.textContent).toContain('Vision Model');
  });

  it('pre-populates the vision checkbox and shows the matching status hint when editing', () => {
    const yesProvider = makeProvider({ id: 'p-yes', visionSupport: 'yes' });
    const noProvider = makeProvider({ id: 'p-no', visionSupport: 'no' });
    const unknownProvider = makeProvider({ id: 'p-unknown', visionSupport: 'unknown' });
    fixture.componentRef.setInput('providers', [yesProvider, noProvider, unknownProvider]);

    component.startEdit(yesProvider);
    fixture.detectChanges();
    expect(component.form.controls.visionEnabled.value).toBe(true);
    expect(document.body.textContent).toContain(translations.aiProviders.visionDetectedYes);

    component.startEdit(noProvider);
    fixture.detectChanges();
    expect(component.form.controls.visionEnabled.value).toBe(false);
    expect(document.body.textContent).toContain(translations.aiProviders.visionDetectedNo);

    component.startEdit(unknownProvider);
    fixture.detectChanges();
    expect(component.form.controls.visionEnabled.value).toBe(false);
    expect(document.body.textContent).toContain(translations.aiProviders.visionUnknown);
  });

  it('omits visionSupport on save when the vision checkbox was not touched', () => {
    const provider = makeProvider({ id: 'p-edit', visionSupport: 'no' });
    fixture.componentRef.setInput('providers', [provider]);
    fixture.detectChanges();

    component.startEdit(provider);
    component.onSave();

    expect(mockAiService.updateProvider).toHaveBeenCalledTimes(1);
    const updatePayload = mockAiService.updateProvider.mock.calls[0][1];
    expect(updatePayload).not.toHaveProperty('visionSupport');
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(1);

    component.resetForm();
    component.form.patchValue({
      name: 'New Provider',
      providerType: 'openai_compatible',
      baseUrl: 'http://localhost:11434/v1',
      modelId: 'qwen2.5:14b',
    });
    component.onSave();

    expect(mockAiService.createProvider).toHaveBeenCalledTimes(1);
    const createPayload = mockAiService.createProvider.mock.calls[0][0];
    expect(createPayload).not.toHaveProperty('visionSupport');
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(2);
  });

  it('sends visionSupport when toggled and invalidates capabilities on save, delete, and test', () => {
    const provider = makeProvider({ id: 'p-toggle', visionSupport: 'no' });
    fixture.componentRef.setInput('providers', [provider]);
    fixture.detectChanges();

    component.startEdit(provider);
    fixture.detectChanges();
    component.form.controls.visionEnabled.setValue(true);
    component.visionTouched.set(true);
    component.onSave();

    expect(mockAiService.updateProvider).toHaveBeenLastCalledWith(
      'p-toggle',
      expect.objectContaining({ visionSupport: 'yes' }),
    );
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(1);

    component.startEdit(makeProvider({ id: 'p-off', visionSupport: 'yes' }));
    component.form.controls.visionEnabled.setValue(false);
    component.visionTouched.set(true);
    component.onSave();

    expect(mockAiService.updateProvider).toHaveBeenLastCalledWith(
      'p-off',
      expect.objectContaining({ visionSupport: 'no' }),
    );
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(2);

    component.onTestSaved(provider);
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(3);

    component.onDelete(provider);
    expect(mockItemPhotoAssistService.invalidateCapabilities).toHaveBeenCalledTimes(4);
  });
});
