import { describe, expect, it } from 'vitest'
import { BUNDLES, COMPANY } from '../data/index'
import type { TenderBundle } from '../data/types'
import type { PackState } from '../state/store'
import {
  buildItems,
  complianceRows,
  defaultOrder,
  docKeys,
  evidenceFor,
  isDataSheet,
  isTeamRow,
  packOrder,
  paginate,
  PASTWORK_KEY,
  rfpSorted,
  TEAM_KEY,
  WORK_REGISTER_CATEGORY,
  type DraftInfo,
  type PackItem,
} from './model'
import type { ComplianceRow, DocumentChecklistRow } from '../data/types'

// The past-work and team arguments of the pack model (a mirror of build_items(past_work=..., team=...),
// default_order, pack_order, rfp_sorted and evidence_for in hive_intel/bidpack/model.py): inert when
// omitted, and each section's place and folding when given. The static tenders hold real-looking
// experience rows and rows asking for resumes of key resources.

const repo = COMPANY.repository
const byKeyOf = (items: PackItem[]) => new Map(items.map((i) => [i.key, i]))
/** The order expression DocumentsTab used before packOrder existed. */
const oldOrder = (items: PackItem[], state: PackState | undefined) => (state?.order ?? defaultOrder(items)).filter((k) => byKeyOf(items).has(k))
const firstPage = (ref?: string) => Number(ref?.match(/p\.?\s*(\d+)/i)?.[1] ?? 999)

/** A drafted document for `key`, as the live tab builds it. */
const draftFor = (key: string): DraftInfo => ({
  key,
  typeId: 'work-experience',
  title: 'Work experience',
  pages: 2,
  approved: false,
  version: 1,
  content: {
    key,
    typeId: 'work-experience',
    producer: 'fill',
    title: 'Work experience',
    annexure: '',
    kind: 'form',
    addressee: '',
    subject: '',
    sections: [],
    signatory: true,
    onLetterhead: true,
    stampPaper: false,
    notarised: false,
    witnesses: false,
    missing: [],
    notes: '',
    pages: 2,
  },
})

/** The checklist keys of a tender's work-register data sheets, in checklist order. */
function sheetKeys(b: TenderBundle): string[] {
  const rows = b.assessment.documentChecklist
  const keys = docKeys(rows)
  return rows.flatMap((r, i) => (isDataSheet(r) ? [keys[i]] : []))
}

/** States the tab can hold: nothing yet, approvals, an edited order with extras and stale keys, an attachment on a data sheet. */
function statesFor(b: TenderBundle): [string, PackState | undefined][] {
  const plain = buildItems(b, repo, undefined)
  const dflt = defaultOrder(plain)
  const sheets = sheetKeys(b)
  const drafts = plain.filter((i) => i.status === 'draft').map((i) => i.key)
  return [
    ['none', undefined],
    ['empty', {}],
    ['approved', { approved: drafts.slice(0, 2) }],
    ['edited', { order: [...dflt.filter((_, i) => i !== 5), 'vault:pan-card', 'vault:nope', 'up:x1', 'doc:999'], uploads: [{ key: 'up:x1', name: 'Brochure.pdf', type: 'application/pdf', size: 10 }] }],
    ['attached', { uploads: sheets[0] ? [{ key: 'up:s1', name: 'WO.pdf', type: 'application/pdf', size: 10, forKey: sheets[0] }] : [] }],
    ['emptyOrder', { order: [] }],
  ]
}

describe('the past-work argument, omitted', () => {
  it('changes nothing: items, default order, pack order, pagination and evidence equal the call without it', () => {
    for (const b of BUNDLES) {
      for (const [, state] of statesFor(b)) {
        const before = buildItems(b, repo, state)
        const off = buildItems(b, repo, state, undefined, undefined, false)
        expect(off).toEqual(before)
        expect(before.some((i) => i.key === PASTWORK_KEY || i.generatedBy === 'pastwork' || i.sys === 'pastwork')).toBe(false)
        const order = packOrder(before, state)
        expect(order).toEqual(oldOrder(before, state))
        const byKey = byKeyOf(before)
        expect(rfpSorted(order, byKey).filter((k) => k.startsWith('sys:'))).toEqual(order.filter((k) => k.startsWith('sys:')))
        const { paged } = paginate(order, byKey, b)
        for (const c of complianceRows(b)) expect(evidenceFor(c, paged)?.item.sys).not.toBe('pastwork')
      }
    }
  })

  it('keeps a saved empty order empty', () => {
    const b = BUNDLES[0]
    expect(packOrder(buildItems(b, repo, { order: [] }), { order: [] })).toEqual([])
  })
})

