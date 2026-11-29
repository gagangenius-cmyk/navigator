import { dubaiToday } from '@/lib/dubaiDate';
import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { sequelize } from '@/lib/sequelize';
import { requireAuth, isAuthError } from '@/lib/apiAuth';
import { isBranchManagerOrCeo, isCeo, isCeoOrDirectorOfSales } from '@/lib/roleChecks';
import { isConvertedLead } from '@/lib/leadConversion';
import { listCollections } from '@/lib/collections';

interface ReportRequest {
  config: {
    name: string;
    description: string;
    period: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'custom';
    startDate: string;
    endDate: string;
    counselors: number[];
    /** Collected = money received between the dates (any lead), not money from the leads received then. */
    collectedInPeriod?: boolean;
    includeCharts: boolean;
    includeDetails: boolean;
    includeTrends: boolean;
    format: 'csv' | 'json';
    sections: {
      summary: boolean;
      performance: boolean;
      activities: boolean;
      revenue: boolean;
      issues: boolean;
      trends: boolean;
      recommendations: boolean;
    };
  };
}

interface ReportData {
  summary: {
    totalActivities: number;
    totalCounselors: number;
    totalRevenue: number;
    totalConverted: number;
    totalContractValue: number;
    totalPending: number;
    avgConversionRate: number;
    avgResponseTime: number;
    period: string;
    generatedAt: string;
  };
  performance: Array<{
    counselorId: number;
    name: string;
    role: string;
    totalLeads: number;
    convertedLeads: number;
    conversionRate: number;
    avgResponseTime: number;
    avgProcessingTime: number;
    satisfactionScore: number;
    workloadUtilization: number;
    completedTasks: number;
    failedTasks: number;
    totalRevenue: number;
    contractValue: number;
    efficiency: number;
    rank: number;
  }>;
  activities: Array<{
    date: string;
    counselorId: number;
    counselorName: string;
    action: string;
    details: string;
    outcome: string;
    duration: number;
    priority: string;
    category: string;
  }>;
  revenue: Array<{
    date: string;
    counselorId: number;
    counselorName: string;
    amount: number;
    source: string;
    type: string;
  }>;
  trends: {
    daily: Array<{ date: string; activities: number; conversions: number; revenue: number }>;
    weekly: Array<{ week: string; activities: number; conversions: number; revenue: number }>;
    monthly: Array<{ month: string; activities: number; conversions: number; revenue: number }>;
  };
  issues: Array<{
    type: string;
    counselor: string;
    description: string;
    severity: string;
    count: number;
    impact: string;
  }>;
  recommendations: Array<{
    category: string;
    title: string;
    description: string;
    priority: string;
    impact: string;
    actionItems: string[];
  }>;
}

