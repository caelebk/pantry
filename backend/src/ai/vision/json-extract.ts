/**
 * Shared JSON object extraction helper for AI vision model responses.
 */

import { AppError } from '../../middleware/errorHandler.ts';

export function extractJsonObject(
  rawText: string,
  invalidMessage = 'AI response did not return a valid JSON object.',
): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AppError(400, 'AI vision model returned an empty response.');
  }

  const candidatesToParse: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  for (const match of trimmed.matchAll(fenceRegex)) {
    if (match[1]?.trim()) {
      candidatesToParse.push(match[1].trim());
    }
  }
  candidatesToParse.push(trimmed);

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidatesToParse.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  let parsed: unknown = null;
  let parsedOk = false;
  for (const candidate of candidatesToParse) {
    try {
      parsed = JSON.parse(candidate);
      parsedOk = true;
      break;
    } catch {
      // Try next candidate extraction form
    }
  }

  if (!parsedOk || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(400, invalidMessage);
  }

  return parsed as Record<string, unknown>;
}
