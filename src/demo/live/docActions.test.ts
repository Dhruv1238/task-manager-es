import { describe, expect, it, vi } from 'vitest'
import type { PackItem } from '../pack/model'
import type { UploadMeta } from '../state/store'
import { addFileAfter, type AddAfterDeps, type AttachNote, type SendResult } from './attach'
import {
  canReplaceWithFile,
  COVER_ROW,
  fileState,
  insertAfter,
  moreActions,
  packKeysOf,
  putBack,
  standInKey,
  withExtras,
  type DocActionState,
  type MoreActionId,
} from './docActions'

// What can be done to one document of the bid pack, and the order changes behind it. Made-up data.

const doc = (over: Partial<PackItem> = {}): PackItem => ({ key: 'doc:GST certificate', kind: 'doc', title: 'GST certificate', status: 'ready', pages: 1, ...over })
const LETTER_ROW = doc({ key: 'doc:Technical Bid Cover Letter, signed by authorised signatory', title: 'Technical Bid Cover Letter, signed by authorised signatory', status: 'draft' })
const ORDER = ['sys:cover', 'sys:letter', 'sys:index', 'sys:compliance', LETTER_ROW.key, 'doc:GST certificate', 'doc:PAN card']

describe('the key a row prints (and is edited) under', () => {
  it('a row a generated page stands in for: that page', () => {
    expect(standInKey(doc({ generatedBy: 'letter' }), { live: false, order: ORDER })).toBe('sys:letter')
    expect(standInKey(doc({ generatedBy: 'pastwork' }), { live: true, order: ORDER })).toBe('sys:pastwork')
  })

  it('live, a cover letter row with nothing of its own folds into the covering letter (house.py _fold_cover_letter)', () => {
    expect(standInKey(LETTER_ROW, { live: true, order: ORDER })).toBe('sys:letter')
    // taken out together, it still folds (so "Put back" brings both)
    expect(standInKey(LETTER_ROW, { live: true, order: ORDER.filter((k) => k !== 'sys:letter' && k !== LETTER_ROW.key) })).toBe('sys:letter')
  })

  it('it is its own key with a file or a draft, without the covering letter in the pack, and in static mode', () => {
    const upload = { key: 'srv:d1', name: 'letter.pdf', type: 'application/pdf', size: 1, documentId: 'd1' }
    expect(standInKey({ ...LETTER_ROW, upload }, { live: true, order: ORDER })).toBeUndefined()
    expect(standInKey({ ...LETTER_ROW, draft: { key: LETTER_ROW.key } as PackItem['draft'] }, { live: true, order: ORDER })).toBeUndefined()
    expect(standInKey(LETTER_ROW, { live: true, order: ORDER.filter((k) => k !== 'sys:letter') })).toBeUndefined()
    expect(standInKey(LETTER_ROW, { live: false, order: ORDER })).toBeUndefined()
    expect(standInKey(doc(), { live: true, order: ORDER })).toBeUndefined()
  })

  it('matches the rows the service folds, not every row that names a letter', () => {
    for (const t of ['Covering letter on letterhead', 'Bid submission letter', 'Technical bid forwarding letter', 'Cover Letter']) expect(COVER_ROW.test(t)).toBe(true)
    for (const t of ['Letter of authorisation', 'Power of attorney', 'Covered works list']) expect(COVER_ROW.test(t)).toBe(false)
  })

  it('a folded letter row is in the pack through both keys; a generated row through its page only', () => {
    expect(packKeysOf(LETTER_ROW, 'sys:letter')).toEqual([LETTER_ROW.key, 'sys:letter'])
    expect(packKeysOf(doc({ generatedBy: 'letter' }), 'sys:letter')).toEqual(['sys:letter'])
    expect(packKeysOf(doc(), undefined)).toEqual(['doc:GST certificate'])
  })
})

describe('which documents a file can replace', () => {
  it('every checklist row, including one folded into Past work or Team; not the covering letter or compliance rows, sys pages or added files', () => {
    expect(canReplaceWithFile(doc())).toBe(true)
    expect(canReplaceWithFile(doc({ status: 'draft' }))).toBe(true)
    expect(canReplaceWithFile(doc({ generatedBy: 'pastwork' }))).toBe(true)
    expect(canReplaceWithFile(doc({ generatedBy: 'team' }))).toBe(true)
    expect(canReplaceWithFile(doc({ generatedBy: 'letter' }))).toBe(false)
    expect(canReplaceWithFile(doc({ generatedBy: 'compliance' }))).toBe(false)
    expect(canReplaceWithFile({ kind: 'sys' })).toBe(false)
    expect(canReplaceWithFile({ kind: 'upload' })).toBe(false)
  })
})

