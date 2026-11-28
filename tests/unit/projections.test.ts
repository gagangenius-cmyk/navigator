import { describe, expect, it } from 'vitest';
import { bucketProjections, projectionPeriods, validateProjection } from '@/lib/projections';

describe('periods', () => {
  it('runs Monday to Sunday and covers the whole month', () => {
    expect(projectionPeriods('2026-11-29')).toEqual({
      today: '2026-11-29', weekStart: '2026-11-23', weekEnd: '2026-11-29', monthStart: '2026-11-01', monthEnd: '2026-11-30',
    });
    expect(projectionPeriods('2026-11-30').weekStart).toBe('2026-11-30');
    expect(projectionPeriods('2027-02-10').monthEnd).toBe('2027-02-28');
  });
});

describe('validation', () => {
  const today = '2026-11-29';
  it('needs a positive amount and a real, current date', () => {
    expect(validateProjection(5000, today, today)).toBeNull();
    expect(validateProjection(0, today, today)).toMatch(/amount/);
    expect(validateProjection('abc', today, today)).toMatch(/amount/);
    expect(validateProjection(10, '2026-11-28', today)).toMatch(/past/);
    expect(validateProjection(10, '2026-02-30', today)).toMatch(/when/);
    expect(validateProjection(10, '', today)).toMatch(/when/);
  });
});

describe('buckets', () => {
  const periods = projectionPeriods('2026-11-18'); // Wednesday
  const totals = bucketProjections([
    { amount: '100.10', date: '2026-11-18', status: 'open' },
    { amount: 200.2, date: '2026-11-20', status: 'open' },
    { amount: 300, date: '2026-11-05', status: 'open' }, // missed
    { amount: 400, date: '2026-11-16', status: 'won' },
    { amount: 500, date: '2026-12-10', status: 'open' },
    { amount: 999, date: '2026-11-18', status: 'lost' },
    { amount: 999, date: '2026-11-18', status: 'cancelled' },
  ], periods);

  it('counts open and won in their period, never lost or removed', () => {
    expect(totals.today).toMatchObject({ count: 1, amount: 100.1 });
    expect(totals.week).toMatchObject({ count: 3, amount: 700.3, wonCount: 1, wonAmount: 400 });
    expect(totals.month).toMatchObject({ count: 4, amount: 1000.3, wonAmount: 400 });
  });
  it('shows missed and later ones separately', () => {
    expect(totals.overdue).toMatchObject({ count: 1, amount: 300 });
    expect(totals.later).toMatchObject({ count: 1, amount: 500 });
  });
});
