'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatDueDate } from '@/lib/installments';
import type { ProjectionBuckets, ProjectionPeriods, ProjectionTotals } from '@/lib/projections';

interface Summary {
  scope: 'all' | 'branch' | 'own';
  periods: ProjectionPeriods;
  totals: Array<{
    currency: string;
    buckets: ProjectionBuckets;
    counselors: Array<{ employeeId: number; name: string; openLeads: number; buckets: ProjectionBuckets }>;
  }>;
  leads: Array<{ id: number; leadId: number; leadName: string; employeeId: number; employeeName: string | null; amount: string; currency: string; date: string; status: string }>;
}

type Period = 'today' | 'week' | 'month' | 'overdue' | 'later';
const PERIODS: Array<{ key: Period; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'overdue', label: 'Date passed' },
  { key: 'later', label: 'After this month' },
];

const money = (currency: string, n: number) => `${currency} ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const leadsText = (t: ProjectionTotals) => `${t.count} lead${t.count === 1 ? '' : 's'}`;

function inPeriod(lead: Summary['leads'][number], period: Period, p: ProjectionPeriods) {
  if (period === 'today') return lead.date === p.today;
  if (period === 'week') return lead.date >= p.weekStart && lead.date <= p.weekEnd;
  if (period === 'month') return lead.date >= p.monthStart && lead.date <= p.monthEnd;
  if (period === 'overdue') return lead.status === 'open' && lead.date < p.today;
  return lead.status === 'open' && lead.date > p.monthEnd;
}

export default function SalesProjectionOverview() {
  const [data, setData] = useState<Summary | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [counselorId, setCounselorId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [hidden, setHidden] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/admin/projections/summary', { cache: 'no-store' });
      if (res.status === 403) { setHidden(true); return; }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load sales projections');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sales projections');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (hidden) return null;
  if (error) {
    return (
      <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {error} <button type="button" onClick={load} className="ml-2 font-medium underline">Retry</button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-slate-500">Loading sales projections…</p>;

  const own = data.scope === 'own';
  const title = own ? 'My sales projection' : data.scope === 'branch' ? 'Branch sales projection' : 'Company sales projection';
  const listed = data.leads.filter((l) => inPeriod(l, period, data.periods) && (counselorId === null || Number(l.employeeId) === counselorId));

  return (
    <section className="space-y-4" aria-label={title}>
      <div>
        <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-500">What {own ? 'you expect' : 'counselors expect'} to sell. Add it with the blue chart button on a lead.</p>
      </div>

      {data.totals.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No sales projections yet.</div>
      ) : data.totals.map((t) => (
        <div key={t.currency} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {PERIODS.slice(0, 4).map(({ key, label }) => (
              <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}
                className={`rounded-lg border bg-white p-4 text-left hover:shadow ${period === key ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}>
                <p className="text-xs font-medium text-slate-500">{label}</p>
                <p className={`mt-1 break-words text-xl font-semibold ${key === 'overdue' && t.buckets[key].count ? 'text-red-600' : 'text-slate-900'}`}>{money(t.currency, t.buckets[key].amount)}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {leadsText(t.buckets[key])}{key !== 'overdue' && t.buckets[key].wonCount > 0 ? ` · won ${money(t.currency, t.buckets[key].wonAmount)}` : ''}
                </p>
              </button>
            ))}
          </div>

          {!own && (
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-semibold text-slate-900">By counselor ({t.currency})</h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">Counselor</th><th className="py-1 pr-3 text-right">Open leads</th>
                      <th className="py-1 pr-3 text-right">Today</th><th className="py-1 pr-3 text-right">This week</th>
                      <th className="py-1 pr-3 text-right">This month</th><th className="py-1 pr-3 text-right">Won this month</th><th className="py-1 text-right">Date passed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.counselors.map((c) => (
                      <tr key={c.employeeId} className={`border-t border-slate-100 ${counselorId === c.employeeId ? 'bg-blue-50' : ''}`}>
                        <td className="py-1.5 pr-3">
                          <button type="button" onClick={() => setCounselorId(counselorId === c.employeeId ? null : c.employeeId)} className="text-left font-medium text-blue-700 hover:underline">{c.name}</button>
                        </td>
                        <td className="py-1.5 pr-3 text-right">{c.openLeads}</td>
                        {(['today', 'week', 'month'] as const).map((k) => (
                          <td key={k} className="py-1.5 pr-3 text-right whitespace-nowrap">{money(t.currency, c.buckets[k].amount)} <span className="text-xs text-slate-400">({c.buckets[k].count})</span></td>
                        ))}
                        <td className="py-1.5 pr-3 text-right whitespace-nowrap text-green-700">{money(t.currency, c.buckets.month.wonAmount)}</td>
                        <td className="py-1.5 text-right whitespace-nowrap">{c.buckets.overdue.count ? <span className="text-red-600">{c.buckets.overdue.count}</span> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ))}

      {data.leads.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="mr-auto text-sm font-semibold text-slate-900">
              Projected leads ({listed.length}){counselorId !== null && (
                <button type="button" onClick={() => setCounselorId(null)} className="ml-2 text-xs font-medium text-blue-700 underline">all counselors</button>
              )}
            </h3>
            {PERIODS.map(({ key, label }) => (
              <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${period === key ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                {label}
              </button>
            ))}
          </div>
          {listed.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No projected leads for this period.</p>
          ) : (
            <div className="mt-3 max-h-80 overflow-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-slate-500">
                  <tr><th className="py-1 pr-3">Expected by</th><th className="py-1 pr-3">Lead</th>{!own && <th className="py-1 pr-3">Counselor</th>}<th className="py-1 pr-3 text-right">Amount</th><th className="py-1">Status</th></tr>
                </thead>
                <tbody>
                  {listed.map((l) => (
                    <tr key={l.id} className="border-t border-slate-100">
                      <td className={`py-1.5 pr-3 whitespace-nowrap ${l.status === 'open' && l.date < data.periods.today ? 'font-medium text-red-600' : ''}`}>{formatDueDate(l.date)}</td>
                      <td className="py-1.5 pr-3"><Link href={`/admin/leads/${l.leadId}/edit`} className="text-blue-700 hover:underline">{l.leadName || `Lead #${l.leadId}`}</Link></td>
                      {!own && <td className="py-1.5 pr-3">{l.employeeName || '—'}</td>}
                      <td className="py-1.5 pr-3 text-right whitespace-nowrap">{money(l.currency, Number(l.amount))}</td>
                      <td className="py-1.5 capitalize">{l.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