describe('order changes', () => {
  it('insertAfter puts the key right after, moves it if already there, and appends when the anchor is gone', () => {
    expect(insertAfter(['a', 'b', 'c'], 'a', 'x')).toEqual(['a', 'x', 'b', 'c'])
    expect(insertAfter(['a', 'x', 'b'], 'b', 'x')).toEqual(['a', 'b', 'x'])
    expect(insertAfter(['a', 'b'], 'zz', 'x')).toEqual(['a', 'b', 'x'])
  })

  it('putBack returns a key where the default order has it, not at the end', () => {
    const defaults = ['sys:cover', 'sys:letter', 'doc:A', 'doc:B', 'doc:C']
    expect(putBack(['sys:cover', 'sys:letter', 'doc:A', 'doc:C'], ['doc:B'], defaults)).toEqual(['sys:cover', 'sys:letter', 'doc:A', 'doc:B', 'doc:C'])
    // the team's own order around it is kept
    expect(putBack(['doc:C', 'sys:cover', 'doc:A'], ['doc:B'], defaults)).toEqual(['doc:C', 'sys:cover', 'doc:A', 'doc:B'])
    // nothing before it is in: before the first that follows
    expect(putBack(['doc:B', 'doc:C'], ['sys:cover'], defaults)).toEqual(['sys:cover', 'doc:B', 'doc:C'])
    // a folded letter row comes back with its covering letter
    expect(putBack(['sys:cover', 'doc:B'], ['doc:A', 'sys:letter'], defaults)).toEqual(['sys:cover', 'sys:letter', 'doc:A', 'doc:B'])
    // an added file the default does not know: at the end; nothing twice
    expect(putBack(['doc:A'], ['up:1', 'doc:A'], defaults)).toEqual(['doc:A', 'up:1'])
  })
})

describe('added files in the list', () => {
  const rows = [doc({ key: 'doc:A', title: 'A' }), doc({ key: 'doc:B', title: 'B', generatedBy: 'letter' }), doc({ key: 'doc:C', title: 'C' })]
  const extra = (key: string): PackItem => ({ key, kind: 'upload', title: key, status: 'attached', pages: 2 })
  const items = [...rows, extra('up:1'), extra('up:2'), extra('up:3'), extra('up:4')]
  const keyOf = (k: string) => (k === 'sys:letter' ? 'doc:B' : undefined)

  it('sit under the row they follow in the pack (a generated page counts as its row); before every row first; out of the pack last', () => {
    const order = ['sys:cover', 'up:3', 'doc:A', 'up:2', 'up:1', 'sys:letter', 'up:4', 'doc:C']
    expect(withExtras(rows, items, order, keyOf).map((r) => r.key)).toEqual(['up:3', 'doc:A', 'up:2', 'up:1', 'doc:B', 'up:4', 'doc:C'])
    expect(withExtras(rows, items, ['doc:A', 'doc:C'], keyOf).map((r) => r.key)).toEqual(['doc:A', 'doc:B', 'doc:C', 'up:1', 'up:2', 'up:3', 'up:4'])
  })

  it('no added files: the rows as they are', () => {
    expect(withExtras(rows, rows, ['doc:A'], keyOf)).toEqual(rows)
  })
})

describe('what became of an attached file', () => {
  const up = (key: string, documentId?: string) => ({ key, name: 'f.pdf', type: 'application/pdf', size: 1, documentId })
  it('local in static mode and before HIVE stored it; stored once HIVE has it; held when inserted from the vault', () => {
    const none = new Set<string>()
    expect(fileState(doc(), true, none)).toBe('none')
    expect(fileState(doc({ upload: up('up:1') }), false, none)).toBe('local')
    expect(fileState(doc({ upload: up('up:1', 'd1') }), false, none)).toBe('local')
    expect(fileState(doc({ upload: up('up:1') }), true, none)).toBe('local')
    expect(fileState(doc({ upload: up('up:1', 'd1') }), true, none)).toBe('stored')
    expect(fileState(doc({ upload: up('srv:d1', 'd1') }), true, none)).toBe('stored')
    expect(fileState(doc({ upload: up('srv:d1', 'd1') }), true, new Set(['doc:GST certificate']))).toBe('held')
  })
})

