/**
 * Recipe Import service — extracts structured recipe drafts from public URLs
 * (JSON-LD first with zero LLM cost, falling back to configured AI provider)
 * or from uploaded cookbook photos via a vision-capable AI provider.
 */

import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import type { MediaAssetFile } from '../models/data-models/media.model.ts';
import type {
  ImportedRecipeDraftDTO,
  ImportedRecipeIngredientDTO,
  ImportRecipeRequestDTO,
  RecipeDifficultyLabel,
} from '../models/data-models/recipe-import.model.ts';
import type { UnitDTO } from '../models/data-models/unit.model.ts';
import { calculateStringSimilarity } from '../utils/similarity.ts';
import { validateProviderBaseUrl, ValidationResult } from '../validators/ai.validator.ts';
import { aiProviderService, ResolvedProviderConfig } from './ai-provider.service.ts';
import { mediaService } from './media.service.ts';

const MAX_HTML_BYTES = 1_572_864; // 1.5 MB
const FETCH_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;
const MAX_AI_TEXT_CHARS = 12_000;
const AI_REQUEST_TIMEOUT_MS = 30_000;
const INGREDIENT_MATCH_THRESHOLD = 0.72;

export interface ParsedRecipeRaw {
  name: string;
  description: string;
  servings: number | null;
  prepTimeMinutes: number | null;
  cookTimeMinutes: number | null;
  difficulty: RecipeDifficultyLabel | null;
  ingredients: string[];
  steps: string[];
}

export interface ParsedIngredientLine {
  rawText: string;
  quantity: number | null;
  unitToken: string | null;
  ingredientName: string;
}

export interface AiExtractedRecipePayload {
  name: string;
  description?: string | null;
  servings?: number | null;
  prepTimeMinutes?: number | null;
  cookTimeMinutes?: number | null;
  difficulty?: string | null;
  ingredients: Array<
    string | { rawText?: string; name?: string; quantity?: number; unit?: string }
  >;
  steps: Array<string | { text?: string; instructionText?: string }>;
}

export type RecipeAiRunner = (input: {
  mode: 'url' | 'photo';
  kitchenId: string;
  providerId?: string;
  pageText?: string;
  url?: string;
  media?: MediaAssetFile;
}) => Promise<AiExtractedRecipePayload | string>;

export interface ImportFromUrlOptions {
  providerId?: string;
  fetchFn?: typeof fetch;
  aiRunner?: RecipeAiRunner;
}

export interface ImportFromPhotoOptions {
  providerId?: string;
  aiRunner?: RecipeAiRunner;
}

const UNICODE_FRACTIONS: Record<string, string> = {
  '½': ' 1/2 ',
  '⅓': ' 1/3 ',
  '⅔': ' 2/3 ',
  '¼': ' 1/4 ',
  '¾': ' 3/4 ',
  '⅕': ' 1/5 ',
  '⅖': ' 2/5 ',
  '⅗': ' 3/5 ',
  '⅘': ' 4/5 ',
  '⅙': ' 1/6 ',
  '⅚': ' 5/6 ',
  '⅛': ' 1/8 ',
  '⅜': ' 3/8 ',
  '⅝': ' 5/8 ',
  '⅞': ' 7/8 ',
};

// Maps normalized lowercased unit tokens to canonical unit shortNames / names in `units`.
const UNIT_TOKEN_CANONICAL: Record<string, string[]> = {
  g: ['g', 'gram'],
  gram: ['g', 'gram'],
  grams: ['g', 'gram'],
  kg: ['kg', 'kilogram'],
  kilogram: ['kg', 'kilogram'],
  kilograms: ['kg', 'kilogram'],
  kilo: ['kg', 'kilogram'],
  kilos: ['kg', 'kilogram'],
  oz: ['oz', 'ounce'],
  ounce: ['oz', 'ounce'],
  ounces: ['oz', 'ounce'],
  lb: ['lb', 'pound'],
  lbs: ['lb', 'pound'],
  pound: ['lb', 'pound'],
  pounds: ['lb', 'pound'],
  mg: ['mg', 'milligram'],
  ml: ['ml', 'milliliter'],
  milliliter: ['ml', 'milliliter'],
  milliliters: ['ml', 'milliliter'],
  millilitre: ['ml', 'milliliter'],
  millilitres: ['ml', 'milliliter'],
  l: ['l', 'liter'],
  liter: ['l', 'liter'],
  liters: ['l', 'liter'],
  litre: ['l', 'liter'],
  litres: ['l', 'liter'],
  cup: ['cup'],
  cups: ['cup'],
  c: ['cup'],
  tbsp: ['tbsp', 'tablespoon'],
  tbs: ['tbsp', 'tablespoon'],
  tb: ['tbsp', 'tablespoon'],
  tablespoon: ['tbsp', 'tablespoon'],
  tablespoons: ['tbsp', 'tablespoon'],
  tsp: ['tsp', 'teaspoon'],
  ts: ['tsp', 'teaspoon'],
  teaspoon: ['tsp', 'teaspoon'],
  teaspoons: ['tsp', 'teaspoon'],
  pc: ['pc', 'pcs', 'piece'],
  pcs: ['pc', 'pcs', 'piece'],
  piece: ['pc', 'pcs', 'piece'],
  pieces: ['pc', 'pcs', 'piece'],
  clove: ['clv', 'clove'],
  cloves: ['clv', 'clove'],
  clv: ['clv', 'clove'],
  pinch: ['pin', 'pinch'],
  pinches: ['pin', 'pinch'],
  pin: ['pin', 'pinch'],
  can: ['can'],
  cans: ['can'],
  tin: ['can'],
  tins: ['can'],
  dash: ['dash', 'pin'],
  dashes: ['dash', 'pin'],
  bunch: ['bunch'],
  bunches: ['bunch'],
  sprig: ['sprig'],
  sprigs: ['sprig'],
  slice: ['slice'],
  slices: ['slice'],
  head: ['head'],
  heads: ['head'],
  stalk: ['stalk'],
  stalks: ['stalk'],
  stick: ['stick'],
  sticks: ['stick'],
  jar: ['jar'],
  jars: ['jar'],
  bottle: ['bottle'],
  bottles: ['bottle'],
  bag: ['bag'],
  bags: ['bag'],
  box: ['box'],
  boxes: ['box'],
  packet: ['packet'],
  packets: ['packet'],
  package: ['package'],
  packages: ['package'],
  pkg: ['package', 'pkg'],
  leaf: ['leaf'],
  leaves: ['leaf'],
  drop: ['drop'],
  drops: ['drop'],
  pint: ['pint', 'pt'],
  pints: ['pint', 'pt'],
  pt: ['pint', 'pt'],
  quart: ['quart', 'qt'],
  quarts: ['quart', 'qt'],
  qt: ['quart', 'qt'],
  gallon: ['gallon', 'gal'],
  gallons: ['gallon', 'gal'],
  gal: ['gallon', 'gal'],
};

