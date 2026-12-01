import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/sequelize', () => ({ sequelize: { query, transaction: vi.fn() } }));
vi.mock('@/lib/apiAuth', () => ({ requireAuth: () => ({ id: 5, permissions: ['leads.view'] }), isAuthError: () => false }));
vi.mock('@/lib/leadAccess', () => ({ assertLeadAccess: async () => null }));
vi.mock('@/lib/branchCurrency', () => ({ resolveBranchCurrency: async () => null }));
vi.mock('@/lib/auditLog', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/leadRemarks', () => ({ addLeadRemark: vi.fn(), logLeadRemark: vi.fn() }));
vi.mock('@/lib/projectionsServer', () => ({ ensureProjectionTable: vi.fn(), findProjections: vi.fn() }));

const patch = async (body: Record<string, unknown>) => {
  const { PATCH } = await import('@/app/api/lead-projections/route');
  return PATCH(new NextRequest('http://localhost/api/lead-projections', { method: 'PATCH', body: JSON.stringify(body) }));
};

describe('closing a projection', () => {
  it('is refused without a reason, before anything is written', async () => {
    for (const body of [
      { leadId: 1, status: 'lost' },
      { leadId: 1, status: 'lost', reason: 'Other' },
      { leadId: 1, status: 'cancelled' },
    ]) {
      expect((await patch(body)).status).toBe(422);
    }
    expect(query).not.toHaveBeenCalled();
  });
});
