'use client';

import { useEffect, useState } from 'react';
import { TrendingUp, X } from 'lucide-react';
import { dubaiToday } from '@/lib/dubaiDate';
import { LOSS_REASONS, REMOVE_REASONS, projectionPeriods, validateProjection, validateReason } from '@/lib/projections';

interface Props {
  leadId: number;
  leadName: string;
  onClose: () => void;
  onSaved: () => void;
}

/** Add, change or close the sales projection of one lead. */
export default function ProjectionModal({ leadId, leadName, onClose, onSaved }: Props) {
  const periods = projectionPeriods(dubaiToday());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [exists, setExists] = useState(false);
  const [currency, setCurrency] = useState('AED');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  // The saved expected date; once it has passed, any change must explain why the sale did not come in.
  const [savedDate, setSavedDate] = useState('');
  const [closing, setClosing] = useState<'lost' | 'cancelled' | null>(null);
  const [reason, setReason] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const missed = savedDate !== '' && savedDate < periods.today;

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/lead-projections?leadId=${leadId}`, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load the projection');
        setCurrency(json.currencyCode);
        if (json.projection) {
          setExists(true);
          setAmount(String(Number(json.projection.amount)));
          setDate(json.projection.date);
          setSavedDate(json.projection.date);
          setNote(json.projection.note || '');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load the projection');
      } finally {
        setLoading(false);
      }
    })();
  }, [leadId]);

  const send = async (method: 'PUT' | 'PATCH', body: Record<string, unknown>, message: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/lead-projections', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId, ...body }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to save');
      window.toast?.success(message);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
      setSaving(false);
    }
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (closing) {
      const invalid = validateReason(reason, reasonNote, closing === 'lost' ? LOSS_REASONS : REMOVE_REASONS);
      if (invalid) { setError(invalid); return; }
      send('PATCH', { status: closing, reason, reasonNote }, closing === 'lost' ? 'Marked as lost' : 'Projection removed');
      return;
    }
    const problem = validateProjection(amount, date, periods.today) || (missed ? validateReason(reason, reasonNote) : null);
    if (problem) { setError(problem); return; }
    send('PUT', { amount: Number(amount), date, note, ...(missed ? { delayReason: reason, delayNote: reasonNote } : {}) }, 'Sales projection saved');
  };

  const startClosing = (next: 'lost' | 'cancelled' | null) => {
    setClosing(next);
    setReason('');
    setReasonNote('');
    setError('');
  };

  const quick = [
    { label: 'Today', value: periods.today },
    { label: 'This week', value: periods.weekEnd },
    { label: 'This month', value: periods.monthEnd },
  ];
  // Two choices can be the same date (on a Sunday, today is also the week end): light up only one.
  const chosen = quick.find((q) => q.value === date)?.label;
  const field = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500';
  const label = 'mb-1 block text-sm font-medium text-gray-700';

  const reasonFields = (question: string, list: readonly string[]) => (
    <div className="space-y-2">
      <div>
        <label className={label} htmlFor="pj-reason">{question} *</label>
        <select id="pj-reason" value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} className={field}>
          <option value="">Choose a reason</option>
          {list.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <div>
        <label className={label} htmlFor="pj-reason-note">What happened{reason === 'Other' ? ' *' : ' (optional)'}</label>
        <textarea id="pj-reason-note" rows={2} maxLength={500} value={reasonNote} onChange={(e) => { setReasonNote(e.target.value); setError(''); }} className={field} />
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="projection-title">
      <form onSubmit={save} noValidate className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 p-4">
          <div>
            <h2 id="projection-title" className="flex items-center gap-2 text-lg font-semibold text-gray-900"><TrendingUp className="h-5 w-5 text-blue-600" /> Sales projection</h2>
            <p className="text-sm text-gray-500">{leadName}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="rounded p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>

        {loading ? (
          <p className="p-4 text-sm text-gray-500">Loading…</p>
        ) : (
          <div className="space-y-4 p-4">
            {closing ? (
              reasonFields(closing === 'lost' ? 'Why did the sale not come in?' : 'Why are you removing it?', closing === 'lost' ? LOSS_REASONS : REMOVE_REASONS)
            ) : (
            <>
            {missed && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                <p className="text-sm font-medium text-amber-800">The expected date has passed. Say why before moving it, or mark it won or lost.</p>
                {reasonFields('Why did it not come in?', LOSS_REASONS)}
              </div>
            )}
            <div>
              <label className={label} htmlFor="pj-amount">Expected sale amount ({currency}) *</label>
              <input id="pj-amount" type="number" min="0" step="0.01" autoFocus value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} className={field} />
            </div>
            <div>
              <span className={label}>Expected by *</span>
              <div className="mb-2 flex flex-wrap gap-2">
                {quick.map((q) => (
                  <button key={q.label} type="button" aria-pressed={chosen === q.label} onClick={() => { setDate(q.value); setError(''); }}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${chosen === q.label ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                    {q.label}
                  </button>
                ))}
              </div>
              <input type="date" aria-label="Expected date" min={periods.today} value={date} onChange={(e) => { setDate(e.target.value); setError(''); }} className={field} />
            </div>
            <div>
              <label className={label} htmlFor="pj-note">Note (optional)</label>
              <textarea id="pj-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={field} />
            </div>
            </>
            )}
            {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 p-4">
          <div className="flex gap-2">
            {closing && (
              <button type="button" disabled={saving} onClick={() => startClosing(null)} className="rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-100">Back</button>
            )}
            {exists && !closing && (
              <>
                <button type="button" disabled={saving} onClick={() => send('PATCH', { status: 'won' }, 'Marked as won')} className="rounded-lg border border-green-300 px-3 py-2 text-sm font-medium text-green-700 hover:bg-green-50">Sale won</button>
                <button type="button" disabled={saving} onClick={() => startClosing('lost')} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50">Lost</button>
                <button type="button" disabled={saving} onClick={() => startClosing('cancelled')} className="rounded-lg px-2 py-2 text-sm text-gray-500 hover:bg-gray-100">Remove</button>
              </>
            )}
          </div>
          <button type="submit" disabled={saving || loading} className="ml-auto rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {saving ? 'Saving…' : closing === 'lost' ? 'Save as lost' : closing === 'cancelled' ? 'Remove projection' : exists ? 'Update' : 'Add projection'}
          </button>
        </div>
      </form>
    </div>
  );
}