const MULTI_WORD_UNITS = ['fl oz', 'fluid ounce', 'fluid ounces'];

const LEADING_PREP_WORDS = new Set([
  'chopped',
  'diced',
  'minced',
  'sliced',
  'grated',
  'shredded',
  'crushed',
  'ground',
  'melted',
  'softened',
  'cubed',
  'halved',
  'quartered',
  'peeled',
  'seeded',
  'trimmed',
  'rinsed',
  'drained',
  'cooked',
  'warm',
  'cold',
  'chilled',
  'room-temperature',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  deg: '°',
  frac12: '1/2',
  frac13: '1/3',
  frac23: '2/3',
  frac14: '1/4',
  frac34: '3/4',
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z0-9]+);/g, (full, name) => NAMED_ENTITIES[name.toLowerCase()] ?? full);
}

function cleanText(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripHtmlToText(html: string): string {
  const withoutScripts = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const withBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(withBreaks);
  const normalized = decoded
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized.slice(0, MAX_AI_TEXT_CHARS);
}

function isRecipeType(typeValue: unknown): boolean {
  const checkSingle = (val: unknown): boolean => {
    if (typeof val !== 'string') return false;
    const normalized = val.trim().toLowerCase();
    return (
      normalized === 'recipe' ||
      normalized.endsWith('/recipe') ||
      normalized.endsWith(':recipe')
    );
  };

  if (Array.isArray(typeValue)) {
    return typeValue.some(checkSingle);
  }
  return checkSingle(typeValue);
}

function findRecipeNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
    return null;
  }

  const record = node as Record<string, unknown>;
  if (isRecipeType(record['@type'])) {
    return record;
  }

  if (Array.isArray(record['@graph'])) {
    const found = findRecipeNode(record['@graph']);
    if (found) return found;
  }

  if (record['mainEntity']) {
    const found = findRecipeNode(record['mainEntity']);
    if (found) return found;
  }

  if (record['mainEntityOfPage']) {
    const found = findRecipeNode(record['mainEntityOfPage']);
    if (found) return found;
  }

  return null;
}

function parseIso8601DurationMinutes(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isoMatch = trimmed.match(
    /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i,
  );
  if (isoMatch) {
    const days = isoMatch[1] ? Number(isoMatch[1]) : 0;
    const hours = isoMatch[2] ? Number(isoMatch[2]) : 0;
    const mins = isoMatch[3] ? Number(isoMatch[3]) : 0;
    const secs = isoMatch[4] ? Number(isoMatch[4]) : 0;
    if (days === 0 && hours === 0 && mins === 0 && secs === 0 && !/[0-9]/.test(trimmed)) {
      return null;
    }
    const totalMinutes = days * 24 * 60 + hours * 60 + mins + secs / 60;
    return Math.round(totalMinutes);
  }

  const plainNumber = Number(trimmed);
  if (Number.isFinite(plainNumber) && plainNumber >= 0) {
    return Math.round(plainNumber);
  }

  return null;
}

function parseRecipeYield(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const parsed = parseRecipeYield(item);
      if (parsed !== null) return parsed;
    }
    return null;
  }
  if (typeof value === 'string') {
    const match = value.match(/(\d+(?:\.\d+)?)/);
    if (match) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > 0) return num;
    }
  }
  return null;
}

function extractIngredientsList(value: unknown): string[] {
  if (typeof value === 'string') {
    const cleaned = cleanText(value);
    return cleaned ? [cleaned] : [];
  }
  if (!Array.isArray(value)) return [];
  const results: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      const cleaned = cleanText(entry);
      if (cleaned) results.push(cleaned);
    }
  }
  return results;
}

