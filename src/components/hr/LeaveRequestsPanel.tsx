'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { EARLY_LEAVE, formatEarlyLeaveTime } from '@/lib/earlyLeave';
import { formatDubaiDate } from '@/lib/dubaiDate';
import LeaveDecisionDialog, { type LeaveDecision, type LeaveDecisionTarget } from './LeaveDecisionDialog';

export interface LeaveRow {
  leave_id: string;
  employee_id: string;
  employee_name?: string | null;
  leave_type: string;
  start_date: string;
  end_date: string;
  early_leave_time?: string | null;
  days_requested: number | string;
  status: string;
  reason?: string | null;
  applied_at: string;
  document_url?: string | null;
  medical_certificate_required?: boolean | number;
  manager_name?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  review_notes?: string | null;
  can_decide?: boolean;
  can_cancel?: boolean;
}

const TABS = ['Pending', 'Approved', 'Rejected', 'Cancelled', 'All'] as const;
const BADGE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-800',
  Approved: 'bg-emerald-100 text-emerald-800',
  Rejected: 'bg-rose-100 text-rose-800',
  Cancelled: 'bg-slate-100 text-slate-600',
};

export const leavePeriod = (row: LeaveRow) => {
  const day = (value: string) => String(value).slice(0, 10).split('-').reverse().join('/');
  if (row.leave_type === EARLY_LEAVE && row.early_leave_time) return `${day(row.start_date)}, left at ${formatEarlyLeaveTime(row.early_leave_time)}`;
  return row.start_date === row.end_date ? day(row.start_date) : `${day(row.start_date)} – ${day(row.end_date)}`;
};

/** Leave requests with the actions the API says this user may take on each. */
export default function LeaveRequestsPanel({ requests, onChanged, canDelete = false }: {
  requests: LeaveRow[];
  onChanged: () => void | Promise<void>;
  canDelete?: boolean;
}) {
  const [tab, setTab] = useState<typeof TABS[number]>('Pending');
  const [target, setTarget] = useState<LeaveDecisionTarget | null>(null);
  const rows = tab === 'All' ? requests : requests.filter((r) => r.status === tab);
  const count = (name: string) => (name === 'All' ? requests.length : requests.filter((r) => r.status === name).length);

  const open = (row: LeaveRow, decision: LeaveDecision) => setTarget({
    leaveId: row.leave_id,
    decision,
    employee: row.employee_name || `Employee ${row.employee_id}`,
    summary: `${row.leave_type}, ${leavePeriod(row)}`,
  });

  const remove = async (row: LeaveRow) => {
    if (!window.confirm('Delete this leave request permanently?')) return;
    const res = await fetch(`/api/admin/hr/leave?leave_id=${encodeURIComponent(row.leave_id)}`, { method: 'DELETE' });
    if (!res.ok) {
      window.toast?.error((await res.json().catch(() => ({}))).error || 'Failed to delete the leave request');
      return;
    }
    await onChanged();
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-lg font-semibold text-slate-950">Leave requests</h3>
        {TABS.map((name) => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${tab === name ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
            {name} ({count(name)})
          </button>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">{tab === 'Pending' ? 'No leave is waiting for approval.' : 'No leave requests here.'}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.leave_id} className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{row.employee_name || `Employee ${row.employee_id}`}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[row.status] || BADGE.Cancelled}`}>{row.status}</span>
                </div>
                <p className="text-sm text-slate-700">{row.leave_type} · {leavePeriod(row)} · {Number(row.days_requested)} day(s)</p>
                <p className="text-xs text-slate-500">
                  Applied {formatDubaiDate(row.applied_at)}
                  {row.reason ? ` · ${row.reason}` : ''}
                </p>
                {row.status !== 'Pending' && (row.reviewed_by_name || row.review_notes) && (
                  <p className="text-xs text-slate-500">
                    {row.reviewed_by_name ? `${row.status} by ${row.reviewed_by_name}` : row.status}
                    {row.reviewed_at ? ` on ${formatDubaiDate(row.reviewed_at)}` : ''}
                    {row.review_notes ? ` · ${row.review_notes}` : ''}
                  </p>
                )}
                {row.document_url ? (
                  <a href={row.document_url} target="_blank" rel="noreferrer" className="text-xs font-medium text-blue-700 hover:underline">View document</a>
                ) : row.medical_certificate_required ? <p className="text-xs text-rose-600">Medical certificate missing</p> : null}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {row.can_decide && (
                  <>
                    <button type="button" onClick={() => open(row, 'Approved')} className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700">Approve</button>
                    <button type="button" onClick={() => open(row, 'Rejected')} className="rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700">Reject</button>
                  </>
                )}
                {row.can_cancel && (
                  <button type="button" onClick={() => open(row, 'Cancelled')} className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">Cancel leave</button>
                )}
                {canDelete && (
                  <button type="button" onClick={() => remove(row)} aria-label="Delete leave request" title="Delete leave request" className="rounded-md border border-slate-200 p-2 text-slate-500 hover:bg-slate-50 hover:text-rose-700">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {target && (
        <LeaveDecisionDialog target={target} onClose={() => setTarget(null)} onDone={async () => { setTarget(null); await onChanged(); }} />
      )}
    </div>
  );
}
