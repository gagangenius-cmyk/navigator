import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { canViewProjectionReport } from '@/lib/roleChecks';
import { dubaiDayOfUtc, dubaiToday } from '@/lib/dubaiDate';
import { logDataAccess } from '@/lib/dataAccessAudit';
import { NO_REASON, isMissed, summarizeProjections, type ProjectionStatus } from '@/lib/projections';
import { OWNER_SQL, ensureProjectionTable } from '@/lib/projectionsServer';

const ROW_LIMIT = 5000;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

interface Row {
  id: number;
  leadId: number;
  leadName: string | null;
  phone: string | null;
  leadStatus: string | null;
  employeeId: number;
  employeeName: string | null;
  amount: string;
  currency: string;
  date: string;
  note: string | null;
  status: ProjectionStatus;
  closeReason: string | null;
  closeNote: string | null;
  delayCount: number;
  delayReason: string | null;
  createdAt: string;
  createdByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  // Stop spreadsheet formulas in typed text (names, notes, reasons).
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const resultLabel = (row: Row, today: string) => (row.status === 'cancelled' ? 'removed' : isMissed(row, today) ? 'missed' : row.status);

/**
 * GET /api/admin/reports/sales-projections?from=&to=&employeeId=&format=csv
 * Every projection (open, won, lost, removed) with its reasons, for CEO / Director of Sales / Team Leader.
 * from / to filter on the expected sale date.
 */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!canViewProjectionReport(auth)) {
    return NextResponse.json({ error: 'This report is for the CEO, Director of Sales and Team Leaders' }, { status: 403 });
  }
  try {
    await ensureProjectionTable();
    const params = request.nextUrl.searchParams;
    const from = params.get('from') || '';
    const to = params.get('to') || '';
    const employeeId = Number(params.get('employeeId') || 0);

    const where = ['1 = 1'];
    if (isDay(from)) where.push('p.projected_date >= :from');
    if (isDay(to)) where.push('p.projected_date <= :to');
    if (employeeId > 0) where.push(`${OWNER_SQL} = :employeeId`);

    const rows = await sequelize.query<Row>(
      `SELECT p.id, p.lead_id AS leadId, TRIM(CONCAT_WS(' ', l.fname, l.lname)) AS leadName,
              COALESCE(NULLIF(l.mobile, ''), l.phone) AS phone, l.status AS leadStatus,
              ${OWNER_SQL} AS employeeId, e.name AS employeeName,
              p.amount, p.currency, DATE_FORMAT(p.projected_date, '%Y-%m-%d') AS date, p.note, p.status,
              p.close_reason AS closeReason, p.close_note AS closeNote,
              p.delay_count AS delayCount, p.delay_reason AS delayReason,
              DATE_FORMAT(p.created_at, '%Y-%m-%d %H:%i:%s') AS createdAt, creator.name AS createdByName,
              DATE_FORMAT(p.closed_at, '%Y-%m-%d %H:%i:%s') AS closedAt, closer.name AS closedByName
       FROM crm_lead_projections p
       JOIN crm_forum_leads l ON l.id = p.lead_id
       LEFT JOIN crm_employee e ON e.id = ${OWNER_SQL}
       LEFT JOIN crm_employee creator ON creator.id = p.created_by
       LEFT JOIN crm_employee closer ON closer.id = p.closed_by
       WHERE ${where.join(' AND ')}
       ORDER BY p.projected_date DESC, p.id DESC
       LIMIT ${ROW_LIMIT}`,
      { replacements: { from, to, employeeId }, type: QueryTypes.SELECT },
    );
    const today = dubaiToday();

    if (params.get('format') === 'csv') {
      void logDataAccess({ userId: Number(auth.id), entityType: 'sales_projection_report', entityId: `${from || 'all'}_${to || 'all'}`, action: 'export' });
      const header = ['Lead ID', 'Lead', 'Phone', 'Counselor', 'Currency', 'Amount', 'Expected by', 'Result', 'Reason', 'Explanation', 'Times moved after missed', 'Last move reason', 'Note', 'Added on', 'Added by', 'Closed on', 'Closed by'];
      const lines = [header.map(csvCell).join(',')].concat(rows.map((r) => [
        r.leadId, r.leadName, r.phone, r.employeeName, r.currency, Number(r.amount), r.date, resultLabel(r, today),
        r.status === 'lost' ? r.closeReason || NO_REASON : r.closeReason, r.closeNote, r.delayCount, r.delayReason, r.note,
        dubaiDayOfUtc(r.createdAt), r.createdByName, r.closedAt ? dubaiDayOfUtc(r.closedAt) : '', r.closedByName,
      ].map(csvCell).join(',')));
      // UTF-8 BOM so Excel reads names correctly.
      return new NextResponse(`﻿${lines.join('\r\n')}\r\n`, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="sales-projections_${today}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // Currencies are reported separately and never added together.
    const currencies = [...new Set(rows.map((r) => r.currency))].sort((a, b) => (a === 'AED' ? -1 : b === 'AED' ? 1 : a.localeCompare(b)));
    const summaries = currencies.map((currency) => ({
      currency,
      ...summarizeProjections(rows.filter((r) => r.currency === currency).map((r) => ({ ...r, employeeId: Number(r.employeeId) })), today),
    }));
    return NextResponse.json({ today, summaries, rows, truncated: rows.length >= ROW_LIMIT });
  } catch (error) {
    console.error('Error building the sales projection report:', error);
    return NextResponse.json({ error: 'Failed to load the sales projection report' }, { status: 500 });
  }
}
