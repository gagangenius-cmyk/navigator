import { describe, expect, it } from 'vitest';
import { LOSS_REASONS, REMOVE_REASONS, summarizeProjections, validateReason, type ReportRow } from '@/lib/projections';
import { canViewProjectionReport } from '@/lib/roleChecks';
import { canAccessAdminPath } from '@/lib/roleAccess';

describe('reasons', () => {
  it('requires a listed reason, and an explanation for Other', () => {
    expect(validateReason('', '')).toMatch(/Choose/);
    expect(validateReason('Because', '')).toMatch(/Choose/);
    expect(validateReason('Price / budget', '')).toBeNull();
    expect(validateReason('Other', ' ')).toMatch(/Explain/);
    expect(validateReason('Other', 'moved abroad')).toBeNull();
    expect(validateReason('Added by mistake', '', LOSS_REASONS)).toMatch(/Choose/);
    expect(validateReason('Added by mistake', '', REMOVE_REASONS)).toBeNull();
  });
});

describe('report totals', () => {
  const row = (status: ReportRow['status'], amount: number, extra: Partial<ReportRow> = {}): ReportRow =>
    ({ employeeId: 1, employeeName: 'A', amount, date: '2026-12-10', status, closeReason: null, delayCount: 0, ...extra });
  const s = summarizeProjections([
    row('won', 1000.1),
    row('lost', 500, { closeReason: 'Price / budget' }),
    row('lost', 200),
    row('open', 300, { date: '2026-11-01', delayCount: 1 }),
    row('open', 400, { employeeId: 2, employeeName: 'B' }),
    row('cancelled', 9999),
  ], '2026-12-01');

  it('leaves removed entries out and counts missed open ones', () => {
    expect(s.total).toEqual({ count: 5, amount: 2400.1 });
    expect(s.missed).toEqual({ count: 1, amount: 300 });
    expect(s.winRate).toBe(33);
    expect(s.delayed).toBe(1);
  });
  it('groups loss reasons and counselors', () => {
    expect(s.reasons).toEqual([{ reason: 'Price / budget', count: 1, amount: 500 }, { reason: 'Not recorded', count: 1, amount: 200 }]);
    expect(s.counselors.map((c) => [c.name, c.total.count, c.winRate])).toEqual([['A', 4, 33], ['B', 1, null]]);
  });
});

describe('who sees the report', () => {
  const path = '/admin/reports/sales-projections';
  it('CEO, Director of Sales and Team Leader only', () => {
    for (const user of [
      { roleName: 'CEO', type: 'director', permissions: ['all'] },
      { roleName: 'Director of Sales', type: 'director_of_sales', permissions: ['reports.view'] },
      { roleName: 'Team Leader', type: 'team_leader', permissions: ['reports.view'] },
    ]) {
      expect(canViewProjectionReport(user)).toBe(true);
      expect(canAccessAdminPath(user, path)).toBe(true);
    }
    for (const user of [
      { roleName: 'Senior Immigration Advisor', type: 'senior_immigration_advisor', permissions: ['reports.view', 'sales.view'] },
      { roleName: 'Accounts', type: 'accounts', permissions: ['reports.view', 'finance.view'] },
      { roleName: 'HR', type: 'hr', permissions: ['all'] },
    ]) {
      expect(canViewProjectionReport(user)).toBe(false);
      expect(canAccessAdminPath(user, path)).toBe(false);
    }
  });
});
