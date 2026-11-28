import { describe, expect, it } from 'vitest';
import { canCancelLeave, leaveDecisionBlocker } from '@/lib/leaveAccess';

const user = (id: number, roleName: string, type: string, permissions: string[], branch = 2) =>
  ({ id, roleName, type, permissions, branch, role: 99 }) as never;

const ceo = user(1, 'CEO', 'director', ['all']);
const hr = user(2, 'HR', 'hr', ['hr.view', 'hr.update']);
const teamLeader = user(3, 'Team Leader', 'team_leader', ['hr.team.attendance_leave']);
const branchManager = user(4, 'Branch Manager', 'branch_manager', ['hr.team.attendance_leave']);
const advisor = user(5, 'Immigration Advisor', 'immigration_advisor', ['hr.self']);
const pending = { employee_id: '40', status: 'Pending', branch: 2 };

describe('who may approve or reject', () => {
  it('lets CEO, HR and Team Leader decide a pending request', () => {
    for (const reviewer of [ceo, hr, teamLeader]) expect(leaveDecisionBlocker(reviewer, pending)).toBeNull();
  });
  it('refuses ordinary staff', () => expect(leaveDecisionBlocker(advisor, pending)).toMatch(/permission/));
  it('never lets anyone decide their own leave', () => {
    expect(leaveDecisionBlocker(ceo, { ...pending, employee_id: '1' })).toMatch(/own/);
    expect(leaveDecisionBlocker(teamLeader, { ...pending, employee_id: 3 })).toMatch(/own/);
  });
  it('refuses a request that was already decided', () => {
    for (const status of ['Approved', 'Rejected', 'Cancelled']) {
      expect(leaveDecisionBlocker(ceo, { ...pending, status })).toMatch(/already/);
    }
  });
  it('keeps a branch manager to their own branch', () => {
    expect(leaveDecisionBlocker(branchManager, pending)).toBeNull();
    expect(leaveDecisionBlocker(branchManager, { ...pending, branch: 7 })).toMatch(/branch/);
  });
});

describe('who may cancel', () => {
  it('lets an employee withdraw only their own pending request', () => {
    expect(canCancelLeave(advisor, { ...pending, employee_id: '5' })).toBe(true);
    expect(canCancelLeave(advisor, pending)).toBe(false);
    expect(canCancelLeave(advisor, { employee_id: '5', status: 'Approved' })).toBe(false);
  });
  it('lets only CEO or HR undo an approved leave', () => {
    const approved = { ...pending, status: 'Approved' };
    expect(canCancelLeave(ceo, approved)).toBe(true);
    expect(canCancelLeave(hr, approved)).toBe(true);
    expect(canCancelLeave(teamLeader, approved)).toBe(false);
    expect(canCancelLeave(ceo, { ...approved, status: 'Rejected' })).toBe(false);
  });
});
