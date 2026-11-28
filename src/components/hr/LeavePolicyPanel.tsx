'use client';

import { useCallback, useEffect, useState } from 'react';

interface Policy { id: number; name: string; active: boolean; entitlementDays: number; category: string; notes: string }
type Draft = { id?: number; name: string; active: boolean; entitlementDays: string; category: string; notes: string };

const CATEGORIES = ['Paid', 'Partial Pay', 'Unpaid', 'Earned'];
const blank: Draft = { name: '', active: true, entitlementDays: '0', category: 'Paid', notes: '' };

/** Leave types and their yearly entitlement, read from and saved to the database. */
export default function LeavePolicyPanel({ onChanged }: { onChanged?: () => void }) {
  const [policy, setPolicy] = useState<Policy[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await fetch('/api/hr/leave-types', { cache: 'no-store' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Failed to load leave policy');
    setPolicy(json.policy);
    setCanManage(json.canManagePolicy);
  }, []);

  useEffect(() => { load().catch((err) => setError(err.message)); }, [load]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/hr/leave-types', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, entitlementDays: Number(draft.entitlementDays) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to save leave policy');
      setPolicy(json.policy);
      setDraft(null);
      window.toast?.success('Leave policy saved');
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save leave policy');
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm';

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 p-4">
        <h3 className="text-lg font-semibold text-slate-950">Leave Policy</h3>
        {canManage && (
          <button type="button" onClick={() => { setDraft(blank); setError(''); }} className="rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">Add leave type</button>
        )}
      </div>

      {error && !draft && <p role="alert" className="p-4 text-sm text-rose-600">{error}</p>}

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              {['Type', 'Days per year', 'Pay category', 'Notes', ...(canManage ? ['Status', ''] : [])].map((head, i) => (
                <th key={`${head}-${i}`} className="px-4 py-3 text-left text-xs font-semibold uppercase text-slate-500">{head}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {policy.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'opacity-60'}>
                <td className="px-4 py-3 text-sm font-medium text-slate-900">{p.name}</td>
                <td className="px-4 py-3 text-sm text-slate-700">{p.entitlementDays || 'Policy based'}</td>
                <td className="px-4 py-3 text-sm text-slate-700">{p.category}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{p.notes}</td>
                {canManage && (
                  <>
                    <td className="px-4 py-3 text-sm text-slate-700">{p.active ? 'Offered' : 'Disabled'}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => { setDraft({ ...p, entitlementDays: String(p.entitlementDays) }); setError(''); }} className="text-sm font-medium text-blue-700 hover:underline">Edit</button>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="policy-title">
          <form onSubmit={save} className="w-full max-w-md space-y-3 rounded-xl bg-white p-4 shadow-xl">
            <h2 id="policy-title" className="text-lg font-semibold text-slate-900">{draft.id ? `Edit ${draft.name}` : 'Add leave type'}</h2>
            {!draft.id && (
              <label className="block text-sm font-medium text-slate-700">Name
                <input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
              </label>
            )}
            <label className="block text-sm font-medium text-slate-700">Days per year (0 = no fixed limit)
              <input type="number" min="0" max="366" step="0.5" value={draft.entitlementDays} onChange={(e) => setDraft({ ...draft, entitlementDays: e.target.value })} className={field} />
            </label>
            <label className="block text-sm font-medium text-slate-700">Pay category
              <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} className={field}>
                {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">Notes
              <textarea rows={2} maxLength={500} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} className={field} />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
              Offered to employees
            </label>
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDraft(null)} disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Cancel</button>
              <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
