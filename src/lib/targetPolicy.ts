// Pure rules for sales targets - no database access, so they can be unit tested
// and shared by the API and the page. See plans/sales-targets.md.
// Who sells and who manages comes from the database (role permissions and
// reporting lines), so changing either takes effect without a code change.
import { isCeoOrDirectorOfSales } from './roleChecks';

export type TargetScope = 'team' | 'individual';
export type TargetPace = 'upcoming' | 'on_track' | 'behind' | 'achieved' | 'missed';

export interface TargetPerson {
  id: number;
  name: string;
  roleName: string | null;
  managerId: number | null;
  active: boolean;
  /** Role holds `sales.create`: can be given a counselor target. */
  sells: boolean;
  /** Role holds `transfers.manage`: leads a team. */
  manages: boolean;
}

export interface TargetActor {
  id: number;
  roleName?: string | null;
  type?: string | null;
}

// CEO holds every permission but receives no target.
const isCeoPerson = (person: TargetPerson) => String(person.roleName || '').trim().toLowerCase() === 'ceo';

/** Everyone under `managerId` at any depth. Safe against a reporting loop. */
export function subordinateIds(people: TargetPerson[], managerId: number): number[] {
  const seen = new Set<number>([managerId]);
  const queue = [managerId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const person of people) {
      if (person.managerId === current && !seen.has(person.id)) {
        seen.add(person.id);
        queue.push(person.id);
      }
    }
  }
  seen.delete(managerId);
  return [...seen];
}

export const isTeamManager = (people: TargetPerson[], person: TargetPerson) =>
  !isCeoPerson(person) && (
    people.some((p) => p.active && p.managerId === person.id)
    // The Director of Sales manages the whole organisation, not one team.
    || (person.manages && !isCeoOrDirectorOfSales(person))
  );

/** Who this actor may set a target of this scope for. */
export function assignableOwners(actor: TargetActor, people: TargetPerson[], scope: TargetScope): TargetPerson[] {
  const active = people.filter((p) => p.active);
  if (isCeoOrDirectorOfSales(actor)) {
    return scope === 'team'
      ? active.filter((p) => isTeamManager(people, p))
      : active.filter((p) => p.sells && !isCeoPerson(p));
  }
  const self = people.find((p) => p.id === actor.id);
  if (scope === 'team' || !self || !isTeamManager(people, self)) return [];
  const team = new Set(subordinateIds(people, actor.id));
  return active.filter((p) => team.has(p.id));
}

/** null = everything. */
export function visibleOwnerIds(actor: TargetActor, people: TargetPerson[]): number[] | null {
  if (isCeoOrDirectorOfSales(actor)) return null;
  return [actor.id, ...subordinateIds(people, actor.id)];
}

export function canModifyTarget(
  actor: TargetActor,
  people: TargetPerson[],
  target: { ownerId: number; scope: TargetScope; createdBy: number },
): boolean {
  if (isCeoOrDirectorOfSales(actor)) return true;
  return target.createdBy === actor.id
    && assignableOwners(actor, people, target.scope).some((p) => p.id === target.ownerId);
}

const MAX_DAYS = 366;
const dayNumber = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86_400_000;
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export interface TargetValues {
  startDate: string;
  endDate: string;
  amount: number;
  notes: string | null;
}

export function validateTargetValues(input: Record<string, unknown>): { error: string } | { values: TargetValues } {
  const { startDate, endDate } = input;
  const amount = Number(input.amount);
  if (!isDay(startDate) || !isDay(endDate)) return { error: 'Start date and end date are required' };
  if (endDate < startDate) return { error: 'End date cannot be before the start date' };
  if (dayNumber(endDate) - dayNumber(startDate) + 1 > MAX_DAYS) return { error: 'A target cannot be longer than one year' };
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) return { error: 'Enter a target amount greater than zero' };
  const notes = typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim().slice(0, 1000) : null;
  return { values: { startDate, endDate, amount: Math.round(amount * 100) / 100, notes } };
}

export function targetPace(
  target: { startDate: string; endDate: string; amount: number },
  achieved: number,
  today: string,
): { pace: TargetPace; expected: number; daysLeft: number } {
  const totalDays = dayNumber(target.endDate) - dayNumber(target.startDate) + 1;
  const elapsed = Math.min(totalDays, Math.max(0, dayNumber(today) - dayNumber(target.startDate) + 1));
  const expected = Math.round((target.amount * elapsed / totalDays) * 100) / 100;
  const daysLeft = today > target.endDate ? 0 : Math.min(totalDays, dayNumber(target.endDate) - dayNumber(today) + 1);
  const pace: TargetPace = achieved >= target.amount ? 'achieved'
    : today < target.startDate ? 'upcoming'
    : today > target.endDate ? 'missed'
    : achieved >= expected ? 'on_track' : 'behind';
  return { pace, expected, daysLeft };
}
