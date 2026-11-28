'use client';

import { useState } from 'react';
import { X } from 'lucide-react';

export type LeaveDecision = 'Approved' | 'Rejected' | 'Cancelled';

export interface LeaveDecisionTarget {
  leaveId: string;
  decision: LeaveDecision;
  employee: string;
  summary: string;
}

const COPY: Record<LeaveDecision, { title: string; button: string; tone: string; note: string; done: string }> = {
  Approved: { title: 'Approve leave', button: 'Approve', tone: 'bg-emerald-600 hover:bg-emerald-700', note: 'Comment (optional)', done: 'Leave approved' },
  Rejected: { title: 'Reject leave', button: 'Reject', tone: 'bg-rose-600 hover:bg-rose-700', note: 'Reason for rejection *', done: 'Leave rejected' },
  Cancelled: { title: 'Cancel leave', button: 'Cancel leave', tone: 'bg-slate-700 hover:bg-slate-800', note: 'Reason (optional)', done: 'Leave cancelled' },
};

/** Confirms an approve / reject / cancel and shows why the server refused, if it did. */
export default function LeaveDecisionDialog({ target, onClose, onDone }: {
  target: LeaveDecisionTarget;
  onClose: () => void;
  onDone: () => void | Promise<void>;
}) {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const copy = COPY[target.decision];

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (target.decision === 'Rejected' && !comment.trim()) {
      setError('Give a reason for rejecting this leave.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/hr/leave', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leave_id: target.leaveId, status: target.decision, review_notes: comment.trim() || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to update the leave request');
      window.toast?.success(copy.done);
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update the leave request');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="leave-decision-title">
      <form onSubmit={submit} className="w-full max-w-md rounded-xl bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2 id="leave-decision-title" className="text-lg font-semibold text-slate-900">{copy.title}</h2>
            <p className="text-sm text-slate-500">{target.employee} · {target.summary}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3 p-4">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">{copy.note}</span>
            <textarea autoFocus rows={3} value={comment} onChange={(e) => { setComment(e.target.value); setError(''); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          {target.decision === 'Approved' && <p className="text-xs text-slate-500">This is the final decision. Working days are marked as Leave in attendance.</p>}
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 p-4">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Back</button>
          <button type="submit" disabled={busy} className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${copy.tone}`}>{busy ? 'Saving…' : copy.button}</button>
        </div>
      </form>
    </div>
  );
}
