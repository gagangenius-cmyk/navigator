'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SalesPeriod } from '@/lib/salesPeriodPolicy';

export interface SalesPeriodsData {
  today: string;
  currentKey: string;
  startDay: number;
  periods: Array<SalesPeriod & { editable: boolean }>;
  canEdit: boolean;
}

const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** "November 2026 (7 Nov – 6 Dec)" */
export const periodText = (p: SalesPeriod) => `${p.label} (${short(p.startDate)} – ${short(p.endDate)})`;

export function useSalesPeriods() {
  const [data, setData] = useState<SalesPeriodsData | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      const res = await fetch('/api/sales-periods', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setData(await res.json());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  return { data, failed, reload };
}
