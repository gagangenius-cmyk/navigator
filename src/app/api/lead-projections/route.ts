import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { assertLeadAccess } from '@/lib/leadAccess';
import { resolveBranchCurrency } from '@/lib/branchCurrency';
import { dubaiToday } from '@/lib/dubaiDate';
import { logAudit } from '@/lib/auditLog';
import { addLeadRemark, logLeadRemark, type LeadRemarkAction } from '@/lib/leadRemarks';
import { LOSS_REASONS, REMOVE_REASONS, validateProjection, validateReason } from '@/lib/projections';
import { ensureProjectionTable, findProjections } from '@/lib/projectionsServer';
import type { User } from '@/lib/auth';

const PERMISSIONS = ['all', 'leads.view', 'leads.update', 'sales.view', 'sales.create', 'sales.update'];
const allowed = (user: User) => PERMISSIONS.some((p) => user.permissions?.includes(p));
const forbidden = () => NextResponse.json({ error: 'You do not have permission to use sales projections' }, { status: 403 });

// The lead's remark history shows who projected what.
async function record(user: User, leadId: number, action: LeadRemarkAction, remark: string, amount: number) {
  await logLeadRemark({
    leadId, action, remark, newValue: String(amount),
    actorId: Number(user.id), actorRole: user.roleName || user.type,
  });
}

