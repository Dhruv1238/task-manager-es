import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ArchiveHit, ArchiveSearchResult, ArchiveSource } from '../api/types'
import { DataCtx, STATIC_DATA } from '../data/useData'
import ArchiveSearch, { ResultCard, Results } from './ArchiveSearch'

// Server-side render of the Archive page's pieces: no DOM, no effects, no
// fetches. Guards the contract-facing markup (links, labels, states) and that
// static mode never touches the network.

function source(over: Partial<ArchiveSource> = {}): ArchiveSource {
  return {
    passageId: 'p1',
    sha256: 'a'.repeat(64),
    fileName: 'RFP Volume 1.pdf',
    ext: 'pdf',
    role: 'tender-side',
    roleLabel: 'Tender document',
    root: 'tender',
    category: null,
    month: 'April 2026',
    tenderFolder: '12. NHAI Kerala Expo',
    tenderCategories: ['exhibitions'],
    startPage: 12,
    endPage: 14,
    filePages: 60,
    url: 'https://assets.example.com/rfp.pdf#page=12',
    ...over,
  }
}

function hit(over: Partial<ArchiveHit> = {}): ArchiveHit {
  return {
    textHash: 'h1',
    text: 'The agency shall design and fabricate the pavilion.',
    score: 0.031,
    lexicalRank: 1,
    vectorRank: 2,
    moreSources: 0,
    sources: [source()],
    ...over,
  }
}

const label = (id: string) => ({ exhibitions: 'Exhibitions' })[id] ?? id
const noop = () => {}

function renderResults(props: Partial<Parameters<typeof Results>[0]> = {}) {
  return renderToStaticMarkup(
    <Results
      hasQuery
      current={null}
      previous={null}
      searching={false}
      k={20}
      filtersActive={false}
      onClearFilters={noop}
      onMore={noop}
      onRetry={noop}
      onExample={noop}
      categoryLabel={label}
      {...props}
    />,
  )
}

const answer = (over: Partial<ArchiveSearchResult> = {}): ArchiveSearchResult => ({
  query: 'pavilion',
  search: 'hybrid',
  withheld: 0,
  hits: [hit()],
  ...over,
})

afterEach(() => vi.restoreAllMocks())

describe('ArchiveSearch page', () => {
  it('shows a notice in static mode and fetches nothing', () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ArchiveSearch />
      </MemoryRouter>,
    )
    expect(html).toContain('Archive search is available with the live service')
    expect(spy).not.toHaveBeenCalled()
  })

  it('starts by connecting in live mode', () => {
    const html = renderToStaticMarkup(
      <DataCtx.Provider value={{ ...STATIC_DATA, live: true }}>
        <MemoryRouter initialEntries={['/demo/archive?q=pavilion']}>
          <ArchiveSearch />
        </MemoryRouter>
      </DataCtx.Provider>,
    )
    expect(html).toContain('Connecting to the archive')
  })
})

