import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ChecklistItem, PastWorkCriterion, SubmissionChecklist, TeamRole } from '../api/types'
import type { UploadMeta } from '../state/store'
import { attachFile, type AttachDeps, type AttachNote, type AttachTarget, type SendResult } from './attach'
import { checklistGroups, leftLine, openChecklist, rowAction, rowTitle, runRowAction, type RowDoc, type StripActions } from './checklist'
import { SubmitStripView } from './SubmitStrip'
import { docsStatus, packStatus, readSubView, subViewsFor, teamStatus, withSubView, workStatus } from './subViews'

// The Documents tab's sub-views (which one a URL shows, the mark on each), the compact "Before you
// submit" strip (groups, counts, one-line rows, the action of each row, the ready state), and
// attaching a file to one document. Made-up data only; nothing here reaches a service.

const row = (over: Partial<ChecklistItem> & Pick<ChecklistItem, 'id' | 'kind' | 'title'>): ChecklistItem => ({ detail: '', keys: [], ...over })

const checklist: SubmissionChecklist = {
  items: [
    row({ id: 'cv-sign:P1', kind: 'sign_every_page', title: 'Sign the CV: Asha Rao', detail: 'Asha Rao signs the certification at the end of the CV.', keys: ['sys:team'] }),
    row({ id: 'cv-blank:P1', kind: 'blank', title: 'Fill 2 blanks: CV of Asha Rao', detail: 'The records do not give the nationality.', keys: ['sys:team'] }),
    row({ id: 'blank:letter', kind: 'blank', title: 'Fill 1 blank: Bid security declaration', detail: 'The date is not on record.', keys: ['doc:Bid security declaration'] }),
    row({ id: 'insert:doc:Solvency certificate', kind: 'unembedded', title: 'Insert: Solvency certificate', detail: 'No file is attached, so the pack prints a page to be replaced.', keys: ['doc:Solvency certificate'] }),
    row({ id: 'insert:doc:EMD receipt', kind: 'unembedded', title: 'Insert: EMD receipt', detail: 'No file is attached.', keys: ['doc:EMD receipt'] }),
    row({ id: 'approval', kind: 'approval', title: 'Review and approve 2 drafts', detail: 'Drafts print with a review tag until approved.', keys: ['doc:Solvency certificate', 'doc:Bid security declaration'] }),
    row({ id: 'compliance:1', kind: 'compliance', title: 'Not in the compliance statement: ISO 9001 certificate', detail: 'Assessed as Partially Compliant.' }),
    row({ id: 'separate', kind: 'separate', title: 'Financial bid goes separately', detail: 'It is uploaded in its own envelope.' }),
    row({ id: 'later', kind: 'not-yet-known' as never, title: 'A kind this screen does not know' }),
  ],
  counts: {},
}

const docs = new Map<string, RowDoc>([
  ['doc:Solvency certificate', { key: 'doc:Solvency certificate', status: 'approved', drafted: true }],
  ['doc:Bid security declaration', { key: 'doc:Bid security declaration', status: 'draft', drafted: true }],
  ['doc:EMD receipt', { key: 'doc:EMD receipt', status: 'missing', drafted: false }],
])

const noActions: StripActions = { onAttach: () => {}, onEdit: () => {}, onShow: () => {}, onOpenCv: () => {} }
const view = (props: Partial<Parameters<typeof SubmitStripView>[0]> = {}) =>
  renderToStaticMarkup(<SubmitStripView checklist={checklist} docs={docs} on={noActions} {...props} />)

