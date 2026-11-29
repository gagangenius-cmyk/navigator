// Turns a request into the dates to store: sales periods win over typed dates,
// and the server - not the browser - works out what a period's dates are.
import { loadPeriodConfig } from './salesPeriods';
import { getPeriod, isPeriodKey, periodStart } from './salesPeriodPolicy';
import { validateTargetValues } from './targetPolicy';
import type { TargetInput } from './salesTargets';

export async function readTargetInput(body: Record<string, unknown>): Promise<{ error: string } | { values: TargetInput }> {
  const { periodFrom, periodTo } = body;
  let periods: { periodFrom: string | null; periodTo: string | null } = { periodFrom: null, periodTo: null };
  let input = body;
  if (periodFrom || periodTo) {
    if (!isPeriodKey(periodFrom) || !isPeriodKey(periodTo) || periodTo < periodFrom) {
      return { error: 'Choose a valid sales period' };
    }
    const config = await loadPeriodConfig();
    periods = { periodFrom, periodTo };
    input = { ...body, startDate: periodStart(config, periodFrom), endDate: getPeriod(config, periodTo).endDate };
  }
  const checked = validateTargetValues(input);
  return 'error' in checked ? checked : { values: { ...checked.values, ...periods } };
}