function extractInstructionsList(value: unknown): string[] {
  const steps: string[] = [];

  const visit = (node: unknown) => {
    if (!node) return;
    if (typeof node === 'string') {
      const cleaned = decodeHtmlEntities(node.replace(/<[^>]+>/g, ' '));
      const lines = cleaned.includes('\n')
        ? cleaned.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
        : [cleaned.replace(/\s+/g, ' ').trim()].filter(Boolean);
      steps.push(...lines);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      if (rec['itemListElement'] !== undefined) {
        visit(rec['itemListElement']);
        return;
      }
      const textCandidate = rec['text'] ?? rec['description'] ?? rec['name'];
      if (typeof textCandidate === 'string') {
        const cleaned = cleanText(textCandidate);
        if (cleaned) steps.push(cleaned);
      }
    }
  };

  visit(value);
  return steps;
}

function normalizeDifficulty(value: unknown): RecipeDifficultyLabel | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (lower === 'easy') return 'Easy';
  if (lower === 'medium' || lower === 'moderate' || lower === 'intermediate') return 'Medium';
  if (lower === 'hard' || lower === 'difficult' || lower === 'advanced') return 'Hard';
  return null;
}

/**
 * Pure parser that scans `<script type="application/ld+json">` blocks in HTML
 * and extracts the first Schema.org `Recipe` object if present.
 */
export function extractJsonLdRecipe(html: string): ParsedRecipeRaw | null {
  if (!html || typeof html !== 'string') return null;

  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const isJsonLd =
      /\btype\s*=\s*(?:"application\/ld\+json(?:\s*;[^"]*)?"|'application\/ld\+json(?:\s*;[^']*)?'|application\/ld\+json\b)/i
        .test(attrs);
    if (!isJsonLd) continue;

    let rawJson = (match[2] ?? '').trim();
    rawJson = rawJson
      .replace(/^\/\/<!\[CDATA\[/i, '')
      .replace(/^\/\*<!\[CDATA\[\*\//i, '')
      .replace(/^<!\[CDATA\[/i, '')
      .replace(/\/\/\]\]>$/i, '')
      .replace(/\/\*\]\]>\*\/$/i, '')
      .replace(/\]\]>$/i, '')
      .trim();

    if (!rawJson) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }

    const recipeNode = findRecipeNode(parsed);
    if (!recipeNode) continue;

    const name = typeof recipeNode['name'] === 'string' ? cleanText(recipeNode['name']) : '';
    const description = typeof recipeNode['description'] === 'string'
      ? cleanText(recipeNode['description'])
      : '';
    const servings = parseRecipeYield(recipeNode['recipeYield']);
    const prepTimeMinutes = parseIso8601DurationMinutes(recipeNode['prepTime']);
    const cookTimeMinutes = parseIso8601DurationMinutes(recipeNode['cookTime']);
    const ingredients = extractIngredientsList(
      recipeNode['recipeIngredient'] ?? recipeNode['ingredients'],
    );
    const steps = extractInstructionsList(recipeNode['recipeInstructions']);

    if (!name && ingredients.length === 0 && steps.length === 0) {
      continue;
    }

    return {
      name: name || 'Imported Recipe',
      description,
      servings,
      prepTimeMinutes,
      cookTimeMinutes,
      difficulty: normalizeDifficulty(recipeNode['difficulty']),
      ingredients,
      steps,
    };
  }

  return null;
}

function replaceUnicodeFractions(text: string): string {
  let out = text;
  for (const [glyph, replacement] of Object.entries(UNICODE_FRACTIONS)) {
    if (out.includes(glyph)) {
      out = out.replaceAll(glyph, replacement);
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

function parseLeadingQuantity(input: string): { quantity: number | null; rest: string } {
  // 1. Mixed fraction: "1 1/2"
  const mixedMatch = input.match(
    /^(\d+)\s+(\d+)\s*\/\s*(\d+)(?:\s*(?:-|–|to)\s*\d+(?:\s+\d+\/\d+|\s*\/\s*\d+)?)?\s*(.*)$/i,
  );
  if (mixedMatch) {
    const whole = Number(mixedMatch[1]);
    const num = Number(mixedMatch[2]);
    const den = Number(mixedMatch[3]);
    if (den > 0) {
      return {
        quantity: Math.round((whole + num / den) * 1000) / 1000,
        rest: mixedMatch[4].trim(),
      };
    }
  }

  // 2. Simple fraction: "1/2"
  const fractionMatch = input.match(
    /^(\d+)\s*\/\s*(\d+)(?:\s*(?:-|–|to)\s*\d+\s*\/\s*\d+)?\s*(.*)$/i,
  );
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    if (den > 0) {
      return {
        quantity: Math.round((num / den) * 1000) / 1000,
        rest: fractionMatch[3].trim(),
      };
    }
  }

  // 3. Decimal or integer (with optional range like "1-2" or "2 to 3")
  const numMatch = input.match(/^(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?\s*(.*)$/i);
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val)) {
      return {
        quantity: val,
        rest: numMatch[2].trim(),
      };
    }
  }

  return { quantity: null, rest: input.trim() };
}

/**
 * Pure parser for a single ingredient line, extracting leading quantity
 * (fractions, mixed fractions, decimals, integers), optional unit token, and ingredient name.
 */