describe('the past-work argument, given', () => {
  it('adds one section after the generated pages and folds every data sheet with nothing of its own', () => {
    for (const b of BUNDLES) {
      const items = buildItems(b, repo, {}, undefined, undefined, true)
      expect(items.slice(0, 5).map((i) => i.key)).toEqual(['sys:cover', 'sys:letter', 'sys:index', 'sys:compliance', PASTWORK_KEY])
      const section = items[4]
      expect(section).toMatchObject({ kind: 'sys', sys: 'pastwork', status: 'generated', pages: 1, title: 'Experience: work orders and completion certificates' })
      const folded = items.filter((i) => i.generatedBy === 'pastwork')
      expect(folded.length).toBeGreaterThan(0)
      for (const f of folded) {
        expect(f).toMatchObject({ kind: 'doc', status: 'generated', defaultOut: 'generated' })
        expect(f.row && isDataSheet(f.row)).toBe(true)
        expect(f.upload).toBeUndefined()
      }
      // the section is asked for where the first folded row is, and is mandatory when any of them is
      const lead = Math.min(...folded.map((f) => firstPage(f.requiredBy)))
      expect(firstPage(section.requiredBy)).toBe(lead)
      expect(section.mandatory).toBe(folded.some((f) => f.mandatory))
      // everything else is as without the section
      const plain = byKeyOf(buildItems(b, repo, {}))
      for (const i of items) {
        if (i.key === PASTWORK_KEY || i.generatedBy === 'pastwork') continue
        expect(i).toEqual(plain.get(i.key))
      }
    }
  })

  it('leaves a data sheet with an attached file or a drafted document unfolded', () => {
    const b = BUNDLES.find((x) => sheetKeys(x).length >= 2) ?? BUNDLES[0]
    const [attached, drafted] = sheetKeys(b)
    const items = buildItems(b, repo, { uploads: [{ key: 'up:a', name: 'WO.pdf', type: 'application/pdf', size: 1, forKey: attached }] }, undefined, new Map([[drafted, draftFor(drafted)]]), true)
    const byKey = byKeyOf(items)
    expect(byKey.get(attached)).toMatchObject({ status: 'attached' })
    expect(byKey.get(attached)?.generatedBy).toBeUndefined()
    expect(byKey.get(drafted)).toMatchObject({ status: 'draft' })
    expect(byKey.get(drafted)?.generatedBy).toBeUndefined()
  })

  it('keeps the section with nothing to fold (the reviewer picked jobs for a tender with no data sheet)', () => {
    const b = BUNDLES[0]
    const bare: TenderBundle = { ...b, assessment: { ...b.assessment, documentChecklist: b.assessment.documentChecklist.filter((r) => !isDataSheet(r)) } }
    const items = buildItems(bare, repo, {}, undefined, undefined, true)
    const section = items.find((i) => i.key === PASTWORK_KEY)
    expect(section).toBeDefined()
    expect(section?.requiredBy).toBeUndefined()
    expect(section?.mandatory).toBeUndefined()
    // no clause page: the default order puts it after every document
    expect(defaultOrder(items).at(-1)).toBe(PASTWORK_KEY)
  })

  it('places the section in RFP order by default, without the rows it stands in for', () => {
    for (const b of BUNDLES) {
      const items = buildItems(b, repo, {}, undefined, undefined, true)
      const order = defaultOrder(items)
      const byKey = byKeyOf(items)
      expect(order.filter((k) => k === PASTWORK_KEY)).toHaveLength(1)
      expect(order.some((k) => byKey.get(k)?.generatedBy === 'pastwork')).toBe(false)
      const pages = order.slice(4).map((k) => firstPage(byKey.get(k)?.requiredBy))
      expect([...pages].sort((x, y) => x - y)).toEqual(pages)
      expect(packOrder(items, {})).toEqual(order)
      expect(packOrder(items, undefined)).toEqual(order)
    }
  })

  it('puts the section in a saved order in place of the first row it stands in for, else last, once', () => {
    for (const b of BUNDLES) {
      const before = defaultOrder(buildItems(b, repo, {}))
      const items = buildItems(b, repo, { order: before }, undefined, undefined, true)
      const folded = new Set(items.filter((i) => i.generatedBy === 'pastwork').map((i) => i.key))
      const firstFolded = before.findIndex((k) => folded.has(k))
      const order = packOrder(items, { order: before })
      expect(order.indexOf(PASTWORK_KEY)).toBe(firstFolded)
      expect(order.filter((k) => folded.has(k))).toEqual([])
      expect(order).toEqual([...before.slice(0, firstFolded), PASTWORK_KEY, ...before.slice(firstFolded).filter((k) => !folded.has(k))])

      const noFold = before.filter((k) => !folded.has(k))
      expect(packOrder(items, { order: noFold })).toEqual([...noFold, PASTWORK_KEY])
      expect(packOrder(items, { order: [PASTWORK_KEY, ...noFold, PASTWORK_KEY] })).toEqual([PASTWORK_KEY, ...noFold])
      expect(packOrder(items, { order: [] })).toEqual([PASTWORK_KEY])
    }
  })

  it('sorts the section with the documents in RFP order, not with the generated pages', () => {
    const b = BUNDLES[0]
    const items = buildItems(b, repo, {}, undefined, undefined, true)
    const byKey = byKeyOf(items)
    const docs = defaultOrder(items).slice(4).filter((k) => k !== PASTWORK_KEY)
    // the section saved at the top, as a sys page would be: RFP order moves it to its clause's place
    const sorted = rfpSorted([PASTWORK_KEY, 'sys:index', 'sys:cover', ...docs], byKey)
    expect(sorted.slice(0, 2)).toEqual(['sys:index', 'sys:cover'])
    expect(sorted.slice(2)).toEqual(defaultOrder(items).slice(4))
  })

  it('points work-register evidence at the section', () => {
    let pointed = 0
    for (const b of BUNDLES) {
      const items = buildItems(b, repo, {}, undefined, undefined, true)
      const order = packOrder(items, {})
      const { paged } = paginate(order, byKeyOf(items), b)
      for (const c of complianceRows(b)) {
        const ev = evidenceFor(c, paged)
        const firstKnown = c.evidenceRefs.findIndex((r) => r in WORK_REGISTER_CATEGORY || paged.some((p) => p.item.repo?.id === r || p.item.row?.repositoryId === r))
        if (firstKnown >= 0 && c.evidenceRefs[firstKnown] in WORK_REGISTER_CATEGORY) {
          expect(ev?.item.key).toBe(PASTWORK_KEY)
          pointed += 1
        }
      }
    }
    expect(pointed).toBeGreaterThan(0)
  })
})

