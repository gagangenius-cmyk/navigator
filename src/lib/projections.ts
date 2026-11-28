// Sales projections: what a counselor says a lead will buy, and by when.
// Pure rules shared by browser and server. Dates are UAE calendar days.

export type ProjectionStatus = 'open' | 'won' | 'lost' | 'cancelled';

export interface ProjectionPeriods {
  today: string;
  weekStart: string; // Monday
  weekEnd: string; // Sunday
  monthStart: string;
  monthEnd: string;
}

export const MAX_PROJECTION_AMOUNT = 100_000_000;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

export function projectionPeriods(today: string): ProjectionPeriods {
  const date = utc(today);
  const fromMonday = (date.getUTCDay() + 6) % 7;
  const day = 24 * 60 * 60 * 1000;
  return {
    today,
    weekStart: iso(new Date(date.getTime() - fromMonday * day)),
    weekEnd: iso(new Date(date.getTime() + (6 - fromMonday) * day)),
    monthStart: `${today.slice(0, 7)}-01`,
    monthEnd: iso(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))),
  };
}

/** Returns the first problem with a new or edited projection, or null. */
export function validateProjection(amount: unknown, date: unknown, today: string): string | null {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return 'Enter the projection amount.';
  if (value > MAX_PROJECTION_AMOUNT) return 'The projection amount is too large.';
  const text = String(date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(utc(text).getTime()) || iso(utc(text)) !== text) {
    return 'Choose when you expect the sale.';
  }
  if (text < today) return 'The expected date cannot be in the past.';
  return null;
}

export interface ProjectionTotals {
  count: number;
  amount: number;
  wonCount: number;
  wonAmount: number;
}

export interface ProjectionBuckets {
  today: ProjectionTotals;
  week: ProjectionTotals;
  month: ProjectionTotals;
  overdue: ProjectionTotals;
  later: ProjectionTotals;
}

const emptyTotals = (): ProjectionTotals => ({ count: 0, amount: 0, wonCount: 0, wonAmount: 0 });

/**
 * Today / week / month count everything projected for that period (still open or
 * already won), so a target doesn't shrink when a day passes. Lost and removed
 * projections are left out. Amounts are summed in cents.
 */
export function bucketProjections(
  rows: Array<{ amount: number | string; date: string; status: ProjectionStatus }>,
  periods: ProjectionPeriods,
): ProjectionBuckets {
  const buckets: ProjectionBuckets = { today: emptyTotals(), week: emptyTotals(), month: emptyTotals(), overdue: emptyTotals(), later: emptyTotals() };
  for (const row of rows) {
    if (row.status !== 'open' && row.status !== 'won') continue;
    const cents = Math.round(Number(row.amount) * 100);
    const hit: Array<keyof ProjectionBuckets> = [];
    if (row.date === periods.today) hit.push('today');
    if (row.date >= periods.weekStart && row.date <= periods.weekEnd) hit.push('week');
    if (row.date >= periods.monthStart && row.date <= periods.monthEnd) hit.push('month');
    if (row.status === 'open' && row.date < periods.today) hit.push('overdue');
    if (row.status === 'open' && row.date > periods.monthEnd) hit.push('later');
    for (const key of hit) {
      buckets[key].count += 1;
      buckets[key].amount += cents;
      if (row.status === 'won') {
        buckets[key].wonCount += 1;
        buckets[key].wonAmount += cents;
      }
    }
  }
  for (const totals of Object.values(buckets)) {
    totals.amount /= 100;
    totals.wonAmount /= 100;
  }
  return buckets;
}
