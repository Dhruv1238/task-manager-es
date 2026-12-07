import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachCheck, PackCheck } from '../api/types'
import { BUNDLES } from '../data/index'
import type { TenderBundle } from '../data/types'
import { DataCtx, NO_EXTRAS, STATIC_DATA, type DemoData } from '../data/useData'
import DocumentsTab from '../report/DocumentsTab'
import { DemoStoreProvider } from '../state/DemoStore'
import { ToastProvider } from '../ui/Toast'
import { checkFor, checkSentences, readCheck, readPackChecks, uploadChecks } from './attachCheck'
import { CheckLine, CheckMark } from './CheckLine'
import { DocMenu } from './DocMenu'
import { moreActions } from './docActions'
import { packEditsStore, type PackEditsEntry } from './packEdits'

// Whether an attached file looks like what its document asks for, how that is shown, and the
// Documents tab's actions for every kind of document (the More menu, the edit key of a letter row the
// covering letter stands in for, a document taken out of the pack). Made-up data; no service calls.

const up = (documentId: string) => ({ key: `srv:${documentId}`, name: 'gst.pdf', type: 'application/pdf', size: 1, documentId })

describe('reading checks', () => {
  it('keeps well-formed checks only, with their sentences trimmed', () => {
    expect(readCheck({ status: 'warn', notes: [' Expires in 20 days. ', '', 3] })).toEqual({ status: 'warn', notes: ['Expires in 20 days.'] })
    expect(readCheck({ status: 'ok' })).toEqual({ status: 'ok', notes: [] })
    expect(readCheck({ status: 'fine', notes: [] })).toBeUndefined()
    expect(readCheck(null)).toBeUndefined()
  })

  it('GET /pack/checks: by pack item key, entries without a document id dropped', () => {
    const raw = {
      checks: {
        'doc:GST': { status: 'mismatch', notes: ['This looks like a PAN card.'], documentId: 'd1', filename: 'gst.pdf' },
        'up:1': { status: 'ok', notes: [], documentId: 'd2' },
        'doc:Bad': { status: 'ok', notes: [] },
      },
    }
    expect(readPackChecks(raw)).toEqual({
      'doc:GST': { status: 'mismatch', notes: ['This looks like a PAN card.'], documentId: 'd1', filename: 'gst.pdf' },
      'up:1': { status: 'ok', notes: [], documentId: 'd2', filename: '' },
    })
    expect(readPackChecks({})).toEqual({})
    expect(readPackChecks('nope')).toEqual({})
  })

  it('the check shown is about the file attached now: the listed one for that file, else what its upload said', () => {
    const listed: Record<string, PackCheck> = { 'doc:GST': { status: 'warn', notes: ['Old file.'], documentId: 'd1', filename: 'old.pdf' } }
    const uploaded = new Map<string, AttachCheck>([['d2', { status: 'ok', notes: [] }]])
    expect(checkFor({ key: 'doc:GST', upload: up('d1') }, listed, uploaded)?.status).toBe('warn')
    // replaced since the list was read: the new file's own check
    expect(checkFor({ key: 'doc:GST', upload: up('d2') }, listed, uploaded)?.status).toBe('ok')
    expect(checkFor({ key: 'doc:GST', upload: up('d3') }, listed, uploaded)).toBeUndefined()
    // nothing stored (static mode, an image kept in the browser): nothing to say
    expect(checkFor({ key: 'doc:GST' }, listed, uploaded)).toBeUndefined()
    expect(checkFor({ key: 'doc:GST', upload: { key: 'up:1', name: 'a.png', type: 'image/png', size: 1 } }, listed, uploaded)).toBeUndefined()
  })

  it('sentences: the service says why; a lead where it says nothing', () => {
    expect(checkSentences({ status: 'ok', notes: ['Fine.'] })).toEqual([])
    expect(checkSentences({ status: 'mismatch', notes: [] })).toEqual(['This looks like a different document.'])
    expect(checkSentences({ status: 'unread', notes: ['It is a scan with no text.'] })).toEqual(['HIVE could not read this file, so it could not check it.', 'It is a scan with no text.'])
    expect(checkSentences({ status: 'warn', notes: [] })).toEqual(['Worth a second look before you submit.'])
  })
})

