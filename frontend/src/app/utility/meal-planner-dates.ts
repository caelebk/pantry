import { DayOfWeek } from '@models/meal-planner.model';

const DAYS_OF_WEEK: readonly DayOfWeek[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

const JS_INDEX_TO_DAY: readonly DayOfWeek[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Formats a Date as a local YYYY-MM-DD calendar string without UTC drift. */
export function toDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Parses a YYYY-MM-DD string into a local Date at midnight. */
export function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Validates a YYYY-MM-DD calendar date string. */
export function isValidDateString(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day
  );
}

/** Returns the Monday YYYY-MM-DD date string for the week containing the given date. */
export function getMondayOfWeek(dateOrStr: Date | string = new Date()): string {
  const base =
    typeof dateOrStr === 'string' ? parseLocalDate(dateOrStr) : new Date(dateOrStr.getTime());
  const local = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const offsetFromMonday = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - offsetFromMonday);
  return toDateString(local);
}

/** Adds signed calendar days to a YYYY-MM-DD string and returns YYYY-MM-DD. */
export function addDays(dateStr: string, days: number): string {
  const date = parseLocalDate(dateStr);
  date.setDate(date.getDate() + days);
  return toDateString(date);
}

/** Returns the DayOfWeek name for a YYYY-MM-DD string. */
export function getDayOfWeekFromDate(dateStr: string): DayOfWeek {
  return JS_INDEX_TO_DAY[parseLocalDate(dateStr).getDay()];
}

/** Maps a DayOfWeek name onto the Monday-start week beginning at weekStartDate. */
export function getDateForDayInWeek(day: DayOfWeek, weekStartDate: string): string {
  const idx = DAYS_OF_WEEK.indexOf(day);
  return addDays(weekStartDate, idx >= 0 ? idx : 0);
}

/** Returns all 7 days (Monday-Sunday) with their YYYY-MM-DD dates for a week. */
export function getWeekDates(weekStartDate: string): { day: DayOfWeek; dateStr: string }[] {
  return DAYS_OF_WEEK.map((day, index) => ({
    day,
    dateStr: addDays(weekStartDate, index),
  }));
}

/** Formats a YYYY-MM-DD date as e.g. "Dec 3". */
export function formatShortDate(dateStr: string, locale = 'en-US'): string {
  if (!isValidDateString(dateStr)) return dateStr;
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(
    parseLocalDate(dateStr),
  );
}

/** Formats a YYYY-MM-DD date as e.g. "Thu, Dec 3, 2026". */
export function formatFullDate(dateStr: string, locale = 'en-US'): string {
  if (!isValidDateString(dateStr)) return dateStr;
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parseLocalDate(dateStr));
}

/** Formats a Monday-Sunday range as e.g. "Nov 30 – Dec 6, 2026". */
export function formatWeekRange(weekStartDate: string, locale = 'en-US'): string {
  if (!isValidDateString(weekStartDate)) return weekStartDate;
  const start = parseLocalDate(weekStartDate);
  const end = parseLocalDate(addDays(weekStartDate, 6));
  const sameYear = start.getFullYear() === end.getFullYear();
  const startLabel = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(start);
  const endLabel = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(end);
  return `${startLabel} – ${endLabel}`;
}
