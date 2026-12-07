import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HiveApiError, listPackEdits, PACK_EDIT_MAX_BYTES, packEditDocxUrl, removePackEdit, uploadPackEdit } from '../api/client'
import type { DraftDocument, PackEdit } from '../api/types'
import { BUNDLES } from '../data/index'
import { DataCtx, NO_EXTRAS, STATIC_DATA, type DemoData } from '../data/useData'
import type { PackItem } from '../pack/model'
import DocumentsTab from '../report/DocumentsTab'
import { DemoStoreProvider } from '../state/DemoStore'
import { ToastProvider } from '../ui/Toast'
import {
  checkWordFile,
  createPackEditsStore,
  dropPackEdit,
  editedLine,
  editFailure,
  loadPackEdits,
  NO_PACK_EDITS,
  packEditsApi,
  packEditsStore,
  readPackEdits,
  sendPackEdit,
  settleSavedEdit,
  type EditDeps,
  type PackEditsApi,
  type PackEditsEntry,
} from './packEdits'
import { DraftEditor } from './DraftEditor'
import { EditedTag, WordEditControls } from './WordEdit'

// Editing one document of the bid pack: the "Edit" control (here, through Word, upload back), the
// tag of an edited copy, "Replace" and "Remove edit"; which keys get it; what is checked before a
// file is sent; the sentences shown when something fails; and the bid pack file being made again.
// Made-up data; every call to the service is a mocked fetch or an injected function.

const copy: PackEdit = { filename: 'Covering letter.docx', bytes: 48_000, updatedAt: '2026-12-06T10:00:00+05:30' }

const entry = (over: Partial<PackEditsEntry> = {}): PackEditsEntry => ({ status: 'ready', loading: false, edits: {}, editable: ['sys:letter', 'cv:P1'], busy: {}, errors: {}, ...over })
const api = (over: Partial<PackEditsEntry> = {}): PackEditsApi =>
  packEditsApi('t-1', entry(over), () => {
    throw new Error('no call expected')
  })

const header = (a: PackEditsApi, props: Partial<Parameters<typeof WordEditControls>[0]> = {}) =>
  renderToStaticMarkup(<WordEditControls api={a} itemKey="sys:letter" title="Covering letter" layout="header" onEditHere={() => {}} hereReady {...props} />)