describe('the More menu, per document', () => {
  const state = (over: Partial<DocActionState> = {}): DocActionState => ({
    live: true,
    kind: 'doc',
    status: 'ready',
    inPack: true,
    fixed: false,
    leftOut: false,
    file: 'none',
    hasPages: true,
    canWord: false,
    standIn: false,
    ...over,
  })
  const ids = (s: DocActionState): MoreActionId[] => moreActions(s).map((a) => a.id)

  it('a document from the vault or typed by HIVE: replace it with a file, add pages after, take it out, Word', () => {
    expect(ids(state())).toEqual(['replace', 'add-after', 'remove', 'word'])
    // editable: "Edit" covers the Word copy
    expect(ids(state({ status: 'draft', canWord: true }))).toEqual(['replace', 'add-after', 'remove'])
    expect(ids(state({ status: 'approved', canWord: true }))).toEqual(['replace', 'add-after', 'remove'])
  })

  it('a missing document: "Attach file" is the main button, so no "Replace with a file"; the task is one click away', () => {
    expect(ids(state({ status: 'missing' }))).toEqual(['add-after', 'remove', 'view-task'])
    // static mode still exports it
    expect(ids(state({ live: false, status: 'missing' }))).toEqual(['add-after', 'remove', 'word', 'view-task'])
  })

  it('an attached file: "Replace file" is on the header; removing it only where it can really go', () => {
    expect(ids(state({ status: 'attached', file: 'local' }))).toEqual(['remove-file', 'add-after', 'remove', 'word'])
    expect(ids(state({ status: 'attached', file: 'held' }))).toEqual(['remove-file', 'add-after', 'remove', 'word'])
    expect(moreActions(state({ status: 'attached', file: 'held' }))[0].hint).toMatch(/vault/)
    // HIVE keeps a team upload: replace it, or take the document out of the pack
    expect(ids(state({ status: 'attached', file: 'stored' }))).toEqual(['add-after', 'remove', 'word'])
  })

  it('the covering letter row: no file replaces it; open its page in the pack', () => {
    expect(ids(state({ status: 'generated', generatedBy: 'letter', standIn: true }))).toEqual(['add-after', 'remove', 'open-in-pack', 'word'])
    expect(ids(state({ status: 'out', generatedBy: 'letter', standIn: true, inPack: false, hasPages: false }))).toEqual(['add-after', 'put-back', 'word'])
  })

  it('a section (Past work, Team): its picks decide, so neither take out nor put back', () => {
    expect(ids(state({ kind: 'sys', status: 'generated', fixed: true, canWord: true }))).toEqual(['add-after'])
  })

  it('out of the pack: put back (or add, for one Kieth left out); pages cannot be added after it, Word needs it in', () => {
    const out = moreActions(state({ inPack: false, hasPages: false }))
    expect(out.map((a) => a.id)).toEqual(['replace', 'add-after', 'put-back', 'word'])
    expect(out.find((a) => a.id === 'add-after')?.disabled).toBe(true)
    expect(out.find((a) => a.id === 'word')?.disabled).toBe(true)
    expect(out.find((a) => a.id === 'put-back')?.label).toBe('Put back in the pack')
    expect(moreActions(state({ inPack: false, leftOut: true })).find((a) => a.id === 'put-back')?.label).toBe('Add to the pack')
  })

  it('an added file: add more after it, take it out, remove it when only this browser has it', () => {
    expect(ids(state({ kind: 'upload', status: 'attached', file: 'local' }))).toEqual(['remove-file', 'add-after', 'remove'])
    expect(ids(state({ kind: 'upload', status: 'attached', file: 'stored' }))).toEqual(['add-after', 'remove'])
    expect(ids(state({ kind: 'vault', status: 'ready' }))).toEqual(['add-after', 'remove'])
  })

  it('every action says what it does in a sentence', () => {
    for (const a of moreActions(state({ inPack: false }))) expect(a.hint).toMatch(/^[A-Z].*\.$/)
  })
})

