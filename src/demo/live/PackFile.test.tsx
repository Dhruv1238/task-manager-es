import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PackFiles, PackPdfFile, PastWorkCriterion, SubmissionChecklist } from '../api/types'
import { BUNDLES } from '../data/index'
import { DataCtx, NO_EXTRAS, STATIC_DATA, type DemoData } from '../data/useData'
import { pastWorkPicks } from '../lib/packWork'
import { buildItems } from '../pack/model'
import { INITIAL_PAST_WORK, NO_BLOCK_CHOICES, normalizeCriterion, type PastWorkState } from '../lib/pastWork'
import DocumentsTab from '../report/DocumentsTab'
import { PastWorkView, type PastWorkPackLine } from '../report/PastWorkPanel'
import { DemoStoreProvider } from '../state/DemoStore'
import { ToastProvider } from '../ui/Toast'
import { LivePackView, PackFilePages, PackFileStrip, PageSlot } from './PackFile'
import { PackDownloads } from './PackDownloads'
import { packFileStore, pageImageSrc, readPackPdf, type PackPdfInfo } from './packFileState'
import { SubmissionPanel } from './SubmissionPanel'

// Server-side renders of the live Bid pack view: no file yet, a made file (its parts and its pages),
// a review copy and its reasons, and a pack that changed since the file was made; then the same
// states through the Documents tab, and the Past work panel's bid pack line. Made-up data only.

const noop = () => {}

const wirePdf = (over: Partial<PackPdfFile> = {}): PackPdfFile => ({
  documentId: 'doc-1',
  pages: 12,
  bytes: 1_000_000,
  manifest: [
    { key: 'sys:cover', title: 'Cover page', startPage: 1, endPage: 1, attached: false },
    { key: 'sys:index', title: 'Index', startPage: 2, endPage: 2, attached: false },
    {
      key: 'sys:pastwork',
      title: 'Experience: work orders and completion certificates',
      startPage: 3,
      endPage: 12,
      attached: true,
      children: [
        { title: 'MoIA: Social media for Campaign J1', startPage: 5, endPage: 8 },
        { title: 'DoFA: Exhibition stall for Expo J2', startPage: 9, endPage: 12 },
      ],
    },
  ],
  copy: 'final',
  toInsert: [],
  openPoints: [],
  notes: [],
  pastWork: { jobs: 2, pages: 8 },
  ...over,
})
const info = (over: Partial<PackPdfFile> = {}): PackPdfInfo => {
  const pdf = readPackPdf(wirePdf(over))
  if (!pdf) throw new Error('fixture did not read')
  return pdf
}

const strip = (
  pdf: PackPdfInfo | null,
  opts: { stale?: boolean; busy?: boolean; open?: boolean; mode?: 'file' | 'arrange'; madeHere?: boolean; clockFrozen?: boolean } = {},
) =>
  renderToStaticMarkup(
    <PackFileStrip
      pdf={pdf}
      generatedAt="2026-12-06T14:05:00+05:30"
      madeHere={opts.madeHere}
      clockFrozen={opts.clockFrozen}
      stale={opts.stale ?? false}
      busy={opts.busy ?? false}
      mode={opts.mode ?? 'file'}
      onMode={noop}
      onUpdate={noop}
      reasonsOpen={opts.open}
    />,
  )

