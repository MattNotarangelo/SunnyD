import { describe, it, expect, vi } from 'vitest';
import { deriveSupplement, describeSunnyMonths, getEstimate, type MonthMinutes } from './estimate.ts';

vi.mock('../model/gridData.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../model/gridData.ts')>()),
  samplePoint: (layer: string) => (layer === 'temp' ? 3.14 : 1000),
}));

describe('getEstimate', () => {
  it('returns the exact temperature, so the card agrees with the map and chart', () => {
    const r = getEstimate({ lat: 36.5, lon: -84, month: 1, skinType: 1, coverage: 0.25 });

    expect(r.intermediate.temperature).toBe(3.14);
  });
});

function profile(minutesByMonth: Array<number | null>): MonthMinutes[] {
  return minutesByMonth.map((minutes, i) => ({ month: i + 1, minutes }));
}

describe('deriveSupplement', () => {
  it('returns no months when every month is under the threshold', () => {
    const result = deriveSupplement(profile(Array(12).fill(30)));

    expect(result.months).toEqual([]);
    expect(result.label).toBeNull();
  });

  it('flags months over 120 minutes', () => {
    const minutes = Array(12).fill(30);
    minutes[0] = 200; // Jan
    minutes[11] = 150; // Dec

    const result = deriveSupplement(profile(minutes));

    expect(result.months).toEqual([1, 12]);
    expect(result.label).toBe('Dec–Jan');
  });

  it('flags impossible (null) months', () => {
    const minutes: Array<number | null> = Array(12).fill(30);
    minutes[5] = null; // June

    const result = deriveSupplement(profile(minutes));

    expect(result.months).toEqual([6]);
    expect(result.label).toBe('June');
  });

  it('labels a contiguous winter range crossing the year boundary', () => {
    const minutes = Array(12).fill(30);
    [10, 11, 12, 1, 2].forEach((m) => {
      minutes[m - 1] = 300;
    });

    const result = deriveSupplement(profile(minutes));

    expect(result.months).toEqual([1, 2, 10, 11, 12]);
    expect(result.label).toBe('Oct–Feb');
  });

  it('names each run of months separately when there are gaps', () => {
    // Nairobi, skin type VI, winter clothing
    const nairobi = [117, 108, 108, 118, 135, 149, 146, 129, 117, 115, 120.5, 125];
    expect(deriveSupplement(profile(nairobi)).label).toBe('May–Aug, Nov–Dec');

    const crossesYearEnd = [200, 200, 30, 30, 200, 30, 30, 30, 30, 30, 200, 200];
    expect(deriveSupplement(profile(crossesYearEnd)).label).toBe('May, Nov–Feb');
  });

  it('labels all twelve months as the whole year', () => {
    const result = deriveSupplement(profile(Array(12).fill(500)));

    expect(result.months).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(result.label).toBe('the whole year');
  });
});

describe('describeSunnyMonths', () => {
  it('names the months where sun is enough and the best one', () => {
    const minutes: Array<number | null> = [300, 200, 130, 90, 50, 40, 35, 45, 100, 150, null, null];

    const result = describeSunnyMonths(profile(minutes));

    expect(result).toEqual({ label: 'Apr–Sept', best: { month: 7, minutes: 35 } });
  });

  it('names each run of months separately when there are gaps', () => {
    const nairobi = [117, 108, 108, 118, 135, 149, 146, 129, 117, 115, 120.5, 125];
    expect(describeSunnyMonths(profile(nairobi))?.label).toBe('Jan–Apr, Sept–Oct');

    const crossesYearEnd = [30, 30, 200, 200, 30, 200, 200, 200, 200, 200, 30, 30];
    expect(describeSunnyMonths(profile(crossesYearEnd))?.label).toBe('May, Nov–Feb');
  });

  it('returns null when no month is enough', () => {
    expect(describeSunnyMonths(profile(Array(12).fill(500)))).toBeNull();
  });

  it('covers the whole year when every month is enough', () => {
    const minutes = Array(12).fill(30);
    minutes[5] = 10;

    expect(describeSunnyMonths(profile(minutes))).toEqual({ label: 'the whole year', best: { month: 6, minutes: 10 } });
  });
});
