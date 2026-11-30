import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { loadPlan } from '@/lib/installmentsServer';
import { captureError } from '@/lib/errorTracking';
import { summariseDocuments } from '@/lib/opsDocStatus';
import { ClientPortalService } from '@/services/client-portal-service';
import {
  addHistory, applyChecklist, autoAdvance, ensureOpsTables, isOpsManager, listStages, newItemKey, queryCases,
} from '@/lib/opsCases';
import type { User } from '@/lib/auth';

type Context = { params: Promise<{ id: string }> };

const select = <T extends object>(sql: string, replacements: Record<string, unknown>) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

/** The case, only if this user may see it. */
async function findCase(user: User, id: number) {
  await ensureOpsTables();
  const [row] = id ? await queryCases({ caseId: id }) : [];
  if (!row) return null;
  return isOpsManager(user) || row.assignedOpsId === Number(user.id) ? row : null;
}

const documentsOf = (leadId: number, opportunityId: number) =>
  select<{
    documentId: string; key: string; label: string; mandatory: number; formats: string | null; status: string;
    fileUrl: string | null; fileName: string | null; note: string | null; uploadedAt: string | null; reviewedAt: string | null;
  }>(
    `SELECT document_id AS documentId, checklist_key AS \`key\`, document_label AS label, mandatory, accepted_formats AS formats,
            status, file_url AS fileUrl, file_name AS fileName, review_note AS note, uploaded_at AS uploadedAt, reviewed_at AS reviewedAt
     FROM crm_client_documents WHERE lead_id = :leadId AND opportunity_id = :opportunityId
     ORDER BY mandatory DESC, document_label`,
    { leadId, opportunityId },
  );

