import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, formatDuration, isOutsideWorkHours, suspicionFlags } from '@/lib/activityRules';

describe('activity rules', () => {
  it('knows working hours, including a window past midnight', () => {
    const day = { workStart: '08:00', workEnd: '20:00' };
    expect(isOutsideWorkHours('07:59:59', day)).toBe(true);
    expect(isOutsideWorkHours('08:00:00', day)).toBe(false);
    expect(isOutsideWorkHours('20:00:00', day)).toBe(true);
    const night = { workStart: '20:00', workEnd: '04:00' };
    expect(isOutsideWorkHours('23:00', night)).toBe(false);
    expect(isOutsideWorkHours('12:00', night)).toBe(true);
  });

  it('flags only what crosses a limit', () => {
    const calm = { failedLogins: 1, blockedAttempts: 0, onlineIps: 1, offHoursSeconds: 100, pageViews: 20 };
    expect(suspicionFlags(calm, DEFAULT_SETTINGS)).toEqual([]);
    expect(suspicionFlags({ failedLogins: 5, blockedAttempts: 2, onlineIps: 2, offHoursSeconds: 600, pageViews: 501 }, DEFAULT_SETTINGS)).toHaveLength(5);
  });

  it('formats durations', () => {
    expect(formatDuration(59)).toBe('0m');
    expect(formatDuration(3900)).toBe('1h 05m');
  });
});
