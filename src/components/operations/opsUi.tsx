// Shared bits of the Operations screens.
import { DOC_STATE_LABELS, type DocSummary } from '@/lib/opsDocStatus';

export const STAGE_COLORS: Record<string, string> = {
  gray: 'bg-gray-100 text-gray-700',
  blue: 'bg-blue-100 text-blue-800',
  amber: 'bg-amber-100 text-amber-800',
  green: 'bg-green-100 text-green-800',
  red: 'bg-red-100 text-red-800',
  purple: 'bg-purple-100 text-purple-800',
};

export const Chip = ({ color, children }: { color: string; children: React.ReactNode }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STAGE_COLORS[color] || STAGE_COLORS.gray}`}>{children}</span>
);

const DOC_COLORS = { none: 'gray', not_started: 'gray', partial: 'amber', revision: 'red', complete: 'green' };

export const DocChip = ({ summary }: { summary?: DocSummary }) =>
  summary ? (
    <Chip color={DOC_COLORS[summary.state]}>
      {DOC_STATE_LABELS[summary.state]}{summary.required ? ` ${summary.received}/${summary.required}` : ''}
    </Chip>
  ) : null;

export const money = (value: unknown, currency?: string | null) =>
  `${currency || ''} ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`.trim();

export const day = (value?: string | null) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '—';

export const inputClass = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
export const buttonClass = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50';
export const primaryClass = 'rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50';

/** POST JSON and return the parsed reply; throws the server's message on failure. */
export async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(result.error || 'Something went wrong'), result);
  return result;
}
