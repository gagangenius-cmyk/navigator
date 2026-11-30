import { NextRequest, NextResponse } from 'next/server';
import { convertedLeadSql } from '@/lib/leadConversion';
import { recentPeriods } from '@/lib/salesPeriods';
import { dubaiToday } from '@/lib/dubaiDate';
import { QueryTypes } from 'sequelize';
import { unstable_cache } from 'next/cache';
import { sequelize, connectDB } from '@/lib/sequelize';
import { getBranchTaxInfo } from '@/lib/branchTax';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { CACHE_TAGS } from '@/lib/reportCache';

let dbInitialized = false;
const ensureDBConnection = async () => {
  if (!dbInitialized) { await connectDB(); dbInitialized = true; }
};

const n = (v: unknown) => Number(v || 0);

// Determine the role category from the user's type string
function roleCategory(type: string) {
  const t = type.toLowerCase().replace(/[\s-]+/g, '_');
  // Team Leader / Area Manager see company-wide leads and data (same tier as canViewAllBranches), so their
  // dashboard is the global one, not the own-leads-only counselor view they used to fall into.
  if (['super_admin', 'admin', 'administrator', 'director', 'dos', 'director_of_sales', 'founder', 'team_leader', 'area_manager'].includes(t)) return 'admin';
  if (['branch_manager', 'bm'].includes(t)) return 'branch_manager';
  if (['hr'].includes(t)) return 'hr';
  if (['pro'].includes(t)) return 'pro';
  if (['finance', 'accounts'].includes(t)) return 'finance';
  if (['operations', 'ops'].includes(t)) return 'operations';
  if (['digital_marketing'].includes(t)) return 'marketing';
  return 'counselor'; // sales, employee, etc.
}

