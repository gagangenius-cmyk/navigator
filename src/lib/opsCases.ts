// Operations module: tables, first-time defaults, case sync, assignment and checklists.
//
// A case exists for every opportunity shown in the Client list (won + Accounts and Compliance
// approved). Everything configurable (stages, checklists, which program uses which checklist,
// assignment rule) lives in the crm_ops_* tables and is edited from Operations Setup.
// Documents are the client portal's own crm_client_documents rows, so both sides stay in step.
import crypto from 'crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { notifyUser } from '@/lib/notify';
import { isCeo } from '@/lib/roleChecks';
import { getChecklistRulesForService, type ChecklistRule } from '@/lib/clientChecklistRules';
import { summariseDocuments, type DocSummary } from '@/lib/opsDocStatus';
import { ClientPortalService } from '@/services/client-portal-service';
import type { User } from '@/lib/auth';

export type AssignmentMode = 'auto' | 'by_program' | 'manual';
export type StageCategory = 'open' | 'submitted' | 'outcome';
export type AutoRule = 'docs_pending' | 'docs_partial' | 'docs_complete';

export interface Stage {
  id: number;
  name: string;
  sortOrder: number;
  color: string;
  category: StageCategory;
  isInitial: number;
  autoRule: AutoRule | null;
  requiresDocuments: number;
  isActive: number;
}

const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });

const run = (sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query(sql, { replacements, transaction });

const insert = async (sql: string, replacements: Record<string, unknown>, transaction?: Transaction) => {
  const [id] = await sequelize.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
  return Number(id);
};

export const isOpsManager = (user: User) =>
  isCeo(user as never) || Boolean(user.permissions?.includes('all') || user.permissions?.includes('operations.manage'));

const TABLES = [
  `CREATE TABLE IF NOT EXISTS crm_ops_case_stages (
     id INT AUTO_INCREMENT PRIMARY KEY,
     name VARCHAR(100) NOT NULL,
     sort_order INT NOT NULL DEFAULT 0,
     color VARCHAR(20) NOT NULL DEFAULT 'gray',
     category ENUM('open','submitted','outcome') NOT NULL DEFAULT 'open',
     is_initial TINYINT(1) NOT NULL DEFAULT 0,
     auto_rule ENUM('docs_pending','docs_partial','docs_complete') NULL,
     requires_documents TINYINT(1) NOT NULL DEFAULT 0,
     is_active TINYINT(1) NOT NULL DEFAULT 1,
     UNIQUE KEY uq_ops_stage_name (name)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_ops_checklists (
     id INT AUTO_INCREMENT PRIMARY KEY,
     name VARCHAR(150) NOT NULL,
     is_default TINYINT(1) NOT NULL DEFAULT 0,
     is_active TINYINT(1) NOT NULL DEFAULT 1,
     created_by INT NULL,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     UNIQUE KEY uq_ops_checklist_name (name)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_ops_checklist_items (
     id INT AUTO_INCREMENT PRIMARY KEY,
     checklist_id INT NOT NULL,
     item_key VARCHAR(100) NOT NULL,
     label VARCHAR(255) NOT NULL,
     mandatory TINYINT(1) NOT NULL DEFAULT 1,
     accepted_formats VARCHAR(255) NOT NULL DEFAULT 'PDF, JPG, PNG',
     sort_order INT NOT NULL DEFAULT 0,
     UNIQUE KEY uq_ops_item (checklist_id, item_key),
     CONSTRAINT fk_ops_item_checklist FOREIGN KEY (checklist_id) REFERENCES crm_ops_checklists(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
  // service_id = crm_service.id, the "program" a contract is sold for.
  `CREATE TABLE IF NOT EXISTS crm_ops_program_settings (
     service_id INT PRIMARY KEY,
     checklist_id INT NULL,
     ops_owner_id INT NULL,
     updated_by INT NULL,
     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     INDEX idx_ops_program_checklist (checklist_id),
     CONSTRAINT fk_ops_program_checklist FOREIGN KEY (checklist_id) REFERENCES crm_ops_checklists(id) ON DELETE SET NULL
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_ops_settings (
     setting_key VARCHAR(60) PRIMARY KEY,
     setting_value VARCHAR(500) NOT NULL
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_ops_cases (
     id INT AUTO_INCREMENT PRIMARY KEY,
     opportunity_id INT NOT NULL,
     lead_id INT NOT NULL,
     stage_id INT NOT NULL,
     assigned_ops_id INT NULL,
     stage_changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     UNIQUE KEY uq_ops_case_opportunity (opportunity_id),
     INDEX idx_ops_case_lead (lead_id),
     INDEX idx_ops_case_owner (assigned_ops_id),
     CONSTRAINT fk_ops_case_stage FOREIGN KEY (stage_id) REFERENCES crm_ops_case_stages(id)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_ops_case_history (
     id INT AUTO_INCREMENT PRIMARY KEY,
     case_id INT NOT NULL,
     action VARCHAR(30) NOT NULL,
     from_value VARCHAR(150) NULL,
     to_value VARCHAR(150) NULL,
     note TEXT NULL,
     changed_by INT NULL,
     created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     INDEX idx_ops_history_case (case_id, id),
     CONSTRAINT fk_ops_history_case FOREIGN KEY (case_id) REFERENCES crm_ops_cases(id) ON DELETE CASCADE
   ) ENGINE=InnoDB`,
];

// Starting values only. After the first run everything is edited in Operations Setup.
const DEFAULT_STAGES: Array<[string, string, StageCategory, number, AutoRule | null, number]> = [
  // name, colour, category, initial, automatic rule, needs all documents accepted
  ['New / Assigned', 'gray', 'open', 1, null, 0],
  ['Welcome & Checklist Sent', 'blue', 'open', 0, null, 0],
  ['Documents Pending', 'amber', 'open', 0, 'docs_pending', 0],
  ['Documents Partially Received', 'amber', 'open', 0, 'docs_partial', 0],
  ['Documents Complete', 'green', 'open', 0, 'docs_complete', 1],
  ['Review & Forms Drafting', 'blue', 'open', 0, null, 1],
  ['Final Review', 'red', 'open', 0, null, 1],
  ['Submitted', 'green', 'submitted', 0, null, 1],
  ['In Process', 'blue', 'submitted', 0, null, 0],
  ['Approved', 'green', 'outcome', 0, null, 0],
  ['Refused', 'red', 'outcome', 0, null, 0],
  ['Withdrawn / Returned', 'gray', 'outcome', 0, null, 0],
];

const slug = (label: string) =>
  label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'item';

async function seedDefaults() {
  await sequelize.transaction(async (t) => {
    // The settings row doubles as the lock that stops two requests seeding or assigning at once.
    await run(`INSERT IGNORE INTO crm_ops_settings (setting_key, setting_value) VALUES ('last_assigned_id', '0')`, {}, t);
    await select(`SELECT setting_value FROM crm_ops_settings WHERE setting_key = 'last_assigned_id' FOR UPDATE`, {}, t);
    await run(`INSERT IGNORE INTO crm_ops_settings (setting_key, setting_value) VALUES ('assignment_mode', 'auto'), ('ops_role_types', 'operations')`, {}, t);

    const [stages] = await select<{ n: number }>('SELECT COUNT(*) AS n FROM crm_ops_case_stages', {}, t);
    if (!Number(stages.n)) {
      for (const [index, [name, color, category, initial, autoRule, needsDocs]] of DEFAULT_STAGES.entries()) {
        await run(
          `INSERT INTO crm_ops_case_stages (name, sort_order, color, category, is_initial, auto_rule, requires_documents)
           VALUES (:name, :sort, :color, :category, :initial, :autoRule, :needsDocs)`,
          { name, sort: (index + 1) * 10, color, category, initial, autoRule, needsDocs }, t,
        );
      }
    }

    const [lists] = await select<{ n: number }>('SELECT COUNT(*) AS n FROM crm_ops_checklists', {}, t);
    if (Number(lists.n)) return;
    // Carries the portal's previous built-in rules into the library, and links each program to the same one it got before.
    const sources: Array<[string, string, number]> = [
      ['Standard documents', '', 1],
      ['Visit Visa', 'visit visa', 0],
      ['Work Permit', 'work permit', 0],
      ['Skilled Migration', 'skilled migration', 0],
    ];
    const bySignature = new Map<string, number>();
    const signature = (items: ChecklistRule[]) => items.map((i) => i.key).join('|');
    for (const [name, sample, isDefault] of sources) {
      const items = getChecklistRulesForService(sample, null);
      const id = await insert('INSERT INTO crm_ops_checklists (name, is_default) VALUES (:name, :isDefault)', { name, isDefault }, t);
      bySignature.set(signature(items), id);
      for (const [index, item] of items.entries()) {
        await run(
          `INSERT INTO crm_ops_checklist_items (checklist_id, item_key, label, mandatory, accepted_formats, sort_order)
           VALUES (:id, :key, :label, :mandatory, :accepted, :sort)`,
          { id, key: item.key, label: item.label, mandatory: item.mandatory ? 1 : 0, accepted: item.accepted, sort: (index + 1) * 10 }, t,
        );
      }
    }
    const services = await select<{ id: number; name: string }>('SELECT id, name FROM crm_service', {}, t);
    for (const service of services) {
      const checklistId = bySignature.get(signature(getChecklistRulesForService(service.name, null)));
      if (checklistId) {
        await run('INSERT IGNORE INTO crm_ops_program_settings (service_id, checklist_id) VALUES (:serviceId, :checklistId)',
          { serviceId: service.id, checklistId }, t);
      }
    }
  });
}

let ready: Promise<void> | null = null;
export const ensureOpsTables = async () => {
  if (!ready) {
    ready = (async () => {
      await ClientPortalService.ensureTables();
      for (const ddl of TABLES) await run(ddl);
      await seedDefaults();
    })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  await ready;
};

export const listStages = () =>
  select<Stage>(
    `SELECT id, name, sort_order AS sortOrder, color, category, is_initial AS isInitial, auto_rule AS autoRule,
            requires_documents AS requiresDocuments, is_active AS isActive
     FROM crm_ops_case_stages ORDER BY sort_order, id`,
  );

export const getSetting = async (key: string, transaction?: Transaction) => {
  const [row] = await select<{ setting_value: string }>('SELECT setting_value FROM crm_ops_settings WHERE setting_key = :key', { key }, transaction);
  return row?.setting_value ?? '';
};

export const setSetting = (key: string, value: string) =>
  run('INSERT INTO crm_ops_settings (setting_key, setting_value) VALUES (:key, :value) ON DUPLICATE KEY UPDATE setting_value = :value', { key, value });

/** Active employees whose role type is one of the configured operations role types. */
export async function listOpsUsers(transaction?: Transaction) {
  const types = (await getSetting('ops_role_types', transaction)).split(',').map((s) => s.trim()).filter(Boolean);
  if (!types.length) return [];
  return select<{ id: number; name: string }>(
    `SELECT e.id, e.name FROM crm_employee e JOIN crm_role r ON r.id = e.role
     WHERE e.status = 1 AND r.type IN (:types) ORDER BY e.id`,
    { types }, transaction,
  );
}

export const addHistory = (
  caseId: number, action: string, from: string | null, to: string | null, note: string | null, by: number | null, transaction?: Transaction,
) =>
  run(
    `INSERT INTO crm_ops_case_history (case_id, action, from_value, to_value, note, changed_by)
     VALUES (:caseId, :action, :from, :to, :note, :by)`,
    { caseId, action, from, to, note, by }, transaction,
  );

/** The checklist configured for the case's program, or the default one. */
async function checklistItemsFor(opportunityId: number) {
  return select<{ itemKey: string; label: string; mandatory: number; accepted: string }>(
    `SELECT i.item_key AS itemKey, i.label, i.mandatory, i.accepted_formats AS accepted
     FROM crm_ops_checklist_items i
     WHERE i.checklist_id = COALESCE(
       (SELECT p.checklist_id FROM crm_contracts ct
          JOIN crm_ops_program_settings p ON p.service_id = ct.service_id
          JOIN crm_ops_checklists c ON c.id = p.checklist_id AND c.is_active = 1
        WHERE ct.opportunity_id = :opportunityId AND ct.is_deleted = 0 LIMIT 1),
       (SELECT id FROM crm_ops_checklists WHERE is_default = 1 AND is_active = 1 LIMIT 1))
     ORDER BY i.sort_order, i.id`,
    { opportunityId },
  );
}

/**
 * Copy the program's checklist onto one case.
 * onlyIfEmpty: first-time seeding, so later library edits do not silently change existing clients.
 * Otherwise ("apply update"): adds and renames items, and removes items that are no longer on the
 * checklist only when nothing was ever uploaded for them. One-off (custom_) items are left alone.
 */
export async function applyChecklist(leadId: number, opportunityId: number, onlyIfEmpty: boolean) {
  await ensureOpsTables();
  if (onlyIfEmpty) {
    const [existing] = await select<{ n: number }>(
      'SELECT COUNT(*) AS n FROM crm_client_documents WHERE lead_id = :leadId AND opportunity_id = :opportunityId',
      { leadId, opportunityId },
    );
    if (Number(existing.n)) return;
  }
  const items = await checklistItemsFor(opportunityId);
  for (const item of items) {
    await run(
      `INSERT INTO crm_client_documents (document_id, lead_id, opportunity_id, checklist_key, document_label, mandatory, accepted_formats, status)
       VALUES (:documentId, :leadId, :opportunityId, :itemKey, :label, :mandatory, :accepted, 'Pending')
       ON DUPLICATE KEY UPDATE document_label = VALUES(document_label), mandatory = VALUES(mandatory), accepted_formats = VALUES(accepted_formats)`,
      { documentId: crypto.randomUUID(), leadId, opportunityId, ...item },
    );
  }
  if (!onlyIfEmpty) {
    await run(
      `DELETE FROM crm_client_documents
       WHERE lead_id = :leadId AND opportunity_id = :opportunityId AND status = 'Pending' AND file_url IS NULL
         AND checklist_key NOT LIKE 'custom\\_%'
         ${items.length ? 'AND checklist_key NOT IN (:keys)' : ''}`,
      { leadId, opportunityId, keys: items.map((i) => i.itemKey) },
    );
  }
}

export const newItemKey = (label: string) => slug(label);

const ELIGIBLE_SQL = `
  FROM crm_opportunities o
  JOIN crm_opportunity_workflow_reviews w ON w.opportunity_id = o.id
  JOIN crm_forum_leads l ON l.id = o.leadId
  WHERE o.is_deleted = 0 AND w.finance_status = 'approved' AND w.compliance_status = 'approved'
    AND TRIM(LOWER(COALESCE(o.status, ''))) IN ('won', 'closed won', 'close won')`;

/**
 * Create a case for every client that does not have one yet, assign it by the configured rule,
 * and release cases held by someone who is no longer an active operations user.
 */
export async function syncCases(actorId: number | null) {
  await ensureOpsTables();
  const created = await sequelize.transaction(async (t) => {
    const [pointer] = await select<{ setting_value: string }>(
      `SELECT setting_value FROM crm_ops_settings WHERE setting_key = 'last_assigned_id' FOR UPDATE`, {}, t,
    );
    const users = await listOpsUsers(t);
    const userIds = users.map((u) => u.id);

    const orphaned = await select<{ id: number; assigned: number }>(
      `SELECT id, assigned_ops_id AS assigned FROM crm_ops_cases
       WHERE assigned_ops_id IS NOT NULL ${userIds.length ? 'AND assigned_ops_id NOT IN (:userIds)' : ''}`,
      { userIds }, t,
    );
    for (const c of orphaned) {
      await run('UPDATE crm_ops_cases SET assigned_ops_id = NULL WHERE id = :id', { id: c.id }, t);
      await addHistory(c.id, 'assign', String(c.assigned), 'Unassigned', 'Previous owner is no longer an active operations user', actorId, t);
    }

    const missing = await select<{ opportunityId: number; leadId: number }>(
      `SELECT o.id AS opportunityId, o.leadId ${ELIGIBLE_SQL}
         AND NOT EXISTS (SELECT 1 FROM crm_ops_cases c WHERE c.opportunity_id = o.id)
       ORDER BY w.case_activated_at, o.id`,
      {}, t,
    );
    if (!missing.length) return [];

    const [initial] = await select<{ id: number; name: string }>(
      'SELECT id, name FROM crm_ops_case_stages WHERE is_active = 1 ORDER BY is_initial DESC, sort_order, id LIMIT 1', {}, t,
    );
    if (!initial) throw new Error('No active case stage is configured');
    const mode = (await getSetting('assignment_mode', t)) as AssignmentMode;
    let last = Number(pointer?.setting_value || 0);
    const nextUser = () => {
      // Next id after the last one used, wrapping round. With one user this is always that user.
      last = userIds.find((id) => id > last) ?? userIds[0];
      return last;
    };

    const result: Array<{ caseId: number; leadId: number; opportunityId: number; owner: number | null }> = [];
    for (const row of missing) {
      let owner: number | null = null;
      if (mode === 'by_program') {
        const [program] = await select<{ owner: number | null }>(
          `SELECT p.ops_owner_id AS owner FROM crm_contracts ct JOIN crm_ops_program_settings p ON p.service_id = ct.service_id
           WHERE ct.opportunity_id = :id AND ct.is_deleted = 0 LIMIT 1`,
          { id: row.opportunityId }, t,
        );
        if (program?.owner && userIds.includes(program.owner)) owner = program.owner;
      }
      if (!owner && mode !== 'manual' && userIds.length) owner = nextUser();

      const caseId = await insert(
        'INSERT INTO crm_ops_cases (opportunity_id, lead_id, stage_id, assigned_ops_id) VALUES (:opportunityId, :leadId, :stageId, :owner)',
        { ...row, stageId: initial.id, owner }, t,
      );
      const ownerName = users.find((u) => u.id === owner)?.name || 'Unassigned';
      await addHistory(caseId, 'created', null, initial.name, `Assigned to ${ownerName} (rule: ${mode})`, actorId, t);
      result.push({ caseId, ...row, owner });
    }
    await run(`UPDATE crm_ops_settings SET setting_value = :last WHERE setting_key = 'last_assigned_id'`, { last: String(last) }, t);
    return result;
  });

  for (const c of created) await applyChecklist(c.leadId, c.opportunityId, true);

  // One notification per owner, not one per case (a first run can create dozens).
  const perOwner = new Map<number, number>();
  for (const c of created) if (c.owner) perOwner.set(c.owner, (perOwner.get(c.owner) || 0) + 1);
  for (const [userId, count] of perOwner) {
    await notifyUser({
      userId,
      type: 'system',
      title: 'New operations cases assigned',
      message: `${count} new case${count > 1 ? 's were' : ' was'} assigned to you.`,
      priority: 'medium',
      link: '/admin/ops-cases',
    });
  }
  return created.length;
}

export async function documentSummaries(opportunityIds: number[]): Promise<Map<number, DocSummary>> {
  const result = new Map<number, DocSummary>();
  if (!opportunityIds.length) return result;
  const rows = await select<{ opportunityId: number; mandatory: number; status: string }>(
    'SELECT opportunity_id AS opportunityId, mandatory, status FROM crm_client_documents WHERE opportunity_id IN (:opportunityIds)',
    { opportunityIds },
  );
  for (const id of opportunityIds) result.set(id, summariseDocuments(rows.filter((r) => r.opportunityId === id)));
  return result;
}

/**
 * Move a case along the document stages as uploads and reviews come in. Only applies while the case
 * is still at or before the last document stage, so it never pulls back a case already being drafted.
 */
export async function autoAdvance(
  cases: Array<{ id: number; stageId: number }>, summaries: Map<number, DocSummary>, caseOpportunity: Map<number, number>,
) {
  const stages = await listStages();
  const auto = stages.filter((s) => s.autoRule && s.isActive);
  if (!auto.length) return;
  const limit = Math.max(...auto.map((s) => s.sortOrder));
  for (const c of cases) {
    const current = stages.find((s) => s.id === c.stageId);
    const summary = summaries.get(caseOpportunity.get(c.id)!);
    if (!current || !summary || current.sortOrder > limit) continue;
    // Nothing uploaded yet: leave the case where the user put it.
    if (summary.state === 'none' || summary.state === 'not_started') continue;
    const rule: AutoRule = summary.state === 'complete' ? 'docs_complete' : 'docs_partial';
    const target = auto.find((s) => s.autoRule === rule);
    if (!target || target.id === current.id) continue;
    await run('UPDATE crm_ops_cases SET stage_id = :stageId, stage_changed_at = NOW() WHERE id = :id AND stage_id = :from',
      { stageId: target.id, id: c.id, from: current.id });
    await addHistory(c.id, 'stage', current.name, target.name, 'Automatic: document status changed', null);
    c.stageId = target.id;
  }
}

export interface CaseRow {
  id: number;
  opportunityId: number;
  leadId: number;
  stageId: number;
  assignedOpsId: number | null;
  assignedName: string | null;
  clientName: string;
  email: string | null;
  phone: string | null;
  serviceId: number | null;
  program: string | null;
  country: string | null;
  contractNumber: string | null;
  agreementNumber: string | null;
  currency: string | null;
  payTotal: string | null;
  paidYet: string | null;
  payBalance: string | null;
  counselor: string | null;
  createdAt: string;
  stageChangedAt: string;
}

/** Cases joined to the same eligibility rule as the Client list, so the two never disagree. */
export function queryCases(filter: { ownerId?: number; caseId?: number } = {}) {
  return select<CaseRow>(
    `SELECT c.id, c.opportunity_id AS opportunityId, c.lead_id AS leadId, c.stage_id AS stageId,
            c.assigned_ops_id AS assignedOpsId, e.name AS assignedName,
            TRIM(CONCAT(COALESCE(l.fname, ''), ' ', COALESCE(l.lname, ''))) AS clientName,
            l.email, COALESCE(NULLIF(l.mobile, ''), l.phone) AS phone,
            ct.service_id AS serviceId, COALESCE(s.name, o.serviceType) AS program, cp.name AS country,
            ct.contract_number AS contractNumber,
            (SELECT a.agreementNumber FROM crm_opportunity_agreements a
              WHERE a.opportunityId = o.id AND a.is_deleted = 0 ORDER BY a.id DESC LIMIT 1) AS agreementNumber,
            ct.currency, ct.pay_total AS payTotal, ct.paid_yet AS paidYet, ct.pay_balance AS payBalance,
            ce.name AS counselor,
            DATE_FORMAT(c.created_at, '%Y-%m-%dT%H:%i:%sZ') AS createdAt,
            DATE_FORMAT(c.stage_changed_at, '%Y-%m-%dT%H:%i:%sZ') AS stageChangedAt
     FROM crm_ops_cases c
     JOIN crm_opportunities o ON o.id = c.opportunity_id
     JOIN crm_opportunity_workflow_reviews w ON w.opportunity_id = o.id
     JOIN crm_forum_leads l ON l.id = c.lead_id
     LEFT JOIN crm_contracts ct ON ct.opportunity_id = o.id AND ct.is_deleted = 0
     LEFT JOIN crm_service s ON s.id = ct.service_id
     LEFT JOIN crm_country_proces cp ON cp.id = ct.country_interest
     LEFT JOIN crm_employee e ON e.id = c.assigned_ops_id
     LEFT JOIN crm_employee ce ON ce.id = l.assignTo
     WHERE o.is_deleted = 0 AND w.finance_status = 'approved' AND w.compliance_status = 'approved'
       AND TRIM(LOWER(COALESCE(o.status, ''))) IN ('won', 'closed won', 'close won')
       ${filter.ownerId ? 'AND c.assigned_ops_id = :ownerId' : ''}
       ${filter.caseId ? 'AND c.id = :caseId' : ''}
     ORDER BY c.created_at DESC, c.id DESC`,
    filter,
  );
}
