'use client';

import { useCallback, useEffect, useState } from 'react';
import { History, Pencil, Plus, Target, Users, User, X, Ban } from 'lucide-react';
import { dubaiToday } from '@/lib/dubaiDate';
import SalesPeriodPanel from '@/components/targets/SalesPeriodPanel';
import { useSalesPeriods } from '@/hooks/useSalesPeriods';
import { quarterRange, shiftKey } from '@/lib/salesPeriodPolicy';
import type { TargetPace, TargetScope } from '@/lib/targetPolicy';

interface TargetRow {
  id: number;
  scope: TargetScope;
  ownerId: number;
  ownerName: string;
  createdByName: string;
  startDate: string;
  endDate: string;
  amount: number;
  notes: string | null;
  status: 'active' | 'cancelled';
  teamSize: number | null;
  achieved: number;
  pending: number;
  allocated: number | null;
  canModify: boolean;
  periodFrom: string | null;
  periodTo: string | null;
  pace: TargetPace;
  expected: number;
  daysLeft: number;
}

interface Person { id: number; name: string; roleName: string | null }
interface HistoryRow { id: number; action: string; actorName: string; createdAt: string; beforeValues: unknown; afterValues: unknown }
type Period = 'current' | 'upcoming' | 'past' | 'all';
interface Form { id: number | null; scope: TargetScope; ownerId: string; startDate: string; endDate: string; periodFrom: string | null; periodTo: string | null; amount: string; notes: string }

const money = (value: number) => `AED ${Math.round(value).toLocaleString('en-US')}`;
const day = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const PACE: Record<TargetPace, { label: string; badge: string; bar: string }> = {
  achieved: { label: 'Achieved', badge: 'bg-emerald-100 text-emerald-800', bar: 'bg-emerald-600' },
  on_track: { label: 'On track', badge: 'bg-blue-100 text-blue-800', bar: 'bg-blue-600' },
  behind: { label: 'Behind', badge: 'bg-amber-100 text-amber-800', bar: 'bg-amber-500' },
  missed: { label: 'Missed', badge: 'bg-red-100 text-red-800', bar: 'bg-red-500' },
  upcoming: { label: 'Upcoming', badge: 'bg-gray-100 text-gray-700', bar: 'bg-gray-400' },
};

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

