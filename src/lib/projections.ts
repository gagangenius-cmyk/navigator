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

// ---- Why a projection did not come in ----
export const LOSS_REASONS = [
  'Price / budget',
  'Chose another consultancy',
  'Client not responding',
  'Client not eligible',
  'Documents or funds not ready',
  'Client postponed',
  'Client no longer interested',
  'Other',
] as const;
export const REMOVE_REASONS = ['Added by mistake', 'Duplicate entry', 'Other'] as const;

export const MAX_REASON_NOTE = 500;

/** Lost, removed and missed-date changes all need a listed reason; "Other" must be explained. */
export function validateReason(reason: unknown, note: unknown, list: readonly string[] = LOSS_REASONS): string | null {
  const value = String(reason || '');
  if (!list.includes(value)) return 'Choose a reason.';
  if (value === 'Other' && String(note || '').trim().length < 3) return 'Explain the reason.';
  if (String(note || '').length > MAX_REASON_NOTE) return 'The explanation is too long.';
  return null;
}

/** An open projection whose expected date has gone by: the sale did not come in when promised. */
export const isMissed = (row: { status: ProjectionStatus; date: string }, today: string) => row.status === 'open' && row.date < today;

export interface ReportTotals { count: number; amount: number }
export interface ReportGroup {
  total: ReportTotals;
  open: ReportTotals;
  missed: ReportTotals;
  won: ReportTotals;
  lost: ReportTotals;
  /** Won as a share of won + lost, in percent; null until one of them exists. */
  winRate: number | null;
  delayed: number;
}
export interface ReportRow {
  employeeId: number;
  employeeName: string | null;
  amount: number | string;
  date: string;
  status: ProjectionStatus;
  closeReason: string | null;
  delayCount: number;
}
export interface ReportSummary extends ReportGroup {
  reasons: Array<{ reason: string; count: number; amount: number }>;
  counselors: Array<ReportGroup & { employeeId: number; name: string }>;
}

export const NO_REASON = 'Not recorded';

function group(rows: ReportRow[], today: string): ReportGroup {
  const sum = (list: ReportRow[]): ReportTotals => ({ count: list.length, amount: list.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) / 100 });
  // Removed entries were mistakes, so they are not part of what was projected.
  const real = rows.filter((r) => r.status !== 'cancelled');
  const won = real.filter((r) => r.status === 'won');
  const lost = real.filter((r) => r.status === 'lost');
  return {
    total: sum(real),
    open: sum(real.filter((r) => r.status === 'open')),
    missed: sum(real.filter((r) => isMissed(r, today))),
    won: sum(won),
    lost: sum(lost),
    winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : null,
    delayed: real.filter((r) => Number(r.delayCount) > 0).length,
  };
}

/** Totals, loss reasons and per-counselor figures for rows of ONE currency. */
export function summarizeProjections(rows: ReportRow[], today: string): ReportSummary {
  const reasons = new Map<string, { count: number; cents: number }>();
  const people = new Map<number, ReportRow[]>();
  for (const row of rows) {
    people.set(row.employeeId, [...(people.get(row.employeeId) || []), row]);
    if (row.status !== 'lost') continue;
    const key = row.closeReason || NO_REASON;
    const entry = reasons.get(key) || { count: 0, cents: 0 };
    entry.count += 1;
    entry.cents += Math.round(Number(row.amount) * 100);
    reasons.set(key, entry);
  }
  return {
    ...group(rows, today),
    reasons: [...reasons].map(([reason, v]) => ({ reason, count: v.count, amount: v.cents / 100 })).sort((a, b) => b.count - a.count || b.amount - a.amount),
    counselors: [...people].map(([employeeId, list]) => ({ employeeId, name: list[0].employeeName || 'Unassigned', ...group(list, today) }))
      .sort((a, b) => b.total.amount - a.total.amount),
  };
}
