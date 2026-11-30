'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Chip, DocChip, buttonClass, day, inputClass, money, postJson, primaryClass } from '@/components/operations/opsUi';
import type { DocSummary } from '@/lib/opsDocStatus';
import type { CaseRow, Stage } from '@/lib/opsCases';

interface Doc {
  documentId: string; label: string; mandatory: number; formats: string | null; status: string;
  fileUrl: string | null; fileName: string | null; note: string | null; uploadedAt: string | null;
}
interface Data {
  manager: boolean;
  case: CaseRow;
  stages: Stage[];
  documents: Doc[];
  summary: DocSummary;
  plan: { installments: Array<{ dueDate: string; amount: number; status: string }>; unscheduled: number };
  receipts: Array<{ id: number; receiptNumber: string; paidAmount: string; currency: string; paymentMethod: string; paymentDate: string; accountantStatus: string }>;
  history: Array<{ id: number; action: string; fromValue: string | null; toValue: string | null; note: string | null; byName: string | null; at: string }>;
}

const TABS = ['Overview', 'Documents', 'Payments', 'Notes & Activity'] as const;
const DOC_STATUS: Record<string, [string, string]> = {
  Pending: ['gray', 'Pending'],
  Submitted: ['blue', 'Uploaded'],
  Approved: ['green', 'Accepted'],
  Rejected: ['red', 'Revision required'],
  'Resubmit Requested': ['red', 'Revision required'],
};

