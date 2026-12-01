import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { isCeo } from '@/lib/roleChecks';
import { dubaiToday } from '@/lib/dubaiDate';
import { logAudit } from '@/lib/auditLog';
import { captureError } from '@/lib/errorTracking';
import { ONLINE_WITHIN_SECONDS, suspicionFlags } from '@/lib/activityRules';
import {
  endSession, ensureActivityTables, getSettings, isBlocked, logEvent, revokeAllSessions, saveSettings,
} from '@/lib/userActivity';
import { buildAttendance, buildSignInLog } from '@/lib/activityReport';

// CEO view of who is using the CRM, with force sign-out and blocking.

const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });

const utc = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%sZ')`;

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const uaeTime = (value: string | null) => (value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' }) : '');

const csvResponse = (name: string, header: string[], lines: unknown[][]) =>
  new NextResponse(`\uFEFF${[header, ...lines].map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"`, 'Cache-Control': 'no-store' },
  });

const guard = (request: NextRequest) => {
  const auth = requireAuth(request);
  if (isAuthError(auth)) return auth;
  return isCeo(auth) ? auth : NextResponse.json({ error: 'Only the CEO can view user activity' }, { status: 403 });
};

export async function GET(request: NextRequest) {
  const auth = guard(request);
  if (isAuthError(auth)) return auth;
  try {
    await ensureActivityTables();
    const { searchParams } = new URL(request.url);
    const days = [1, 7, 30].includes(Number(searchParams.get('days'))) ? Number(searchParams.get('days')) : 1;
    const employeeId = Number(searchParams.get('employeeId')) || null;
    const from = dubaiToday(1 - days);
    const today = dubaiToday();
    const settings = await getSettings();
    const view = searchParams.get('view');
    const asCsv = searchParams.get('format') === 'csv';

    if (view === 'attendance') {
      const rows = await buildAttendance(days);
      if (!asCsv) return NextResponse.json({ rows });
      return csvResponse(`attendance_${from}_to_${today}`,
        ['Date', 'Employee', 'Role', 'Signed in', 'Signed out', 'Sign-ins', 'First seen', 'Last seen', 'Active minutes', 'Outside hours minutes', 'Leads worked', 'Status changes', 'Remarks', 'Follow-ups'],
        rows.map((r) => [r.date, r.name, r.role, uaeTime(r.signIn), uaeTime(r.signOut), r.signIns, uaeTime(r.firstSeen), uaeTime(r.lastSeen),
          Math.round(r.activeSeconds / 60), Math.round(r.offHoursSeconds / 60), r.leads, r.statusChanges, r.remarks, r.followUps]));
    }
    if (view === 'log') {
      const rows = await buildSignInLog(days);
      if (!asCsv) return NextResponse.json({ rows });
      return csvResponse(`sign-in-log_${from}_to_${today}`, ['When (UAE)', 'Employee', 'Role', 'Event', 'Detail', 'Network', 'Done by'],
        rows.map((r) => [uaeTime(r.at), r.name, r.role, r.event, r.event === 'login' ? '' : r.detail, r.ip, r.actorName]));
    }

    if (employeeId) {
      return NextResponse.json({
        days: await select(
          `SELECT DATE_FORMAT(activity_date, '%Y-%m-%d') AS date, active_seconds AS activeSeconds, off_hours_seconds AS offHoursSeconds,
                  ${utc('first_seen_at')} AS firstSeen, ${utc('last_seen_at')} AS lastSeen
           FROM crm_user_activity_days WHERE employee_id = :employeeId AND activity_date >= :from ORDER BY activity_date DESC`,
          { employeeId, from },
        ),
        sessions: await select(
          `SELECT s.id, ${utc('s.started_at')} AS startedAt, ${utc('s.last_seen_at')} AS lastSeen, ${utc('s.ended_at')} AS endedAt,
                  s.end_reason AS endReason, s.active_seconds AS activeSeconds, s.ip_address AS ip, s.user_agent AS userAgent, s.last_path AS lastPath,
                  (s.ended_at IS NULL AND TIMESTAMPDIFF(SECOND, s.last_seen_at, UTC_TIMESTAMP()) <= :online) AS online
           FROM crm_user_sessions s WHERE s.employee_id = :employeeId ORDER BY s.last_seen_at DESC LIMIT 30`,
          { employeeId, online: ONLINE_WITHIN_SECONDS },
        ),
        events: await select(
          `SELECT v.id, v.event, v.detail, v.ip_address AS ip, a.name AS actorName, ${utc('v.created_at')} AS at
           FROM crm_user_activity_events v LEFT JOIN crm_employee a ON a.id = v.actor_id
           WHERE v.employee_id = :employeeId AND v.activity_date >= :from ORDER BY v.id DESC LIMIT 200`,
          { employeeId, from },
        ),
      });
    }

    const employees = await select<{ id: number; name: string; role: string | null }>(
      `SELECT e.id, e.name, r.name AS role FROM crm_employee e LEFT JOIN crm_role r ON r.id = e.role
       WHERE e.status = 1 ORDER BY e.name`,
    );
    const totals = await select<{ id: number; range: string; today: string; offHours: string; firstSeen: string | null; lastSeen: string | null }>(
      `SELECT employee_id AS id, SUM(active_seconds) AS \`range\`, SUM(IF(activity_date = :today, active_seconds, 0)) AS today,
              SUM(off_hours_seconds) AS offHours, ${utc('MIN(IF(activity_date = :today, first_seen_at, NULL))')} AS firstSeen,
              ${utc('MAX(last_seen_at)')} AS lastSeen
       FROM crm_user_activity_days WHERE activity_date >= :from GROUP BY employee_id`,
      { from, today },
    );
    const online = await select<{ id: number; sessions: number; ips: number; working: number }>(
      `SELECT employee_id AS id, COUNT(*) AS sessions, COUNT(DISTINCT ip_address) AS ips,
              MAX(last_counted_at IS NOT NULL AND TIMESTAMPDIFF(SECOND, last_counted_at, UTC_TIMESTAMP()) <= :online) AS working
       FROM crm_user_sessions
       WHERE ended_at IS NULL AND TIMESTAMPDIFF(SECOND, last_seen_at, UTC_TIMESTAMP()) <= :online GROUP BY employee_id`,
      { online: ONLINE_WITHIN_SECONDS },
    );
    const events = await select<{ id: number; logins: string; failed: string; blockedAttempts: string; maxPages: string }>(
      `SELECT employee_id AS id, SUM(logins) AS logins, SUM(failed) AS failed, SUM(blockedAttempts) AS blockedAttempts, MAX(pages) AS maxPages
       FROM (SELECT employee_id, activity_date, SUM(event = 'login') AS logins, SUM(event = 'login_failed') AS failed,
                    SUM(event = 'login_blocked') AS blockedAttempts, SUM(event = 'page') AS pages
             FROM crm_user_activity_events WHERE activity_date >= :from GROUP BY employee_id, activity_date) d
       GROUP BY employee_id`,
      { from },
    );
    const blocks = await select<{ id: number; reason: string; at: string; byName: string | null }>(
      `SELECT b.employee_id AS id, b.reason, ${utc('b.blocked_at')} AS at, a.name AS byName
       FROM crm_user_blocks b LEFT JOIN crm_employee a ON a.id = b.blocked_by WHERE b.unblocked_at IS NULL`,
    );

    const byId = <T extends { id: number }>(rows: T[]) => new Map(rows.map((r) => [Number(r.id), r]));
    const [t, o, e, b] = [byId(totals), byId(online), byId(events), byId(blocks)];

    return NextResponse.json({
      currentUserId: Number(auth.id),
      settings,
      users: employees.map((employee) => {
        const total = t.get(employee.id);
        const live = o.get(employee.id);
        const count = e.get(employee.id);
        return {
          ...employee,
          status: !live ? 'offline' : Number(live.working) ? 'active' : 'idle',
          onlineSessions: Number(live?.sessions || 0),
          todaySeconds: Number(total?.today || 0),
          rangeSeconds: Number(total?.range || 0),
          firstSeenToday: total?.firstSeen || null,
          lastSeen: total?.lastSeen || null,
          logins: Number(count?.logins || 0),
          failedLogins: Number(count?.failed || 0),
          block: b.get(employee.id) || null,
          flags: suspicionFlags({
            failedLogins: Number(count?.failed || 0),
            blockedAttempts: Number(count?.blockedAttempts || 0),
            onlineIps: Number(live?.ips || 0),
            offHoursSeconds: Number(total?.offHours || 0),
            pageViews: Number(count?.maxPages || 0),
          }, settings),
        };
      }),
    });
  } catch (error) {
    console.error('Failed to load user activity:', error);
    captureError(error, { route: 'GET /api/admin/user-activity' });
    return NextResponse.json({ error: 'Failed to load user activity' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = guard(request);
  if (isAuthError(auth)) return auth;
  const fail = (error: string, status = 422) => NextResponse.json({ error }, { status });
  try {
    await ensureActivityTables();
    const body = await request.json();
    const actorId = Number(auth.id);

    if (body.action === 'save_settings') {
      const s = body.settings || {};
      const time = /^([01]\d|2[0-3]):[0-5]\d$/;
      const whole = (value: unknown, min: number, max: number) => Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
      if (!whole(s.idleMinutes, 1, 60)) return fail('Idle minutes must be between 1 and 60');
      if (!time.test(s.workStart) || !time.test(s.workEnd)) return fail('Enter working hours as HH:MM');
      if (!whole(s.failedLoginLimit, 1, 100) || !whole(s.pageViewLimit, 10, 100000)) return fail('Check the alert limits');
      const settings = {
        idleMinutes: Number(s.idleMinutes), workStart: s.workStart, workEnd: s.workEnd,
        failedLoginLimit: Number(s.failedLoginLimit), pageViewLimit: Number(s.pageViewLimit),
      };
      await saveSettings(settings);
      await logAudit({ entityType: 'user_activity', entityId: 0, action: 'settings_changed', actorId, after: settings });
      return NextResponse.json({ success: true });
    }

    const employeeId = Number(body.employeeId);
    if (!Number.isInteger(employeeId) || employeeId <= 0) return fail('Choose a user');
    const [target] = await select<{ id: number; name: string; role: string | null }>(
      'SELECT e.id, e.name, r.name AS role FROM crm_employee e LEFT JOIN crm_role r ON r.id = e.role WHERE e.id = :employeeId',
      { employeeId },
    );
    if (!target) return fail('User not found', 404);
    if (employeeId === actorId) return fail('You cannot do this to your own account');
    // Stops one CEO login being used to lock the others out.
    if (isCeo({ roleName: target.role })) return fail('A CEO account cannot be blocked or signed out here', 403);

    const reason = String(body.reason || '').trim().slice(0, 255);
    if (body.action === 'block') {
      if (!reason) return fail('Enter the reason for blocking');
      if (await isBlocked(employeeId)) return fail('This user is already blocked');
      await sequelize.query('INSERT INTO crm_user_blocks (employee_id, reason, blocked_by, blocked_at) VALUES (:employeeId, :reason, :actorId, UTC_TIMESTAMP())',
        { replacements: { employeeId, reason, actorId } });
      await revokeAllSessions(employeeId, 'blocked', actorId);
      await logEvent({ employeeId, event: 'blocked', detail: reason, actorId });
    } else if (body.action === 'unblock') {
      await sequelize.query('UPDATE crm_user_blocks SET unblocked_by = :actorId, unblocked_at = UTC_TIMESTAMP() WHERE employee_id = :employeeId AND unblocked_at IS NULL',
        { replacements: { employeeId, actorId } });
      await logEvent({ employeeId, event: 'unblocked', detail: reason || null, actorId });
    } else if (body.action === 'logout_all') {
      await revokeAllSessions(employeeId, 'forced', actorId);
      await logEvent({ employeeId, event: 'forced_logout', detail: reason || 'All sessions', actorId });
    } else if (body.action === 'logout_session') {
      const sessionId = String(body.sessionId || '');
      const owned = await select('SELECT id FROM crm_user_sessions WHERE id = :sessionId AND employee_id = :employeeId', { sessionId, employeeId });
      if (!owned.length) return fail('Session not found', 404);
      await endSession(sessionId, employeeId, 'forced', actorId);
      await logEvent({ employeeId, event: 'forced_logout', sessionId, detail: reason || 'One session', actorId });
    } else {
      return fail('Unknown action', 400);
    }

    await logAudit({ entityType: 'user_activity', entityId: employeeId, action: body.action, summary: `${body.action} for ${target.name}${reason ? `: ${reason}` : ''}`, actorId });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('User activity action failed:', error);
    captureError(error, { route: 'POST /api/admin/user-activity' });
    return NextResponse.json({ error: 'The action failed' }, { status: 500 });
  }
}
