'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chip, DocChip, buttonClass, day, inputClass, money, postJson, primaryClass } from '@/components/operations/opsUi';
import { DOC_STATE_LABELS, type DocSummary } from '@/lib/opsDocStatus';
import type { CaseRow, Stage } from '@/lib/opsCases';

type Row = CaseRow & {
  documents?: DocSummary;
  nextInstallment: { dueDate: string; amount: number; overdue: boolean } | null;
};

interface Data {
  manager: boolean;
  userId: number;
  stages: Stage[];
  opsUsers: Array<{ id: number; name: string }>;
  cases: Row[];
}

export default function OpsCasesPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [view, setView] = useState<'list' | 'kanban'>('list');
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState('');
  const [program, setProgram] = useState('');
  const [docs, setDocs] = useState('');
  const [owner, setOwner] = useState('');
  const [payment, setPayment] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [assignee, setAssignee] = useState('');
  const [dragging, setDragging] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/ops/cases');
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Failed to load cases');
      setData(result);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load cases');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.cases || []).filter((c) =>
      (!q || [c.clientName, c.contractNumber, c.agreementNumber, c.phone, c.email].some((v) => v?.toLowerCase().includes(q)))
      && (!stage || c.stageId === Number(stage))
      && (!program || c.program === program)
      && (!docs || c.documents?.state === docs)
      && (!owner || (owner === 'none' ? !c.assignedOpsId : c.assignedOpsId === Number(owner)))
      && (!payment || (payment === 'due' ? Number(c.payBalance) > 0 : payment === 'overdue' ? c.nextInstallment?.overdue : Number(c.payBalance) <= 0)));
  }, [data, search, stage, program, docs, owner, payment]);

  if (error) return <div className="p-6 text-red-700">{error} <button className={buttonClass} onClick={load}>Retry</button></div>;
  if (!data) return <div className="p-6 text-gray-500">Loading cases…</div>;

  const stageOf = (id: number) => data.stages.find((s) => s.id === id);
  const openCases = data.cases.filter((c) => stageOf(c.stageId)?.category === 'open');
  const cards: Array<[string, number]> = [
    ['Active cases', openCases.length],
    ['Documents pending', openCases.filter((c) => c.documents?.state === 'not_started' || c.documents?.state === 'partial').length],
    ['Revision required', openCases.filter((c) => c.documents?.state === 'revision').length],
    ['Documents complete', openCases.filter((c) => c.documents?.state === 'complete').length],
    ['Payments overdue', data.cases.filter((c) => c.nextInstallment?.overdue).length],
    ['Unassigned', data.cases.filter((c) => !c.assignedOpsId).length],
  ];
  const programs = [...new Set(data.cases.map((c) => c.program).filter(Boolean))] as string[];
  const columns = data.stages.filter((s) => s.isActive);

  const assign = async () => {
    try {
      const result = await postJson('/api/admin/ops/cases', { caseIds: selected, assigneeId: Number(assignee) || null });
      setMessage(`${result.changed} case(s) reassigned.`);
      setSelected([]);
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const move = async (caseId: number, stageId: number, note?: string) => {
    try {
      await postJson(`/api/admin/ops/cases/${caseId}`, { action: 'stage', stageId, note });
      setMessage('Stage updated.');
      await load();
    } catch (e) {
      const failure = e as Error & { needsReason?: boolean };
      if (failure.needsReason) {
        const reason = window.prompt(failure.message)?.trim();
        if (reason) await move(caseId, stageId, reason);
      } else {
        setMessage(failure.message);
      }
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-gray-900">{data.manager ? 'Operations Cases' : 'My Cases'}</h1>
        <div className="flex gap-2">
          {data.manager && <Link href="/admin/ops-setup" className={buttonClass}>Operations Setup</Link>}
          <button className={view === 'list' ? primaryClass : buttonClass} onClick={() => setView('list')}>List</button>
          <button className={view === 'kanban' ? primaryClass : buttonClass} onClick={() => setView('kanban')}>Kanban</button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-gray-200 bg-white p-3 text-center">
            <div className="text-2xl font-bold text-gray-900">{value}</div>
            <div className="text-xs text-gray-500">{label}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <input className={`${inputClass} min-w-[220px] flex-1`} placeholder="Search name, contract, agreement or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={inputClass} aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)}>
          <option value="">All stages</option>
          {columns.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select className={inputClass} aria-label="Program" value={program} onChange={(e) => setProgram(e.target.value)}>
          <option value="">All programs</option>
          {programs.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className={inputClass} aria-label="Documents" value={docs} onChange={(e) => setDocs(e.target.value)}>
          <option value="">All documents</option>
          {Object.entries(DOC_STATE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className={inputClass} aria-label="Payment" value={payment} onChange={(e) => setPayment(e.target.value)}>
          <option value="">All payments</option>
          <option value="due">Balance due</option>
          <option value="overdue">Overdue</option>
          <option value="paid">Fully paid</option>
        </select>
        {data.manager && (
          <select className={inputClass} aria-label="Assigned to" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Everyone</option>
            <option value={data.userId}>Assigned to me</option>
            <option value="none">Unassigned</option>
            {data.opsUsers.filter((u) => u.id !== data.userId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
      </div>

      {message && <div className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800" role="status">{message}</div>}

      {data.manager && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 p-2 text-sm">
          <span>{selected.length} selected</span>
          <select className={inputClass} aria-label="Assign to" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Unassigned</option>
            {data.opsUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <button className={primaryClass} onClick={assign}>Assign</button>
          <button className={buttonClass} onClick={() => setSelected([])}>Clear</button>
        </div>
      )}

      {view === 'list' ? (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                {data.manager && (
                  <th className="p-3">
                    <input type="checkbox" aria-label="Select all" checked={rows.length > 0 && rows.every((r) => selected.includes(r.id))}
                      onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />
                  </th>
                )}
                {['Client', 'Program', 'Stage', 'Documents', 'Next instalment', 'Balance', ...(data.manager ? ['Assigned to'] : [])].map((h) => <th key={h} className="p-3">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-t border-gray-100 hover:bg-gray-50">
                  {data.manager && (
                    <td className="p-3">
                      <input type="checkbox" aria-label={`Select ${c.clientName}`} checked={selected.includes(c.id)}
                        onChange={(e) => setSelected((all) => (e.target.checked ? [...all, c.id] : all.filter((id) => id !== c.id)))} />
                    </td>
                  )}
                  <td className="p-3">
                    <Link href={`/admin/ops-cases/${c.id}`} className="font-semibold text-blue-700 hover:underline">{c.clientName || `Lead #${c.leadId}`}</Link>
                    <div className="text-xs text-gray-500">{c.contractNumber || '—'}{c.phone ? ` · ${c.phone}` : ''}</div>
                  </td>
                  <td className="p-3">{c.program || '—'}</td>
                  <td className="p-3"><Chip color={stageOf(c.stageId)?.color || 'gray'}>{stageOf(c.stageId)?.name}</Chip></td>
                  <td className="p-3"><DocChip summary={c.documents} /></td>
                  <td className={`p-3 ${c.nextInstallment?.overdue ? 'font-semibold text-red-700' : ''}`}>
                    {c.nextInstallment ? `${money(c.nextInstallment.amount, c.currency)} · ${day(c.nextInstallment.dueDate)}` : '—'}
                  </td>
                  <td className="p-3">{Number(c.payBalance) > 0 ? money(c.payBalance, c.currency) : 'Paid'}</td>
                  {data.manager && <td className="p-3">{c.assignedName || <span className="text-amber-700">Unassigned</span>}</td>}
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={8} className="p-8 text-center text-gray-500">No cases match.</td></tr>}
            </tbody>
          </table>
          <div className="border-t border-gray-100 p-2 text-xs text-gray-500">Showing {rows.length} of {data.cases.length}</div>
        </div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {columns.map((column) => {
            const cardsInColumn = rows.filter((c) => c.stageId === column.id);
            return (
              <div key={column.id} className="w-60 shrink-0 rounded-xl bg-gray-100 p-2"
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { if (dragging && rows.find((r) => r.id === dragging)?.stageId !== column.id) move(dragging, column.id); setDragging(null); }}>
                <div className="mb-2 flex items-center justify-between px-1 text-xs font-semibold text-gray-600">
                  <span>{column.name}</span><span>{cardsInColumn.length}</span>
                </div>
                <div className="max-h-[60vh] space-y-2 overflow-y-auto">
                  {cardsInColumn.map((c) => (
                    <div key={c.id} draggable onDragStart={() => setDragging(c.id)} className="cursor-grab rounded-lg border border-gray-200 bg-white p-2 text-sm shadow-sm">
                      <Link href={`/admin/ops-cases/${c.id}`} className="font-semibold text-blue-700 hover:underline">{c.clientName}</Link>
                      <div className="mb-1 text-xs text-gray-500">{c.program}</div>
                      <DocChip summary={c.documents} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
