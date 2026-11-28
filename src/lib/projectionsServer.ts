import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import type { User } from '@/lib/auth';
import { moneyScope } from '@/lib/moneyScope';
import type { ProjectionStatus } from '@/lib/projections';

// Created on first use, like the other newer tables (see auditLog.ts).
// Same DDL as migrations/20261129_lead_sales_projections.sql.
let tableReady: Promise<void> | null = null;
export const ensureProjectionTable = async () => {
  if (!tableReady) {
    tableReady = sequelize.query(`
      CREATE TABLE IF NOT EXISTS crm_lead_projections (
        id INT AUTO_INCREMENT PRIMARY KEY,
        lead_id INT NOT NULL,
        employee_id INT NOT NULL,
        amount DECIMAL(15,2) NOT NULL,
        currency VARCHAR(10) NOT NULL DEFAULT 'AED',
        projected_date DATE NOT NULL,
        note VARCHAR(500) NULL,
        status ENUM('open','won','lost','cancelled') NOT NULL DEFAULT 'open',
        created_by INT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        closed_at DATETIME NULL,
        closed_by INT NULL,
        INDEX idx_lead_projection_lead (lead_id, status),
        INDEX idx_lead_projection_date (projected_date, status),
        INDEX idx_lead_projection_employee (employee_id)
      )
    `).then(() => undefined).catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  await tableReady;
};

export interface ProjectionRow {
  id: number;
  leadId: number;
  leadName: string;
  employeeId: number;
  employeeName: string | null;
  amount: string;
  currency: string;
  date: string;
  note: string | null;
  status: ProjectionStatus;
}

// An open projection belongs to whoever holds the lead now (it follows a
// transfer); once closed it stays with whoever had it then.
const OWNER_SQL = `(CASE WHEN p.status = 'open' THEN COALESCE(NULLIF(l.assignTo, 0), p.employee_id) ELSE p.employee_id END)`;

/** Projections the user may see. `where` adds conditions on aliases p (projection) and l (lead). */
export async function findProjections(user: User, where: string, replacements: Record<string, unknown> = {}): Promise<ProjectionRow[]> {
  await ensureProjectionTable();
  const scope = moneyScope(user);
  const scopeSql = scope === 'branch'
    ? 'AND l.branch = :scopeBranch'
    : scope === 'own'
      ? `AND ${OWNER_SQL} = :scopeUser`
      : '';
  return sequelize.query<ProjectionRow>(
    `SELECT p.id, p.lead_id AS leadId,
            TRIM(CONCAT_WS(' ', l.fname, l.lname)) AS leadName,
            ${OWNER_SQL} AS employeeId, e.name AS employeeName,
            p.amount, p.currency,
            DATE_FORMAT(p.projected_date, '%Y-%m-%d') AS date,
            p.note, p.status
     FROM crm_lead_projections p
     JOIN crm_forum_leads l ON l.id = p.lead_id
     LEFT JOIN crm_employee e ON e.id = ${OWNER_SQL}
     WHERE ${where} ${scopeSql}
     ORDER BY p.projected_date, p.id`,
    { replacements: { ...replacements, scopeBranch: user.branch || 0, scopeUser: user.id }, type: QueryTypes.SELECT },
  );
}
