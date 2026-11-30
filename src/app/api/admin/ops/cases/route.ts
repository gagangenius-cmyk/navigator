import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { loadPlans } from '@/lib/installmentsServer';
import { notifyUser } from '@/lib/notify';
import { captureError } from '@/lib/errorTracking';
import {
  addHistory, autoAdvance, documentSummaries, isOpsManager, listOpsUsers, listStages, queryCases, syncCases,
} from '@/lib/opsCases';

// My Cases. Managers (CEO / operations.manage) can see every case and reassign; everyone else sees their own.
export async function GET(request: NextRequest) {
  const auth = requireAuth(request, ['operations.view', 'operations.manage']);
  if (isAuthError(auth)) return auth;
  try {
    await syncCases(Number(auth.id));
    const manager = isOpsManager(auth);
    const cases = await queryCases(manager ? {} : { ownerId: Number(auth.id) });
    const opportunityIds = cases.map((c) => c.opportunityId);
    const summaries = await documentSummaries(opportunityIds);
    await autoAdvance(cases, summaries, new Map(cases.map((c) => [c.id, c.opportunityId])));
    const plans = await loadPlans(opportunityIds);

    return NextResponse.json({
      manager,
      userId: Number(auth.id),
      stages: await listStages(),
      opsUsers: await listOpsUsers(),
      cases: cases.map((c) => {
        const next = plans.get(c.opportunityId)?.installments.find((i) => i.status !== 'paid');
        return {
          ...c,
          documents: summaries.get(c.opportunityId),
          nextInstallment: next ? { dueDate: next.dueDate, amount: next.amount, overdue: next.status === 'overdue' } : null,
        };
      }),
    });
  } catch (error) {
    console.error('Failed to load operations cases:', error);
    captureError(error, { route: 'GET /api/admin/ops/cases' });
    return NextResponse.json({ error: 'Failed to load cases' }, { status: 500 });
  }
}

// Assign or reassign one or many cases.
export async function POST(request: NextRequest) {
  const auth = requireAuth(request, ['operations.view', 'operations.manage']);
  if (isAuthError(auth)) return auth;
  if (!isOpsManager(auth)) return NextResponse.json({ error: 'Only an Operations manager can assign cases' }, { status: 403 });
  try {
    const body = await request.json();
    const caseIds: number[] = (Array.isArray(body.caseIds) ? body.caseIds : []).map(Number).filter(Boolean);
    const assigneeId = Number(body.assigneeId) || null;
    const reason = String(body.reason || '').trim() || null;
    if (!caseIds.length) return NextResponse.json({ error: 'Select at least one case' }, { status: 422 });

    const users = await listOpsUsers();
    const assignee = users.find((u) => u.id === assigneeId);
    if (assigneeId && !assignee) return NextResponse.json({ error: 'That person is not an active operations user' }, { status: 422 });

    let changed = 0;
    await sequelize.transaction(async (t) => {
      const rows = await sequelize.query<{ id: number; owner: number | null; ownerName: string | null }>(
        `SELECT c.id, c.assigned_ops_id AS owner, e.name AS ownerName FROM crm_ops_cases c
         LEFT JOIN crm_employee e ON e.id = c.assigned_ops_id WHERE c.id IN (:caseIds) FOR UPDATE`,
        { replacements: { caseIds }, type: QueryTypes.SELECT, transaction: t },
      );
      for (const row of rows) {
        if (row.owner === assigneeId) continue;
        await sequelize.query('UPDATE crm_ops_cases SET assigned_ops_id = :assigneeId WHERE id = :id',
          { replacements: { assigneeId, id: row.id }, transaction: t });
        await addHistory(row.id, 'assign', row.ownerName || 'Unassigned', assignee?.name || 'Unassigned', reason, Number(auth.id), t);
        changed += 1;
      }
    });

    if (changed && assigneeId && assigneeId !== Number(auth.id)) {
      await notifyUser({
        userId: assigneeId,
        type: 'system',
        title: 'Operations cases assigned to you',
        message: `${changed} case${changed > 1 ? 's were' : ' was'} assigned to you.`,
        priority: 'medium',
        link: '/admin/ops-cases',
      });
    }
    return NextResponse.json({ success: true, changed });
  } catch (error) {
    console.error('Failed to assign cases:', error);
    captureError(error, { route: 'POST /api/admin/ops/cases' });
    return NextResponse.json({ error: 'Failed to assign cases' }, { status: 500 });
  }
}
