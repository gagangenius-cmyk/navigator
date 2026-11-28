import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';

// Leave policy lives in crm_leave_type: which types exist, yearly days, pay
// category and notes. HR / CEO edit it on Leave Management. The list below only
// fills a database that has no policy yet.

export const PAY_CATEGORIES = ['Paid', 'Partial Pay', 'Unpaid', 'Earned'] as const;
export type PayCategory = typeof PAY_CATEGORIES[number];

export interface LeavePolicy {
  id: number;
  name: string;
  active: boolean;
  entitlementDays: number;
  category: PayCategory;
  notes: string;
}

const DEFAULT_POLICY: Array<{ name: string; days: number; category: PayCategory; notes: string }> = [
  { name: 'Annual Leave', days: 30, category: 'Paid', notes: '30 calendar days per year after 1 year; accrual tracked from day 1.' },
  { name: 'Sick Leave', days: 90, category: 'Partial Pay', notes: '15 full pay, 30 half pay, 45 unpaid; medical certificate required after 3 days.' },
  { name: 'Maternity Leave', days: 60, category: 'Partial Pay', notes: '45 full pay and 15 half pay; female employees only.' },
  { name: 'Paternity Leave', days: 5, category: 'Paid', notes: '5 days to be used within 6 months of birth.' },
  { name: 'Hajj Leave', days: 30, category: 'Unpaid', notes: '30 unpaid days once during employment; Muslim employees only.' },
  { name: 'Bereavement Leave', days: 5, category: 'Paid', notes: '3 to 5 days based on relationship and company policy.' },
  { name: 'Unpaid Leave', days: 0, category: 'Unpaid', notes: 'Manager discretion; salary deducted pro-rata.' },
  { name: 'Compensatory Leave', days: 0, category: 'Earned', notes: 'Earned against overtime worked and linked to attendance OT records.' },
  { name: 'Emergency Leave', days: 5, category: 'Paid', notes: 'Short-notice emergency leave, manager discretion; capped at 5 days per year.' },
  { name: 'Early Leave', days: 0, category: 'Paid', notes: 'Leaving work early on a working day; needs manager approval, no fixed yearly balance.' },
];

let ready: Promise<void> | null = null;

async function prepare() {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS crm_leave_type (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      status INT NOT NULL DEFAULT 1
    )
  `);
  const columns = await sequelize.query<{ name: string }>(
    `SELECT COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leave_type'`,
    { type: QueryTypes.SELECT },
  );
  const have = new Set(columns.map((c) => c.name));
  if (!have.has('entitlement_days')) await sequelize.query('ALTER TABLE crm_leave_type ADD COLUMN entitlement_days DECIMAL(6,2) NULL');
  if (!have.has('pay_category')) await sequelize.query('ALTER TABLE crm_leave_type ADD COLUMN pay_category VARCHAR(20) NULL');
  if (!have.has('notes')) await sequelize.query('ALTER TABLE crm_leave_type ADD COLUMN notes VARCHAR(500) NULL');

  const existing = await sequelize.query<{ name: string }>('SELECT name FROM crm_leave_type', { type: QueryTypes.SELECT });
  const names = new Set(existing.map((r) => r.name));
  for (const item of DEFAULT_POLICY) {
    // A type an admin disabled keeps its row, so it is never re-added.
    if (!names.has(item.name)) {
      await sequelize.query('INSERT INTO crm_leave_type (name, status) VALUES (:name, 1)', { replacements: { name: item.name } });
    }
    // Fill policy values only where none were ever set.
    await sequelize.query(
      `UPDATE crm_leave_type SET entitlement_days = :days, pay_category = :category, notes = :notes
       WHERE name = :name AND entitlement_days IS NULL`,
      { replacements: item },
    );
  }
}

export async function ensureLeavePolicy() {
  if (!ready) {
    ready = prepare().catch((error) => {
      ready = null;
      throw error;
    });
  }
  await ready;
}

export async function getLeavePolicy(options: { includeInactive?: boolean } = {}): Promise<LeavePolicy[]> {
  await ensureLeavePolicy();
  const rows = await sequelize.query<{ id: number; name: string; status: number; days: string | null; category: PayCategory | null; notes: string | null }>(
    `SELECT id, name, status, entitlement_days AS days, pay_category AS category, notes
     FROM crm_leave_type ${options.includeInactive ? '' : 'WHERE status = 1'} ORDER BY id`,
    { type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    active: Number(r.status) === 1,
    entitlementDays: Number(r.days || 0),
    category: r.category || 'Paid',
    notes: r.notes || '',
  }));
}

export async function getActiveLeaveTypeNames(): Promise<string[]> {
  return (await getLeavePolicy()).map((p) => p.name);
}

/** Returns the first problem with a policy entry, or null. */
export function validatePolicy(input: { entitlementDays: unknown; category: unknown; notes?: unknown }): string | null {
  const days = Number(input.entitlementDays);
  if (!Number.isFinite(days) || days < 0 || days > 366) return 'Yearly days must be between 0 and 366.';
  if (!PAY_CATEGORIES.includes(input.category as PayCategory)) return `Pay category must be one of: ${PAY_CATEGORIES.join(', ')}.`;
  if (String(input.notes || '').length > 500) return 'Notes can be at most 500 characters.';
  return null;
}
