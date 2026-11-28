import type { User } from '@/lib/auth';
import { canViewAllBranches, isBranchManagerOrCeo, isCeo, isFinanceOrAccounts, isFoe } from '@/lib/roleChecks';

/** Whose money figures a user sees: everyone's, their branch's, or only their own. */
export function moneyScope(user: User): 'all' | 'branch' | 'own' {
  if (isCeo(user) || canViewAllBranches(user) || isFinanceOrAccounts(user)) return 'all';
  return isBranchManagerOrCeo(user) || isFoe(user) ? 'branch' : 'own';
}
