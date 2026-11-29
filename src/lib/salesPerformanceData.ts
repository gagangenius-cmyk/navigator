// Sales Performance report. Months are sales periods, revenue is verified money
// received (as in targets and Lead Performance) and "won" is a converted lead.
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { listCollections, type Collection } from '@/lib/collections';
import { isConvertedLead } from '@/lib/leadConversion';
import { recentPeriods } from '@/lib/salesPeriods';
import type { SalesPeriod } from '@/lib/salesPeriodPolicy';

export interface SalesPerformanceParams {
  branchId?: number | null;
  counselorId?: number | null;
  months?: number;
}

export interface MonthlyPoint {
  month: string;
  monthLabel: string;
  leadsCount: number;
  wonCount: number;
  revenueAed: number;
  avgSaleAed: number;
  conversionRate: number;
}

export interface BreakdownRow {
  label: string;
  count: number;
  percent: number;
}

export interface EntityPerformanceRow {
  id: number;
  name: string;
  branchId?: number | null;
  branchName?: string | null;
  branchManagerName?: string | null;
  leadsCount: number;
  wonCount: number;
  revenueAed: number;
  avgSaleAed: number;
  conversionRate: number;
}

export interface SourcePerformanceRow {
  source: string;
  leadsCount: number;
  wonCount: number;
  revenueAed: number;
  avgSaleAed: number;
  conversionRate: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

interface Lead {
  id: number;
  day: string;
  branchId: number | null;
  counselorId: number | null;
  status: string | null;
  source: string | null;
  converted: boolean;
}

interface Money extends Collection { source: string | null }

export interface SalesData {
  periods: SalesPeriod[];
  leads: Lead[];
  money: Money[];
}

/** Everything the report needs, loaded once and scoped by the caller's branch / counselor. */
export async function loadSalesData(params: SalesPerformanceParams): Promise<SalesData> {
  const periods = await recentPeriods(Math.min(24, Math.max(1, params.months || 3)));
  const from = periods[0].startDate;
  const to = periods[periods.length - 1].endDate;

  const sourceName = 'COALESCE(s.name, l.market_source)';
  const sourceJoin = 'LEFT JOIN crm_source s ON s.id = CAST(l.market_source AS UNSIGNED)';
  const leadDay = 'DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate))';
  const [rows, collections] = await Promise.all([
    sequelize.query<Omit<Lead, 'converted' | 'day'> & { day: string; opportunityStatus: string | null; paid: string | null }>(
      `SELECT l.id, DATE_FORMAT(${leadDay}, '%Y-%m-%d') AS day, l.branch AS branchId, l.assignTo AS counselorId,
              l.status, l.opportunity_status AS opportunityStatus, ${sourceName} AS source, m.paid
       FROM crm_forum_leads l ${sourceJoin}
       LEFT JOIN (SELECT leadId, SUM(paidYet) AS paid FROM crm_contract_ledger GROUP BY leadId) m ON m.leadId = l.id
       WHERE ${leadDay} BETWEEN :from AND :to`,
      { replacements: { from, to }, type: QueryTypes.SELECT },
    ),
    listCollections(from, to),
  ]);

  const leadIds = [...new Set(collections.map((c) => c.leadId).filter(Boolean))];
  const sources = leadIds.length
    ? await sequelize.query<{ id: number; source: string | null }>(
        `SELECT l.id, ${sourceName} AS source FROM crm_forum_leads l ${sourceJoin} WHERE l.id IN (:leadIds)`,
        { replacements: { leadIds }, type: QueryTypes.SELECT },
      )
    : [];
  const sourceByLead = new Map(sources.map((s) => [Number(s.id), s.source]));

  const inScope = (branchId: number | null, counselorId: number | null) =>
    (!params.branchId || Number(branchId) === params.branchId)
    && (!params.counselorId || Number(counselorId) === params.counselorId);

  return {
    periods,
    leads: rows
      .filter((l) => inScope(l.branchId, l.counselorId))
      .map((l) => ({ ...l, converted: isConvertedLead(l.status, l.opportunityStatus, l.paid) })),
    money: collections
      .filter((c) => c.verified && inScope(c.branchId, c.employeeId))
      .map((c) => ({ ...c, source: sourceByLead.get(Number(c.leadId)) ?? null })),
  };
}

/** Totals for one slice of leads and payments. */
function figures(leads: Lead[], money: Money[]) {
  const leadsCount = leads.length;
  const wonCount = leads.filter((l) => l.converted).length;
  const revenueAed = round2(money.reduce((sum, m) => sum + m.amount, 0));
  const payingClients = new Set(money.map((m) => m.leadId)).size;
  return {
    leadsCount,
    wonCount,
    revenueAed,
    avgSaleAed: payingClients ? round2(revenueAed / payingClients) : 0,
    conversionRate: leadsCount ? round2((wonCount / leadsCount) * 100) : 0,
  };
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

export function monthlyTrend({ periods, leads, money }: SalesData): MonthlyPoint[] {
  return periods.map((period) => {
    const within = (day: string) => day >= period.startDate && day <= period.endDate;
    return {
      month: period.key,
      monthLabel: new Date(`${period.key}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      ...figures(leads.filter((l) => within(l.day)), money.filter((m) => within(m.day))),
    };
  });
}

function breakdown(labels: Array<string | null>, fallback: string): BreakdownRow[] {
  return [...groupBy(labels, (l) => l?.trim() || fallback).entries()]
    .map(([label, items]) => ({ label, count: items.length, percent: round2((items.length / labels.length) * 100) }))
    .sort((a, b) => b.count - a.count);
}

export const leadStatusBreakdown = ({ leads }: SalesData) => breakdown(leads.map((l) => l.status), 'No status');
export const leadSourceBreakdown = ({ leads }: SalesData) => breakdown(leads.map((l) => l.source), 'Unknown source');

export function sourcePerformance({ leads, money }: SalesData): SourcePerformanceRow[] {
  const name = (value: string | null) => value?.trim() || 'Unknown source';
  const leadsBy = groupBy(leads, (l) => name(l.source));
  const moneyBy = groupBy(money, (m) => name(m.source));
  return [...new Set([...leadsBy.keys(), ...moneyBy.keys()])]
    .map((source) => ({ source, ...figures(leadsBy.get(source) || [], moneyBy.get(source) || []) }))
    .sort((a, b) => b.revenueAed - a.revenueAed || b.leadsCount - a.leadsCount);
}

export async function branchPerformance({ leads, money }: SalesData): Promise<EntityPerformanceRow[]> {
  const branches = await sequelize.query<{ id: number; name: string; manager: string | null }>(
    `SELECT b.id, b.branch AS name,
       (SELECT e.name FROM crm_employee e JOIN crm_role r ON r.id = e.role
        WHERE r.name IN ('Team Leader', 'Area Manager') AND e.branch = b.id AND e.status = 1 LIMIT 1) AS manager
     FROM crm_branch b WHERE b.status = 1`,
    { type: QueryTypes.SELECT },
  );
  const leadsBy = groupBy(leads, (l) => String(l.branchId));
  const moneyBy = groupBy(money, (m) => String(m.branchId));
  return branches
    .map((b) => ({
      id: b.id,
      name: b.name,
      branchManagerName: b.manager || 'Unassigned',
      ...figures(leadsBy.get(String(b.id)) || [], moneyBy.get(String(b.id)) || []),
    }))
    .sort((a, b) => b.revenueAed - a.revenueAed || b.leadsCount - a.leadsCount);
}

/** Only people with at least one lead or payment in the window. Includes leavers, so totals add up. */
export async function counselorPerformance({ leads, money }: SalesData): Promise<EntityPerformanceRow[]> {
  const leadsBy = groupBy(leads, (l) => String(l.counselorId || 0));
  const moneyBy = groupBy(money, (m) => String(m.employeeId || 0));
  const ids = [...new Set([...leadsBy.keys(), ...moneyBy.keys()])].map(Number).filter(Boolean);
  if (!ids.length) return [];
  const people = await sequelize.query<{ id: number; name: string; branchId: number | null; branchName: string | null }>(
    `SELECT e.id, e.name, e.branch AS branchId, b.branch AS branchName
     FROM crm_employee e LEFT JOIN crm_branch b ON b.id = e.branch WHERE e.id IN (:ids)`,
    { replacements: { ids }, type: QueryTypes.SELECT },
  );
  return people
    .map((p) => ({
      id: p.id,
      name: p.name,
      branchId: p.branchId,
      branchName: p.branchName || 'N/A',
      ...figures(leadsBy.get(String(p.id)) || [], moneyBy.get(String(p.id)) || []),
    }))
    .sort((a, b) => b.revenueAed - a.revenueAed || b.leadsCount - a.leadsCount);
}