export function parseIngredientLine(raw: string): ParsedIngredientLine {
  const rawText = raw.trim();
  const normalized = replaceUnicodeFractions(rawText);
  const { quantity, rest: afterQty } = parseLeadingQuantity(normalized);

  if (!afterQty) {
    return {
      rawText,
      quantity,
      unitToken: null,
      ingredientName: '',
    };
  }

  // Skip leading parenthetical container sizing such as "1 (14 oz) can black beans"
  let remainder = afterQty.replace(/^\([^)]*\)\s*/, '').trim();

  // Check multi-word unit prefixes first (e.g. "fl oz")
  let unitToken: string | null = null;
  const lowerRemainder = remainder.toLowerCase();
  for (const multi of MULTI_WORD_UNITS) {
    if (
      lowerRemainder === multi ||
      lowerRemainder.startsWith(`${multi} `) ||
      lowerRemainder.startsWith(`${multi}. `)
    ) {
      unitToken = remainder.slice(0, multi.length).toLowerCase();
      remainder = remainder.slice(multi.length).replace(/^\./, '').trim();
      break;
    }
  }

  if (!unitToken) {
    const tokenMatch = remainder.match(/^([a-zA-Z]+\.?)(?:\s+(.*))?$/);
    if (tokenMatch) {
      const candidateRaw = tokenMatch[1];
      const candidate = candidateRaw.replace(/\.$/, '').toLowerCase();
      // Only split out a unit token when we actually parsed a quantity or when it's a known unit
      if (quantity !== null && candidate in UNIT_TOKEN_CANONICAL) {
        unitToken = candidate;
        remainder = (tokenMatch[2] ?? '').trim();
      }
    }
  }

  // Strip leading "of " after a unit (e.g. "2 cloves of garlic")
  if (unitToken) {
    remainder = remainder.replace(/^of\s+/i, '').trim();
  }

  return {
    rawText,
    quantity,
    unitToken,
    ingredientName: remainder || rawText,
  };
}

function stripPrepModifiers(name: string): string {
  // Drop trailing prep notes after comma (e.g. "garlic, minced") or parenthetical notes
  let cleaned = name.split(',')[0] ?? name;
  cleaned = cleaned.replace(/\([^)]*\)/g, ' ');
  cleaned = cleaned.replace(/\bto taste\b/gi, ' ').trim();

  const words = cleaned.split(/\s+/).filter(Boolean);
  while (words.length > 1 && LEADING_PREP_WORDS.has(words[0].toLowerCase())) {
    words.shift();
  }
  return words.join(' ').trim() || name.trim();
}

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isBlockedIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Alibaba metadata
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Validates that a recipe import URL uses public http(s) and does not target
 * localhost, loopback, private LAN, link-local, or cloud metadata hosts.
 */
export function assertSafeImportUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new AppError(400, 'Recipe URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'Please enter a valid http:// or https:// recipe URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(400, 'Recipe URL must use http:// or https://.');
  }

  if (parsed.username || parsed.password) {
    throw new AppError(400, 'Recipe URL must not contain embedded credentials.');
  }

  // Reuse existing link-local / cloud metadata check from ai.validator.ts on the origin
  const baseCheck = validateProviderBaseUrl(parsed.origin);
  if (!baseCheck.valid) {
    throw new AppError(400, baseCheck.error || 'Recipe URL targets a blocked address.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) {
    throw new AppError(400, 'Recipe URL must include a valid hostname.');
  }

  if (
    !hostname.includes('.') &&
    !hostname.includes(':') &&
    !parseIpv4Octets(hostname)
  ) {
    throw new AppError(400, 'Recipe URL cannot target internal single-label hostnames.');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AppError(400, 'Recipe URL cannot target localhost or internal hostnames.');
  }

  if (hostname === '::1' || hostname === '0:0:0:0:0:0:0:1') {
    throw new AppError(400, 'Recipe URL cannot target loopback addresses.');
  }

  // IPv6 ULA (fc00::/7) and link-local (fe80::/10)
  if (/^f[cd][0-9a-f]{2}:/i.test(hostname) || /^fe[89ab][0-9a-f]:/i.test(hostname)) {
    throw new AppError(400, 'Recipe URL cannot target private or link-local IPv6 addresses.');
  }

  // IPv4-mapped IPv6 in hex form (WHATWG URL normalizes ::ffff:127.0.0.1 -> ::ffff:7f00:1)
  const mappedHexMatch = hostname.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHexMatch) {
    const hi = parseInt(mappedHexMatch[1], 16);
    const lo = parseInt(mappedHexMatch[2], 16);
    const octets: [number, number, number, number] = [
      (hi >> 8) & 0xff,
      hi & 0xff,
      (lo >> 8) & 0xff,
      lo & 0xff,
    ];
    if (isBlockedIpv4(octets)) {
      throw new AppError(400, 'Recipe URL cannot target private or loopback addresses.');
    }
  }

  // IPv4-mapped IPv6 in dotted form
  const mappedDottedMatch = hostname.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i);
  if (mappedDottedMatch) {
    const octets = parseIpv4Octets(mappedDottedMatch[1]);
    if (octets && isBlockedIpv4(octets)) {
      throw new AppError(400, 'Recipe URL cannot target private or loopback addresses.');
    }
  }

  const ipv4Octets = parseIpv4Octets(hostname);
  if (ipv4Octets && isBlockedIpv4(ipv4Octets)) {
    throw new AppError(
      400,
      'Recipe URL cannot target private, loopback, or reserved IP addresses.',
    );
  }

  return parsed;
}

