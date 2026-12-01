import { describe, it, expect, vi, beforeEach } from 'vitest';

const create = vi.fn();
vi.mock('@/models/CrmRemarks', () => ({ CrmRemarks: { create } }));
vi.mock('@/lib/sequelize', () => ({ sequelize: { query: vi.fn() } }));
vi.mock('@/lib/notify', () => ({ notifyLeadAssigned: vi.fn() }));
vi.mock('@/lib/leadTransferNotices', () => ({ enqueueTransferNotice: vi.fn() }));

describe('logStatusChange', () => {
  beforeEach(() => create.mockReset());

  it('records a real change with the previous and new status', async () => {
    const { logStatusChange } = await import('@/lib/leadRemarks');
    await logStatusChange({ leadId: 5, from: 'Warm', to: 'fully_paid', actorId: 9 });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: 5, action: 'status_changed', previousValue: 'Warm', newValue: 'fully_paid', actorId: 9 }),
      expect.anything(),
    );
  });

  it('records nothing when the status stayed the same or there is no lead', async () => {
    const { logStatusChange } = await import('@/lib/leadRemarks');
    await logStatusChange({ leadId: 5, from: 'retained', to: 'Retained' });
    await logStatusChange({ leadId: Number(undefined), from: 'New', to: 'lost' });
    await logStatusChange({ leadId: 5, from: 'New', to: null });
    expect(create).not.toHaveBeenCalled();
  });
});
