// Storage and achievement for sales targets. Rules live in ./targetPolicy.
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from './sequelize';
import { dubaiToday } from './dubaiDate';
import { notifyUser } from './notify';
import {
  canModifyTarget, subordinateIds, targetPace, visibleOwnerIds,
  type TargetActor, type TargetPerson, type TargetScope, type TargetValues,
} from './targetPolicy';

export class TargetError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

let ready: Promise<void> | null = null;
const ensureTables = () => {
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`
        CREATE TABLE IF NOT EXISTS crm_sales_targets (
          id INT AUTO_INCREMENT PRIMARY KEY,
          scope VARCHAR(12) NOT NULL,
          owner_id INT NOT NULL,
          start_date DATE NOT NULL,
          end_date DATE NOT NULL,
          amount DECIMAL(14,2) NOT NULL,
          notes VARCHAR(1000) NULL,
          status VARCHAR(10) NOT NULL DEFAULT 'active',
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          INDEX idx_sales_target_owner (owner_id, scope, status, start_date),
          INDEX idx_sales_target_dates (status, start_date, end_date)
        )`);
      await sequelize.query(`
        CREATE TABLE IF NOT EXISTS crm_sales_target_history (
          id INT AUTO_INCREMENT PRIMARY KEY,
          target_id INT NOT NULL,
          action VARCHAR(10) NOT NULL,
          before_values JSON NULL,
          after_values JSON NULL,
          actor_id INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_sales_target_history (target_id, id)
        )`);
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
};

export interface SalesTarget {
  id: number;
  scope: TargetScope;
  ownerId: number;
  startDate: string;
  endDate: string;
  amount: number;
  notes: string | null;
  status: 'active' | 'cancelled';
  createdBy: number;
}

const SELECT_TARGET = `SELECT id, scope, owner_id AS ownerId, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate,
  DATE_FORMAT(end_date, '%Y-%m-%d') AS endDate, amount, notes, status, created_by AS createdBy FROM crm_sales_targets`;
const toTarget = (row: SalesTarget): SalesTarget => ({ ...row, amount: Number(row.amount) });

/** All employees, including inactive ones, so reporting lines and past collections stay intact. */
export async function listPeople(): Promise<TargetPerson[]> {
  const holds = (key: string) => `EXISTS (SELECT 1 FROM crm_role_permissions rp
     JOIN crm_permissions p ON p.id = rp.permission_id AND p.status = 1
     WHERE rp.role_id = e.role AND rp.status = 1 AND p.permission_key = '${key}')`;
  const rows = await sequelize.query<{ id: number; name: string; roleName: string | null; managerId: number | null; status: number; isDeleted: number; sells: number; manages: number }>(
    `SELECT e.id, e.name, r.name AS roleName, e.manager_id AS managerId, e.status, e.is_deleted AS isDeleted,
            ${holds('sales.create')} AS sells, ${holds('transfers.manage')} AS manages
     FROM crm_employee e LEFT JOIN crm_role r ON r.id = e.role ORDER BY e.name`,
    { type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, roleName: r.roleName, managerId: r.managerId,
    active: Number(r.status) === 1 && !Number(r.isDeleted),
    sells: Boolean(Number(r.sells)), manages: Boolean(Number(r.manages)),
  }));
}