async function assertResolvedIpsArePublic(url: URL): Promise<void> {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (parseIpv4Octets(hostname) || hostname.includes(':')) {
    return;
  }

  const resolvedIps: string[] = [];
  for (const recordType of ['A', 'AAAA'] as const) {
    try {
      const ips = await Deno.resolveDns(hostname, recordType);
      resolvedIps.push(...ips);
    } catch {
      // ignore missing record type (e.g. no AAAA)
    }
  }

  if (resolvedIps.length === 0) {
    throw new AppError(400, 'Could not resolve recipe URL hostname.');
  }

  for (const ip of resolvedIps) {
    const v4 = parseIpv4Octets(ip);
    if (v4 && isBlockedIpv4(v4)) {
      throw new AppError(400, 'Recipe URL resolves to a private or reserved IP address.');
    }
    const lowerIp = ip.toLowerCase();
    if (
      lowerIp === '::1' ||
      lowerIp === '0:0:0:0:0:0:0:1' ||
      /^f[cd][0-9a-f]{2}:/.test(lowerIp) ||
      /^fe[89ab][0-9a-f]:/.test(lowerIp)
    ) {
      throw new AppError(400, 'Recipe URL resolves to a private or loopback IPv6 address.');
    }
  }
}

async function readResponseWithCap(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel();
      throw new AppError(400, 'Recipe page exceeds the 1.5 MB size limit.');
    }
  }

  if (!response.body) {
    const text = await response.text();
    const byteLen = new TextEncoder().encode(text).byteLength;
    if (byteLen > maxBytes) {
      throw new AppError(400, 'Recipe page exceeds the 1.5 MB size limit.');
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new AppError(400, 'Recipe page exceeds the 1.5 MB size limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

async function fetchHtmlWithLimits(initialUrl: URL, fetchFn: typeof fetch): Promise<string> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    if (fetchFn === globalThis.fetch) {
      await assertResolvedIpsArePublic(currentUrl);
    }

    let response: Response;
    try {
      response = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'User-Agent': 'PantryRecipeImporter/1.0',
        },
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (err: unknown) {
      if ((err as Error)?.name === 'AbortError') {
        throw new AppError(400, 'Timed out fetching the recipe page (8s limit).');
      }
      throw new AppError(400, 'Could not reach the recipe URL. Check the address and try again.');
    } finally {
      clearTimeout(timeout);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) {
        throw new AppError(
          400,
          `Recipe URL returned redirect (${response.status}) without Location.`,
        );
      }
      if (hop === MAX_REDIRECTS) {
        throw new AppError(400, 'Recipe URL redirected too many times.');
      }
      let nextUrlStr: string;
      try {
        nextUrlStr = new URL(location, currentUrl).toString();
      } catch {
        throw new AppError(400, 'Recipe URL returned an invalid redirect Location header.');
      }
      currentUrl = assertSafeImportUrl(nextUrlStr);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(400, `Recipe page returned HTTP ${response.status}.`);
    }

    return await readResponseWithCap(response, MAX_HTML_BYTES);
  }

  throw new AppError(400, 'Could not fetch recipe URL.');
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function extractJsonObjectFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AppError(400, 'AI provider returned an empty response while extracting the recipe.');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences and retry
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Fall through to brace extraction
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      // Handled below
    }
  }

  throw new AppError(400, 'AI provider did not return valid recipe JSON.');
}

function parseAiRecipeResponse(raw: AiExtractedRecipePayload | string): ParsedRecipeRaw {
  const obj = typeof raw === 'string' ? extractJsonObjectFromText(raw) : raw;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new AppError(400, 'AI provider did not return a structured recipe object.');
  }

  const rec = obj as Record<string, unknown>;
  const name = typeof rec['name'] === 'string' ? rec['name'].trim() : '';
  const description = typeof rec['description'] === 'string' ? rec['description'].trim() : '';

  const toFiniteOrNull = (val: unknown, min: number): number | null => {
    if (typeof val === 'number' && Number.isFinite(val) && val >= min) return val;
    if (typeof val === 'string' && val.trim()) {
      const n = Number(val.trim());
      if (Number.isFinite(n) && n >= min) return n;
    }
    return null;
  };

  const servings = toFiniteOrNull(rec['servings'], 0.01);
  const prepTimeMinutes = toFiniteOrNull(rec['prepTimeMinutes'], 0);
  const cookTimeMinutes = toFiniteOrNull(rec['cookTimeMinutes'], 0);
  const difficulty = normalizeDifficulty(rec['difficulty']);

  const rawIngredients = Array.isArray(rec['ingredients']) ? rec['ingredients'] : [];
  const ingredients: string[] = [];
  for (const item of rawIngredients) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) ingredients.push(trimmed);
    } else if (item && typeof item === 'object') {
      const ingObj = item as Record<string, unknown>;
      if (typeof ingObj['rawText'] === 'string' && ingObj['rawText'].trim()) {
        ingredients.push(ingObj['rawText'].trim());
      } else if (typeof ingObj['name'] === 'string' && ingObj['name'].trim()) {
        const parts = [
          ingObj['quantity'] !== undefined && ingObj['quantity'] !== null
            ? String(ingObj['quantity'])
            : '',
          typeof ingObj['unit'] === 'string' ? ingObj['unit'].trim() : '',
          ingObj['name'].trim(),
        ].filter(Boolean);
        ingredients.push(parts.join(' '));
      }
    }
  }

  const rawSteps = Array.isArray(rec['steps']) ? rec['steps'] : [];
  const steps: string[] = [];
  for (const item of rawSteps) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) steps.push(trimmed);
    } else if (item && typeof item === 'object') {
      const stepObj = item as Record<string, unknown>;
      const text = stepObj['instructionText'] ?? stepObj['text'];
      if (typeof text === 'string' && text.trim()) {
        steps.push(text.trim());
      }
    }
  }

  if (!name && ingredients.length === 0 && steps.length === 0) {
    throw new AppError(400, 'AI provider could not detect a recipe in the provided source.');
  }

  return {
    name: name || 'Imported Recipe',
    description,
    servings,
    prepTimeMinutes: prepTimeMinutes !== null ? Math.round(prepTimeMinutes) : null,
    cookTimeMinutes: cookTimeMinutes !== null ? Math.round(cookTimeMinutes) : null,
    difficulty,
    ingredients,
    steps,
  };
}

