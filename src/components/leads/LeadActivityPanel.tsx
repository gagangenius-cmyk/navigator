'use client';

// A lead's appointments, follow-ups, remarks and activity log. Shown by the eye button on the Leads,
// Follow-ups and Appointment List pages, so all three always show the same history.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import ConversationHistoryModal from '@/components/shared/ConversationHistoryModal';
import { activityLabel } from '@/lib/activityLabels';
import { formatDubaiDateTime } from '@/lib/dubaiDate';

interface LeadActivity {
  appointments: Array<{
    id: number;
    date?: string | null;
    appointtime?: string | null;
    booked?: number | null;
    done?: number | null;
    not_done?: number | null;
    screenshot?: string | null;
    counselorName?: string | null;
    branchName?: string | null;
  }>;
  followUps: Array<{
    id: number;
    reminder_date?: string | null;
    message?: string | null;
    status?: string | null;
    priority?: string | null;
    employeeName?: string | null;
  }>;
  remarks: Array<{
    id: number;
    date?: string | null;
    created?: string | null;
    remark?: string | null;
    employeeName?: string | null;
  }>;
  activityLog: Array<{
    id: number;
    action?: string | null;
    remark?: string | null;
    actorName?: string | null;
    actor_role?: string | null;
    created_at?: string | null;
  }>;
  summary: {
    fixedAppointments: number;
    completedAppointments: number;
    followUps: number;
    pendingFollowUps: number;
    remarks: number;
    activityLog: number;
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatDate = (value?: string | null) => {
  if (!value) return 'No date';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return `${String(parsed.getDate()).padStart(2, '0')} ${MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}`;
};

const formatDateTime = (value?: string | null) => {
  if (!value) return 'No date';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
};

const formatTime = (value?: string | null) => (value ? String(value).slice(0, 5) : 'No time');

const appointmentLabel = (appointment: LeadActivity['appointments'][number]) => {
  if (Number(appointment.done || 0) === 1) return 'Completed';
  if (Number(appointment.not_done || 0) === 1) return 'Not Done';
  if (Number(appointment.booked || 0) === 1) return 'Fixed';
  return 'Pending';
};

/** `refreshKey` reloads the history after the caller has saved something on the lead. */
export default function LeadActivityPanel({ leadId, leadName, refreshKey = 0 }: { leadId: number; leadName?: string; refreshKey?: number }) {
  const [activity, setActivity] = useState<LeadActivity | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async (isStale: () => boolean) => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/leads/${leadId}/activity`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to load lead activity');
      if (!isStale()) setActivity(data);
    } catch (err) {
      console.error('Error loading lead activity:', err);
      if (isStale()) return;
      setActivity(null);
      setError(err instanceof Error ? err.message : 'Failed to load lead activity');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [leadId]);

  useEffect(() => {
    let stale = false;
    void load(() => stale);
    return () => { stale = true; };
  }, [load, reload, refreshKey]);

  const counts = [
    { label: 'Fixed Appointments', value: activity?.summary.fixedAppointments, box: 'bg-indigo-50', text: 'text-indigo-700', strong: 'text-indigo-900' },
    { label: 'Completed', value: activity?.summary.completedAppointments, box: 'bg-green-50', text: 'text-green-700', strong: 'text-green-900' },
    { label: 'Follow-ups', value: activity?.summary.followUps, box: 'bg-amber-50', text: 'text-amber-700', strong: 'text-amber-900' },
    { label: 'Pending Follow-ups', value: activity?.summary.pendingFollowUps, box: 'bg-orange-50', text: 'text-orange-700', strong: 'text-orange-900' },
    { label: 'Remarks', value: activity?.summary.remarks, box: 'bg-slate-50', text: 'text-slate-700', strong: 'text-slate-900' },
    { label: 'Activity Log', value: activity?.summary.activityLog, box: 'bg-purple-50', text: 'text-purple-700', strong: 'text-purple-900' },
  ];

  return (
    <div className="mt-4 rounded-lg border border-gray-200 p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="font-semibold text-gray-900">Appointments, Follow-ups & Remarks</h4>
          <p className="text-xs text-gray-500">Loaded from appointment, follow-up, and lead remarks tables.</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowHistory(true)}
            className="px-3 py-1.5 text-sm border border-blue-300 text-blue-700 rounded-lg hover:bg-blue-50"
          >
            Conversation History
          </button>
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            className="px-3 py-1.5 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-6 text-center text-sm text-gray-500">Loading lead activity...</div>
      ) : error ? (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
            {counts.map((c) => (
              <div key={c.label} className={`rounded-lg p-3 ${c.box}`}>
                <div className={`text-xs ${c.text}`}>{c.label}</div>
                <div className={`text-lg font-semibold ${c.strong}`}>{c.value || 0}</div>
              </div>
            ))}
          </div>

          <div className="mb-4 rounded-lg border border-gray-200">
            <div className="border-b border-gray-200 px-3 py-2 text-sm font-semibold text-gray-900">Activity Log</div>
            <div className="max-h-64 overflow-y-auto">
              {(activity?.activityLog || []).length === 0 ? (
                <div className="p-3 text-sm text-gray-500">No activity recorded yet.</div>
              ) : activity?.activityLog.map((entry) => (
                <div key={entry.id} className="border-b border-gray-100 p-3 last:border-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-700">{activityLabel(entry.action)}</span>
                    <span className="text-xs text-gray-500">{formatDubaiDateTime(entry.created_at)}</span>
                  </div>
                  <div className="mt-2 text-xs text-gray-700">{entry.remark}</div>
                  {entry.actorName && <div className="mt-1 text-xs text-gray-500">By {entry.actorName}{entry.actor_role ? ` (${entry.actor_role})` : ''}</div>}
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-lg border border-gray-200">
              <div className="border-b border-gray-200 px-3 py-2 text-sm font-semibold text-gray-900">Appointments</div>
              <div className="max-h-64 overflow-y-auto">
                {(activity?.appointments || []).length === 0 ? (
                  <div className="p-3 text-sm text-gray-500">No appointments found.</div>
                ) : activity?.appointments.map((appointment) => (
                  <div key={appointment.id} className="border-b border-gray-100 p-3 last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-medium text-gray-900">{formatDate(appointment.date)} at {formatTime(appointment.appointtime)}</div>
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700">{appointmentLabel(appointment)}</span>
                    </div>
                    <div className="mt-1 text-xs text-gray-500">{appointment.counselorName || 'No counselor'}{appointment.branchName ? ` · ${appointment.branchName}` : ''}</div>
                    {appointment.screenshot && <div className="mt-2 text-xs text-gray-700">{appointment.screenshot}</div>}
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-gray-200">
              <div className="border-b border-gray-200 px-3 py-2 text-sm font-semibold text-gray-900">Follow-ups</div>
              <div className="max-h-64 overflow-y-auto">
                {(activity?.followUps || []).length === 0 ? (
                  <div className="p-3 text-sm text-gray-500">No follow-ups found.</div>
                ) : activity?.followUps.map((followUp) => (
                  <div key={followUp.id} className="border-b border-gray-100 p-3 last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-medium text-gray-900">{formatDateTime(followUp.reminder_date)}</div>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">{followUp.status || 'pending'}</span>
                    </div>
                    <div className="mt-1 text-xs text-gray-500">{followUp.employeeName || 'No employee'} · {followUp.priority || 'medium'}</div>
                    <div className="mt-2 text-xs text-gray-700">{followUp.message || 'No message'}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-gray-200">
              <div className="border-b border-gray-200 px-3 py-2 text-sm font-semibold text-gray-900">Remarks</div>
              <div className="max-h-64 overflow-y-auto">
                {(activity?.remarks || []).length === 0 ? (
                  <div className="p-3 text-sm text-gray-500">No remarks found.</div>
                ) : activity?.remarks.map((remark) => (
                  <div key={remark.id} className="border-b border-gray-100 p-3 last:border-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-medium text-gray-900">{formatDate(remark.date)} {formatTime(remark.created)}</div>
                      <span className="text-xs text-gray-500">{remark.employeeName || 'Unknown'}</span>
                    </div>
                    <div className="mt-2 whitespace-pre-wrap text-xs text-gray-700">{remark.remark || 'No remark'}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {showHistory && <ConversationHistoryModal leadId={leadId} clientName={leadName} onClose={() => setShowHistory(false)} />}
    </div>
  );
}

/** The history in a popup. `children` is the record the user opened it from. A walk-in has no lead (leadId 0). */
export function LeadActivityModal({ leadId, leadName, onClose, children }: { leadId: number; leadName: string; onClose: () => void; children?: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 h-full w-full overflow-y-auto bg-gray-600/50" role="dialog" aria-modal="true" aria-label={`Activity for ${leadName}`}>
      <div className="relative top-10 mx-auto mb-16 w-11/12 rounded-lg border bg-white p-5 shadow-lg md:w-5/6 lg:w-4/5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-medium text-gray-900">{leadName}</h3>
            {leadId > 0 && (
              <p className="text-sm text-gray-500">
                Lead #{leadId} · <Link href={`/admin/leads/${leadId}/edit`} className="text-blue-700 hover:underline">Open lead</Link>
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600">
            <X className="h-6 w-6" />
          </button>
        </div>
        {children}
        {leadId > 0
          ? <LeadActivityPanel leadId={leadId} leadName={leadName} />
          : <p className="mt-4 text-sm text-gray-500">This appointment is not linked to a lead, so there is no lead history.</p>}
      </div>
    </div>
  );
}
