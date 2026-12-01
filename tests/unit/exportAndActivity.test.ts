import { describe, expect, it } from 'vitest';
import { canExportData } from '@/lib/roleChecks';
import { isExportRequest } from '@/lib/exportPolicy';
import { mergeAttendance } from '@/lib/activityReport';

const user = (roleName: string, type: string) => ({ roleName, type });

describe('who may export', () => {
  it('allows CEO, Director of Sales, Accounts and HR', () => {
    for (const u of [user('CEO', 'director'), user('Director of Sales', 'director_of_sales'), user('Accounts', 'accounts'), user('HR', 'hr')]) {
      expect(canExportData(u)).toBe(true);
    }
  });
  it('refuses counselors, team leaders, operations and unknown roles', () => {
    for (const u of [
      user('Senior Immigration Advisor', 'senior_immigration_advisor'), user('Immigration Advisor', 'immigration_advisor'),
      user('Team Leader', 'team_leader'), user('Operations', 'operations'), user('Sales Counsellor', 'sales'), user('New Role', ''),
    ]) {
      expect(canExportData(u)).toBe(false);
    }
    expect(canExportData(null)).toBe(false);
  });
});

describe('which requests are exports', () => {
  const check = (method: string, url: string) => {
    const u = new URL(url, 'http://x');
    return isExportRequest(method, u.pathname, u.searchParams);
  };
  it('catches every export endpoint', () => {
    expect(check('GET', '/api/admin/dashboard/daily-work/export?format=xlsx')).toBe(true);
    expect(check('GET', '/api/admin/reports/sales-projections?format=csv')).toBe(true);
    expect(check('GET', '/api/template-sends/7/items?format=csv')).toBe(true);
    expect(check('GET', '/api/leads?exportType=excel')).toBe(true);
    expect(check('GET', '/api/leads?exportType=none&exportType=excel')).toBe(true);
    expect(check('POST', '/api/reports/generate')).toBe(true);
    expect(check('POST', '/api/reports/lead-source-analytics')).toBe(true);
    expect(check('GET', '/api/admin/user-activity?view=log&format=csv')).toBe(true);
  });
  it('leaves normal screens alone', () => {
    expect(check('GET', '/api/leads?page=1')).toBe(false);
    expect(check('GET', '/api/admin/reports/sales-projections')).toBe(false);
    expect(check('GET', '/api/reports/generate')).toBe(false);
    expect(check('GET', '/api/reports/lead-source-analytics')).toBe(false);
    expect(check('GET', '/api/admin/dashboard/daily-work?days=1')).toBe(false);
  });
});

describe('attendance rows', () => {
  const people = [{ id: 1, name: 'A', role: 'x' }, { id: 2, name: 'B', role: 'y' }];
  it('lists absent people once tracking has begun, but invents nothing before it', () => {
    const rows = mergeAttendance(people, ['2026-11-30', '2026-12-01'], '2026-12-01',
      [{ employeeId: 1, date: '2026-12-01', firstSeen: 'f', lastSeen: 'l', activeSeconds: '120', offHoursSeconds: 0 }],
      [{ employeeId: 1, date: '2026-12-01', signIn: 'i', signOut: null, signIns: '2' }],
      [{ employeeId: 2, date: '2026-11-30', leads: 3, statusChanges: 1, remarks: 2, followUps: 0 }]);
    expect(rows.map((r) => `${r.date}:${r.name}:${r.activeSeconds}:${r.signIns}:${r.leads}`)).toEqual([
      '2026-12-01:A:120:2:0', '2026-12-01:B:0:0:0', '2026-11-30:B:0:0:3',
    ]);
  });
});
