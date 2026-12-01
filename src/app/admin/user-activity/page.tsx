'use client';

import { useState } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/apiClient';
import { Chip, buttonClass, day, inputClass, postJson, primaryClass } from '@/components/operations/opsUi';
import { formatDuration, type ActivitySettings } from '@/lib/activityRules';
import CompanyActivity, { ACTIVITY_EVENT_LABEL as EVENT_LABEL } from '@/components/activity/CompanyActivity';

interface Row {
  id: number; name: string; role: string | null; status: 'active' | 'idle' | 'offline'; onlineSessions: number;
  todaySeconds: number; rangeSeconds: number; firstSeenToday: string | null; lastSeen: string | null;
  logins: number; failedLogins: number; flags: string[];
  block: { reason: string; at: string; byName: string | null } | null;
}
interface Detail {
  days: Array<{ date: string; activeSeconds: number; offHoursSeconds: number; firstSeen: string; lastSeen: string }>;
  sessions: Array<{ id: string; startedAt: string; lastSeen: string; endedAt: string | null; endReason: string | null; activeSeconds: number; ip: string | null; userAgent: string | null; lastPath: string | null; online: number }>;
  events: Array<{ id: number; event: string; detail: string | null; ip: string | null; actorName: string | null; at: string }>;
}

const time = (value?: string | null) =>
  value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const STATUS_COLOR = { active: 'green', idle: 'amber', offline: 'gray' };
// "Chrome on Windows" rather than the whole user-agent string.
const device = (ua: string | null) => {
  if (!ua) return 'Unknown device';
  const browser = ['Edg', 'OPR', 'Chrome', 'Firefox', 'Safari'].find((b) => ua.includes(b)) || 'App';
  const system = ['Windows', 'Android', 'iPhone', 'iPad', 'Mac OS', 'Linux'].find((s) => ua.includes(s)) || '';
  return `${browser === 'Edg' ? 'Edge' : browser === 'OPR' ? 'Opera' : browser}${system ? ` on ${system}` : ''}`;
};

