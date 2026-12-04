import {
  addDays,
  formatFullDate,
  formatShortDate,
  formatWeekRange,
  getDateForDayInWeek,
  getDayOfWeekFromDate,
  getMondayOfWeek,
  getWeekDates,
  isValidDateString,
  parseLocalDate,
  toDateString,
} from './meal-planner-dates';

describe('meal-planner-dates', () => {
  it('formats local dates without UTC drift', () => {
    const localMidnight = new Date(2026, 11, 3, 23, 55, 0); // Dec 3, 2026 23:55 local
    expect(toDateString(localMidnight)).toBe('2026-12-03');
    const parsed = parseLocalDate('2026-12-03');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(11);
    expect(parsed.getDate()).toBe(3);
  });

  it('validates real calendar dates strictly', () => {
    expect(isValidDateString('2026-12-03')).toBe(true);
    expect(isValidDateString('2024-02-29')).toBe(true);
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('12/03/2026')).toBe(false);
  });

  it('computes Monday-start week boundaries and 7-day sequence', () => {
    // 2026-12-03 is Thursday -> Monday is 2026-11-30
    expect(getMondayOfWeek('2026-12-03')).toBe('2026-11-30');
    // 2026-12-06 is Sunday -> Monday is still 2026-11-30
    expect(getMondayOfWeek('2026-12-06')).toBe('2026-11-30');
    // 2026-11-30 is Monday -> Monday is 2026-11-30
    expect(getMondayOfWeek('2026-11-30')).toBe('2026-11-30');

    const week = getWeekDates('2026-11-30');
    expect(week.map((w) => [w.day, w.dateStr])).toEqual([
      ['Monday', '2026-11-30'],
      ['Tuesday', '2026-12-01'],
      ['Wednesday', '2026-12-02'],
      ['Thursday', '2026-12-03'],
      ['Friday', '2026-12-04'],
      ['Saturday', '2026-12-05'],
      ['Sunday', '2026-12-06'],
    ]);
  });

  it('adds days and maps weekday names reliably', () => {
    expect(addDays('2026-11-30', 7)).toBe('2026-12-07');
    expect(addDays('2026-11-30', -7)).toBe('2026-11-23');
    expect(getDayOfWeekFromDate('2026-12-03')).toBe('Thursday');
    expect(getDateForDayInWeek('Friday', '2026-11-30')).toBe('2026-12-04');
  });

  it('formats short dates, full dates, and week ranges', () => {
    expect(formatShortDate('2026-12-03', 'en-US')).toBe('Dec 3');
    expect(formatFullDate('2026-12-03', 'en-US')).toContain('Dec 3, 2026');
    expect(formatWeekRange('2026-11-30', 'en-US')).toBe('Nov 30 – Dec 6, 2026');
  });
});