describe('the strip', () => {
  it('without a file: says so and offers to generate the bid pack', () => {
    const html = strip(null)
    expect(html).toContain('data-pack-file="none"')
    expect(html).toContain('No bid pack file yet')
    expect(html).toContain('Generate the bid pack')
    expect(html).not.toContain('Update the file')
    expect(strip(null, { busy: true })).toContain('Making the file…')
  })

  it('with a final file: pages and size, made when, final copy, past work, the switch and Update the file', () => {
    const html = strip(info())
    expect(html).toContain('Bid pack file')
    expect(html).toContain('12 pages · 977 KB · made 6 Dec')
    expect(html).toContain('Final copy')
    expect(html).not.toContain('Ready to submit')
    expect(html).not.toContain('Review copy')
    expect(html).not.toContain('Changed since this file was made')
    expect(html).toContain('Past work: 2 jobs · 8 pages of work orders and certificates')
    expect(html).toContain('aria-label="Bid pack view"')
    expect(html).toContain('Update the file')
  })

  it('with a review copy: the reasons sit behind a disclosure', () => {
    const pdf = info({
      copy: 'review',
      toInsert: [{ key: 'doc:PAN', title: 'PAN card', reason: 'Original not in the vault' }],
      notes: ['1 job left out: its work order could not be fetched'],
      openPoints: [{ requirement: 'ISO 9001 certificate', status: 'Needs Verification' }],
    })
    const closed = strip(pdf)
    expect(closed).toContain('Review copy')
    expect(closed).not.toContain('Final copy')
    expect(closed).toContain('What is left (3)')
    expect(closed).toContain('aria-expanded="false"')
    expect(closed).not.toContain('PAN card')
    const open = strip(pdf, { open: true })
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('Still to insert · 1')
    expect(open).toContain('PAN card')
    expect(open).toContain('Original not in the vault')
    expect(open).toContain('1 job left out: its work order could not be fetched')
    expect(open).toContain('Left out of the compliance statement · 1')
    expect(open).toContain('ISO 9001 certificate')
  })

  it('when the pack changed since: says so and makes Update the file the main button', () => {
    const html = strip(info(), { stale: true })
    expect(html).toContain('Changed since this file was made')
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Update the file/)
    expect(strip(info(), { stale: true, busy: true })).toContain('Updating…')
  })

  it('counts each thing left once: notes that only count the lists are not shown again', () => {
    const pdf = info({
      copy: 'review',
      toInsert: [{ key: 'doc:PAN', title: 'PAN card', reason: 'No file attached' }],
      openPoints: [{ requirement: 'ISO 9001 certificate', status: 'Needs Verification' }],
      notes: ['1 document is still to be inserted.', '1 requirement is left out of the compliance statement until their proof is in the file.'],
    })
    const open = strip(pdf, { open: true })
    expect(open).toContain('What is left (2)')
    expect(open).not.toContain('Notes ·')
    expect(open).not.toContain('still to be inserted.')
    expect(strip(info({ notes: ['Covering letter is to be executed on stamp paper.'] }))).toContain('Notes (1)')
  })

  it('says when the file was made only when that means something', () => {
    expect(strip(info(), { madeHere: true, clockFrozen: true })).toContain('12 pages · 977 KB · made in this session')
    const frozen = strip(info(), { clockFrozen: true })
    expect(frozen).toContain('12 pages · 977 KB</span>')
    expect(frozen).not.toContain('made ')
  })

  it('reads a file made before the house pack without a final or review claim', () => {
    const html = strip(info({ copy: undefined, pastWork: undefined }))
    expect(html).not.toContain('Final copy')
    expect(html).not.toContain('Review copy')
    expect(html).not.toContain('Past work:')
    expect(html).toContain('12 pages')
  })
})