const RECIPE_EXTRACTION_PROMPT = [
  'Extract the recipe into a single valid JSON object with NO extra markdown or prose.',
  'Use this exact schema:',
  '{',
  '  "name": "string",',
  '  "description": "string (empty string if none)",',
  '  "servings": number or null,',
  '  "prepTimeMinutes": number or null,',
  '  "cookTimeMinutes": number or null,',
  '  "difficulty": "Easy" | "Medium" | "Hard" | null,',
  '  "ingredients": ["e.g. 1 1/2 tbsp olive oil", ...],',
  '  "steps": ["Step 1 instruction...", ...]',
  '}',
  'Preserve quantities and units in each ingredient string.',
].join('\n');

async function resolveProviderOrThrow400(
  kitchenId: string,
  providerId?: string,
): Promise<ResolvedProviderConfig> {
  try {
    return await aiProviderService.resolveForExecution(kitchenId, providerId);
  } catch (err: unknown) {
    if (err instanceof AppError && err.statusCode === 404 && !providerId) {
      throw new AppError(
        400,
        'No AI model endpoint is configured for this kitchen yet. Open Assistant -> Model Endpoints to configure one.',
      );
    }
    throw err;
  }
}

async function runAiTextExtraction(
  resolved: ResolvedProviderConfig,
  url: string,
  pageText: string,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
  let output = '';

  try {
    const stream = resolved.adapter.streamChat({
      baseUrl: resolved.dto.baseUrl,
      modelId: resolved.dto.modelId,
      apiKey: resolved.apiKey,
      temperature: Math.min(resolved.dto.temperature, 0.3),
      maxTokens: resolved.dto.maxTokens ?? 2048,
      tools: [],
      signal: controller.signal,
      messages: [
        { role: 'system', content: RECIPE_EXTRACTION_PROMPT },
        {
          role: 'user',
          content: `Extract the recipe from this web page (${url}):\n\n${pageText}`,
        },
      ],
    });

    for await (const evt of stream) {
      if (evt.type === 'text_delta') {
        output += evt.text;
      } else if (evt.type === 'error') {
        throw new AppError(400, evt.message);
      }
    }
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      throw new AppError(400, 'AI extraction timed out. Please try again.');
    }
    throw new AppError(400, 'AI provider failed to extract the recipe from this page.');
  } finally {
    clearTimeout(timeout);
  }

  return output;
}

