import { describe, expect, it } from 'vitest'
import { ARCHIVE_DETAIL, type ArchiveSource } from '../api/types'
import {
  ARCHIVE_K,
  NO_FILTERS,
  activeFilterCount,
  archiveParams,
  buildSearchRequest,
  fmtCount,
  foldersInOrder,
  groupSources,
  highlightSegments,
  limitGroups,
  matchedBy,
  monthKey,
  monthsNewestFirst,
  moreSourcesLabel,
  normalizeArchiveStatus,
  normalizeFacets,
  normalizeQuery,
  mergeSameText,
  normalizeSearchResult,
  noteFromStatus,
  outageFromError,
  transientFromError,
  outageFromStatus,
  pageRangeLabel,
  parseArchiveParams,
  passagePreview,
  queryTerms,
  resultCountLabel,
  safeHref,
  searchKindLabel,
  tidyPassage,
  withheldLabel,
  type ArchiveFilters,
} from './archive'

function source(over: Partial<ArchiveSource> = {}): ArchiveSource {
  return {
    passageId: 'p1',
    sha256: 'a'.repeat(64),
    fileName: 'RFP.pdf',
    ext: 'pdf',
    role: 'tender-side',
    roleLabel: 'Tender document',
    root: 'tender',
    category: null,
    month: 'April 2026',
    tenderFolder: '12. NHAI Kerala Expo',
    tenderCategories: ['events'],
    startPage: 3,
    endPage: 3,
    filePages: 40,
    url: 'https://assets.example.com/a.pdf#page=3',
    ...over,
  }
}

describe('pageRangeLabel', () => {
  it('labels one page and a range', () => {
    expect(pageRangeLabel(12, 12)).toBe('p. 12')
    expect(pageRangeLabel(12, 14)).toBe('pp. 12–14')
  })
  it('copes with a missing or reversed end', () => {
    expect(pageRangeLabel(7, null)).toBe('p. 7')
    expect(pageRangeLabel(null, 9)).toBe('p. 9')
    expect(pageRangeLabel(14, 12)).toBe('pp. 12–14')
  })
  it('gives nothing for unknown pages', () => {
    expect(pageRangeLabel(null, null)).toBeNull()
    expect(pageRangeLabel(undefined, undefined)).toBeNull()
    expect(pageRangeLabel(0, 0)).toBeNull()
    expect(pageRangeLabel(Number.NaN, Number.NaN)).toBeNull()
  })
})

