/**
 * Shared multimodal AI vision runner supporting Anthropic and OpenAI-compatible endpoints.
 */

import { AppError } from '../../middleware/errorHandler.ts';
import { AiProviderConfigDTO } from '../../models/data-models/ai.model.ts';
import { AllowedMediaMimeType } from '../../models/data-models/media.model.ts';

const VISION_TIMEOUT_MS = 60_000;

const IMAGE_UNSUPPORTED_PATTERNS = [
  'does not support image',
  'image input is not supported',
  'not a multimodal',
  'vision is not supported',
  'unknown content type: image',
  'unsupported content type',
  'image_url',
  'multimodal',
  'does not accept images',
  'cannot process images',
];

export interface VisionRunnerParams {
  provider: AiProviderConfigDTO;
  apiKey?: string;
  imageBase64: string;
  mimeType: AllowedMediaMimeType;
  systemPrompt: string;
  prompt: string;
  signal?: AbortSignal;
}

export type VisionRunner = (params: VisionRunnerParams) => Promise<string>;

export function isImageUnsupportedError(errMessage: string): boolean {
  if (!errMessage) return false;
  const lower = errMessage.toLowerCase();
  return IMAGE_UNSUPPORTED_PATTERNS.some((pattern) => lower.includes(pattern));
}

function extractOpenAiContent(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const choices = (data as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (part && typeof part === 'object' && 'text' in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('\n');
  }
  return '';
}

function extractAnthropicContent(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const blocks = (data as { content?: Array<{ type?: string; text?: string }> }).content;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text!)
    .join('\n');
}

export async function defaultVisionRunner(params: VisionRunnerParams): Promise<string> {
  const { provider, apiKey, imageBase64, mimeType, systemPrompt, prompt, signal } = params;
  const baseUrl = provider.baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  const onAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      throw new AppError(400, 'Receipt parsing request was aborted.');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    if (provider.providerType === 'anthropic') {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (apiKey) headers['x-api-key'] = apiKey;

      const payload = {
        model: provider.modelId,
        max_tokens: provider.maxTokens ?? 2048,
        temperature: Math.min(Math.max(provider.temperature ?? 0.2, 0), 1),
        system: systemPrompt,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: mimeType,
                  data: imageBase64,
                },
              },
              {
                type: 'text',
                text: prompt,
              },
            ],
          },
        ],
      };

      const res = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers,
        redirect: 'error',
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new AppError(
          502,
          `Anthropic vision request failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
        );
      }

      return extractAnthropicContent(await res.json());
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const payload: Record<string, unknown> = {
      model: provider.modelId,
      temperature: Math.min(Math.max(provider.temperature ?? 0.2, 0), 0.5),
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${imageBase64}`,
              },
            },
          ],
        },
      ],
    };
    if (provider.maxTokens) payload.max_tokens = provider.maxTokens;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(
        502,
        `AI vision request failed (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      );
    }

    return extractOpenAiContent(await res.json());
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      502,
      `Could not reach AI vision endpoint: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timeout);
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}
