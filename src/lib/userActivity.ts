// Staff sessions, active time, events, blocking and forced logout.
//
// The staff token is a stateless JWT, so revocation lives here and is checked on every request by
// src/proxy.ts (checkSession). A session is identified by the token's `sid`, or for tokens without
// one (issued before this feature, or mobile access tokens) by a hash of employee id + issue time.
import crypto from 'crypto';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { dubaiDay, dubaiTime } from '@/lib/dubaiDate';
import { DEFAULT_SETTINGS, MAX_GAP_SECONDS, isOutsideWorkHours, type ActivitySettings } from '@/lib/activityRules';

const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, logging: false });
const run = (sql: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query(sql, { replacements, logging: false });

const TABLES = [
  `CREATE TABLE IF NOT EXISTS crm_user_sessions (
     id VARCHAR(64) PRIMARY KEY,
     employee_id INT NOT NULL,
     started_at DATETIME NOT NULL,
     last_seen_at DATETIME NOT NULL,
     last_counted_at DATETIME NULL,
     active_seconds INT NOT NULL DEFAULT 0,
     ip_address VARCHAR(64) NULL,
     user_agent VARCHAR(255) NULL,
     last_path VARCHAR(255) NULL,
     ended_at DATETIME NULL,
     end_reason ENUM('logout','forced','blocked') NULL,
     ended_by INT NULL,
     INDEX idx_user_session_employee (employee_id, last_seen_at)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_user_activity_days (
     employee_id INT NOT NULL,
     activity_date DATE NOT NULL,
     active_seconds INT NOT NULL DEFAULT 0,
     off_hours_seconds INT NOT NULL DEFAULT 0,
     first_seen_at DATETIME NOT NULL,
     last_seen_at DATETIME NOT NULL,
     last_counted_at DATETIME NULL,
     PRIMARY KEY (employee_id, activity_date),
     INDEX idx_user_day_date (activity_date)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_user_activity_events (
     id BIGINT AUTO_INCREMENT PRIMARY KEY,
     employee_id INT NOT NULL,
     session_id VARCHAR(64) NULL,
     event VARCHAR(30) NOT NULL,
     detail VARCHAR(255) NULL,
     ip_address VARCHAR(64) NULL,
     actor_id INT NULL,
     activity_date DATE NOT NULL,
     created_at DATETIME NOT NULL,
     INDEX idx_user_event_employee (employee_id, activity_date),
     INDEX idx_user_event_date (activity_date, event)
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_user_blocks (
     id INT AUTO_INCREMENT PRIMARY KEY,
     employee_id INT NOT NULL,
     reason VARCHAR(255) NOT NULL,
     blocked_by INT NOT NULL,
     blocked_at DATETIME NOT NULL,
     unblocked_by INT NULL,
     unblocked_at DATETIME NULL,
     INDEX idx_user_block_employee (employee_id, unblocked_at)
   ) ENGINE=InnoDB`,
  // Every token issued before revoked_before is refused ("sign out everywhere").
  `CREATE TABLE IF NOT EXISTS crm_user_session_cutoffs (
     employee_id INT PRIMARY KEY,
     revoked_before DATETIME NOT NULL
   ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS crm_user_activity_settings (
     setting_key VARCHAR(40) PRIMARY KEY,
     setting_value VARCHAR(40) NOT NULL
   ) ENGINE=InnoDB`,
];

let ready: Promise<void> | null = null;
export const ensureActivityTables = async () => {
  if (!ready) {
    ready = (async () => { for (const ddl of TABLES) await run(ddl); })().catch((error) => {
      ready = null;
      throw error;
    });
  }
  await ready;
};

// Read on every heartbeat, changed rarely: cached for a minute to save a database round trip.
const SETTINGS_CACHE_MS = 60_000;
let settingsCache: { value: ActivitySettings; until: number } | null = null;

export async function getSettings(): Promise<ActivitySettings> {
  if (settingsCache && settingsCache.until > Date.now()) return settingsCache.value;
  await ensureActivityTables();
  const rows = await select<{ setting_key: string; setting_value: string }>('SELECT setting_key, setting_value FROM crm_user_activity_settings');
  const settings: Record<string, string | number> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (row.setting_key in settings) {
      settings[row.setting_key] = typeof DEFAULT_SETTINGS[row.setting_key as keyof ActivitySettings] === 'number' ? Number(row.setting_value) : row.setting_value;
    }
  }
  const value = settings as unknown as ActivitySettings;
  settingsCache = { value, until: Date.now() + SETTINGS_CACHE_MS };
  return value;
}

