import { describe, it, expect } from 'vitest';
import { statusAt } from '@/lib/dailyLeadWork';

describe('statusAt', () => {
  const changes = [
    { created_at: '2026-11-29 10:00:00', previous_value: 'DNP' },
    { created_at: '2026-11-30 10:00:00', previous_value: 'Cold' },
  ];
  it('gives the status the lead had at that moment, not today\'s', () => {
    expect(statusAt(changes, '2026-11-28 09:00:00', 'Warm')).toBe('DNP');
    expect(statusAt(changes, '2026-11-29 12:00:00', 'Warm')).toBe('Cold');
  });
  it('uses the current status when it has not changed since', () => {
    expect(statusAt(changes, '2026-11-30 11:00:00', 'Warm')).toBe('Warm');
    expect(statusAt([], '2026-11-30 11:00:00', null)).toBe('(no status)');
  });
});
