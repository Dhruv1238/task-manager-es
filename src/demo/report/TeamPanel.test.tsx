import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HiveApiError, fetchTeam, saveTeam } from '../api/client'
import type { TeamListing } from '../api/types'
import { BUNDLES } from '../data/index'
import { DataCtx, NO_EXTRAS, STATIC_DATA, type DemoData } from '../data/useData'
import { NO_BLOCK_CHOICES } from '../lib/pastWork'
import { teamPicks } from '../lib/packTeam'
import {
  INITIAL_TEAM,
  ROLES_TARGET,
  addRoleBody,
  commitTeamChoice,
  normalizeTeam,
  pinBody,
  removeBody,
  swapBody,
  teamReducer,
  type TeamAction,
  type TeamState,
} from '../lib/team'
import { SENSITIVE, forbiddenDocs, wireListing, wirePerson, wireRole } from '../lib/teamFixtures'
import { isTeamRow } from '../pack/model'
import { DemoStoreProvider } from '../state/DemoStore'
import { ToastProvider } from '../ui/Toast'
import DocumentsTab from './DocumentsTab'
import { AlternativeRow, PersonCard, TeamPanel, TeamView, type TeamPackLine } from './TeamPanel'

// Server-side renders (no DOM, no effects) of the live Team panel: its states, a role block, a
// person card and the alternatives, saving, the privacy of what it shows, the save round trip
// through the real client with fetch mocked, and the team section in the Documents tab and the
// bid pack preview. Every person, tender and document is invented.

vi.mock('./TeamPanel', async (importOriginal) => {
  const real = await importOriginal<typeof import('./TeamPanel')>()
  return { ...real, TeamPanel: vi.fn(real.TeamPanel) }
})

const noop = () => {}

const listingOf = (over: Record<string, unknown> = {}): TeamListing => normalizeTeam(wireListing(over))
const ready = (listing: TeamListing, over: Partial<TeamState> = {}): TeamState => ({ ...INITIAL_TEAM, answeredKey: 'k', listing, ...over })
const failed = (status: number, message: string): TeamState => ({ ...INITIAL_TEAM, answeredKey: 'k', loadError: { status, message } })

function view(state: TeamState, opts: { loading?: boolean; pack?: TeamPackLine } = {}) {
  return renderToStaticMarkup(
    <TeamView state={state} loading={opts.loading ?? false} openBlocks={NO_BLOCK_CHOICES} onBlocks={noop} onRetry={noop} onSave={noop} onDismiss={noop} pack={opts.pack} />,
  )
}

/** Each role block's markup, in order. */
const blocks = (html: string): string[] => html.split('<section tabindex="-1"').slice(1)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const fetchMock = () => vi.spyOn(globalThis, 'fetch')
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ── The Documents tab ──────────────────────────────────────────────────────

