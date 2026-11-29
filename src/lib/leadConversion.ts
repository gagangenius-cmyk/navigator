// What "converted" means for a lead: it has signed or paid. Most real clients sit at
// agreement_generated and never reach "retained" / "won".
export const CONVERTED_STATUSES = ['converted', 'retained', 'client', 'enrolled', 'agreement_generated', 'partially_paid', 'fully_paid'];

export const isConvertedLead = (status: unknown, opportunityStatus: unknown, collected: unknown = 0) =>
  CONVERTED_STATUSES.includes(String(status || '').toLowerCase())
  || String(opportunityStatus || '').toLowerCase() === 'won'
  || Number(collected || 0) > 0;

/** The same rule for SQL over crm_forum_leads. Money = a paid contract, or the lead's own field for older rows. */
export const convertedLeadSql = (alias: string) =>
  `(LOWER(COALESCE(${alias}.status, '')) IN (${CONVERTED_STATUSES.map((s) => `'${s}'`).join(',')})
    OR LOWER(COALESCE(${alias}.opportunity_status, '')) = 'won'
    OR COALESCE(${alias}.paidYet, 0) > 0
    OR ${alias}.id IN (SELECT lead_id FROM crm_contracts WHERE is_deleted = 0 AND paid_yet > 0))`;