describe('the Edit control', () => {
  it('shows only for a key the service listed as editable', () => {
    expect(header(api())).toContain('data-word-edit="ready"')
    expect(header(api(), { itemKey: 'doc:GST certificate' })).toBe('')
    expect(renderToStaticMarkup(<WordEditControls api={api()} itemKey="doc:GST certificate" title="GST certificate" layout="row" />)).toBe('')
    // a person's CV is editable under its own key
    expect(renderToStaticMarkup(<WordEditControls api={api()} itemKey="cv:P1" title="the CV of Asha Rao" layout="row" />)).toContain('Edit in Word')
  })

  it('static mode, and a service without the routes: nothing at all', () => {
    expect(header(NO_PACK_EDITS)).toBe('')
    expect(renderToStaticMarkup(<EditedTag api={NO_PACK_EDITS} itemKey="sys:letter" />)).toBe('')
    // the listing could not be read: the feature is off, quietly
    expect(header(api({ status: 'off' }))).toBe('')
    expect(header(api({ status: 'none' }))).toBe('')
  })

  it('one button, "Edit", with the other ways behind its arrow', () => {
    const html = header(api())
    expect(html).toMatch(/data-edit-main="true"[^>]*aria-label="Edit Covering letter here"/)
    expect(html).toMatch(/>Edit<\/button>/)
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    // closed: the list of ways is not drawn, and there is nothing to replace or remove yet
    expect(html).not.toContain('role="menu"')
    expect(html).not.toContain('Edit in Word')
    expect(html).not.toContain('Remove edit')
    expect(html).not.toContain('Replace')
  })

  it('the arrow lists every way: here, in Word (a download), and uploading the edited copy', () => {
    const html = header(api(), { menuOpen: true })
    expect(html).toContain('role="menu"')
    expect(html.indexOf('Edit here')).toBeLessThan(html.indexOf('Edit in Word'))
    expect(html.indexOf('Edit in Word')).toBeLessThan(html.indexOf('Upload edited copy'))
    expect(html).toMatch(/<a role="menuitem" href="[^"]*\/api\/tenders\/t-1\/pack\/edits\/docx\?key=sys%3Aletter" download=""/)
    // the picker takes Word files only, and says the limit
    expect(html).toMatch(/<input type="file" accept="\.docx,application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document"/)
    expect(html).toContain('Word files (.docx), up to 15 MB.')
    expect(html).not.toMatch(/data-edit-here="true" disabled=""/)
  })

  it('before the in-app editor is there: "Edit here" is off and says "Coming next"; "Edit" opens the list instead', () => {
    const html = header(api(), { menuOpen: true, hereReady: false })
    expect(html).toMatch(/data-edit-here="true" disabled="" title="Coming next"/)
    expect(html).toMatch(/data-edit-main="true"[^>]*aria-label="Edit Covering letter"/)
    // Word still works
    expect(html).toContain('data-word-download')
    expect(html).toContain('data-word-upload')
  })

  it('once a copy is stored: the tag, Replace and Remove edit', () => {
    const edited = api({ edits: { 'sys:letter': copy } })
    const html = header(edited)
    expect(html).toContain('data-word-edit="edited"')
    expect(html).toContain('>Replace</button>')
    expect(html).toContain('Remove edit')
    const tag = renderToStaticMarkup(<EditedTag api={edited} itemKey="sys:letter" />)
    expect(tag).toContain('Edited · Covering letter.docx · 6 Dec 2026')
    expect(editedLine(copy)).toBe('Edited · Covering letter.docx · 6 Dec 2026')
    expect(editedLine({ ...copy, updatedAt: '' })).toBe('Edited · Covering letter.docx')
    // the list keeps it short
    expect(renderToStaticMarkup(<EditedTag api={edited} itemKey="sys:letter" short />)).toMatch(/<\/svg>Edited<\/span>/)
    expect(renderToStaticMarkup(<EditedTag api={edited} itemKey="cv:P1" />)).toBe('')
  })

  it('Remove edit asks first, and says the generated version comes back', () => {
    const html = header(api({ edits: { 'sys:letter': copy } }), { confirmOpen: true })
    expect(html).toContain('Remove your edited copy? The generated version comes back in the bid pack.')
    expect(html).toContain('Keep it')
    expect(header(api({ edits: { 'sys:letter': copy } }))).not.toContain('Keep it')
  })

  it('shows the sentence of a failed upload, and waits while one is on its way', () => {
    const failed = header(api({ errors: { 'sys:letter': 'This file could not be read as a Word document. Save it again in Word as .docx.' } }))
    expect(failed).toMatch(/role="alert"[^>]*><span[^>]*>This file could not be read as a Word document\. Save it again in Word as \.docx\.<\/span>/)
    expect(failed).toContain('Dismiss')
    const busy = header(api({ busy: { 'sys:letter': 'upload' } }))
    expect(busy).toContain('Uploading…')
    expect(busy).toMatch(/data-edit-main="true" disabled=""/)
  })

  it('a row (the Team panel): the Word pair side by side, and Edit here only where the page offers it', () => {
    const row = (props: Partial<Parameters<typeof WordEditControls>[0]> = {}) =>
      renderToStaticMarkup(<WordEditControls api={api()} itemKey="cv:P1" title="the CV of Asha Rao" layout="row" {...props} />)
    expect(row()).toContain('Edit in Word')
    expect(row()).toContain('Upload edited copy')
    expect(row()).not.toContain('Edit here')
    expect(row({ onEditHere: () => {}, hereReady: true })).toContain('Edit here')
    expect(row({ onEditHere: () => {}, hereReady: false })).not.toContain('Edit here')
  })
})

describe('checking a file before it is sent', () => {
  it('takes a .docx up to 15 MB and nothing else', () => {
    expect(checkWordFile({ name: 'Letter.docx', size: 48_000 })).toBeNull()
    expect(checkWordFile({ name: 'Letter.DOCX', size: PACK_EDIT_MAX_BYTES })).toBeNull()
    expect(checkWordFile({ name: 'Letter.pdf', size: 48_000 })).toBe('“Letter.pdf” is not a Word file. Upload the .docx you edited.')
    expect(checkWordFile({ name: 'Letter.doc', size: 48_000 })).toContain('older Word file (.doc)')
    expect(checkWordFile({ name: 'Letter.docx', size: 0 })).toContain('is empty')
    expect(checkWordFile({ name: 'Letter.docx', size: PACK_EDIT_MAX_BYTES + 1 })).toContain('The limit is 15 MB')
  })

  it("says what went wrong in the person's words", () => {
    expect(editFailure(new HiveApiError(422, 'This file could not be read as a Word document.'), 'upload')).toBe('This file could not be read as a Word document.')
    expect(editFailure(new HiveApiError(409, 'not editable'), 'upload')).toBe('This document cannot be edited in Word.')
    expect(editFailure(new HiveApiError(413, 'Request Entity Too Large'), 'upload')).toContain('over 15 MB')
    expect(editFailure(new HiveApiError(0, 'Could not reach the HIVE service'), 'remove')).toBe('Could not reach HIVE. Check the connection and try again.')
    // a bare status line never reaches the screen
    expect(editFailure(new HiveApiError(500, '500 Internal Server Error'), 'upload')).toBe('The Word copy was not uploaded. Try again.')
  })
})

