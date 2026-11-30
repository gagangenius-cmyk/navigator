// Pure rules of the user activity system (no database, unit tested).

export interface ActivitySettings {
  /** No mouse or keyboard input for this long counts as idle. */
  idleMinutes: number;
  /** UAE wall-clock working hours, "HH:MM". Activity outside them is flagged. */
  workStart: string;
  workEnd: string;
  failedLoginLimit: number;
  /** Page openings in one day above this are flagged as unusual. */
  pageViewLimit: number;
}

export const DEFAULT_SETTINGS: ActivitySettings = {
  idleMinutes: 5, workStart: '08:00', workEnd: '20:00', failedLoginLimit: 5, pageViewLimit: 500,
};

export const HEARTBEAT_SECONDS = 60;
// A longer silence than this means the user was away (or the laptop slept): none of it is counted.
export const MAX_GAP_SECONDS = 150;
/** Seen within this many seconds = online now. */
export const ONLINE_WITHIN_SECONDS = 150;

export function isOutsideWorkHours(dubaiHhMm: string, settings: Pick<ActivitySettings, 'workStart' | 'workEnd'>): boolean {
  const { workStart, workEnd } = settings;
  const time = dubaiHhMm.slice(0, 5);
  if (workStart === workEnd) return false;
  // A window such as 20:00-04:00 wraps past midnight.
  return workStart < workEnd ? time < workStart || time >= workEnd : time < workStart && time >= workEnd;
}

export interface FlagInput {
  failedLogins: number;
  blockedAttempts: number;
  onlineIps: number;
  offHoursSeconds: number;
  pageViews: number;
}

/** Reasons a user's day deserves a look. These are prompts to check, not proof of anything. */
export function suspicionFlags(input: FlagInput, settings: ActivitySettings): string[] {
  const flags: string[] = [];
  if (input.onlineIps > 1) flags.push(`Online from ${input.onlineIps} different networks at once`);
  if (input.failedLogins >= settings.failedLoginLimit) flags.push(`${input.failedLogins} failed sign-ins`);
  if (input.blockedAttempts > 0) flags.push(`${input.blockedAttempts} sign-in attempt(s) while blocked`);
  if (input.offHoursSeconds >= 300) flags.push(`${Math.round(input.offHoursSeconds / 60)} min active outside working hours`);
  if (input.pageViews > settings.pageViewLimit) flags.push(`${input.pageViews} pages opened`);
  return flags;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