export async function listTargetsWithProgress(actor: TargetActor, options: { includeCancelled?: boolean } = {}) {
  await ensureTables();
  const people = await listPeople();
  const names = new Map(people.map((p) => [p.id, p.name]));
  const visible = visibleOwnerIds(actor, people);

  const targets = (await sequelize.query<SalesTarget>(
    `${SELECT_TARGET} ${options.includeCancelled ? '' : "WHERE status = 'active'"} ORDER BY start_date DESC, id DESC`,
    { type: QueryTypes.SELECT },
  )).map(toTarget);
  const mine = visible ? targets.filter((t) => visible.includes(t.ownerId)) : targets;
  if (!mine.length) return { targets: [], people };

  const from = mine.reduce((min, t) => (t.startDate < min ? t.startDate : min), mine[0].startDate);
  const to = mine.reduce((max, t) => (t.endDate > max ? t.endDate : max), mine[0].endDate);
  const payments = await sequelize.query<{ employeeId: number | null; day: string; amount: string; verified: number }>(
    `SELECT COALESCE(o.assignedTo, l.assignTo) AS employeeId, DATE_FORMAT(p.paymentDate, '%Y-%m-%d') AS day,
            p.paidAmount AS amount, LOWER(COALESCE(p.accountantStatus, '')) = 'verified' AS verified
     FROM crm_opportunity_payments p
     JOIN crm_opportunities o ON o.id = p.opportunityId AND o.is_deleted = 0
     LEFT JOIN crm_forum_leads l ON l.id = o.leadId
     WHERE p.paymentDate >= :from AND p.paymentDate < DATE_ADD(:to, INTERVAL 1 DAY)
       AND LOWER(COALESCE(p.accountantStatus, '')) <> 'rejected'`,
    { replacements: { from, to }, type: QueryTypes.SELECT },
  );

  const today = dubaiToday();
  const result = mine.map((target) => {
    const members = new Set(target.scope === 'team'
      ? [target.ownerId, ...subordinateIds(people, target.ownerId)]
      : [target.ownerId]);
    let achieved = 0;
    let pending = 0;
    for (const payment of payments) {
      if (!members.has(Number(payment.employeeId)) || payment.day < target.startDate || payment.day > target.endDate) continue;
      if (Number(payment.verified)) achieved += Number(payment.amount);
      else pending += Number(payment.amount);
    }
    const allocated = target.scope !== 'team' ? null : targets
      .filter((t) => t.status === 'active' && t.scope === 'individual' && members.has(t.ownerId)
        && t.startDate >= target.startDate && t.endDate <= target.endDate)
      .reduce((sum, t) => sum + t.amount, 0);
    return {
      ...target,
      ownerName: names.get(target.ownerId) || `Employee #${target.ownerId}`,
      createdByName: names.get(target.createdBy) || `Employee #${target.createdBy}`,
      teamSize: target.scope === 'team' ? members.size - 1 : null,
      achieved,
      pending,
      allocated,
      canModify: target.status === 'active' && canModifyTarget(actor, people, target),
      ...targetPace(target, achieved, today),
    };
  });
  return { targets: result, people };
}

export async function getTarget(id: number): Promise<SalesTarget> {
  await ensureTables();
  const [row] = await sequelize.query<SalesTarget>(`${SELECT_TARGET} WHERE id = :id`, { replacements: { id }, type: QueryTypes.SELECT });
  if (!row) throw new TargetError('Target not found', 404);
  return toTarget(row);
}

// Locking the owner's employee row serialises concurrent writes for that person,
// so two requests cannot both pass the overlap check.
async function assertNoOverlap(
  transaction: Transaction,
  input: { ownerId: number; scope: TargetScope; startDate: string; endDate: string; excludeId?: number },
) {
  await sequelize.query('SELECT id FROM crm_employee WHERE id = :ownerId FOR UPDATE',
    { replacements: { ownerId: input.ownerId }, type: QueryTypes.SELECT, transaction });
  const [clash] = await sequelize.query<SalesTarget>(
    `${SELECT_TARGET} WHERE owner_id = :ownerId AND scope = :scope AND status = 'active' AND id <> :excludeId
       AND start_date <= :endDate AND end_date >= :startDate LIMIT 1`,
    { replacements: { ...input, excludeId: input.excludeId || 0 }, type: QueryTypes.SELECT, transaction },
  );
  if (clash) {
    throw new TargetError(`This person already has a ${input.scope === 'team' ? 'team' : 'counselor'} target from ${clash.startDate} to ${clash.endDate}. Edit or cancel that one.`, 409);
  }
}