describe('showing a check', () => {
  it('ok: a quiet tick; warn: an amber line with the note; mismatch: a red line with Replace file; unread: red', () => {
    const ok = renderToStaticMarkup(<CheckLine check={{ status: 'ok', notes: [] }} />)
    expect(ok).toContain('data-check="ok"')
    expect(ok).toContain('Looks right')
    expect(ok).not.toContain('Replace file')

    const warn = renderToStaticMarkup(<CheckLine check={{ status: 'warn', notes: ['It expires on 30 Sep 2026, before the bid closes.'] }} onReplace={() => {}} />)
    expect(warn).toContain('data-check="warn"')
    expect(warn).toContain('tone-warn')
    expect(warn).toContain('It expires on 30 Sep 2026, before the bid closes.')
    expect(warn).not.toContain('Replace file')

    const mismatch = renderToStaticMarkup(<CheckLine check={{ status: 'mismatch', notes: ['This looks like a PAN card, not a GST certificate.'] }} onReplace={() => {}} />)
    expect(mismatch).toContain('role="alert"')
    expect(mismatch).toContain('tone-danger')
    expect(mismatch).toContain('This looks like a PAN card, not a GST certificate.')
    expect(mismatch).toContain('Replace file')

    const unread = renderToStaticMarkup(<CheckLine check={{ status: 'unread', notes: [] }} />)
    expect(unread).toContain('data-check="unread"')
    expect(unread).toContain('tone-danger')
    expect(unread).toContain('could not read this file')

    expect(renderToStaticMarkup(<CheckLine check={undefined} />)).toBe('')
  })

  it('on a list row: amber or red only, nothing for a file that looks right', () => {
    expect(renderToStaticMarkup(<CheckMark check={{ status: 'ok', notes: [] }} />)).toBe('')
    expect(renderToStaticMarkup(<CheckMark check={undefined} />)).toBe('')
    const warn = renderToStaticMarkup(<CheckMark check={{ status: 'warn', notes: ['Issued in 2019.'] }} />)
    expect(warn).toContain('data-check-mark="warn"')
    expect(warn).toContain('title="Issued in 2019."')
    expect(renderToStaticMarkup(<CheckMark check={{ status: 'mismatch', notes: [] }} />)).toContain('Looks like a different document')
    expect(renderToStaticMarkup(<CheckMark check={{ status: 'unread', notes: [] }} />)).toContain('Could not be read')
  })
})

describe('the More menu', () => {
  it('closed: one button; open: each action with its sentence, disabled ones marked', () => {
    const actions = moreActions({ live: true, kind: 'doc', status: 'ready', inPack: false, fixed: false, leftOut: false, file: 'none', hasPages: false, canWord: false, standIn: false })
    const closed = renderToStaticMarkup(<DocMenu title="GST certificate" actions={actions} onAction={() => {}} />)
    expect(closed).toContain('aria-label="More for GST certificate"')
    expect(closed).toContain('aria-expanded="false"')
    expect(closed).not.toContain('role="menuitem"')
    const open = renderToStaticMarkup(<DocMenu title="GST certificate" actions={actions} onAction={() => {}} open />)
    expect(open).toContain('role="menu"')
    expect(open).toContain('Replace with a file')
    expect(open).toContain('Put back in the pack')
    expect(open).toMatch(/data-doc-action="add-after"[^>]*disabled/)
    expect(renderToStaticMarkup(<DocMenu title="x" actions={[]} onAction={() => {}} />)).toBe('')
  })
})