describe('the made file', () => {
  const html = renderToStaticMarkup(<PackFilePages slug="estic" pdf={info()} />)

  it('lists its parts with the past jobs indented under their section', () => {
    expect(html).toContain('In this file')
    expect(html).toContain('data-manifest-key="sys:pastwork"')
    expect(html).toContain('data-manifest-children')
    expect(html).toContain('MoIA: Social media for Campaign J1')
    expect(html).toContain('pp. 5–8')
    expect(html.indexOf('MoIA: Social media')).toBeGreaterThan(html.indexOf('Experience: work orders'))
  })

  it('draws every page, and asks for no picture before the pane has its size (then only those in view, as they scroll into view)', () => {
    expect(html.match(/data-page="/g)).toHaveLength(12)
    expect(html).not.toContain('<img')
    expect(html).toContain('Page 3</span>')
    expect(html).toContain('Page 1 of 12')
    // the page counter is not announced on every scroll
    expect(html).not.toContain('aria-live')
    expect(html).toContain('Download this PDF (977 KB)')
    expect(pageImageSrc('estic', 1, 900, 'doc-1')).toMatch(/\/api\/tenders\/estic\/pack\/pages\/1\.jpg\?w=900&v=doc-1$/)
    expect(pageImageSrc('estic', 7, 600, 'doc-1', 2)).toMatch(/\/pages\/7\.jpg\?w=600&v=doc-1&r=2$/)
  })

  it('a page shows its number while its picture loads, and a failed one offers a retry named for the page, near its top', () => {
    const props = { n: 3, total: 12, width: 476, height: 674, onLoad: noop, onFail: noop, onRetry: noop }
    const loading = renderToStaticMarkup(<PageSlot {...props} src="/p3.png" failed={false} />)
    expect(loading).toContain('Page 3')
    expect(loading).toContain('animate-spin')
    expect(loading).toContain('src="/p3.png"')
    expect(loading).toContain('loading="lazy"')
    const failed = renderToStaticMarkup(<PageSlot {...props} src="/p3.png" failed />)
    expect(failed).toContain('Page 3 did not load.')
    expect(failed).toContain('aria-label="Load page 3 again"')
    expect(failed).toContain('top-16')
    expect(failed).not.toContain('<img')
  })
})

describe('the team section in the file', () => {
  const withTeam = (over: Partial<PackPdfFile> = {}) =>
    wirePdf({
      pages: 20,
      manifest: [
        ...wirePdf().manifest,
        {
          key: 'sys:team',
          title: 'Proposed team and CVs',
          startPage: 13,
          endPage: 20,
          attached: true,
          children: [
            { title: 'Person P001: Project Head cum Team Leader', startPage: 14, endPage: 17 },
            { title: 'Person P004: Content Writer', startPage: 18, endPage: 20 },
          ],
        },
      ],
      team: { people: 2, pages: 3 },
      ...over,
    })

  it('says how many people the file holds and the pages of their CVs and certificates', () => {
    expect(strip(info(withTeam()))).toContain('Team: 2 people · 3 pages of CVs and certificates')
    expect(strip(info({ team: null }))).not.toContain('Team:')
    expect(strip(info({ team: { people: 1, pages: 1 } }))).toContain('Team: 1 person · 1 page of CVs and certificates')
  })

  it("lists the team's people under their section in the made file", () => {
    const html = renderToStaticMarkup(<PackFilePages slug="estic" pdf={info(withTeam())} />)
    expect(html).toContain('data-manifest-key="sys:team"')
    expect(html).toContain('Person P001: Project Head cum Team Leader')
    expect(html).toContain('pp. 14–17')
    expect(html.indexOf('Person P001: Project Head')).toBeGreaterThan(html.indexOf('Proposed team and CVs'))
    expect(html.indexOf('Person P004: Content Writer')).toBeGreaterThan(html.indexOf('Person P001: Project Head'))
  })

  it('names the section in plain words in the contents, with its people under it', () => {
    const html = renderToStaticMarkup(
      <DataCtx.Provider value={{ ...liveData('t-team', files(withTeam())), clockFrozen: true }}>
        <ToastProvider>
          <PackDownloads slug="t-team" contentsOpen />
        </ToastProvider>
      </DataCtx.Provider>,
    )
    expect(html).toContain('CVs and certificates')
    expect(html).toContain('Person P004: Content Writer')
    expect(html).not.toContain('sys:team')
  })
})

// ── Through the data context and the Documents tab ─────────────────────────

const files = (pdf: PackPdfFile | null): PackFiles => ({ generatedAt: pdf ? '2026-12-06T14:05:00+05:30' : null, pdf, docx: null })
const liveData = (slug: string, packFiles: PackFiles | null): DemoData => ({
  ...STATIC_DATA,
  live: true,
  getExtras: (id) => (id === slug ? { ...NO_EXTRAS, packFiles } : undefined),
})
const inLive = (slug: string, packFiles: PackFiles | null, ui: ReactElement) =>
  renderToStaticMarkup(
    <DataCtx.Provider value={liveData(slug, packFiles)}>
      <ToastProvider>{ui}</ToastProvider>
    </DataCtx.Provider>,
  )

describe('LivePackView', () => {
  it('shows the file once there is one, and the builder before', () => {
    const made = inLive('t-made', files(wirePdf()), <LivePackView slug="t-made">builder</LivePackView>)
    expect(made).toContain('data-live-pack="file"')
    expect(made).toContain('In this file')
    expect(made).not.toContain('builder')
    const none = inLive('t-none', null, <LivePackView slug="t-none">builder</LivePackView>)
    expect(none).toContain('data-live-pack="arrange"')
    expect(none).toContain('Generate the bid pack')
    expect(none).toContain('builder')
  })

  it('says the pack changed after an edit in this session', () => {
    expect(inLive('t-stale', files(wirePdf()), <LivePackView slug="t-stale">builder</LivePackView>)).not.toContain('Changed since this file was made')
    packFileStore.bump('t-stale')
    expect(inLive('t-stale', files(wirePdf()), <LivePackView slug="t-stale">builder</LivePackView>)).toContain('Changed since this file was made')
  })
})

/** Two picked jobs (with stored work orders) for one requirement, and one without a stored order. */
function picks(): PastWorkCriterion[] {
  const pick = (id: string, url: string | null) => ({
    job: {
      jobId: id,
      client: 'Ministry of Imaginary Affairs',
      clientShort: 'MoIA',
      clientType: 'central-govt',
      orderNo: `WO/${id}`,
      orderDate: '2024-03-12',
      services: [],
      files: [{ sha256: 'a'.repeat(64), fileName: `WO ${id}.pdf`, part: 1, pages: null, docKind: 'work-order', isPrimary: true, ext: 'pdf', url }],
      certificates: [],
    },
    service: null,
    score: 9,
    title: `Social media for Campaign ${id}`,
    value: { amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null },
    meets: 'yes',
    reasons: [],
    warnings: [],
    order: { sha256: 'a'.repeat(64), fileName: `WO ${id}.pdf`, url, page: 1 },
    certificate: null,
    certificateInOrderFile: false,
  })
  const c = normalizeCriterion({
    key: '0123456789abcdef',
    source: 'eligibility',
    text: 'Similar work: three works of Rs 3 Cr each',
    pageClause: 'p. 12',
    spec: { label: 'x', families: [], minValueInr: null, valueScope: 'order', since: null, clientTypes: [], count: 3, needsCertificate: false, keywords: [] },
    picks: [pick('J1', 'https://assets.example.com/j1.pdf'), pick('J2', 'https://assets.example.com/j2.pdf'), pick('J3', null)],
    alternatives: [],
    shortfall: 0,
    notes: [],
    pinned: [],
    removed: [],
    edited: false,
  })
  if (!c) throw new Error('fixture did not normalize')
  return [c]
}

describe('DocumentsTab', () => {
  beforeEach(() => {
    // PrintHost makes its print root with document.createElement on first render.
    vi.stubGlobal('document', { createElement: () => ({ id: '', remove() {} }) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    for (const b of BUNDLES) pastWorkPicks.set(b.feed.id, null)
  })

  const SUB = { list: '', pack: '&sub=pack', work: '&sub=past-work', team: '&sub=team' }
  const renderTab = (data: DemoData, view: keyof typeof SUB, bundle = BUNDLES[0]) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={data}>
        <DemoStoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[`/demo/t/${bundle.feed.id}?tab=documents${SUB[view]}`]}>
              <DocumentsTab bundle={bundle} onGo={noop} />
            </MemoryRouter>
          </ToastProvider>
        </DemoStoreProvider>
      </DataCtx.Provider>,
    )

  it('static mode: no file strip and no past-work section, even with picks known for the tender', () => {
    for (const bundle of BUNDLES) {
      pastWorkPicks.set(bundle.feed.id, picks())
      for (const v of ['list', 'pack'] as const) {
        const html = renderTab(STATIC_DATA, v, bundle)
        expect(html).not.toContain('Generate the bid pack')
        expect(html).not.toContain('Bid pack file')
        expect(html).not.toContain('Experience: work orders and completion certificates')
        expect(html).not.toContain('from Past work')
      }
    }
  })

  it('live, no file yet: a plain "No bid pack file yet" with Generate, never browser-drawn pages', () => {
    const html = renderTab(liveData(BUNDLES[0].feed.id, null), 'pack')
    expect(html).toContain('Generate the bid pack')
    expect(html).toContain('data-file-wait="none"')
    expect(html).toContain('No bid pack file yet')
    expect(html).not.toContain('Live preview')
    expect(html).not.toContain('data-pack-key=')
  })

  it('live, with a file: the file instead of the preview, and the stale note after a change', () => {
    const b = BUNDLES[1]
    const data = liveData(b.feed.id, files(wirePdf({ copy: 'review', toInsert: [{ key: 'doc:x', title: 'Solvency certificate', reason: 'No file attached' }] })))
    const html = renderTab(data, 'pack', b)
    expect(html).toContain('Review copy')
    expect(html).toContain('In this file')
    expect(html).not.toContain('Live preview')
    expect(html).not.toContain('Changed since this file was made')
    packFileStore.bump(b.feed.id)
    expect(renderTab(data, 'pack', b)).toContain('Changed since this file was made')
  })

  it('sub-views: the documents first by default; Past work and Team only in their own; the bid pack in its own', () => {
    const b = BUNDLES[1]
    const data = liveData(b.feed.id, files(wirePdf()))
    const shown = (html: string, panel: 'work' | 'team') => !html.includes(`data-sub-panel="${panel}" hidden=""`)
    const list = renderTab(data, 'list', b)
    expect(list).toContain('data-documents-sub="docs"')
    expect(list).toContain('aria-label="Documents"')
    expect(list).not.toContain('data-pack-file=')
    // the panels stay mounted (they hold the picks the list reads) but out of sight
    expect(shown(list, 'work')).toBe(false)
    expect(shown(list, 'team')).toBe(false)
    expect(list.indexOf('aria-label="Documents"')).toBeLessThan(list.indexOf('data-past-work'))

    const work = renderTab(data, 'work', b)
    expect(work).toContain('data-documents-sub="work"')
    expect(shown(work, 'work')).toBe(true)
    expect(shown(work, 'team')).toBe(false)
    expect(work).not.toContain('aria-label="Documents"')
    expect(work).not.toContain('data-pack-file=')

    const team = renderTab(data, 'team', b)
    expect(shown(team, 'team')).toBe(true)
    expect(shown(team, 'work')).toBe(false)
    expect(team).not.toContain('aria-label="Documents"')

    const pack = renderTab(data, 'pack', b)
    expect(pack).toContain('data-pack-file=')
    expect(pack).toContain('In this file')
    expect(pack).not.toContain('aria-label="Documents"')
    expect(shown(pack, 'work')).toBe(false)
  })

  it('sub-views: the switch names all four in live mode with the open one pressed, and two in static mode', () => {
    const b = BUNDLES[1]
    const live = renderTab(liveData(b.feed.id, files(wirePdf())), 'team', b)
    for (const v of ['docs', 'work', 'team', 'pack']) expect(live).toContain(`data-sub-view="${v}"`)
    expect(live).toMatch(/data-sub-view="team" aria-pressed="true"/)
    expect(live).toMatch(/data-sub-view="docs" aria-pressed="false"/)
    // the made file's pages sit on the Bid pack switch (an amber dot once the pack changed since)
    expect(live).toMatch(/data-sub-status="(count|changed)" title="12 pages/)
    // and the documents still without a file on the Documents switch
    expect(live).toMatch(/data-sub-status="open" title="\d+ documents still need a file"/)
    const fixed = renderTab(STATIC_DATA, 'work', b)
    expect(fixed).toContain('data-documents-sub="docs"')
    expect(fixed).toContain('data-sub-view="pack"')
    expect(fixed).not.toContain('data-sub-view="work"')
    expect(fixed).not.toContain('data-sub-view="team"')
    expect(fixed).not.toContain('data-sub-panel')
  })

  it('live: a document the file prints a "To be inserted" page for needs its file, with Attach file on its row and in the preview', () => {
    const b = BUNDLES[0]
    const draft = buildItems(b, STATIC_DATA.company.repository, undefined).find((i) => i.kind === 'doc' && i.status === 'draft' && !i.generatedBy)
    if (!draft) throw new Error('the sample tender has no draft row')
    const count = (html: string) => Number(/(\d+) missing/.exec(html)?.[1])
    const plain = renderTab(liveData(b.feed.id, files(wirePdf())), 'list', b)
    const marked = renderTab(liveData(b.feed.id, files(wirePdf({ copy: 'review', toInsert: [{ key: draft.key, title: draft.title, reason: 'Not drafted yet' }] }))), 'list', b)
    // one more document counts as missing, in the header and on the Documents switch
    expect(count(marked)).toBe(count(plain) + 1)
    expect(marked).toContain(`aria-label="Attach a file for ${draft.title.replace(/&/g, '&amp;')} (PDF or image)"`)
    expect(plain).not.toContain(`aria-label="Attach a file for ${draft.title.replace(/&/g, '&amp;')} (PDF or image)"`)
    // static mode never reads the file: the row stays a draft
    expect(count(renderTab(STATIC_DATA, 'list', b))).toBe(count(plain))
  })

  it('the document list and its preview are the first thing under the header and the strip', () => {
    const b = BUNDLES[0]
    const html = renderTab(liveData(b.feed.id, files(wirePdf())), 'list', b)
    const strip = html.indexOf('data-submit-strip=')
    const list = html.indexOf('aria-label="Documents"')
    expect(strip).toBeGreaterThan(-1)
    expect(list).toBeGreaterThan(strip)
    expect(html.indexOf('data-preview-header')).toBeGreaterThan(list)
    // nothing long in between: no Past work, no Team, no expanded checklist
    const between = html.slice(strip, list)
    expect(between).not.toContain('data-past-work')
    expect(between).not.toContain('data-team')
    expect(between).not.toContain('data-strip-row')
    // the preview header is short: title, tags, actions; anything longer is closed behind Details
    expect(html).toContain('data-preview-actions')
    expect(html).not.toMatch(/data-preview-details="true"(?! hidden)|<div id="[^"]+" data-preview-details/)
  })

  it('live, with past work picked: one row for the section, and the rows it stands in for read Generated in the pack', () => {
    const b = BUNDLES[0]
    pastWorkPicks.set(b.feed.id, picks())
    const html = renderTab(liveData(b.feed.id, null), 'list', b)
    expect(html).toContain('Experience: work orders and completion certificates')
    expect(html).toContain('2 jobs · from Past work')
    expect(html).toContain('· Generated in the pack')
    expect(html.match(/Experience: work orders and completion certificates<\/span>/g) ?? []).toHaveLength(1)
    // without picks, no section
    pastWorkPicks.set(b.feed.id, null)
    const plain = renderTab(liveData(b.feed.id, null), 'list', b)
    expect(plain).not.toContain('from Past work')
    expect(plain).not.toContain('· Generated in the pack')
  })
})

describe('the Past work panel bid pack line', () => {
  const criteria = picks()
  const view = (pack: PastWorkPackLine | undefined, state: PastWorkState = { ...INITIAL_PAST_WORK, answeredKey: 'k', criteria }) =>
    renderToStaticMarkup(
      <PastWorkView
        state={state}
        loading={false}
        facets={null}
        openBlocks={NO_BLOCK_CHOICES}
        onBlocks={noop}
        onRetry={noop}
        onSave={noop}
        onDismiss={noop}
        pack={pack}
      />,
    )
  const line = (over: Partial<PastWorkPackLine> = {}): PastWorkPackLine => ({ jobs: 2, leftOut: 1, hasFile: true, stale: false, busy: false, onUpdate: noop, ...over })

  it('says picked jobs go into the bid pack with their work orders and certificates, and how many are in', () => {
    const html = view(line())
    expect(html).toContain('data-past-work-pack')
    expect(html).toContain('Picked jobs go into the bid pack with their work orders and completion certificates')
    expect(html).toContain('2 jobs in')
    expect(html).toContain('1 picked job stays out: its work order is not stored')
    expect(html).not.toContain('Update the file')
    expect(view(line({ jobs: 0, leftOut: 0 }))).toContain('none in yet')
  })

  it('after a change, offers Update the file when a file was made', () => {
    const html = view(line({ stale: true }))
    expect(html).toContain('The bid pack changed since its file was made.')
    expect(html).toContain('Update the file')
    expect(view(line({ stale: true, hasFile: false }))).not.toContain('Update the file')
    expect(view(line({ stale: true, busy: true }))).toContain('Updating…')
  })

  it('once the made file matches the pack, says how many picked jobs the file holds when that differs', () => {
    const fewer = view(line({ jobs: 10, leftOut: 0, inFile: 9 }))
    expect(fewer).toContain('9 of 10 jobs in the file')
    expect(fewer).toContain('notes say why')
    const same = view(line({ jobs: 2, leftOut: 0, inFile: 2 }))
    expect(same).toContain('2 jobs in')
    expect(same).not.toContain('in the file')
    expect(view(line({ jobs: 2, leftOut: 0, inFile: null }))).not.toContain('in the file')
  })

  it('has no line without the prop, while loading, or without a requirement', () => {
    expect(view(undefined)).not.toContain('data-past-work-pack')
    expect(view(line(), { ...INITIAL_PAST_WORK })).not.toContain('data-past-work-pack')
    expect(view(line(), { ...INITIAL_PAST_WORK, answeredKey: 'k', criteria: [] })).not.toContain('data-past-work-pack')
  })
})

// ── Before you submit, and the downloads row ───────────────────────────────

describe('the submission checklist', () => {
  const checklist: SubmissionChecklist = {
    items: [
      { id: 'sign', kind: 'sign_every_page', title: 'Sign every page', detail: '', keys: [] },
      { id: 'compliance:1', kind: 'compliance', title: 'Not in the compliance statement: ISO 9001 certificate', detail: 'Assessed as Partially Compliant.', keys: [] },
      { id: 'compliance:2', kind: 'compliance', title: 'Not in the compliance statement: Three similar works', detail: '', keys: [] },
      { id: 'later', kind: 'not-yet-known' as never, title: 'A kind this screen does not know', detail: '', keys: [] },
    ],
    counts: { sign_every_page: 1, compliance: 2, 'not-yet-known': 1 },
  }
  const html = renderToStaticMarkup(
    <DataCtx.Provider value={{ ...STATIC_DATA, live: true, getExtras: (id) => (id === 't-check' ? { ...NO_EXTRAS, checklist } : undefined) }}>
      <SubmissionPanel slug="t-check" items={[]} version="v1" />
    </DataCtx.Provider>,
  )

  it('lists the requirements left out of the compliance statement under a plain heading', () => {
    expect(html).toContain('Not in the compliance statement<span')
    expect(html).toContain('Not in the compliance statement: ISO 9001 certificate')
    expect(html).toContain('Not in the compliance statement: Three similar works')
  })

  it('counts the steps it lists, and only those', () => {
    expect(html).toContain('3 steps')
    expect(html).not.toContain('A kind this screen does not know')
    expect(html).toContain('1 signatures · 2 not in the compliance statement')
  })
})

describe('the downloads row', () => {
  const pdf = wirePdf({
    copy: 'review',
    toInsert: [{ key: 'doc:PAN', title: 'PAN card', reason: 'No file attached' }],
    manifest: [
      ...wirePdf().manifest,
      { key: 'doc:PAN', title: 'PAN card', startPage: 13, endPage: 13, attached: false },
      { key: 'doc:GST', title: 'GST certificate', startPage: 14, endPage: 15, attached: true },
    ],
    pages: 15,
  })
  const html = renderToStaticMarkup(
    <DataCtx.Provider value={{ ...liveData('t-dl', files(pdf)), clockFrozen: false }}>
      <ToastProvider>
        <PackDownloads slug="t-dl" contentsOpen />
      </ToastProvider>
    </DataCtx.Provider>,
  )

  it('lists the contents in plain words, with the past jobs under their section and no internal keys', () => {
    expect(html).toContain('Contents · 5')
    expect(html).not.toContain('Manifest')
    expect(html).not.toContain('sys:pastwork')
    expect(html).not.toContain('doc:GST')
    expect(html).toContain('Work orders and certificates')
    expect(html).toContain('MoIA: Social media for Campaign J1')
    expect(html).toContain('To be inserted')
    expect(html).toContain('Attached file')
    expect(html).toContain('Typed page')
    expect(html).not.toContain('cover page')
  })

  it('says when the file was made only when that means something', () => {
    expect(html).toContain('Bid pack file made 6 Dec')
    const frozen = renderToStaticMarkup(
      <DataCtx.Provider value={{ ...liveData('t-dl', files(pdf)), clockFrozen: true }}>
        <ToastProvider>
          <PackDownloads slug="t-dl" />
        </ToastProvider>
      </DataCtx.Provider>,
    )
    expect(frozen).toContain('Latest bid pack file · 15 pages')
  })
})
