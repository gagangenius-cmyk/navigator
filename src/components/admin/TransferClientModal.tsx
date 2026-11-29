'use client';

import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';

interface Props {
  leadId: number;
  clientName: string;
  currentCounselorId: number | null;
  onClose: () => void;
  onTransferred: () => void;
}

/** Hands a client to another counselor (any branch) through the same lead update used by Lead Management. */
export default function TransferClientModal({ leadId, clientName, currentCounselorId, onClose, onTransferred }: Props) {
  const [employees, setEmployees] = useState<Array<{ id: number; name: string }>>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/employees/active')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load employees');
        setEmployees(await res.json());
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const transfer = async (employee: { id: number; name: string }) => {
    if (!confirm(`Transfer ${clientName} to ${employee.name}?`)) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/leads/${leadId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignTo: employee.id, Counsilor: employee.id }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Failed to transfer client');
      window.toast.success(`${clientName} transferred to ${employee.name}`);
      onTransferred();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to transfer client');
    } finally {
      setSaving(false);
    }
  };

  const visible = employees.filter((e) => e.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Transfer Client</h2>
            <p className="text-sm text-gray-500">{clientName}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b px-6 py-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search counselors..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-4 text-sm focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-2">
          {loading ? (
            <div className="py-8 text-center text-gray-500">Loading employees...</div>
          ) : visible.length === 0 ? (
            <div className="py-8 text-center text-gray-500">No employees found</div>
          ) : (
            visible.map((employee) => (
              <button
                key={employee.id}
                onClick={() => transfer(employee)}
                disabled={saving || employee.id === currentCounselorId}
                className="mb-1 flex w-full items-center justify-between rounded-lg border border-transparent px-4 py-3 text-left hover:border-blue-200 hover:bg-blue-50 disabled:opacity-50"
              >
                <span className="text-sm font-medium text-gray-900">{employee.name}</span>
                <span className="text-xs font-medium text-blue-600">{employee.id === currentCounselorId ? 'Current' : 'Transfer'}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
