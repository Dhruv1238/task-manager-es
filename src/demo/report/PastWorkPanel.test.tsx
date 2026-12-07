import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HiveApiError, fetchJobFacets, fetchPastWork, savePastWorkChoice } from '../api/client'
import type { JobFacets, PastWorkCriterion, ProofSpec } from '../api/types'
import { BUNDLES } from '../data/index'
import { DataCtx, STATIC_DATA } from '../data/useData'
import {
  INITIAL_PAST_WORK,
  NO_BLOCK_CHOICES,
  commitChoice,
  normalizeCriterion,
  pastWorkReducer,
  pinBody,
  removeBody,
  swapBody,
  type BlockChoices,
  type PastWorkAction,
  type PastWorkState,
} from '../lib/pastWork'
import { DemoStoreProvider } from '../state/DemoStore'
import { ToastProvider } from '../ui/Toast'
import DocumentsTab from './DocumentsTab'
import { AlternativeRow, PastWorkPanel, PastWorkView, PickCard } from './PastWorkPanel'

// Server-side renders (no DOM, no effects): the panel's states and markup, the
// Documents tab in both modes, and the save round trip through the real client
// with fetch mocked. Every client, order and amount is made up.

vi.mock('./PastWorkPanel', async (importOriginal) => {
  const real = await importOriginal<typeof import('./PastWorkPanel')>()
  return { ...real, PastWorkPanel: vi.fn(real.PastWorkPanel) }
})

const KEY = '0123456789abcdef'

function wireJob(id: string, over: Record<string, unknown> = {}) {
  return {
    jobId: id,
    client: 'Ministry of Imaginary Affairs',
    clientShort: 'MoIA',
    clientType: 'central-govt',
    jobTitle: `Campaign ${id}`,
    orderDate: '2024-03-12',
    place: 'New Delhi',
    amountInr: '23305000',
    services: [],
    files: [],
    certificates: [],
    ...over,
  }
}

function wirePick(id: string, over: Record<string, unknown> = {}) {
  return {
    job: wireJob(id),
    service: {
      family: 'social-media-digital',
      label: 'Social media & digital',
      evidence: 'line-item',
      whatWasDone: 'Ran the official handles through the summit week',
      valueInr: '6000000',
      page: 4,
    },
    score: 9.5,
    title: `Social media & digital for Campaign ${id}`,
    value: { amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null },
    meets: 'yes',
    reasons: ['Line item in the order'],
    warnings: [],
    order: { sha256: 'a'.repeat(64), fileName: 'WO Campaign.pdf', url: 'https://assets.example.com/wo.pdf#page=4', page: 4 },
    certificate: null,
    certificateInOrderFile: false,
    ...over,
  }
}

function wireCriterion(over: Record<string, unknown> = {}) {
  return {
    key: KEY,
    source: 'eligibility',
    text: 'Similar work: three works of Rs 3 Cr each for Govt clients in the last three financial years',
    pageClause: 'p. 12, cl. 4.2',
    spec: {
      label: 'Similar work',
      families: ['social-media-digital'],
      minValueInr: '30000000',
      valueScope: 'service',
      since: '2023-04-01',
      clientTypes: ['central-govt', 'state-govt', 'psu', 'autonomous-body'],
      count: 3,
      needsCertificate: true,
      keywords: [],
    },
    picks: [
      wirePick('J0000000001', {
        value: {
          amountInr: '6000000',
          basis: 'excl-gst',
          scope: 'service',
          text: 'Rs 60,00,000 (excl. GST)',
          compositeNote: 'part of a composite work order of total value Rs 2,33,05,000 (excl. GST)',
        },
        certificate: {
          sha256: 'b'.repeat(64),
          fileName: 'Completion MoIA.pdf',
          url: 'https://assets.example.com/cc.pdf#page=1',
          kind: 'completion',
          date: '2024-04-04',
          match: 'strong',
          namesService: true,
        },
        warnings: ['Value basis (GST) not stated on the order', 'Order older than the window'],
      }),
      wirePick('J0000000002', {
        meets: 'unverified',
        warnings: ['No client certificate on file', 'Amount uncertain in the scan'],
      }),
    ],
    alternatives: [
      wirePick('J0000000003', { title: 'Digital campaign for the Make-Believe Expo', meets: 'no', warnings: ['Client type does not match'] }),
      wirePick('J0000000004', { title: 'Influencer drive for Fictional Fest' }),
    ],
    shortfall: 1,
    notes: ['2 jobs meet every condition; the buyer asks for 3'],
    pinned: ['J0000000002'],
    removed: ['J0000000009'],
    edited: false,
    ...over,
  }
}

const criterion = (over: Record<string, unknown> = {}): PastWorkCriterion => {
  const c = normalizeCriterion(wireCriterion(over))
  if (!c) throw new Error('fixture did not normalize')
  return c
}

const ready = (criteria: PastWorkCriterion[], over: Partial<PastWorkState> = {}): PastWorkState => ({
  ...INITIAL_PAST_WORK,
  answeredKey: 'k',
  criteria,
  ...over,
})

const noop = () => {}

function view(state: PastWorkState, opts: { loading?: boolean; facets?: JobFacets | null; openBlocks?: BlockChoices } = {}) {
  return renderToStaticMarkup(
    <PastWorkView
      state={state}
      loading={opts.loading ?? false}
      facets={opts.facets ?? null}
      openBlocks={opts.openBlocks ?? NO_BLOCK_CHOICES}
      onBlocks={noop}
      onRetry={noop}
      onSave={noop}
      onDismiss={noop}
    />,
  )
}

/** Each requirement block's markup, in order. */
const blocks = (html: string): string[] => html.split('<section tabindex="-1"').slice(1)
/** The block's header button. */
const toggle = (block: string): string => block.match(/<button type="button"[^>]*aria-expanded="(?:true|false)"[^>]*>/)?.[0] ?? ''

const failed = (status: number, message: string): PastWorkState => ({ ...INITIAL_PAST_WORK, answeredKey: 'k', loadError: { status, message } })

const fetchMock = () => vi.spyOn(globalThis, 'fetch')
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ── The Documents tab ──────────────────────────────────────────────────────

