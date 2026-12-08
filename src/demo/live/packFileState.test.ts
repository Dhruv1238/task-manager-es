import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PackFiles, PackGenerateResult, PackPdfFile } from '../api/types'
import { NO_EXTRAS } from '../data/useData'
import {
  changedInputs,
  createPackFileStore,
  fileIsCurrent,
  fileSize,
  hasReviewState,
  isStale,
  jumpBehavior,
  keepFileFields,
  keySetSignature,
  madeLabel,
  makePackFile,
  mergeFiles,
  orderSignature,
  ownNotes,
  packInputsSignature,
  PAGE_GAP,
  pageImageWidth,
  pagesInView,
  partLabel,
  afterPageFailure,
  PAGE_AUTO_RETRIES,
  picturesUnavailable,
  readPackPdf,
  reasonCount,
  refreshedExtras,
  settle,
  topUpReviewState,
  type PackFileStore,
} from './packFileState'

// The made bid pack file as the screen reads it, and "changed since this file was made".

const base: PackPdfFile = {
  documentId: 'doc-1',
  pages: 312,
  bytes: 4_200_000,
  manifest: [
    { key: 'sys:cover', title: 'Cover page', startPage: 1, endPage: 1, attached: false },
    { key: 'sys:pastwork', title: 'Experience: work orders and completion certificates', startPage: 40, endPage: 120, attached: true },
  ],
}
const house = (over: Partial<PackPdfFile> = {}): PackPdfFile => ({ ...base, copy: 'review', toInsert: [], openPoints: [], notes: [], pastWork: null, ...over })
const files = (pdf: PackPdfFile | null, docx = true): PackFiles => ({ generatedAt: '2026-09-22T10:30:00+05:30', pdf, docx: docx ? { documentId: 'w-1', bytes: 10 } : null })

describe('readPackPdf', () => {
  it('reads a file made before the house pack with empty extras', () => {
    const pdf = readPackPdf(base)
    expect(pdf).toMatchObject({ documentId: 'doc-1', pages: 312, copy: null, toInsert: [], openPoints: [], notes: [], pastWork: null })
    expect(pdf?.manifest.map((r) => r.children)).toEqual([[], []])
    expect(readPackPdf(null)).toBeNull()
    expect(readPackPdf(undefined)).toBeNull()
  })

  it('reads the house-pack fields and drops what it cannot use', () => {
    const wire = {
      ...base,
      copy: 'review',
      toInsert: [{ key: 'doc:PAN', title: 'PAN card', reason: 'Original not in the vault' }, { reason: 'no title' }, 'junk'],
      openPoints: [{ requirement: 'ISO 9001 certificate', status: 'Needs Verification' }, { status: 'no requirement' }],
      notes: ['1 job left out: its work order could not be fetched', '', 7],
      pastWork: { jobs: 5, pages: 48 },
      manifest: [
        {
          ...base.manifest[1],
          children: [{ title: 'MoIA: Social media for Campaign J1', startPage: 42, endPage: 45 }, { title: 'no pages' }, null],
        },
        { title: 'no key', startPage: 3, endPage: 3 },
      ],
    } as unknown as PackPdfFile
    const pdf = readPackPdf(wire)
    expect(pdf?.copy).toBe('review')
    expect(pdf?.toInsert).toEqual([{ key: 'doc:PAN', title: 'PAN card', reason: 'Original not in the vault' }])
    expect(pdf?.openPoints).toEqual([{ requirement: 'ISO 9001 certificate', status: 'Needs Verification' }])
    expect(pdf?.notes).toEqual(['1 job left out: its work order could not be fetched'])
    expect(pdf?.pastWork).toEqual({ jobs: 5, pages: 48 })
    expect(pdf?.manifest).toHaveLength(1)
    expect(pdf?.manifest[0].children).toEqual([{ title: 'MoIA: Social media for Campaign J1', startPage: 42, endPage: 45 }])
  })

  it('reads a section with no jobs, or an unknown copy, as none', () => {
    const pdf = readPackPdf({ ...base, copy: 'draft', pastWork: { jobs: 0, pages: 0 } } as unknown as PackPdfFile)
    expect(pdf?.copy).toBeNull()
    expect(pdf?.pastWork).toBeNull()
  })

  it('reads the team section: people in it and the pages their CVs and certificates take; none without people', () => {
    expect(readPackPdf(house({ team: { people: 4, pages: 9 } }))?.team).toEqual({ people: 4, pages: 9 })
    expect(readPackPdf(house({ team: { people: 3.7, pages: -2 } }))?.team).toEqual({ people: 3, pages: 0 })
    expect(readPackPdf(house({ team: { people: 0, pages: 5 } }))?.team).toBeNull()
    expect(readPackPdf(house({ team: null }))?.team).toBeNull()
    expect(readPackPdf(base)?.team).toBeNull()
    expect(readPackPdf({ ...base, team: 'four' } as unknown as PackPdfFile)?.team).toBeNull()
  })
})