export async function GET(request: NextRequest, { params }: Context) {
  const auth = requireAuth(request, ['operations.view', 'operations.manage']);
  if (isAuthError(auth)) return auth;
  try {
    const row = await findCase(auth, Number((await params).id));
    if (!row) return NextResponse.json({ error: 'Case not found' }, { status: 404 });

    await applyChecklist(row.leadId, row.opportunityId, true);
    const documents = await documentsOf(row.leadId, row.opportunityId);
    const summary = summariseDocuments(documents);
    await autoAdvance([row], new Map([[row.opportunityId, summary]]), new Map([[row.id, row.opportunityId]]));

    const history = await select(
      `SELECT h.id, h.action, h.from_value AS fromValue, h.to_value AS toValue, h.note, e.name AS byName,
              DATE_FORMAT(h.created_at, '%Y-%m-%dT%H:%i:%sZ') AS at
       FROM crm_ops_case_history h LEFT JOIN crm_employee e ON e.id = h.changed_by
       WHERE h.case_id = :id ORDER BY h.id DESC`,
      { id: row.id },
    );
    const receipts = await select(
      `SELECT id, receiptNumber, paidAmount, currency, paymentMethod, DATE_FORMAT(paymentDate, '%Y-%m-%d') AS paymentDate,
              COALESCE(accountantStatus, 'pending') AS accountantStatus
       FROM crm_opportunity_payments WHERE opportunityId = :opportunityId ORDER BY paymentDate, id`,
      { opportunityId: row.opportunityId },
    );

    return NextResponse.json({
      manager: isOpsManager(auth),
      case: row,
      stages: await listStages(),
      documents,
      summary,
      plan: await loadPlan(row.opportunityId),
      receipts,
      history,
    });
  } catch (error) {
    console.error('Failed to load operations case:', error);
    captureError(error, { route: 'GET /api/admin/ops/cases/[id]' });
    return NextResponse.json({ error: 'Failed to load the case' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  const auth = requireAuth(request, ['operations.update', 'operations.manage']);
  if (isAuthError(auth)) return auth;
  const fail = (error: string, status = 422) => NextResponse.json({ error }, { status });
  try {
    const row = await findCase(auth, Number((await params).id));
    if (!row) return fail('Case not found', 404);
    const body = await request.json();
    const userId = Number(auth.id);
    const note = String(body.note || '').trim();

    if (body.action === 'stage') {
      const stages = await listStages();
      const target = stages.find((s) => s.id === Number(body.stageId) && s.isActive);
      const current = stages.find((s) => s.id === row.stageId);
      if (!target) return fail('Choose an active stage');
      if (target.id === row.stageId) return NextResponse.json({ success: true });
      if (target.requiresDocuments) {
        const summary = summariseDocuments(await documentsOf(row.leadId, row.opportunityId));
        if (summary.state !== 'complete') {
          if (!isOpsManager(auth)) return fail(`"${target.name}" needs every mandatory document accepted first`, 409);
          // A manager may override, but has to say why.
          if (!note) return NextResponse.json({ error: `Documents are not complete. Enter a reason to move to "${target.name}" anyway.`, needsReason: true }, { status: 409 });
        }
      }
      await sequelize.query('UPDATE crm_ops_cases SET stage_id = :stageId, stage_changed_at = NOW() WHERE id = :id',
        { replacements: { stageId: target.id, id: row.id } });
      await addHistory(row.id, 'stage', current?.name || null, target.name, note || null, userId);
    } else if (body.action === 'note') {
      if (!note) return fail('Write a note first');
      await addHistory(row.id, 'note', null, null, note, userId);
    } else if (body.action === 'review') {
      const document = (await documentsOf(row.leadId, row.opportunityId)).find((d) => d.documentId === String(body.documentId));
      if (!document) return fail('Document not found on this case', 404);
      if (!document.fileUrl) return fail('Nothing has been uploaded for this item yet');
      if (body.status !== 'Approved' && body.status !== 'Resubmit Requested') return fail('Unknown review result');
      if (body.status === 'Resubmit Requested' && !note) return fail('Say what needs to be corrected');
      await ClientPortalService.reviewDocument({ documentId: document.documentId, status: body.status, reviewerId: String(userId), reviewNote: note || null });
      await addHistory(row.id, 'document', document.label, body.status === 'Approved' ? 'Accepted' : 'Revision required', note || null, userId);
    } else if (body.action === 'apply_checklist') {
      await applyChecklist(row.leadId, row.opportunityId, false);
      await addHistory(row.id, 'checklist', null, 'Checklist updated from the library', null, userId);
    } else if (body.action === 'add_item') {
      const label = String(body.label || '').trim().slice(0, 255);
      if (!label) return fail('Enter the document name');
      await sequelize.query(
        `INSERT INTO crm_client_documents (document_id, lead_id, opportunity_id, checklist_key, document_label, mandatory, accepted_formats, status)
         VALUES (:documentId, :leadId, :opportunityId, :key, :label, :mandatory, 'PDF, JPG, PNG', 'Pending')`,
        {
          replacements: {
            documentId: crypto.randomUUID(), leadId: row.leadId, opportunityId: row.opportunityId,
            key: `custom_${newItemKey(label)}_${Date.now().toString(36)}`, label, mandatory: body.mandatory ? 1 : 0,
          },
        },
      );
      await addHistory(row.id, 'checklist', null, `Added: ${label}`, null, userId);
    } else if (body.action === 'remove_item') {
      const document = (await documentsOf(row.leadId, row.opportunityId)).find((d) => d.documentId === String(body.documentId));
      if (!document) return fail('Document not found on this case', 404);
      if (document.fileUrl) return fail('A file has been uploaded for this item, so it cannot be removed');
      await sequelize.query('DELETE FROM crm_client_documents WHERE document_id = :id AND file_url IS NULL',
        { replacements: { id: document.documentId } });
      await addHistory(row.id, 'checklist', null, `Removed: ${document.label}`, null, userId);
    } else {
      return fail('Unknown action', 400);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to update operations case:', error);
    captureError(error, { route: 'POST /api/admin/ops/cases/[id]' });
    return NextResponse.json({ error: 'Failed to update the case' }, { status: 500 });
  }
}
