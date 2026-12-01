import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SignJWT } from 'jose';
import { NextRequest } from 'next/server';
import { getJwtSecret } from '@/lib/jwtSecret';

const logEvent = vi.fn(async () => {});
vi.mock('@/lib/userActivity', () => ({
  checkSession: vi.fn(async () => 'ok'),
  logEvent,
  requestMeta: () => ({ ip: '1.2.3.4', userAgent: null }),
}));

const call = async (roleName: string, type: string, url: string) => {
  const { proxy } = await import('@/proxy');
  const token = await new SignJWT({ id: 7, roleName, type }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().sign(new TextEncoder().encode(getJwtSecret()));
  return proxy(new NextRequest(`http://localhost${url}`, { headers: { authorization: `Bearer ${token}` } }));
};

describe('export requests at the server', () => {
  beforeEach(() => logEvent.mockClear());

  it('refuses a counselor, team leader and operations user, and records the attempt', async () => {
    for (const [role, type] of [['Immigration Advisor', 'immigration_advisor'], ['Team Leader', 'team_leader'], ['Operations', 'operations']]) {
      const response = await call(role, type, '/api/admin/dashboard/daily-work/export?format=xlsx');
      expect(response.status).toBe(403);
    }
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ employeeId: 7, event: 'export_blocked' }));
  });

  it('lets the CEO export and records it', async () => {
    const response = await call('CEO', 'director', '/api/leads?exportType=excel');
    expect(response.status).toBe(200);
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ event: 'export' }));
  });

  it('does not touch ordinary screens', async () => {
    const response = await call('Immigration Advisor', 'immigration_advisor', '/api/leads?page=1');
    expect(response.status).toBe(200);
    expect(logEvent).not.toHaveBeenCalled();
  });
});
