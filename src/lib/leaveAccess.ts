// Who may decide or cancel a leave request. One decision by an authorised
// reviewer is final. Pure rules, shared by the API and unit tests; the UI only
// shows what the API says is allowed.
import type { User } from '@/lib/auth';
import { canViewCompanyWideWork, isBranchManagerOrCeo, isCeo } from '@/lib/roleChecks';

export interface LeaveSubject {
  employee_id: string | number;
  status: string;
  branch?: number | null;
}

const has = (user: User, permission: string) =>
  Boolean(user.permissions?.includes('all') || user.permissions?.includes(permission));

const isOwn = (user: User, leave: LeaveSubject) => String(leave.employee_id) === String(user.id);

/** Why this user can't approve or reject the request, or null when they can. */
export function leaveDecisionBlocker(user: User, leave: LeaveSubject): string | null {
  if (leave.status !== 'Pending') return `This request was already ${leave.status.toLowerCase()}.`;
  if (isOwn(user, leave)) return 'You cannot approve or reject your own leave request.';
  // CEO and HR (hr.update, which Director of Sales also holds) decide for anyone.
  if (isCeo(user) || has(user, 'hr.update')) return null;
  // Team Leader / Area Manager review company-wide.
  if (canViewCompanyWideWork(user)) return null;
  if (has(user, 'hr.team.attendance_leave')) {
    if (isBranchManagerOrCeo(user) && Number(leave.branch || 0) !== Number(user.branch || 0)) {
      return 'You can only decide leave for staff in your own branch.';
    }
    return null;
  }
  return 'You do not have permission to approve or reject leave.';
}

/**
 * Cancelling: an employee may withdraw their own request while it is pending;
 * undoing an approved leave (which also clears its attendance entries) is for
 * the CEO or HR.
 */
export function canCancelLeave(user: User, leave: LeaveSubject): boolean {
  if (leave.status === 'Pending') return isOwn(user, leave) || isCeo(user) || has(user, 'hr.update');
  if (leave.status === 'Approved') return !isOwn(user, leave) && (isCeo(user) || has(user, 'hr.update'));
  return false;
}
