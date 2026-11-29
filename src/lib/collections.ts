// Money received, one row per payment. Targets and the sales reports all read this,
// so the same period shows the same figure everywhere.
import { QueryTypes } from 'sequelize';
import { sequelize } from './sequelize';

export interface Collection {
  employeeId: number | null;
  branchId: number | null;
  leadId: number | null;
  day: string; // UAE calendar day
  amount: number;
  verified: boolean;
}

/** Payments dated from..to (UAE days, inclusive). Rejected ones are left out. */
export async function listCollections(from: string, to: string): Promise<Collection[]> {
  const columns = `COALESCE(o.assignedTo, l.assignTo) AS employeeId, COALESCE(ct.branch_id, l.branch, o.branchId) AS branchId, o.leadId`;
  const joins = (opportunityId: string) => `
    JOIN crm_opportunities o ON o.id = ${opportunityId} AND o.is_deleted = 0
    LEFT JOIN crm_forum_leads l ON l.id = o.leadId
    LEFT JOIN crm_contracts ct ON ct.opportunity_id = o.id AND ct.is_deleted = 0`;
  const rows = await sequelize.query<Omit<Collection, 'verified' | 'amount'> & { amount: string; verified: number }>(
    `SELECT ${columns}, DATE_FORMAT(p.paymentDate + INTERVAL 4 HOUR, '%Y-%m-%d') AS day,
            p.paidAmount AS amount, (p.accountantStatus <=> 'verified') AS verified
     FROM crm_opportunity_payments p ${joins('p.opportunityId')}
     WHERE COALESCE(p.accountantStatus, 'pending') <> 'rejected'
       AND DATE(p.paymentDate + INTERVAL 4 HOUR) BETWEEN :from AND :to
     UNION ALL
     -- Contract receipts that were never mirrored into opportunity payments.
     SELECT ${columns}, DATE_FORMAT(r.payment_date + INTERVAL 4 HOUR, '%Y-%m-%d'),
            r.paid_amount, (r.accountant_status <=> 'verified')
     FROM crm_contract_receipts r
     JOIN crm_contracts rc ON rc.id = r.contract_id AND rc.is_deleted = 0 ${joins('rc.opportunity_id')}
     WHERE r.status NOT IN ('failed', 'refunded') AND COALESCE(r.accountant_status, 'pending') <> 'rejected'
       AND DATE(r.payment_date + INTERVAL 4 HOUR) BETWEEN :from AND :to
       AND NOT EXISTS (SELECT 1 FROM crm_opportunity_payments x
                       WHERE x.opportunityId = rc.opportunity_id
                         AND (x.receiptNumber = r.receipt_number OR x.paymentNumber = r.receipt_number))`,
    { replacements: { from, to }, type: QueryTypes.SELECT },
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount), verified: Boolean(Number(r.verified)) }));
}
