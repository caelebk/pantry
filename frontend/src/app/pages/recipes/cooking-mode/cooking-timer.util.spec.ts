import { describe, expect, it } from 'vitest';
import { formatTimerClock, parseStepTimers, scaleIngredientQuantity } from './cooking-timer.util';

describe('cooking-timer.util', () => {
  describe('parseStepTimers', () => {
    it('returns an empty array for empty text or text without durations', () => {
      expect(parseStepTimers('')).toEqual([]);
      expect(parseStepTimers('   ')).toEqual([]);
      expect(parseStepTimers('Chop the onions finely and set aside.')).toEqual([]);
    });

    it('ignores non-time measurements and temperatures', () => {
      expect(parseStepTimers('Add 250 mL broth, 2 cups flour, and bake at 350F.')).toEqual([]);
      expect(parseStepTimers('Slice into 2 cm thick medallions.')).toEqual([]);
      expect(parseStepTimers('Cook for 0 min.')).toEqual([]);
    });

    it('detects minute expressions (min, mins, minutes)', () => {
      expect(parseStepTimers('Simmer for 12 min until thickened.')).toEqual([
        { label: '12 min', durationSeconds: 720 },
      ]);
      expect(parseStepTimers('Boil for 12 minutes.')).toEqual([
        { label: '12 minutes', durationSeconds: 720 },
      ]);
    });

    it('detects compound hour and minute expressions without emitting duplicate timers', () => {
      expect(parseStepTimers('Roast for 1 hr 30 min until golden brown.')).toEqual([
        { label: '1 hr 30 min', durationSeconds: 5400 },
      ]);
      expect(parseStepTimers('Braise for 1 hour and 15 minutes.')).toEqual([
        { label: '1 hour and 15 minutes', durationSeconds: 4500 },
      ]);
      expect(parseStepTimers('Slow cook 2h 15m covered.')).toEqual([
        { label: '2h 15m', durationSeconds: 8100 },
      ]);
    });

    it('detects second and hour expressions', () => {
      expect(parseStepTimers('Whisk vigorously for 45 sec.')).toEqual([
        { label: '45 sec', durationSeconds: 45 },
      ]);
      expect(parseStepTimers('Marinate for 2 hours in the refrigerator.')).toEqual([
        { label: '2 hours', durationSeconds: 7200 },
      ]);
      expect(parseStepTimers('Simmer for 1.5 hours.')).toEqual([
        { label: '1.5 hours', durationSeconds: 5400 },
      ]);
    });

    it('detects duration ranges and uses the upper bound cleanly', () => {
      expect(parseStepTimers('Sear for 5-7 mins per side.')).toEqual([
        { label: '5-7 mins', durationSeconds: 420 },
      ]);
      expect(parseStepTimers('Rest 5–7 minutes before carving.')).toEqual([
        { label: '5–7 minutes', durationSeconds: 420 },
      ]);
      expect(parseStepTimers('Steam 10 to 12 min until tender.')).toEqual([
        { label: '10 to 12 min', durationSeconds: 720 },
      ]);
    });

    it('detects multiple timers within a single step in order', () => {
      expect(
        parseStepTimers('Brown garlic for 45 sec, then simmer 10-12 mins before resting 5 min.'),
      ).toEqual([
        { label: '45 sec', durationSeconds: 45 },
        { label: '10-12 mins', durationSeconds: 720 },
        { label: '5 min', durationSeconds: 300 },
      ]);
    });

    it('does not misparse fractional cooking measurements like 1/2 hour as 2 hours', () => {
      const timers = parseStepTimers('Let dough rise for 1/2 hour.');
      expect(timers).not.toContainEqual(expect.objectContaining({ durationSeconds: 7200 }));
    });
  });

  describe('scaleIngredientQuantity', () => {
    it('scales whole and fractional quantities cleanly without trailing zeros', () => {
      expect(scaleIngredientQuantity(2, 1)).toBe('2');
      expect(scaleIngredientQuantity(2, 0.5)).toBe('1');
      expect(scaleIngredientQuantity(1, 0.5)).toBe('0.5');
      expect(scaleIngredientQuantity(1, 1.5)).toBe('1.5');
      expect(scaleIngredientQuantity(1.5, 2)).toBe('3');
      expect(scaleIngredientQuantity(200, 1.5)).toBe('300');
    });

    it('rounds to 2 decimal places and avoids floating-point noise', () => {
      expect(scaleIngredientQuantity(0.1, 3)).toBe('0.3');
      expect(scaleIngredientQuantity(0.25, 0.5)).toBe('0.13');
      expect(scaleIngredientQuantity(1, 0.3333)).toBe('0.33');
      expect(scaleIngredientQuantity(1.25, 2)).toBe('2.5');
    });

    it('handles zero, negative, and non-finite inputs safely', () => {
      expect(scaleIngredientQuantity(0, 2)).toBe('0');
      expect(scaleIngredientQuantity(-3, 1)).toBe('0');
      expect(scaleIngredientQuantity(Number.NaN, 1)).toBe('0');
      expect(scaleIngredientQuantity(2, Number.POSITIVE_INFINITY)).toBe('0');
    });
  });

  describe('formatTimerClock', () => {
    it('formats seconds as MM:SS and H:MM:SS', () => {
      expect(formatTimerClock(0)).toBe('00:00');
      expect(formatTimerClock(45)).toBe('00:45');
      expect(formatTimerClock(60)).toBe('01:00');
      expect(formatTimerClock(720)).toBe('12:00');
      expect(formatTimerClock(5400)).toBe('1:30:00');
      expect(formatTimerClock(3665)).toBe('1:01:05');
    });
  });
});