const generateLiveReportData = async (request: ReportRequest, auth: any): Promise<ReportData> => {
  const startDate = request.config.startDate || dubaiToday(-30);
  const endDate = request.config.endDate || dubaiToday();
  let counselorIds = request.config.counselors || [];
  const replacements: any[] = [startDate, endDate];

  // CEO can report on any/all counselors; Branch Manager is clamped to their
  // own branch (via a separate SQL condition, since they may not know every
  // counselor's id to pass); everyone else can only ever pull their own
  // report, regardless of what config.counselors requested.
  let branchClause = '';
  if (!isCeoOrDirectorOfSales(auth)) {
    if (isBranchManagerOrCeo(auth)) {
      branchClause = ' AND l.branch = ?';
      replacements.push(Number(auth.branch || 0));
    } else {
      counselorIds = [Number(auth.id)];
    }
  }

  const counselorFilter = counselorIds.length
    ? ` AND l.assignTo IN (${counselorIds.map(() => '?').join(',')})`
    : '';

  const counselorReplacements = [...replacements, ...counselorIds];

  const leads = await sequelize.query<any>(`
    SELECT
      l.id, l.fname, l.lname, l.email, l.phone, l.status, l.opportunity_status,
      l.priority, l.service_interest, l.market_source, l.regdate, l.created,
      l.assignTo,
      e.name as counselorName, e.role as counselorRole
    FROM crm_forum_leads l
    LEFT JOIN crm_employee e ON l.assignTo = e.id
    WHERE DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) BETWEEN ? AND ?
    ${branchClause}
    ${counselorFilter}
    ORDER BY COALESCE(l.created, l.regdate) DESC
  `, {
    replacements: counselorReplacements,
    type: QueryTypes.SELECT
  });

  // Money comes from crm_contract_ledger (one row per real contract, or one
  // synthetic legacy row per lead with none). Revenue is what the client has
  // actually paid (paidYet); the agreed fee (payTotal) is only a quote until
  // then, so it is reported separately and only for converted leads.
  if (leads.length) {
    const leadMoneyRows = await sequelize.query<{ leadId: number; payTotal: number; paidYet: number }>(
      `SELECT leadId, SUM(payTotal) AS payTotal, SUM(paidYet) AS paidYet FROM crm_contract_ledger WHERE leadId IN (?) GROUP BY leadId`,
      { replacements: [leads.map((l: any) => l.id)], type: QueryTypes.SELECT }
    );
    const moneyByLead = new Map(leadMoneyRows.map((r) => [r.leadId, r]));
    for (const lead of leads) {
      const money = moneyByLead.get(lead.id);
      lead.contractValue = Number(money?.payTotal || 0);
      lead.collected = Number(money?.paidYet || 0);
    }
  }

  const employees = await sequelize.query<any>(`
    SELECT DISTINCT
      COALESCE(l.assignTo, 0) as counselorId,
      COALESCE(e.name, 'Unassigned') as name,
      COALESCE(CAST(e.role AS CHAR), 'Counselor') as role
    FROM crm_forum_leads l
    LEFT JOIN crm_employee e ON l.assignTo = e.id
    WHERE DATE(COALESCE(DATE_ADD(l.created, INTERVAL 4 HOUR), l.regdate)) BETWEEN ? AND ?
    ${branchClause}
    ${counselorFilter}
  `, {
    replacements: counselorReplacements,
    type: QueryTypes.SELECT
  });

  const isConverted = (lead: any) => isConvertedLead(lead.status, lead.opportunity_status, lead.collected);
  const sumCollected = (list: any[]) => list.reduce((sum: number, lead: any) => sum + Number(lead.collected || 0), 0);
  const sumContractValue = (list: any[]) => list.filter(isConverted).reduce((sum: number, lead: any) => sum + Number(lead.contractValue || 0), 0);

  // For a sales period, "collected" is the money received between the dates, whenever
  // the lead arrived - the same figure targets use. Scope matches the lead query.
  let collectedByEmployee: Map<number, number> | null = null;
  let pendingTotal = 0;
  if (request.config.collectedInPeriod) {
    const branchOnly = branchClause ? Number(auth.branch || 0) : null;
    const payments = (await listCollections(startDate, endDate)).filter((p) =>
      (branchOnly === null || Number(p.branchId) === branchOnly)
      && (!counselorIds.length || counselorIds.includes(Number(p.employeeId))));
    collectedByEmployee = new Map();
    for (const payment of payments) {
      const id = Number(payment.employeeId || 0);
      if (!payment.verified) { pendingTotal += payment.amount; continue; }
      collectedByEmployee.set(id, (collectedByEmployee.get(id) || 0) + payment.amount);
    }
    // Someone can collect money in a period without receiving a new lead in it.
    const missing = [...collectedByEmployee.keys()].filter((id) => !employees.some((e: any) => Number(e.counselorId) === id));
    if (missing.length) {
      const extra = await sequelize.query<any>(
        'SELECT id AS counselorId, name, CAST(role AS CHAR) AS role FROM crm_employee WHERE id IN (:missing)',
        { replacements: { missing }, type: QueryTypes.SELECT },
      );
      employees.push(...extra);
      for (const id of missing.filter((m) => !extra.some((e: any) => Number(e.counselorId) === m))) {
        employees.push({ counselorId: id, name: 'Unassigned', role: 'Counselor' });
      }
    }
  }

  const performance = employees.map((employee: any) => {
    const employeeLeads = leads.filter((lead: any) => Number(lead.assignTo || 0) === Number(employee.counselorId));
    const convertedLeads = employeeLeads.filter(isConverted).length;
    const totalRevenue = collectedByEmployee
      ? collectedByEmployee.get(Number(employee.counselorId)) || 0
      : sumCollected(employeeLeads);
    const totalLeads = employeeLeads.length;
    const conversionRate = totalLeads > 0 ? (convertedLeads / totalLeads) * 100 : 0;

    return {
      counselorId: Number(employee.counselorId),
      name: employee.name,
      role: employee.role,
      totalLeads,
      convertedLeads,
      conversionRate,
      avgResponseTime: 0,
      avgProcessingTime: 0,
      satisfactionScore: 0,
      workloadUtilization: totalLeads,
      completedTasks: convertedLeads,
      failedTasks: totalLeads - convertedLeads,
      totalRevenue,
      contractValue: sumContractValue(employeeLeads),
      efficiency: conversionRate,
      rank: 0
    };
  }).sort((a: any, b: any) => b.conversionRate - a.conversionRate || b.totalRevenue - a.totalRevenue)
    .map((item: any, index: number) => ({ ...item, rank: index + 1 }));

  const activities = leads.slice(0, 200).map((lead: any) => ({
    date: new Date(lead.created || lead.regdate).toLocaleDateString('en-US', { timeZone: 'Asia/Dubai' }),
    counselorId: Number(lead.assignTo || 0),
    counselorName: lead.counselorName || 'Unassigned',
    action: isConverted(lead) ? 'lead_converted' : 'lead_updated',
    details: `${lead.fname || ''} ${lead.lname || ''} - ${lead.service_interest || 'Lead'}`.trim(),
    outcome: isConverted(lead) ? 'success' : 'pending',
    duration: 0,
    priority: lead.priority || 'medium',
    category: isConverted(lead) ? 'conversion' : 'lead'
  }));

  const revenue = leads.filter((lead: any) => Number(lead.collected || 0) > 0).map((lead: any) => ({
    date: new Date(lead.created || lead.regdate).toLocaleDateString('en-US', { timeZone: 'Asia/Dubai' }),
    counselorId: Number(lead.assignTo || 0),
    counselorName: lead.counselorName || 'Unassigned',
    amount: Number(lead.collected || 0),
    source: lead.market_source || 'Unknown',
    type: lead.service_interest || 'Lead'
  }));

  const dailyMap: Record<string, { date: string; activities: number; conversions: number; revenue: number }> = {};
  leads.forEach((lead: any) => {
    const date = new Date(lead.created || lead.regdate).toISOString().split('T')[0];
    if (!dailyMap[date]) dailyMap[date] = { date, activities: 0, conversions: 0, revenue: 0 };
    dailyMap[date].activities += 1;
    dailyMap[date].conversions += isConverted(lead) ? 1 : 0;
    dailyMap[date].revenue += Number(lead.collected || 0);
  });

  const monthlyMap: Record<string, { month: string; activities: number; conversions: number; revenue: number }> = {};
  Object.values(dailyMap).forEach(day => {
    const month = new Date(day.date).toLocaleString('en-US', { month: 'short', year: '2-digit' });
    if (!monthlyMap[month]) monthlyMap[month] = { month, activities: 0, conversions: 0, revenue: 0 };
    monthlyMap[month].activities += day.activities;
    monthlyMap[month].conversions += day.conversions;
    monthlyMap[month].revenue += day.revenue;
  });

  const totalLeads = leads.length;
  const totalConverted = leads.filter(isConverted).length;
  const totalRevenue = collectedByEmployee
    ? [...collectedByEmployee.values()].reduce((sum, value) => sum + value, 0)
    : sumCollected(leads);

  return {
    summary: {
      totalActivities: totalLeads,
      totalCounselors: employees.length,
      totalRevenue,
      totalConverted,
      totalContractValue: sumContractValue(leads),
      totalPending: pendingTotal,
      avgConversionRate: totalLeads > 0 ? (totalConverted / totalLeads) * 100 : 0,
      avgResponseTime: 0,
      period: `${new Date(startDate).toLocaleDateString()} - ${new Date(endDate).toLocaleDateString()}`,
      generatedAt: new Date().toISOString()
    },
    performance,
    activities,
    revenue,
    trends: {
      daily: Object.values(dailyMap),
      weekly: [],
      monthly: Object.values(monthlyMap)
    },
    issues: performance
      .filter((item: any) => item.totalLeads > 0 && item.conversionRate < 25)
      .map((item: any) => ({
        type: 'Performance',
        counselor: item.name,
        description: 'Low lead conversion rate from live lead data',
        severity: 'Medium',
        count: item.totalLeads - item.convertedLeads,
        impact: 'Review follow-up and qualification process'
      })),
    recommendations: [
      {
        category: 'Leads',
        title: 'Review Lead Follow Up',
        description: 'Use live lead status and conversion data to prioritize pending leads.',
        priority: 'High',
        impact: 'Improves conversion visibility and operations handoff',
        actionItems: ['Review pending leads', 'Follow up inactive leads', 'Move won clients into operations modules']
      }
    ]
  };
};

