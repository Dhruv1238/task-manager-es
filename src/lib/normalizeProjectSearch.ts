export function normalizeProjectSearchTerm(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/gu, ' ') : ''
}
