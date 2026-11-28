import { NextRequest, NextResponse } from 'next/server';
import { HRService, type HRLeaveType } from '@/services/hr-service';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { getActiveLeaveTypeNames } from '@/lib/leaveTypes';
import { isBranchManagerOrCeo, canViewCompanyWideWork } from '@/lib/roleChecks';
import { hasAnyHrPermission, isOwnEmployeeId } from '@/lib/hrAccess';
import { canCancelLeave, leaveDecisionBlocker, type LeaveSubject } from '@/lib/leaveAccess';
import { LeaveError } from '@/lib/leaveError';
import { logAudit } from '@/lib/auditLog';

const reviewStatuses = ['Approved', 'Rejected', 'Cancelled'] as const;

type ReviewStatus = typeof reviewStatuses[number];

const isReviewStatus = (value: unknown): value is ReviewStatus => (
  typeof value === 'string' && reviewStatuses.includes(value as ReviewStatus)
);

const readString = (body: Record<string, unknown>, key: string) => (
  body[key] === undefined || body[key] === null ? '' : String(body[key]).trim()
);

export async function GET(request: NextRequest) {
  const auth = requireAuth(request, ['hr.view', 'hr.self', 'hr.team.attendance_leave']);
  if (isAuthError(auth)) return auth;
  try {
    const { searchParams } = new URL(request.url);
    // hr.self-only callers are pinned to their own records, never a query-string id.
    // Team Leaders / Area Managers / Branch Managers review their team's leave, so
    // they see the team's requests (company-wide for TL/AM/DoS/CEO, own branch for BM).
    const hasHrWide = hasAnyHrPermission(auth, ['hr.view']);
    const companyWideReviewer = !hasHrWide && canViewCompanyWideWork(auth);
    const branchReviewer = !hasHrWide && !companyWideReviewer
      && (hasAnyHrPermission(auth, ['hr.team.attendance_leave']) || isBranchManagerOrCeo(auth));
    const canSeeOthers = hasHrWide || companyWideReviewer || branchReviewer;
    const employeeId = canSeeOthers ? (searchParams.get('employee_id') || undefined) : String(auth.id);
    const year = Number.parseInt(searchParams.get('year') || String(new Date().getFullYear()), 10);
    const requests = await HRService.listLeaveManagementRequests({
      employeeId,
      status: searchParams.get('status') || undefined,
      year,
      limit: Number.parseInt(searchParams.get('limit') || '100', 10),
      branch: branchReviewer ? Number(auth.branch || 0) : undefined,
    });
    const balances = await HRService.getLeaveBalances(employeeId, year);

    // Each row says what this user may do with it, so screens don't repeat the rules.
    const actionable = (requests as Array<LeaveSubject & Record<string, unknown>>).map((row) => ({
      ...row,
      can_decide: leaveDecisionBlocker(auth, row) === null,
      can_cancel: canCancelLeave(auth, row),
    }));

    return NextResponse.json({
      requests: actionable,
      balances,
      entitlements: await HRService.getLeaveEntitlements(),
      legalBasis: 'UAE Labour Law leave entitlement tracking',
    });
  } catch (error) {
    console.error('Failed to fetch HR leave management data:', error);
    return NextResponse.json({ error: 'Failed to fetch HR leave management data' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = requireAuth(request, ['hr.create', 'hr.self']);
  if (isAuthError(auth)) return auth;
  try {
    const body = await request.json() as Record<string, unknown>;
    const employeeId = readString(body, 'employee_id');
    const startDate = readString(body, 'start_date');
    const endDate = readString(body, 'end_date');

    const leaveTypes = await getActiveLeaveTypeNames();
    const leaveType = typeof body.leave_type === 'string' ? body.leave_type : '';

    if (!employeeId) return NextResponse.json({ error: 'employee_id is required' }, { status: 400 });
    if (!hasAnyHrPermission(auth, ['hr.create']) && !isOwnEmployeeId(auth, employeeId)) {
      return NextResponse.json({ error: 'You can only access your own HR records' }, { status: 403 });
    }
    if (!leaveTypes.includes(leaveType)) return NextResponse.json({ error: 'leave_type is invalid' }, { status: 400 });
    if (!startDate) return NextResponse.json({ error: 'start_date is required' }, { status: 400 });
    if (!endDate) return NextResponse.json({ error: 'end_date is required' }, { status: 400 });

    const created = await HRService.applyLeave({
      employee_id: employeeId,
      manager_id: readString(body, 'manager_id') || null,
      leave_type: leaveType as HRLeaveType,
      start_date: startDate,
      end_date: endDate,
      reason: readString(body, 'reason') || null,
      document_url: readString(body, 'document_url') || null,
      early_leave_time: readString(body, 'early_leave_time') || null,
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to apply HR leave';
    console.error('Failed to apply HR leave:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

// Approve / reject (one decision is final) or cancel. The reviewer is always the
// signed-in user; who may decide is enforced in HRService via lib/leaveAccess.
export async function PUT(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const body = await request.json() as Record<string, unknown>;
    const leaveId = readString(body, 'leave_id');
    // `manager_status` is what older screens send; both mean the final decision.
    const decision = body.status ?? body.manager_status;
    const comment = readString(body, 'review_notes') || readString(body, 'manager_comment') || null;

    if (!leaveId) return NextResponse.json({ error: 'leave_id is required' }, { status: 400 });
    if (!isReviewStatus(decision)) return NextResponse.json({ error: 'status must be Approved, Rejected, or Cancelled' }, { status: 400 });

    const updated = decision === 'Cancelled'
      ? await HRService.cancelLeave({ leaveId, actor: auth, comment })
      : await HRService.decideLeave({ leaveId, decision, reviewer: auth, comment });

    await logAudit({
      entityType: 'leave_request',
      entityId: leaveId,
      action: `leave_${decision.toLowerCase()}`,
      summary: `Leave request ${decision.toLowerCase()} by ${auth.name || auth.id}`,
      actorId: auth.id,
      actorRole: auth.roleName || auth.type || null,
      after: { status: decision, comment },
    });
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof LeaveError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Failed to review HR leave:', error);
    return NextResponse.json({ error: 'Failed to update the leave request' }, { status: 500 });
  }
}

// Comp Off has no automatic accrual (see HRService.syncLeaveBalance) - this
// is the only way its balance becomes non-zero. Gated to hr.update (not
// hr.team.attendance_leave) so the manager-tier roles that can approve their
// team's leave don't also gain the ability to grant arbitrary paid-leave days.
export async function PATCH(request: NextRequest) {
  const auth = requireAuth(request, ['hr.update']);
  if (isAuthError(auth)) return auth;
  try {
    const body = await request.json() as Record<string, unknown>;
    const employeeId = readString(body, 'employee_id');
    const days = Number(body.days);
    const year = Number.parseInt(String(body.year || new Date().getFullYear()), 10);

    if (!employeeId) return NextResponse.json({ error: 'employee_id is required' }, { status: 400 });
    if (!Number.isFinite(days) || days <= 0) return NextResponse.json({ error: 'days must be a positive number' }, { status: 400 });

    const balances = await HRService.creditCompensatoryLeave(employeeId, days, year);
    return NextResponse.json({ balances });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to credit Comp Off days';
    console.error('Failed to credit Comp Off days:', error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = requireAuth(request, ['hr.delete']);
  if (isAuthError(auth)) return auth;
  try {
    const { searchParams } = new URL(request.url);
    const leaveId = searchParams.get('leave_id');
    if (!leaveId) {
      return NextResponse.json({ error: 'leave_id is required' }, { status: 400 });
    }
    await HRService.deleteLeaveRequest(leaveId);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to delete HR leave request:', error);
    return NextResponse.json({ error: 'Failed to delete HR leave request' }, { status: 500 });
  }
}