describe('DocumentsTab', () => {
  beforeEach(() => {
    vi.mocked(PastWorkPanel).mockClear()
    // PrintHost makes its print root with document.createElement on first render.
    vi.stubGlobal('document', { createElement: () => ({ id: '', remove() {} }) })
  })

  const renderTab = (live: boolean, view: 'list' | 'pack', bundle = BUNDLES[0]) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={{ ...STATIC_DATA, live }}>
        <DemoStoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[`/demo/t/${bundle.feed.id}?tab=documents${view === 'pack' ? '&sub=pack' : ''}`]}>
              <DocumentsTab bundle={bundle} onGo={noop} />
            </MemoryRouter>
          </ToastProvider>
        </DemoStoreProvider>
      </DataCtx.Provider>,
    )

  it('never renders the panel or fetches in static mode, in either view of any tender', () => {
    const spy = fetchMock()
    for (const bundle of BUNDLES) {
      for (const v of ['list', 'pack'] as const) {
        const html = renderTab(false, v, bundle)
        expect(html).not.toContain('data-past-work')
        expect(html).not.toContain('Past work')
      }
    }
    expect(PastWorkPanel).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('renders the panel in live mode under the bid pack in the Bid pack view, so the file comes first', () => {
    const pack = renderTab(true, 'pack')
    expect(PastWorkPanel).toHaveBeenCalledTimes(1)
    expect(vi.mocked(PastWorkPanel).mock.calls[0][0]).toEqual({ tenderId: BUNDLES[0].feed.id })
    expect(pack.indexOf('data-past-work')).toBeGreaterThan(-1)
    expect(pack.indexOf('Generate the bid pack')).toBeGreaterThan(-1)
    expect(pack.indexOf('data-past-work')).toBeGreaterThan(pack.indexOf('Generate the bid pack'))
    expect(pack.indexOf('data-past-work')).toBeGreaterThan(pack.indexOf('Live preview'))
  })

  it('renders the panel in live mode in the list view too, where the tab opens', () => {
    const list = renderTab(true, 'list')
    expect(PastWorkPanel).toHaveBeenCalledTimes(1)
    expect(vi.mocked(PastWorkPanel).mock.calls[0][0]).toEqual({ tenderId: BUNDLES[0].feed.id })
    expect(list.indexOf('data-past-work')).toBeGreaterThan(list.indexOf('aria-label="Documents view"'))
    expect(list).not.toContain('Live preview')
  })
})

// ── The panel ──────────────────────────────────────────────────────────────

