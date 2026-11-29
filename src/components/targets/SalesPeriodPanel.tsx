'use client';

import { useState } from 'react';
import { CalendarRange, X } from 'lucide-react';
import { periodText, type SalesPeriodsData } from '@/hooks/useSalesPeriods';

/** Shows the running sales period; the CEO can move end dates and the default start day. */
export default function SalesPeriodPanel({ data, onChanged }: { data: SalesPeriodsData; onChanged: () => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const [startDay, setStartDay] = useState('');
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const current = data.periods.find((p) => p.key === data.currentKey);
  const upcoming = data.periods.filter((p) => p.editable).slice(0, 6);

  const openPanel = () => {
    setStartDay(String(data.startDay));
    setEnds({});
    setError('');
    setMessage('');
    setOpen(true);
  };

  const save = async (body: object, question: string) => {
    if (!confirm(question)) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await fetch('/api/sales-periods', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to change the sales period');
      setEnds({});
      setMessage(`Saved. ${json.movedTargets} target(s) moved to the new dates.`);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change the sales period');
    } finally {
      setSaving(false);
    }
  };

  const input = 'rounded-lg border border-gray-300 p-2 text-sm focus:ring-2 focus:ring-blue-500';
  const button = 'rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-4">
      <p className="flex items-center gap-2 text-sm text-gray-700">
        <CalendarRange className="h-5 w-5 text-blue-600" />
        <span>Current sales period: <strong className="text-gray-900">{current ? periodText(current) : '—'}</strong></span>
      </p>
      {data.canEdit && (
        <button onClick={openPanel} className="rounded-lg border border-blue-200 px-3 py-1.5 text-sm font-semibold text-blue-700 hover:bg-blue-50">Change dates</button>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">Sales period dates</h2>
              <button onClick={() => setOpen(false)} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="h-5 w-5" /></button>
            </div>
            <p className="mt-1 text-xs text-gray-500">Each period ends the day before the next one starts. Periods that have already ended are locked.</p>

            <div className="mt-4 flex flex-wrap items-end gap-2">
              <label className="text-sm font-medium text-gray-700">Every month starts on day
                <input type="number" min={1} max={28} value={startDay} onChange={(e) => setStartDay(e.target.value)} className={`${input} ml-2 w-20`} />
              </label>
              <button
                disabled={saving || Number(startDay) === data.startDay || !startDay}
                onClick={() => save({ startDay: Number(startDay) }, `Start every coming sales month on day ${startDay}? Any single-month changes you made later on are replaced.`)}
                className={button}
              >Apply</button>
            </div>

            <h3 className="mt-5 text-sm font-semibold text-gray-900">Or change one month's end date</h3>
            <ul className="mt-2 divide-y divide-gray-100">
              {upcoming.map((period) => (
                <li key={period.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-sm text-gray-700">{periodText(period)}</span>
                  <span className="flex items-center gap-2">
                    <input type="date" aria-label={`End date of ${period.label}`} value={ends[period.key] ?? period.endDate} onChange={(e) => setEnds({ ...ends, [period.key]: e.target.value })} className={input} />
                    <button
                      disabled={saving || !ends[period.key] || ends[period.key] === period.endDate}
                      onClick={() => save({ key: period.key, endDate: ends[period.key] }, `End ${period.label} on ${ends[period.key]}? The next period will start the day after.`)}
                      className={button}
                    >Save</button>
                  </span>
                </li>
              ))}
            </ul>
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
            {message && <p className="mt-3 text-sm text-emerald-700">{message}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