describe('sub-views in the URL', () => {
  const at = (q: string) => new URLSearchParams(q)

  it('the documents by default, and each sub-view by its own name', () => {
    expect(readSubView(at('tab=documents'), true)).toBe('docs')
    expect(readSubView(at('tab=documents&sub=past-work'), true)).toBe('work')
    expect(readSubView(at('tab=documents&sub=team'), true)).toBe('team')
    expect(readSubView(at('tab=documents&sub=pack'), true)).toBe('pack')
    expect(readSubView(at('tab=documents&sub=nonsense'), true)).toBe('docs')
    // the old param is not read
    expect(readSubView(at('tab=documents&view=pack'), true)).toBe('docs')
  })

  it('static mode has the documents and the bid pack only', () => {
    expect(subViewsFor(false)).toEqual(['docs', 'pack'])
    expect(subViewsFor(true)).toEqual(['docs', 'work', 'team', 'pack'])
    expect(readSubView(at('sub=past-work'), false)).toBe('docs')
    expect(readSubView(at('sub=team'), false)).toBe('docs')
    expect(readSubView(at('sub=pack'), false)).toBe('pack')
  })

  it('switching keeps the rest of the URL, and the default leaves no param behind', () => {
    const start = at('tab=documents&queue=1')
    const team = withSubView(start, 'team')
    expect(team.toString()).toBe('tab=documents&queue=1&sub=team')
    expect(start.toString()).toBe('tab=documents&queue=1')
    expect(withSubView(team, 'pack').get('sub')).toBe('pack')
    expect(withSubView(team, 'docs').toString()).toBe('tab=documents&queue=1')
    for (const v of subViewsFor(true)) expect(readSubView(withSubView(start, v), true)).toBe(v)
  })
})

describe('the mark on each sub-view', () => {
  it('documents: an amber count of those without a file, a tick when none', () => {
    expect(docsStatus(3, 20)).toMatchObject({ kind: 'open', n: 3, title: '3 documents still need a file' })
    expect(docsStatus(1, 20)).toMatchObject({ title: '1 document still needs a file' })
    expect(docsStatus(0, 20).kind).toBe('ok')
    expect(docsStatus(0, 0).kind).toBe('none')
  })

  it('past work and team: nothing until the picks are known, then what is short', () => {
    const c = (shortfall: number, isRequirement = true) => ({ isRequirement, shortfall }) as PastWorkCriterion
    expect(workStatus(null).kind).toBe('none')
    expect(workStatus([c(0, false)]).kind).toBe('none')
    expect(workStatus([c(0), c(0)]).kind).toBe('ok')
    expect(workStatus([c(0), c(2), c(1)])).toMatchObject({ kind: 'open', n: 2 })
    const r = (needed: number, covered: number | null, picks = 0) => ({ needed, covered, picks: Array.from({ length: picks }) }) as TeamRole
    expect(teamStatus(null).kind).toBe('none')
    expect(teamStatus([r(1, 1), r(2, null, 2)]).kind).toBe('ok')
    expect(teamStatus([r(1, 1), r(2, 1), r(1, null, 0)])).toMatchObject({ kind: 'open', n: 2 })
  })

  it('bid pack: the pages of the made file, a dot once the pack changed, what is open before a file', () => {
    expect(packStatus({ pages: 107, stale: false, open: 0 })).toMatchObject({ kind: 'count', n: 107 })
    expect(packStatus({ pages: 107, stale: true, open: 0 }).kind).toBe('changed')
    expect(packStatus({ pages: null, stale: false, open: 4 })).toMatchObject({ kind: 'open', n: 4 })
    expect(packStatus({ pages: null, stale: false, open: 0 }).kind).toBe('none')
  })
})

