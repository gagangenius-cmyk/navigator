import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// vi.mock factories run before ordinary constants exist.
const { query } = vi.hoisted(() => ({ query: vi.fn(async () => []) }));
vi.mock('@/lib/sequelize', () => ({ sequelize: { query } }));
vi.mock('@/lib/apiAuth', () => ({ requireAuth: () => ({ id: 45, roleName: 'CEO' }), isAuthError: () => false }));
vi.mock('@/lib/auditLog', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/errorTracking', () => ({ captureError: vi.fn() }));
vi.mock('@/lib/userActivity', () => ({ ensureActivityTables: vi.fn() }));
vi.mock('@/lib/activityReport', () => ({ buildAttendance: vi.fn(), buildSignInLog: vi.fn() }));

import { POST } from '@/app/api/admin/user-activity/route';

const send = (body: unknown) => POST(new NextRequest('http://crm.test/api/admin/user-activity', { method: 'POST', body: JSON.stringify(body) }));

describe('user activity actions', () => {
  it('rejects a missing or non-numeric user without querying for it', async () => {
    for (const employeeId of [undefined, 'abc', 0, -3, 1.5]) {
      const res = await send({ action: 'block', employeeId, reason: 'x' });
      expect(res.status).toBe(422);
    }
    expect(query).not.toHaveBeenCalled();
  });
});