describe('the Documents tab', () => {
  const base = BUNDLES[0]
  const row0 = base.assessment.documentChecklist[0]
  /** The tender with only these checklist rows (the first one is the one previewed). */
  const withRows = (rows: Partial<typeof row0>[]): TenderBundle => ({
    ...base,
    assessment: { ...base.assessment, documentChecklist: rows.map((r) => ({ ...row0, repositoryId: null, autoAttached: false, ...r })) },
  })
  const entry = (over: Partial<PackEditsEntry> = {}): PackEditsEntry => ({ status: 'ready', loading: false, edits: {}, editable: [], busy: {}, errors: {}, ...over })
  const live = (id: string, uploads?: Record<string, { documentId: string; vaultDocumentId: string; filename: string; pages?: number }>): DemoData => ({
    ...STATIC_DATA,
    live: true,
    getExtras: (x) => (x === id ? { ...NO_EXTRAS, pack: uploads ? { order: [], approved: [], uploads } : null } : undefined),
  })
  const render = (data: DemoData, bundle: TenderBundle) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={data}>
        <DemoStoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[`/demo/t/${bundle.feed.id}?tab=documents`]}>
              <DocumentsTab bundle={bundle} onGo={() => {}} />
            </MemoryRouter>
          </ToastProvider>
        </DemoStoreProvider>
      </DataCtx.Provider>,
    )
  const header = (html: string) => html.slice(html.indexOf('data-preview-header'), html.indexOf('data-preview-actions') + 4000)

  beforeEach(() => {
    vi.stubGlobal('document', { createElement: () => ({ id: '', remove() {} }) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    packEditsStore.set(base.feed.id, () => entry())
    uploadChecks.clear()
  })

  it('live: a cover letter row the covering letter stands in for is edited as sys:letter, in its row and in the preview header', () => {
    const b = withRows([{ document: 'Technical Bid Cover Letter, signed by authorised signatory', status: 'To Prepare', formatAnnexure: 'Annexure A' }])
    packEditsStore.set(b.feed.id, () => entry({ editable: ['sys:letter'] }))
    const html = render(live(b.feed.id), b)
    expect(html).toContain('data-edit-row')
    // the header's Edit (the bug: it looked up the row's own key, which the service does not list)
    expect(header(html)).toContain('data-word-edit="ready"')
    expect(header(html)).toContain('aria-label="Ways to edit Technical Bid Cover Letter, signed by authorised signatory"')
    // static mode: no fold, no edit
    expect(render(STATIC_DATA, b)).not.toContain('data-word-edit')
  })

  it('every document has the More menu in its preview header, beside one main action', () => {
    for (const status of ['Have', 'Missing', 'To Prepare'] as const) {
      const b = withRows([{ document: 'GST certificate', status }])
      for (const data of [STATIC_DATA, live(b.feed.id)]) {
        const html = render(data, b)
        expect(header(html)).toContain('aria-label="More for GST certificate"')
        // never two primary buttons in the header
        expect(header(html).match(/bg-brand-gradient/g)?.length ?? 0).toBeLessThanOrEqual(1)
      }
    }
  })

  it('live: an attached file that looks like a different document: a red mark on its row, the reason in the preview, Replace file leads', () => {
    const b = withRows([{ document: 'GST certificate', status: 'Missing' }])
    uploadChecks.set('d9', { status: 'mismatch', notes: ['This looks like a PAN card, not a GST certificate.'] })
    const html = render(live(b.feed.id, { 'GST certificate': { documentId: 'd9', vaultDocumentId: 'v9', filename: 'gst.pdf', pages: 1 } }), b)
    expect(html).toContain('data-check-mark="mismatch"')
    expect(html).toContain('data-check="mismatch"')
    expect(html).toContain('This looks like a PAN card, not a GST certificate.')
    expect(header(html)).toMatch(/bg-brand-gradient[^>]*>(?:(?!<\/button>).)*Replace file/)
  })

  it('live: a file that looks right: a quiet tick in the preview, nothing extra on the row', () => {
    const b = withRows([{ document: 'GST certificate', status: 'Missing' }])
    uploadChecks.set('d8', { status: 'ok', notes: [] })
    const html = render(live(b.feed.id, { 'GST certificate': { documentId: 'd8', vaultDocumentId: 'v8', filename: 'gst.pdf' } }), b)
    expect(html).toContain('Looks right')
    expect(html).not.toContain('data-check-mark')
  })

  it('a document taken out of the pack stays in the list, greyed, with Put back (row and preview), in both modes', () => {
    const b = withRows([
      { document: 'GST certificate', status: 'Have' },
      { document: 'PAN card', status: 'Have' },
    ])
    // the browser's saved pack: everything but the GST certificate
    const saved = { tenders: { [b.feed.id]: { status: 'new', taskStatus: {}, pack: { order: ['sys:cover', 'sys:letter', 'sys:index', 'sys:compliance', 'doc:PAN card'] } } } }
    vi.stubGlobal('window', { sessionStorage: { getItem: () => JSON.stringify(saved), setItem() {} } })
    for (const data of [STATIC_DATA, live(b.feed.id)]) {
      const html = render(data, b)
      const gst = html.slice(html.indexOf('id="doc-opt-doc_3aGST'), html.indexOf('id="doc-opt-doc_3aPAN'))
      expect(gst).toContain('data-removed="true"')
      expect(gst).toContain('opacity-55')
      expect(gst).toContain('Taken out of the pack')
      expect(gst).toContain('aria-label="Put GST certificate back in the bid pack"')
      expect(gst).toContain('Not in pack')
      // the PAN card is in the pack as before
      expect(html.slice(html.indexOf('id="doc-opt-doc_3aPAN'))).not.toContain('data-removed')
      // the GST certificate is previewed first: putting it back leads
      expect(header(html)).toMatch(/bg-brand-gradient[^>]*>(?:(?!<\/button>).)*Put back in the pack/)
    }
  })

  it('static mode: no checks, even if one were known', () => {
    const b = withRows([{ document: 'GST certificate', status: 'Missing' }])
    uploadChecks.set('d9', { status: 'mismatch', notes: ['x'] })
    const html = render(STATIC_DATA, b)
    expect(html).not.toContain('data-check')
  })
})