describe('PastWorkPanel', () => {
  it('starts by loading and fetches nothing while rendering', () => {
    const spy = fetchMock()
    const html = renderToStaticMarkup(
      <DataCtx.Provider value={{ ...STATIC_DATA, live: true }}>
        <PastWorkPanel tenderId="estic" />
      </DataCtx.Provider>,
    )
    expect(html).toContain('Finding past work for this tender')
    expect(html).toContain('aria-busy="true"')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('PastWorkView states', () => {
  it('shows a quiet notice when past work is not loaded or the archive is off', () => {
    const notLoaded = view(failed(503, 'past work not loaded'))
    expect(notLoaded).toContain('Past work is not loaded yet')
    expect(notLoaded).toContain('Check again')
    expect(notLoaded).not.toContain('role="alert"')
    expect(view(failed(503, 'archive not configured'))).toContain('The archive is not set up on this service')
    expect(view(failed(503, 'archive unreachable (is the VPN connected?)'))).toContain('office VPN')
    expect(view(failed(404, 'Not Found'))).toContain('no past-work picker')
  })

  it('shows busy and slow answers inline with a retry', () => {
    const busy = view(failed(503, 'archive busy, retry shortly'))
    expect(busy).toContain('role="alert"')
    expect(busy).toContain('The archive is busy')
    expect(busy).toContain('Retry')
    const slow = view(failed(504, 'archive query timed out'))
    expect(slow).toContain('The archive took too long to answer')
    expect(slow).toContain('Retry')
    const other = view(failed(500, 'archive query failed'))
    expect(other).toContain('Past work did not load')
    expect(other).toContain('archive query failed')
  })

  it('keeps the requirements on screen when a reload fails', () => {
    const html = view(ready([criterion()], { loadError: { status: 504, message: 'archive query timed out' } }))
    expect(html).toContain('took too long')
    expect(html).toContain('Campaign J0000000001')
  })

  it('says so when the tender has no experience requirement', () => {
    const html = view(ready([]))
    expect(html).toContain('no experience requirement that asks for past work')
    expect(html).toContain('no experience requirement found')
  })
})

describe('a requirement block', () => {
  const html = view(ready([criterion()]))

  it('shows the requirement, its page and the count against what is needed', () => {
    expect(html).toContain('Eligibility')
    expect(html).toContain('three works of Rs 3 Cr each')
    expect(html).toContain('p. 12, cl. 4.2')
    expect(html).toContain('2 of 3 needed')
    expect(html).toContain('2 jobs meet every condition; the buyer asks for 3')
    expect(html).toContain('1 requirement · 1 short of proof')
  })

  it('shows the filter as one line, with its chips behind "Change"', () => {
    const summary = html.match(/<span data-filter-summary[^>]*>(.*?)<\/span>/)?.[1] ?? ''
    expect(summary).toBe('Social media &amp; digital · min ₹3 Cr (this service) · since 1 Apr 2023 · Govt / PSU clients · certificate needed')
    const change = html.match(/<button type="button" aria-expanded="false" aria-controls="([^"]+)"[^>]*>Change<\/button>/)
    expect(change).toBeTruthy()
    // The chips are in the page, closed, under the id the button names.
    expect(html).toMatch(new RegExp(`<div id="${change?.[1]}" hidden="">.*?role="group" aria-label="What to look for"`))
  })

  it('shows the filter as chips', () => {
    expect(html).toContain('Looking for')
    expect(html).toContain('aria-label="Remove Social media &amp; digital"')
    expect(html).toContain('Min Rs 3,00,00,000 · this service')
    expect(html).toContain('Since 1 Apr 2023')
    expect(html).toContain('Govt / PSU clients')
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*Certificate needed/)
    expect(html).toContain('+ Kind of work')
    expect(html).not.toContain('Edited by you')
  })

  it('shows a pick: title, client and date, value as sent, what was done and the order page', () => {
    expect(html).toContain('Social media &amp; digital for Campaign J0000000001')
    expect(html).toContain('MoIA')
    expect(html).toContain('title="Ministry of Imaginary Affairs"')
    expect(html).toContain('12 Mar 2024')
    expect(html).toContain('Rs 60,00,000 (excl. GST)')
    expect(html).toContain('value of this service, part of a composite work order of total value Rs 2,33,05,000 (excl. GST)')
    expect(html).toContain('Ran the official handles through the summit week')
    expect(html).toContain('line item in the order')
    expect(html).toContain('href="https://assets.example.com/wo.pdf#page=4"')
    expect(html).toContain('Open order at p. 4')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('shows the certificate line, and puts certificate warnings there rather than in the list', () => {
    expect(html).toContain('Completion certificate · 4 Apr 2024')
    expect(html).toContain('names this service')
    expect(html).toContain('href="https://assets.example.com/cc.pdf#page=1"')
    expect(html).toContain('No client certificate on file')
    const lists = html.match(/<ul[^>]*aria-label="Warnings"[^>]*>.*?<\/ul>/g) ?? []
    expect(lists.join('')).toContain('Value basis (GST) not stated on the order')
    expect(lists.join('')).toContain('Amount uncertain in the scan')
    expect(lists.join('')).not.toContain('No client certificate on file')
  })

  it('marks a job the reviewer added and one that is not verified', () => {
    expect(html).toContain('Added by you')
    expect(html).toContain('Not verified')
    expect(html).toContain('Does not meet')
  })

  it('offers Remove and Swap on picks and Add on alternatives, by name', () => {
    expect(html).toContain('aria-label="Remove Social media &amp; digital for Campaign J0000000001"')
    expect(html).toContain('aria-label="Swap Social media &amp; digital for Campaign J0000000001"')
    expect(html).toMatch(/<button type="button" data-alternatives="true"[^>]*>.*?2 alternatives<\/button>/)
    expect(html).toContain('aria-label="Add Digital campaign for the Make-Believe Expo"')
    expect(html).toContain('1 warning')
    expect(html).toContain('1 job removed by you.')
    expect(html).toContain('Put it back')
  })

  it('prints the value text exactly as the service sent it, one click away, and the short figure on the card', () => {
    const odd = criterion({
      picks: [wirePick('J1', { value: { amountInr: '12345678', basis: 'unknown', scope: 'order', text: 'Rs 1,23,45,678 (as printed)', compositeNote: null } })],
      alternatives: [],
    })
    const out = view(ready([odd]))
    // The value row of the details is the service's text, untouched.
    const line = out.match(/<p data-value-line[^>]*>(.*?)<\/p>/)?.[1].replace(/<[^>]+>/g, '') ?? ''
    expect(line).toBe('Rs 1,23,45,678 (as printed) · order value')
    // The card itself carries the amount in the house format, with the printed text on hover.
    const facts = out.match(/<span data-job-facts[^>]*>.*?<\/span><\/span>/)?.[0] ?? ''
    expect(facts).toContain('>₹1.23 Cr<')
    expect(facts).toContain('title="Rs 1,23,45,678 (as printed) · order value"')
    expect(facts).not.toContain('order value<')
    // No amount from the service: its text stands on the card too.
    const textOnly = criterion({ picks: [wirePick('J1', { value: { amountInr: null, basis: 'unknown', scope: 'order', text: 'Rs 9 lakh (approx.)', compositeNote: null } })], alternatives: [] })
    expect(view(ready([textOnly])).match(/<span data-job-facts[^>]*>.*?<\/span><\/span>/)?.[0]).toContain('>Rs 9 lakh (approx.)<')
  })

  it('never links an order that is not stored or not http', () => {
    const c = criterion({ picks: [wirePick('J1', { order: { sha256: 'a'.repeat(64), fileName: 'x.pdf', url: 'javascript:alert(1)', page: 2 } })], alternatives: [] })
    const out = view(ready([c]))
    expect(out).not.toContain('javascript:')
    expect(out).toContain('order not stored')
    expect(out).toContain('No other job matches this filter.')
  })

  it('shows a certificate printed in the order file', () => {
    const c = criterion({
      picks: [
        wirePick('J1', {
          job: wireJob('J1', { embeddedCertificate: { kind: 'completion', issued_by: 'Directorate of Make-Believe', date: '2024-05-02', names_families: ['social-media-digital'], page: 2 } }),
          certificateInOrderFile: true,
        }),
      ],
    })
    expect(view(ready([c]))).toContain('Completion certificate in the order file · issued by Directorate of Make-Believe · 2 May 2024 · p. 2')
  })

  it('points to the alternatives when nothing qualifies, and offers to undo an edited filter', () => {
    const out = view(ready([criterion({ picks: [], edited: true, shortfall: 3 })]))
    expect(out).toContain('No job meets this requirement yet')
    expect(out).toContain('0 of 3 needed')
    expect(out).toContain('Edited by you')
    expect(out).toContain('Use the tender&#x27;s wording')
  })

  it('marks a pick that meets every condition with a green Meets pill', () => {
    expect(html).toMatch(/class="[^"]*pill-success[^"]*"><span[^>]*>Meets<\/span>/)
    expect(html).toMatch(/class="[^"]*pill-warn[^"]*"><span[^>]*>Not verified<\/span>/)
    expect(html).toMatch(/class="[^"]*pill-danger[^"]*"><span[^>]*>Does not meet<\/span>/)
  })

  it('shows why a pick qualifies as ticks on the card, with its warnings below them', () => {
    const c = criterion({
      picks: [wirePick('J1', { reasons: ['Social media & digital is a line item in the order.', 'Order dated 12 Mar 2024, within the window.'], warnings: ['Amount uncertain in the scan'] })],
    })
    const out = view(ready([c]))
    expect(out).not.toContain('Why HIVE picked it')
    const ticks = out.match(/<ul aria-label="Why it qualifies"[^>]*>.*?<\/ul>/)?.[0] ?? ''
    expect(ticks).toContain('Social media &amp; digital is a line item in the order.')
    expect(ticks).toContain('Order dated 12 Mar 2024, within the window.')
    expect(ticks.match(/<li/g)).toHaveLength(2)
    expect(out.indexOf('aria-label="Why it qualifies"')).toBeLessThan(out.indexOf('aria-label="Warnings"'))
    expect(out.lastIndexOf('Amount uncertain in the scan')).toBeGreaterThan(out.indexOf('within the window.'))
  })

  it('puts the work order number before the date in the meta line', () => {
    const c = criterion({ picks: [wirePick('J1', { job: wireJob('J1', { orderNo: 'MoIA/2024/0420' }) })], alternatives: [] })
    const out = view(ready([c]))
    expect(out).toMatch(/WO No\. MoIA\/2024\/0420<\/span><span aria-hidden="true" class="text-fg-faint">·<\/span><span class="shrink-0">12 Mar 2024<\/span>/)
    expect(view(ready([criterion()]))).not.toContain('WO No.')
  })

  it('says who issued a linked certificate', () => {
    const c = criterion({
      picks: [
        wirePick('J1', {
          certificate: { sha256: 'b'.repeat(64), fileName: 'CC.pdf', url: null, kind: 'completion', date: '2024-04-04', match: 'strong', namesService: false, issuedBy: 'MoIA' },
        }),
      ],
    })
    expect(view(ready([c]))).toContain('Completion certificate · issued by MoIA · 4 Apr 2024')
  })

  it('opens the other job file a certificate is printed in, by the link the service sends', () => {
    // The job's own file list is empty: the link can only come from embeddedCertificateFile.
    const c = criterion({
      picks: [
        wirePick('J1', {
          job: wireJob('J1', { embeddedCertificate: { kind: 'completion', issuedBy: 'MoIA', date: '2024-05-02', namesFamilies: [], page: 3, inFile: 'CC scan.pdf' } }),
          certificateInOrderFile: false,
          embeddedCertificateFile: { sha256: 'c'.repeat(64), fileName: 'CC scan.pdf', url: 'https://assets.example.com/cc-scan.pdf#page=3', page: 3 },
        }),
      ],
    })
    const out = view(ready([c]))
    expect(out).toContain('Completion certificate in CC scan.pdf · issued by MoIA · 2 May 2024 · p. 3')
    expect(out).toContain('href="https://assets.example.com/cc-scan.pdf#page=3"')
    expect(out).toContain('aria-label="Open certificate: CC scan.pdf (opens in a new tab)"')
  })

  it('links nothing the service did not link, even when a job file has the named file name', () => {
    const files = [{ sha256: 'c'.repeat(64), fileName: 'CC scan.pdf', part: 0, isPrimary: false, ext: 'pdf', url: 'https://assets.example.com/cc-scan.pdf' }]
    const c = criterion({
      picks: [
        wirePick('J1', {
          job: wireJob('J1', { files, embeddedCertificate: { kind: 'completion', page: 3, inFile: 'CC scan.pdf' } }),
          certificateInOrderFile: false,
          embeddedCertificateFile: null,
        }),
      ],
    })
    const out = view(ready([c]))
    expect(out).toContain('Completion certificate in CC scan.pdf · p. 3')
    expect(out).not.toContain('cc-scan.pdf')
    expect(out).not.toContain('Open certificate')
  })

  it('opens a certificate printed in the order file at its own page', () => {
    const c = criterion({
      picks: [
        wirePick('J1', {
          job: wireJob('J1', { embeddedCertificate: { kind: 'completion', issuedBy: 'MoIA', page: 7 } }),
          certificateInOrderFile: true,
          embeddedCertificateFile: { sha256: 'a'.repeat(64), fileName: 'WO Campaign.pdf', url: 'https://assets.example.com/wo.pdf#page=7', page: 7 },
        }),
      ],
    })
    const out = view(ready([c]))
    expect(out).toContain('Completion certificate in the order file · issued by MoIA · p. 7')
    expect(out).toContain('href="https://assets.example.com/wo.pdf#page=7"')
    expect(out).toContain('aria-label="Open certificate: WO Campaign.pdf (opens in a new tab)"')
  })

  it('counts against the number the service says is needed', () => {
    // The spec says 3; the service's own count wins.
    const out = view(ready([criterion({ needed: 2, shortfall: 1 })]))
    expect(out).toContain('1 of 2 needed · 1 short')
    expect(out).not.toContain('of 3 needed')
  })

  it('says a requirement the service could not work out is not worked out, never "1 of 1 needed"', () => {
    const note = 'Past work could not be worked out for this requirement; reload to try again.'
    const out = view(ready([criterion({ needed: 0, shortfall: 0, picks: [], alternatives: [], notes: [note] })]))
    expect(out).toContain('Not worked out')
    expect(out).not.toMatch(/of \d+ needed/)
    expect(out).toContain(note)
    expect(out).toContain('1 requirement · 1 not worked out')
    expect(out).not.toContain('all covered')
  })

  it('words Add by what it does: in place of the lowest automatic pick, or on top', () => {
    const over = {
      picks: [wirePick('J0000000001'), wirePick('J0000000002')],
      pinned: ['J0000000002'],
      alternatives: [wirePick('J0000000003', { title: 'Qualifying alternative', meets: 'yes' }), wirePick('J0000000004', { title: 'Unchecked alternative', meets: 'unverified' })],
    }
    const out = view(ready([criterion(over)]))
    expect(out).not.toContain('already picked stay')
    expect(out).toMatch(/aria-label="Add Qualifying alternative" title="Add it in place of the lowest automatic pick"/)
    expect(out).toMatch(/aria-label="Add Unchecked alternative" title="Add it on top of the picks"/)
    // Every pick added by the reviewer: nothing automatic to replace.
    const allPinned = view(ready([criterion({ ...over, pinned: ['J0000000001', 'J0000000002'] })]))
    expect(allPinned).toMatch(/aria-label="Add Qualifying alternative" title="Add it on top of the picks"/)
  })

  it('shows reasons of any wording as plain ticks', () => {
    const reasons = ['Another copy of this order is on file.', 'Certificate printed in the order file.', 'Another copy of this order is on file.', 'A reason worded in a way never seen before']
    const out = view(ready([criterion({ picks: [wirePick('J1', { reasons })], alternatives: [] })]))
    const ticks = out.match(/<ul aria-label="Why it qualifies"[^>]*>.*?<\/ul>/)?.[0] ?? ''
    expect(ticks.match(/<li/g)).toHaveLength(4)
    expect(ticks.match(/<svg/g)).toHaveLength(4)
    for (const r of reasons) expect(ticks).toContain(r)
    expect(out.split('Another copy of this order is on file.')).toHaveLength(3)
  })

  it('reads the value line cleanly when there is no composite note', () => {
    const line = (value: Record<string, unknown>) =>
      view(ready([criterion({ picks: [wirePick('J1', { value })], alternatives: [] })])).match(/<p data-value-line[^>]*>(.*?)<\/p>/)?.[1] ?? ''
    const text = (html: string) => html.replace(/<[^>]+>/g, '')
    const service = line({ amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: null })
    expect(text(service)).toBe('Rs 60,00,000 (excl. GST) · value of this service')
    const order = line({ amountInr: '23305000', basis: 'incl-gst', scope: 'order', text: 'Rs 2,33,05,000 (incl. GST)', compositeNote: '  ' })
    expect(text(order)).toBe('Rs 2,33,05,000 (incl. GST) · order value')
    const composite = line({ amountInr: '6000000', basis: 'excl-gst', scope: 'service', text: 'Rs 60,00,000 (excl. GST)', compositeNote: 'part of a composite work order of total value Rs 2,33,05,000 (excl. GST)' })
    expect(text(composite)).toBe('Rs 60,00,000 (excl. GST) · value of this service, part of a composite work order of total value Rs 2,33,05,000 (excl. GST)')
    expect(text(line({ text: '', scope: 'none', compositeNote: null }))).toBe('Value not on file')
    for (const t of [service, order].map(text)) expect(t).not.toMatch(/[·,;:–—-]\s*$/)
  })

  it('reads a minimum with no kind of work as applying to the whole order', () => {
    const c = criterion({ spec: { ...wireCriterion().spec, families: [], valueScope: 'service' } })
    const out = view(ready([c]))
    expect(out).toContain('Min Rs 3,00,00,000 · whole order')
    expect(out).toContain('Any kind of work')
  })

  it('uses the service labels and job counts for the kind-of-work options', () => {
    const facets: JobFacets = {
      available: true,
      total: 40,
      families: [
        { id: 'social-media-digital', label: 'Social media & digital', jobs: 31 },
        { id: 'pr', label: 'PR & media relations', jobs: 12 },
      ],
      clientTypes: [],
      firstYear: 2015,
      lastYear: 2026,
    }
    const out = view(ready([criterion()]), { facets })
    expect(out).toContain('PR &amp; media relations (12)')
    expect(out).not.toContain('Event management')
  })

  it('sets the pills in the title line, after the title, on picks and alternatives', () => {
    // one line holds the title (cut to fit, whole on hover) and its pills, which never shrink away
    const titleLine = (html: string, title: string) => html.match(new RegExp(`<div data-title-line[^>]*>(?:(?!</div>).)*${title}(?:(?!</div>).)*</div>`))?.[0] ?? ''
    const added = titleLine(html, 'Social media &amp; digital for Campaign J0000000002')
    expect(added).toMatch(/<h3[^>]*truncate[^>]*title="Social media &amp; digital for Campaign J0000000002">Social media &amp; digital for Campaign J0000000002<\/h3>.*Added by you.*Not verified/)
    const alternative = titleLine(html, 'Digital campaign for the Make-Believe Expo')
    expect(alternative).toMatch(/Digital campaign for the Make-Believe Expo<\/span>.*Does not meet/)
  })

  it('says so on an alternative whose value is not on file', () => {
    const blank = { amountInr: null, basis: 'unknown', scope: 'none', text: '', compositeNote: null }
    const out = view(ready([criterion({ picks: [], alternatives: [wirePick('J0000000005', { title: 'Unpriced alternative', value: blank })] })]))
    expect(out).toContain('value not on file')
  })
})

describe('what a block shows before anything is opened', () => {
  const html = view(ready([criterion()]))
  /** Each picked job's card, in order. */
  const cards = (out: string): string[] => out.split('<article data-pick').slice(1).map((c) => c.slice(0, c.indexOf('</article>')))
  /** The card with its closed details taken out: what is in sight. */
  const inSight = (card: string) => card.replace(/<div id="[^"]+" hidden="" data-pick-details="true">.*$/, '')

  it('keeps a picked job to two lines: title and Meets, then client, year and value', () => {
    const [first] = cards(html)
    const seen = inSight(first)
    expect(seen).toContain('Social media &amp; digital for Campaign J0000000001')
    expect(seen).toMatch(/pill-success[^>]*><span[^>]*>Meets/)
    const facts = seen.match(/<span data-job-facts[^>]*>(.*?)<\/span><\/span>/)?.[1].replace(/<[^>]+>/g, '|') ?? ''
    expect(facts.split('|').filter(Boolean)).toEqual(['MoIA', '2024', '₹60 L'])
    // No sentence in the closed card: the line item, certificate details and checks wait behind "Why it fits".
    for (const hiddenFact of ['Ran the official handles', 'line item in the order', 'Completion certificate · 4 Apr 2024', 'Line item in the order', 'New Delhi']) {
      expect(seen).not.toContain(hiddenFact)
      expect(first).toContain(hiddenFact)
    }
  })

  it('opens the proof from small buttons, and swaps and removes from icon buttons with a name and a tip', () => {
    const seen = inSight(cards(html)[0])
    expect(seen).toMatch(/<a href="https:\/\/assets\.example\.com\/wo\.pdf#page=4"[^>]*aria-label="Open order at p\. 4: WO Campaign\.pdf \(opens in a new tab\)"[^>]*>.*?Order<\/a>/)
    expect(seen).toMatch(/<a href="https:\/\/assets\.example\.com\/cc\.pdf#page=1"[^>]*aria-label="Open certificate: Completion MoIA\.pdf \(opens in a new tab\)"[^>]*>.*?Certificate<\/a>/)
    expect(seen).toMatch(/<button[^>]*title="Swap for an alternative"[^>]*aria-label="Swap Social media &amp; digital for Campaign J0000000001"[^>]*><svg/)
    expect(seen).toMatch(/<button[^>]*aria-label="Remove Social media &amp; digital for Campaign J0000000001"[^>]*title="Remove from the picks"[^>]*><svg/)
  })

  it('holds the details behind "Why it fits", closed, under the id the button names', () => {
    for (const card of cards(html)) {
      const why = card.match(/<button type="button" data-why="true" aria-expanded="false" aria-controls="([^"]+)"[^>]*>Why it fits/)
      expect(why).toBeTruthy()
      expect(card).toContain(`<div id="${why?.[1]}" hidden="" data-pick-details="true">`)
    }
    const details = cards(html)[0].match(/data-pick-details="true">(.*)$/)?.[1] ?? ''
    expect(details.match(/<dt[^>]*>(.*?)<\/dt>/g)?.map((d) => d.replace(/<[^>]+>/g, ''))).toEqual(['Order', 'Value', 'Work', 'Certificate', 'Checks', 'To check'])
  })

  it('opens the details when asked to start open', () => {
    const c = criterion()
    const open = renderToStaticMarkup(<PickCard pick={c.picks[0]} pinned={false} busy={false} alternatives={[]} onRemove={noop} onSwap={noop} detailsOpen />)
    expect(open).toMatch(/data-why="true" aria-expanded="true"/)
    expect(open).toMatch(/<div id="[^"]+" data-pick-details="true">/)
    expect(open).not.toContain('hidden=""')
  })

  it('never folds a warning away: the first is on the card in words, the rest as a count that opens them', () => {
    const [first, second] = cards(html).map(inSight)
    const cautions = (seen: string) => seen.match(/<span data-cautions[^>]*>.*?<\/span>(?:<button.*?<\/button>)?<\/span>/)?.[0] ?? ''
    expect(cautions(first)).toContain('title="Value basis (GST) not stated on the order">Value basis (GST) not stated on the order<')
    expect(cautions(first)).toMatch(/<button[^>]*aria-expanded="false"[^>]*title="Order older than the window"[^>]*>\+1 more<\/button>/)
    expect(cautions(second)).toContain('No client certificate on file')
    // A job with nothing to check has no amber line at all.
    const clean = view(ready([criterion({ picks: [wirePick('J1')], alternatives: [] })]))
    expect(clean).not.toContain('data-cautions')
    // One warning: said in full, no count.
    const one = view(ready([criterion({ picks: [wirePick('J1', { warnings: ['Value worked out, not printed on the order.'] })], alternatives: [] })]))
    expect(inSight(cards(one)[0])).toContain('Value worked out, not printed on the order.')
    expect(one).not.toContain('more</button>')
  })

  it('keeps the alternatives closed behind their count, one line each when open', () => {
    const toggle = html.match(/<button type="button" data-alternatives="true" aria-expanded="(true|false)" aria-controls="([^"]+)"/)
    expect(toggle?.[1]).toBe('false')
    expect(html).toContain(`<div id="${toggle?.[2]}" hidden="" class="w-full">`)
    const row = renderToStaticMarkup(
      <ul>
        <AlternativeRow pick={criterion().alternatives[0]} busy={false} addTitle="Add it on top of the picks" onAdd={noop} />
      </ul>,
    )
    expect(row).toMatch(/<span class="[^"]*truncate[^"]*" title="Digital campaign for the Make-Believe Expo">/)
    expect(row.match(/data-job-facts/g)).toHaveLength(1)
    expect(row).toMatch(/aria-expanded="false"[^>]*title="Client type does not match"[^>]*>.*?1 warning<\/button>/)
    // closed, an alternative's warnings are a count; the list comes on demand
    expect(row).not.toContain('aria-label="Warnings"')
  })

  it('starts the alternatives open when nothing is picked, since adding one is the next step', () => {
    const out = view(ready([criterion({ picks: [], shortfall: 3 })]))
    expect(out).toMatch(/data-alternatives="true" aria-expanded="true"/)
    expect(out).toMatch(/<div id="[^"]+" class="w-full"><ul/)
  })

  it('says the whole panel in one short line', () => {
    const intro = html.match(/<p class="[^"]*truncate[^"]*">(.*?)<\/p>/)?.[1] ?? ''
    expect(intro).toBe('Past jobs picked as proof for each experience requirement.')
  })
})

describe('requirement blocks, open and closed', () => {
  const req = (i: number, shortfall: number) =>
    criterion({ key: String(i).padStart(16, '0'), text: `Requirement ${i}: similar works for imaginary clients`, shortfall, notes: [] })
  /** Shortfalls by block: blocks 2 and 4 are short of proof. */
  const many = (n: number) => Array.from({ length: n }, (_, i) => req(i + 1, i % 2 === 1 ? 1 : 0))
  const body = (block: string) => block.match(/<div id="([^"]+)"( hidden="")? class="sm:pl-7.5">/)

  const state = (block: string) => {
    const head = toggle(block)
    const b = body(block)
    return {
      expanded: /aria-expanded="true"/.test(head),
      hidden: Boolean(b?.[2]),
      controls: head.match(/aria-controls="([^"]+)"/)?.[1],
      bodyId: b?.[1],
    }
  }

  it('opens every block when there are four requirements or fewer, short of proof or not', () => {
    const html = view(ready(many(4)))
    const all = blocks(html)
    expect(all).toHaveLength(4)
    for (const b of all) expect(state(b)).toMatchObject({ expanded: true, hidden: false })
    expect(all[0]).toContain('3 of 3 needed')
    expect(all[1]).toContain('2 of 3 needed · 1 short')
  })

  it('with more than four, opens the blocks short of proof and closes the rest, each with its one-line summary', () => {
    const html = view(ready(many(10)))
    const all = blocks(html)
    expect(all).toHaveLength(10)
    all.forEach((b, i) => {
      const short = i % 2 === 1
      expect(state(b)).toMatchObject({ expanded: short, hidden: !short })
      expect(b).toContain(short ? '2 of 3 needed · 1 short' : '3 of 3 needed')
      // The requirement itself is always in sight, the closed ones in two lines.
      expect(b).toContain(`Requirement ${i + 1}: similar works`)
    })
    expect(html).toContain('10 requirements · 5 short of proof')
  })

  it('opens a block the service could not work out', () => {
    const failed = criterion({ key: 'f'.repeat(16), text: 'Requirement F', needed: 0, shortfall: 0, picks: [], alternatives: [], notes: ['Past work could not be worked out for this requirement; reload to try again.'] })
    const all = blocks(view(ready([...many(5), failed])))
    expect(state(all[5])).toMatchObject({ expanded: true, hidden: false })
    expect(all[5]).toContain('Not worked out')
  })

  it('opens and closes from a keyboard-reachable button that names the body it controls', () => {
    for (const b of blocks(view(ready(many(6))))) {
      const s = state(b)
      expect(toggle(b)).toMatch(/^<button type="button"/)
      expect(toggle(b)).not.toMatch(/tabindex="-1"|disabled/)
      expect(s.controls).toBeTruthy()
      expect(s.controls).toBe(s.bodyId)
      // The summary is the button's description.
      const described = toggle(b).match(/aria-describedby="([^"]+)"/)?.[1]
      expect(b).toContain(`id="${described}" data-block-summary`)
    }
  })

  it("keeps the reviewer's choice per criterion key over the default", () => {
    const criteria = many(6)
    const openBlocks = { [criteria[0].key]: true, [criteria[1].key]: false }
    const all = blocks(view(ready(criteria), { openBlocks }))
    expect(state(all[0])).toMatchObject({ expanded: true, hidden: false })
    expect(state(all[1])).toMatchObject({ expanded: false, hidden: true })
    // The others follow their defaults.
    expect(state(all[2]).expanded).toBe(false)
    expect(state(all[3]).expanded).toBe(true)
  })

  it('gives every block its whole requirement on hover, since open or closed it shows two lines of it', () => {
    const all = blocks(view(ready(many(6))))
    expect(all[0]).toContain('title="Requirement 1: similar works for imaginary clients"')
    expect(all[1]).toContain('title="Requirement 2: similar works for imaginary clients"')
    for (const b of all) expect(b).toMatch(/data-requirement-text="short"[^>]*class="[^"]*line-clamp-2/)
  })

  it('offers "Show requirement" only for wording too long for two lines, outside the header button', () => {
    expect(view(ready(many(2)))).not.toContain('Show requirement')
    const long = criterion({ text: `Similar work: ${'three works of Rs 3 Cr each for Govt clients in the last three financial years; '.repeat(3)}` })
    const b = blocks(view(ready([long])))[0]
    const more = b.match(/<button type="button" aria-pressed="false" aria-controls="([^"]+)"[^>]*>Show requirement<\/button>/)
    expect(more).toBeTruthy()
    // It names the wording it opens, and sits after the header button (never inside it).
    expect(b).toContain(`id="${more?.[1]}" data-requirement-text="short"`)
    expect(b.indexOf('Show requirement')).toBeGreaterThan(b.indexOf('</button>'))
  })

  it('does not close a block when a save leaves it no longer short', () => {
    const criteria = many(6)
    let s = pastWorkReducer(INITIAL_PAST_WORK, { type: 'loaded', key: 'k', criteria })
    expect(state(blocks(view(s))[1]).expanded).toBe(true)
    const answer = criterion({ key: criteria[1].key, text: criteria[1].text, shortfall: 0, notes: [] })
    s = pastWorkReducer(s, { type: 'saved', key: answer.key, criterion: answer })
    const b = blocks(view(s))[1]
    expect(b).toContain('3 of 3 needed')
    expect(state(b)).toMatchObject({ expanded: true, hidden: false })
  })

  it('keeps a failed save in sight when its block is closed', () => {
    const criteria = many(6)
    const key = criteria[0].key
    const html = view(ready(criteria, { saveErrors: { [key]: { failure: { status: 503, message: 'archive busy, retry shortly' }, body: pinBody(criteria[0], 'J0000000004') } } }))
    const b = blocks(html)[0]
    expect(state(b).hidden).toBe(true)
    expect(b.indexOf('role="alert"')).toBeGreaterThan(-1)
    expect(b.indexOf('role="alert"')).toBeLessThan(b.indexOf('hidden=""'))
  })

  it('offers Open all and Close all once there is more than one requirement', () => {
    expect(view(ready(many(2)))).toMatch(/aria-label="All requirements".*Open all.*Close all/)
    expect(view(ready(many(1)))).not.toContain('Open all')
  })
})