describe('uploading, removing and saving a copy', () => {
  const docx = (name = 'Covering letter.docx', size = 2048) => new File([new Uint8Array(size)], name)

  function deps(over: Partial<EditDeps> = {}) {
    const store = createPackEditsStore()
    store.set('t-1', () => entry())
    let listed: Record<string, PackEdit> = {}
    const d: EditDeps = {
      slug: 't-1',
      store,
      files: { note: vi.fn(), change: vi.fn() },
      list: vi.fn(async () => ({ edits: listed, editable: ['sys:letter', 'cv:P1'] })),
      upload: vi.fn(async (_slug: string, key: string, _file: Blob, filename: string) => {
        listed = { ...listed, [key]: { ...copy, filename } }
        return { key, ...copy, filename }
      }),
      remove: vi.fn(async (_slug: string, key: string) => {
        listed = Object.fromEntries(Object.entries(listed).filter(([k]) => k !== key))
        return { removed: true }
      }),
      hasFile: () => true,
      regenerate: vi.fn(async () => true),
      toast: vi.fn(),
      ...over,
    }
    return { d, store, setListed: (next: Record<string, PackEdit>) => void (listed = next) }
  }

  it('an upload is stored under the document, the made file is marked as changed and made again', async () => {
    const { d, store } = deps()
    const file = docx()
    expect(await sendPackEdit(d, 'sys:letter', file)).toBe(true)
    expect(d.upload).toHaveBeenCalledExactlyOnceWith('t-1', 'sys:letter', file, 'Covering letter.docx')
    expect(store.get('t-1').edits['sys:letter']).toMatchObject({ filename: 'Covering letter.docx' })
    expect(store.get('t-1').busy).toEqual({})
    const change = vi.mocked(d.files.change).mock.calls[0]
    expect(change.slice(0, 2)).toEqual(['t-1', 'edits'])
    expect(change[2]).not.toBe(change[3])
    expect(d.regenerate).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenCalledWith('Covering letter.docx uploaded. It replaces the generated version in the bid pack. Updating the bid pack file…', 'ok')
  })

  it('no file made yet: stored, and nothing is made', async () => {
    const { d } = deps({ hasFile: () => false })
    expect(await sendPackEdit(d, 'sys:letter', docx())).toBe(true)
    expect(d.regenerate).not.toHaveBeenCalled()
  })

  it('a file that is not a .docx, or is over 15 MB, is turned away before anything is sent', async () => {
    const { d, store } = deps()
    expect(await sendPackEdit(d, 'sys:letter', docx('Letter.pdf'))).toBe(false)
    expect(store.get('t-1').errors['sys:letter']).toBe('“Letter.pdf” is not a Word file. Upload the .docx you edited.')
    const big = { name: 'Big.docx', size: PACK_EDIT_MAX_BYTES + 1 } as File
    expect(await sendPackEdit(d, 'sys:letter', big)).toBe(false)
    expect(store.get('t-1').errors['sys:letter']).toContain('The limit is 15 MB')
    expect(d.upload).not.toHaveBeenCalled()
    expect(d.regenerate).not.toHaveBeenCalled()
  })

  it("the service's own sentence (422) is what the person reads; nothing is marked or made", async () => {
    const { d, store } = deps({
      upload: vi.fn(async () => {
        throw new HiveApiError(422, 'This file could not be read as a Word document. Save it again in Word as .docx.')
      }),
    })
    expect(await sendPackEdit(d, 'sys:letter', docx())).toBe(false)
    expect(store.get('t-1').errors['sys:letter']).toBe('This file could not be read as a Word document. Save it again in Word as .docx.')
    expect(store.get('t-1').edits).toEqual({})
    expect(store.get('t-1').busy).toEqual({})
    expect(d.files.change).not.toHaveBeenCalled()
    expect(d.regenerate).not.toHaveBeenCalled()
  })

  it('removing a copy brings the generated version back: the file is made again', async () => {
    const { d, store, setListed } = deps()
    setListed({ 'sys:letter': copy })
    store.set('t-1', (x) => ({ ...x, edits: { 'sys:letter': copy } }))
    expect(await dropPackEdit(d, 'sys:letter')).toBe(true)
    expect(d.remove).toHaveBeenCalledExactlyOnceWith('t-1', 'sys:letter')
    expect(store.get('t-1').edits).toEqual({})
    expect(d.regenerate).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenCalledWith('Word copy removed. The generated version is back in the bid pack. Updating the bid pack file…', 'ok')
  })

  it('a save from the in-app editor: the copies are read again and the file is made again', async () => {
    const { d, store, setListed } = deps()
    setListed({ 'sys:letter': { ...copy, filename: 'Covering letter (edited here).docx' } })
    await settleSavedEdit(d)
    expect(store.get('t-1').edits['sys:letter']?.filename).toBe('Covering letter (edited here).docx')
    expect(d.files.change).toHaveBeenCalledTimes(1)
    expect(d.regenerate).toHaveBeenCalledTimes(1)
    expect(d.toast).toHaveBeenCalledExactlyOnceWith('Updating the bid pack file…', 'ok')
  })

  it('a service without the routes: the list fails quietly and no control shows', async () => {
    const store = createPackEditsStore()
    const list = vi.fn(async () => {
      throw new HiveApiError(404, 'Not Found')
    })
    expect(await loadPackEdits({ slug: 't-old', store, files: { note: vi.fn(), change: vi.fn() }, list })).toBe(false)
    expect(store.get('t-old')).toMatchObject({ status: 'off', loading: false, editable: [] })
    expect(packEditsApi('t-old', store.get('t-old'), () => ({}) as EditDeps)).toBe(NO_PACK_EDITS)
  })

  it('reads the listing defensively: a stored copy is always editable, junk is left out', () => {
    expect(readPackEdits({ edits: { 'cv:P9': copy, bad: 7 }, editable: ['sys:letter', 3, ''] })).toEqual({ edits: { 'cv:P9': copy }, editable: ['sys:letter', 'cv:P9'] })
    expect(readPackEdits(null)).toEqual({ edits: {}, editable: [] })
  })
})

