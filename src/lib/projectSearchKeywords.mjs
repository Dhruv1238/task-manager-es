export const MAX_PROJECT_SEARCH_NAME_LENGTH = 100

export function normalizeProjectSearchTerm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

// Index every contiguous substring of two or more Unicode code points. The
// 100-code-point ceiling keeps the worst case at 4,950 entries per project;
// callers reject longer names rather than silently dropping searchable terms.
export function generateProjectSearchKeywords(title) {
  const normalized = normalizeProjectSearchTerm(title)
  const chars = Array.from(normalized)
  if (chars.length > MAX_PROJECT_SEARCH_NAME_LENGTH) {
    throw new Error(`Project names must be ${MAX_PROJECT_SEARCH_NAME_LENGTH} characters or fewer.`)
  }
  const keywords = new Set()
  for (let start = 0; start < chars.length; start += 1) {
    for (let end = start + 2; end <= chars.length; end += 1) {
      keywords.add(chars.slice(start, end).join(''))
    }
  }
  return [...keywords]
}