describe('context entries', () => {
  const note = (key: string, text: string, over: Record<string, unknown> = {}) =>
    wireCriterion({ key, text, isRequirement: false, considered: 0, picks: [], alternatives: [], shortfall: 0, notes: [], pinned: [], removed: [], ...over })

  it('lists them together, collapsed, as text only, and counts requirements only', () => {
    const criteria = [
      criterion({ isRequirement: true, considered: 57 }),
      criterion(note('1111111111111111', 'Project value requirement: Not specified.')),
      // A context entry that arrived with a pick still shows text only.
      criterion(note('2222222222222222', 'JV-executed experience is counted in proportion to the share.', { picks: [wirePick('J0000000077', { title: 'Should not show' })] })),
    ]
    const out = view(ready(criteria))
    expect(out).toContain('1 requirement · 1 short of proof')
    expect(out).toContain('aria-label="Eligibility requirement 1 of 1"')
    expect(out).toContain('57 jobs looked at')
    expect(out).toMatch(/aria-expanded="false"[^>]*>Other experience notes \(2\)/)
    const notes = out.slice(out.indexOf('data-past-work-context'))
    expect(notes).toMatch(/<div id="[^"]+" hidden=""/)
    expect(notes).toContain('Project value requirement: Not specified.')
    expect(notes).toContain('JV-executed experience is counted in proportion to the share.')
    expect(out).not.toContain('Should not show')
    expect(notes).not.toContain('Remove')
    expect(notes).not.toContain('needed')
    expect(out.match(/Picked for the bid/g)).toHaveLength(1)
  })

  it('says there is nothing to prove when every entry is context, and still lists the notes', () => {
    const out = view(ready([criterion(note('1111111111111111', 'Time window: Not specified.'))]))
    expect(out).toContain('no experience requirement that asks for past work')
    expect(out).toContain('no experience requirement found')
    expect(out).toContain('Other experience notes (1)')
    expect(out).not.toContain('Picked for the bid')
  })
})