// ── The team argument (a mirror of build_items(team=...), is_team_row and evidence_for's team branch) ──

const row = (document: string, over: Partial<DocumentChecklistRow> = {}): DocumentChecklistRow => ({
  document,
  requiredBy: 'p. 20 · cl. 6.1',
  formatAnnexure: 'Not specified',
  mandatory: true,
  status: 'Missing',
  repositoryId: null,
  owner: 'HR',
  note: '',
  autoAttached: false,
  ...over,
})

const requirement = (text: string, evidenceRefs: string[] = []): ComplianceRow => ({
  requirement: text,
  pageClause: 'p. 9',
  mandatory: true,
  ourEvidence: '',
  evidenceRefs,
  status: 'Compliant',
  remarks: '',
})

const withRows = (b: TenderBundle, rows: DocumentChecklistRow[]): TenderBundle => ({ ...b, assessment: { ...b.assessment, documentChecklist: rows } })

/** The keys of a tender's rows the team section can stand in for (nothing else claims them), in checklist order. */
function teamKeys(b: TenderBundle): string[] {
  return buildItems(b, repo, {})
    .filter((i) => i.kind === 'doc' && !i.defaultOut && i.row && isTeamRow(i.row))
    .map((i) => i.key)
}

describe('which rows ask for the team', () => {
  // Expected values from running `is_team_row` (hive_intel/bidpack/model.py) on the same titles,
  // so the two readings stay one; the accented and non-ASCII cases are where JavaScript's own \b
  // would read differently from Python's.
  const cases: [string, boolean][] = [
    ['CVs of key personnel', true],
    ['Manpower details with CVs', true],
    ['Curriculum Vitae of the team leader', true],
    ['Résumé', true],
    ['RÉSUMÉ of the Team Leader', true],
    ['Résumé\u00a0and certificates', true],
    ['Resumes of 5 key resources', true],
    ['Key Personnel (Form T-4)', true],
    ['Team composition', true],
    ['Team details', true],
    ['Details of the proposed team', true],
    ['Composition of the proposed team', true],
    ['HR certificate plus 20+ resumes with team composition (scoring)', true],
    ['Manpower strength certificate', false],
    ['Payroll declaration', false],
    ['Offer letters', false],
    ['Undertaking that the core team will not change', false],
    ['Proposed team', false],
    ['Bio-data of staff', false],
    ['CVC', false],
    ['ECV', false],
    ['éCV', false],
    ['CVé', false],
    ['résuméx', false],
    ['CV\u0661', false],
    ['team_details', false],
    ['keypersonnel', false],
    ['Manpower proof for each office (digital content team)', false],
  ]
  it.each(cases)('%s → %s', (title, expected) => {
    expect(isTeamRow(row(title))).toBe(expected)
  })
})

