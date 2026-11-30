'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Chip, STAGE_COLORS, buttonClass, inputClass, postJson, primaryClass } from '@/components/operations/opsUi';
import type { Stage } from '@/lib/opsCases';

interface Item { itemKey?: string; label: string; mandatory: number | boolean; accepted: string }
interface Checklist { id?: number; name: string; isDefault: number | boolean; isActive: number | boolean; items: Item[] }
interface Program { id: number; name: string; status: number; checklistId: number | null; opsOwnerId: number | null; cases: number }
interface Data {
  stages: Stage[];
  checklists: Checklist[];
  programs: Program[];
  opsUsers: Array<{ id: number; name: string }>;
  assignmentMode: string;
  opsRoleTypes: string;
  roleTypes: Array<{ type: string; name: string }>;
}

const TABS = ['Program checklists', 'Checklist library', 'Stages', 'Assignment'] as const;
const blankChecklist = (): Checklist => ({ name: '', isDefault: false, isActive: true, items: [{ label: '', mandatory: true, accepted: 'PDF, JPG, PNG' }] });
const blankStage = (sortOrder: number): Stage => ({ id: 0, name: '', sortOrder, color: 'gray', category: 'open', isInitial: 0, autoRule: null, requiresDocuments: 0, isActive: 1 });