describe('adding pages after a document, and replacing an added file', () => {
  const pdf = (name = 'brochure.pdf') => new File(['%PDF-1.7'], name, { type: 'application/pdf' })

  function deps(over: Partial<AddAfterDeps> = {}, start: UploadMeta[] = []) {
    const uploads: UploadMeta[] = [...start]
    let order = ['sys:cover', 'doc:A', 'up:old', 'doc:B']
    const notes: [string, AttachNote | null][] = []
    const d: AddAfterDeps = {
      live: true,
      uploads: () => [...uploads],
      add: vi.fn((m: UploadMeta) => void uploads.push(m)),
      remove: vi.fn((key: string) => void uploads.splice(0, uploads.length, ...uploads.filter((u) => u.key !== key))),
      remember: vi.fn(),
      forget: vi.fn(),
      nextKey: () => 'up:new',
      send: vi.fn(async (): Promise<SendResult> => 'stored'),
      noteUploads: vi.fn(),
      setNote: vi.fn((key: string, n: AttachNote | null) => void notes.push([key, n])),
      toast: vi.fn(),
      hasFile: () => true,
      regenerate: vi.fn(async () => true),
      order: () => order,
      setOrder: vi.fn((next: string[]) => {
        order = next
      }),
      ...over,
    }
    return { d, uploads, notes, order: () => order }
  }

  it('live: kept as a file of its own, placed right after the document in the pack, sent as such, the made file made again', async () => {
    const { d, uploads, order } = deps()
    const f = pdf()
    expect(await addFileAfter(d, f, { after: 'doc:A' })).toBe('up:new')
    expect(uploads).toEqual([{ key: 'up:new', name: 'brochure.pdf', type: 'application/pdf', size: f.size }])
    expect(order()).toEqual(['sys:cover', 'doc:A', 'up:new', 'up:old', 'doc:B'])
    // no forKey: the service stores it under its own up:… key
    expect(d.send).toHaveBeenCalledExactlyOnceWith(uploads[0], f)
    expect(d.regenerate).toHaveBeenCalledTimes(1)
  })

  it('static mode: the same, kept in this browser, nothing sent', async () => {
    const { d, order } = deps({ live: false })
    await addFileAfter(d, pdf(), { after: 'doc:B' })
    expect(order()).toEqual(['sys:cover', 'doc:A', 'up:old', 'doc:B', 'up:new'])
    expect(d.send).not.toHaveBeenCalled()
    expect(d.noteUploads).not.toHaveBeenCalled()
  })

  it('replacing an added file: the new one takes its place; one only this browser held is dropped', async () => {
    const old: UploadMeta = { key: 'up:old', name: 'old.pdf', type: 'application/pdf', size: 1 }
    const { d, uploads, order } = deps({}, [old])
    await addFileAfter(d, pdf(), { after: 'up:old', replaces: { key: 'up:old', local: true } })
    expect(order()).toEqual(['sys:cover', 'doc:A', 'up:new', 'doc:B'])
    expect(uploads.map((u) => u.key)).toEqual(['up:new'])
    expect(d.forget).toHaveBeenCalledWith('up:old')
  })

  it('replacing one HIVE stored: it leaves the pack but is not deleted (no route removes a team upload)', async () => {
    const old: UploadMeta = { key: 'up:old', name: 'old.pdf', type: 'application/pdf', size: 1, documentId: 'd1' }
    const { d, uploads, order } = deps({}, [old])
    await addFileAfter(d, pdf(), { after: 'up:old', replaces: { key: 'up:old', local: false } })
    expect(order()).toEqual(['sys:cover', 'doc:A', 'up:new', 'doc:B'])
    expect(uploads.map((u) => u.key)).toEqual(['up:old', 'up:new'])
    expect(d.remove).not.toHaveBeenCalled()
  })

  it('live: a file the pack cannot show is turned away with a sentence, nothing kept or moved', async () => {
    const { d, uploads, notes, order } = deps()
    expect(await addFileAfter(d, new File(['x'], 'list.xlsx', { type: 'application/vnd.ms-excel' }), { after: 'doc:A' })).toBeNull()
    expect(uploads).toEqual([])
    expect(order()).toEqual(['sys:cover', 'doc:A', 'up:old', 'doc:B'])
    expect(notes.at(-1)).toEqual(['doc:A', { kind: 'error', text: '“list.xlsx” is not a PDF or an image. Attach a PDF, JPG or PNG.' }])
  })
})