export default function UserActivityPage() {
  const [days, setDays] = useState(1);
  const [tab, setTab] = useState<'live' | 'attendance' | 'log'>('live');
  const [selected, setSelected] = useState<number | null>(null);
  const [role, setRole] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [draft, setDraft] = useState<ActivitySettings | null>(null);
  const [message, setMessage] = useState('');

  const overview = useQuery({
    queryKey: ['user-activity', days],
    queryFn: () => apiClient<{ users: Row[]; settings: ActivitySettings; currentUserId: number }>(`/api/admin/user-activity?days=${days}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const detailQuery = useQuery({
    queryKey: ['user-activity', days, selected],
    queryFn: () => apiClient<Detail>(`/api/admin/user-activity?days=${days}&employeeId=${selected}`),
    enabled: Boolean(selected),
  });
  const users = overview.data?.users;
  const settings = overview.data?.settings || null;
  const me = overview.data?.currentUserId || 0;
  const detail = selected ? detailQuery.data : undefined;
  const error = overview.error?.message || '';
  const load = () => overview.refetch();
  const loadDetail = () => (selected ? detailQuery.refetch() : Promise.resolve());

  const act = async (body: Record<string, unknown>, done: string) => {
    setMessage('');
    try {
      await postJson('/api/admin/user-activity', body);
      setMessage(done);
      await Promise.all([load(), loadDetail()]);
      return true;
    } catch (e) {
      setMessage((e as Error).message);
      return false;
    }
  };

  const block = (user: Row) => {
    const reason = window.prompt(`Block ${user.name}? They are signed out everywhere and cannot sign in until unblocked. Reason:`)?.trim();
    if (reason) act({ action: 'block', employeeId: user.id, reason }, `${user.name} is blocked.`);
  };
  const signOut = (user: Row) => {
    if (window.confirm(`Sign ${user.name} out of every device now?`)) act({ action: 'logout_all', employeeId: user.id }, `${user.name} was signed out.`);
  };

  if (error && !users) return <div className="p-6 text-red-700">{error} <button className={buttonClass} onClick={load}>Retry</button></div>;
  if (!users) return <div className="p-6 text-gray-500">Loading activity…</div>;

  const roles = [...new Set(users.map((u) => u.role).filter(Boolean))] as string[];
  const rows = users
    .filter((u) => (!role || u.role === role) && (!onlyFlagged || u.flags.length > 0 || u.block))
    .sort((a, b) => b.flags.length - a.flags.length || b.rangeSeconds - a.rangeSeconds || a.name.localeCompare(b.name));
  const chosen = users.find((u) => u.id === selected);
  const rangeLabel = days === 1 ? 'Today' : `Last ${days} days`;
  const cards: Array<[string, number]> = [
    ['Active now', users.filter((u) => u.status === 'active').length],
    ['Idle', users.filter((u) => u.status === 'idle').length],
    ['Offline', users.filter((u) => u.status === 'offline').length],
    ['Need a look', users.filter((u) => u.flags.length > 0).length],
    ['Blocked', users.filter((u) => u.block).length],
  ];
  const canAct = (u: Row) => u.id !== me && u.role !== 'CEO';

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-gray-900">User Activity</h1>
        <div className="flex flex-wrap gap-2">
          {[1, 7, 30].map((n) => <button key={n} className={days === n ? primaryClass : buttonClass} onClick={() => setDays(n)}>{n === 1 ? 'Today' : `${n} days`}</button>)}
          <button className={buttonClass} onClick={() => { setDraft(settings); setShowSettings((v) => !v); }}>Rules</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {([['live', 'Live'], ['attendance', 'Attendance & work'], ['log', 'Sign-in & export log']] as const).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? primaryClass : buttonClass} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab !== 'live' ? <CompanyActivity view={tab} days={days} /> : (
      <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-gray-200 bg-white p-3 text-center">
            <div className="text-2xl font-bold text-gray-900">{value}</div><div className="text-xs text-gray-500">{label}</div>
          </div>
        ))}
      </div>

      {message && <div className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800" role="status">{message}</div>}

      {showSettings && draft && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-3 text-sm">
          {([
            ['Idle after (minutes)', 'idleMinutes', 'number'], ['Work starts (UAE)', 'workStart', 'time'], ['Work ends (UAE)', 'workEnd', 'time'],
            ['Flag wrong passwords from', 'failedLoginLimit', 'number'], ['Flag pages per day above', 'pageViewLimit', 'number'],
          ] as const).map(([label, key, type]) => (
            <label key={key} className="flex flex-col gap-1 text-gray-600">{label}
              <input type={type} className={`${inputClass} w-44`} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: type === 'number' ? Number(e.target.value) : e.target.value })} />
            </label>
          ))}
          <button className={primaryClass} onClick={async () => { if (await act({ action: 'save_settings', settings: draft }, 'Rules saved.')) setShowSettings(false); }}>Save</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select className={inputClass} aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {roles.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <label className="text-sm text-gray-600"><input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} /> Only flagged or blocked</label>
      </div>

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>{['User', 'Now', 'Active today', ...(days > 1 ? [`Active, ${rangeLabel.toLowerCase()}`] : []), 'First seen today', 'Last seen', 'Sign-ins', 'Alerts', 'Actions'].map((h) => <th key={h} className="p-3">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className={`border-t border-gray-100 ${selected === u.id ? 'bg-blue-50' : ''}`}>
                <td className="p-3">
                  <button className="font-semibold text-blue-700 hover:underline" onClick={() => setSelected(selected === u.id ? null : u.id)}>{u.name}</button>
                  <div className="text-xs text-gray-500">{u.role}</div>
                </td>
                <td className="p-3">{u.block ? <Chip color="red">Blocked</Chip> : <Chip color={STATUS_COLOR[u.status]}>{u.status}</Chip>}</td>
                <td className="p-3 font-medium">{formatDuration(u.todaySeconds)}</td>
                {days > 1 && <td className="p-3">{formatDuration(u.rangeSeconds)}</td>}
                <td className="p-3">{time(u.firstSeenToday)}</td>
                <td className="p-3">{time(u.lastSeen)}</td>
                <td className="p-3">{u.logins}{u.failedLogins > 0 && <span className="text-red-700"> · {u.failedLogins} failed</span>}</td>
                <td className="p-3">
                  {u.flags.map((flag) => <div key={flag} className="text-xs text-red-700">{flag}</div>)}
                  {u.block && <div className="text-xs text-gray-600">Blocked {day(u.block.at)}: {u.block.reason}</div>}
                  {!u.flags.length && !u.block && '—'}
                </td>
                <td className="p-3">
                  {canAct(u) && (
                    <div className="flex gap-2">
                      {!u.block && <button className={buttonClass} onClick={() => signOut(u)}>Sign out</button>}
                      {u.block
                        ? <button className={buttonClass} onClick={() => act({ action: 'unblock', employeeId: u.id }, `${u.name} is unblocked.`)}>Unblock</button>
                        : <button className={`${buttonClass} text-red-700`} onClick={() => block(u)}>Block</button>}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="p-8 text-center text-gray-500">Nobody matches.</td></tr>}
          </tbody>
        </table>
      </div>

      {chosen && detail && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">{chosen.name} · {rangeLabel.toLowerCase()}</h2>
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <h3 className="mb-2 text-sm font-semibold">Sessions</h3>
            {detail.sessions.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 py-2 text-sm">
                <span>{device(s.userAgent)} · {s.ip || 'unknown network'}</span>
                <span className="text-gray-500">{time(s.startedAt)} → {time(s.endedAt || s.lastSeen)} · active {formatDuration(s.activeSeconds)}</span>
                <span className="text-gray-500">{s.lastPath}</span>
                {s.endedAt
                  ? <Chip color={s.endReason === 'logout' ? 'gray' : 'red'}>{s.endReason === 'logout' ? 'Signed out' : s.endReason === 'blocked' ? 'Blocked' : 'Forced out'}</Chip>
                  : <span className="flex items-center gap-2"><Chip color={s.online ? 'green' : 'gray'}>{s.online ? 'Online' : 'Not seen'}</Chip>
                    {canAct(chosen) && <button className={buttonClass} onClick={() => act({ action: 'logout_session', employeeId: chosen.id, sessionId: s.id }, 'Session ended.')}>End session</button>}</span>}
              </div>
            ))}
            {!detail.sessions.length && <div className="text-sm text-gray-500">No sessions recorded yet.</div>}
          </div>
          {days > 1 && (
            <div className="rounded-xl border border-gray-200 bg-white p-3">
              <h3 className="mb-2 text-sm font-semibold">By day</h3>
              {detail.days.map((d) => (
                <div key={d.date} className="flex flex-wrap justify-between gap-2 border-t border-gray-100 py-1 text-sm">
                  <span>{day(d.date)}</span><span>active {formatDuration(d.activeSeconds)}</span>
                  <span className="text-gray-500">{time(d.firstSeen)} → {time(d.lastSeen)}</span>
                  <span className="text-gray-500">outside hours {formatDuration(d.offHoursSeconds)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="max-h-96 overflow-auto rounded-xl border border-gray-200 bg-white p-3">
            <h3 className="mb-2 text-sm font-semibold">Log</h3>
            {detail.events.map((e) => (
              <div key={e.id} className="flex flex-wrap justify-between gap-2 border-t border-gray-100 py-1 text-sm">
                <span className="text-gray-500">{time(e.at)}</span>
                <span className="flex-1">{EVENT_LABEL[e.event] || e.event}{e.actorName ? ` (${e.actorName})` : ''}{e.detail && e.event !== 'login' ? `: ${e.detail}` : ''}</span>
                <span className="text-gray-500">{e.ip}</span>
              </div>
            ))}
            {!detail.events.length && <div className="text-sm text-gray-500">Nothing recorded in this period.</div>}
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
