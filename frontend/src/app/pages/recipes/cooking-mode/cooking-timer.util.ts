export interface ParsedStepTimer {
  label: string;
  durationSeconds: number;
}

const NUM_EXPR = '(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)';
const RANGE_EXPR = `${NUM_EXPR}(?:\\s*(?:-|–|—|\\bto\\b)\\s*${NUM_EXPR})?`;
const SEP_EXPR = '(?:\\s*,?\\s*(?:\\band\\s+)?)';
const HR_UNIT = '(?:\\s*(?:hours?|hrs?|hr)|h)\\b';
const MIN_UNIT = '(?:\\s*(?:minutes?|mins?|min)|m)\\b';
const SEC_UNIT = '(?:\\s*(?:seconds?|secs?|sec)|s)\\b';

const BRANCH_HOURS = `(?<h>${RANGE_EXPR})${HR_UNIT}(?:${SEP_EXPR}(?<hm>${RANGE_EXPR})${MIN_UNIT})?(?:${SEP_EXPR}(?<hs>${RANGE_EXPR})${SEC_UNIT})?`;
const BRANCH_MINUTES = `(?<m>${RANGE_EXPR})${MIN_UNIT}(?:${SEP_EXPR}(?<ms>${RANGE_EXPR})${SEC_UNIT})?`;
const BRANCH_SECONDS = `(?<s>${RANGE_EXPR})${SEC_UNIT}`;

const DURATION_PATTERN = new RegExp(
  `(?<![\\d./])(?:${BRANCH_HOURS}|${BRANCH_MINUTES}|${BRANCH_SECONDS})`,
  'gi',
);

function parseSingleNumber(raw: string): number {
  const trimmed = raw.trim();
  const mixedMatch = /^(\d+)\s+(\d+)\/(\d+)$/.exec(trimmed);
  if (mixedMatch) {
    const whole = Number(mixedMatch[1]);
    const num = Number(mixedMatch[2]);
    const den = Number(mixedMatch[3]);
    return den > 0 ? whole + num / den : 0;
  }

  const fractionMatch = /^(\d+)\/(\d+)$/.exec(trimmed);
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    return den > 0 ? num / den : 0;
  }

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseRangeUpperBound(raw: string | undefined): number {
  if (!raw) return 0;
  const parts = raw.split(/\s*(?:-|–|—|\bto\b)\s*/i);
  const values = parts.map(parseSingleNumber).filter((v) => Number.isFinite(v) && v >= 0);
  if (values.length === 0) return 0;
  return Math.max(...values);
}

/**
 * Extracts countdown timer definitions from natural-language recipe step instructions.
 * Supports single units (`12 min`, `45 sec`, `2 hours`), compound durations (`1 hr 30 min`,
 * `2h 15m`), and ranges (`5-7 mins`, taking the upper bound).
 */
export function parseStepTimers(stepText: string): ParsedStepTimer[] {
  if (!stepText || !stepText.trim()) {
    return [];
  }

  const timers: ParsedStepTimer[] = [];
  DURATION_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = DURATION_PATTERN.exec(stepText)) !== null) {
    const groups = match.groups ?? {};
    const hours = parseRangeUpperBound(groups['h']);
    const minutes = parseRangeUpperBound(groups['hm'] ?? groups['m']);
    const seconds = parseRangeUpperBound(groups['hs'] ?? groups['ms'] ?? groups['s']);

    const totalSeconds = Math.round(hours * 3600 + minutes * 60 + seconds);
    if (totalSeconds <= 0) {
      continue;
    }

    const label = match[0].replace(/\s+/g, ' ').trim();
    timers.push({ label, durationSeconds: totalSeconds });
  }

  return timers;
}

/**
 * Formats a scaled ingredient quantity rounded to at most 2 decimal places without trailing zeros.
 */
export function scaleIngredientQuantity(quantity: number, multiplier: number): string {
  if (!Number.isFinite(quantity) || !Number.isFinite(multiplier)) {
    return '0';
  }
  const raw = quantity * multiplier;
  if (raw <= 0) {
    return '0';
  }
  const rounded = Math.round((raw + Number.EPSILON) * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

/**
 * Formats a duration in seconds into `MM:SS` or `H:MM:SS`.
 */
export function formatTimerClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}