describe('buildSearchRequest', () => {
  it('returns null for an empty or blank query', () => {
    expect(buildSearchRequest('', NO_FILTERS)).toBeNull()
    expect(buildSearchRequest('   \n\t ', NO_FILTERS)).toBeNull()
  })

  it('sends only the query and k when no filter is set', () => {
    expect(buildSearchRequest('  event   management ', NO_FILTERS)).toEqual({ q: 'event management', k: ARCHIVE_K })
  })

  it('cuts the query to 500 characters', () => {
    const body = buildSearchRequest('x'.repeat(800), NO_FILTERS)
    expect(body?.q).toHaveLength(500)
  })

  it('includes every set filter with the contract key names', () => {
    const filters: ArchiveFilters = {
      roles: ['submitted', 'tender-side', 'submitted'],
      month: 'April 2026',
      tenderFolder: '12. NHAI Kerala Expo',
      categories: ['exhibitions', 'events'],
      linkedOnly: true,
    }
    expect(buildSearchRequest('pavilion', filters, 50)).toEqual({
      q: 'pavilion',
      k: 50,
      roles: ['tender-side', 'submitted'],
      month: 'April 2026',
      tenderFolder: '12. NHAI Kerala Expo',
      categories: ['events', 'exhibitions'],
      linkedOnly: true,
    })
  })

  it('never sends a tender folder without its month, nor linkedOnly false', () => {
    const body = buildSearchRequest('x', { ...NO_FILTERS, tenderFolder: 'Orphan', linkedOnly: false })
    expect(body).toEqual({ q: 'x', k: ARCHIVE_K })
  })

  it('keeps k inside 1..50', () => {
    expect(buildSearchRequest('x', NO_FILTERS, 500)?.k).toBe(50)
    expect(buildSearchRequest('x', NO_FILTERS, 0)?.k).toBe(1)
    expect(buildSearchRequest('x', NO_FILTERS, Number.NaN)?.k).toBe(ARCHIVE_K)
  })

  it('builds the same body whatever order filters were picked in', () => {
    const a = buildSearchRequest('x', { ...NO_FILTERS, roles: ['vault', 'submitted'], categories: ['marcom', 'events'] })
    const b = buildSearchRequest('x', { ...NO_FILTERS, roles: ['submitted', 'vault'], categories: ['events', 'marcom'] })
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe('URL state', () => {
  it('round-trips a full search', () => {
    const state = {
      q: 'turnover certificate',
      filters: { roles: ['vault'], month: 'March 2025', tenderFolder: '3. DPIIT & Co', categories: ['marcom'], linkedOnly: true },
      k: 50,
    }
    const p = archiveParams(state)
    expect(parseArchiveParams(new URLSearchParams(p.toString()))).toEqual(state)
  })

  it('keeps a plain search short', () => {
    expect(archiveParams({ q: 'abc', filters: NO_FILTERS, k: ARCHIVE_K }).toString()).toBe('q=abc')
  })

  it('drops a tender without a month and falls back on a bad k', () => {
    const s = parseArchiveParams(new URLSearchParams('q=x&tender=Orphan&k=lots'))
    expect(s.filters.tenderFolder).toBe('')
    expect(s.k).toBe(ARCHIVE_K)
  })

  it('counts active filters', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0)
    expect(
      activeFilterCount({ roles: ['a', 'b'], month: 'May 2026', tenderFolder: 'T', categories: ['c'], linkedOnly: true }),
    ).toBe(6)
    expect(activeFilterCount({ ...NO_FILTERS, tenderFolder: 'T' })).toBe(0)
  })

  it('normalizes queries the way the service strips them', () => {
    expect(normalizeQuery('  a \n b  ')).toBe('a b')
  })
})

describe('labels', () => {
  it('formats counts with Indian grouping', () => {
    expect(fmtCount(133593)).toBe('1,33,593')
    expect(fmtCount(5730)).toBe('5,730')
  })
  it('names the search kind', () => {
    expect(searchKindLabel('hybrid')).toBe('Meaning + words')
    expect(searchKindLabel('lexical')).toBe('Words only')
  })
  it('states withheld passages and extra places only when there are some', () => {
    expect(withheldLabel(0)).toBeNull()
    expect(withheldLabel(1)).toBe('1 passage withheld (pay details)')
    expect(withheldLabel(3)).toBe('3 passages withheld (pay details)')
    expect(moreSourcesLabel(0)).toBeNull()
    expect(moreSourcesLabel(1)).toBe('Also in 1 other place, not listed here')
    expect(moreSourcesLabel(4)).toBe('Also in 4 other places, not listed here')
  })
  it('counts the results, and says "top" only when the page came back full', () => {
    expect(resultCountLabel(0, 20)).toBe('No passages')
    expect(resultCountLabel(1, 20)).toBe('1 passage')
    expect(resultCountLabel(7, 20)).toBe('7 passages')
    expect(resultCountLabel(20, 20)).toBe('Top 20 passages')
    expect(resultCountLabel(50, 50)).toBe('Top 50 passages')
    expect(resultCountLabel(1, 1)).toBe('1 passage')
  })
  it('says which search found a passage', () => {
    expect(matchedBy({ lexicalRank: 1, vectorRank: 4 })).toBe('Matched by words and meaning')
    expect(matchedBy({ lexicalRank: null, vectorRank: 2 })).toBe('Matched by meaning')
    expect(matchedBy({ lexicalRank: 0, vectorRank: null })).toBe('Matched by words')
    expect(matchedBy({ lexicalRank: null, vectorRank: null })).toBeNull()
  })
})

describe('safeHref', () => {
  it('lets http(s) originals through and keeps the page anchor', () => {
    expect(safeHref('https://assets.example.com/x.pdf#page=4')).toBe('https://assets.example.com/x.pdf#page=4')
    expect(safeHref('http://intranet.local/a.docx')).toBe('http://intranet.local/a.docx')
  })
  it('refuses anything that is not an http(s) link', () => {
    expect(safeHref(null)).toBeNull()
    expect(safeHref('')).toBeNull()
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('data:text/html,hi')).toBeNull()
    expect(safeHref('not a url')).toBeNull()
  })
})

describe('months', () => {
  it('parses month labels', () => {
    expect(monthKey('April 2026')).toBe(2026 * 12 + 3)
    expect(monthKey('Sept 2025')).toBe(2025 * 12 + 8)
    expect(monthKey('Misc')).toBeNull()
  })
  it('puts the newest month first and unparsed labels last', () => {
    const order = monthsNewestFirst([{ month: 'March 2025' }, { month: 'Misc' }, { month: 'April 2026' }, { month: 'May 2025' }])
    expect(order.map((m) => m.month)).toEqual(['April 2026', 'May 2025', 'March 2025', 'Misc'])
  })
  it('sorts tender folders naturally', () => {
    expect(foldersInOrder([{ folder: '10. B' }, { folder: '2. A' }, { folder: '1. C' }]).map((t) => t.folder)).toEqual([
      '1. C',
      '2. A',
      '10. B',
    ])
  })
})

describe('groupSources', () => {
  it('groups by tender, then by document type outside tender folders, in service order', () => {
    const groups = groupSources([
      source({ passageId: 'p1', fileName: 'Bid.pdf', role: 'submitted', roleLabel: 'Our submission' }),
      source({ passageId: 'p2', role: 'work-order', roleLabel: 'Work order', month: null, tenderFolder: null, root: 'wo_old', fileName: 'WO-1.pdf' }),
      source({ passageId: 'p3', fileName: 'RFP.pdf' }),
      source({ passageId: 'p4', month: 'May 2026', tenderFolder: 'Other', tenderCategories: [], fileName: 'X.pdf' }),
      source({ passageId: 'p5', role: 'work-order', roleLabel: 'Work order', month: null, tenderFolder: null, fileName: 'WO-2.pdf' }),
    ])
    expect(groups.map((g) => [g.kind, g.title, g.month, g.sources.map((s) => s.fileName)])).toEqual([
      ['tender', '12. NHAI Kerala Expo', 'April 2026', ['Bid.pdf', 'RFP.pdf']],
      ['papers', 'Work orders', null, ['WO-1.pdf', 'WO-2.pdf']],
      ['tender', 'Other', 'May 2026', ['X.pdf']],
    ])
    expect(groups[0].categories).toEqual(['events'])
  })

  it('keeps month-only rows out of tender groups', () => {
    const [g] = groupSources([source({ tenderFolder: null, role: 'vault', roleLabel: 'Company document' })])
    expect(g.kind).toBe('papers')
    expect(g.title).toBe('Company documents')
  })

  it('drops a row repeated at the same visible place', () => {
    const groups = groupSources([source(), source(), source({ passageId: 'p9', startPage: 10, endPage: 10 })])
    expect(groups[0].sources).toHaveLength(2)
  })

  it('lists a file once per page however many times the passage occurs there', () => {
    const [g] = groupSources([
      source({ passageId: 'p1' }),
      source({ passageId: 'p2' }),
      source({ passageId: 'p3', startPage: 4, endPage: 4 }),
      source({ passageId: 'p4' }),
    ])
    expect(g.sources.map((s) => s.passageId)).toEqual(['p1', 'p3'])
  })

  it('keeps a same-named file with different contents, and rows that have no content hash', () => {
    const [g] = groupSources([
      source({ passageId: 'p1' }),
      source({ passageId: 'p2', sha256: 'b'.repeat(64) }),
      source({ passageId: 'p3', sha256: '', url: null }),
      source({ passageId: 'p4', sha256: '', url: null }),
      source({ passageId: 'p4', sha256: '', url: null }),
    ])
    expect(g.sources.map((s) => s.passageId)).toEqual(['p1', 'p2', 'p3', 'p4'])
  })

  it('falls back to the service label for an unknown document type', () => {
    const [g] = groupSources([source({ role: 'brochure', roleLabel: 'Brochure', month: null, tenderFolder: null })])
    expect(g.title).toBe('Brochure')
  })
})

describe('limitGroups', () => {
  // One file per row: rows for the same file on the same page would be folded into one.
  const groups = groupSources([
    source({ passageId: 'a', fileName: 'a.pdf' }),
    source({ passageId: 'b', fileName: 'b.pdf' }),
    source({ passageId: 'c', fileName: 'c.pdf', month: 'May 2026', tenderFolder: 'T2' }),
    source({ passageId: 'd', fileName: 'd.pdf', month: 'May 2026', tenderFolder: 'T2' }),
    source({ passageId: 'e', fileName: 'e.pdf', month: 'May 2026', tenderFolder: 'T3' }),
    source({ passageId: 'f', fileName: 'f.pdf', month: 'May 2026', tenderFolder: 'T3' }),
  ])

  it('cuts across groups and counts what it hid', () => {
    const r = limitGroups(groups, 3)
    expect(r.groups.map((g) => g.sources.map((s) => s.passageId))).toEqual([['a', 'b'], ['c']])
    expect(r.hidden).toBe(3)
  })

  it('shows a single leftover row instead of hiding it', () => {
    expect(limitGroups(groups, 5)).toEqual({ groups, hidden: 0 })
    expect(limitGroups(groups, 10).hidden).toBe(0)
  })
})

describe('passage text', () => {
  it('tidies OCR whitespace', () => {
    expect(tidyPassage('  Scope\xa0of   work \r\n\r\n\r\n\r\n 1.  Venue  \n')).toBe('Scope of work\n\n1. Venue')
  })

  it('closes paragraph gaps for the collapsed preview', () => {
    expect(passagePreview('Scope of work\n\n1. Venue\n2. Stage')).toBe('Scope of work\n1. Venue\n2. Stage')
  })

  it('picks query terms: no stop words, no tiny words, crude stems, longest first', () => {
    expect(queryTerms('the Tenders for agencies and PF')).toEqual(['tender', 'agenc'])
    expect(queryTerms('GST 2024 deployed')).toEqual(['deploy', '2024', 'gst'])
  })

  it('marks words that start with a query term', () => {
    const segs = highlightSegments('Agency shall deploy manpower; deployment of tenders.', 'deployed tender agencies')
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['Agency', 'deploy', 'deployment', 'tenders'])
    expect(segs.map((s) => s.text).join('')).toBe('Agency shall deploy manpower; deployment of tenders.')
  })

  it('does not mark a term inside another word', () => {
    const segs = highlightSegments('pretender and tender', 'tender')
    expect(segs.filter((s) => s.hit).map((s) => s.text)).toEqual(['tender'])
  })

  it('leaves text alone when the query has nothing to mark', () => {
    expect(highlightSegments('Some text', 'the and')).toEqual([{ text: 'Some text', hit: false }])
    expect(highlightSegments('', 'tender')).toEqual([{ text: '', hit: false }])
  })

  it('is safe with regex characters in the query', () => {
    expect(() => highlightSegments('a (b) c', 'c++ (b) [x]')).not.toThrow()
  })
})