export default function OpsSetupPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>('Program checklists');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Checklist | null>(null);
  const [stageDraft, setStageDraft] = useState<Stage | null>(null);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [bulkChecklist, setBulkChecklist] = useState('');
  const [mode, setMode] = useState('auto');
  const [roleTypes, setRoleTypes] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/ops/setup');
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Failed to load the setup');
      setData(result);
      setMode(result.assignmentMode);
      setRoleTypes(String(result.opsRoleTypes).split(',').filter(Boolean));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the setup');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMessage('');
    try {
      const result = await postJson('/api/admin/ops/setup', body);
      setMessage(result.cases !== undefined ? `${done} ${result.cases} case(s).` : done);
      await load();
      return true;
    } catch (e) {
      setMessage((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="p-6 text-red-700">{error}</div>;
  if (!data) return <div className="p-6 text-gray-500">Loading setup…</div>;

  const activeLists = data.checklists.filter((c) => c.isActive);
  const defaultList = data.checklists.find((c) => c.isDefault);
  const programs = data.programs.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const setItem = (index: number, patch: Partial<Item>) =>
    setEditing((list) => list && { ...list, items: list.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  const moveItem = (index: number, step: number) =>
    setEditing((list) => {
      if (!list || index + step < 0 || index + step >= list.items.length) return list;
      const items = [...list.items];
      [items[index], items[index + step]] = [items[index + step], items[index]];
      return { ...list, items };
    });

  return (
    <div className="space-y-4 p-4 md:p-6">
      <Link href="/admin/ops-cases" className="text-sm text-blue-700 hover:underline">← Cases</Link>
      <h1 className="text-2xl font-bold text-gray-900">Operations Setup</h1>
      <div className="flex flex-wrap gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t} onClick={() => { setTab(t); setMessage(''); }} className={`px-3 py-2 text-sm font-medium ${tab === t ? 'border-b-2 border-blue-600 text-blue-700' : 'text-gray-500'}`}>{t}</button>
        ))}
      </div>
      {message && <div className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800" role="status">{message}</div>}

      {tab === 'Program checklists' && (
        <div className="space-y-3">
          <p className="text-sm text-gray-600">Choose which document checklist each program uses. Programs without one use “{defaultList?.name}”. New cases pick this up automatically; use “Apply to existing cases” for clients already in process.</p>
          <input className={`${inputClass} w-full`} placeholder="Search programs" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 p-2 text-sm">
            <span>{picked.length} selected</span>
            <select className={inputClass} aria-label="Checklist for selected programs" value={bulkChecklist} onChange={(e) => setBulkChecklist(e.target.value)}>
              <option value="">Default checklist</option>
              {activeLists.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className={primaryClass} disabled={busy || !picked.length} onClick={() => save({ action: 'save_programs', serviceIds: picked, checklistId: Number(bulkChecklist) || null }, 'Checklist assigned.')}>Assign to selected</button>
            <button className={buttonClass} disabled={busy || !picked.length} onClick={() => save({ action: 'apply_to_cases', serviceIds: picked }, 'Checklist applied to')}>Apply to existing cases</button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="p-3"><input type="checkbox" aria-label="Select all programs" checked={programs.length > 0 && programs.every((p) => picked.includes(p.id))} onChange={(e) => setPicked(e.target.checked ? programs.map((p) => p.id) : [])} /></th>
                  <th className="p-3">Program</th><th className="p-3">Cases</th><th className="p-3">Checklist</th><th className="p-3">Default case owner</th>
                </tr>
              </thead>
              <tbody>
                {programs.map((p) => (
                  <tr key={p.id} className="border-t border-gray-100">
                    <td className="p-3"><input type="checkbox" aria-label={`Select ${p.name}`} checked={picked.includes(p.id)} onChange={(e) => setPicked((all) => (e.target.checked ? [...all, p.id] : all.filter((x) => x !== p.id)))} /></td>
                    <td className="p-3">{p.name}{p.status !== 1 && <span className="ml-2 text-xs text-gray-400">inactive</span>}</td>
                    <td className="p-3">{Number(p.cases)}</td>
                    <td className="p-3">
                      <select className={inputClass} aria-label={`Checklist for ${p.name}`} value={p.checklistId || ''} disabled={busy}
                        onChange={(e) => save({ action: 'save_programs', serviceIds: [p.id], checklistId: Number(e.target.value) || null }, `Checklist saved for ${p.name}.`)}>
                        <option value="">Default ({defaultList?.name})</option>
                        {activeLists.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </td>
                    <td className="p-3">
                      <select className={inputClass} aria-label={`Owner for ${p.name}`} value={p.opsOwnerId || ''} disabled={busy}
                        onChange={(e) => save({ action: 'save_programs', serviceIds: [p.id], opsOwnerId: Number(e.target.value) || null }, `Owner saved for ${p.name}.`)}>
                        <option value="">—</option>
                        {data.opsUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'Checklist library' && (editing ? (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            <input className={`${inputClass} min-w-[240px] flex-1`} placeholder="Checklist name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <label className="text-sm"><input type="checkbox" checked={Boolean(editing.isDefault)} onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })} /> Default</label>
            <label className="text-sm"><input type="checkbox" checked={Boolean(editing.isActive)} onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })} /> Active</label>
          </div>
          {editing.items.map((item, index) => (
            <div key={index} className="flex flex-wrap items-center gap-2">
              <input className={`${inputClass} min-w-[220px] flex-1`} placeholder="Document name" value={item.label} onChange={(e) => setItem(index, { label: e.target.value })} />
              <input className={`${inputClass} w-40`} placeholder="Accepted formats" value={item.accepted} onChange={(e) => setItem(index, { accepted: e.target.value })} />
              <label className="text-sm"><input type="checkbox" checked={Boolean(item.mandatory)} onChange={(e) => setItem(index, { mandatory: e.target.checked })} /> Mandatory</label>
              <button className={buttonClass} aria-label="Move up" onClick={() => moveItem(index, -1)}>↑</button>
              <button className={buttonClass} aria-label="Move down" onClick={() => moveItem(index, 1)}>↓</button>
              <button className={buttonClass} onClick={() => setEditing({ ...editing, items: editing.items.filter((_, i) => i !== index) })}>Remove</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button className={buttonClass} onClick={() => setEditing({ ...editing, items: [...editing.items, { label: '', mandatory: true, accepted: 'PDF, JPG, PNG' }] })}>Add document</button>
            <button className={primaryClass} disabled={busy} onClick={async () => { if (await save({ action: 'save_checklist', checklist: editing }, 'Checklist saved.')) setEditing(null); }}>Save checklist</button>
            <button className={buttonClass} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <button className={primaryClass} onClick={() => setEditing(blankChecklist())}>New checklist</button>
          {data.checklists.map((c) => (
            <div key={c.id} className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-gray-900">{c.name} {Boolean(c.isDefault) && <Chip color="blue">Default</Chip>} {!c.isActive && <Chip color="gray">Inactive</Chip>}</div>
                <div className="flex gap-2">
                  <button className={buttonClass} onClick={() => setEditing({ ...c, items: c.items.map((i) => ({ ...i })) })}>Edit</button>
                  <button className={buttonClass} onClick={() => setEditing({ ...c, id: undefined, isDefault: false, name: `${c.name} (copy)`, items: c.items.map((i) => ({ ...i })) })}>Duplicate</button>
                </div>
              </div>
              <ul className="mt-2 list-inside list-disc text-sm text-gray-600">
                {c.items.map((i) => <li key={i.itemKey}>{i.label}{Number(i.mandatory) ? '' : ' (optional)'}</li>)}
              </ul>
            </div>
          ))}
        </div>
      ))}

      {tab === 'Stages' && (
        <div className="space-y-3">
          <button className={primaryClass} onClick={() => setStageDraft(blankStage(Math.max(0, ...data.stages.map((s) => s.sortOrder)) + 10))}>New stage</button>
          {stageDraft && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm">
              <input className={inputClass} placeholder="Stage name" value={stageDraft.name} onChange={(e) => setStageDraft({ ...stageDraft, name: e.target.value })} />
              <label>Order <input type="number" className={`${inputClass} w-20`} value={stageDraft.sortOrder} onChange={(e) => setStageDraft({ ...stageDraft, sortOrder: Number(e.target.value) })} /></label>
              <select className={inputClass} aria-label="Colour" value={stageDraft.color} onChange={(e) => setStageDraft({ ...stageDraft, color: e.target.value })}>
                {Object.keys(STAGE_COLORS).map((color) => <option key={color} value={color}>{color}</option>)}
              </select>
              <select className={inputClass} aria-label="Type" value={stageDraft.category} onChange={(e) => setStageDraft({ ...stageDraft, category: e.target.value as Stage['category'] })}>
                <option value="open">In progress</option><option value="submitted">Submitted</option><option value="outcome">Outcome</option>
              </select>
              <select className={inputClass} aria-label="Move here automatically" value={stageDraft.autoRule || ''} onChange={(e) => setStageDraft({ ...stageDraft, autoRule: (e.target.value || null) as Stage['autoRule'] })}>
                <option value="">Moved by hand</option>
                <option value="docs_partial">Automatic: some documents received</option>
                <option value="docs_complete">Automatic: all documents accepted</option>
                {stageDraft.autoRule === 'docs_pending' && <option value="docs_pending">Documents pending</option>}
              </select>
              <label><input type="checkbox" checked={Boolean(stageDraft.requiresDocuments)} onChange={(e) => setStageDraft({ ...stageDraft, requiresDocuments: e.target.checked ? 1 : 0 })} /> Needs all documents accepted</label>
              <label><input type="checkbox" checked={Boolean(stageDraft.isInitial)} onChange={(e) => setStageDraft({ ...stageDraft, isInitial: e.target.checked ? 1 : 0 })} /> New cases start here</label>
              <label><input type="checkbox" checked={Boolean(stageDraft.isActive)} onChange={(e) => setStageDraft({ ...stageDraft, isActive: e.target.checked ? 1 : 0 })} /> Active</label>
              <button className={primaryClass} disabled={busy} onClick={async () => { if (await save({ action: 'save_stage', stage: stageDraft }, 'Stage saved.')) setStageDraft(null); }}>Save</button>
              <button className={buttonClass} onClick={() => setStageDraft(null)}>Cancel</button>
            </div>
          )}
          <div className="rounded-xl border border-gray-200 bg-white">
            {data.stages.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-8 text-gray-400">{s.sortOrder}</span><Chip color={s.color}>{s.name}</Chip>
                  {Boolean(s.isInitial) && <span className="text-xs text-gray-500">start</span>}
                  {(s.autoRule === 'docs_partial' || s.autoRule === 'docs_complete') && <span className="text-xs text-gray-500">automatic</span>}
                  {Boolean(s.requiresDocuments) && <span className="text-xs text-gray-500">needs documents</span>}
                  {!s.isActive && <span className="text-xs text-red-600">inactive</span>}
                </div>
                <button className={buttonClass} onClick={() => setStageDraft({ ...s })}>Edit</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'Assignment' && (
        <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 text-sm">
          <div className="space-y-2">
            <div className="font-semibold">How new cases are assigned</div>
            {[['auto', 'Automatic — one operations user gets everything; with several, they take turns'],
              ['by_program', 'By program — use the default case owner set on each program, otherwise take turns'],
              ['manual', 'Manual — new cases stay unassigned until a manager assigns them']].map(([value, label]) => (
              <label key={value} className="block"><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} /> {label}</label>
            ))}
          </div>
          <div className="space-y-1">
            <div className="font-semibold">Roles that handle cases</div>
            {data.roleTypes.map((r) => (
              <label key={r.type + r.name} className="mr-4 inline-block">
                <input type="checkbox" checked={roleTypes.includes(r.type)} onChange={(e) => setRoleTypes((all) => (e.target.checked ? [...new Set([...all, r.type])] : all.filter((x) => x !== r.type)))} /> {r.name}
              </label>
            ))}
          </div>
          <div>Current operations users: <strong>{data.opsUsers.map((u) => u.name).join(', ') || 'none'}</strong></div>
          <button className={primaryClass} disabled={busy} onClick={() => save({ action: 'save_settings', assignmentMode: mode, opsRoleTypes: roleTypes.join(',') }, 'Assignment rule saved.')}>Save</button>
          <p className="text-gray-500">Changing the rule affects new cases only. Reassign existing cases from the case list.</p>
        </div>
      )}
    </div>
  );
}
