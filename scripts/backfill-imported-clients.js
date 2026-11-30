// One-off: turn imported sales (receipt + agreement, but no workflow review / contract) into clients.
// Dry run by default. To write: node scripts/backfill-imported-clients.js --apply
// Only picks opportunities whose payments are all verified by Accounts and are paid in full.
// Records Compliance as approved (reviewer left empty, reason says it was a backfill).
// All dates are the original sale date, so old sales do not appear as new ones.
const fs = require('fs');
const os = require('os');
const path = require('path');
require('@next/env').loadEnvConfig(path.join(__dirname, '..'));
const mysql = require('mysql2/promise');

const APPLY = process.argv.includes('--apply');
const REASON = 'Backfill of imported historical sale';

(async () => {
  const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, dateStrings: true });
  try {
    await db.beginTransaction();
    const [rows] = await db.query(`
      SELECT o.id AS oppId, o.leadId, o.assignedTo, o.createdBy, o.currency, o.serviceType,
             DATE_FORMAT(COALESCE(o.conversionDate, o.createdAt), '%Y-%m-%d %H:%i:%s') AS soldAt,
             l.fname, l.lname, l.email, l.dob, l.address, l.area, l.nationality, l.assignTo, l.branch, l.region,
             l.service_interest, l.country_interest, l.payTotal,
             a.agreementNumber, p.paid, p.accountantId, p.verifiedAt,
             b.name AS branchName, b.address AS branchAddress, b.abbrv AS branchAbbrv
      FROM crm_opportunities o
      JOIN crm_forum_leads l ON l.id = o.leadId
      JOIN crm_branch b ON b.id = l.branch
      JOIN crm_opportunity_agreements a ON a.opportunityId = o.id AND a.is_deleted = 0
      JOIN (SELECT opportunityId, SUM(paidAmount) AS paid, MAX(accountantId) AS accountantId,
                   MAX(accountantVerifiedAt) AS verifiedAt,
                   SUM(COALESCE(accountantStatus, 'pending') <> 'verified') AS unverified
            FROM crm_opportunity_payments GROUP BY opportunityId) p ON p.opportunityId = o.id
      WHERE o.is_deleted = 0 AND p.unverified = 0 AND p.paid >= l.payTotal AND l.payTotal > 0
        AND NOT EXISTS (SELECT 1 FROM crm_opportunity_workflow_reviews w WHERE w.opportunity_id = o.id)
        AND NOT EXISTS (SELECT 1 FROM crm_contracts c WHERE c.opportunity_id = o.id)
      ORDER BY soldAt, o.id
      FOR UPDATE`);

    // Branch codes: this mirrors getBranchCode() in src/lib/documentNumbering.ts for the known branches.
    const codes = { 'dxb szr': 'DXB', auh: 'AUH', kwd: 'KWD', 'doh old airport rd': 'QTR', hyd: 'IND' };
    const unknown = rows.filter((r) => !codes[String(r.branchAbbrv).toLowerCase()] || r.currency !== 'AED');
    if (unknown.length) throw new Error(`Unexpected branch/currency on opportunities ${unknown.map((r) => r.oppId)}`);

    console.table(rows.map((r) => ({
      opp: r.oppId, lead: r.leadId, name: `${r.fname || ''} ${r.lname || ''}`.trim(),
      sold: r.soldAt.slice(0, 10), total: r.payTotal, paid: r.paid, agreement: r.agreementNumber,
    })));
    console.log(`${rows.length} opportunities, total paid ${rows.reduce((s, r) => s + Number(r.paid), 0).toFixed(2)}`);
    if (!APPLY || !rows.length) {
      await db.rollback();
      console.log('Dry run - nothing written.');
      return;
    }

    const oppIds = rows.map((r) => r.oppId);
    const leadIds = rows.map((r) => r.leadId);
    const backup = { created: { reviews: [], contracts: [], clients: [] } };
    [backup.opportunities] = await db.query('SELECT * FROM crm_opportunities WHERE id IN (?)', [oppIds]);
    [backup.leads] = await db.query('SELECT * FROM crm_forum_leads WHERE id IN (?)', [leadIds]);
    [backup.payHistory] = await db.query('SELECT * FROM crm_pay_history WHERE leadId IN (?)', [leadIds]);

    for (const r of rows) {
      const day = r.soldAt.slice(0, 10);
      const [review] = await db.query(
        `INSERT INTO crm_opportunity_workflow_reviews
           (opportunity_id, lead_id, workflow_status, finance_status, finance_reviewed_by, finance_reviewed_at,
            compliance_status, compliance_reason, compliance_reviewed_at, formal_client_id, case_activated_at, created_at, updated_at)
         VALUES (?, ?, 'client', 'approved', ?, ?, 'approved', ?, ?, ?, ?, ?, NOW())`,
        [r.oppId, r.leadId, r.accountantId, r.verifiedAt, REASON, r.soldAt,
          `CMG-${String(r.leadId).padStart(6, '0')}-${String(r.oppId).padStart(6, '0')}`, r.soldAt, r.soldAt]);
      backup.created.reviews.push(review.insertId);

      const [contract] = await db.query(
        `INSERT INTO crm_contracts
           (lead_id, opportunity_id, contract_number, branch_id, region_id, country_interest, service_id,
            contract_type, currency, exchange_rate_to_aed, pay_total, discount, paid_yet, pay_balance,
            fee_agree_date, agree_date, status, status_date, counselor_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'individual', ?, 1, ?, 0, ?, 0, ?, ?, 'active', ?, ?, ?, ?, NOW())`,
        [r.leadId, r.oppId, `TEMP-CTR-${r.oppId}`, r.branch, r.region, Number(r.country_interest) || null,
          Number(r.service_interest) || null, r.currency, r.payTotal, r.paid, day, day, day,
          r.assignedTo || r.assignTo, r.createdBy, r.soldAt]);
      const letters = String(r.serviceType || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
      const number = `CTR/${codes[r.branchAbbrv.toLowerCase()]}/${(letters.slice(0, 3) || 'GEN').padEnd(3, 'X')}/${day.slice(8)}${day.slice(5, 7)}${day.slice(0, 4)}/${String(contract.insertId).padStart(3, '0')}`;
      await db.query('UPDATE crm_contracts SET contract_number = ? WHERE id = ?', [number, contract.insertId]);
      backup.created.contracts.push(contract.insertId);

      await db.query('UPDATE crm_pay_history SET contract_id = ? WHERE leadId = ? AND contract_id IS NULL', [contract.insertId, r.leadId]);

      const [existing] = await db.query('SELECT id FROM crm_clients WHERE leadId = ? LIMIT 1', [r.leadId]);
      if (!existing.length) {
        const [[{ id }]] = await db.query('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM crm_clients');
        await db.query(
          `INSERT INTO crm_clients (id, leadId, first_name, last_name, email, image, dob, address, full_address, token, token_validity,
              verify, password, hash_password, status, accept, created, case_manager, backend_person, is_deleted, city, nationality)
           VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, NOW() + INTERVAL 90 DAY, 0, '', '', 1, 1, ?, ?, ?, 0, ?, ?)`,
          [id, r.leadId, r.fname || '', r.lname || '', r.email || '', r.dob || '1970-01-01', r.address || '', r.address || '',
            `CMG-${r.leadId}-${Date.now()}`, day, r.assignTo || 0, r.assignTo || 0, r.area || '', r.nationality || '']);
        backup.created.clients.push(id);
      }

      await db.query(
        `UPDATE crm_opportunities SET status = 'won', stage = 'won', probability = 100,
            actualCloseDate = COALESCE(actualCloseDate, ?), updatedAt = NOW() WHERE id = ?`,
        [r.soldAt, r.oppId]);
      await db.query(
        `UPDATE crm_forum_leads SET status = 'retained', convet = 'Client', opportunity_status = 'won' WHERE id = ?`,
        [r.leadId]);
    }

    const dir = path.join(os.homedir(), 'db-backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `imported-clients-backfill-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 1));
    await db.commit();
    console.log(`Written. Backup of previous values and created ids: ${file}`);
  } catch (error) {
    await db.rollback();
    throw error;
  } finally {
    await db.end();
  }
})().catch((error) => { console.error(error.message); process.exit(1); });
