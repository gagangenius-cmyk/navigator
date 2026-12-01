'use client';

import ExportOnly from '@/components/shared/ExportOnly';
import { useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { dubaiDayOfUtc, dubaiToday } from '@/lib/dubaiDate';
import { formatDueDate } from '@/lib/installments';
import { NO_REASON, isMissed, projectionPeriods, type ProjectionStatus, type ReportSummary } from '@/lib/projections';

interface Row {
  id: number;
  leadId: number;
  leadName: string | null;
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
interface Report {
  today: string;
  summaries: Array<ReportSummary & { currency: string }>;
  rows: Row[];
  truncated: boolean;
}

type Result = 'all' | 'open' | 'missed' | 'won' | 'lost' | 'cancelled';
const RESULTS: Array<{ key: Result; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'missed', label: 'Date passed' },
  { key: 'won', label: 'Won' },
  { key: 'lost', label: 'Lost' },
  { key: 'cancelled', label: 'Removed' },
];

const money = (currency: string, n: number) => `${currency} ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const day = (value: string) => formatDueDate(value);

function resultOf(row: Row, today: string) {
  if (row.status === 'cancelled') return { text: 'Removed', color: 'bg-slate-100 text-slate-600' };
  if (row.status === 'won') return { text: 'Won', color: 'bg-green-100 text-green-800' };
  if (row.status === 'lost') return { text: 'Lost', color: 'bg-red-100 text-red-800' };
  if (isMissed(row, today)) return { text: 'Date passed', color: 'bg-amber-100 text-amber-800' };
  return { text: 'Open', color: 'bg-blue-100 text-blue-800' };
}

export default function SalesProjectionReportPage() {
  const periods = projectionPeriods(dubaiToday());
  const lastMonthEnd = new Date(Date.parse(`${periods.monthStart}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const presets = [
    { label: 'All dates', from: '', to: '' },
    { label: 'This week', from: periods.weekStart, to: periods.weekEnd },
    { label: 'This month', from: periods.monthStart, to: periods.monthEnd },
    { label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
  ];
  const [range, setRange] = useState({ from: '', to: '' });
  const [counselor, setCounselor] = useState(0);
  const [result, setResult] = useState<Result>('all');

  const query = new URLSearchParams();
  if (range.from) query.set('from', range.from);
  if (range.to) query.set('to', range.to);
  const report = useQuery({
    queryKey: ['projection-report', range.from, range.to],
    queryFn: () => apiClient<Report>(`/api/admin/reports/sales-projections?${query}`),
    placeholderData: keepPreviousData,
  });
  const data = report.data;
  const exportQuery = new URLSearchParams(query);
  exportQuery.set('format', 'csv');
  if (counselor) exportQuery.set('employeeId', String(counselor));

  const people = new Map<number, string>();
  data?.rows.forEach((r) => people.set(Number(r.employeeId), r.employeeName || 'Unassigned'));
  const listed = (data?.rows || []).filter((r) => {
    if (counselor && Number(r.employeeId) !== counselor) return false;
    if (result === 'all') return true;
    if (result === 'missed') return isMissed(r, data!.today);
    return r.status === result;
  });

  const control = 'rounded-md border border-slate-200 px-2 py-1.5 text-sm text-slate-700';
  const chip = (on: boolean) => `rounded-md border px-3 py-1.5 text-xs font-medium ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`;
  const card = 'rounded-lg border border-slate-200 bg-white p-4';
  const th = 'py-2 pr-3 font-medium';
  const td = 'py-2 pr-3 align-top';

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Sales Projections</h1>
          <p className="text-sm text-slate-500">What was expected, what came in, and why the rest did not.</p>
        </div>
        <div className="flex gap-2">
          <ExportOnly>
            <a href={`/api/admin/reports/sales-projections?${exportQuery}`} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700">
              <Download className="h-4 w-4" /> CSV
            </a>
          </ExportOnly>
          <button type="button" onClick={() => void report.refetch()} aria-label="Refresh report" className="rounded-md border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50">
            <RefreshCw className={`h-4 w-4 ${report.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className={`${card} flex flex-wrap items-center gap-2`}>
        <span className="text-xs font-semibold uppercase text-slate-500">Expected date</span>
        {presets.map((p) => (
          <button key={p.label} type="button" aria-pressed={range.from === p.from && range.to === p.to} onClick={() => setRange({ from: p.from, to: p.to })} className={chip(range.from === p.from && range.to === p.to)}>{p.label}</button>
        ))}
        <input type="date" aria-label="Expected from" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} className={control} />
        <span className="text-sm text-slate-400">to</span>
        <input type="date" aria-label="Expected to" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} className={control} />
        <select aria-label="Counselor" value={counselor} onChange={(e) => setCounselor(Number(e.target.value))} className={control}>
          <option value={0}>All counselors</option>
          {[...people].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      {report.error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {report.error.message} <button type="button" onClick={() => void report.refetch()} className="ml-2 font-medium underline">Retry</button>
        </div>
      )}
      {!data && !report.error && <p className="text-sm text-slate-500">Loading…</p>}
      {data && data.rows.length === 0 && <div className={`${card} text-sm text-slate-500`}>No sales projections for these dates.</div>}

      {data?.summaries.map((s) => {
        // The counselor filter narrows the summary to that person's own figures.
        const figures = counselor ? s.counselors.find((c) => c.employeeId === counselor) : s;
        if (!figures) return null;
        const tiles = [
          { label: 'Projected', t: figures.total, color: 'text-slate-900' },
          { label: 'Won', t: figures.won, color: 'text-green-700' },
          { label: 'Lost', t: figures.lost, color: 'text-red-600' },
          { label: 'Open', t: figures.open, color: 'text-blue-700' },
          { label: 'Date passed (in open)', t: figures.missed, color: 'text-amber-600' },
        ];
        return (
          <section key={s.currency} className="space-y-4" aria-label={`${s.currency} projections`}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
              {tiles.map((tile) => (
                <div key={tile.label} className={card}>
                  <p className="text-xs text-slate-500">{tile.label}</p>
                  <p className={`mt-1 break-words text-lg font-semibold ${tile.color}`}>{money(s.currency, tile.t.amount)}</p>
                  <p className="text-xs text-slate-500">{tile.t.count} lead{tile.t.count === 1 ? '' : 's'}</p>
                </div>
              ))}
              <div className={card}>
                <p className="text-xs text-slate-500">Win rate</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{figures.winRate === null ? '—' : `${figures.winRate}%`}</p>
                <p className="text-xs text-slate-500">{figures.delayed} moved after date passed</p>
              </div>
            </div>

            {!counselor && (
              <div className="grid gap-4 xl:grid-cols-3">
                <div className={`${card} overflow-x-auto xl:col-span-2`}>
                  <h2 className="text-sm font-semibold text-slate-900">By counselor ({s.currency})</h2>
                  <table className="mt-2 w-full min-w-[620px] text-sm">
                    <thead className="text-left text-xs uppercase text-slate-500">
                      <tr><th className={th}>Counselor</th><th className={`${th} text-right`}>Projected</th><th className={`${th} text-right`}>Won</th><th className={`${th} text-right`}>Lost</th><th className={`${th} text-right`}>Open</th><th className={`${th} text-right`}>Date passed</th><th className={`${th} text-right`}>Win rate</th></tr>
                    </thead>
                    <tbody>
                      {s.counselors.map((c) => (
                        <tr key={c.employeeId} className="border-t border-slate-100">
                          <td className={td}><button type="button" onClick={() => setCounselor(c.employeeId)} className="text-left font-medium text-blue-700 hover:underline">{c.name}</button></td>
                          {[c.total, c.won, c.lost, c.open].map((t, i) => (
                            <td key={i} className={`${td} whitespace-nowrap text-right`}>{money(s.currency, t.amount)} <span className="text-xs text-slate-400">({t.count})</span></td>
                          ))}
                          <td className={`${td} text-right ${c.missed.count ? 'text-amber-600' : ''}`}>{c.missed.count || '—'}</td>
                          <td className={`${td} text-right`}>{c.winRate === null ? '—' : `${c.winRate}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={card}>
                  <h2 className="text-sm font-semibold text-slate-900">Why sales were lost</h2>
                  {s.reasons.length === 0 ? <p className="mt-2 text-sm text-slate-500">Nothing lost in these dates.</p> : (
                    <ul className="mt-2 space-y-2 text-sm">
                      {s.reasons.map((r) => (
                        <li key={r.reason} className="flex justify-between gap-3 border-b border-slate-100 pb-1">
                          <span className="text-slate-700">{r.reason} <span className="text-xs text-slate-400">({r.count})</span></span>
                          <span className="whitespace-nowrap font-semibold">{money(s.currency, r.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </section>
        );
      })}

      {data && data.rows.length > 0 && (
        <div className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-sm font-semibold text-slate-900">Every projection ({listed.length})</h2>
            {RESULTS.map((r) => <button key={r.key} type="button" aria-pressed={result === r.key} onClick={() => setResult(r.key)} className={chip(result === r.key)}>{r.label}</button>)}
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs uppercase text-slate-500">
                <tr><th className={th}>Expected by</th><th className={th}>Lead</th><th className={th}>Counselor</th><th className={`${th} text-right`}>Amount</th><th className={th}>Result</th><th className={th}>Reason</th><th className={th}>History</th></tr>
              </thead>
              <tbody>
                {listed.map((r) => {
                  const state = resultOf(r, data.today);
                  return (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className={`${td} whitespace-nowrap`}>{day(r.date)}</td>
                      <td className={td}>
                        <Link href={`/admin/leads/${r.leadId}/edit`} className="text-blue-700 hover:underline">{r.leadName || `Lead #${r.leadId}`}</Link>
                        {r.note && <p className="max-w-xs text-xs text-slate-500">{r.note}</p>}
                      </td>
                      <td className={td}>{r.employeeName || '—'}</td>
                      <td className={`${td} whitespace-nowrap text-right`}>{money(r.currency, Number(r.amount))}</td>
                      <td className={td}><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${state.color}`}>{state.text}</span></td>
                      <td className={td}>
                        {r.status === 'lost' || r.status === 'cancelled' ? (
                          <>
                            <p className="text-slate-800">{r.closeReason || NO_REASON}</p>
                            {r.closeNote && <p className="max-w-xs text-xs text-slate-500">{r.closeNote}</p>}
                          </>
                        ) : '—'}
                        {r.delayCount > 0 && <p className="mt-1 max-w-xs text-xs text-amber-700">Moved {r.delayCount}× after date passed: {r.delayReason}</p>}
                      </td>
                      <td className={`${td} whitespace-nowrap text-xs text-slate-500`}>
                        <p>Added {day(dubaiDayOfUtc(r.createdAt))}{r.createdByName ? ` by ${r.createdByName}` : ''}</p>
                        {r.closedAt && <p>Closed {day(dubaiDayOfUtc(r.closedAt))}{r.closedByName ? ` by ${r.closedByName}` : ''}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {listed.length === 0 && <p className="py-3 text-sm text-slate-500">Nothing matches this filter.</p>}
          </div>
          {data.truncated && <p className="mt-2 text-xs text-amber-700">Showing the first 5,000 projections. Narrow the dates to see the rest.</p>}
        </div>
      )}
    </div>
  );
}
