// Company-wide view for the CEO's User Activity page: per person per day (sign in, sign out, active time and
// lead work), and one log of everyone's sign-ins, sign-outs and exports.
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { dubaiDayRangeUtc, dubaiToday } from '@/lib/dubaiDate';
import { LEAD_WORK_ACTIONS } from '@/lib/leadRemarks';

const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT });
const utc = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%sZ')`;
const day = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;

export interface Person { id: number; name: string; role: string | null }
export interface DayFacts { employeeId: number; date: string }
export interface PresenceRow extends DayFacts { firstSeen: string | null; lastSeen: string | null; activeSeconds: number | string; offHoursSeconds: number | string }
export interface SignRow extends DayFacts { signIn: string | null; signOut: string | null; signIns: number | string }
export interface WorkRow extends DayFacts { leads: number | string; statusChanges: number | string; remarks: number | string; followUps: number | string }

export interface AttendanceRow {
  date: string;
  employeeId: number;
  name: string;
  role: string | null;
  signIn: string | null;
  signOut: string | null;
  signIns: number;
  firstSeen: string | null;
  lastSeen: string | null;
  activeSeconds: number;
  offHoursSeconds: number;
  leads: number;
  statusChanges: number;
  remarks: number;
  followUps: number;
}

/**
 * One row per person per day. Everyone is listed for every day since tracking began, so a person who never
 * opened the CRM shows up with blanks instead of being missing.
 */
export function mergeAttendance(people: Person[], dates: string[], trackedFrom: string | null, presence: PresenceRow[], signs: SignRow[], work: WorkRow[]): AttendanceRow[] {
  const key = (id: number, date: string) => `${id}|${date}`;
  const index = <T extends DayFacts>(rows: T[]) => new Map(rows.map((r) => [key(Number(r.employeeId), r.date), r]));
  const [p, s, w] = [index(presence), index(signs), index(work)];
  const rows: AttendanceRow[] = [];
  for (const date of [...dates].reverse()) {
    for (const person of people) {
      const k = key(person.id, date);
      const [here, sign, did] = [p.get(k), s.get(k), w.get(k)];
      const tracked = trackedFrom !== null && date >= trackedFrom;
      if (!here && !sign && !did && !tracked) continue;
      rows.push({
        date, employeeId: person.id, name: person.name, role: person.role,
        signIn: sign?.signIn || null, signOut: sign?.signOut || null, signIns: Number(sign?.signIns || 0),
        firstSeen: here?.firstSeen || null, lastSeen: here?.lastSeen || null,
        activeSeconds: Number(here?.activeSeconds || 0), offHoursSeconds: Number(here?.offHoursSeconds || 0),
        leads: Number(did?.leads || 0), statusChanges: Number(did?.statusChanges || 0),
        remarks: Number(did?.remarks || 0), followUps: Number(did?.followUps || 0),
      });
    }
  }
  return rows;
}

export async function buildAttendance(days: number): Promise<AttendanceRow[]> {
  const { startUtc, endUtc, dates } = dubaiDayRangeUtc(dubaiToday(), days);
  const from = dates[0];
  const [people, tracked, presence, signs, work] = await Promise.all([
    select<Person>(`SELECT e.id, e.name, r.name AS role FROM crm_employee e LEFT JOIN crm_role r ON r.id = e.role WHERE e.status = 1 ORDER BY e.name`),
    select<{ first: string | null }>(`SELECT ${day('MIN(activity_date)')} AS first FROM crm_user_activity_days`),
    select<PresenceRow>(
      `SELECT employee_id AS employeeId, ${day('activity_date')} AS date, ${utc('first_seen_at')} AS firstSeen, ${utc('last_seen_at')} AS lastSeen,
              active_seconds AS activeSeconds, off_hours_seconds AS offHoursSeconds
       FROM crm_user_activity_days WHERE activity_date >= :from`, { from }),
    select<SignRow>(
      `SELECT employee_id AS employeeId, ${day('activity_date')} AS date,
              ${utc("MIN(IF(event = 'login', created_at, NULL))")} AS signIn, ${utc("MAX(IF(event = 'logout', created_at, NULL))")} AS signOut,
              SUM(event = 'login') AS signIns
       FROM crm_user_activity_events WHERE activity_date >= :from AND event IN ('login', 'logout') GROUP BY employee_id, activity_date`, { from }),
    // crm_remarks stores UTC; +4 hours gives the Dubai day.
    select<WorkRow>(
      `SELECT actor_id AS employeeId, ${day('created_at + INTERVAL 4 HOUR')} AS date, COUNT(DISTINCT lead_id) AS leads,
              SUM(action = 'status_changed') AS statusChanges, SUM(action IN ('remark_added', 'remark_edited')) AS remarks,
              SUM(action IN ('followup_added', 'followup_completed', 'followup_rescheduled', 'followup_cancelled')) AS followUps
       FROM crm_remarks WHERE actor_id IS NOT NULL AND action IN (:actions) AND created_at >= :startUtc AND created_at < :endUtc
       GROUP BY actor_id, ${day('created_at + INTERVAL 4 HOUR')}`, { actions: LEAD_WORK_ACTIONS, startUtc, endUtc }),
  ]);
  return mergeAttendance(people, dates, tracked[0]?.first || null, presence, signs, work);
}

export const LOG_EVENTS = ['login', 'logout', 'login_failed', 'login_blocked', 'forced_logout', 'blocked', 'unblocked', 'network_changed', 'export', 'export_blocked'];
const LOG_LIMIT = 2000;

export interface LogRow { id: number; at: string; employeeId: number; name: string | null; role: string | null; event: string; detail: string | null; ip: string | null; actorName: string | null }

export function buildSignInLog(days: number): Promise<LogRow[]> {
  return select<LogRow>(
    `SELECT v.id, ${utc('v.created_at')} AS at, v.employee_id AS employeeId, e.name, r.name AS role, v.event, v.detail, v.ip_address AS ip, a.name AS actorName
     FROM crm_user_activity_events v
     LEFT JOIN crm_employee e ON e.id = v.employee_id
     LEFT JOIN crm_role r ON r.id = e.role
     LEFT JOIN crm_employee a ON a.id = v.actor_id
     WHERE v.activity_date >= :from AND v.event IN (:events)
     ORDER BY v.id DESC LIMIT ${LOG_LIMIT}`,
    { from: dubaiToday(1 - days), events: LOG_EVENTS },
  );
}
