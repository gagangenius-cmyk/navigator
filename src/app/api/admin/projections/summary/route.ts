import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { dubaiToday } from '@/lib/dubaiDate';
import { moneyScope } from '@/lib/moneyScope';
import { bucketProjections, projectionPeriods } from '@/lib/projections';
import { findProjections, type ProjectionRow } from '@/lib/projectionsServer';

const PERMISSIONS = ['all', 'leads.view', 'sales.view', 'sales.create'];

/** Dashboard figures: totals per currency, per counselor, and the projected leads behind them. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  if (!PERMISSIONS.some((p) => auth.permissions?.includes(p))) {
    return NextResponse.json({ error: 'You do not have permission to view sales projections' }, { status: 403 });
  }
  try {
    const periods = projectionPeriods(dubaiToday());
    // Everything still open, plus what was won in the current month or week.
    const rows = await findProjections(
      auth,
      `(p.status = 'open' OR (p.status = 'won' AND p.projected_date >= :from))`,
      { from: periods.weekStart < periods.monthStart ? periods.weekStart : periods.monthStart },
    );

    // Currencies are reported separately and never added together.
    const currencies = Array.from(new Set(rows.map((r) => r.currency))).sort((a, b) => (a === 'AED' ? -1 : b === 'AED' ? 1 : a.localeCompare(b)));
    const totals = currencies.map((currency) => {
      const inCurrency = rows.filter((r) => r.currency === currency);
      const byCounselor = new Map<number, ProjectionRow[]>();
      for (const row of inCurrency) {
        const id = Number(row.employeeId);
        if (!byCounselor.has(id)) byCounselor.set(id, []);
        byCounselor.get(id)!.push(row);
      }
      return {
        currency,
        buckets: bucketProjections(inCurrency, periods),
        counselors: Array.from(byCounselor, ([employeeId, list]) => ({
          employeeId,
          name: list[0].employeeName || 'Unassigned',
          openLeads: list.filter((r) => r.status === 'open').length,
          buckets: bucketProjections(list, periods),
        })).sort((a, b) => b.buckets.month.amount - a.buckets.month.amount),
      };
    });

    return NextResponse.json({ scope: moneyScope(auth), periods, totals, leads: rows });
  } catch (error) {
    console.error('Error building the projection summary:', error);
    return NextResponse.json({ error: 'Failed to load sales projections' }, { status: 500 });
  }
}
