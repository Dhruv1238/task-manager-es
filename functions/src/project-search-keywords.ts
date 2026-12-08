/** Deployable copy of src/lib/projectSearchKeywords.mjs; keep outputs in sync. */
export function generateProjectSearchKeywords(title: string): string[] {
  const normalized = title.trim().toLowerCase().replace(/\s+/gu, ' ')
  const chars = Array.from(normalized)
  return [...new Set(chars.slice(0, -1).map((char, index) => char + chars[index + 1]))]
}
