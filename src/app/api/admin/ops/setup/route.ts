import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { captureError } from '@/lib/errorTracking';
import { logAudit } from '@/lib/auditLog';
import {
  applyChecklist, ensureOpsTables, getSetting, isOpsManager, listOpsUsers, listStages, newItemKey, queryCases, setSetting,
} from '@/lib/opsCases';
import type { User } from '@/lib/auth';

// Operations Setup: stages, checklist library, which program uses which checklist, and the assignment rule.

const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
const run = (sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query(sql, { replacements, transaction });

const COLORS = ['gray', 'blue', 'amber', 'green', 'red', 'purple'];
const AUTO_RULES = ['docs_pending', 'docs_partial', 'docs_complete'];
const CATEGORIES = ['open', 'submitted', 'outcome'];
const MODES = ['auto', 'by_program', 'manual'];

const guard = (request: NextRequest): User | NextResponse => {
  const auth = requireAuth(request, ['operations.view', 'operations.manage']);
  if (isAuthError(auth)) return auth;
  return isOpsManager(auth) ? auth : NextResponse.json({ error: 'Only an Operations manager can change the setup' }, { status: 403 });
};

export async function GET(request: NextRequest) {
  const auth = guard(request);
  if (isAuthError(auth)) return auth;
  try {
    await ensureOpsTables();
    const checklists = await select<{ id: number }>(
      'SELECT id, name, is_default AS isDefault, is_active AS isActive FROM crm_ops_checklists ORDER BY is_default DESC, name',
    );
    const items = await select<{ checklistId: number }>(
      `SELECT checklist_id AS checklistId, item_key AS itemKey, label, mandatory, accepted_formats AS accepted
       FROM crm_ops_checklist_items ORDER BY sort_order, id`,
    );
    const programs = await select(
      `SELECT s.id, s.name, s.status, p.checklist_id AS checklistId, p.ops_owner_id AS opsOwnerId,
              (SELECT COUNT(*) FROM crm_contracts ct JOIN crm_ops_cases c ON c.opportunity_id = ct.opportunity_id
                WHERE ct.service_id = s.id AND ct.is_deleted = 0) AS cases
       FROM crm_service s LEFT JOIN crm_ops_program_settings p ON p.service_id = s.id
       ORDER BY cases DESC, s.name`,
    );
    return NextResponse.json({
      stages: await listStages(),
      checklists: checklists.map((c) => ({ ...c, items: items.filter((i) => i.checklistId === c.id) })),
      programs,
      opsUsers: await listOpsUsers(),
      assignmentMode: await getSetting('assignment_mode'),
      opsRoleTypes: await getSetting('ops_role_types'),
      roleTypes: await select('SELECT DISTINCT type, name FROM crm_role WHERE type IS NOT NULL ORDER BY name'),
    });
  } catch (error) {
    console.error('Failed to load operations setup:', error);
    captureError(error, { route: 'GET /api/admin/ops/setup' });
    return NextResponse.json({ error: 'Failed to load the setup' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = guard(request);
  if (isAuthError(auth)) return auth;
  const fail = (error: string, status = 422) => NextResponse.json({ error }, { status });
  try {
    await ensureOpsTables();
    const body = await request.json();

    if (body.action === 'save_stage') {
      const stage = body.stage || {};
      const id = Number(stage.id) || null;
      const values = {
        id,
        name: String(stage.name || '').trim().slice(0, 100),
        sort: Number(stage.sortOrder) || 0,
        color: COLORS.includes(stage.color) ? stage.color : 'gray',
        category: CATEGORIES.includes(stage.category) ? stage.category : 'open',
        autoRule: AUTO_RULES.includes(stage.autoRule) ? stage.autoRule : null,
        needsDocs: stage.requiresDocuments ? 1 : 0,
        initial: stage.isInitial ? 1 : 0,
        active: stage.isActive === false || stage.isActive === 0 ? 0 : 1,
      };
      if (!values.name) return fail('Enter the stage name');
      const clash = await select('SELECT id FROM crm_ops_case_stages WHERE name = :name AND id <> :other', { name: values.name, other: id || 0 });
      if (clash.length) return fail('A stage with this name already exists');
      if (!values.active && id) {
        const used = await select('SELECT id FROM crm_ops_cases WHERE stage_id = :id LIMIT 1', { id });
        if (used.length) return fail('Cases are in this stage. Move them before switching it off.');
      }
      await sequelize.transaction(async (t) => {
        // Only one starting stage, and one stage per automatic rule.
        if (values.initial) await run('UPDATE crm_ops_case_stages SET is_initial = 0', {}, t);
        if (values.autoRule) await run('UPDATE crm_ops_case_stages SET auto_rule = NULL WHERE auto_rule = :autoRule', values, t);
        await run(
          id
            ? `UPDATE crm_ops_case_stages SET name = :name, sort_order = :sort, color = :color, category = :category,
                 auto_rule = :autoRule, requires_documents = :needsDocs, is_initial = :initial, is_active = :active WHERE id = :id`
            : `INSERT INTO crm_ops_case_stages (name, sort_order, color, category, auto_rule, requires_documents, is_initial, is_active)
               VALUES (:name, :sort, :color, :category, :autoRule, :needsDocs, :initial, :active)`,
          values, t,
        );
      });
    } else if (body.action === 'save_checklist') {
      const list = body.checklist || {};
      const id = Number(list.id) || null;
      const name = String(list.name || '').trim().slice(0, 150);
      if (!name) return fail('Enter the checklist name');
      const used = new Set<string>();
      const items: Array<{ key: string; label: string; mandatory: number; accepted: string; sort: number }> = [];
      for (const [index, item] of (Array.isArray(list.items) ? list.items : []).entries()) {
        const label = String(item.label || '').trim().slice(0, 255);
        if (!label) continue;
        const base = String(item.itemKey || newItemKey(label)).slice(0, 90);
        let key = base;
        for (let n = 2; used.has(key); n += 1) key = `${base}_${n}`;
        used.add(key);
        items.push({ key, label, mandatory: item.mandatory ? 1 : 0, accepted: String(item.accepted || '').trim().slice(0, 255) || 'PDF, JPG, PNG', sort: (index + 1) * 10 });
      }
      if (!items.length) return fail('Add at least one document');
      const clash = await select('SELECT id FROM crm_ops_checklists WHERE name = :name AND id <> :other', { name, other: id || 0 });
      if (clash.length) return fail('A checklist with this name already exists');
      const isDefault = list.isDefault ? 1 : 0;
      const isActive = list.isActive === false || list.isActive === 0 ? 0 : 1;
      if (isDefault && !isActive) return fail('The default checklist has to stay active');
      if (id && !isDefault) {
        const [current] = await select<{ isDefault: number }>('SELECT is_default AS isDefault FROM crm_ops_checklists WHERE id = :id', { id });
        if (current?.isDefault) return fail('Make another checklist the default first');
      }
      await sequelize.transaction(async (t) => {
        if (isDefault) await run('UPDATE crm_ops_checklists SET is_default = 0', {}, t);
        let checklistId = id;
        if (checklistId) {
          await run('UPDATE crm_ops_checklists SET name = :name, is_default = :isDefault, is_active = :isActive WHERE id = :checklistId',
            { name, isDefault, isActive, checklistId }, t);
        } else {
          const [inserted] = await sequelize.query(
            'INSERT INTO crm_ops_checklists (name, is_default, is_active, created_by) VALUES (:name, :isDefault, :isActive, :by)',
            { replacements: { name, isDefault, isActive, by: Number(auth.id) }, type: QueryTypes.INSERT, transaction: t },
          );
          checklistId = Number(inserted);
        }
        await run('DELETE FROM crm_ops_checklist_items WHERE checklist_id = :checklistId', { checklistId }, t);
        for (const item of items) {
          await run(
            `INSERT INTO crm_ops_checklist_items (checklist_id, item_key, label, mandatory, accepted_formats, sort_order)
             VALUES (:checklistId, :key, :label, :mandatory, :accepted, :sort)`,
            { checklistId, ...item }, t,
          );
        }
      });
    } else if (body.action === 'save_programs') {
      const serviceIds: number[] = (Array.isArray(body.serviceIds) ? body.serviceIds : []).map(Number).filter(Boolean);
      if (!serviceIds.length) return fail('Select at least one program');
      const updates: string[] = [];
      if ('checklistId' in body) updates.push('checklist_id');
      if ('opsOwnerId' in body) updates.push('ops_owner_id');
      if (!updates.length) return fail('Nothing to change');
      const checklistId = Number(body.checklistId) || null;
      const opsOwnerId = Number(body.opsOwnerId) || null;
      if (checklistId && !(await select('SELECT id FROM crm_ops_checklists WHERE id = :checklistId AND is_active = 1', { checklistId })).length) {
        return fail('Choose an active checklist');
      }
      if (opsOwnerId && !(await listOpsUsers()).some((u) => u.id === opsOwnerId)) return fail('That person is not an active operations user');
      await sequelize.transaction(async (t) => {
        for (const serviceId of serviceIds) {
          await run(
            `INSERT INTO crm_ops_program_settings (service_id, checklist_id, ops_owner_id, updated_by)
             VALUES (:serviceId, :checklistId, :opsOwnerId, :by)
             ON DUPLICATE KEY UPDATE ${updates.map((c) => `${c} = VALUES(${c})`).join(', ')}, updated_by = VALUES(updated_by)`,
            { serviceId, checklistId, opsOwnerId, by: Number(auth.id) }, t,
          );
        }
      });
    } else if (body.action === 'apply_to_cases') {
      // Push the current checklist of the selected programs onto their existing cases.
      const serviceIds = new Set((Array.isArray(body.serviceIds) ? body.serviceIds : []).map(Number));
      const cases = (await queryCases()).filter((c) => c.serviceId && serviceIds.has(c.serviceId));
      for (const c of cases) await applyChecklist(c.leadId, c.opportunityId, false);
      return NextResponse.json({ success: true, cases: cases.length });
    } else if (body.action === 'save_settings') {
      if (!MODES.includes(body.assignmentMode)) return fail('Unknown assignment rule');
      const types: string[] = String(body.opsRoleTypes || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!types.length) return fail('Choose at least one role that handles cases');
      await setSetting('assignment_mode', body.assignmentMode);
      await setSetting('ops_role_types', types.join(','));
    } else {
      return fail('Unknown action', 400);
    }

    await logAudit({
      entityType: 'ops_setup',
      entityId: Number(body.stage?.id || body.checklist?.id || 0),
      action: body.action,
      summary: `Operations setup changed: ${body.action}`,
      actorId: Number(auth.id),
      actorRole: String((auth as { roleName?: string }).roleName || auth.type || ''),
      after: body,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Failed to save operations setup:', error);
    captureError(error, { route: 'POST /api/admin/ops/setup' });
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }
}