export async function saveSettings(settings: ActivitySettings) {
  await ensureActivityTables();
  const entries = Object.entries(settings);
  await sequelize.query(
    `INSERT INTO crm_user_activity_settings (setting_key, setting_value) VALUES ${entries.map(() => '(?, ?)').join(', ')}
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    { replacements: entries.flatMap(([key, value]) => [key, String(value)]) },
  );
  settingsCache = null;
}

export const sessionIdOf = (token: { sid?: string; id: number; iat?: number }) =>
  token.sid || crypto.createHash('sha256').update(`${token.id}:${token.iat || 0}`).digest('hex').slice(0, 40);

export const newSessionId = () => crypto.randomBytes(20).toString('hex');

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export const requestMeta = (headers: Headers): RequestMeta => ({
  ip: (headers.get('x-forwarded-for')?.split(',')[0] || headers.get('x-real-ip') || '').trim().slice(0, 64) || null,
  userAgent: headers.get('user-agent')?.slice(0, 255) || null,
});

export async function logEvent(input: {
  employeeId: number; event: string; sessionId?: string | null; detail?: string | null; ip?: string | null; actorId?: number | null;
}) {
  await ensureActivityTables();
  await run(
    `INSERT INTO crm_user_activity_events (employee_id, session_id, event, detail, ip_address, actor_id, activity_date, created_at)
     VALUES (:employeeId, :sessionId, :event, :detail, :ip, :actorId, :day, UTC_TIMESTAMP())`,
    {
      employeeId: input.employeeId, sessionId: input.sessionId ?? null, event: input.event, detail: input.detail?.slice(0, 255) ?? null,
      ip: input.ip ?? null, actorId: input.actorId ?? null, day: dubaiDay(),
    },
  );
}

export async function isBlocked(employeeId: number): Promise<boolean> {
  await ensureActivityTables();
  const rows = await select('SELECT id FROM crm_user_blocks WHERE employee_id = :employeeId AND unblocked_at IS NULL LIMIT 1', { employeeId });
  return rows.length > 0;
}

export async function startSession(employeeId: number, sessionId: string, meta: RequestMeta) {
  await ensureActivityTables();
  await run(
    `INSERT INTO crm_user_sessions (id, employee_id, started_at, last_seen_at, ip_address, user_agent)
     VALUES (:sessionId, :employeeId, UTC_TIMESTAMP(), UTC_TIMESTAMP(), :ip, :userAgent)
     ON DUPLICATE KEY UPDATE last_seen_at = UTC_TIMESTAMP()`,
    { sessionId, employeeId, ip: meta.ip, userAgent: meta.userAgent },
  );
  await logEvent({ employeeId, sessionId, event: 'login', ip: meta.ip, detail: meta.userAgent });
}

export async function endSession(sessionId: string, employeeId: number, reason: 'logout' | 'forced' | 'blocked', actorId: number | null) {
  await ensureActivityTables();
  // A token that never sent a heartbeat has no row yet; it still has to be refused from now on.
  await run(
    `INSERT INTO crm_user_sessions (id, employee_id, started_at, last_seen_at, ended_at, end_reason, ended_by)
     VALUES (:sessionId, :employeeId, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP(), :reason, :actorId)
     ON DUPLICATE KEY UPDATE ended_at = COALESCE(ended_at, UTC_TIMESTAMP()), end_reason = COALESCE(end_reason, :reason), ended_by = COALESCE(ended_by, :actorId)`,
    { sessionId, employeeId, reason, actorId },
  );
}

/** Sign a user out of every browser and device now. */
export async function revokeAllSessions(employeeId: number, reason: 'forced' | 'blocked', actorId: number) {
  await ensureActivityTables();
  await run(
    `INSERT INTO crm_user_session_cutoffs (employee_id, revoked_before) VALUES (:employeeId, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE revoked_before = UTC_TIMESTAMP()`,
    { employeeId },
  );
  await run(
    'UPDATE crm_user_sessions SET ended_at = UTC_TIMESTAMP(), end_reason = :reason, ended_by = :actorId WHERE employee_id = :employeeId AND ended_at IS NULL',
    { employeeId, reason, actorId },
  );
  // The mobile app renews itself with refresh tokens, so those have to go as well.
  const { revokeAllMobileSessionsForEmployee } = await import('@/lib/mobileAuth');
  await revokeAllMobileSessionsForEmployee(employeeId);
}

export type SessionVerdict = 'ok' | 'blocked' | 'ended' | 'inactive';

/** Whether a verified staff token may still be used. Called for every request. */
export async function checkSession(token: { sid?: string; id: number; iat?: number }): Promise<SessionVerdict> {
  const [row] = await select<{ blocked: number; inactive: number; ended: number; cutoff: number }>(
    `SELECT
       EXISTS (SELECT 1 FROM crm_user_blocks b WHERE b.employee_id = :id AND b.unblocked_at IS NULL) AS blocked,
       EXISTS (SELECT 1 FROM crm_employee e WHERE e.id = :id AND e.status <> 1) AS inactive,
       EXISTS (SELECT 1 FROM crm_user_sessions s WHERE s.id = :sid AND s.ended_at IS NOT NULL) AS ended,
       EXISTS (SELECT 1 FROM crm_user_session_cutoffs c WHERE c.employee_id = :id AND UNIX_TIMESTAMP(c.revoked_before) > :iat) AS cutoff`,
    { id: token.id, sid: sessionIdOf(token), iat: token.iat || 0 },
  );
  if (Number(row.blocked)) return 'blocked';
  if (Number(row.inactive)) return 'inactive';
  return Number(row.ended) || Number(row.cutoff) ? 'ended' : 'ok';
}

// Seconds to add to a row: the time since it was last counted, unless the user was away (countableSeconds).
// Evaluated inside the upsert, before last_counted_at is moved forward, so concurrent tabs cannot double count.
const COUNTED = `IF(:active AND last_counted_at IS NOT NULL
  AND TIMESTAMPDIFF(SECOND, last_counted_at, UTC_TIMESTAMP()) BETWEEN 0 AND ${MAX_GAP_SECONDS},
  TIMESTAMPDIFF(SECOND, last_counted_at, UTC_TIMESTAMP()), 0)`;

/**
 * One heartbeat from an open CRM page. Time is added only when the user was actually using it, and
 * separately per session and per day so two open browsers do not double the day's total.
 * Kept to a few statements because every signed-in user sends one each minute.
 */
export async function recordHeartbeat(input: {
  employeeId: number; sessionId: string; active: boolean; path: string | null; pageOpened: boolean; meta: RequestMeta;
}) {
  const settings = await getSettings();
  const { employeeId, sessionId, meta } = input;
  const active = input.active ? 1 : 0;
  const path = input.path?.split('?')[0].slice(0, 255) || null;
  const day = dubaiDay();
  const offHours = isOutsideWorkHours(dubaiTime(), settings) ? 1 : 0;

  const [previous] = await select<{ ip: string | null }>('SELECT ip_address AS ip FROM crm_user_sessions WHERE id = :sessionId', { sessionId });

  const writes: Array<Promise<unknown>> = [
    run(
      `INSERT INTO crm_user_sessions (id, employee_id, started_at, last_seen_at, last_counted_at, ip_address, user_agent, last_path)
       VALUES (:sessionId, :employeeId, UTC_TIMESTAMP(), UTC_TIMESTAMP(), IF(:active, UTC_TIMESTAMP(), NULL), :ip, :userAgent, :path)
       ON DUPLICATE KEY UPDATE active_seconds = active_seconds + ${COUNTED}, last_seen_at = UTC_TIMESTAMP(),
         last_counted_at = IF(:active, UTC_TIMESTAMP(), last_counted_at),
         ip_address = COALESCE(:ip, ip_address), last_path = COALESCE(:path, last_path)`,
      { sessionId, employeeId, active, ip: meta.ip, userAgent: meta.userAgent, path },
    ),
    // off_hours_seconds first: both read last_counted_at before it moves.
    run(
      `INSERT INTO crm_user_activity_days (employee_id, activity_date, first_seen_at, last_seen_at, last_counted_at)
       VALUES (:employeeId, :day, UTC_TIMESTAMP(), UTC_TIMESTAMP(), IF(:active, UTC_TIMESTAMP(), NULL))
       ON DUPLICATE KEY UPDATE off_hours_seconds = off_hours_seconds + IF(:offHours, ${COUNTED}, 0),
         active_seconds = active_seconds + ${COUNTED}, last_seen_at = UTC_TIMESTAMP(),
         last_counted_at = IF(:active, UTC_TIMESTAMP(), last_counted_at)`,
      { employeeId, day, active, offHours },
    ),
  ];
  if (meta.ip && previous?.ip && previous.ip !== meta.ip) {
    writes.push(logEvent({ employeeId, sessionId, event: 'network_changed', detail: `Was ${previous.ip}`, ip: meta.ip }));
  }
  if (input.pageOpened && path) {
    writes.push(logEvent({ employeeId, sessionId, event: 'page', detail: path, ip: meta.ip }));
  }
  await Promise.all(writes);
  return { idleMinutes: settings.idleMinutes };
}
