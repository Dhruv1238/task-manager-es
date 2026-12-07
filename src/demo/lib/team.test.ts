import { describe, expect, it } from 'vitest'
import { HiveApiError } from '../api/client'
import type { TeamRole } from '../api/types'
import {
  INITIAL_TEAM,
  MAX_COUNT,
  MAX_FIELD_CHARS,
  MAX_MIN_YEARS,
  ROLES_TARGET,
  TEAM_UNAVAILABLE,
  addRoleBody,
  askSummary,
  bidLineLabel,
  blockSummary,
  commitTeamChoice,
  degreeAskLabel,
  describeFailure,
  familyLabel,
  familyOptions,
  historyLabel,
  isRoleOpen,
  isTeamListing,
  minYearsLabel,
  monthLabel,
  neededLine,
  normalizePerson,
  normalizeRole,
  normalizeTeam,
  parseWhole,
  personLine,
  pinBody,
  readDoc,
  reloadOnDismiss,
  removeBody,
  removeRoleBody,
  resetSpecBody,
  restoreBody,
  restoreRoleBody,
  roleChips,
  roleOpenByDefault,
  roleToCheck,
  sameSpec,
  setCount,
  setDegree,
  setMinYears,
  specBody,
  specOf,
  swapBody,
  teamOutage,
  teamReducer,
  teamSummary,
  toCheckLabel,
  yearsLabel,
  type TeamAction,
  type TeamState,
} from './team'
import { SENSITIVE, forbiddenDocs, leaky, wireListing, wirePerson, wireRole } from './teamFixtures'

// The pure logic behind the Team panel: defensive reads of the service's answers (every field
// optional, nothing but what the screen shows kept), labels, the role's asks as chips and their
// edits, PUT bodies, failure wording and the state reducer. Every person and tender is invented.

const role = (over: Record<string, unknown> = {}): TeamRole => {
  const r = normalizeRole(wireRole('aaaaaaaaaaaa', over))
  if (!r) throw new Error('fixture did not normalize')
  return r
}

/** Every string anywhere inside a value (keys included), for the privacy checks. */
const strings = (v: unknown): string[] => {
  if (typeof v === 'string') return [v]
  if (Array.isArray(v)) return v.flatMap(strings)
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)])
  return []
}

describe('staff privacy in what is read', () => {
  const listing = normalizeTeam(wireListing())
  const text = strings(listing).join('\n')

  it('keeps no contact detail, ID number, date of birth, age, family detail or pay from anywhere in an answer', () => {
    for (const [what, value] of Object.entries(SENSITIVE)) expect(text, what).not.toContain(value)
    for (const key of Object.keys(leaky())) expect(strings(listing).includes(key), key).toBe(false)
    expect(text).not.toContain('cautions')
    expect(text).not.toContain('card')
    expect(text).not.toContain('P999')
  })

  it('keeps only documents of kind cv, qualification or experience, never an offer, review, resignation, ID or pay paper', () => {
    for (const d of forbiddenDocs()) expect(readDoc(d)).toBeNull()
    const kinds = listing.roles.flatMap((r) => [...r.picks, ...r.alternatives]).flatMap((p) => p.docs.map((d) => d.kind))
    expect(new Set(kinds)).toEqual(new Set(['cv', 'qualification', 'experience']))
    expect(readDoc({ kind: 'Qualification', title: 'BA degree', url: 'https://x.example/ba.pdf' })).toEqual({ kind: 'qualification', title: 'BA degree', url: 'https://x.example/ba.pdf', pages: null })
  })

  it('reads a person field by field: an object with exactly the fields the screen shows', () => {
    const p = normalizePerson(wirePerson('P001'))
    expect(Object.keys(p ?? {}).sort()).toEqual(
      ['confidence', 'cv', 'degree', 'department', 'designation', 'docs', 'history', 'id', 'location', 'meets', 'name', 'onStaffList', 'pinned', 'reasons', 'source', 'warnings', 'years'].sort(),
    )
    expect(Object.keys(p?.cv ?? {}).sort()).toEqual(['pages', 'source', 'url'])
    expect(Object.keys(p?.history.last[0] ?? {}).sort()).toEqual(['month', 'role', 'tender', 'years'])
  })
})