async function runAiVisionExtraction(
  resolved: ResolvedProviderConfig,
  media: MediaAssetFile,
): Promise<string> {
  const base64 = uint8ArrayToBase64(media.bytes);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);

  try {
    if (resolved.dto.providerType === 'anthropic') {
      const url = `${resolved.dto.baseUrl.replace(/\/+$/, '')}/messages`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (resolved.apiKey) headers['x-api-key'] = resolved.apiKey;

      const res = await fetch(url, {
        method: 'POST',
        headers,
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({
          model: resolved.dto.modelId,
          max_tokens: resolved.dto.maxTokens ?? 2048,
          temperature: Math.min(Math.max(resolved.dto.temperature, 0), 0.3),
          system: RECIPE_EXTRACTION_PROMPT,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: media.mimeType,
                    data: base64,
                  },
                },
                {
                  type: 'text',
                  text: 'Read this cookbook or recipe photo and extract the recipe as JSON.',
                },
              ],
            },
          ],
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new AppError(
          400,
          `Vision model error (HTTP ${res.status}): ${errText.slice(0, 200)}`,
        );
      }

      const data = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      return (data.content ?? [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n');
    }

    // OpenAI-compatible vision endpoint
    const url = `${resolved.dto.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (resolved.apiKey) headers['Authorization'] = `Bearer ${resolved.apiKey}`;

    const res = await fetch(url, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({
        model: resolved.dto.modelId,
        temperature: Math.min(resolved.dto.temperature, 0.3),
        max_tokens: resolved.dto.maxTokens ?? 2048,
        messages: [
          { role: 'system', content: RECIPE_EXTRACTION_PROMPT },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Read this cookbook or recipe photo and extract the recipe as JSON.',
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${media.mimeType};base64,${base64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(
        400,
        `Vision model error (HTTP ${res.status}): ${errText.slice(0, 200)}`,
      );
    }

    const data = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }> | null;
        };
      }>;
    };
    const rawContent = data.choices?.[0]?.message?.content;
    if (typeof rawContent === 'string') {
      return rawContent;
    }
    if (Array.isArray(rawContent)) {
      return rawContent
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n');
    }
    return '';
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      throw new AppError(400, 'Vision extraction timed out. Please try again.');
    }
    throw new AppError(
      400,
      'Could not extract recipe from photo. Ensure your configured AI model supports vision.',
    );
  } finally {
    clearTimeout(timeout);
  }
}

interface CatalogIngredientRow {
  id: string;
  name: string;
  default_unit_id: number | null;
}

interface UnitTableRow {
  id: number;
  name: string;
  short_name: string;
  type: string;
  to_base_factor: number;
}

function matchUnit(
  unitToken: string | null,
  units: UnitDTO[],
): { unitId: number | null; unitName: string | null } {
  if (!unitToken) return { unitId: null, unitName: null };

  const normalized = unitToken.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return { unitId: null, unitName: null };

  const direct = units.find(
    (u) => u.shortName.toLowerCase() === normalized || u.name.toLowerCase() === normalized,
  );
  if (direct) {
    return { unitId: direct.id, unitName: direct.shortName || direct.name };
  }

  const candidateNames = UNIT_TOKEN_CANONICAL[normalized] ?? [];
  for (const alias of candidateNames) {
    const matched = units.find(
      (u) => u.shortName.toLowerCase() === alias || u.name.toLowerCase() === alias,
    );
    if (matched) {
      return { unitId: matched.id, unitName: matched.shortName || matched.name };
    }
  }

  const singular = normalized.endsWith('es')
    ? normalized.slice(0, -2)
    : normalized.endsWith('s')
    ? normalized.slice(0, -1)
    : normalized;
  const singularMatch = units.find(
    (u) => u.shortName.toLowerCase() === singular || u.name.toLowerCase() === singular,
  );
  if (singularMatch) {
    return { unitId: singularMatch.id, unitName: singularMatch.shortName || singularMatch.name };
  }

  return { unitId: null, unitName: unitToken };
}

function enrichIngredients(
  rawLines: string[],
  kitchenId: string,
): ImportedRecipeIngredientDTO[] {
  const db = getDB();
  const unitRows = db.prepare('SELECT id, name, short_name, type, to_base_factor FROM units')
    .all() as UnitTableRow[];
  const units: UnitDTO[] = unitRows.map((u) => ({
    id: u.id,
    name: u.name,
    shortName: u.short_name,
    type: u.type,
    toBaseFactor: u.to_base_factor,
  }));

  const catalog = db.prepare(
    'SELECT id, name, default_unit_id FROM ingredients WHERE kitchen_id = ?',
  ).all(kitchenId) as CatalogIngredientRow[];

  const enriched = rawLines.map((rawLine) => {
    const parsed = parseIngredientLine(rawLine);
    const { unitId, unitName } = matchUnit(parsed.unitToken, units);

    const noCommaName = (parsed.ingredientName.split(',')[0] ?? parsed.ingredientName).trim();
    const cleanName = stripPrepModifiers(parsed.ingredientName);

    let bestMatch: CatalogIngredientRow | null = null;
    let bestScore = 0;

    for (const candidate of catalog) {
      const scores = [
        calculateStringSimilarity(parsed.ingredientName, candidate.name),
        calculateStringSimilarity(noCommaName, candidate.name),
        calculateStringSimilarity(cleanName, candidate.name),
      ];
      const maxScore = Math.max(...scores);
      if (maxScore > bestScore) {
        bestScore = maxScore;
        bestMatch = candidate;
      }
    }

    if (bestMatch && bestScore >= INGREDIENT_MATCH_THRESHOLD) {
      return {
        rawText: parsed.rawText,
        quantity: parsed.quantity,
        unitId,
        unitName,
        ingredientId: bestMatch.id,
        ingredientName: bestMatch.name,
        matchConfidence: bestScore,
        suggestedNewIngredientName: null,
      };
    }

    return {
      rawText: parsed.rawText,
      quantity: parsed.quantity,
      unitId,
      unitName,
      ingredientId: null,
      ingredientName: null,
      matchConfidence: bestScore,
      suggestedNewIngredientName: cleanName || parsed.rawText,
    };
  });

  // Merge duplicate linked ingredientIds so saving never violates PRIMARY KEY (recipe_id, ingredient_id).
  const merged: typeof enriched = [];
  const indexByIngredientId = new Map<string, number>();
  for (const item of enriched) {
    if (!item.ingredientId) {
      merged.push(item);
      continue;
    }
    const existingIdx = indexByIngredientId.get(item.ingredientId);
    if (existingIdx === undefined) {
      indexByIngredientId.set(item.ingredientId, merged.length);
      merged.push(item);
      continue;
    }
    const existing = merged[existingIdx];
    if (
      existing.unitId === item.unitId &&
      typeof existing.quantity === 'number' &&
      typeof item.quantity === 'number'
    ) {
      existing.quantity = Math.round((existing.quantity + item.quantity) * 1000) / 1000;
      existing.rawText = `${existing.rawText} + ${item.rawText}`;
    } else {
      // Incompatible units: leave the duplicate line unlinked so user can review/resolve it.
      merged.push({
        ...item,
        ingredientId: null,
        ingredientName: null,
        suggestedNewIngredientName: item.ingredientName || item.rawText,
      });
    }
  }
  return merged;
}

export function validateImportRecipeRequest(body: unknown): ValidationResult {
  const errors: string[] = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { isValid: false, errors: ['Request body must be an object.'] };
  }

  const rec = body as Record<string, unknown>;
  if (rec['mode'] !== 'url' && rec['mode'] !== 'photo') {
    errors.push('mode must be "url" or "photo".');
  }

  if (rec['mode'] === 'url') {
    if (typeof rec['url'] !== 'string' || !rec['url'].trim()) {
      errors.push('url is required when mode is "url".');
    }
  }

  if (rec['mode'] === 'photo') {
    if (typeof rec['mediaId'] !== 'string' || !rec['mediaId'].trim()) {
      errors.push('mediaId is required when mode is "photo".');
    }
  }

  if (rec['providerId'] !== undefined && typeof rec['providerId'] !== 'string') {
    errors.push('providerId must be a string.');
  }

  return { isValid: errors.length === 0, errors };
}

export class RecipeImportService {
  async importFromUrl(
    url: string,
    kitchenId: string,
    options?: ImportFromUrlOptions,
  ): Promise<ImportedRecipeDraftDTO> {
    const safeUrl = assertSafeImportUrl(url);
    const fetchFn = options?.fetchFn ?? globalThis.fetch;
    const html = await fetchHtmlWithLimits(safeUrl, fetchFn);

    const jsonLd = extractJsonLdRecipe(html);
    if (jsonLd) {
      return {
        name: jsonLd.name,
        description: jsonLd.description,
        servings: jsonLd.servings,
        prepTimeMinutes: jsonLd.prepTimeMinutes,
        cookTimeMinutes: jsonLd.cookTimeMinutes,
        difficulty: jsonLd.difficulty,
        sourceUrl: safeUrl.toString(),
        ingredients: enrichIngredients(jsonLd.ingredients, kitchenId),
        steps: jsonLd.steps,
        extractionMethod: 'json_ld',
      };
    }

    const pageText = stripHtmlToText(html);
    let aiResult: AiExtractedRecipePayload | string;

    if (options?.aiRunner) {
      aiResult = await options.aiRunner({
        mode: 'url',
        kitchenId,
        providerId: options.providerId,
        url: safeUrl.toString(),
        pageText,
      });
    } else {
      const resolved = await resolveProviderOrThrow400(kitchenId, options?.providerId);
      if (!pageText) {
        throw new AppError(400, 'Could not find any readable recipe text at this URL.');
      }
      aiResult = await runAiTextExtraction(resolved, safeUrl.toString(), pageText);
    }

    const parsed = parseAiRecipeResponse(aiResult);
    return {
      name: parsed.name,
      description: parsed.description,
      servings: parsed.servings,
      prepTimeMinutes: parsed.prepTimeMinutes,
      cookTimeMinutes: parsed.cookTimeMinutes,
      difficulty: parsed.difficulty,
      sourceUrl: safeUrl.toString(),
      ingredients: enrichIngredients(parsed.ingredients, kitchenId),
      steps: parsed.steps,
      extractionMethod: 'ai_url',
    };
  }

  async importFromPhoto(
    mediaId: string,
    kitchenId: string,
    options?: ImportFromPhotoOptions,
  ): Promise<ImportedRecipeDraftDTO> {
    if (typeof mediaId !== 'string' || !mediaId.trim()) {
      throw new AppError(400, 'mediaId is required.');
    }

    const media = await mediaService.getMediaFile(mediaId.trim(), kitchenId);
    if (!media) {
      throw new AppError(404, 'Referenced photo was not found in this kitchen workspace.');
    }

    let aiResult: AiExtractedRecipePayload | string;
    if (options?.aiRunner) {
      aiResult = await options.aiRunner({
        mode: 'photo',
        kitchenId,
        providerId: options.providerId,
        media,
      });
    } else {
      const resolved = await resolveProviderOrThrow400(kitchenId, options?.providerId);
      aiResult = await runAiVisionExtraction(resolved, media);
    }

    const parsed = parseAiRecipeResponse(aiResult);
    return {
      name: parsed.name,
      description: parsed.description,
      servings: parsed.servings,
      prepTimeMinutes: parsed.prepTimeMinutes,
      cookTimeMinutes: parsed.cookTimeMinutes,
      difficulty: parsed.difficulty,
      photoId: media.id,
      ingredients: enrichIngredients(parsed.ingredients, kitchenId),
      steps: parsed.steps,
      extractionMethod: 'ai_photo',
    };
  }

  async importRecipe(
    request: ImportRecipeRequestDTO,
    kitchenId: string,
  ): Promise<ImportedRecipeDraftDTO> {
    if (request.mode === 'url') {
      return await this.importFromUrl(request.url ?? '', kitchenId, {
        providerId: request.providerId,
      });
    }
    if (request.mode === 'photo') {
      return await this.importFromPhoto(request.mediaId ?? '', kitchenId, {
        providerId: request.providerId,
      });
    }
    throw new AppError(400, 'Import mode must be "url" or "photo".');
  }
}

export const recipeImportService = new RecipeImportService();
