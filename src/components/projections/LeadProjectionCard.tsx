'use client';

import { useCallback, useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { formatDueDate } from '@/lib/installments';
import ProjectionModal from './ProjectionModal';

/** The projection strip on a lead's own page. */
export default function LeadProjectionCard({ leadId, leadName }: { leadId: number; leadName: string }) {
  const [data, setData] = useState<{ currencyCode: string; projection: { amount: string; date: string; note: string | null } | null } | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/lead-projections?leadId=${leadId}`, { cache: 'no-store' });
    // Roles without access to projections don't get the card.
    if (res.ok) setData(await res.json());
  }, [leadId]);

  useEffect(() => { load().catch(() => {}); }, [load]);

  if (!data) return null;
  const p = data.projection;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
      <div className="flex items-center gap-3">
        <TrendingUp className="h-5 w-5 text-blue-600" />
        <div>
          <p className="text-sm font-semibold text-gray-900">Sales projection</p>
          <p className="text-sm text-gray-600">
            {p ? `${data.currencyCode} ${Number(p.amount).toLocaleString()} expected by ${formatDueDate(p.date)}${p.note ? ` · ${p.note}` : ''}` : 'No projection on this lead yet.'}
          </p>
        </div>
      </div>
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
        {p ? 'Update' : 'Add projection'}
      </button>
      {open && <ProjectionModal leadId={leadId} leadName={leadName} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); load(); }} />}
    </div>
  );
}