describe('slow or busy archive', () => {
  const ok = { configured: true, reachable: true, reason: null, search: 'hybrid', counts: null, vectorIndex: true } as const
  it('maps 504 timeout and 503 busy to inline transients, not outages', () => {
    expect(transientFromError(504, ARCHIVE_DETAIL.timeout)?.kind).toBe('timeout')
    expect(transientFromError(503, ARCHIVE_DETAIL.busy)?.kind).toBe('busy')
    expect(outageFromError(504, ARCHIVE_DETAIL.timeout)).toBeNull()
    expect(outageFromError(503, ARCHIVE_DETAIL.busy)).toBeNull()
  })
  it('does not treat full-page outages or other failures as transient', () => {
    expect(transientFromError(503, ARCHIVE_DETAIL.unreachable)).toBeNull()
    expect(transientFromError(503, ARCHIVE_DETAIL.notConfigured)).toBeNull()
    expect(transientFromError(503, ARCHIVE_DETAIL.guardMissing)).toBeNull()
    expect(transientFromError(500, ARCHIVE_DETAIL.timeout)).toBeNull()
    expect(transientFromError(504, 'Gateway Timeout')).toBeNull()
  })
  it('keeps the page usable when status is reachable with a slow/busy reason', () => {
    for (const reason of [ARCHIVE_DETAIL.timeout, ARCHIVE_DETAIL.busy]) {
      const s = { ...ok, reason }
      expect(outageFromStatus(s)).toBeNull()
      expect(noteFromStatus(s)).toBeTruthy()
    }
    expect(noteFromStatus(ok)).toBeNull()
    expect(noteFromStatus({ ...ok, reachable: false, reason: ARCHIVE_DETAIL.timeout })).toBeNull()
  })
})