describe('the team argument, omitted', () => {
  it('changes nothing, with or without the past-work section', () => {
    for (const b of BUNDLES) {
      for (const [, state] of statesFor(b)) {
        for (const pastWork of [false, true]) {
          const before = buildItems(b, repo, state, undefined, undefined, pastWork)
          const off = buildItems(b, repo, state, undefined, undefined, pastWork, false)
          expect(off).toEqual(before)
          expect(before.some((i) => i.key === TEAM_KEY || i.generatedBy === 'team' || i.sys === 'team')).toBe(false)
          const order = packOrder(off, state)
          expect(order).toEqual(packOrder(before, state))
          const { paged } = paginate(order, byKeyOf(off), b)
          for (const c of [...complianceRows(b), requirement('CVs of the key personnel')]) expect(evidenceFor(c, paged)?.item.sys).not.toBe('team')
        }
      }
    }
  })
})

describe('the team argument, given', () => {
  it('adds one section after the generated pages (after past work) and folds every team row with nothing of its own', () => {
    let foldedAny = 0
    for (const b of BUNDLES) {
      for (const pastWork of [false, true]) {
        const items = buildItems(b, repo, {}, undefined, undefined, pastWork, true)
        const head = ['sys:cover', 'sys:letter', 'sys:index', 'sys:compliance', ...(pastWork ? [PASTWORK_KEY] : []), TEAM_KEY]
        expect(items.slice(0, head.length).map((i) => i.key)).toEqual(head)
        const section = items[head.length - 1]
        expect(section).toMatchObject({ kind: 'sys', sys: 'team', status: 'generated', pages: 1, title: 'Proposed team and CVs', owner: 'Generated by HIVE' })
        const folded = items.filter((i) => i.generatedBy === 'team')
        const expected = teamKeys(b).filter((k) => !(pastWork && items.find((i) => i.key === k)?.generatedBy === 'pastwork'))
        expect(folded.map((f) => f.key)).toEqual(expected)
        foldedAny += folded.length
        for (const f of folded) expect(f).toMatchObject({ kind: 'doc', status: 'generated', defaultOut: 'generated', pages: 1 })
        if (folded.length) {
          expect(firstPage(section.requiredBy)).toBe(Math.min(...folded.map((f) => firstPage(f.requiredBy))))
          expect(section.mandatory).toBe(folded.some((f) => f.mandatory))
        }
        // everything else is as without the section
        const plain = byKeyOf(buildItems(b, repo, {}, undefined, undefined, pastWork))
        for (const i of items) {
          if (i.key === TEAM_KEY || i.generatedBy === 'team') continue
          expect(i).toEqual(plain.get(i.key))
        }
      }
    }
    // the static tenders ask for resumes of key resources: the section has rows to stand in for
    expect(foldedAny).toBeGreaterThan(0)
  })

  it('leaves a team row with an attached file, a drafted document or one past work folds where it is', () => {
    const b = withRows(BUNDLES[0], [
      row('CVs of the key personnel'),
      row('Curriculum vitae of the team leader'),
      row('Experience data sheet with CVs of the project team', { repositoryId: 'work-details-event-management' }),
      row('Team composition', { requiredBy: 'p. 31' }),
    ])
    const [attached, drafted, sheet, plain] = docKeys(b.assessment.documentChecklist)
    const items = buildItems(b, repo, { uploads: [{ key: 'up:a', name: 'CVs.pdf', type: 'application/pdf', size: 1, forKey: attached }] }, undefined, new Map([[drafted, draftFor(drafted)]]), true, true)
    const byKey = byKeyOf(items)
    expect(byKey.get(attached)).toMatchObject({ status: 'attached' })
    expect(byKey.get(attached)?.generatedBy).toBeUndefined()
    expect(byKey.get(drafted)).toMatchObject({ status: 'draft' })
    expect(byKey.get(drafted)?.generatedBy).toBeUndefined()
    expect(byKey.get(sheet)?.generatedBy).toBe('pastwork')
    expect(byKey.get(plain)?.generatedBy).toBe('team')
    expect(byKey.get(TEAM_KEY)).toMatchObject({ requiredBy: 'p. 31', mandatory: true })
  })

  it('carries the one format its rows share, and none when they differ', () => {
    const one = buildItems(withRows(BUNDLES[0], [row('CVs', { formatAnnexure: 'Annexure-7' }), row('Team details', { formatAnnexure: 'Annexure-7' })]), repo, {}, undefined, undefined, false, true)
    expect(one.find((i) => i.key === TEAM_KEY)?.format).toBe('Annexure-7')
    const two = buildItems(withRows(BUNDLES[0], [row('CVs', { formatAnnexure: 'Annexure-7' }), row('Team details', { formatAnnexure: 'Form T-2' })]), repo, {}, undefined, undefined, false, true)
    expect(two.find((i) => i.key === TEAM_KEY)?.format).toBeUndefined()
  })

  it('keeps the section with nothing to fold, last in the default order and after the past-work section', () => {
    const b = withRows(BUNDLES[0], BUNDLES[0].assessment.documentChecklist.filter((r) => !isTeamRow(r) && !isDataSheet(r)))
    const items = buildItems(b, repo, {}, undefined, undefined, true, true)
    const section = items.find((i) => i.key === TEAM_KEY)
    expect(section?.requiredBy).toBeUndefined()
    expect(section?.mandatory).toBeUndefined()
    expect(defaultOrder(items).slice(-2)).toEqual([PASTWORK_KEY, TEAM_KEY])
    expect(packOrder(items, { order: [] })).toEqual([PASTWORK_KEY, TEAM_KEY])
  })

  it('puts the section in a saved order in place of the first row it stands in for, else last, once', () => {
    for (const b of BUNDLES) {
      if (!teamKeys(b).length) continue
      const before = defaultOrder(buildItems(b, repo, {}))
      const items = buildItems(b, repo, { order: before }, undefined, undefined, false, true)
      const folded = new Set(items.filter((i) => i.generatedBy === 'team').map((i) => i.key))
      const firstFolded = before.findIndex((k) => folded.has(k))
      const order = packOrder(items, { order: before })
      expect(order).toEqual([...before.slice(0, firstFolded), TEAM_KEY, ...before.slice(firstFolded).filter((k) => !folded.has(k))])
      const noFold = before.filter((k) => !folded.has(k))
      expect(packOrder(items, { order: noFold })).toEqual([...noFold, TEAM_KEY])
      expect(packOrder(items, { order: [TEAM_KEY, ...noFold, TEAM_KEY] })).toEqual([TEAM_KEY, ...noFold])
    }
  })

  it('sorts the section with the documents in RFP order', () => {
    const b = BUNDLES.find((x) => teamKeys(x).length) ?? BUNDLES[0]
    const items = buildItems(b, repo, {}, undefined, undefined, true, true)
    const docs = defaultOrder(items).slice(4).filter((k) => k !== TEAM_KEY)
    expect(rfpSorted([TEAM_KEY, 'sys:cover', ...docs], byKeyOf(items))).toEqual(['sys:cover', ...defaultOrder(items).slice(4)])
  })

  it('never points compliance evidence at the section (evidence_for has no team branch)', () => {
    for (const b of BUNDLES) {
      const items = buildItems(b, repo, {}, undefined, undefined, true, true)
      const { paged } = paginate(packOrder(items, {}), byKeyOf(items), b)
      expect(paged.some((p) => p.item.key === TEAM_KEY)).toBe(true)
      for (const c of [...complianceRows(b), requirement('CVs of the key personnel proposed')]) expect(evidenceFor(c, paged)?.item.key).not.toBe(TEAM_KEY)
    }
  })
})