describe('the calls', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const stub = (res: Response) => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('lists the copies, and asks for the Word file by key', async () => {
    const fetchMock = stub(answer(200, { edits: {}, editable: ['sys:letter'] }))
    expect(await listPackEdits('addendum 1')).toEqual({ edits: {}, editable: ['sys:letter'] })
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/tenders\/addendum%201\/pack\/edits$/)
    expect(packEditDocxUrl('t-1', 'cv:P1')).toMatch(/\/api\/tenders\/t-1\/pack\/edits\/docx\?key=cv%3AP1$/)
  })

  it('uploads the raw .docx bytes with the key and the file name', async () => {
    const fetchMock = stub(answer(200, { key: 'sys:letter', ...copy }))
    const file = new File(['docx bytes'], 'Covering letter.docx')
    expect(await uploadPackEdit('t-1', 'sys:letter', file, file.name)).toMatchObject({ key: 'sys:letter', filename: 'Covering letter.docx' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/tenders\/t-1\/pack\/edits\?key=sys%3Aletter&filename=Covering%20letter\.docx$/)
    expect(init?.method).toBe('PUT')
    expect(init?.body).toBe(file)
  })

  it("a 422 carries the service's sentence", async () => {
    stub(answer(422, { detail: 'This file could not be read as a Word document.' }))
    const failure = await uploadPackEdit('t-1', 'sys:letter', new Blob(['x']), 'x.docx').catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(HiveApiError)
    expect((failure as HiveApiError).status).toBe(422)
    expect(editFailure(failure, 'upload')).toBe('This file could not be read as a Word document.')
  })

  it('removes a copy by key', async () => {
    const fetchMock = stub(answer(200, { removed: true }))
    expect(await removePackEdit('t-1', 'cv:P1')).toEqual({ removed: true })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/pack\/edits\?key=cv%3AP1$/)
    expect(init?.method).toBe('DELETE')
  })
})