describe('ResultCard', () => {
  it('links the original in a new tab, safely, with the page range and the tender', () => {
    const html = renderToStaticMarkup(<ResultCard hit={hit()} query="pavilion" categoryLabel={label} />)
    expect(html).toContain('href="https://assets.example.com/rfp.pdf#page=12"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('Open original')
    expect(html).toContain('pp. 12–14')
    expect(html).toContain('12. NHAI Kerala Expo')
    expect(html).toContain('April 2026')
    expect(html).toContain('Exhibitions')
    expect(html).toContain('Tender document')
    expect(html).toContain('<mark')
    expect(html).toContain('>pavilion</mark>')
  })

  it('says quietly when the original is not stored, and never links a non-http url', () => {
    const html = renderToStaticMarkup(
      <ResultCard
        hit={hit({ sources: [source({ url: null }), source({ passageId: 'p2', url: 'javascript:alert(1)', startPage: 3, endPage: 3 })] })}
        query="x"
        categoryLabel={label}
      />,
    )
    expect(html).not.toContain('<a ')
    expect(html.match(/original not stored/g)).toHaveLength(2)
    expect(html).toContain('p. 3')
  })

  it('counts the places the service did not list', () => {
    const html = renderToStaticMarkup(<ResultCard hit={hit({ moreSources: 3 })} query="x" categoryLabel={label} />)
    expect(html).toContain('Also in 3 other places, not listed here')
  })

  it('lists a file once when the passage repeats on the same page of it', () => {
    const sources = [source({ passageId: 'p1' }), source({ passageId: 'p2' }), source({ passageId: 'p3' })]
    const html = renderToStaticMarkup(<ResultCard hit={hit({ sources })} query="x" categoryLabel={label} />)
    expect(html.match(/RFP Volume 1\.pdf<\/span>/g)).toHaveLength(1)
    expect(html.match(/Open original</g)).toHaveLength(1)
  })

  it('shows four places and offers the rest', () => {
    const sources = Array.from({ length: 7 }, (_, i) => source({ passageId: `p${i}`, fileName: `F${i}.pdf` }))
    const html = renderToStaticMarkup(<ResultCard hit={hit({ sources })} query="x" categoryLabel={label} />)
    expect(html).toContain('F3.pdf')
    expect(html).not.toContain('F4.pdf')
    expect(html).toContain('Show 3 more places')
  })

  it('groups papers outside tender folders under their kind', () => {
    const html = renderToStaticMarkup(
      <ResultCard
        hit={hit({ sources: [source({ role: 'work-order', roleLabel: 'Work order', month: null, tenderFolder: null, root: 'wo_old' })] })}
        query="x"
        categoryLabel={label}
      />,
    )
    expect(html).toContain('Work orders')
  })
})

describe('Results', () => {
  it('opens with examples before anything is searched', () => {
    expect(renderResults({ hasQuery: false })).toContain('Search everything the company has bid on')
  })

  it('states the count, the search kind and what was withheld', () => {
    const html = renderResults({ current: { key: 'k', data: answer({ withheld: 1 }) } })
    expect(html).toContain('1 passage')
    expect(html).toContain('Meaning + words')
    expect(html).toContain('1 passage withheld (pay details)')
  })

  it('names a words-only search and leaves out the withheld line when nothing was withheld', () => {
    const html = renderResults({ current: { key: 'k', data: answer({ search: 'lexical' }) } })
    expect(html).toContain('Words only')
    expect(html).not.toContain('withheld')
  })

  it('has an empty state that offers to clear filters', () => {
    const html = renderResults({ current: { key: 'k', data: answer({ hits: [] }) }, filtersActive: true })
    expect(html).toContain('Nothing in the archive matches')
    expect(html).toContain('Clear filters')
  })

  it('shows a loading skeleton, then keeps the previous answer while a new one loads', () => {
    expect(renderResults({ searching: true })).toContain('Searching the archive')
    const html = renderResults({ searching: true, previous: { key: 'old', data: answer() } })
    expect(html).toContain('Updating')
    expect(html).toContain('pavilion')
  })

  it('shows an ordinary error with a retry', () => {
    const html = renderResults({ current: { key: 'k', error: { status: 500, message: 'Internal Server Error' } } })
    expect(html).toContain('The search did not go through')
    expect(html).toContain('Internal Server Error')
    expect(html).toContain('Retry')
  })

  it('offers more results only when the page is full', () => {
    const full = answer({ hits: Array.from({ length: 20 }, (_, i) => hit({ textHash: `h${i}` })) })
    expect(renderResults({ current: { key: 'k', data: full } })).toContain('Show more results')
    expect(renderResults({ current: { key: 'k', data: answer() } })).not.toContain('Show more results')
  })
})

describe('Results transient errors', () => {
  it('shows a friendly retryable message for a timeout and for busy', () => {
    const t = renderResults({ current: { key: 'k', error: { status: 504, message: 'archive query timed out' } } })
    expect(t).toContain('took too long')
    expect(t).toContain('Retry')
    const b = renderResults({ current: { key: 'k', error: { status: 503, message: 'archive busy, retry shortly' } } })
    expect(b).toContain('The archive is busy')
    expect(b).toContain('Retry')
  })
})
