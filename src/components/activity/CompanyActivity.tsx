'use client';

import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/apiClient';
import { buttonClass, day, inputClass } from '@/components/operations/opsUi';
import { formatDuration } from '@/lib/activityRules';
import type { AttendanceRow, LogRow } from '@/lib/activityReport';

const clock = (value: string | null) =>
  value ? new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' }) : '—';
const stamp = (value: string) =>
  new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export const ACTIVITY_EVENT_LABEL: Record<string, string> = {
  login: 'Signed in', logout: 'Signed out', login_failed: 'Wrong password', login_blocked: 'Tried to sign in while blocked',
  page: 'Opened page', network_changed: 'Network changed', forced_logout: 'Signed out by CEO', blocked: 'Blocked', unblocked: 'Unblocked',
  export: 'Exported data', export_blocked: 'Tried to export (refused)',
};

/** Company-wide tables: attendance and work per day, or the sign-in / export log. */
export default function CompanyActivity({ view, days }: { view: 'attendance' | 'log'; days: number }) {
  const [person, setPerson] = useState('');
  const [event, setEvent] = useState('');
  const query = useQuery({
    queryKey: ['user-activity', view, days],
    queryFn: () => apiClient<{ rows: Array<AttendanceRow & LogRow> }>(`/api/admin/user-activity?view=${view}&days=${days}`),
    placeholderData: keepPreviousData,
  });
  const all = query.data?.rows;
  if (query.error && !all) return <div className="text-red-700">{query.error.message} <button className={buttonClass} onClick={() => query.refetch()}>Retry</button></div>;
  if (!all) return <div className="text-gray-500">Loading…</div>;

  const names = [...new Set(all.map((r) => r.name).filter(Boolean))].sort() as string[];
  const rows = all.filter((r) => (!person || r.name === person) && (view !== 'log' || !event || r.event === event));
  const heads = view === 'attendance'
    ? ['Date', 'Employee', 'Signed in', 'Signed out', 'Sign-ins', 'First seen', 'Last seen', 'Active time', 'Outside hours', 'Leads worked', 'Status changes', 'Remarks', 'Follow-ups']
    : ['When (UAE)', 'Employee', 'What happened', 'Detail', 'Network'];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <select className={inputClass} aria-label="Employee" value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">All employees</option>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        {view === 'log' && (
          <select className={inputClass} aria-label="Event" value={event} onChange={(e) => setEvent(e.target.value)}>
            <option value="">All events</option>
            {Object.entries(ACTIVITY_EVENT_LABEL).filter(([k]) => k !== 'page').map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        )}
        <a className={buttonClass} href={`/api/admin/user-activity?view=${view}&days=${days}&format=csv`}>Download CSV</a>
        <span className="text-sm text-gray-500">{rows.length} rows</span>
      </div>
      <div className="max-h-[70vh] overflow-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs uppercase text-gray-500">
            <tr>{heads.map((h) => <th key={h} className="whitespace-nowrap p-3">{h}</th>)}</tr>
          </thead>
          <tbody>
            {view === 'attendance' ? rows.map((r) => (
              <tr key={`${r.employeeId}-${r.date}`} className={`border-t border-gray-100 ${r.firstSeen || r.signIn || r.leads ? '' : 'text-gray-400'}`}>
                <td className="whitespace-nowrap p-3">{day(r.date)}</td>
                <td className="p-3"><span className="font-medium">{r.name}</span><div className="text-xs text-gray-500">{r.role}</div></td>
                <td className="p-3">{clock(r.signIn)}</td>
                <td className="p-3">{clock(r.signOut)}</td>
                <td className="p-3">{r.signIns || '—'}</td>
                <td className="p-3">{clock(r.firstSeen)}</td>
                <td className="p-3">{clock(r.lastSeen)}</td>
                <td className="whitespace-nowrap p-3 font-medium">{r.firstSeen ? formatDuration(r.activeSeconds) : 'Not seen'}</td>
                <td className="whitespace-nowrap p-3">{r.offHoursSeconds ? formatDuration(r.offHoursSeconds) : '—'}</td>
                <td className="p-3">{r.leads || '—'}</td>
                <td className="p-3">{r.statusChanges || '—'}</td>
                <td className="p-3">{r.remarks || '—'}</td>
                <td className="p-3">{r.followUps || '—'}</td>
              </tr>
            )) : rows.map((r) => (
              <tr key={r.id} className={`border-t border-gray-100 ${r.event === 'export_blocked' || r.event === 'login_failed' ? 'bg-red-50' : ''}`}>
                <td className="whitespace-nowrap p-3">{stamp(r.at)}</td>
                <td className="p-3"><span className="font-medium">{r.name || `Employee ${r.employeeId}`}</span><div className="text-xs text-gray-500">{r.role}</div></td>
                <td className="p-3">{ACTIVITY_EVENT_LABEL[r.event] || r.event}{r.actorName ? ` (${r.actorName})` : ''}</td>
                <td className="max-w-md break-all p-3 text-gray-500">{r.event === 'login' ? '' : r.detail}</td>
                <td className="p-3 text-gray-500">{r.ip}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={heads.length} className="p-8 text-center text-gray-500">Nothing recorded for this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
