import { describe, expect, it } from 'vitest'
import { generateProjectSearchKeywords, hasProjectSubstringSearchTerm, normalizeProjectSearchTerm } from './projectSearchKeywords.mjs'
import { generateProjectSearchKeywords as generateServerKeywords } from '../../functions/src/project-search-keywords'

describe('project search keywords', () => {
  it('stores unique adjacent pairs and supports the expected substring candidates', () => {
    const keywords = generateProjectSearchKeywords('XYZ Event')
    expect(keywords).toEqual(['xy', 'yz', 'z ', ' e', 'ev', 've', 'en', 'nt'])
    for (const term of ['xy', 'yz', 'event', 'vent', 'xyz', 'EVENT']) {
      const normalized = normalizeProjectSearchTerm(term)
      const firstPair = Array.from(normalized).slice(0, 2).join('')
      expect(keywords).toContain(firstPair)
    }
  })

  it('normalizes case and repeated whitespace without imposing a name-length cap', () => {
    expect(generateProjectSearchKeywords('  XYZ   Event  ')).toContain('z ')
    expect(generateProjectSearchKeywords('A'.repeat(500))).toEqual(['aa'])
  })

  it('keeps the deployable Functions generator in sync with the web generator', () => {
    for (const title of ['XYZ Event', '  Mixed   CASE  ', 'Tender 🧾 Name', 'A'.repeat(500)]) {
      expect(generateServerKeywords(title)).toEqual(generateProjectSearchKeywords(title))
    }
  })

  it('requires at least one pair of consecutive characters for callable search', () => {
    expect(hasProjectSubstringSearchTerm('x')).toBe(false)
    expect(hasProjectSubstringSearchTerm('x y')).toBe(false)
    expect(hasProjectSubstringSearchTerm('xy')).toBe(true)
  })
})