// The actual aggregation, pulled out of the route handler so it can be
// wrapped in Next.js's own data cache (unstable_cache) below - this used to
// recompute all ~20 queries from scratch on every single request, with no
// caching layer anywhere in the app at all. Cached per unique combination of
// role-scope/date-range args (Next.js keys unstable_cache by the arguments
// passed to the wrapped function), tagged so lead/payment writes
// (src/lib/leadDefaults.ts, leadRemarks.ts, the payment-creation routes) can
// invalidate it immediately via revalidateTag rather than waiting out the
// 60s safety-net window below.
async function computeDashboardData(
  cat: string,
  userBranch: number,
  userId: number,
  dateFromParam: string | null,
  dateToParam: string | null,
) {
  await ensureDBConnection();

  // "Today" is the Dubai calendar day (UTC+4, no DST), matching the rest of
  // the CRM. toISOString() alone is the UTC day, which lags Dubai by a day
  // between 00:00 and 04:00 local and hid today's follow-ups/appointments.
  const today    = dubaiToday();
  const weekAgo  = dubaiToday(-7);
  const monthAgo = dubaiToday(-30);
  const yearAgo  = dubaiToday(-365);

  const hasDateRange = Boolean(dateFromParam && dateToParam
    && !Number.isNaN(new Date(dateFromParam).getTime())
    && !Number.isNaN(new Date(dateToParam).getTime()));
  const dateRangeSql = hasDateRange ? 'DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) BETWEEN :dateFrom AND :dateTo' : '';
  const dateRangeReplacements = hasDateRange ? { dateFrom: dateFromParam, dateTo: dateToParam } : {};

  // ── Build WHERE clause for lead queries based on role ────────────────────
  const roleConditions: string[] = [];
  let leadReplacements: Record<string, unknown> = {};

  if (cat === 'branch_manager' && userBranch) {
    roleConditions.push('l.branch = :branch');
    leadReplacements = { branch: userBranch };
  } else if (cat === 'counselor' && userId) {
    roleConditions.push('(l.assignTo = :uid OR l.Counsilor = :uid)');
    leadReplacements = { uid: userId };
  }
  // admin / finance / operations / hr / pro: no role scoping — global summary stats.

  if (hasDateRange) {
    roleConditions.push(dateRangeSql);
    leadReplacements = { ...leadReplacements, ...dateRangeReplacements };
  }

  const leadWhere = roleConditions.length ? `WHERE ${roleConditions.join(' AND ')}` : '';

  // Role scoping only, no date range — the Monthly/Daily trend charts show
  // a longer history (year/30-day) regardless of the selected dashboard
  // period, so they intentionally don't get narrowed by dateFrom/dateTo.
  const roleOnlyConditions = roleConditions.filter((c) => c !== dateRangeSql);
  const roleOnlyWhere = roleOnlyConditions.length ? `WHERE ${roleOnlyConditions.join(' AND ')}` : '';
  const roleOnlyReplacements = cat === 'branch_manager' && userBranch
    ? { branch: userBranch }
    : cat === 'counselor' && userId
      ? { uid: userId }
      : {};

  // ── Appointment filter ───────────────────────────────────────────────────
  const apptEmployeeFilter = (cat === 'counselor' && userId)
    ? 'AND a.counsilorid = :uid'
    : '';
  const fuEmployeeFilter = (cat === 'counselor' && userId)
    ? 'AND r.user_id = :uid'
    : '';
  const apptBranchFilter = (cat === 'branch_manager' && userBranch)
    ? 'AND a.branch = :branch'
    : '';
  const apptReplacements = { today, uid: userId, branch: userBranch };

  // Boundaries of the sales month (UAE days).
  const [previousPeriod, currentPeriod] = await recentPeriods(2);
  const thisMonthStart = currentPeriod.startDate;
  const lastMonthStart = previousPeriod.startDate;
  const lastMonthEnd = previousPeriod.endDate;

  // ── Lead Stats ───────────────────────────────────────────────────────────
  // Lead counts stay scoped to crm_forum_leads (a "lead" is still one row
  // regardless of how many contracts it has) - only the money figures below
  // need to come from crm_contract_ledger, which fans a lead with several
  // contracts out into several rows, so they're queried separately rather
  // than in this same COUNT(*) aggregate.
  const leadStatsQuery = sequelize.query<any>(`
    SELECT
      COUNT(*) AS totalLeads,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) = :today THEN 1 ELSE 0 END) AS todayLeads,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :weekAgo THEN 1 ELSE 0 END) AS weekLeads,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :monthAgo THEN 1 ELSE 0 END) AS monthLeads,
      SUM(CASE WHEN ${convertedLeadSql('l')} THEN 1 ELSE 0 END) AS convertedLeads,
      -- Leads with a REAL open follow-up due today or earlier. This used to read the
      -- lead's own followup/followupstat columns, but those are auto-filled with the
      -- creation time and followupstat = 0 on every new lead, so the tile counted every
      -- lead ever created (450 on crm_next) while only 47 had an actual reminder.
      SUM(CASE WHEN EXISTS (
            SELECT 1 FROM crm_follow_up_reminders fr
            WHERE fr.lead_id = l.id AND COALESCE(fr.status, 'pending') IN ('pending', 'rescheduled')
              AND DATE(fr.reminder_date) <= :today
          ) THEN 1 ELSE 0 END) AS pendingFollowups
    FROM crm_forum_leads l
    ${leadWhere}
  `, { replacements: { today, weekAgo, monthAgo, ...leadReplacements }, type: QueryTypes.SELECT });

  // Money figures come from crm_contract_ledger (one row per real contract,
  // or one synthetic legacy row per lead with zero contracts) instead of
  // crm_forum_leads directly, so a lead's contracts each contribute their
  // own payTotal/paidYet/payBalance instead of only whatever still sits on
  // the lead's own flat fields (which the express "Add Contract" flow never
  // touches). leadWhere's role/date conditions still apply unchanged since
  // `l` is still joined in.
  const moneyStatsQuery = sequelize.query<any>(`
    SELECT
      COALESCE(SUM(cl.payTotal), 0) AS totalRevenue,
      COALESCE(SUM(cl.paidYet), 0) AS totalPaidAmount,
      COALESCE(SUM(cl.payBalance), 0) AS totalBalance
    FROM crm_contract_ledger cl
    JOIN crm_forum_leads l ON l.id = cl.leadId
    ${leadWhere}
  `, { replacements: { today, weekAgo, monthAgo, ...leadReplacements }, type: QueryTypes.SELECT });

  // "Revenue" for a counselor should be the company's actual earnings, not
  // the VAT collected on the client's behalf and remitted to the
  // government - so back the branch's tax rate out of each contract's
  // payTotal (skipping ones flagged novat) rather than summing the raw,
  // tax-inclusive payment total. Branch comes from the contract's own
  // branchId (falls back to the lead's home branch for a legacy ledger row).
  const revenueRowsQuery = sequelize.query<any>(`
    SELECT cl.payTotal, cl.novat, b.branch AS branchName, b.address AS branchAddress
    FROM crm_contract_ledger cl
    JOIN crm_forum_leads l ON l.id = cl.leadId
    LEFT JOIN crm_branch b ON b.id = cl.branchId
    ${leadWhere}
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });
  // ── Appointment Stats ────────────────────────────────────────────────────
  const appointmentStatsQuery = sequelize.query<any>(`
    SELECT
      COUNT(*) AS totalAppointments,
      SUM(CASE WHEN DATE(a.date) = :today THEN 1 ELSE 0 END) AS todayAppointments,
      SUM(CASE WHEN COALESCE(a.done, 0) = 0 AND COALESCE(a.not_done, 0) = 0 THEN 1 ELSE 0 END) AS pendingAppointments,
      SUM(CASE WHEN DATE(a.date) >= :today THEN 1 ELSE 0 END) AS upcomingAppointments
    FROM appointments a
    WHERE 1=1 ${apptEmployeeFilter} ${apptBranchFilter}
  `, { replacements: apptReplacements, type: QueryTypes.SELECT });

  // ── Trend: this sales period vs the previous one, same scope as above ─
  const leadTrendStatsQuery = sequelize.query<any>(`
    SELECT
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :thisMonthStart THEN 1 ELSE 0 END) AS thisMonthLeads,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :thisMonthStart
             AND ${convertedLeadSql('l')}
           THEN 1 ELSE 0 END) AS thisMonthConverted,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) BETWEEN :lastMonthStart AND :lastMonthEnd THEN 1 ELSE 0 END) AS lastMonthLeads,
      SUM(CASE WHEN DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) BETWEEN :lastMonthStart AND :lastMonthEnd
             AND ${convertedLeadSql('l')}
           THEN 1 ELSE 0 END) AS lastMonthConverted
    FROM crm_forum_leads l
    ${roleOnlyWhere}
  `, { replacements: { thisMonthStart, lastMonthStart, lastMonthEnd, ...roleOnlyReplacements }, type: QueryTypes.SELECT });

  const apptTrendStatsQuery = sequelize.query<any>(`
    SELECT
      SUM(CASE WHEN DATE(a.date) >= :thisMonthStart THEN 1 ELSE 0 END) AS thisMonthAppointments,
      SUM(CASE WHEN DATE(a.date) BETWEEN :lastMonthStart AND :lastMonthEnd THEN 1 ELSE 0 END) AS lastMonthAppointments
    FROM appointments a
    WHERE 1=1 ${apptEmployeeFilter} ${apptBranchFilter}
  `, { replacements: { thisMonthStart, lastMonthStart, lastMonthEnd, uid: userId, branch: userBranch }, type: QueryTypes.SELECT });

  // ── Employee Stats ───────────────────────────────────────────────────────
  const employeeStatsQuery = sequelize.query<any>(
    `SELECT COUNT(*) AS totalEmployees FROM crm_employee WHERE COALESCE(status, 1) = 1${
      cat === 'branch_manager' && userBranch ? ' AND branch = :branch' : ''}`,
    { replacements: { branch: userBranch }, type: QueryTypes.SELECT }
  );

  // ── Opportunity Stats ────────────────────────────────────────────────────
  const opportunityBranchFilter = cat === 'branch_manager' && userBranch ? 'AND branchId = :branch' : '';
  const opportunityStatsQuery = sequelize.query<any>(`
    SELECT
      COUNT(*) AS totalOperations,
      SUM(CASE WHEN LOWER(COALESCE(status, '')) IN ('qualified','proposal','negotiation','in_progress') THEN 1 ELSE 0 END) AS activeOperations,
      SUM(CASE WHEN LOWER(COALESCE(status, '')) = 'won' THEN 1 ELSE 0 END) AS completedOperations
    FROM crm_opportunities
    WHERE is_deleted = 0 ${opportunityBranchFilter}
  `, { replacements: { branch: userBranch }, type: QueryTypes.SELECT });

  // ── Total Clients ──────────────────────────────────────────────────────────
  // Same definition the actual Clients page uses (src/app/api/admin/clients/route.ts):
  // a lead becomes a "Client" once its opportunity is won AND both finance
  // and compliance sign off on the workflow review — NOT just "any lead"
  // (the dashboard used to just relabel totalLeads as totalClients here).
  const clientRoleConditions: string[] = [];
  const clientReplacements: Record<string, unknown> = {};
  if (cat === 'branch_manager' && userBranch) {
    clientRoleConditions.push('l.branch = :branch');
    clientReplacements.branch = userBranch;
  } else if (cat === 'counselor' && userId) {
    clientRoleConditions.push('l.assignTo = :uid');
    clientReplacements.uid = userId;
  }
  if (hasDateRange) {
    clientRoleConditions.push('DATE(w.case_activated_at) BETWEEN :dateFrom AND :dateTo');
    Object.assign(clientReplacements, dateRangeReplacements);
  }
  const clientWhere = clientRoleConditions.length ? `AND ${clientRoleConditions.join(' AND ')}` : '';
  const clientStatsQuery = sequelize.query<any>(`
    SELECT COUNT(DISTINCT w.lead_id) AS totalClients
    FROM crm_opportunity_workflow_reviews w
    INNER JOIN (
      SELECT wr.lead_id, MAX(wr.id) AS maxId
      FROM crm_opportunity_workflow_reviews wr
      JOIN crm_opportunities owr ON owr.id = wr.opportunity_id AND owr.is_deleted = 0
      WHERE wr.finance_status = 'approved' AND wr.compliance_status = 'approved'
        AND TRIM(LOWER(COALESCE(owr.status, ''))) IN ('won', 'closed won', 'close won')
      GROUP BY lead_id
    ) latest ON latest.maxId = w.id
    JOIN crm_forum_leads l ON l.id = w.lead_id
    WHERE 1=1 ${clientWhere}
  `, { replacements: clientReplacements, type: QueryTypes.SELECT });

  // ── Branch count ─────────────────────────────────────────────────────────
  const branchStatsQuery = sequelize.query<any>(
    `SELECT COUNT(*) AS totalBranches FROM crm_branch`,
    { type: QueryTypes.SELECT }
  );

  // ── Recent Leads ─────────────────────────────────────────────────────────
  const recentLeadsQuery = sequelize.query<any>(`
    SELECT
      l.id, l.fname, l.lname, l.email, l.phone, l.status, l.priority,
      l.country_interest, l.service_interest, l.created, l.regdate,
      e.name AS assignedTo
    FROM crm_forum_leads l
    LEFT JOIN crm_employee e ON l.assignTo = e.id
    ${leadWhere}
    ORDER BY COALESCE(l.created, l.regdate) DESC
    LIMIT 10
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Today's Appointments ─────────────────────────────────────────────────
  const todayAppointmentsQuery = sequelize.query<any>(`
    SELECT
      a.id, a.date, a.appointtime, a.leadid, a.booked, a.done, a.not_done,
      a.meeting_status, a.meeting_verified,
      l.fname, l.lname, l.phone, l.mobile,
      e.name AS counselorName,
      b.branch AS branchName
    FROM appointments a
    LEFT JOIN crm_forum_leads l ON a.leadid = l.id
    LEFT JOIN crm_employee e ON a.counsilorid = e.id
    LEFT JOIN crm_branch b ON a.branch = b.id
    WHERE DATE(a.date) = :today ${apptEmployeeFilter} ${apptBranchFilter}
    ORDER BY a.appointtime ASC
    LIMIT 50
  `, { replacements: apptReplacements, type: QueryTypes.SELECT });

  // ── Today's Follow-ups ────────────────────────────────────────────────────
  const todayFollowUpsQuery = sequelize.query<any>(`
    SELECT
      r.id, r.lead_id, r.user_id, r.reminder_date, r.message, r.status, r.priority,
      l.fname, l.lname, l.phone, l.mobile,
      e.name AS employeeName
    FROM crm_follow_up_reminders r
    LEFT JOIN crm_forum_leads l ON r.lead_id = l.id
    LEFT JOIN crm_employee e ON r.user_id = e.id
    WHERE (
        DATE(r.reminder_date) = :today
        -- Overdue open follow-ups too: the "Pending Follow-ups" tile counts
        -- everything due on or before today, so listing only today's rows left
        -- yesterday's still-pending ones counted but invisible.
        OR (DATE(r.reminder_date) < :today AND COALESCE(r.status, 'pending') IN ('pending', 'rescheduled'))
      ) ${fuEmployeeFilter}
    -- Today's first, then overdue oldest-first. Plain "oldest first" with LIMIT 50 pushed
    -- today's follow-ups out of the list as soon as 50+ overdue ones existed.
    ORDER BY (DATE(r.reminder_date) = :today) DESC, r.reminder_date ASC
    LIMIT 50
  `, { replacements: { today, uid: userId }, type: QueryTypes.SELECT });

  // ── Recent Appointments ───────────────────────────────────────────────────
  const recentAppointmentsQuery = sequelize.query<any>(`
    SELECT
      a.id, a.date, a.appointtime, a.leadid,
      l.fname, l.lname, l.phone,
      e.name AS counselorName
    FROM appointments a
    LEFT JOIN crm_forum_leads l ON a.leadid = l.id
    LEFT JOIN crm_employee e ON a.counsilorid = e.id
    WHERE (a.date IS NULL OR DATE(a.date) >= :today)
      ${apptEmployeeFilter} ${apptBranchFilter}
    ORDER BY a.date ASC, a.appointtime ASC
    LIMIT 10
  `, { replacements: apptReplacements, type: QueryTypes.SELECT });

  // ── Status Breakdown ──────────────────────────────────────────────────────
  const statusBreakdownRowsQuery = sequelize.query<any>(`
    SELECT COALESCE(l.status, 'Unknown') AS status, COUNT(*) AS count
    FROM crm_forum_leads l
    ${leadWhere}
    GROUP BY COALESCE(l.status, 'Unknown')
    ORDER BY count DESC
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Priority Breakdown (Hot leads only) ───────────────────────────────────
  // Scoped to status = 'Hot' (the status crm_lead_status flags
  // uses_p_priority_scale — formerly 'Prospect') — previously missing, so
  // this widget silently included DNQ/Junk/Closed/etc. leads despite its
  // "Prospect Leads by Priority" title. Priority values also come from two
  // generations of the priority field (P1-P4 vs legacy free text like
  // Medium/Low/Hot/Cold) — bucket anything outside P1-P4 into "Other" so
  // the tiles' total always accounts for every matching lead instead of
  // silently dropping ~25% of them.
  const priorityWhere = leadWhere ? `${leadWhere} AND l.status = 'Hot'` : `WHERE l.status = 'Hot'`;
  const priorityBreakdownQuery = sequelize.query<any>(`
    SELECT
      CASE WHEN l.priority IN ('P1','P2','P3','P4') THEN l.priority ELSE 'Other' END AS name,
      COUNT(*) AS value
    FROM crm_forum_leads l
    ${priorityWhere}
    GROUP BY CASE WHEN l.priority IN ('P1','P2','P3','P4') THEN l.priority ELSE 'Other' END
    ORDER BY value DESC
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Source Breakdown ──────────────────────────────────────────────────────
  const sourceBreakdownQuery = sequelize.query<any>(`
    SELECT
      COALESCE(ms.name, l.market_source, 'Unknown') AS name,
      COUNT(*) AS value
    FROM crm_forum_leads l
    LEFT JOIN crm_source ms ON ms.id = CAST(l.market_source AS UNSIGNED)
    ${leadWhere}
    GROUP BY COALESCE(ms.name, l.market_source, 'Unknown')
    ORDER BY value DESC
    LIMIT 10
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Branch Performance ─────────────────────────────────────────────────────
  const branchPerformanceQuery = sequelize.query<any>(`
    SELECT
      COALESCE(b.branch, 'Unassigned') AS branch,
      COUNT(l.id) AS leads,
      SUM(CASE WHEN ${convertedLeadSql('l')} THEN 1 ELSE 0 END) AS converted
    FROM crm_forum_leads l
    LEFT JOIN crm_branch b ON l.branch = b.id
    ${leadWhere}
    GROUP BY COALESCE(b.branch, 'Unassigned')
    ORDER BY leads DESC
    LIMIT 8
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Top Employees ──────────────────────────────────────────────────────────
  const topEmployeesQuery = sequelize.query<any>(`
    SELECT
      e.id AS id,
      COALESCE(e.name, 'Unassigned') AS name,
      COUNT(l.id) AS leads,
      SUM(CASE WHEN ${convertedLeadSql('l')} THEN 1 ELSE 0 END) AS converted
    FROM crm_forum_leads l
    LEFT JOIN crm_employee e ON l.assignTo = e.id
    ${leadWhere}
    GROUP BY e.id, COALESCE(e.name, 'Unassigned')
    ORDER BY leads DESC
    LIMIT 30
  `, { replacements: leadReplacements, type: QueryTypes.SELECT });

  // ── Monthly Trend ──────────────────────────────────────────────────────────
  const monthlyLeadsQuery = sequelize.query<any>(`
    SELECT
      DATE_FORMAT(COALESCE(l.created, l.regdate), '%Y-%m') AS month,
      COUNT(*) AS count
    FROM crm_forum_leads l
    ${roleOnlyWhere ? roleOnlyWhere + ' AND' : 'WHERE'} DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :yearAgo
    GROUP BY DATE_FORMAT(COALESCE(l.created, l.regdate), '%Y-%m')
    ORDER BY month ASC
  `, { replacements: { yearAgo, ...roleOnlyReplacements }, type: QueryTypes.SELECT });

  // ── Daily Trend (30 days) ──────────────────────────────────────────────────
  const leadTrendQuery = sequelize.query<any>(`
    SELECT
      DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) AS date,
      COUNT(*) AS leads
    FROM crm_forum_leads l
    ${roleOnlyWhere ? roleOnlyWhere + ' AND' : 'WHERE'} DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) >= :monthAgo
    GROUP BY DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate))
    ORDER BY date ASC
  `, { replacements: { monthAgo, ...roleOnlyReplacements }, type: QueryTypes.SELECT });

  // Every query above is an independent read. Each one is a round trip to the database, so they are
  // sent together (the pool limits how many are in flight) instead of one after another.
  const [
    [leadStats],
    [moneyStats],
    revenueRows,
    [appointmentStats],
    [leadTrendStats],
    [apptTrendStats],
    [employeeStats],
    [opportunityStats],
    [clientStats],
    [branchStats],
    recentLeads,
    todayAppointments,
    todayFollowUps,
    recentAppointments,
    statusBreakdownRows,
    priorityBreakdown,
    sourceBreakdown,
    branchPerformance,
    topEmployees,
    monthlyLeads,
    leadTrend,
  ] = await Promise.all([
    leadStatsQuery,
    moneyStatsQuery,
    revenueRowsQuery,
    appointmentStatsQuery,
    leadTrendStatsQuery,
    apptTrendStatsQuery,
    employeeStatsQuery,
    opportunityStatsQuery,
    clientStatsQuery,
    branchStatsQuery,
    recentLeadsQuery,
    todayAppointmentsQuery,
    todayFollowUpsQuery,
    recentAppointmentsQuery,
    statusBreakdownRowsQuery,
    priorityBreakdownQuery,
    sourceBreakdownQuery,
    branchPerformanceQuery,
    topEmployeesQuery,
    monthlyLeadsQuery,
    leadTrendQuery,
  ]);

  const totalRevenueExVat = (revenueRows as any[]).reduce((sum, row) => {
    const payTotal = Number(row.payTotal || 0);
    if (!payTotal) return sum;
    if (Number(row.novat) === 1) return sum + payTotal;
    const { rate } = getBranchTaxInfo(row.branchName || row.branchAddress);
    return sum + payTotal / (1 + rate);
  }, 0);

  // ── Compose response ──────────────────────────────────────────────────────
  const totalLeads    = n(leadStats?.totalLeads);
  const convertedLeads = n(leadStats?.convertedLeads);
  const conversionRate = totalLeads > 0 ? Number(((convertedLeads / totalLeads) * 100).toFixed(1)) : 0;
  const totalOperations    = n(opportunityStats?.totalOperations);
  const completedOperations = n(opportunityStats?.completedOperations);
  const completionRate = totalOperations > 0 ? Number(((completedOperations / totalOperations) * 100).toFixed(1)) : 0;

  const formattedRecentLeads = recentLeads.map((lead: any) => ({
    id: lead.id,
    fname: lead.fname,
    lname: lead.lname,
    name: `${lead.fname || ''} ${lead.lname || ''}`.trim() || 'Unknown',
    email: lead.email,
    phone: lead.phone,
    status: lead.status || 'New',
    priority: lead.priority || 'P3',
    country_interest: lead.country_interest || 'Not specified',
    service_interest: lead.service_interest || 'Not specified',
    created: lead.created || lead.regdate,
    date: lead.created ? new Date(lead.created).toISOString().split('T')[0] : today,
    assignedTo: lead.assignedTo || 'Unassigned',
  }));

  const statusBreakdown = statusBreakdownRows.map((item: any) => ({
    status: item.status || 'Unknown',
    name: item.status || 'Unknown',
    count: n(item.count),
    value: n(item.count),
    percentage: totalLeads > 0 ? ((n(item.count) / totalLeads) * 100).toFixed(1) : '0',
  }));

  const statusDistributionColors = ['#35AE22','#289018','#50C835','#1C6B10','#B8DFB0','#0891b2'];

  const stats = {
    // Identity / role context
    roleCategory: cat,
    userBranch,
    dateRange: hasDateRange ? { from: dateFromParam, to: dateToParam, active: true } : { active: false },
    // Leads
    totalLeads,
    todayLeads: n(leadStats?.todayLeads),
    weekLeads: n(leadStats?.weekLeads),
    monthLeads: n(leadStats?.monthLeads),
    convertedLeads,
    pendingFollowups: n(leadStats?.pendingFollowups),
    followupLeads: n(leadStats?.pendingFollowups),
    // Appointments
    totalAppointments: n(appointmentStats?.totalAppointments),
    todayAppointments: n(appointmentStats?.todayAppointments),
    pendingAppointments: n(appointmentStats?.pendingAppointments),
    upcomingAppointments: n(appointmentStats?.upcomingAppointments),
    // People
    totalEmployees: n(employeeStats?.totalEmployees),
    totalBranches: n(branchStats?.totalBranches),
    totalClients: n(clientStats?.totalClients),
    // Finance
    totalRevenue: totalRevenueExVat,
    totalPayments: n(moneyStats?.totalPaidAmount),
    totalPaidAmount: n(moneyStats?.totalPaidAmount),
    totalBalance: n(moneyStats?.totalBalance),
    // Opportunities
    totalOperations,
    activeOperations: n(opportunityStats?.activeOperations),
    completedOperations,
    pendingTasks: n(leadStats?.pendingFollowups) + n(appointmentStats?.pendingAppointments),
    recentActivities: formattedRecentLeads.length,
    conversionRate,
    completionRate,
    monthlyLeads: monthlyLeads.map((item: any) => ({ month: item.month, count: n(item.count) })),
    statusBreakdown: statusBreakdownRows.map((item: any) => ({ name: item.status || 'Unknown', value: n(item.count) })),
    priorityBreakdown: priorityBreakdown.map((item: any) => ({ name: item.name, value: n(item.value) })),
    sourceBreakdown: sourceBreakdown.map((item: any) => ({ name: item.name, value: n(item.value) })),
    recentLeads: formattedRecentLeads,
    branchPerformance: branchPerformance.map((item: any) => ({
      branch: item.branch,
      leads: n(item.leads),
      conversion: n(item.leads) > 0 ? `${((n(item.converted) / n(item.leads)) * 100).toFixed(1)}%` : '0%',
    })),
    topEmployees: topEmployees.map((item: any) => ({
      id: item.id ? Number(item.id) : null,
      name: item.name,
      leads: n(item.leads),
      conversion: n(item.leads) > 0 ? `${((n(item.converted) / n(item.leads)) * 100).toFixed(1)}%` : '0%',
    })),
    todayCounselorAppointments: todayAppointments.length,
    todayCounselorFollowUps: todayFollowUps.length,
    // Month-over-month performance trend (used for the "achievement" view)
    monthTrend: {
      thisMonthLeads: n(leadTrendStats?.thisMonthLeads),
      lastMonthLeads: n(leadTrendStats?.lastMonthLeads),
      thisMonthConverted: n(leadTrendStats?.thisMonthConverted),
      lastMonthConverted: n(leadTrendStats?.lastMonthConverted),
      thisMonthAppointments: n(apptTrendStats?.thisMonthAppointments),
      lastMonthAppointments: n(apptTrendStats?.lastMonthAppointments),
    },
  };

  return {
    stats,
    recentLeads: formattedRecentLeads,
    recentAppointments,
    todayAppointments,
    todayFollowUps,
    statusBreakdown,
    graphData: {
      leadTrend: leadTrend.map((item: any) => ({
        date: item.date instanceof Date ? item.date.toISOString().split('T')[0] : String(item.date),
        leads: n(item.leads),
      })),
      statusDistribution: statusBreakdown.map((item: any, index: number) => ({
        name: item.status,
        value: item.count,
        color: statusDistributionColors[index % statusDistributionColors.length],
      })),
    },
  };
}

// 60s safety-net TTL: covers appointment/opportunity/employee-count changes
// that aren't wired to an explicit revalidateTag call. Lead and payment
// writes invalidate immediately (see the comment above computeDashboardData).
const getCachedDashboardData = unstable_cache(
  computeDashboardData,
  ['admin-dashboard'],
  { tags: [CACHE_TAGS.leads, CACHE_TAGS.appointments, CACHE_TAGS.payments, CACHE_TAGS.employees], revalidate: 60 },
);

export async function GET(request: NextRequest) {
  // This is the single API backing the CEO, Branch Manager, Counselor, and
  // Digital Marketing dashboards (see each dashboard component's fetch call)
  // and used to have no auth check at all - a bare, unauthenticated request
  // got full company-wide totals/revenue/branch performance/top-employee
  // leaderboard, and a `?employeeId=<id>` query param (never actually sent
  // by any real caller - grepped every fetch site) let anyone view any
  // specific employee's personal pipeline with zero ownership check. Removed
  // the employeeId override entirely and now always derive identity from the
  // verified session token.
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  try {
    const userId   = auth.id;
    const userRole = auth.role ?? 0;
    const userType = String(auth.type || '');
    const userBranch = auth.branch ?? 0;
    const cat = userRole === 1 ? 'admin' : roleCategory(userType);

    // ── Optional date-range filter (e.g. "this month") ────────────────────────
    // Absent by default (all-time) — the dashboard UI passes an explicit
    // dateFrom/dateTo (defaulting itself to the 1st-to-last-day of the current
    // month), but the API stays unscoped when neither is given so any other
    // caller keeps today's lifetime-totals behavior.
    const { searchParams } = new URL(request.url);
    const dateFromParam = searchParams.get('dateFrom');
    const dateToParam = searchParams.get('dateTo');

    const data = await getCachedDashboardData(cat, userBranch, userId, dateFromParam, dateToParam);

    // Company-wide totals (staff, branches, every opportunity) are not a counselor's business: blank them so they
    // aren't in the payload even though the counselor dashboard doesn't draw them.
    if (cat === 'counselor') {
      const companyWide = { totalEmployees: 0, totalBranches: 0, totalOperations: 0, activeOperations: 0, completedOperations: 0, completionRate: 0 };
      Object.assign(data.stats, companyWide);
    }

    return NextResponse.json({
      ...data.stats,
      success: true,
      data,
      generatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('Dashboard API error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch dashboard data', details: error.message },
      { status: 500 }
    );
  }
}
