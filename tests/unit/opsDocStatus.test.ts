import { describe, expect, it } from 'vitest';
import { summariseDocuments } from '@/lib/opsDocStatus';

const row = (status: string, mandatory = 1) => ({ status, mandatory });

describe('summariseDocuments', () => {
  it('reports no checklist and not started', () => {
    expect(summariseDocuments([]).state).toBe('none');
    expect(summariseDocuments([row('Pending'), row('Pending', 0)]).state).toBe('not_started');
  });

  it('counts uploaded and accepted mandatory items', () => {
    const summary = summariseDocuments([row('Approved'), row('Submitted'), row('Pending'), row('Approved', 0)]);
    expect(summary).toMatchObject({ state: 'partial', received: 2, accepted: 1, required: 3 });
  });

  it('puts a revision ahead of everything else', () => {
    expect(summariseDocuments([row('Approved'), row('Resubmit Requested', 0)]).state).toBe('revision');
  });

  it('is complete only when every mandatory item is accepted', () => {
    expect(summariseDocuments([row('Approved'), row('Pending', 0)]).state).toBe('complete');
    expect(summariseDocuments([row('Submitted')]).state).toBe('partial');
  });
});
