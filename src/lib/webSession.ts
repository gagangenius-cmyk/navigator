// Hooks the sign-in routes into the activity system. Tracking problems must never stop a sign-in,
// but a block must: only the block check is allowed to refuse.
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { generateToken, type AuthUser } from '@/lib/auth';
import { isBlocked, logEvent, newSessionId, requestMeta, startSession } from '@/lib/userActivity';

export const BLOCKED_MESSAGE = 'Your access has been blocked. Please contact the CEO.';

export async function blockedAtSignIn(employeeId: number, headers: Headers): Promise<boolean> {
  try {
    if (!(await isBlocked(employeeId))) return false;
    await logEvent({ employeeId, event: 'login_blocked', ip: requestMeta(headers).ip });
    return true;
  } catch (error) {
    console.error('Block check failed:', error);
    return false;
  }
}

/** The token for a new browser session, recorded so it can be watched and ended. */
export async function openWebSession(user: AuthUser, headers: Headers): Promise<string> {
  try {
    const sid = newSessionId();
    await startSession(user.id, sid, requestMeta(headers));
    return generateToken({ ...user, sid });
  } catch (error) {
    console.error('Session could not be recorded:', error);
    return user.token;
  }
}

export async function recordFailedSignIn(username: string, headers: Headers): Promise<void> {
  try {
    const [employee] = await sequelize.query<{ id: number }>(
      'SELECT id FROM crm_employee WHERE LOWER(username) = :username AND status = 1 LIMIT 1',
      { replacements: { username: username.toLowerCase().trim() }, type: QueryTypes.SELECT },
    );
    if (employee) await logEvent({ employeeId: employee.id, event: 'login_failed', ip: requestMeta(headers).ip });
  } catch (error) {
    console.error('Failed sign-in could not be recorded:', error);
  }
}