describe('outages', () => {
  const ok = { configured: true, reachable: true, reason: null, search: 'hybrid' as const, counts: null, vectorIndex: true }

  it('reads the status answer', () => {
    expect(outageFromStatus(ok)).toBeNull()
    expect(outageFromStatus({ ...ok, configured: false, reachable: false, reason: ARCHIVE_DETAIL.notConfigured })?.kind).toBe(
      'not-configured',
    )
    const vpn = outageFromStatus({ ...ok, reachable: false, reason: ARCHIVE_DETAIL.unreachable })
    expect(vpn?.kind).toBe('unreachable')
    expect(vpn?.body).toContain('office VPN')
    expect(vpn?.detail).toBe(ARCHIVE_DETAIL.unreachable)
    expect(outageFromStatus({ ...ok, reachable: false, reason: ARCHIVE_DETAIL.guardMissing })?.kind).toBe('guard')
    expect(outageFromStatus({ ...ok, reason: ARCHIVE_DETAIL.guardMissing })?.kind).toBe('guard')
  })

  it('reads the three 503 details, and a missing route', () => {
    expect(outageFromError(503, ARCHIVE_DETAIL.notConfigured)?.kind).toBe('not-configured')
    expect(outageFromError(503, ARCHIVE_DETAIL.unreachable)?.kind).toBe('unreachable')
    expect(outageFromError(503, ARCHIVE_DETAIL.guardMissing)?.kind).toBe('guard')
    expect(outageFromError(404, 'Not Found')?.kind).toBe('unsupported')
  })

  it('leaves other failures to the ordinary error path', () => {
    expect(outageFromError(503, '503 Service Unavailable')).toBeNull()
    expect(outageFromError(500, 'boom')).toBeNull()
    expect(outageFromError(422, 'q: too long')).toBeNull()
    expect(outageFromError(0, 'Could not reach the HIVE service at http://localhost:8000')).toBeNull()
  })
})

