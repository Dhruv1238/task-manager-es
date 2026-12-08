export function normalizeProjectSearchTerm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/gu, ' ') : ''
}

export function hasProjectSubstringSearchTerm(value) {
  return normalizeProjectSearchTerm(value)
    .split(' ')
    .some((token) => Array.from(token).length >= 2)
}

// Store unique adjacent character pairs. A callable uses one pair to find
// candidates, then verifies the complete search against the title. This keeps
// the stored/indexed value linear in title length while supporting substrings.
export function generateProjectSearchKeywords(title) {
  const normalized = normalizeProjectSearchTerm(title)
  const chars = Array.from(normalized)
  const keywords = new Set()
  for (let start = 0; start + 1 < chars.length; start += 1) keywords.add(chars.slice(start, start + 2).join(''))
  return [...keywords]
}