describe('the Documents tab', () => {
  const b = BUNDLES[0]
  const id = b.feed.id
  beforeEach(() => {
    // PrintHost makes its print root with document.createElement on first render.
    vi.stubGlobal('document', { createElement: () => ({ id: '', remove() {} }) })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    packEditsStore.set(id, () => entry({ status: 'none', editable: [] }))
  })
  const liveData: DemoData = { ...STATIC_DATA, live: true, getExtras: (x) => (x === id ? { ...NO_EXTRAS } : undefined) }
  const renderTab = (data: DemoData) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={data}>
        <DemoStoreProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[`/demo/t/${id}?tab=documents`]}>
              <DocumentsTab bundle={b} onGo={() => {}} />
            </MemoryRouter>
          </ToastProvider>
        </DemoStoreProvider>
      </DataCtx.Provider>,
    )

  it('live, with editable documents: "Edit" on their rows and in the preview header', () => {
    packEditsStore.set(id, () => entry({ editable: ['sys:letter', 'sys:compliance'], edits: { 'sys:letter': copy } }))
    const html = renderTab(liveData)
    expect(html).toContain('data-edit-row')
    expect(html).toContain('data-preview-header')
    // the edited one carries its tag in the list
    expect(html).toMatch(/data-edit-row[^>]*>.*?Edited/)
  })

  it('live, a service without the routes: no edit control anywhere, and the tab is whole', () => {
    packEditsStore.set(id, () => entry({ status: 'off', editable: [] }))
    const html = renderTab(liveData)
    expect(html).not.toContain('data-word-edit')
    expect(html).not.toContain('data-edit-row')
    expect(html).toContain('aria-label="Documents"')
    expect(html).toContain('data-preview-header')
  })

  it('static mode: no live-only control (no Edit, no upload of a copy, no strip, no downloads of the made file)', () => {
    // even if a listing were known for the tender
    packEditsStore.set(id, () => entry({ editable: ['sys:letter', 'sys:compliance'], edits: { 'sys:letter': copy } }))
    for (const bundle of BUNDLES) {
      const html = renderToStaticMarkup(
        <DataCtx.Provider value={STATIC_DATA}>
          <DemoStoreProvider>
            <ToastProvider>
              <MemoryRouter initialEntries={[`/demo/t/${bundle.feed.id}?tab=documents`]}>
                <DocumentsTab bundle={bundle} onGo={() => {}} />
              </MemoryRouter>
            </ToastProvider>
          </DemoStoreProvider>
        </DataCtx.Provider>,
      )
      expect(html).not.toContain('data-word-edit')
      expect(html).not.toContain('data-edit-row')
      expect(html).not.toContain('data-submit-strip')
      expect(html).not.toContain('data-testid="pack-downloads"')
      expect(html).not.toContain('Fill the blanks')
      expect(html).not.toContain('Draft the documents')
      // the same flows as before: the list, attach for what is missing, the builder one click away
      expect(html).toContain('aria-label="Documents"')
      expect(html).toContain('Build the bid pack')
    }
  })
})

describe('the blanks editor', () => {
  const content = (missing: string[]): DraftDocument => ({
    key: 'doc:Bid security declaration',
    typeId: 'declaration',
    producer: 'fill',
    title: 'Bid security declaration',
    annexure: 'Annexure F',
    kind: 'declaration',
    addressee: 'The Chief Executive Officer',
    subject: 'Bid security declaration',
    sections: [{ heading: 'Declaration', paragraphs: ['We declare that…'], numbered: [], fields: [{ label: 'Date', value: '', source: '' }], table: null }],
    signatory: true,
    onLetterhead: true,
    stampPaper: false,
    notarised: false,
    witnesses: false,
    missing,
    notes: '',
    pages: 1,
  })
  const item = (missing: string[]): PackItem => ({
    key: 'doc:Bid security declaration',
    kind: 'doc',
    title: 'Bid security declaration',
    status: 'draft',
    pages: 1,
    draft: { key: 'doc:Bid security declaration', typeId: 'declaration', title: 'Bid security declaration', pages: 1, approved: false, version: 2, content: content(missing) },
  })
  const editor = (missing: string[], wordCopy: PackEdit | null = null) =>
    renderToStaticMarkup(
      <DataCtx.Provider value={{ ...STATIC_DATA, live: true }}>
        <ToastProvider>
          <DraftEditor slug="t-1" item={item(missing)} wordCopy={wordCopy} onClose={() => {}} />
        </ToastProvider>
      </DataCtx.Provider>,
    )

  it('is named for what it does, and lists what is still blank', () => {
    const html = editor(['Date of the declaration', 'Name of the signatory'])
    expect(html).toContain('aria-label="Fill the blanks: Bid security declaration"')
    expect(html).toContain('>Fill the blanks</div>')
    expect(html).toMatch(/data-blanks="true"[^>]*>.*Date of the declaration; Name of the signatory/)
    expect(html).not.toContain('Quick edit')
  })

  it('a draft with nothing blank: the same editor changes its wording', () => {
    const html = editor([])
    expect(html).toContain('>Edit the wording</div>')
    expect(html).not.toContain('data-blanks')
  })

  it('says when an edited copy prints in its place', () => {
    expect(editor([], copy)).toContain('Your edited copy (Covering letter.docx) is what prints in the bid pack.')
    expect(editor([])).not.toContain('data-word-copy-prints')
  })
})