const addHistory = (
  transaction: Transaction, targetId: number, action: 'created' | 'updated' | 'cancelled',
  actorId: number, before: object | null, after: object | null,
) => sequelize.query(
  `INSERT INTO crm_sales_target_history (target_id, action, before_values, after_values, actor_id)
   VALUES (:targetId, :action, :before, :after, :actorId)`,
  {
    replacements: { targetId, action, actorId, before: before && JSON.stringify(before), after: after && JSON.stringify(after) },
    transaction,
  },
);

const tell = async (actorId: number, target: SalesTarget, verb: string) => {
  if (actorId === target.ownerId) return;
  try {
    await notifyUser({
      userId: target.ownerId,
      type: 'sales_target',
      title: `Your ${target.scope === 'team' ? 'team ' : ''}sales target was ${verb}`,
      message: `AED ${target.amount.toLocaleString('en-US')} from ${target.startDate} to ${target.endDate}`,
      link: '/admin/targets',
      relatedId: target.id,
      relatedType: 'sales_target',
    });
  } catch (error) {
    // The target is already saved; a failed notification must not report it as failed.
    console.error('[sales-target] notification failed:', error);
  }
};

export async function createTarget(actorId: number, scope: TargetScope, ownerId: number, values: TargetValues) {
  await ensureTables();
  const id = await sequelize.transaction(async (transaction) => {
    await assertNoOverlap(transaction, { ownerId, scope, ...values });
    const [insertId] = await sequelize.query(
      `INSERT INTO crm_sales_targets (scope, owner_id, start_date, end_date, amount, notes, created_by)
       VALUES (:scope, :ownerId, :startDate, :endDate, :amount, :notes, :actorId)`,
      { replacements: { scope, ownerId, actorId, ...values }, type: QueryTypes.INSERT, transaction },
    );
    await addHistory(transaction, Number(insertId), 'created', actorId, null, { scope, ownerId, ...values });
    return Number(insertId);
  });
  const target = await getTarget(id);
  await tell(actorId, target, 'set');
  return target;
}

export async function updateTarget(actorId: number, existing: SalesTarget, values: TargetValues) {
  await sequelize.transaction(async (transaction) => {
    await assertNoOverlap(transaction, { ownerId: existing.ownerId, scope: existing.scope, excludeId: existing.id, ...values });
    await sequelize.query(
      `UPDATE crm_sales_targets SET start_date = :startDate, end_date = :endDate, amount = :amount, notes = :notes
       WHERE id = :id AND status = 'active'`,
      { replacements: { id: existing.id, ...values }, transaction },
    );
    const { startDate, endDate, amount, notes } = existing;
    await addHistory(transaction, existing.id, 'updated', actorId, { startDate, endDate, amount, notes }, values);
  });
  const target = await getTarget(existing.id);
  await tell(actorId, target, 'changed');
  return target;
}

export async function cancelTarget(actorId: number, existing: SalesTarget) {
  await sequelize.transaction(async (transaction) => {
    await sequelize.query("UPDATE crm_sales_targets SET status = 'cancelled' WHERE id = :id",
      { replacements: { id: existing.id }, transaction });
    await addHistory(transaction, existing.id, 'cancelled', actorId, { status: existing.status }, { status: 'cancelled' });
  });
  await tell(actorId, existing, 'cancelled');
}

export async function targetHistory(targetId: number) {
  return sequelize.query(
    `SELECT h.id, h.action, h.before_values AS beforeValues, h.after_values AS afterValues,
            h.created_at AS createdAt, COALESCE(e.name, CONCAT('Employee #', h.actor_id)) AS actorName
     FROM crm_sales_target_history h LEFT JOIN crm_employee e ON e.id = h.actor_id
     WHERE h.target_id = :targetId ORDER BY h.id DESC`,
    { replacements: { targetId }, type: QueryTypes.SELECT },
  );
}