describe('the reasons', () => {
  it('drops the notes that only count the to-insert list or the open points, and counts each thing once', () => {
    const pdf = readPackPdf(
      house({
        toInsert: [
          { key: 'a', title: 'PAN card', reason: 'No file attached' },
          { key: 'b', title: 'Solvency', reason: 'No file attached' },
        ],
        openPoints: [{ requirement: 'ISO 9001', status: 'Partially Compliant' }],
        notes: [
          '2 documents are still to be inserted.',
          '1 document is still to be inserted.',
          'Not approved yet: Covering letter.',
          '1 requirement is left out of the compliance statement until their proof is in the file.',
        ],
      }),
    )
    if (!pdf) throw new Error('did not read')
    expect(ownNotes(pdf)).toEqual(['Not approved yet: Covering letter.'])
    expect(reasonCount(pdf)).toBe(4)
  })
})

describe('mergeFiles and keepFileFields', () => {
  it('keeps a format the answer did not render', () => {
    const docx = { documentId: 'w1', bytes: 10 }
    expect(mergeFiles({ generatedAt: 'a', pdf: null, docx }, { generatedAt: 'b', pdf: base })).toEqual({ generatedAt: 'b', pdf: base, docx, docxError: null })
  })

  it('a Word copy that could not be made: the PDF is kept, the older Word copy is not, and the reason stays with the PDF', () => {
    const docx = { documentId: 'w1', bytes: 10 }
    const why = 'The Word copy could not be made for this pack. The PDF is not affected.'
    const failed = mergeFiles({ generatedAt: 'a', pdf: null, docx }, { generatedAt: 'b', pdf: base, docx: null, errors: { docx: why } })
    expect(failed).toEqual({ generatedAt: 'b', pdf: base, docx: null, docxError: why })
    // the service's own record of the same PDF carries no reason: the page keeps the one it has
    expect(keepFileFields(failed, { generatedAt: 'b', pdf: base, docx: null })?.docxError).toBe(why)
    // made again with a Word copy: the reason is gone
    expect(mergeFiles(failed, { generatedAt: 'c', pdf: base, docx }).docxError).toBeNull()
    // a PDF-only answer leaves what is known about the Word copy alone
    expect(mergeFiles(failed, { generatedAt: 'c', pdf: base }).docxError).toBe(why)
  })

  it('keeps the review state of the same file when a newer record lacks it, and takes a different file as it is', () => {
    const shown = files(house({ copy: 'final', notes: ['x'] }))
    const detail = files(base) // an older service's tender detail: no review state
    expect(keepFileFields(shown, detail)?.pdf).toMatchObject({ documentId: 'doc-1', copy: 'final', notes: ['x'] })
    const other = files({ ...base, documentId: 'doc-2' })
    expect(keepFileFields(shown, other)).toBe(other)
    expect(keepFileFields(shown, null)).toBeNull()
    expect(keepFileFields(null, detail)).toBe(detail)
    // a record that carries the state wins where it says something
    expect(keepFileFields(shown, files(house({ copy: 'review' })))?.pdf?.copy).toBe('review')
  })

  it('a tender refresh keeps the review state and the checklist the page fetched', () => {
    const checklist = { items: [], counts: {} }
    const prev = { ...NO_EXTRAS, checklist, packFiles: files(house({ copy: 'final' })) }
    const next = { ...NO_EXTRAS, packFiles: files(base) }
    const out = refreshedExtras(prev, next)
    expect(out.checklist).toBe(checklist)
    expect(out.packFiles?.pdf?.copy).toBe('final')
    expect(refreshedExtras(undefined, next)).toBe(next)
  })
})