/** GET ?leadId=1 → that lead's open projection; without it, every open projection the user may see. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!allowed(auth)) return forbidden();
  try {
    const leadId = Number(request.nextUrl.searchParams.get('leadId') || 0);
    if (leadId) {
      const denied = await assertLeadAccess(auth, leadId);
      if (denied) return denied;
      await ensureProjectionTable();
      const [projection] = await sequelize.query(
        `SELECT id, amount, currency, DATE_FORMAT(projected_date, '%Y-%m-%d') AS date, note
         FROM crm_lead_projections WHERE lead_id = :leadId AND status = 'open' ORDER BY id DESC LIMIT 1`,
        { replacements: { leadId }, type: QueryTypes.SELECT },
      );
      const [lead] = await sequelize.query<{ branch: number | null }>(
        'SELECT branch FROM crm_forum_leads WHERE id = :leadId', { replacements: { leadId }, type: QueryTypes.SELECT },
      );
      const currency = await resolveBranchCurrency(lead?.branch ?? null);
      return NextResponse.json({ projection: projection || null, currencyCode: currency?.currencyCode || 'AED' });
    }
    const rows = await findProjections(auth, `p.status = 'open'`);
    return NextResponse.json({ projections: rows });
  } catch (error) {
    console.error('Error loading projections:', error);
    return NextResponse.json({ error: 'Failed to load the projection' }, { status: 500 });
  }
}

/** Creates the lead's projection, or changes the open one. */
export async function PUT(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!allowed(auth)) return forbidden();
  try {
    const body = await request.json().catch(() => ({}));
    const leadId = Number(body.leadId || 0);
    if (!leadId) return NextResponse.json({ error: 'leadId is required' }, { status: 400 });
    const denied = await assertLeadAccess(auth, leadId);
    if (denied) return denied;
    const invalid = validateProjection(body.amount, body.date, dubaiToday());
    if (invalid) return NextResponse.json({ error: invalid }, { status: 422 });

    const amount = Math.round(Number(body.amount) * 100) / 100;
    const date = String(body.date);
    const note = String(body.note || '').trim().slice(0, 500) || null;
    await ensureProjectionTable();

    const delayReason = String(body.delayReason || '');
    const delayNote = String(body.delayNote || '').trim().slice(0, 500);
    const today = dubaiToday();

    const result = await sequelize.transaction(async (transaction) => {
      // Locking the lead keeps it to one open projection when two people save together.
      const [lead] = await sequelize.query<{ branch: number | null; assignTo: number | null; Counsilor: number | null }>(
        'SELECT branch, assignTo, Counsilor FROM crm_forum_leads WHERE id = :leadId FOR UPDATE',
        { replacements: { leadId }, type: QueryTypes.SELECT, transaction },
      );
      if (!lead) return null;
      const currency = (await resolveBranchCurrency(lead.branch))?.currencyCode || 'AED';
      const employeeId = Number(lead.assignTo || lead.Counsilor || auth.id);
      const [open] = await sequelize.query<{ id: number; amount: string; date: string }>(
        `SELECT id, amount, DATE_FORMAT(projected_date, '%Y-%m-%d') AS date
         FROM crm_lead_projections WHERE lead_id = :leadId AND status = 'open' LIMIT 1`,
        { replacements: { leadId }, type: QueryTypes.SELECT, transaction },
      );
      const values = { leadId, employeeId, amount, currency, date, note, userId: auth.id };
      // The expected date passed without a sale: moving it needs the reason it did not come in.
      const missed = Boolean(open && open.date < today);
      if (missed) {
        const problem = validateReason(delayReason, delayNote);
        if (problem) return { problem: `The expected date has passed. ${problem}` };
      }
      const delay = missed ? [delayReason, delayNote].filter(Boolean).join(' - ') : null;
      if (open) {
        await sequelize.query(
          `UPDATE crm_lead_projections
           SET employee_id = :employeeId, amount = :amount, currency = :currency, projected_date = :date, note = :note,
               delay_count = delay_count + :delayed, delay_reason = COALESCE(:delay, delay_reason)
           WHERE id = :id`,
          { replacements: { ...values, id: open.id, delayed: missed ? 1 : 0, delay }, transaction },
        );
      } else {
        await sequelize.query(
          `INSERT INTO crm_lead_projections (lead_id, employee_id, amount, currency, projected_date, note, created_by)
           VALUES (:leadId, :employeeId, :amount, :currency, :date, :note, :userId)`,
          { replacements: values, transaction },
        );
      }
      return { previous: open || null, currency, delay };
    });
    if (!result) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if ('problem' in result) return NextResponse.json({ error: result.problem }, { status: 422 });

    const text = `Sales projection ${result.previous ? 'changed to' : 'set:'} ${result.currency} ${amount} by ${date}${note ? ` - ${note}` : ''}${result.delay ? ` (missed ${result.previous?.date}: ${result.delay})` : ''}`;
    await record(auth, leadId, result.previous ? 'projection_changed' : 'projection_added', text, amount);
    // Anything typed about a lead is also a Lead Remark.
    await addLeadRemark({ leadId, text: note, actorId: Number(auth.id), actorRole: auth.roleName || auth.type });
    if (result.delay) await addLeadRemark({ leadId, text: delayNote, actorId: Number(auth.id), actorRole: auth.roleName || auth.type });
    await logAudit({
      entityType: 'lead_projection',
      entityId: leadId,
      action: result.previous ? 'projection_changed' : 'projection_added',
      summary: text,
      actorId: auth.id,
      actorRole: auth.roleName || auth.type || null,
      before: result.previous ? { amount: result.previous.amount, date: result.previous.date } : undefined,
      after: { amount, date, ...(result.delay ? { delayReason: result.delay } : {}) },
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error saving projection:', error);
    return NextResponse.json({ error: 'Failed to save the projection' }, { status: 500 });
  }
}

/** Closes the lead's open projection: won (sale made), lost, or cancelled (added by mistake). */
export async function PATCH(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!allowed(auth)) return forbidden();
  try {
    const body = await request.json().catch(() => ({}));
    const leadId = Number(body.leadId || 0);
    const status = String(body.status || '');
    if (!leadId || !['won', 'lost', 'cancelled'].includes(status)) {
      return NextResponse.json({ error: 'leadId and a status of won, lost or cancelled are required' }, { status: 400 });
    }
    const denied = await assertLeadAccess(auth, leadId);
    if (denied) return denied;

    // A sale that did not happen, or an entry taken out, must say why.
    const reason = status === 'won' ? null : String(body.reason || '');
    const reasonNote = status === 'won' ? null : String(body.reasonNote || '').trim() || null;
    if (status !== 'won') {
      const problem = validateReason(reason, reasonNote, status === 'lost' ? LOSS_REASONS : REMOVE_REASONS);
      if (problem) return NextResponse.json({ error: problem }, { status: 422 });
    }
    await ensureProjectionTable();

    const [open] = await sequelize.query<{ id: number; amount: string; currency: string }>(
      `SELECT id, amount, currency FROM crm_lead_projections WHERE lead_id = :leadId AND status = 'open' LIMIT 1`,
      { replacements: { leadId }, type: QueryTypes.SELECT },
    );
    if (!open) return NextResponse.json({ error: 'This lead has no open projection' }, { status: 404 });

    const [, info] = await sequelize.query(
      `UPDATE crm_lead_projections p JOIN crm_forum_leads l ON l.id = p.lead_id
       SET p.status = :status, p.closed_at = UTC_TIMESTAMP(), p.closed_by = :userId,
           p.close_reason = :reason, p.close_note = :reasonNote,
           p.employee_id = COALESCE(NULLIF(l.assignTo, 0), p.employee_id)
       WHERE p.id = :id AND p.status = 'open'`,
      { replacements: { status, userId: auth.id, id: open.id, reason, reasonNote }, type: QueryTypes.UPDATE },
    );
    if (Number((info as unknown as { affectedRows?: number })?.affectedRows ?? info ?? 0) < 1) {
      return NextResponse.json({ error: 'This projection was already closed' }, { status: 409 });
    }
    const label = status === 'cancelled' ? 'removed' : `marked ${status}`;
    await record(auth, leadId, `projection_${status as 'won' | 'lost' | 'cancelled'}`, `Sales projection ${open.currency} ${Number(open.amount)} ${label}${reason ? ` - reason: ${reason}` : ''}${reasonNote ? ` (${reasonNote})` : ''}`, Number(open.amount));
    await addLeadRemark({ leadId, text: reasonNote, actorId: Number(auth.id), actorRole: auth.roleName || auth.type });
    await logAudit({
      entityType: 'lead_projection',
      entityId: leadId,
      action: `projection_${status}`,
      summary: `Sales projection ${label}${reason ? `: ${reason}` : ''}`,
      actorId: auth.id,
      actorRole: auth.roleName || auth.type || null,
      after: { status, reason, reasonNote },
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error closing projection:', error);
    return NextResponse.json({ error: 'Failed to update the projection' }, { status: 500 });
  }
}