describe('DocumentsTab', () => {
  beforeEach(() => {
    vi.mocked(TeamPanel).mockClear()
    // PrintHost makes its print root with document.createElement on first render.
    vi.stubGlobal('document', { createElement: () => ({ id: '', remove() {} }) })
  })
  afterEach(() => {
    for (const b of BUNDLES) teamPicks.set(b.feed.id, null)
  })

  const live: DemoData = { ...STATIC_DATA, live: true, getExtras: () => ({ ...NO_EXTRAS }) }
  const renderTab = (data: DemoData, v: 'list' | 'pack', bundle = BUNDLES[0]) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={data}>
        <DemoStoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[`/demo/t/${bundle.feed.id}?tab=documents${v === 'pack' ? '&sub=pack' : ''}`]}>
              <DocumentsTab bundle={bundle} onGo={noop} />
            </MemoryRouter>
          </ToastProvider>
        </DemoStoreProvider>
      </DataCtx.Provider>,
    )
  // a tender whose checklist asks for resumes of key resources
  const withTeamRows = BUNDLES.find((b) => b.assessment.documentChecklist.some(isTeamRow)) ?? BUNDLES[0]

  it('never renders the panel, the section or fetches in static mode, even with people known for the tender', () => {
    const spy = fetchMock()
    for (const bundle of BUNDLES) {
      teamPicks.set(bundle.feed.id, listingOf().roles)
      for (const v of ['list', 'pack'] as const) {
        const html = renderTab(STATIC_DATA, v, bundle)
        expect(html).not.toContain('data-team')
        expect(html).not.toContain('Proposed team and CVs')
        expect(html).not.toContain('from Team')
        expect(html).not.toContain('Person P001')
      }
    }
    expect(TeamPanel).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })

  it('renders the panel in live mode beside Past work, in both views', () => {
    for (const v of ['list', 'pack'] as const) {
      vi.mocked(TeamPanel).mockClear()
      const html = renderTab(live, v)
      expect(TeamPanel).toHaveBeenCalledTimes(1)
      expect(vi.mocked(TeamPanel).mock.calls[0][0]).toEqual({ tenderId: BUNDLES[0].feed.id })
      expect(html.indexOf('data-past-work')).toBeGreaterThan(-1)
      expect(html.indexOf('data-team="true"')).toBeGreaterThan(html.indexOf('data-past-work'))
    }
  })

  it('with people picked: one row for the section, and the rows it stands in for read Generated in the pack', () => {
    const b = withTeamRows
    teamPicks.set(b.feed.id, listingOf().roles)
    const html = renderTab(live, 'list', b)
    expect(html.match(/Proposed team and CVs<\/span>/g) ?? []).toHaveLength(1)
    expect(html).toContain('2 people · from Team')
    expect(html).toContain('· Generated in the pack')
    // without picks, no section
    teamPicks.set(b.feed.id, null)
    const plain = renderTab(live, 'list', b)
    expect(plain).not.toContain('Proposed team and CVs')
    expect(plain).not.toContain('· Generated in the pack')
  })

  it("draws the team table in the bid pack preview from the picks, with print-fit lines only", () => {
    const b = withTeamRows
    const listing = listingOf()
    teamPicks.set(b.feed.id, listing.roles)
    const html = renderTab(live, 'pack', b)
    const preview = html.slice(html.indexOf('Live preview'))
    expect(preview).toContain('Proposed team')
    expect(preview).toMatch(/<th[^>]*>Experience \(years\)<\/th>/)
    expect(preview).toContain('Person P001')
    expect(preview).toContain('Project Head cum Team Leader')
    expect(preview).toContain('Senior Manager, Events')
    expect(preview).toContain('MBA (Marketing)')
    expect(preview).toContain('6+')
    // nothing internal is printed: no warnings, reasons, bid history, confidence or links
    for (const p of listing.roles.flatMap((r) => [...r.picks, ...r.alternatives])) {
      for (const line of [...p.reasons, ...p.warnings, ...p.history.last.map((x) => x.tender), p.years.basis]) expect(preview).not.toContain(line)
    }
    expect(preview).not.toContain('Full staff record')
    expect(preview).not.toContain('assets.example.com')
    for (const [what, value] of Object.entries(SENSITIVE)) expect(html, what).not.toContain(value)
  })
})

// ── The panel ──────────────────────────────────────────────────────────────

