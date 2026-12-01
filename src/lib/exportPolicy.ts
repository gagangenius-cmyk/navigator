// Which requests take data out of the CRM. src/proxy.ts refuses them for everyone who may not export
// (canExportData) and records each attempt for the CEO's activity view. A new export endpoint must be
// added here.

interface ExportRule {
  path: RegExp;
  method?: 'GET' | 'POST';
  /** Only a request with this query value is an export; without it the route just lists data. */
  query?: [string, string];
}

const EXPORT_RULES: ExportRule[] = [
  { path: /^\/api\/admin\/dashboard\/daily-work\/export\/?$/ },
  { path: /^\/api\/admin\/reports\/sales-projections\/?$/, query: ['format', 'csv'] },
  { path: /^\/api\/template-sends\/[^/]+\/items\/?$/, query: ['format', 'csv'] },
  { path: /^\/api\/leads\/?$/, query: ['exportType', 'excel'] },
  { path: /^\/api\/admin\/user-activity\/?$/, query: ['format', 'csv'] },
  { path: /^\/api\/reports\/generate\/?$/, method: 'POST' },
  { path: /^\/api\/reports\/lead-source-analytics\/?$/, method: 'POST' },
];

export function isExportRequest(method: string, pathname: string, params: URLSearchParams): boolean {
  return EXPORT_RULES.some((rule) =>
    rule.path.test(pathname)
    && (!rule.method || rule.method === method.toUpperCase())
    && (!rule.query || params.getAll(rule.query[0]).includes(rule.query[1])));
}
