import { describe, expect, it, vi } from 'vitest';

vi.mock('@/models', () => ({}));

describe('staff session tokens', () => {
  it('does not accept a client-portal token as a staff session', async () => {
    process.env.JWT_SECRET ||= 'unit-test-secret';
    const jwt = (await import('jsonwebtoken')).default;
    const { verifyToken } = await import('@/lib/auth');
    const { getJwtSecret } = await import('@/lib/jwtSecret');
    const sign = (payload: object) => jwt.sign(payload, getJwtSecret(), { expiresIn: '5m' });

    expect(verifyToken(sign({ id: 7, permissions: ['leads.view'] }))).toMatchObject({ id: 7 });
    expect(verifyToken(sign({ principalType: 'client', leadId: 24, email: 'c@example.com' }))).toBeNull();
    expect(verifyToken(sign({ id: 7, purpose: 'mfa-pending' }))).toBeNull();
  });
});