describe('saving', () => {
  it('marks the block busy and keeps its controls focusable while a save runs', () => {
    const c = criterion()
    const html = view(ready([c], { saving: { [KEY]: pinBody(c, 'J0000000004') } }))
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('Saving…')
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-label="Add Influencer drive for Fictional Fest"/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*aria-label="Add/)
  })

  it('shows a failed save inline with Retry and Dismiss', () => {
    const c = criterion()
    const body = pinBody(c, 'J0000000004')
    const html = view(ready([c], { saveErrors: { [KEY]: { failure: { status: 503, message: 'archive busy, retry shortly' }, body } } }))
    expect(html).toContain('role="alert"')
    expect(html).toContain('The archive is busy')
    expect(html).toContain('Retry')
    expect(html).toContain('Dismiss')
    expect(html).toContain('Campaign J0000000001')
  })

  it('keeps the old block after a failed save and says nothing was saved', async () => {
    const before = criterion()
    fetchMock().mockResolvedValue(json({ detail: 'archive query timed out' }, 504))
    let state = ready([before])
    const dispatch = (a: PastWorkAction) => {
      state = pastWorkReducer(state, a)
    }
    await commitChoice((b) => savePastWorkChoice('estic', KEY, b), KEY, removeBody(before, 'J0000000001'), dispatch)
    expect(state.criteria?.[0]).toBe(before)
    const html = view(state)
    expect(html).toContain('The archive took too long to answer')
    expect(html).toContain('Nothing was saved.')
    expect(html).toContain('aria-label="Remove Social media &amp; digital for Campaign J0000000001"')
    expect(html).toContain('Retry')
  })

  it('offers Reload rather than Dismiss when a save got no readable answer', () => {
    const c = criterion()
    const body = removeBody(c, 'J0000000001')
    const html = view(ready([c], { saveErrors: { [KEY]: { failure: { status: 0, message: 'Could not reach the HIVE service' }, body } } }))
    expect(html).toContain('This page cannot tell whether that change was saved')
    expect(html).toContain('Retry')
    expect(html).toContain('Reload')
    expect(html).not.toContain('Dismiss')
  })

  it('never sends a label, even when a spec carrying one reaches the client', async () => {
    const spy = fetchMock().mockResolvedValue(json(wireCriterion({ edited: true })))
    const c = criterion({ edited: true, spec: { ...wireCriterion().spec, label: 'y'.repeat(4500) } })
    const spec: ProofSpec = c.spec
    await savePastWorkChoice('estic', KEY, { pinned: [], removed: [], spec })
    await commitChoice((b) => savePastWorkChoice('estic', KEY, b), KEY, pinBody(c, 'J0000000004'), noop)
    for (const [, init] of spy.mock.calls) {
      const sent = JSON.parse(String(init?.body))
      expect(sent.spec).not.toBeNull()
      expect(sent.spec).not.toHaveProperty('label')
      expect(sent.spec.families).toEqual(['social-media-digital'])
    }
  })

  it('sends Swap as one PUT that removes the named pick and pins the other', async () => {
    const before = criterion()
    const spy = fetchMock().mockResolvedValue(json(wireCriterion({ pinned: ['J0000000002', 'J0000000004'], removed: ['J0000000009', 'J0000000001'] })))
    await commitChoice((b) => savePastWorkChoice('estic', KEY, b), KEY, swapBody(before, 'J0000000001', 'J0000000004'), noop)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(spy.mock.calls[0][1]?.body))).toEqual({
      pinned: ['J0000000002', 'J0000000004'],
      removed: ['J0000000009', 'J0000000001'],
      spec: null,
    })
  })

  it('sends Add through the PUT and re-renders from the answer', async () => {
    const before = criterion()
    const answer = wireCriterion({
      picks: [wirePick('J0000000002'), wirePick('J0000000004', { title: 'Influencer drive for Fictional Fest' }), wirePick('J0000000001')],
      alternatives: [wirePick('J0000000003')],
      pinned: ['J0000000002', 'J0000000004'],
      shortfall: 0,
      notes: [],
    })
    const spy = fetchMock().mockResolvedValue(json(answer))
    let state = ready([before])
    const dispatch = (a: PastWorkAction) => {
      state = pastWorkReducer(state, a)
    }
    const body = pinBody(before, 'J0000000004')
    await commitChoice((b) => savePastWorkChoice('estic', KEY, b), KEY, body, dispatch)

    const [url, init] = spy.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/tenders\/estic\/past-work\/0123456789abcdef$/)
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ pinned: ['J0000000002', 'J0000000004'], removed: ['J0000000009'], spec: null })

    const html = view(state)
    expect(html).toContain('3 of 3 needed')
    expect(html).toContain('Saved')
    const picked = html.slice(html.indexOf('Picked for the bid'), html.indexOf('data-alternatives'))
    expect(picked).toContain('Influencer drive for Fictional Fest')
    expect(picked).toContain('Social media &amp; digital for Campaign J0000000001')
    expect(html).toContain('1 alternative<')
  })
})

