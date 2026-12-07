import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { HeldSuggestion, MissingItem } from '../api/types'
import { HeldSuggestions } from './HeldSuggestions'
import { heldLine, heldSummary, type HeldApi } from './held'

const suggestion = (over: Partial<HeldSuggestion> = {}): HeldSuggestion => ({
  documentId: 'doc_1',
  vaultDocumentId: 'turnover',
  name: 'CA turnover certificate and audited financials',
  filename: 'turnover.pdf',
  pages: 6,
  source: 'vault',
  sourceLabel: 'Document Vault',
  validTill: null,
  match: 'same',
  why: 'Same kind of document: audited financial statements, turnover certificate.',
  ...over,
})

const missing = (suggestions: HeldSuggestion[]): MissingItem => ({
  key: 'doc:Audited statements',
  title: 'Audited statements',
  reason: 'No file attached',
  fix: 'attach',
  hint: 'Attach the file, or insert one the company already holds.',
  mandatory: true,
  suggestions,
})

const api = (over: Partial<HeldApi> = {}): HeldApi => ({
  byKey: new Map(),
  inserted: new Map(),
  suggested: 0,
  busy: null,
  errors: {},
  insert: () => Promise.resolve(true),
  undo: () => Promise.resolve(true),
  ...over,
})

const render = (held: HeldApi) => renderToStaticMarkup(<HeldSuggestions itemKey="doc:Audited statements" held={held} />)

describe('heldLine and heldSummary', () => {
  it('says where a file comes from, how long it is and until when it is valid', () => {
    expect(heldLine(suggestion())).toBe('Document Vault · 6 pages')
    expect(heldLine(suggestion({ pages: 1, sourceLabel: 'Uploaded for this tender' }))).toBe('Uploaded for this tender · 1 page')
    expect(heldLine(suggestion({ pages: 0, validTill: '2027-06-30' }))).toMatch(/^Document Vault · valid till .*2027/)
  })
  it('counts the documents that have a file waiting, and says nothing when none has', () => {
    expect(heldSummary(null)).toBe('')
    expect(heldSummary({ suggested: 0 })).toBe('')
    expect(heldSummary({ suggested: 1 })).toBe('1 of these is in the vault already')
    expect(heldSummary({ suggested: 3 })).toBe('3 of these are in the vault already')
  })
})

describe('HeldSuggestions', () => {
  it('renders nothing when the company holds nothing for the document', () => {
    expect(render(api())).toBe('')
    expect(render(api({ byKey: new Map([['doc:Audited statements', missing([])]]) }))).toBe('')
  })

  it('offers each held file with where it comes from, why, Insert and View', () => {
    const second = suggestion({ documentId: 'doc_2', name: 'Audited financial statements and ITR-6', match: 'related', why: 'Covers audited financial statements; does not show turnover certificate.' })
    const html = render(api({ byKey: new Map([['doc:Audited statements', missing([suggestion(), second])]]) }))
    expect(html).toContain('Already in the vault · 2 files')
    expect(html).toContain('CA turnover certificate and audited financials')
    expect(html).toContain('Document Vault · 6 pages')
    expect(html).toContain('does not show turnover certificate')
    expect(html.match(/>Insert</g) ?? html.match(/Insert<\/button>/g)).toHaveLength(2)
    expect(html).toContain('/api/uploads/doc_1/file')
    // the best match is the one main action; a related file is a plain button
    expect(html.indexOf('bg-brand-gradient')).toBeGreaterThan(-1)
    expect(html.split('bg-brand-gradient')).toHaveLength(2)
  })

  it('locks the buttons while a change is on its way and shows why one failed', () => {
    const html = render(
      api({
        byKey: new Map([['doc:Audited statements', missing([suggestion()])]]),
        busy: 'doc:Audited statements',
        errors: { 'doc:Audited statements': 'This file cannot be inserted here: it is not a current company document in the vault.' },
      }),
    )
    expect(html).toContain('disabled=""')
    expect(html).toContain('This file cannot be inserted here')
  })

  it('says what was inserted and offers to take it out', () => {
    const html = render(api({ inserted: new Map([['doc:Audited statements', { documentId: 'doc_1', filename: 'turnover.pdf' }]]) }))
    expect(html).toContain('Inserted from the vault')
    expect(html).toContain('turnover.pdf')
    expect(html).toContain('Take it out')
    expect(html).not.toContain('Already in the vault')
  })
})