describe('defensive reads', () => {
  it('reads a status answer and defaults what is missing', () => {
    expect(normalizeArchiveStatus({ configured: true, reachable: true, reason: null, search: 'hybrid', counts: { files: 5730, linkedFiles: 4100, texts: 133593, passages: 235181, tenders: 204 }, vectorIndex: true })).toEqual({
      configured: true,
      reachable: true,
      reason: null,
      search: 'hybrid',
      counts: { files: 5730, linkedFiles: 4100, texts: 133593, passages: 235181, tenders: 204 },
      vectorIndex: true,
    })
    expect(normalizeArchiveStatus(null)).toEqual({
      configured: false,
      reachable: false,
      reason: null,
      search: null,
      counts: null,
      vectorIndex: null,
    })
  })

  it('reads facets, drops malformed rows and orders document types', () => {
    const f = normalizeFacets({
      roles: [{ id: 'vault', label: 'Company document', files: 900 }, { id: 'tender-side', files: 2000 }, { label: 'no id' }],
      months: [{ month: 'April 2026', tenders: [{ folder: 'T1', categories: ['events', 3], files: 12 }, { files: 1 }] }, { tenders: [] }],
      categories: [{ id: 'events', label: 'Events', tenders: 40 }, null],
    })
    expect(f.roles).toEqual([
      { id: 'tender-side', label: 'Tender document', files: 2000 },
      { id: 'vault', label: 'Company document', files: 900 },
    ])
    expect(f.months).toEqual([{ month: 'April 2026', tenders: [{ folder: 'T1', categories: ['events'], files: 12 }] }])
    expect(f.categories).toEqual([{ id: 'events', label: 'Events', tenders: 40 }])
    expect(normalizeFacets(undefined)).toEqual({ roles: [], months: [], categories: [] })
  })

  it('reads a search answer, dropping empty hits and nameless sources', () => {
    const r = normalizeSearchResult(
      {
        query: 'pavilion',
        search: 'hybrid',
        withheld: 2,
        hits: [
          { textHash: 'h1', text: 'Pavilion design', score: 0.03, lexicalRank: 1, vectorRank: null, moreSources: 3, sources: [source(), { fileName: '' }] },
          { textHash: 'h2', text: '   ', sources: [] },
        ],
      },
      'sent',
    )
    expect(r.query).toBe('pavilion')
    expect(r.withheld).toBe(2)
    expect(r.hits).toHaveLength(1)
    expect(r.hits[0].sources).toHaveLength(1)
    expect(r.hits[0].moreSources).toBe(3)
    expect(normalizeSearchResult({}, 'sent')).toEqual({ query: 'sent', search: 'lexical', withheld: 0, hits: [] })
  })

  it('fills a missing role label from the known document types', () => {
    const r = normalizeSearchResult({ hits: [{ text: 't', sources: [{ fileName: 'a.pdf', role: 'empanelment' }] }] }, 'q')
    expect(r.hits[0].sources[0].roleLabel).toBe('Empanelment letter')
    expect(r.hits[0].sources[0].tenderCategories).toEqual([])
  })
})


