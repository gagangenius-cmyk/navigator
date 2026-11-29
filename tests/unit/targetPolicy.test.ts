import { describe, expect, it } from 'vitest';
import {
  assignableOwners, canModifyTarget, subordinateIds, targetPace, validateTargetValues, visibleOwnerIds,
  type TargetPerson,
} from '@/lib/targetPolicy';

const person = (id: number, roleName: string, managerId: number | null = null, active = true): TargetPerson =>
  ({
    id, name: `P${id}`, roleName, managerId, active,
    // What the role permissions in the database say today.
    sells: roleName !== 'Accounts',
    manages: ['CEO', 'Director of Sales', 'Team Leader'].includes(roleName),
  });

const people = [
  person(1, 'CEO'),
  person(2, 'Director of Sales'),
  person(3, 'Team Leader'),
  person(4, 'Immigration Advisor', 3),
  person(5, 'Senior Immigration Advisor', 3),
  person(6, 'Immigration Advisor'),
  person(7, 'Accounts'),
  person(8, 'Immigration Advisor', 3, false),
];
const ceo = { id: 1, roleName: 'CEO' };
const dos = { id: 2, roleName: 'Director of Sales' };
const lead = { id: 3, roleName: 'Team Leader' };
const advisor = { id: 4, roleName: 'Immigration Advisor' };
const ids = (list: TargetPerson[]) => list.map((p) => p.id);

describe('who can set targets', () => {
  it('lets CEO and Director of Sales set team targets for managers and targets for any sales person', () => {
    for (const actor of [ceo, dos]) {
      expect(ids(assignableOwners(actor, people, 'team'))).toEqual([3]);
      expect(ids(assignableOwners(actor, people, 'individual'))).toEqual([2, 3, 4, 5, 6]);
    }
  });
  it('limits a team leader to counselor targets inside their own team', () => {
    expect(assignableOwners(lead, people, 'team')).toEqual([]);
    expect(ids(assignableOwners(lead, people, 'individual'))).toEqual([4, 5]);
  });
  it('gives a counselor nothing to set and only their own to see', () => {
    expect(assignableOwners(advisor, people, 'individual')).toEqual([]);
    expect(visibleOwnerIds(advisor, people)).toEqual([4]);
    expect(visibleOwnerIds(lead, people)).toEqual([3, 4, 5, 8]);
    expect(visibleOwnerIds(ceo, people)).toBeNull();
  });
  it('stops a team leader changing a target the CEO set', () => {
    expect(canModifyTarget(lead, people, { ownerId: 4, scope: 'individual', createdBy: 1 })).toBe(false);
    expect(canModifyTarget(lead, people, { ownerId: 4, scope: 'individual', createdBy: 3 })).toBe(true);
    expect(canModifyTarget(dos, people, { ownerId: 4, scope: 'individual', createdBy: 1 })).toBe(true);
  });
  it('follows the database permissions, not role names', () => {
    const custom = [{ ...person(9, 'Closer'), sells: true }, { ...person(10, 'Pod Head'), manages: true }];
    expect(ids(assignableOwners(ceo, custom, 'team'))).toEqual([10]);
    expect(ids(assignableOwners(ceo, [{ ...person(9, 'Closer'), sells: false }], 'individual'))).toEqual([]);
  });
  it('survives a reporting loop', () => {
    expect(subordinateIds([person(1, 'x', 2), person(2, 'x', 1)], 1)).toEqual([2]);
  });
});

describe('validateTargetValues', () => {
  const ok = { startDate: '2026-12-01', endDate: '2026-12-31', amount: '50000' };
  it('accepts a normal month', () => {
    expect(validateTargetValues(ok)).toEqual({ values: { startDate: '2026-12-01', endDate: '2026-12-31', amount: 50000, notes: null } });
  });
  it.each([
    [{ startDate: '2026-02-30' }],
    [{ endDate: '2026-11-30' }],
    [{ endDate: '2028-01-01' }],
    [{ amount: 0 }],
    [{ amount: 'abc' }],
  ])('rejects %j', (change) => {
    expect(validateTargetValues({ ...ok, ...change })).toHaveProperty('error');
  });
});

describe('targetPace', () => {
  const target = { startDate: '2026-12-01', endDate: '2026-12-10', amount: 1000 };
  it('compares achievement with the days elapsed', () => {
    expect(targetPace(target, 500, '2026-12-05')).toEqual({ pace: 'on_track', expected: 500, daysLeft: 6 });
    expect(targetPace(target, 499, '2026-12-05').pace).toBe('behind');
  });
  it('knows upcoming, achieved and missed', () => {
    expect(targetPace(target, 0, '2026-11-30').pace).toBe('upcoming');
    expect(targetPace(target, 1000, '2026-12-02').pace).toBe('achieved');
    expect(targetPace(target, 999, '2026-12-11')).toMatchObject({ pace: 'missed', daysLeft: 0 });
  });
});