describe('TeamPanel', () => {
  it('starts by loading and fetches nothing while rendering', () => {
    const spy = fetchMock()
    const html = renderToStaticMarkup(
      <DataCtx.Provider value={{ ...STATIC_DATA, live: true }}>
        <TeamPanel tenderId="estic" />
      </DataCtx.Provider>,
    )
    expect(html).toContain('Finding people for this tender')
    expect(html).toContain('aria-busy="true"')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('TeamView states', () => {
  it('shows the quiet "not available" note when the routes are missing, the tender has no report or the archive is off', () => {
    for (const [status, message] of [
      [404, 'Not Found'],
      [409, 'tender has no report yet'],
      [503, 'people not loaded'],
      [503, 'archive not configured'],
      [503, 'archive unreachable (is the VPN connected?)'],
      [503, 'something new'],
    ] as const) {
      const html = view(failed(status, message))
      expect(html, message).toContain('Team suggestions are not available right now')
      expect(html, message).toContain('Check again')
      expect(html, message).not.toContain('role="alert"')
      expect(html, message).toContain('Team suggestions are not available right now</span>')
    }
    expect(view(failed(404, 'Not Found'))).not.toContain('HIVE said')
    expect(view(failed(503, 'archive unreachable (is the VPN connected?)'))).toContain('office VPN')
  })

  it('shows busy, slow and other failures inline with a retry', () => {
    const busy = view(failed(503, 'archive busy, retry shortly'))
    expect(busy).toContain('role="alert"')
    expect(busy).toContain('The archive is busy')
    expect(view(failed(504, 'archive query timed out'))).toContain('The archive took too long to answer')
    const other = view(failed(500, 'boom'))
    expect(other).toContain('Team suggestions did not load')
    expect(other).toContain('boom')
  })

  it('keeps the roles on screen when a reload fails', () => {
    const html = view(ready(listingOf(), { loadError: { status: 504, message: 'archive query timed out' } }))
    expect(html).toContain('took too long')
    expect(html).toContain('Person P001')
  })
})

describe('a role block', () => {
  const html = view(ready(listingOf()))
  const [lead, writer] = blocks(html)

  it("shows the tender's wording, where it is asked, the family and the count against what is needed", () => {
    expect(html).toContain('2 roles · 1 short')
    expect(lead).toContain('From the tender')
    expect(lead).toContain('Project Head cum Team Leader')
    expect(lead).toContain('p. 18, cl. 5.3')
    expect(lead).toContain('Team leader</span>')
    expect(lead).toContain('1 of 1 needed')
    expect(writer).toContain('1 of 2 needed · 1 short')
  })

  it('says what the role asks in one line, with its chips behind "Change"', () => {
    const ask = (block: string) => block.match(/<span data-ask-summary[^>]*>(.*?)<\/span>/)?.[1] ?? ''
    expect(ask(lead)).toBe('1 person · min 10 years · Postgraduate in mass communication')
    expect(ask(writer)).toBe('2 people · min 3 years · any degree')
    const change = lead.match(/<button type="button" aria-expanded="false" aria-controls="([^"]+)"[^>]*>Change<\/button>/)
    expect(change).toBeTruthy()
    // The chips are in the page, closed, under the id the button names.
    expect(lead).toMatch(new RegExp(`<div id="${change?.[1]}" hidden="">.*?role="group" aria-label="What the role asks"`))
  })

  it('shows what the role asks as editable chips, with the tender\'s own degree wording', () => {
    expect(lead).toContain('Asks for')
    for (const chip of ['1 person', 'Min 10 years', 'Postgraduate in mass communication']) expect(lead).toMatch(new RegExp(`aria-expanded="false"[^>]*><span class="truncate">${chip}</span>`))
    expect(lead).toContain('The tender says: <span class="text-fg-muted">Master&#x27;s degree in mass communication or MBA</span>')
    expect(writer).toContain('2 people')
    expect(writer).toContain('Min 3 years')
    expect(writer).toContain('Any degree')
    expect(html).not.toContain('Edited by you')
  })

  it('shows a picked person: designation, years and basis, degree and its proof, bids, CV and certificates', () => {
    expect(lead).toContain('Person P001')
    expect(text(lead)).toContain('Senior Manager, Events · Events · New Delhi')
    expect(text(lead)).toContain('12 years · stated 10 years in 2024')
    expect(text(lead)).toContain('MBA (Marketing) proof on file')
    expect(lead).toContain('Proposed in 4 past bids')
    expect(lead).toContain('Make-Believe Expo 2026 · Oct 2026 · Team Leader · 11 years stated')
    expect(lead).toContain('CV on file')
    expect(lead).toMatch(/<a href="https:\/\/assets\.example\.com\/staff\/P001-cv\.pdf"[^>]*title="Open the CV of Person P001 at p\. 1-2"[^>]*aria-label="Open the CV of Person P001 \(opens in a new tab\)"[^>]*>.*?CV<\/a>/)
    expect(text(lead)).toContain('CV on file p. 1-2')
    expect(lead).toContain('href="https://assets.example.com/staff/P001-mba.pdf"')
    expect(text(lead)).toContain('Experience letter, Imaginary Events Pvt Ltd (not stored)')
    expect(lead).toContain('Full staff record')
    expect(writer).toContain('no proof on file')
    expect(writer).toContain('6.5 years')
  })

  it('shows why a person fits as ticks, and offers Remove and Swap by name', () => {
    const ticks = lead.match(/<ul aria-label="Why they fit"[^>]*>.*?<\/ul>/)?.[0] ?? ''
    expect(ticks).toContain('Proposed as team leader in 4 past bids')
    expect(ticks.match(/<li/g)).toHaveLength(2)
    expect(lead).toContain('aria-label="Remove Person P001"')
    expect(lead).toContain('aria-label="Swap Person P001"')
    expect(writer).toMatch(/aria-disabled="true"[^>]*title="No alternative to swap in"[^>]*aria-label="Swap Person P004"/)
  })

  it('lists the alternatives with their staff-list and CV labels, warnings on demand, and Add', () => {
    expect(lead).toMatch(/<button type="button" data-alternatives="true"[^>]*>.*?2 alternatives<\/button>/)
    expect(lead).toContain('Partly meets')
    expect(lead).toContain('Not on the staff list')
    expect(lead).toContain('Known from past bids')
    expect(lead).toContain('CV from a past bid')
    expect(lead).toContain('CV to collect')
    expect(lead).toContain('Years not known')
    expect(lead).toContain('2 warnings')
    expect(lead).toContain('aria-label="Add Person P002"')
    expect(writer).toContain('Nobody else in the staff records fits this role.')
  })

  it('offers to remove the role, and to add one from the family list', () => {
    expect(lead).toContain('aria-label="Remove the role Project Head cum Team Leader"')
    expect(html).toContain('+ Add a role')
    expect(html).toMatch(/<option value="graphic_design">Graphic designer<\/option>/)
  })
})

describe('what a role shows before anything is opened', () => {
  const checks = ['Known only from past bids (no staff folder)', 'Degree not proved by a certificate on file', 'No CV on file']
  const listing = listingOf({
    roles: [
      wireRole('aaaaaaaaaaaa', { picks: [wirePerson('P001', { warnings: checks }), wirePerson('P005', { name: 'Person P005' }), wirePerson('P006', { name: 'Person P006' })], needed: 3, covered: 3 }),
      wireRole('bbbbbbbbbbbb', { role: 'Content Writer', family: 'content_writer', familyLabel: 'Content writer' }),
    ],
  })
  const html = view(ready(listing))
  const [lead, writer] = blocks(html)
  /** The role's row: everything before its body. */
  const row = (block: string) => block.slice(0, block.search(/<div id="[^"]+"( hidden="")? class="sm:pl-7.5">/))
  /** Each picked person's card, in order. */
  const cards = (block: string): string[] => block.split('<article data-person').slice(1).map((c) => c.slice(0, c.indexOf('</article>')))
  /** The card with its closed details taken out: what is in sight. */
  const inSight = (card: string) => card.replace(/<div id="[^"]+" hidden="" data-person-details="true">.*$/, '')

  it('names who is picked in the role row, with initials, and counts the rest', () => {
    const people = row(lead).match(/<span data-role-people[^>]*>.*?<\/span><\/span>(?:<span[^>]*>\+1<\/span>)?<\/span>/)?.[0] ?? ''
    expect(text(people)).toContain('PP Person P001')
    expect(text(people)).toContain('PP Person P005')
    expect(people).toMatch(/title="Person P006"[^>]*>\+1<\/span>/)
    expect(people).not.toContain('>Person P006<')
    // Nobody picked: no names, and the count says so.
    const empty = blocks(view(ready(listingOf({ roles: [wireRole('x', { picks: [], covered: 0 })] }))))[0]
    expect(row(empty)).not.toContain('data-role-people')
    expect(row(empty)).toContain('0 of 1 needed · 1 short')
  })

  it('shows an amber chip with the points to check across the picked people, and none when all is clean', () => {
    expect(row(lead)).toMatch(/pill-warn[^>]*><span[^>]*>3 to check<\/span>/)
    expect(row(lead)).toContain('title="Known only from past bids (no staff folder)\nDegree not proved by a certificate on file\nNo CV on file"')
    expect(row(writer)).not.toContain('to check')
  })

  it('keeps the role row to the role, its family and where it is asked', () => {
    expect(row(lead)).toContain('Project Head cum Team Leader')
    expect(row(lead)).toContain('Team leader</span>')
    expect(row(lead)).toContain('p. 18, cl. 5.3')
    expect(row(lead)).toContain('3 of 3 needed')
    // No facts about the people in the row itself.
    for (const fact of ['Senior Manager', '12 years', 'MBA (Marketing)']) expect(row(lead)).not.toContain(fact)
  })

  it('shows a picked person as a grid of one-line facts, with the certificates on file as chips', () => {
    const seen = inSight(cards(lead)[0])
    const facts = seen.match(/<dl data-person-facts[^>]*>(.*?)<\/dl>/)?.[1] ?? ''
    expect(facts.match(/<dt[^>]*>(.*?)<\/dt>/g)?.map((d) => d.replace(/<[^>]+>/g, ''))).toEqual(['Designation', 'Years', 'Qualification', 'Past bids', 'CV', 'Enclosures'])
    expect(text(facts)).toContain('Proposed in 4 past bids · last as Team Leader')
    expect(facts).toMatch(/<a href="https:\/\/assets\.example\.com\/staff\/P001-mba\.pdf"[^>]*aria-label="Open MBA degree certificate \(opens in a new tab\)"[^>]*rounded-full/)
    expect(facts).toMatch(/<span class="[^"]*rounded-full[^"]*border-dashed[^"]*"[^>]*>.*?Experience letter, Imaginary Events Pvt Ltd <span class="text-fg-faint">\(not stored\)<\/span>/)
  })

  it('holds the checks, every point to check, the last bids and the staff record behind "Why they fit"', () => {
    const [first] = cards(lead)
    const why = first.match(/<button type="button" data-why="true" aria-expanded="false" aria-controls="([^"]+)"[^>]*>Why they fit/)
    expect(why).toBeTruthy()
    expect(first).toContain(`<div id="${why?.[1]}" hidden="" data-person-details="true">`)
    const details = first.match(/data-person-details="true">(.*)$/)?.[1] ?? ''
    expect(details.match(/<dt[^>]*>(.*?)<\/dt>/g)?.map((d) => d.replace(/<[^>]+>/g, ''))).toEqual(['Checks', 'To check', 'Last bids', 'Staff record'])
    const seen = inSight(first)
    for (const hiddenFact of ['Years clear the minimum of 10', 'Make-Believe Expo 2026 · Oct 2026', 'Full staff record', 'No CV on file']) {
      expect(seen).not.toContain(`>${hiddenFact}`)
      expect(details).toContain(hiddenFact)
    }
  })

  it('never folds a point to check away: the first is on the card in words, the rest as a count that opens them', () => {
    const [first, second] = cards(lead).map(inSight)
    expect(first).toMatch(/<span data-cautions[^>]*>.*?title="Known only from past bids \(no staff folder\)">Known only from past bids \(no staff folder\)<\/span><button[^>]*aria-expanded="false"[^>]*>\+2 more<\/button>/)
    expect(second).not.toContain('data-cautions')
  })

  it('opens the details when asked to start open', () => {
    const open = renderToStaticMarkup(<PersonCard person={listing.roles[0].picks[0]} pinned={false} busy={false} alternatives={[]} onRemove={noop} onSwap={noop} detailsOpen />)
    expect(open).toMatch(/data-why="true" aria-expanded="true"/)
    expect(open).toMatch(/<div id="[^"]+" data-person-details="true">/)
    expect(open).not.toContain('hidden=""')
  })

  it('keeps the alternatives closed behind their count, one line each, and opens them when nobody is picked', () => {
    const toggle = writer.match(/<button type="button" data-alternatives="true" aria-expanded="(true|false)" aria-controls="([^"]+)"/)
    expect(toggle?.[1]).toBe('false')
    expect(writer).toContain(`<div id="${toggle?.[2]}" hidden="" class="w-full">`)
    const line = renderToStaticMarkup(
      <ul>
        <AlternativeRow person={listing.roles[1].alternatives[0]} busy={false} onAdd={noop} />
      </ul>,
    )
    expect(text(line.match(/<span data-person-line[^>]*>.*?<\/span><\/span>/)?.[0] ?? '')).toBe(' Senior Manager, Events Years not known CV from a past bid ')
    expect(line).toMatch(/aria-expanded="false"[^>]*title="Not on the current staff list\nYears could not be confirmed"[^>]*>.*?2 warnings<\/button>/)
    expect(line).not.toContain('aria-label="Warnings"')
    const nobody = view(ready(listingOf({ roles: [wireRole('x', { picks: [], covered: 0 })] })))
    expect(nobody).toMatch(/data-alternatives="true" aria-expanded="true"/)
  })

  it('says the whole panel in one short line', () => {
    expect(html.match(/<p class="[^"]*truncate[^"]*">(.*?)<\/p>/)?.[1]).toBe('People and CVs picked for each role of this bid.')
  })
})

describe('roles of other kinds', () => {
  it("labels the company's usual team and shows its note", () => {
    const note = 'The tender names no roles. This is the team the company usually proposes for this kind of work.'
    const html = view(ready(listingOf({ source: 'house', note, roles: [wireRole('h1', { source: 'house' })] })))
    expect(html).toContain(note)
    expect(html).toContain('The company&#x27;s usual team')
    expect(html).toContain('the company&#x27;s usual team · 1 role · all covered')
  })

  it('marks a role the reviewer added or edited, and lists removed roles to put back', () => {
    const html = view(
      ready(
        listingOf({
          roles: [wireRole('a1', { added: true, role: '3D designer', family: 'three_d', familyLabel: '3D designer' }), wireRole('e1', { edited: true, minYears: 5 })],
          removedRoles: [{ key: 'r1', role: 'Video editor' }],
        }),
      ),
    )
    const [added, edited] = blocks(html)
    expect(added).toContain('Added by you')
    expect(added).not.toContain('Use the tender')
    expect(edited).toContain('Edited by you')
    expect(edited).toContain('Use the tender&#x27;s wording')
    expect(edited).not.toContain('The tender says')
    expect(html).toContain('Removed by you:')
    expect(html).toContain('aria-label="Put back the role Video editor"')
  })

  it('says so when every role was removed, and still offers to add one', () => {
    const html = view(ready(listingOf({ roles: [], removedRoles: [{ key: 'r1', role: 'Team Leader' }] })))
    expect(html).toContain('No role is left to fill.')
    expect(html).toContain('+ Add a role')
  })

  it('points to the alternatives or to easing the asks when nobody is picked', () => {
    expect(view(ready(listingOf({ roles: [wireRole('x', { picks: [], covered: 0 })] })))).toContain('Nobody is picked for this role yet')
    expect(view(ready(listingOf({ roles: [wireRole('x', { picks: [], alternatives: [], covered: 0 })] })))).toContain('Nobody in the staff records fits this role')
  })
})

describe('staff privacy on screen', () => {
  const html = view(ready(listingOf()))

  it('shows no contact detail, ID number, date of birth, age, family detail or pay', () => {
    for (const [what, value] of Object.entries(SENSITIVE)) expect(html, what).not.toContain(value)
  })

  it('shows and links only CVs, degree certificates and experience letters', () => {
    for (const d of forbiddenDocs()) {
      expect(html).not.toContain(d.title)
      expect(html).not.toContain(d.url)
    }
    expect(html).not.toContain('should-not-link.pdf')
  })

  it('never links a document that is not on http(s)', () => {
    const out = view(
      ready(listingOf({ roles: [wireRole('x', { picks: [wirePerson('P1', { cv: { source: 'file', url: 'javascript:alert(1)' }, docs: [{ kind: 'qualification', title: 'BA', url: 'data:text/html,x' }] })] })] })),
    )
    expect(out).not.toContain('javascript:')
    expect(out).not.toContain('data:text')
    expect(out).toContain('BA <span class="text-fg-faint">(not stored)</span>')
  })
})

describe('the bid pack line', () => {
  const line = (over: Partial<TeamPackLine> = {}): TeamPackLine => ({ people: 2, toCollect: 1, hasFile: true, stale: false, busy: false, onUpdate: noop, ...over })

  it('says picked people go into the bid pack with CV and certificates, and how many are in', () => {
    const html = view(ready(listingOf()), { pack: line() })
    expect(html).toContain('data-team-pack')
    expect(html).toContain('Picked people go into the bid pack with CV and certificates')
    expect(html).toContain('2 people in')
    expect(html).toContain('1 CV to collect: the pack keeps a page for it')
    expect(html).not.toContain('Update the file')
    expect(view(ready(listingOf()), { pack: line({ people: 0, toCollect: 0 }) })).toContain('none in yet')
  })

  it('after a change, offers Update the file when a file was made', () => {
    expect(view(ready(listingOf()), { pack: line({ stale: true }) })).toContain('Update the file')
    expect(view(ready(listingOf()), { pack: line({ stale: true, hasFile: false }) })).not.toContain('Update the file')
    expect(view(ready(listingOf()), { pack: line({ stale: true, busy: true }) })).toContain('Updating…')
  })

  it('says how many people the made file holds when that differs', () => {
    expect(view(ready(listingOf()), { pack: line({ people: 3, inFile: 2 }) })).toContain('2 of 3 people in the file')
    expect(view(ready(listingOf()), { pack: line({ inFile: 2 }) })).not.toContain('in the file')
  })

  it('has no line without the prop, while loading, or without a role', () => {
    expect(view(ready(listingOf()))).not.toContain('data-team-pack')
    expect(view({ ...INITIAL_TEAM }, { pack: line() })).not.toContain('data-team-pack')
    expect(view(ready(listingOf({ roles: [] })), { pack: line() })).not.toContain('data-team-pack')
  })
})

describe('saving', () => {
  it('saves one change at a time: every role waits while one saves, and controls stay focusable', () => {
    const listing = listingOf()
    const html = view(ready(listing, { saving: { target: listing.roles[0].key, body: pinBody(listing.roles[0], 'P002') } }))
    const [lead, writer] = blocks(html)
    expect(lead).toContain('aria-busy="true"')
    expect(lead).toContain('Saving…')
    expect(writer).toContain('aria-busy="false"')
    expect(writer).toMatch(/aria-disabled="true"[^>]*aria-label="Remove Person P004"/)
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*aria-label="(?:Add|Remove)/)
  })

  it('shows a failed save inline with Retry and Dismiss, or Reload when the outcome is unknown', () => {
    const listing = listingOf()
    const key = listing.roles[0].key
    const busy = view(ready(listing, { saveErrors: { [key]: { failure: { status: 503, message: 'archive busy, retry shortly' }, body: removeBody(listing.roles[0], 'P001') } } }))
    expect(busy).toContain('role="alert"')
    expect(busy).toContain('Nothing was saved.')
    expect(busy).toContain('Dismiss')
    const unknown = view(ready(listing, { saveErrors: { [ROLES_TARGET]: { failure: { status: 0, message: 'Could not reach the HIVE service' }, body: addRoleBody('three_d', '3D designer') } } }))
    expect(unknown).toContain('This page cannot tell whether that change was saved')
    expect(unknown).toContain('Reload')
    expect(unknown).not.toContain('Dismiss')
  })

  it('sends Swap as one PUT naming the role, and re-renders from the answer', async () => {
    const before = listingOf()
    const answer = wireListing({ roles: [wireRole('aaaaaaaaaaaa', { picks: [wirePerson('P002', { pinned: true })], alternatives: [wirePerson('P001')], pinned: ['P002'], removed: ['P001'] })] })
    const spy = fetchMock().mockResolvedValue(json(answer))
    let state = ready(before)
    const dispatch = (a: TeamAction) => {
      state = teamReducer(state, a)
    }
    await commitTeamChoice((b) => saveTeam('estic', b), 'aaaaaaaaaaaa', swapBody(before.roles[0], 'P001', 'P002'), dispatch)
    expect(spy).toHaveBeenCalledTimes(1)
    const [url, init] = spy.mock.calls[0]
    expect(String(url)).toMatch(/\/api\/tenders\/estic\/team$/)
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P002'], removed: ['P001'], spec: null })
    const html = view(state)
    expect(html).toContain('Saved')
    expect(html).toContain('data-alternatives')
    const picked = html.slice(html.indexOf('Picked for the bid'), html.indexOf('data-alternatives'))
    expect(picked).toContain('Person P002')
    expect(picked).toContain('Added by you')
    expect(html).toContain('1 person removed by you.')
    for (const value of Object.values(SENSITIVE)) expect(html).not.toContain(value)
  })

  it('keeps the old roles after a failed save and says nothing was saved', async () => {
    const before = listingOf()
    fetchMock().mockResolvedValue(json({ detail: 'archive query timed out' }, 504))
    let state = ready(before)
    await commitTeamChoice((b) => saveTeam('estic', b), 'aaaaaaaaaaaa', removeBody(before.roles[0], 'P001'), (a) => {
      state = teamReducer(state, a)
    })
    expect(state.listing).toBe(before)
    const html = view(state)
    expect(html).toContain('The archive took too long to answer')
    expect(html).toContain('Nothing was saved.')
    expect(html).toContain('Person P001')
  })
})

// ── The client ─────────────────────────────────────────────────────────────

describe('team client', () => {
  it('GETs the listing and PUTs a change as JSON', async () => {
    const spy = fetchMock().mockResolvedValueOnce(json(wireListing())).mockResolvedValueOnce(json(wireListing()))
    await fetchTeam('psb 2026/7')
    expect(String(spy.mock.calls[0][0])).toMatch(/\/api\/tenders\/psb%202026%2F7\/team$/)
    expect(spy.mock.calls[0][1]?.method).toBeUndefined()
    await saveTeam('estic', { removeRole: 'aaaaaaaaaaaa' })
    const [, init] = spy.mock.calls[1]
    expect(init?.method).toBe('PUT')
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual({ removeRole: 'aaaaaaaaaaaa' })
  })

  it('raises the service detail with its status', async () => {
    fetchMock().mockResolvedValue(json({ detail: 'Not Found' }, 404))
    const err = await fetchTeam('estic').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(HiveApiError)
    expect(err).toMatchObject({ status: 404, message: 'Not Found' })
  })
})