// ── The client ─────────────────────────────────────────────────────────────

describe('past-work client', () => {
  it('fetches the tender listing and the facets', async () => {
    const spy = fetchMock().mockResolvedValueOnce(json({ criteria: [] })).mockResolvedValueOnce(json({ available: true }))
    await expect(fetchPastWork('psb 2026/7')).resolves.toEqual({ criteria: [] })
    await fetchJobFacets()
    expect(String(spy.mock.calls[0][0])).toMatch(/\/api\/tenders\/psb%202026%2F7\/past-work$/)
    expect(spy.mock.calls[0][1]?.method).toBeUndefined()
    expect(String(spy.mock.calls[1][0])).toMatch(/\/api\/archive\/jobs\/facets$/)
  })

  it('PUTs a choice as JSON', async () => {
    const spy = fetchMock().mockResolvedValue(json(wireCriterion()))
    const body = { pinned: ['J1'], removed: [], spec: null }
    await savePastWorkChoice('estic', 'a/b', body)
    const [url, init] = spy.mock.calls[0]
    expect(String(url)).toMatch(/\/past-work\/a%2Fb$/)
    expect(init?.method).toBe('PUT')
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual(body)
  })

  it('raises the service detail with its status', async () => {
    fetchMock().mockResolvedValue(json({ detail: 'past work not loaded' }, 503))
    const err = await fetchPastWork('estic').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HiveApiError)
    expect(err).toMatchObject({ status: 503, message: 'past work not loaded' })
  })
})
