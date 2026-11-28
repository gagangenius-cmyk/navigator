import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { getLeavePolicy, validatePolicy } from '@/lib/leaveTypes';
import { logAudit } from '@/lib/auditLog';
import type { User } from '@/lib/auth';

// Backs every leave-type dropdown and the policy table, from the database.
const canManage = (user: User) => Boolean(user.permissions?.includes('all') || user.permissions?.includes('hr.config'));

export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;

  try {
    const manage = canManage(auth);
    const policy = await getLeavePolicy({ includeInactive: manage });
    const departments = await sequelize.query<{ id: number; name: string }>(
      'SELECT id, name FROM crm_department WHERE status = 1 ORDER BY id', { type: QueryTypes.SELECT },
    );
    return NextResponse.json({
      leaveTypes: policy.filter((p) => p.active).map((p) => p.name),
      policy,
      departments,
      canManagePolicy: manage,
    });
  } catch (error) {
    console.error('Failed to fetch leave types:', error);
    return NextResponse.json({ error: 'Failed to fetch leave types' }, { status: 500 });
  }
}

/** Adds a leave type (no id) or edits one's days, pay category, notes and whether it is offered. */
export async function PUT(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!canManage(auth)) return NextResponse.json({ error: 'Only HR or the CEO can change leave policy' }, { status: 403 });

  try {
    const body = await request.json().catch(() => ({}));
    const problem = validatePolicy(body);
    if (problem) return NextResponse.json({ error: problem }, { status: 422 });
    const values = {
      days: Number(body.entitlementDays),
      category: String(body.category),
      notes: String(body.notes || '').trim(),
      status: body.active === false ? 0 : 1,
    };
    const id = Number(body.id || 0);
    const existing = await getLeavePolicy({ includeInactive: true });

    if (id) {
      // The name is never changed: past requests and balances refer to it.
      const current = existing.find((p) => p.id === id);
      if (!current) return NextResponse.json({ error: 'Leave type not found' }, { status: 404 });
      await sequelize.query(
        'UPDATE crm_leave_type SET entitlement_days = :days, pay_category = :category, notes = :notes, status = :status WHERE id = :id',
        { replacements: { ...values, id } },
      );
      await logAudit({ entityType: 'leave_policy', entityId: id, action: 'leave_policy_changed', summary: `Leave policy changed: ${current.name}`, actorId: auth.id, actorRole: auth.roleName || auth.type || null, before: { ...current }, after: values });
    } else {
      const name = String(body.name || '').trim();
      if (name.length < 3 || name.length > 80) return NextResponse.json({ error: 'Give the leave type a name of 3 to 80 characters' }, { status: 422 });
      if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) return NextResponse.json({ error: 'A leave type with this name already exists' }, { status: 409 });
      await sequelize.query(
        'INSERT INTO crm_leave_type (name, status, entitlement_days, pay_category, notes) VALUES (:name, :status, :days, :category, :notes)',
        { replacements: { ...values, name } },
      );
      await logAudit({ entityType: 'leave_policy', entityId: name, action: 'leave_type_added', summary: `Leave type added: ${name}`, actorId: auth.id, actorRole: auth.roleName || auth.type || null, after: values });
    }
    return NextResponse.json({ success: true, policy: await getLeavePolicy({ includeInactive: true }) });
  } catch (error) {
    console.error('Failed to save leave policy:', error);
    return NextResponse.json({ error: 'Failed to save leave policy' }, { status: 500 });
  }
}