describe('topUpReviewState', () => {
  it('asks the service once per file when the shown file lacks the review state, and fills it in', async () => {
    const asked = new Set<string>()
    let shown: PackFiles | null = files(base)
    const fetchManifest = vi.fn(async () => files(house({ copy: 'final' })))
    const patchFiles = (fn: (p: PackFiles | null) => PackFiles | null) => {
      shown = fn(shown)
    }
    expect(topUpReviewState('t', shown, { fetchManifest, patchFiles }, asked)).toBe(true)
    expect(topUpReviewState('t', shown, { fetchManifest, patchFiles }, asked)).toBe(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(fetchManifest).toHaveBeenCalledTimes(1)
    expect(readPackPdf(shown?.pdf)?.copy).toBe('final')
    // nothing to ask: the state is there, or there is no file
    expect(hasReviewState(shown?.pdf)).toBe(true)
    expect(topUpReviewState('t', files(house({ documentId: 'doc-9' })), { fetchManifest, patchFiles }, asked)).toBe(false)
    expect(topUpReviewState('t', null, { fetchManifest, patchFiles }, asked)).toBe(false)
    expect(fetchManifest).toHaveBeenCalledTimes(1)
  })
})

describe('the pack file store', () => {
  it('is not stale for a file from before this session until the pack changes', () => {
    const s = createPackFileStore()
    expect(isStale(s.get('t'), true)).toBe(false)
    s.bump('t')
    expect(isStale(s.get('t'), true)).toBe(true)
    expect(isStale(s.get('t'), false)).toBe(false)
    expect(isStale(s.get('other'), true)).toBe(false)
  })

  it('takes the first signature of an input as the baseline; a different one is a change, the baseline again is none', () => {
    const s = createPackFileStore()
    s.note('t', 'inputs', 'drafts@1')
    s.note('t', 'picks', 'J1,J2')
    s.note('t', 'inputs', 'drafts@1')
    expect(isStale(s.get('t'), true)).toBe(false)
    s.note('t', 'picks', 'J1,J3') // a swap
    expect(changedInputs(s.get('t'))).toEqual(['picks'])
    s.note('t', 'picks', 'J1,J2') // swapped back
    expect(isStale(s.get('t'), true)).toBe(false)
  })

  it('keeps the people the team section holds as an input of their own', () => {
    const s = createPackFileStore()
    s.note('t', 'picks', 'J1,J2')
    s.note('t', 'team', 'P1,P2')
    expect(isStale(s.get('t'), true)).toBe(false)
    s.note('t', 'team', 'P1,P3') // a person swapped in the Team panel
    expect(changedInputs(s.get('t'))).toEqual(['team'])
    const at = s.mark('t')
    s.made('t', at, 'doc-2')
    expect(isStale(s.get('t'), true)).toBe(false)
    s.note('t', 'team', 'P1,P2')
    expect(changedInputs(s.get('t'))).toEqual(['team'])
  })

  it('an edit undone (approve then undo, move down then up) leaves the file current', () => {
    const s = createPackFileStore()
    const order = ['a', 'b', 'c']
    s.change('t', 'approved', keySetSignature([]), keySetSignature(['d1']))
    expect(isStale(s.get('t'), true)).toBe(true)
    s.change('t', 'approved', keySetSignature(['d1']), keySetSignature([]))
    expect(isStale(s.get('t'), true)).toBe(false)
    s.change('t', 'order', orderSignature(order), orderSignature(['a', 'c', 'b']))
    expect(isStale(s.get('t'), true)).toBe(true)
    s.change('t', 'order', orderSignature(['a', 'c', 'b']), orderSignature(order))
    expect(isStale(s.get('t'), true)).toBe(false)
    // the same keys in another order are the same approvals
    expect(keySetSignature(['x', 'y', 'x'])).toBe(keySetSignature(['y', 'x']))
  })

  it('a made file includes what the pack was when it was started, not changes made while it was being made', () => {
    const s = createPackFileStore()
    s.change('t', 'order', orderSignature(['a', 'b']), orderSignature(['b', 'a']))
    const at = s.mark('t')
    s.setBusy('t', true)
    s.note('t', 'picks', 'J1') // first seen while the service renders: the baseline
    s.change('t', 'order', orderSignature(['b', 'a']), orderSignature(['b'])) // a change while the service renders
    s.made('t', at, 'doc-2')
    s.setBusy('t', false)
    expect(changedInputs(s.get('t'))).toEqual(['order'])
    s.made('t', s.mark('t'), 'doc-3')
    expect(isStale(s.get('t'), true)).toBe(false)
    expect(s.get('t').madeId).toBe('doc-3')
  })

  it('tells subscribers, and keeps the same snapshot while nothing changes', () => {
    const s = createPackFileStore()
    let calls = 0
    const stop = s.subscribe(() => (calls += 1))
    const before = s.get('t')
    expect(s.get('t')).toBe(before)
    s.setBusy('t', false) // no change
    s.note('t', 'inputs', 'x')
    const noted = s.get('t')
    s.note('t', 'inputs', 'x') // the same signature again
    expect(s.get('t')).toBe(noted)
    expect(calls).toBe(1)
    s.setBusy('t', true)
    expect(calls).toBe(2)
    expect(s.get('t')).not.toBe(before)
    stop()
  })
})

describe('packInputsSignature', () => {
  const docs = [
    { key: 'Covering letter', version: 1, status: 'draft' as const },
    { key: 'Undertaking', version: 2, status: 'approved' as const },
  ]
  const uploads = { PAN: { documentId: 'u1', vaultDocumentId: 'v1', filename: 'pan.pdf' }, GST: { documentId: 'u2', vaultDocumentId: 'v2', filename: 'gst.pdf' } }

  it('is the same however the service orders things, and differs after a new draft, an approval, a stored file or a new analysis', () => {
    const sig = packInputsSignature(docs, uploads, 3)
    expect(packInputsSignature([...docs].reverse(), { GST: uploads.GST, PAN: uploads.PAN }, 3)).toBe(sig)
    expect(packInputsSignature([{ ...docs[0], version: 2 }, docs[1]], uploads, 3)).not.toBe(sig)
    expect(packInputsSignature([{ ...docs[0], status: 'approved' }, docs[1]], uploads, 3)).not.toBe(sig)
    expect(packInputsSignature(docs, { ...uploads, ISO: { documentId: 'u3', vaultDocumentId: 'v3', filename: 'iso.pdf' } }, 3)).not.toBe(sig)
    expect(packInputsSignature(docs, uploads, 4)).not.toBe(sig)
  })

  it('noted for a file that already exists, the first one is the baseline and a new version makes the file stale', () => {
    const s = createPackFileStore()
    s.note('t', 'inputs', packInputsSignature(docs, uploads, 3))
    expect(isStale(s.get('t'), true)).toBe(false)
    s.note('t', 'inputs', packInputsSignature(docs, uploads, 3))
    expect(isStale(s.get('t'), true)).toBe(false)
    s.note('t', 'inputs', packInputsSignature(docs, uploads, 4))
    expect(isStale(s.get('t'), true)).toBe(true)
  })
})

describe('fileIsCurrent', () => {
  it('only for a file made in this session from the pack as it stands, in a format that was made', () => {
    const s = createPackFileStore()
    const f = files(house())
    expect(fileIsCurrent(s.get('t'), f, 'pdf')).toBe(false) // a file from before this session
    s.made('t', s.mark('t'), 'doc-1')
    expect(fileIsCurrent(s.get('t'), f, 'pdf')).toBe(true)
    expect(fileIsCurrent(s.get('t'), f, 'docx')).toBe(true)
    expect(fileIsCurrent(s.get('t'), files(house(), false), 'docx')).toBe(false)
    expect(fileIsCurrent(s.get('t'), files(house({ documentId: 'doc-2' })), 'pdf')).toBe(false) // another tab made a newer one
    s.change('t', 'approved', '[]', '["x"]')
    expect(fileIsCurrent(s.get('t'), f, 'pdf')).toBe(false)
  })
})

describe('makePackFile', () => {
  const deps = (store: PackFileStore, generate: () => Promise<PackGenerateResult>, latest: PackFiles = files(house({ documentId: 'doc-7' }))) => {
    let shown: PackFiles | null = files(base)
    return {
      get shown() {
        return shown
      },
      d: {
        slug: 't',
        store,
        generate,
        fetchManifest: vi.fn(async () => latest),
        patchFiles: (fn: (p: PackFiles | null) => PackFiles | null) => {
          shown = fn(shown)
        },
      },
    }
  }

  it('makes the file, records what it was made from, then shows the service record of it', async () => {
    const store = createPackFileStore()
    store.change('t', 'order', '["a","b"]', '["b","a"]')
    const made = house({ documentId: 'doc-7', copy: 'final' })
    const h = deps(
      store,
      async () => {
        expect(store.get('t').busy).toBe(true)
        return { generatedAt: 'g', pdf: made }
      },
      files({ ...base, documentId: 'doc-7' }), // the record lacks the review state: kept from the answer
    )
    const r = await makePackFile(h.d)
    expect(r).toEqual({ ok: true, res: { generatedAt: 'g', pdf: made } })
    expect(store.get('t')).toMatchObject({ busy: false, madeId: 'doc-7' })
    expect(isStale(store.get('t'), true)).toBe(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(h.d.fetchManifest).toHaveBeenCalledWith('t')
    expect(h.shown?.pdf).toMatchObject({ documentId: 'doc-7', copy: 'final' })
    expect(h.shown?.docx).toEqual({ documentId: 'w-1', bytes: 10 }) // kept from before
  })

  it('does nothing while a file is being made, and reports a failure with the service message', async () => {
    const store = createPackFileStore()
    store.setBusy('t', true)
    const gen = vi.fn(async () => ({ generatedAt: 'g' }))
    expect(await makePackFile(deps(store, gen).d)).toEqual({ ok: false, busy: true })
    expect(gen).not.toHaveBeenCalled()
    store.setBusy('t', false)
    const failed = await makePackFile(
      deps(store, async () => {
        throw new Error('Chromium is not installed')
      }).d,
    )
    expect(failed).toEqual({ ok: false, busy: false, error: 'Chromium is not installed' })
    expect(store.get('t')).toMatchObject({ busy: false, madeId: null })
  })
})

describe('the pages pane', () => {
  const h = 1123
  const step = h + PAGE_GAP
  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads the pages in view and one either side, clamped to the file', () => {
    expect(pagesInView(0, 800, h, 312)).toEqual({ first: 1, last: 2, current: 1 })
    expect(pagesInView(10 * step, 800, h, 312)).toEqual({ first: 10, last: 12, current: 11 })
    // a view taller than a page sees two at once
    expect(pagesInView(10 * step + 600, 1400, h, 312)).toEqual({ first: 10, last: 13, current: 11 })
    expect(pagesInView(400 * step, 800, h, 312)).toEqual({ first: 312, last: 312, current: 312 })
    expect(pagesInView(0, 800, h, 0)).toEqual({ first: 1, last: 0, current: 1 })
  })

  it('asks for pictures only once scrolling stops, so a jump does not load every page on the way', () => {
    vi.useFakeTimers()
    const load = vi.fn()
    const s = settle(load, 150)
    for (let i = 0; i < 40; i++) {
      s.poke() // one per scroll frame
      vi.advanceTimersByTime(16)
    }
    expect(load).not.toHaveBeenCalled()
    vi.advanceTimersByTime(150)
    expect(load).toHaveBeenCalledTimes(1)
    s.poke()
    s.cancel()
    vi.advanceTimersByTime(500)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('jumps straight to a distant part and scrolls to a near one', () => {
    expect(jumpBehavior(4, 95)).toBe('auto')
    expect(jumpBehavior(95, 4)).toBe('auto')
    expect(jumpBehavior(10, 13)).toBe('smooth')
  })

  it('asks for pictures as wide as the slot in device pixels, in 200 px steps, within the service limits', () => {
    expect(pageImageWidth(766, 1)).toBe(900)
    expect(pageImageWidth(766, 2)).toBe(1600)
    expect(pageImageWidth(340, 3)).toBe(900) // at most 2x
    expect(pageImageWidth(340, 1)).toBe(600)
    expect(pageImageWidth(60, 1)).toBe(300)
    expect(pageImageWidth(1200, 2)).toBe(1600)
    expect(pageImageWidth(Number.NaN, Number.NaN)).toBe(900)
  })

  it('says the pictures are not coming when page 1 fails, or two fail with none loaded', () => {
    expect(picturesUnavailable(new Set([1]), 3)).toBe(true)
    expect(picturesUnavailable(new Set([4, 5]), 0)).toBe(true)
    expect(picturesUnavailable(new Set([4, 5]), 1)).toBe(false)
    expect(picturesUnavailable(new Set([4]), 0)).toBe(false)
  })

  it('a page picture that did not load is asked for again by itself once, then the page offers Try again', () => {
    expect(PAGE_AUTO_RETRIES).toBe(1)
    expect(afterPageFailure(0)).toBe('retry')
    expect(afterPageFailure(1)).toBe('failed')
    expect(afterPageFailure(5)).toBe('failed')
  })
})

describe('words on screen', () => {
  it('a size in MB or KB', () => {
    expect(fileSize(68_400_000)).toBe('65 MB')
    expect(fileSize(4_200_000)).toBe('4.0 MB')
    expect(fileSize(1_000_000)).toBe('977 KB')
    expect(fileSize(0)).toBe('')
  })

  it('when the file was made: in this session, the service time, or nothing on a frozen clock', () => {
    expect(madeLabel('2026-09-22T10:30:00+05:30', { madeHere: true, clockFrozen: true })).toBe('made in this session')
    expect(madeLabel('2026-09-22T10:30:00+05:30', { madeHere: false, clockFrozen: true })).toBe('')
    expect(madeLabel('2026-09-22T10:30:00+05:30', { madeHere: false, clockFrozen: false })).toMatch(/^made 22 Sept/)
    expect(madeLabel(null, { madeHere: false, clockFrozen: false })).toBe('')
  })

  it('what a part of the file is', () => {
    const pdf = readPackPdf(house({ toInsert: [{ key: 'doc:PAN', title: 'PAN card', reason: 'No file attached' }] }))
    expect(partLabel('doc:PAN', false, pdf).label).toBe('To be inserted')
    expect(partLabel('sys:pastwork', true, pdf).label).toBe('Work orders and certificates')
    expect(partLabel('sys:team', true, pdf)).toEqual({ label: 'CVs and certificates', tone: 'brandtone' })
    expect(partLabel('doc:GST', true, pdf).label).toBe('Attached file')
    expect(partLabel('sys:index', false, pdf).label).toBe('Typed page')
    expect(partLabel('doc:PAN', false, null).label).toBe('Typed page')
  })
})