describe('reading a listing', () => {
  const listing = normalizeTeam(wireListing())

  it('reads the listing, its roles and their people', () => {
    expect(listing).toMatchObject({ tenderId: 'estic', asOf: '2026-11-30', source: 'tender', note: '', removedRoles: [] })
    expect(listing.families.map((f) => f.id)).toEqual(['team_leader', 'content_writer', 'graphic_design'])
    expect(listing.roles.map((r) => r.key)).toEqual(['aaaaaaaaaaaa', 'bbbbbbbbbbbb'])
    const [lead] = listing.roles
    expect(lead).toMatchObject({
      role: 'Project Head cum Team Leader',
      family: 'team_leader',
      familyLabel: 'Team leader',
      count: 1,
      minYears: 10,
      degree: { level: 'postgraduate', field: 'mass communication', text: "Master's degree in mass communication or MBA" },
      clause: 'p. 18, cl. 5.3',
      source: 'tender',
      needed: 1,
      covered: 1,
    })
    const [p] = lead.picks
    expect(p).toMatchObject({
      id: 'P001',
      name: 'Person P001',
      onStaffList: true,
      source: 'folder',
      years: { value: 12, basis: 'stated 10 years in 2024' },
      degree: { text: 'MBA (Marketing)', level: 'postgraduate', proofed: true },
      meets: 'yes',
      cv: { source: 'file', url: 'https://assets.example.com/staff/P001-cv.pdf', pages: '1-2' },
      confidence: 'high',
    })
    expect(p.history).toEqual({
      count: 4,
      last: [
        { tender: 'Make-Believe Expo 2026', month: '2026-10-01', role: 'Team Leader', years: 11 },
        { tender: 'Fictional Fest', month: '2026-06-01', role: 'Project Head', years: 10 },
      ],
    })
    expect(lead.alternatives.map((a) => [a.id, a.meets, a.source, a.cv.source])).toEqual([
      ['P002', 'partly', 'folder', 'past bid'],
      ['U003', 'unverified', 'bids', 'none'],
    ])
  })

  it('opens nothing for a CV still to collect, even when a link arrives', () => {
    const u = listing.roles[0].alternatives[1]
    expect(u.cv).toEqual({ source: 'none', url: null, pages: null })
  })

  it('reads the spellings of a CV source near the contract, and an unknown one as none', () => {
    const cv = (source: unknown) => normalizePerson(wirePerson('P1', { cv: { source, url: 'https://x.example/cv.pdf' } }))?.cv.source
    expect([cv('file'), cv('folder'), cv('past bid'), cv('past_bid'), cv('Past-Bid'), cv('bids'), cv('scan'), cv(undefined)]).toEqual([
      'file',
      'file',
      'past bid',
      'past bid',
      'past bid',
      'past bid',
      'none',
      'none',
    ])
  })

  it('fills defaults for a near-empty answer and drops what it cannot read', () => {
    expect(normalizeTeam(null)).toEqual({ tenderId: '', asOf: null, source: 'tender', note: '', families: [], roles: [], removedRoles: [] })
    const sparse = normalizeTeam({
      source: 'house',
      note: '  The tender names no roles.  ',
      roles: [{ key: 'k1', picks: [{ id: 'P1' }, { name: 'no id' }, 'junk'] }, { role: 'no key' }, { key: 'k1', role: 'repeat' }, null],
      removedRoles: [{ key: 'gone', role: '' }, { key: 'gone' }, { key: 'k1', role: 'live role' }, { role: 'no key' }],
    })
    expect(sparse.source).toBe('house')
    expect(sparse.note).toBe('The tender names no roles.')
    expect(sparse.roles).toHaveLength(1)
    const [r] = sparse.roles
    expect(r).toMatchObject({ key: 'k1', role: 'Other role', family: 'other', count: 1, minYears: null, degree: null, needed: 1, covered: null, source: 'tender' })
    expect(r.picks).toHaveLength(1)
    expect(r.picks[0]).toMatchObject({
      id: 'P1',
      name: 'Name not on file',
      onStaffList: false,
      source: 'folder',
      years: { value: null, basis: '' },
      degree: null,
      meets: 'unverified',
      history: { count: 0, last: [] },
      cv: { source: 'none', url: null, pages: null },
      docs: [],
      confidence: '',
    })
    // a removed role that is live again is not offered back; a repeated one is listed once
    expect(sparse.removedRoles).toEqual([{ key: 'gone', role: 'A role of the tender' }])
  })

  it('reads numbers that arrive as Decimal strings, and never a year count outside a working life', () => {
    const years = (value: unknown) => normalizePerson(wirePerson('P1', { years: { value, basis: 'b' } }))?.years.value
    expect([years('12.5'), years(7), years(-1), years(95), years('ten'), years(Number.NaN)]).toEqual([12.5, 7, null, null, null, null])
    const r = role({ count: '3', minYears: '5', needed: '3', covered: '2' })
    expect(r).toMatchObject({ count: 3, minYears: 5, needed: 3, covered: 2 })
    expect(role({ count: 0, minYears: 0, needed: undefined }).count).toBe(1)
    expect(role({ count: 0, minYears: 0 }).minYears).toBeNull()
  })

  it('keeps the latest three bids, counts at least those, and reads a month however it is dated', () => {
    const last = [1, 2, 3, 4].map((i) => ({ tender: `Tender ${i}`, month: `2026-0${i}`, role: 'Designer' }))
    const p = normalizePerson(wirePerson('P1', { history: { count: 2, last } }))
    expect(p?.history.count).toBe(3)
    expect(p?.history.last.map((b) => b.month)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01'])
  })

  it('never offers a picked person again as an alternative, and lists each person once', () => {
    const r = role({ picks: [wirePerson('P1'), wirePerson('P1')], alternatives: [wirePerson('P1'), wirePerson('P2'), wirePerson('P2')] })
    expect(r.picks.map((p) => p.id)).toEqual(['P1'])
    expect(r.alternatives.map((p) => p.id)).toEqual(['P2'])
  })

  it("takes the role's pinned list when sent, else the picks marked pinned; removed only when sent", () => {
    expect(role({ pinned: ['P9', 'P1'] }).pinned).toEqual(['P9', 'P1'])
    const fromFlags = role({ pinned: undefined, picks: [wirePerson('P1', { pinned: true }), wirePerson('P2')] })
    expect(fromFlags.pinned).toEqual(['P1'])
    expect(role({ removed: undefined }).removed).toEqual([])
    expect(role({ removed: ['P7', 'P7', ''] }).removed).toEqual(['P7'])
  })

  it('reads a degree ask only when it says something, and a level only from the two it can be', () => {
    expect(role({ degree: { level: 'doctorate', field: null, text: '' } }).degree).toBeNull()
    expect(role({ degree: { level: 'graduate' } }).degree).toEqual({ level: 'graduate', field: null, text: '' })
    expect(role({ degree: { text: 'Any degree from a recognised university' } }).degree).toEqual({ level: null, field: null, text: 'Any degree from a recognised university' })
  })

  it("leaves out a role note that only repeats the listing's note, and keeps a role's own", () => {
    const note = 'The tender names no roles. This is the team the company usually proposes for this kind of work.'
    const house = normalizeTeam(wireListing({ source: 'house', note, roles: [wireRole('h1', { note }), wireRole('h2', { note: 'Read as one role: the tender joins two titles.' })] }))
    expect(house.note).toBe(note)
    expect(house.roles.map((r) => r.note)).toEqual(['', 'Read as one role: the tender joins two titles.'])
  })

  it('tells a listing from anything else', () => {
    expect(isTeamListing(wireListing())).toBe(true)
    expect(isTeamListing({ roles: [] })).toBe(true)
    expect(isTeamListing({ criteria: [] })).toBe(false)
    expect(isTeamListing([])).toBe(false)
    expect(isTeamListing('ok')).toBe(false)
  })
})

describe('labels', () => {
  it('words years, bids and history plainly', () => {
    expect(yearsLabel({ value: 12 })).toBe('12 years')
    expect(yearsLabel({ value: 1 })).toBe('1 year')
    expect(yearsLabel({ value: 6.54 })).toBe('6.5 years')
    expect(yearsLabel({ value: null })).toBe('Years not known')
    expect(monthLabel('2026-10-01')).toBe('Oct 2026')
    expect(monthLabel('2026-13-01')).toBe('')
    expect(monthLabel(null)).toBe('')
    expect(bidLineLabel({ tender: 'Make-Believe Expo', month: '2026-10-01', role: 'Team Leader', years: 8 })).toBe('Make-Believe Expo · Oct 2026 · Team Leader · 8 years stated')
    expect(bidLineLabel({ tender: 'Fictional Fest', month: null, role: '', years: null })).toBe('Fictional Fest')
    expect(historyLabel(13)).toBe('Proposed in 13 past bids')
    expect(historyLabel(1)).toBe('Proposed in 1 past bid')
    expect(historyLabel(0)).toBe('Not proposed in a past bid')
  })

  it('shows what a role asks as chips: people, minimum years, degree', () => {
    const r = role()
    expect(roleChips(r)).toEqual([
      { kind: 'count', label: '1 person' },
      { kind: 'years', label: 'Min 10 years', set: true },
      { kind: 'degree', label: 'Postgraduate in mass communication', set: true },
    ])
    expect(roleChips({ count: 3, minYears: null, degree: null })).toEqual([
      { kind: 'count', label: '3 people' },
      { kind: 'years', label: 'No minimum years', set: false },
      { kind: 'degree', label: 'Any degree', set: false },
    ])
    expect(minYearsLabel(1)).toBe('Min 1 year')
    expect(degreeAskLabel({ level: null, field: 'fine arts' })).toBe('Degree in fine arts')
    expect(degreeAskLabel({ level: null, field: null, text: 'B.Tech/B.E. Electrical' })).toBe('B.Tech/B.E. Electrical')
    expect(degreeAskLabel({ level: 'graduate', field: '  ' })).toBe('Graduate')
  })

  it("uses the service's family labels, then the built-in ones, then the id in words", () => {
    expect(familyLabel('three_d')).toBe('3D designer')
    expect(familyLabel('three_d', new Map([['three_d', '3D visualiser']]))).toBe('3D visualiser')
    expect(familyLabel('stage_crew')).toBe('Stage crew')
    expect(familyOptions([]).map((f) => f.id)).toContain('engineer_technical')
    expect(familyOptions([{ id: 'team_leader', label: 'Team leader' }])).toEqual([{ id: 'team_leader', label: 'Team leader' }])
  })
})

describe('the short forms a closed role shows', () => {
  it('says what the role asks in one line, in the order of the chips', () => {
    expect(askSummary({ count: 1, minYears: 10, degree: { level: 'postgraduate', field: 'mass communication', text: '' } })).toBe('1 person · min 10 years · Postgraduate in mass communication')
    expect(askSummary({ count: 2, minYears: null, degree: null })).toBe('2 people · no minimum years · any degree')
  })
  it('counts the points to check across the picked people', () => {
    const picks = [{ warnings: ['No CV on file', 'Degree not proved'] }, { warnings: [] }, { warnings: ['Years not confirmed'] }] as unknown as TeamRole['picks']
    expect(roleToCheck({ picks })).toBe(3)
    expect(roleToCheck({ picks: [] })).toBe(0)
    expect(toCheckLabel(3)).toBe('3 to check')
    expect(toCheckLabel(0)).toBe('')
  })
  it('puts designation, department and location on one line, leaving out what is not on file', () => {
    expect(personLine({ designation: 'Senior Manager', department: 'Events', location: 'New Delhi' })).toBe('Senior Manager · Events · New Delhi')
    expect(personLine({ designation: '', department: '', location: 'Mumbai' })).toBe('Designation not on file · Mumbai')
  })
})

describe("editing a role's asks", () => {
  const spec = specOf(role())

  it('sends every field the reviewer can change, and a degree that names nothing as none', () => {
    expect(spec).toEqual({ role: 'Project Head cum Team Leader', family: 'team_leader', count: 1, minYears: 10, degree: { level: 'postgraduate', field: 'mass communication' } })
    expect(specOf({ ...role(), degree: { level: null, field: '  ', text: 'as the tender words it' } }).degree).toBeNull()
  })

  it('keeps people, years and degree within what an ask can be', () => {
    expect(setCount(spec, 0).count).toBe(1)
    expect(setCount(spec, 2.6).count).toBe(3)
    expect(setCount(spec, 999).count).toBe(MAX_COUNT)
    expect(setCount(spec, Number.NaN).count).toBe(1)
    expect(setMinYears(spec, 7.4).minYears).toBe(7)
    expect(setMinYears(spec, 0).minYears).toBeNull()
    expect(setMinYears(spec, null).minYears).toBeNull()
    expect(setMinYears(spec, 400).minYears).toBe(MAX_MIN_YEARS)
    expect(setDegree(spec, 'graduate', '  visual   communication ').degree).toEqual({ level: 'graduate', field: 'visual communication' })
    expect(setDegree(spec, null, '   ').degree).toBeNull()
    expect(setDegree(spec, null, 'x'.repeat(300)).degree?.field).toHaveLength(MAX_FIELD_CHARS)
  })

  it('reads a typed number, with or without its unit', () => {
    expect([parseWhole('5'), parseWhole(' 12 years '), parseWhole('1 yr'), parseWhole('3 people'), parseWhole('5.5'), parseWhole('five'), parseWhole('')]).toEqual([5, 12, 1, 3, null, null, null])
  })

  it('tells an unchanged spec from a changed one', () => {
    expect(sameSpec(spec, specOf(role()))).toBe(true)
    expect(sameSpec(spec, setMinYears(spec, 8))).toBe(false)
  })
})

describe('PUT bodies', () => {
  const r = role({ picks: [wirePerson('P1'), wirePerson('P2')], alternatives: [wirePerson('P3')], pinned: ['P2'], removed: ['P9'] })

  it("adds, removes and swaps people within the role's whole choice, keeping an unedited role's wording the tender's", () => {
    expect(pinBody(r, 'P3')).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2', 'P3'], removed: ['P9'], spec: null })
    expect(pinBody(r, 'P9')).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2', 'P9'], removed: [], spec: null })
    expect(removeBody(r, 'P2')).toEqual({ key: 'aaaaaaaaaaaa', pinned: [], removed: ['P9', 'P2'], spec: null })
    // swapping a person the reviewer added keeps the new one in that slot
    expect(swapBody(r, 'P2', 'P3')).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P3'], removed: ['P9', 'P2'], spec: null })
    expect(swapBody(r, 'P1', 'P3')).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2', 'P3'], removed: ['P9', 'P1'], spec: null })
    expect(restoreBody(r)).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2'], removed: [], spec: null })
  })

  it("sends an edited or added role's spec with every change, so it survives the save", () => {
    const edited = { ...r, edited: true }
    expect(pinBody(edited, 'P3').spec).toEqual(specOf(edited))
    expect(removeBody({ ...r, added: true }, 'P1').spec).toEqual(specOf(r))
    const next = setMinYears(specOf(r), 5)
    const body = specBody(r, next)
    expect(body).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2'], removed: ['P9'], spec: next })
    // a copy: editing the body later never changes the role on screen
    expect(body.spec).not.toBe(next)
    expect(body.spec?.degree).not.toBe(next.degree)
    expect(resetSpecBody(edited)).toEqual({ key: 'aaaaaaaaaaaa', pinned: ['P2'], removed: ['P9'], spec: null })
  })

  it('adds a role of a family as one person with no minimum, and names a role to remove or put back', () => {
    expect(addRoleBody('graphic_design', ' Graphic designer ')).toEqual({ addRole: { role: 'Graphic designer', family: 'graphic_design', count: 1, minYears: null, degree: null } })
    expect(addRoleBody('stage_crew', '')).toEqual({ addRole: { role: 'Stage crew', family: 'stage_crew', count: 1, minYears: null, degree: null } })
    expect(removeRoleBody(r)).toEqual({ removeRole: 'aaaaaaaaaaaa' })
    expect(restoreRoleBody('cccccccccccc')).toEqual({ restoreRole: 'cccccccccccc' })
  })

  it('never puts a staff detail in a body', () => {
    const text = JSON.stringify([pinBody(r, 'P3'), removeBody(r, 'P1'), swapBody(r, 'P1', 'P3'), specBody(r, specOf(r))])
    for (const value of Object.values(SENSITIVE)) expect(text).not.toContain(value)
  })
})

describe('counts and the summary', () => {
  it('counts picked people who meet the role against what it needs', () => {
    expect(neededLine({ needed: 2, covered: 1, picks: [] })).toMatchObject({ covered: 1, needed: 2, short: 1, failed: false, label: '1 of 2 needed' })
    expect(blockSummary({ needed: 2, covered: 1, picks: [] })).toBe('1 of 2 needed · 1 short')
    expect(blockSummary({ needed: 1, covered: 3, picks: [] })).toBe('1 of 1 needed')
    // without the service's count, the picks that meet every ask
    const picks = normalizeRole(wireRole('k', { covered: undefined, picks: [wirePerson('A'), wirePerson('B', { meets: 'partly' })] }))?.picks ?? []
    expect(neededLine({ needed: 2, covered: null, picks })).toMatchObject({ covered: 1, short: 1 })
    expect(neededLine({ needed: 0, covered: 0, picks: [] })).toMatchObject({ failed: true, label: 'Not worked out' })
  })

  it("says how many roles there are and which fall short, and when it is the company's usual team", () => {
    const roles = normalizeTeam(wireListing()).roles
    expect(teamSummary({ roles, source: 'tender' })).toBe('2 roles · 1 short')
    expect(teamSummary({ roles: roles.slice(0, 1), source: 'house' })).toBe("the company's usual team · 1 role · all covered")
    expect(teamSummary({ roles: [], source: 'tender' })).toBe('no roles to fill')
    expect(teamSummary({ roles: [{ ...roles[0], needed: 0 }], source: 'tender' })).toBe('1 role · 1 not worked out')
  })

  it('opens every role when there are few, else the short ones; the reviewer wins, then the first default', () => {
    const r = role()
    const short = { ...r, key: 's', covered: 0 }
    expect(roleOpenByDefault(r, 3)).toBe(true)
    expect(roleOpenByDefault(r, 6)).toBe(false)
    expect(roleOpenByDefault(short, 6)).toBe(true)
    expect(isRoleOpen({}, {}, r, 6)).toBe(false)
    expect(isRoleOpen({}, { [r.key]: true }, r, 6)).toBe(true)
    expect(isRoleOpen({ [r.key]: false }, { [r.key]: true }, r, 6)).toBe(false)
  })
})

describe('failures', () => {
  it('reads a missing route, no report and every archive outage as the quiet "not available" state', () => {
    const quiet = (status: number, message: string) => teamOutage(status, message)
    for (const [status, message, kind] of [
      [404, 'Not Found', 'unsupported'],
      [409, 'tender has no report yet', 'no-report'],
      [503, 'people not loaded', 'not-loaded'],
      [503, 'archive not configured', 'not-configured'],
      [503, 'archive guard table missing', 'guard'],
      [503, 'archive unreachable (is the VPN connected?)', 'unreachable'],
      [503, 'something else entirely', 'unavailable'],
    ] as const) {
      expect(quiet(status, message), message).toMatchObject({ kind, title: TEAM_UNAVAILABLE })
    }
    expect(TEAM_UNAVAILABLE).toBe('Team suggestions are not available right now')
    expect(quiet(503, 'people not loaded')?.detail).toBeNull()
    expect(quiet(503, 'something else entirely')?.detail).toBe('something else entirely')
  })

  it('leaves a busy or slow archive and any other failure to the inline error', () => {
    expect(teamOutage(503, 'archive busy, retry shortly')).toBeNull()
    expect(teamOutage(504, 'archive query timed out')).toBeNull()
    expect(teamOutage(500, 'boom')).toBeNull()
    // a save never reads a 404 or 409 as the routes being missing
    expect(teamOutage(404, 'role not found', { missingRoute: false })).toBeNull()
    expect(teamOutage(409, 'no report', { missingRoute: false })).toBeNull()
  })

  it('words a failed load or save, and says when a save may or may not be stored', () => {
    expect(describeFailure({ status: 0, message: 'Could not reach the HIVE service' }, 'save')).toMatchObject({
      title: 'This page cannot tell whether that change was saved',
      body: 'Could not reach the HIVE service Retry sends it again; Reload shows what is saved.',
    })
    expect(describeFailure({ status: 503, message: 'archive busy, retry shortly' }, 'save')).toEqual({
      title: 'The archive is busy',
      body: 'Nothing was saved. Other searches are using it right now. Try again in a moment.',
      transient: true,
    })
    expect(describeFailure({ status: 504, message: 'archive query timed out' }, 'load')).toMatchObject({ title: 'The archive took too long to answer', transient: true })
    expect(describeFailure({ status: 503, message: 'archive unreachable (is the VPN connected?)' }, 'save')).toMatchObject({
      title: TEAM_UNAVAILABLE,
      body: expect.stringMatching(/^Nothing was saved\. .*office VPN/),
    })
    expect(describeFailure({ status: 422, message: '' }, 'save')).toEqual({ title: 'That change was not saved', body: 'HIVE gave no reason.', transient: false })
    expect(describeFailure({ status: 500, message: 'boom' }, 'load')).toMatchObject({ title: 'Team suggestions did not load', body: 'boom' })
  })
})

describe('panel state', () => {
  const listing = normalizeTeam(wireListing())
  const loaded = teamReducer(INITIAL_TEAM, { type: 'loaded', key: 'k1', listing })

  it('holds the listing and fixes each role block default on the first listing that shows it', () => {
    expect(loaded).toMatchObject({ answeredKey: 'k1', listing, loadError: null, saving: null })
    expect(loaded.defaultOpen).toEqual({ aaaaaaaaaaaa: true, bbbbbbbbbbbb: true })
    const later = teamReducer({ ...loaded, defaultOpen: { aaaaaaaaaaaa: false } }, { type: 'loaded', key: 'k2', listing })
    expect(later.defaultOpen).toEqual({ aaaaaaaaaaaa: false, bbbbbbbbbbbb: true })
  })

  it('keeps the listing on screen when a reload fails', () => {
    const failed = teamReducer(loaded, { type: 'load-failed', key: 'k2', failure: { status: 504, message: 'archive query timed out' } })
    expect(failed.listing).toBe(listing)
    expect(failed.loadError?.status).toBe(504)
  })

  it('saves one change at a time and replaces the listing whole with the answer', () => {
    const body = pinBody(listing.roles[0], 'P002')
    const saving = teamReducer(loaded, { type: 'save', target: 'aaaaaaaaaaaa', body })
    expect(saving.saving).toEqual({ target: 'aaaaaaaaaaaa', body })
    const answer = normalizeTeam(wireListing({ roles: [wireRole('aaaaaaaaaaaa')] }))
    const saved = teamReducer(saving, { type: 'saved', target: 'aaaaaaaaaaaa', listing: answer })
    expect(saved).toMatchObject({ listing: answer, saving: null, saved: { aaaaaaaaaaaa: true } })
  })

  it('keeps a failed save with its body for Retry, and reloads on dismiss only when the outcome is unknown', () => {
    const body = removeBody(listing.roles[0], 'P001')
    const s1 = teamReducer(loaded, { type: 'save-failed', target: 'aaaaaaaaaaaa', failure: { status: 503, message: 'archive busy, retry shortly' }, body })
    expect(s1.saveErrors.aaaaaaaaaaaa).toEqual({ failure: { status: 503, message: 'archive busy, retry shortly' }, body })
    expect(reloadOnDismiss(s1, 'aaaaaaaaaaaa')).toBe(false)
    const s2 = teamReducer(loaded, { type: 'save-failed', target: ROLES_TARGET, failure: { status: 0, message: 'no answer' }, body: addRoleBody('three_d', '3D designer') })
    expect(reloadOnDismiss(s2, ROLES_TARGET)).toBe(true)
    expect(teamReducer(s2, { type: 'dismiss', target: ROLES_TARGET }).saveErrors).toEqual({})
  })
})

describe('committing a change', () => {
  const listing = normalizeTeam(wireListing())
  const run = async (save: () => Promise<unknown>) => {
    let state: TeamState = teamReducer(INITIAL_TEAM, { type: 'loaded', key: 'k', listing })
    const actions: TeamAction['type'][] = []
    const ok = await commitTeamChoice(save, 'aaaaaaaaaaaa', removeBody(listing.roles[0], 'P001'), (a) => {
      actions.push(a.type)
      state = teamReducer(state, a)
    })
    return { ok, state, actions }
  }

  it('puts the answer on screen, read through the same privacy filter', async () => {
    const { ok, state, actions } = await run(async () => wireListing({ roles: [wireRole('aaaaaaaaaaaa', { picks: [] })] }))
    expect(ok).toBe(true)
    expect(actions).toEqual(['save', 'saved'])
    expect(state.listing?.roles[0].picks).toEqual([])
    for (const value of Object.values(SENSITIVE)) expect(JSON.stringify(state)).not.toContain(value)
  })

  it('keeps the old listing when the service fails or answers something unreadable', async () => {
    const http = await run(async () => {
      throw new HiveApiError(504, 'archive query timed out')
    })
    expect(http.ok).toBe(false)
    expect(http.state.listing).toBe(listing)
    expect(http.state.saveErrors.aaaaaaaaaaaa.failure).toEqual({ status: 504, message: 'archive query timed out' })
    const odd = await run(async () => ({ criteria: [] }))
    expect(odd.ok).toBe(false)
    expect(odd.state.saveErrors.aaaaaaaaaaaa.failure.status).toBe(0)
  })
})