describe('mergeSameText', () => {
  const src = (sha256: string, startPage: number) => ({ sha256, startPage }) as never
  const hit = (text: string, sources: never[], extra: object = {}) => ({ textHash: text, text, score: 1, lexicalRank: null, vectorRank: 1, moreSources: 0, sources, ...extra })
  it('lists a passage copied into two files once, with both places, and keeps the order', () => {
    const out = mergeSameText([
      hit('Minimum 2 years of experience\nin social media', [src('a', 71)]),
      hit('Something else', [src('c', 1)]),
      hit('minimum 2 years of  experience in social media ', [src('b', 154), src('a', 71)], { moreSources: 2, lexicalRank: 4 }),
    ])
    expect(out.map((h) => h.text)).toEqual(['Minimum 2 years of experience\nin social media', 'Something else'])
    expect(out[0].sources.map((s) => s.sha256)).toEqual(['a', 'b'])
    expect(out[0].moreSources).toBe(2)
    expect(out[0].lexicalRank).toBe(4)
  })
  it('leaves different passages alone and does not change its input', () => {
    const input = [hit('one', [src('a', 1)]), hit('two', [src('a', 2)])]
    expect(mergeSameText(input)).toHaveLength(2)
    expect(input[0].sources).toHaveLength(1)
  })
})
