export interface BackendRosterCsvRow { uid: string; displayName?: string; email?: string }

export function buildBackendRosterCsv(rows: BackendRosterCsvRow[]): string {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`
  return [['Name', 'Email', 'UMS user ID'].join(','), ...rows.map((row) => [cell(row.displayName || row.email || 'Unknown user'), cell(row.email ?? ''), cell(row.uid)].join(','))].join('\r\n')
}