export default function TargetsPage() {
  const sales = useSalesPeriods();
  const [targets, setTargets] = useState<TargetRow[]>([]);
  const [assignable, setAssignable] = useState<{ team: Person[]; individual: Person[] }>({ team: [], individual: [] });
  const [period, setPeriod] = useState<Period>('current');
  const [showCancelled, setShowCancelled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<{ target: TargetRow; rows: HistoryRow[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const json = await api(`/api/targets${showCancelled ? '?includeCancelled=1' : ''}`);
      setTargets(json.targets);
      setAssignable(json.assignable);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load targets');
    } finally {
      setLoading(false);
    }
  }, [showCancelled]);

  useEffect(() => { load(); }, [load]);

  const today = dubaiToday();
  const visible = targets.filter((t) =>
    period === 'all' ? true
      : period === 'current' ? t.startDate <= today && t.endDate >= today
      : period === 'upcoming' ? t.startDate > today
      : t.endDate < today);
  const teams = visible.filter((t) => t.scope === 'team');
  const individuals = visible.filter((t) => t.scope === 'individual');
  // Team and counselor targets describe the same money, so total one level only.
  const headline = (individuals.length ? individuals : teams).filter((t) => t.status === 'active');
  const total = (key: 'amount' | 'achieved' | 'pending') => headline.reduce((sum, t) => sum + t[key], 0);
  const canCreate = assignable.team.length > 0 || assignable.individual.length > 0;

  /** Dates of the sales periods from..to, or null while they are loading. */
  const periodRange = (from: string, to: string) => {
    const first = sales.data?.periods.find((p) => p.key === from);
    const last = sales.data?.periods.find((p) => p.key === to);
    return first && last ? { periodFrom: from, periodTo: to, startDate: first.startDate, endDate: last.endDate } : null;
  };
  const currentKey = sales.data?.currentKey;
  const presets = currentKey ? ([
    ['This sales month', currentKey, currentKey],
    ['Next sales month', shiftKey(currentKey, 1), shiftKey(currentKey, 1)],
    ['This quarter', quarterRange(currentKey).from, quarterRange(currentKey).to],
  ] as const) : [];

  const openCreate = () => {
    setFormError('');
    const dates = (currentKey && periodRange(currentKey, currentKey)) || { periodFrom: null, periodTo: null, startDate: '', endDate: '' };
    setForm({ id: null, scope: assignable.team.length ? 'team' : 'individual', ownerId: '', ...dates, amount: '', notes: '' });
  };
  const openEdit = (t: TargetRow) => {
    setFormError('');
    setForm({ id: t.id, scope: t.scope, ownerId: String(t.ownerId), startDate: t.startDate, endDate: t.endDate, periodFrom: t.periodFrom, periodTo: t.periodTo, amount: String(t.amount), notes: t.notes || '' });
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setSaving(true);
    setFormError('');
    try {
      const body = JSON.stringify({ ...form, ownerId: Number(form.ownerId), amount: Number(form.amount) });
      await api(form.id ? `/api/targets/${form.id}` : '/api/targets', { method: form.id ? 'PATCH' : 'POST', body });
      setForm(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save target');
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (t: TargetRow) => {
    if (!confirm(`Cancel the ${money(t.amount)} target for ${t.ownerName}? It stays in the history.`)) return;
    try {
      await api(`/api/targets/${t.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel target');
    }
  };

  const openHistory = async (t: TargetRow) => {
    try {
      const json = await api(`/api/targets/${t.id}`);
      setHistory({ target: t, rows: json.history });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history');
    }
  };

  const card = (t: TargetRow) => {
    const percent = t.amount ? (t.achieved / t.amount) * 100 : 0;
    const pace = PACE[t.pace];
    const cancelled = t.status === 'cancelled';
    return (
      <article key={t.id} className={`min-w-0 rounded-lg border border-gray-200 bg-white p-4 shadow-sm ${cancelled ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="break-words font-bold text-gray-900">{t.ownerName}{t.scope === 'team' && <span className="ml-2 text-xs font-medium text-gray-500">team of {t.teamSize}</span>}</h3>
            <p className="text-xs text-gray-500">{day(t.startDate)} – {day(t.endDate)} · set by {t.createdByName}</p>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cancelled ? 'bg-gray-100 text-gray-600' : pace.badge}`}>{cancelled ? 'Cancelled' : pace.label}</span>
        </div>

        <div className="mt-3 flex items-baseline justify-between gap-2">
          <p className="text-lg font-bold text-gray-900">{money(t.achieved)} <span className="text-sm font-medium text-gray-500">of {money(t.amount)}</span></p>
          <p className="text-sm font-semibold text-gray-700">{percent.toFixed(0)}%</p>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100">
          <div className={`h-full rounded-full ${pace.bar}`} style={{ width: `${Math.min(100, percent)}%` }} />
        </div>
        <p className="mt-2 text-xs text-gray-600">
          {t.pace === 'upcoming' ? 'Not started yet' : `Expected by today ${money(t.expected)} · ${t.daysLeft} day${t.daysLeft === 1 ? '' : 's'} left`}
          {t.pending > 0 && ` · ${money(t.pending)} awaiting accounts verification`}
        </p>
        {t.allocated !== null && (
          <p className={`mt-1 text-xs ${t.allocated < t.amount ? 'text-amber-700' : 'text-gray-600'}`}>
            Given to counselors: {money(t.allocated)}
            {t.allocated < t.amount && ` · ${money(t.amount - t.allocated)} still to allocate`}
            {t.allocated > t.amount && ` · ${money(t.allocated - t.amount)} above the team target`}
          </p>
        )}
        {t.notes && <p className="mt-2 break-words text-xs text-gray-500">{t.notes}</p>}

        <div className="mt-3 flex gap-2">
          <button onClick={() => openHistory(t)} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"><History className="h-3.5 w-3.5" /> History</button>
          {t.canModify && (
            <>
              <button onClick={() => openEdit(t)} className="inline-flex items-center gap-1 rounded-md border border-blue-200 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
              <button onClick={() => cancel(t)} className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"><Ban className="h-3.5 w-3.5" /> Cancel</button>
            </>
          )}
        </div>
      </article>
    );
  };

  const section = (title: string, icon: React.ReactNode, rows: TargetRow[]) => rows.length > 0 && (
    <section>
      <h2 className="mb-3 flex items-center gap-2 font-semibold text-gray-900">{icon} {title}</h2>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{rows.map(card)}</div>
    </section>
  );

  const owners = form ? assignable[form.scope] : [];
  const input = 'mt-1 w-full rounded-lg border border-gray-300 p-2 text-sm focus:ring-2 focus:ring-blue-500';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-bold text-gray-900"><Target className="h-7 w-7" /> Sales Targets</h1>
          <p className="mt-1 text-gray-600">Achieved = payments received between the target dates and verified by accounts.</p>
        </div>
        {canCreate && (
          <button onClick={openCreate} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Plus className="h-4 w-4" /> Set target</button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(['current', 'upcoming', 'past', 'all'] as const).map((value) => (
          <button key={value} onClick={() => setPeriod(value)} className={`rounded-full px-3 py-1.5 text-sm font-semibold capitalize ${period === value ? 'bg-gray-900 text-white' : 'bg-white text-gray-700 ring-1 ring-gray-200'}`}>{value}</button>
        ))}
        <label className="ml-auto inline-flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Show cancelled
        </label>
      </div>

      {sales.data && <SalesPeriodPanel data={sales.data} onChanged={async () => { await sales.reload(); await load(); }} />}
      {sales.failed && <p className="text-sm text-amber-700">Sales periods could not be loaded. You can still enter dates by hand.</p>}

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {loading ? <p className="text-gray-600">Loading targets...</p> : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {([[individuals.length ? 'Counselor targets' : 'Team targets', total('amount')], ['Achieved', total('achieved')], ['Awaiting verification', total('pending')]] as const).map(([label, value]) => (
              <div key={label} className="rounded-lg bg-white p-5 shadow"><p className="text-sm text-gray-500">{label}</p><p className="mt-2 text-2xl font-bold text-gray-900">{money(value)}</p></div>
            ))}
          </div>
          {section('Team targets', <Users className="h-5 w-5" />, teams)}
          {section('Counselor targets', <User className="h-5 w-5" />, individuals)}
          {visible.length === 0 && <p className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-500">No targets for this period.</p>}
        </>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={save} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">{form.id ? 'Edit target' : 'Set target'}</h2>
              <button type="button" onClick={() => setForm(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="h-5 w-5" /></button>
            </div>

            {!form.id && assignable.team.length > 0 && (
              <div className="mt-4 flex gap-2">
                {(['team', 'individual'] as const).map((scope) => (
                  <button key={scope} type="button" onClick={() => setForm({ ...form, scope, ownerId: '' })} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${form.scope === scope ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>
                    {scope === 'team' ? 'Team target' : 'Counselor target'}
                  </button>
                ))}
              </div>
            )}

            <label className="mt-4 block text-sm font-medium text-gray-700">
              {form.scope === 'team' ? 'Team manager' : 'Counselor'}
              <select required disabled={Boolean(form.id)} value={form.ownerId} onChange={(e) => setForm({ ...form, ownerId: e.target.value })} className={input}>
                <option value="">Select…</option>
                {owners.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.roleName}</option>)}
              </select>
            </label>

            <div className="mt-4 flex flex-wrap gap-2">
              {presets.map(([label, from, to]) => (
                <button key={label} type="button" onClick={() => { const range = periodRange(from, to); if (range) setForm({ ...form, ...range }); }} className={`rounded-full border px-3 py-1 text-xs font-medium ${form.periodFrom === from && form.periodTo === to ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-700 hover:bg-gray-50'}`}>{label}</button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium text-gray-700">Start date
                <input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, periodFrom: null, periodTo: null })} className={input} />
              </label>
              <label className="block text-sm font-medium text-gray-700">End date
                <input type="date" required min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value, periodFrom: null, periodTo: null })} className={input} />
              </label>
            </div>
            <p className="mt-1 text-xs text-gray-500">{form.periodFrom ? 'Follows the sales period: if the CEO moves its dates, this target moves too.' : 'Custom dates: these stay as typed.'}</p>
            <label className="mt-4 block text-sm font-medium text-gray-700">Target amount (AED)
              <input type="number" required min="1" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={input} />
            </label>
            <label className="mt-4 block text-sm font-medium text-gray-700">Notes (optional)
              <textarea rows={2} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={input} />
            </label>

            {formError && <p className="mt-3 text-sm text-red-600">{formError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setForm(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50">Close</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{saving ? 'Saving…' : 'Save target'}</button>
            </div>
          </form>
        </div>
      )}

      {history && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">History — {history.target.ownerName}</h2>
              <button onClick={() => setHistory(null)} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="h-5 w-5" /></button>
            </div>
            <ul className="mt-3 divide-y divide-gray-100 text-sm">
              {history.rows.map((row) => {
                const values = (typeof row.afterValues === 'string' ? JSON.parse(row.afterValues) : row.afterValues) as { amount?: number; startDate?: string; endDate?: string } | null;
                return (
                  <li key={row.id} className="py-2">
                    <p className="font-medium capitalize text-gray-900">{row.action} by {row.actorName}</p>
                    {values?.amount !== undefined && values.startDate && values.endDate && (
                      <p className="text-gray-600">{money(values.amount)} · {day(values.startDate)} – {day(values.endDate)}</p>
                    )}
                    <p className="text-xs text-gray-400">{new Date(row.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
