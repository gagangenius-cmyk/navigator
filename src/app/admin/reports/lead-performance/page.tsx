'use client';

import ReportLoadError from '@/components/reports/ReportLoadError';
import { periodText, useSalesPeriods } from '@/hooks/useSalesPeriods';
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useSortableData } from '@/components/ui/sortable-th';
import { RecordCard, RecordList, SortButtonRow } from '@/components/shared/ResponsiveRecordList';
import { Trophy } from 'lucide-react';

type PerformanceRow = {
  counselorId: number;
  name: string;
  totalLeads: number;
  convertedLeads: number;
  conversionRate: number;
  totalRevenue: number;
  contractValue: number;
  rank: number;
};

const emptySummary = { totalActivities: 0, totalCounselors: 0, totalRevenue: 0, totalConverted: 0, totalContractValue: 0, totalPending: 0, avgConversionRate: 0 };

export default function LeadPerformanceReportPage() {
  const { currencyCode } = useAuth();
  const formatCurrency = (value: number) => {
    try {
      return new Intl.NumberFormat('en-AE', { style: 'currency', currency: currencyCode, maximumFractionDigits: 0 }).format(value || 0);
    } catch {
      return `${currencyCode} ${Number(value || 0).toLocaleString()}`;
    }
  };
  const [rows, setRows] = useState<PerformanceRow[]>([]);
  const [summary, setSummary] = useState(emptySummary);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const sales = useSalesPeriods();
  // null until the sales periods arrive, which sets the current one.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    if (range) return;
    const current = sales.data?.periods.find((p) => p.key === sales.data?.currentKey);
    if (current) setRange({ from: current.startDate, to: current.endDate });
    else if (sales.failed) { setError('Sales periods could not be loaded. Choose the dates yourself.'); setLoading(false); }
  }, [sales.data, sales.failed, range]);

  useEffect(() => {
    if (!range?.from || !range.to || range.to < range.from) return;
    let stale = false;
    const load = async () => {
      try {
        setLoading(true);
        setError('');
        const response = await fetch(`/api/reports/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            config: {
              name: 'Lead Performance',
              period: 'custom',
              startDate: range.from,
              endDate: range.to,
              collectedInPeriod: true,
              counselors: [],
              includeCharts: false,
              includeDetails: true,
              includeTrends: true,
              format: 'json',
              sections: { summary: true, performance: true, activities: false, revenue: false, issues: false, trends: false, recommendations: false }
            }
          })
        });
        if (!response.ok) throw new Error(`Server returned ${response.status}`);
        const data = await response.json();
        // A slower answer for earlier dates must not overwrite the current ones.
        if (stale) return;
        setRows(data.data?.performance || []);
        setSummary(data.data?.summary || emptySummary);
      } catch (err) {
        if (!stale) setError(err instanceof Error ? err.message : 'Request failed');
      } finally {
        if (!stale) setLoading(false);
      }
    };
    load();
    return () => { stale = true; };
  }, [range]);

  const { sorted: sortedRows, sortKey: rowSortKey, sortDirection: rowSortDirection, toggleSort: toggleRowSort } = useSortableData(
    rows,
    {
      rank: (row) => row.rank,
      counselor: (row) => row.name,
      leads: (row) => row.totalLeads,
      converted: (row) => row.convertedLeads,
      conversion: (row) => row.conversionRate,
      revenue: (row) => row.totalRevenue,
      contract: (row) => row.contractValue,
    },
  );

  const pastPeriods = (sales.data?.periods || []).filter((p) => p.key <= (sales.data?.currentKey || '')).reverse();
  const selectedKey = pastPeriods.find((p) => p.startDate === range?.from && p.endDate === range?.to)?.key || '';
  const field = 'rounded-lg border border-gray-300 p-2 text-sm focus:ring-2 focus:ring-blue-500';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Lead Performance</h1>
        <p className="mt-1 text-gray-600">Leads and Converted: leads received between the dates (converted = signed or paid). Collected: verified money received between the dates, incl. VAT.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 shadow">
        <label className="text-sm font-medium text-gray-700">Sales period
          <select
            value={selectedKey}
            onChange={(e) => {
              const period = pastPeriods.find((p) => p.key === e.target.value);
              if (period) setRange({ from: period.startDate, to: period.endDate });
            }}
            className={`${field} mt-1 block`}
          >
            {!selectedKey && <option value="">Custom dates</option>}
            {pastPeriods.map((p) => <option key={p.key} value={p.key}>{periodText(p)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">From
          <input type="date" value={range?.from || ''} onChange={(e) => setRange({ from: e.target.value, to: range?.to || e.target.value })} className={`${field} mt-1 block`} />
        </label>
        <label className="text-sm font-medium text-gray-700">To
          <input type="date" value={range?.to || ''} min={range?.from} onChange={(e) => setRange({ from: range?.from || e.target.value, to: e.target.value })} className={`${field} mt-1 block`} />
        </label>
        {summary.totalPending > 0 && <p className="text-sm text-amber-700">{formatCurrency(summary.totalPending)} more is awaiting accounts verification</p>}
        {loading && <p className="text-sm text-gray-500">Loading...</p>}
      </div>
      {error && <ReportLoadError message={error} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Leads" value={summary.totalActivities} />
        <Stat label="Counselors" value={summary.totalCounselors} />
        <Stat label="Converted" value={summary.totalConverted} />
        <Stat label="Collected" value={formatCurrency(summary.totalRevenue)} />
        <Stat label="Contract value" value={formatCurrency(summary.totalContractValue)} />
        <Stat label="Conversion rate" value={`${Number(summary.avgConversionRate || 0).toFixed(1)}%`} />
      </div>
      <div className="rounded-lg bg-white p-3 shadow">
        <SortButtonRow
          options={[
            ['rank', 'Rank'],
            ['counselor', 'Counselor'],
            ['leads', 'Leads'],
            ['converted', 'Converted'],
            ['conversion', 'Conversion'],
            ['revenue', 'Collected'],
            ['contract', 'Contract value'],
          ] as const}
          activeKey={rowSortKey}
          direction={rowSortDirection}
          onSort={toggleRowSort}
        />
        <RecordList
          isEmpty={sortedRows.length === 0}
          emptyIcon={Trophy}
          emptyTitle="No performance data found"
        >
          {sortedRows.map((row) => (
            <RecordCard
              key={row.counselorId}
              avatar={<Trophy className="h-4 w-4" />}
              avatarColorClass="from-blue-600 to-cyan-400"
              title={<span className="min-w-0 break-words text-base font-bold text-gray-950">{row.name}</span>}
              titleBadges={<span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">Rank #{row.rank}</span>}
              stats={[
                { label: 'Leads', value: row.totalLeads },
                { label: 'Converted', value: row.convertedLeads },
                { label: 'Conversion', value: `${Number(row.conversionRate || 0).toFixed(1)}%` },
                { label: 'Collected', value: formatCurrency(row.totalRevenue) },
                { label: 'Contract value', value: formatCurrency(row.contractValue) },
              ]}
            />
          ))}
        </RecordList>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-lg bg-white p-5 shadow"><p className="text-sm text-gray-500">{label}</p><p className="mt-2 text-2xl font-bold text-gray-900">{value}</p></div>;
}