const generateCSVReport = (data: ReportData): string => {
  const headers = ['Date', 'Counselor', 'Action', 'Details', 'Outcome', 'Duration (s)', 'Priority', 'Category'];
  const rows = data.activities.map(activity => [
    activity.date,
    activity.counselorName,
    activity.action,
    activity.details,
    activity.outcome,
    (activity.duration / 1000).toFixed(2),
    activity.priority,
    activity.category
  ]);

  return [headers.join(','), ...rows.map(row => row.map(cell => `"${cell}"`).join(','))].join('\n');
};

export async function POST(request: NextRequest) {
  const auth = requireAuth(request, ['reports.view']);
  if (isAuthError(auth)) return auth;

  try {
    const body: ReportRequest = await request.json();
    
    // Validate request
    if (!body.config) {
      return NextResponse.json(
        { error: 'Report configuration is required' },
        { status: 400 }
      );
    }

    // Generate report data from live lead records
    const reportData = await generateLiveReportData(body, auth);
    
    // Generate report based on format
    let content = '';
    let contentType = 'application/json';
    let filename = '';

    // 'excel' and 'pdf' used to be offered here but both just returned
    // JSON.stringify() text mislabeled with an .xlsx/.pdf filename and a
    // spreadsheet/PDF content-type - Excel/Acrobat would refuse to open the
    // resulting "export" or show a format-mismatch warning. Removed rather
    // than left broken; CSV and JSON are the two formats that actually work.
    switch (body.config.format) {
      case 'csv':
        content = generateCSVReport(reportData);
        contentType = 'text/csv';
        filename = `${body.config.name.replace(/\s+/g, '-').toLowerCase()}-${dubaiToday()}.csv`;
        break;
      case 'json':
      default:
        content = JSON.stringify({
          config: body.config,
          data: reportData,
          generatedAt: new Date().toISOString()
        }, null, 2);
        contentType = 'application/json';
        filename = `${body.config.name.replace(/\s+/g, '-').toLowerCase()}-${dubaiToday()}.json`;
        break;
    }

    // Create response
    const response = new NextResponse(content);
    response.headers.set('Content-Type', contentType);
    response.headers.set('Content-Disposition', `attachment; filename="${filename}"`);
    
    return response;
  } catch (error: any) {
    console.error('Error generating report:', error);
    return NextResponse.json(
      { error: 'Failed to generate report', details: error.message },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const auth = requireAuth(request, ['reports.view']);
  if (isAuthError(auth)) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');

    switch (action) {
      case 'templates':
        // Return available report templates
        const templates = [
          {
            id: 'weekly-performance',
            name: 'Weekly Performance Report',
            description: 'Comprehensive weekly performance analysis',
            period: 'weekly',
            sections: {
              summary: true,
              performance: true,
              activities: true,
              revenue: true,
              issues: true,
              trends: true,
              recommendations: true
            }
          },
          {
            id: 'monthly-performance',
            name: 'Monthly Performance Report',
            description: 'Detailed monthly performance analysis',
            period: 'monthly',
            sections: {
              summary: true,
              performance: true,
              activities: false,
              revenue: true,
              issues: true,
              trends: true,
              recommendations: true
            }
          },
          {
            id: 'quarterly-summary',
            name: 'Quarterly Summary Report',
            description: 'Executive quarterly summary',
            period: 'quarterly',
            sections: {
              summary: true,
              performance: true,
              activities: false,
              revenue: true,
              issues: true,
              trends: true,
              recommendations: true
            }
          }
        ];
        
        return NextResponse.json({ templates });
      
      case 'preview':
        // Generate preview data from live leads
        const previewData = await generateLiveReportData({
          config: {
            // (auth-derived scoping applied inside generateLiveReportData)
            name: 'Preview Report',
            description: 'Preview report',
            period: 'weekly',
            startDate: dubaiToday(-7),
            endDate: dubaiToday(),
            counselors: [],
            includeCharts: true,
            includeDetails: true,
            includeTrends: true,
            format: 'json',
            sections: {
              summary: true,
              performance: true,
              activities: true,
              revenue: true,
              issues: true,
              trends: true,
              recommendations: true
            }
          }
        }, auth);

        return NextResponse.json({ data: previewData });
      
      default:
        return NextResponse.json({
          message: 'Available actions: templates, preview',
          description: 'Use ?action=templates or ?action=preview'
        });
    }
  } catch (error: any) {
    console.error('Error in reports API:', error);
    return NextResponse.json(
      { error: 'Internal server error', details: error.message },
      { status: 500 }
    );
  }
}
