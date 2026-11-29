// Pure rules for the sales month ("7th to 6th"). A period is named by the month it
// starts in. Only START dates are stored, so periods can never overlap or leave a gap:
// each one ends the day before the next one starts. See plans/sales-targets.md.

export const DEFAULT_START_DAY = 7;

export interface PeriodConfig {
  /** Start day that applies from a period onwards. */
  rules: Array<{ fromKey: string; startDay: number }>;
  /** Individually moved start dates, by period key. */
  overrides: Record<string, string>;
}

export interface SalesPeriod {
  key: string; // 'YYYY-MM'
  label: string;
  startDate: string;
  endDate: string;
}

export const isPeriodKey = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

export const addDays = (day: string, count: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

export function shiftKey(key: string, months: number): string {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
}

export function startDayFor(config: PeriodConfig, key: string): number {
  const rule = [...config.rules].sort((a, b) => b.fromKey.localeCompare(a.fromKey)).find((r) => r.fromKey <= key);
  return rule?.startDay ?? DEFAULT_START_DAY;
}

const dayInMonth = (key: string, day: number) => `${key}-${String(day).padStart(2, '0')}`;

export const periodStart = (config: PeriodConfig, key: string) =>
  config.overrides[key] ?? dayInMonth(key, startDayFor(config, key));

export function getPeriod(config: PeriodConfig, key: string): SalesPeriod {
  return {
    key,
    label: new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    startDate: periodStart(config, key),
    endDate: addDays(periodStart(config, shiftKey(key, 1)), -1),
  };
}

export function keyForDate(config: PeriodConfig, day: string): string {
  const key = day.slice(0, 7);
  return day >= periodStart(config, key) ? key : shiftKey(key, -1);
}

/** The three periods of the calendar quarter the given period belongs to. */
export function quarterRange(key: string): { from: string; to: string } {
  const month = Number(key.slice(5));
  const from = shiftKey(key, -((month - 1) % 3));
  return { from, to: shiftKey(from, 2) };
}

/**
 * Moving the end of period `key` moves the start of the next one. Anything that
 * already happened is locked, so past achievement never changes.
 */
export function planEndDateChange(
  config: PeriodConfig, key: string, endDate: string, today: string,
): { error: string } | { nextKey: string; startDate: string } {
  if (!isPeriodKey(key) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || Number.isNaN(Date.parse(`${endDate}T00:00:00Z`))) {
    return { error: 'Choose a valid period and end date' };
  }
  const nextKey = shiftKey(key, 1);
  const startDate = addDays(endDate, 1);
  if (periodStart(config, nextKey) <= today) return { error: 'This period has already ended and is locked' };
  if (startDate <= today) return { error: 'The end date cannot be before today' };
  if (startDate.slice(0, 7) !== nextKey) {
    return { error: `Choose an end date from ${addDays(`${nextKey}-01`, -1)} to ${addDays(`${shiftKey(nextKey, 1)}-01`, -2)}` };
  }
  return { nextKey, startDate };
}

/** A new default start day applies from the first period that has not started either way. */
export function planStartDayChange(
  config: PeriodConfig, startDay: number, today: string,
): { error: string } | { fromKey: string } {
  // 28 is the last day every month has.
  if (!Number.isInteger(startDay) || startDay < 1 || startDay > 28) return { error: 'Start day must be between 1 and 28' };
  let key = keyForDate(config, today);
  while (periodStart(config, key) <= today || dayInMonth(key, startDay) <= today) key = shiftKey(key, 1);
  return { fromKey: key };
}