export default function OpsCasePage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  const [note, setNote] = useState('');
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [newItem, setNewItem] = useState('');
  const [newMandatory, setNewMandatory] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/ops/cases/${id}`);
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Failed to load the case');
      setData(result);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the case');
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const act = async (body: Record<string, unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    setMessage('');
    try {
      await postJson(`/api/admin/ops/cases/${id}`, body);
      setMessage(done);
      await load();
      return true;
    } catch (e) {
      const failure = e as Error & { needsReason?: boolean };
      if (failure.needsReason) {
        const reason = window.prompt(failure.message)?.trim();
        if (reason) return act({ ...body, note: reason }, done);
      } else {
        setMessage(failure.message);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="p-6 text-red-700">{error} <Link href="/admin/ops-cases" className={buttonClass}>Back to cases</Link></div>;
  if (!data) return <div className="p-6 text-gray-500">Loading case…</div>;

  const c = data.case;
  const stage = data.stages.find((s) => s.id === c.stageId);
  const details: Array<[string, React.ReactNode]> = [
    ['Program', c.program || '—'],
    ['Country', c.country || '—'],
    ['Contract', c.contractNumber || '—'],
    ['Agreement', c.agreementNumber || '—'],
    ['Email', c.email || <span className="text-amber-700">Missing — needed for portal login</span>],
    ['Phone', c.phone || '—'],
    ['Sales counsellor', c.counselor || '—'],
    ['Operations owner', c.assignedName || 'Unassigned'],
    ['Case opened', day(c.createdAt)],
    ['In this stage since', day(c.stageChangedAt)],
  ];

  return (
    <div className="space-y-4 p-4 md:p-6">
      <Link href="/admin/ops-cases" className="text-sm text-blue-700 hover:underline">← All cases</Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{c.clientName || `Lead #${c.leadId}`}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-600">
            <span>{c.program}</span><Chip color={stage?.color || 'gray'}>{stage?.name}</Chip><DocChip summary={data.summary} />
          </div>
        </div>
        <label className="text-sm text-gray-600">Stage{' '}
          <select className={inputClass} value={c.stageId} disabled={busy} onChange={(e) => act({ action: 'stage', stageId: Number(e.target.value) }, 'Stage updated.')}>
            {data.stages.filter((s) => s.isActive || s.id === c.stageId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm font-medium ${tab === t ? 'border-b-2 border-blue-600 text-blue-700' : 'text-gray-500'}`}>{t}</button>
        ))}
      </div>

      {message && <div className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800" role="status">{message}</div>}

      {tab === 'Overview' && (
        <div className="grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3">
          {details.map(([label, value]) => (
            <div key={label}><div className="text-xs text-gray-500">{label}</div><div className="text-sm font-medium text-gray-900">{value}</div></div>
          ))}
        </div>
      )}

      {tab === 'Documents' && (
        <div className="space-y-3">
          {data.documents.map((d) => {
            const [color, label] = DOC_STATUS[d.status] || DOC_STATUS.Pending;
            return (
              <div key={d.documentId} className="rounded-xl border border-gray-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-medium text-gray-900">{d.label}</span>{' '}
                    <span className="text-xs text-gray-500">{Number(d.mandatory) ? 'Mandatory' : 'Optional'}{d.formats ? ` · ${d.formats}` : ''}</span>
                    {d.fileName && <div className="text-xs text-gray-500">{d.fileName} · uploaded {day(d.uploadedAt)}</div>}
                    {d.note && <div className="text-xs text-red-700">Remark: {d.note}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Chip color={color}>{label}</Chip>
                    {d.fileUrl
                      ? <a className={buttonClass} href={d.fileUrl} target="_blank" rel="noreferrer">View file</a>
                      : <button className={buttonClass} disabled={busy} onClick={() => act({ action: 'remove_item', documentId: d.documentId }, 'Item removed.')}>Remove</button>}
                  </div>
                </div>
                {d.fileUrl && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <input className={`${inputClass} flex-1`} placeholder="Remark (required for a revision)" value={remarks[d.documentId] || ''}
                      onChange={(e) => setRemarks((r) => ({ ...r, [d.documentId]: e.target.value }))} />
                    <button className={primaryClass} disabled={busy} onClick={() => act({ action: 'review', documentId: d.documentId, status: 'Approved', note: remarks[d.documentId] }, 'Document accepted.')}>Accept</button>
                    <button className={buttonClass} disabled={busy} onClick={() => act({ action: 'review', documentId: d.documentId, status: 'Resubmit Requested', note: remarks[d.documentId] }, 'Revision requested.')}>Revision</button>
                  </div>
                )}
              </div>
            );
          })}
          {!data.documents.length && <div className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-gray-500">No checklist items. Set a checklist for this program in Operations Setup, then apply it here.</div>}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3">
            <input className={`${inputClass} flex-1`} placeholder="Add a document just for this client" value={newItem} onChange={(e) => setNewItem(e.target.value)} />
            <label className="text-sm text-gray-600"><input type="checkbox" checked={newMandatory} onChange={(e) => setNewMandatory(e.target.checked)} /> Mandatory</label>
            <button className={buttonClass} disabled={busy || !newItem.trim()} onClick={async () => { if (await act({ action: 'add_item', label: newItem, mandatory: newMandatory }, 'Item added.')) setNewItem(''); }}>Add</button>
            <button className={buttonClass} disabled={busy} onClick={() => act({ action: 'apply_checklist' }, 'Checklist updated from the library.')}>Apply program checklist</button>
          </div>
        </div>
      )}

      {tab === 'Payments' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            {([['Total', c.payTotal], ['Paid', c.paidYet], ['Balance', c.payBalance]] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-gray-200 bg-white p-3 text-center">
                <div className="text-lg font-bold text-gray-900">{money(value, c.currency)}</div><div className="text-xs text-gray-500">{label}</div>
              </div>
            ))}
          </div>
          {data.plan.installments.length > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white p-3">
              <h2 className="mb-2 text-sm font-semibold">Instalment plan</h2>
              {data.plan.installments.map((i, index) => (
                <div key={index} className="flex justify-between border-t border-gray-100 py-1 text-sm">
                  <span>{day(i.dueDate)}</span><span>{money(i.amount, c.currency)}</span>
                  <Chip color={i.status === 'paid' ? 'green' : i.status === 'overdue' ? 'red' : 'amber'}>{i.status}</Chip>
                </div>
              ))}
            </div>
          )}
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <h2 className="mb-2 text-sm font-semibold">Receipts</h2>
            {data.receipts.map((r) => (
              <div key={r.id} className="flex flex-wrap justify-between gap-2 border-t border-gray-100 py-1 text-sm">
                <span>{r.receiptNumber}</span><span>{day(r.paymentDate)}</span><span>{r.paymentMethod?.replace(/_/g, ' ')}</span>
                <span>{money(r.paidAmount, r.currency)}</span>
                <Chip color={r.accountantStatus === 'verified' ? 'green' : r.accountantStatus === 'rejected' ? 'red' : 'amber'}>{r.accountantStatus}</Chip>
              </div>
            ))}
            {!data.receipts.length && <div className="text-sm text-gray-500">No receipts.</div>}
            <p className="mt-2 text-xs text-gray-500">Read only. Payments are recorded and verified by Sales and Accounts.</p>
          </div>
        </div>
      )}

      {tab === 'Notes & Activity' && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input className={`${inputClass} flex-1`} placeholder="Internal note (the client does not see this)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className={primaryClass} disabled={busy || !note.trim()} onClick={async () => { if (await act({ action: 'note', note }, 'Note added.')) setNote(''); }}>Add note</button>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white">
            {data.history.map((h) => (
              <div key={h.id} className="border-b border-gray-100 p-3 text-sm">
                <div className="font-medium text-gray-900">
                  {h.action === 'note' ? h.note : `${h.action}: ${h.fromValue ? `${h.fromValue} → ` : ''}${h.toValue || ''}`}
                </div>
                {h.action !== 'note' && h.note && <div className="text-gray-600">{h.note}</div>}
                <div className="text-xs text-gray-500">{h.byName || 'System'} · {new Date(h.at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