describe('the strip', () => {
  it('one line: how many things are left, and a chip per group with its count', () => {
    const html = view()
    expect(html).toContain('data-submit-strip="open"')
    expect(html).toContain(leftLine(8))
    expect(html).toContain('8 things left before this can be submitted')
    const chips = [...html.matchAll(/data-strip-group="([a-z_]+)"/g)].map((m) => m[1])
    // what can be cleared on screen first; groups with nothing in them are not there
    expect(chips).toEqual(['unembedded', 'blank', 'sign_every_page', 'compliance', 'approval', 'separate'])
    expect(html).toMatch(/Files to insert<\/span><span[^>]*>2</)
    expect(html).toMatch(/Blanks to fill<\/span><span[^>]*>2</)
    expect(html).toMatch(/Signatures<\/span><span[^>]*>1</)
    expect(html).not.toContain('Stamp paper')
    // a kind the screen does not know is neither listed nor counted
    expect(html).not.toContain('A kind this screen does not know')
  })

  it('starts closed: no row shows until a chip is clicked', () => {
    const html = view()
    expect(html).not.toContain('data-strip-row=')
    expect(html).not.toContain('data-strip-open=')
    expect(html).not.toContain('aria-expanded="true"')
    expect(html).not.toContain('Solvency certificate')
  })

  it('an open group lists only its rows, each on one line with its explanation behind "why"', () => {
    const html = view({ openKind: 'unembedded' })
    expect(html).toContain('data-strip-open="unembedded"')
    expect(html).toMatch(/data-strip-group="unembedded" aria-expanded="true"/)
    expect([...html.matchAll(/data-strip-row="/g)]).toHaveLength(2)
    // the group's name is not repeated in each title
    expect(html).toContain('>Solvency certificate</span>')
    expect(html).not.toContain('Insert: Solvency certificate')
    expect(html).not.toContain('Sign the CV')
    // the long sentence is kept, but hidden until asked for
    expect(html).toMatch(/<p id="[^"]+" hidden="" class="[^"]*">No file is attached, so the pack prints a page to be replaced\.<\/p>/)
    expect(html).toContain('aria-label="Why: Solvency certificate"')
    const open = view({ openKind: 'unembedded', whyOpen: true })
    expect(open).not.toMatch(/<p id="[^"]+" hidden=""/)
  })

  it('each row has the one action that moves it forward', () => {
    const files = view({ openKind: 'unembedded' })
    // a stored draft page can be replaced by the real file; a missing one is attached
    expect(files).toMatch(/data-strip-action="attach" data-doc-key="doc:Solvency certificate"[^>]*aria-label="Attach file: Solvency certificate \(PDF or image\)"/)
    expect(files).toMatch(/data-strip-action="attach" data-doc-key="doc:EMD receipt"/)
    expect(files).toContain('PDF or image')
    const blanks = view({ openKind: 'blank' })
    expect(blanks).toMatch(/data-strip-action="cv"[^>]*aria-label="Open CV: Fill 2 blanks: CV of Asha Rao"/)
    expect(blanks).toMatch(/data-strip-action="edit" data-doc-key="doc:Bid security declaration"/)
    expect(view({ openKind: 'sign_every_page' })).toContain('data-strip-action="cv"')
    // the first draft still to approve, not the one already approved
    expect(view({ openKind: 'approval' })).toMatch(/data-strip-action="review" data-doc-key="doc:Bid security declaration"/)
    // nothing to click for what is only done by hand
    expect(view({ openKind: 'compliance' })).not.toContain('data-strip-action=')
    expect(view({ openKind: 'compliance' })).toContain('>ISO 9001 certificate</span>')
    expect(view({ openKind: 'separate' })).not.toContain('data-strip-action=')
  })

  it('a file on its way shows on its row, and a failure says what went wrong', () => {
    const sending = view({ openKind: 'unembedded', notes: { 'doc:EMD receipt': { kind: 'sending', text: 'Sending emd.pdf…' } } })
    expect(sending).toMatch(/data-doc-key="doc:EMD receipt" disabled="" aria-busy="true"/)
    expect(sending).toContain('Sending…')
    const failed = view({ openKind: 'unembedded', notes: { 'doc:EMD receipt': { kind: 'error', text: 'HIVE did not store emd.pdf.' } } })
    expect(failed).toMatch(/role="alert"[^>]*>HIVE did not store emd\.pdf\.</)
    expect(failed).not.toMatch(/data-doc-key="doc:EMD receipt" disabled/)
  })

  it('nothing left: a calm ready state, no chips', () => {
    const html = view({ checklist: { items: [], counts: {} } })
    expect(html).toContain('data-submit-strip="ready"')
    expect(html).toContain('Ready to submit')
    expect(html).not.toContain('data-strip-group=')
    expect(html).not.toContain('things left')
  })

  it('before the first answer: one quiet line; a failed check offers to try again', () => {
    expect(view({ checklist: null })).toContain('Checking what is left before submitting…')
    const failed = view({ checklist: null, error: '503 Service Unavailable', onRetry: () => {} })
    expect(failed).toContain('data-submit-strip="error"')
    expect(failed).toContain('Could not check what is left before submitting.')
    expect(failed).toContain('Try again')
    // the service's own words stay off the screen
    expect(failed).not.toContain('503')
  })
})

describe('the rows behind the strip', () => {
  it('counts one thing, and many', () => {
    expect(leftLine(1)).toBe('1 thing left before this can be submitted')
    expect(leftLine(23)).toBe('23 things left before this can be submitted')
    expect(checklistGroups(checklist).total).toBe(8)
  })

  it('drops the group name from a title, and nothing else', () => {
    expect(rowTitle({ title: 'Insert: EMD receipt' })).toBe('EMD receipt')
    expect(rowTitle({ title: 'Not in the compliance statement: Three similar works' })).toBe('Three similar works')
    expect(rowTitle({ title: 'Sign the CV: Asha Rao' })).toBe('Sign the CV: Asha Rao')
    expect(rowTitle({ title: 'Insert:' })).toBe('Insert:')
  })

  it('a document the screen does not list gets no button; a document without a draft is written, not edited', () => {
    expect(rowAction(row({ id: 'insert:x', kind: 'unembedded', title: 'Insert: X', keys: ['doc:X'] }), docs)).toBeNull()
    const plain = new Map<string, RowDoc>([['doc:Y', { key: 'doc:Y', status: 'missing', drafted: false }]])
    expect(rowAction(row({ id: 'blank:y', kind: 'blank', title: 'Fill: Y', keys: ['doc:Y'] }), plain)).toEqual({ kind: 'edit', docKey: 'doc:Y', label: 'Write it' })
    expect(rowAction(row({ id: 'stamp:y', kind: 'stamp_paper', title: 'Stamp paper: Y', keys: ['doc:Y'] }), plain)).toEqual({ kind: 'show', docKey: 'doc:Y', label: 'Show' })
    const attached = new Map<string, RowDoc>([['doc:Y', { key: 'doc:Y', status: 'attached', drafted: false }]])
    expect(rowAction(row({ id: 'insert:y', kind: 'unembedded', title: 'Insert: Y', keys: ['doc:Y'] }), attached)).toMatchObject({ kind: 'attach', label: 'Replace file' })
  })

  it('a row whose file the service has just stored disappears before the next check', () => {
    const left = openChecklist(checklist, new Set(['doc:EMD receipt']))
    expect(left?.items.map((i) => i.id)).not.toContain('insert:doc:EMD receipt')
    expect(left?.items).toHaveLength(checklist.items.length - 1)
    // other rows about the same document stay (its approval, its blanks)
    expect(openChecklist(checklist, new Set(['doc:Solvency certificate']))?.items.map((i) => i.id)).toContain('approval')
    expect(openChecklist(checklist, new Set())).toBe(checklist)
    expect(openChecklist(null, new Set(['doc:EMD receipt']))).toBeNull()
  })

  it("a row's button asks the page for exactly its document", () => {
    const on = { onAttach: vi.fn(), onEdit: vi.fn(), onShow: vi.fn(), onOpenCv: vi.fn() }
    const act = (id: string) => {
      const item = checklist.items.find((i) => i.id === id)
      const action = item && rowAction(item, docs)
      if (!action) throw new Error(`no action for ${id}`)
      runRowAction(action, on)
    }
    act('insert:doc:EMD receipt')
    expect(on.onAttach).toHaveBeenCalledExactlyOnceWith('doc:EMD receipt')
    act('blank:letter')
    expect(on.onEdit).toHaveBeenCalledExactlyOnceWith('doc:Bid security declaration')
    act('approval')
    expect(on.onShow).toHaveBeenCalledExactlyOnceWith('doc:Bid security declaration')
    act('cv-blank:P1')
    expect(on.onOpenCv).toHaveBeenCalledTimes(1)
  })
})

describe('attaching a file to a document', () => {
  const pdf = (name = 'emd.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' })
  const target: AttachTarget = { key: 'doc:EMD receipt', title: 'EMD receipt', kind: 'doc' }

  function deps(over: Partial<AttachDeps> = {}) {
    const uploads: UploadMeta[] = []
    const notes: (AttachNote | null)[] = []
    const d: AttachDeps = {
      live: true,
      uploads: () => [...uploads],
      add: vi.fn((m: UploadMeta) => void uploads.push(m)),
      remove: vi.fn((key: string) => void uploads.splice(0, uploads.length, ...uploads.filter((u) => u.key !== key))),
      remember: vi.fn(),
      forget: vi.fn(),
      nextKey: () => 'up:1',
      send: vi.fn(async (): Promise<SendResult> => 'stored'),
      noteUploads: vi.fn(),
      setNote: vi.fn((_key: string, n: AttachNote | null) => void notes.push(n)),
      toast: vi.fn(),
      hasFile: () => true,
      regenerate: vi.fn(async () => true),
      ...over,
    }
    return { d, uploads, notes }
  }

  it('live: sends the file for exactly that document, marks the made file as changed and makes it again', async () => {
    const { d, uploads, notes } = deps()
    const file = pdf()
    expect(await attachFile(d, target, file)).toBe('stored')
    expect(uploads).toEqual([{ key: 'up:1', name: 'emd.pdf', type: 'application/pdf', size: file.size, forKey: 'doc:EMD receipt' }])
    // the service files it under the document's name
    expect(d.send).toHaveBeenCalledExactlyOnceWith(uploads[0], file, 'EMD receipt')
    expect(d.noteUploads).toHaveBeenCalledExactlyOnceWith([], [uploads[0]])
    expect(d.regenerate).toHaveBeenCalledTimes(1)
    // progress while it is on its way, then nothing left to say
    expect(notes[0]).toEqual({ kind: 'sending', text: 'Sending emd.pdf…' })
    expect(notes.at(-1)).toBeNull()
  })

  it('live, no file made yet: nothing to make again', async () => {
    const { d } = deps({ hasFile: () => false })
    await attachFile(d, target, pdf())
    expect(d.send).toHaveBeenCalledTimes(1)
    expect(d.regenerate).not.toHaveBeenCalled()
  })

  it('live, the service did not take it: says so in a sentence and makes nothing again', async () => {
    const { d, notes } = deps({ send: vi.fn(async (): Promise<SendResult> => 'failed') })
    expect(await attachFile(d, target, pdf())).toBe('failed')
    expect(notes.at(-1)).toEqual({ kind: 'error', text: 'HIVE did not store emd.pdf. It is kept in this browser only: attach it again to retry.' })
    expect(d.regenerate).not.toHaveBeenCalled()
  })

  it('live: a file the pack cannot show is turned away before anything is kept or sent', async () => {
    const { d, uploads, notes } = deps()
    expect(await attachFile(d, target, new File(['x'], 'emd.xlsx', { type: 'application/vnd.ms-excel' }))).toBe('rejected')
    expect(uploads).toEqual([])
    expect(d.send).not.toHaveBeenCalled()
    expect(notes.at(-1)).toEqual({ kind: 'error', text: '“emd.xlsx” is not a PDF or an image. Attach a PDF, JPG or PNG.' })
  })

  it('live, replacing: the file this browser attached before gives way to the new one', async () => {
    const old: UploadMeta = { key: 'up:0', name: 'old.pdf', type: 'application/pdf', size: 3, forKey: 'doc:EMD receipt' }
    const { d, uploads } = deps()
    uploads.push(old)
    await attachFile(d, { ...target, upload: old }, pdf('new.pdf'))
    expect(d.forget).toHaveBeenCalledWith('up:0')
    expect(uploads.map((u) => u.name)).toEqual(['new.pdf'])
    expect(d.noteUploads).toHaveBeenCalledWith([old], [uploads[0]])
  })

  it('static mode: the file stays in this browser, nothing is sent and nothing is made', async () => {
    const { d, uploads } = deps({ live: false })
    expect(await attachFile(d, target, new File(['x'], 'anything.xlsx', { type: '' }))).toBe('local')
    expect(uploads).toHaveLength(1)
    expect(d.send).not.toHaveBeenCalled()
    expect(d.noteUploads).not.toHaveBeenCalled()
    expect(d.regenerate).not.toHaveBeenCalled()
  })
})
