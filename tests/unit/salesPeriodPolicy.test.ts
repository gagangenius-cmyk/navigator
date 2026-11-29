import { describe, expect, it } from 'vitest';
import {
  getPeriod, keyForDate, periodStart, planEndDateChange, planStartDayChange, quarterRange, shiftKey,
  type PeriodConfig,
} from '@/lib/salesPeriodPolicy';
import { isConvertedLead } from '@/lib/leadConversion';

const seven: PeriodConfig = { rules: [{ fromKey: '2000-01', startDay: 7 }], overrides: {} };
const today = '2026-11-30';

describe('sales periods, 7th to 6th', () => {
  it('runs from the 7th to the 6th of the next month', () => {
    expect(getPeriod(seven, '2026-11')).toMatchObject({ startDate: '2026-11-07', endDate: '2026-12-06', label: 'November 2026' });
    expect(getPeriod(seven, '2026-12')).toMatchObject({ startDate: '2026-12-07', endDate: '2027-01-06' });
  });
  it('puts the 6th in the old period and the 7th in the new one', () => {
    expect(keyForDate(seven, '2026-12-06')).toBe('2026-11');
    expect(keyForDate(seven, '2026-12-07')).toBe('2026-12');
    expect(keyForDate(seven, '2027-01-01')).toBe('2026-12');
  });
  it('never leaves a gap or an overlap, even with moved dates and a new start day', () => {
    const config: PeriodConfig = {
      rules: [{ fromKey: '2000-01', startDay: 7 }, { fromKey: '2027-03', startDay: 9 }],
      overrides: { '2027-01': '2027-01-12' },
    };
    for (let i = 0; i < 18; i += 1) {
      const key = shiftKey('2026-10', i);
      const next = periodStart(config, shiftKey(key, 1));
      expect(new Date(`${getPeriod(config, key).endDate}T00:00:00Z`).getTime() + 86_400_000).toBe(Date.parse(`${next}T00:00:00Z`));
    }
    expect(getPeriod(config, '2026-12').endDate).toBe('2027-01-11');
    expect(getPeriod(config, '2027-03').startDate).toBe('2027-03-09');
  });
  it('groups a calendar quarter', () => {
    expect(quarterRange('2026-11')).toEqual({ from: '2026-10', to: '2026-12' });
    expect(quarterRange('2027-01')).toEqual({ from: '2027-01', to: '2027-03' });
  });
});

describe('what the CEO may change', () => {
  it('can move the end of the running period', () => {
    expect(planEndDateChange(seven, '2026-11', '2026-12-08', today)).toEqual({ nextKey: '2026-12', startDate: '2026-12-09' });
  });
  it('locks periods that have ended and never moves an end into the past', () => {
    expect(planEndDateChange(seven, '2026-10', '2026-12-08', today)).toHaveProperty('error');
    expect(planEndDateChange(seven, '2026-11', '2026-11-20', today)).toHaveProperty('error');
  });
  it('keeps each period inside its months', () => {
    expect(planEndDateChange(seven, '2026-11', '2027-02-01', today)).toHaveProperty('error');
    expect(planEndDateChange(seven, '2026-11', 'not-a-date', today)).toHaveProperty('error');
  });
  it('applies a new start day only from periods that have not started', () => {
    expect(planStartDayChange(seven, 9, today)).toEqual({ fromKey: '2026-12' });
    expect(planStartDayChange(seven, 5, '2026-12-05')).toEqual({ fromKey: '2027-01' });
    expect(planStartDayChange(seven, 31, today)).toHaveProperty('error');
  });
});

describe('converted lead', () => {
  it('counts signed, paid or won', () => {
    expect(isConvertedLead('agreement_generated', null)).toBe(true);
    expect(isConvertedLead('Enrolled', null)).toBe(true);
    expect(isConvertedLead('opportunity_created', 'qualified', 9000)).toBe(true);
    expect(isConvertedLead('New', 'won')).toBe(true);
    expect(isConvertedLead('Hot', 'qualified', 0)).toBe(false);
  });
});
