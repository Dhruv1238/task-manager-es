import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HIVE_API } from '../api/config'
import { EditorToolbar, InPlaceEditorView } from './InPlaceEditor'
import {
  createEditorSession,
  editCopyUrl,
  editHtmlUrl,
  fetchEditHtml,
  loadFailure,
  NO_FORMAT,
  readFormat,
  removeEditedCopy,
  saveEditHtml,
  saveFailure,
  selectedBlocks,
  sheetDocument,
  sheetZoom,
  stateLine,
  warnBeforeUnload,
  type EditHtml,
  type EditorSession,
  type EditorState,
} from './inPlaceEdit'

// The editor that changes one bid pack document on the page. The project has no browser to test
// in, so the sheet's document is a hand-made stand-in with just what the editor touches, the
// service is a mocked fetch, and the screen is read from its server-side render. Made-up data only.

const SLUG = 'tender-a'
const KEY = 'sys:cover'
// the service's address is whatever this build points at (none in static mode)
const EDITS = `${HIVE_API}/api/tenders/tender-a/pack/edits`
const HTML_URL = `${EDITS}/html?key=sys%3Acover`
const COPY_URL = `${EDITS}?key=sys%3Acover`

const wire = (over: Partial<EditHtml> = {}): EditHtml => ({
  key: KEY,
  title: 'Covering letter',
  html: '<div class="edited"><p class="ed-title">Covering letter</p><p>We submit our bid.</p></div>',
  css: '.edited p { margin: 0 0 7pt; }',
  source: 'generated',
  filename: null,
  updatedAt: null,
  ...over,
})

const answer = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, statusText: status === 404 ? 'Not Found' : '', json: async () => body }) as unknown as Response

/** A fetch that answers each call from `routes` (method + URL), and remembers the calls. */
function stubFetch(routes: Record<string, () => Response>) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const hit = routes[`${init?.method ?? 'GET'} ${url}`]
    if (!hit) throw new Error(`unexpected call: ${init?.method ?? 'GET'} ${url}`)
    return hit()
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** The sheet's document, as far as the editor touches it: one paragraph with the caret in it. */
function fakeSheet(opts: { paraClass?: string; inTable?: boolean; states?: string[] } = {}) {
  const listeners = new Map<string, ((e: unknown) => void)[]>()
  const attrs = new Map<string, string>()
  const para = {
    nodeType: 1,
    tagName: 'P',
    className: opts.paraClass ?? '',
    removeAttribute: vi.fn((name: string) => {
      if (name === 'class') para.className = ''
    }),
    closest: (sel: string) => (sel === 'table' ? (opts.inTable ? {} : null) : para),
    contains: (n: unknown): boolean => n === para || n === caret,
  }
  const caret = { nodeType: 3, parentElement: para }
  const root = {
    nodeType: 1,
    innerHTML: '<p class="ed-title">Covering letter</p><p>We submit our bid, revised.</p>',
    contentEditable: 'inherit',
    spellcheck: false,
    focus: vi.fn(),
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    contains: (n: unknown): boolean => n === root || n === para || n === caret,
    querySelectorAll: (): unknown[] => [para],
    cloneNode: () => ({ innerHTML: root.innerHTML, querySelectorAll: (): unknown[] => [], childNodes: [] }),
  }
  const range = { collapsed: true, startContainer: caret, endContainer: caret, endOffset: 0, commonAncestorContainer: caret, intersectsNode: () => true }
  const execCommand = vi.fn((...args: unknown[]) => {
    void args
    return true
  })
  const doc = {
    querySelector: (sel: string) => (sel === '.edited' ? root : null),
    execCommand,
    queryCommandState: (c: string) => (opts.states ?? []).includes(c),
    queryCommandEnabled: () => true,
    getSelection: () => ({ rangeCount: 1, anchorNode: caret, getRangeAt: () => range }),
    addEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type: string, fn: (e: unknown) => void) => void listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)),
  }
  return {
    doc: doc as unknown as Document,
    root,
    para,
    range,
    attrs,
    execCommand,
    listening: (type: string) => (listeners.get(type) ?? []).length,
    fire: (type: string, e: unknown = {}) => (listeners.get(type) ?? []).forEach((fn) => fn(e)),
  }
}

/** A session over the real calls (fetch is mocked per test), with the page's two callbacks watched. */
function session() {
  const s = createEditorSession({ slug: SLUG, itemKey: KEY, fetchHtml: fetchEditHtml, saveHtml: saveEditHtml, removeEdit: removeEditedCopy })
  const onSaved = vi.fn()
  const onClose = vi.fn()
  s.setHandlers({ onSaved, onClose })
  return { s, onSaved, onClose }
}

const html = (s: EditorSession | { get: () => EditorState }, title = 'Covering letter') =>
  renderToStaticMarkup(<InPlaceEditorView title={title} state={s.get()} on={s as EditorSession} />)

/** The buttons of a piece of screen that uses no hooks, found by walking what it renders. */
function buttons(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) node.forEach((n) => buttons(n, out))
  else if (isValidElement<Record<string, unknown>>(node)) {
    if (typeof node.type === 'function') buttons((node.type as (p: unknown) => ReactNode)(node.props), out)
    else {
      if (node.type === 'button') out.push(node)
      buttons(node.props.children as ReactNode, out)
    }
  }
  return out
}
/** Clicks the toolbar button called `label`, as a mouse would. */
function press(s: EditorSession, label: string) {
  const button = buttons(<EditorToolbar state={s.get()} on={s} />).find((b) => b.props['aria-label'] === label)
  if (!button) throw new Error(`no toolbar button "${label}"`)
  const down = { preventDefault: vi.fn() }
  ;(button.props.onMouseDown as (e: unknown) => void)(down)
  ;(button.props.onClick as (e: unknown) => void)({ detail: 1 })
  return { button, down }
}

/** A session with the document loaded and the stand-in sheet attached. */
async function opened(doc: Partial<EditHtml> = {}, sheet = fakeSheet()) {
  const fetch = stubFetch({ [`GET ${HTML_URL}`]: () => answer(200, wire(doc)) })
  const made = session()
  await made.s.open()
  made.s.attach(sheet.doc)
  return { ...made, sheet, fetch }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the calls', () => {
  it('reads the document, saves its html as JSON, and removes the edited copy at the contract routes', async () => {
    const fetch = stubFetch({
      [`GET ${HTML_URL}`]: () => answer(200, wire()),
      [`GET ${HTML_URL}&fresh=1`]: () => answer(200, { html: '<div class="edited"><p>x</p></div>', source: 'nonsense' }),
      [`PUT ${HTML_URL}`]: () => answer(200, { key: KEY, filename: 'Covering letter.docx', bytes: 1200, updatedAt: '2026-12-07T09:00:00Z' }),
      [`DELETE ${COPY_URL}`]: () => answer(200, { removed: true }),
    })
    expect(editHtmlUrl(SLUG, 'cv:p 1', true)).toBe(`${EDITS}/html?key=cv%3Ap%201&fresh=1`)
    expect(editCopyUrl(SLUG, KEY)).toBe(COPY_URL)
    expect(HTML_URL.endsWith('/api/tenders/tender-a/pack/edits/html?key=sys%3Acover')).toBe(true)

    expect(await fetchEditHtml(SLUG, KEY)).toEqual(wire())
    // an answer with gaps still reads: the key asked for, no stylesheet, shown as generated
    expect(await fetchEditHtml(SLUG, KEY, { fresh: true })).toEqual({ key: KEY, title: '', html: '<div class="edited"><p>x</p></div>', css: '', source: 'generated', filename: null, updatedAt: null })

    await saveEditHtml(SLUG, KEY, '<p>Hello</p>')
    const put = fetch.mock.calls[2][1] as RequestInit
    expect(put.method).toBe('PUT')
    expect(put.headers).toMatchObject({ 'Content-Type': 'application/json' })
    expect(JSON.parse(put.body as string)).toEqual({ html: '<p>Hello</p>' })

    expect(await removeEditedCopy(SLUG, KEY)).toEqual({ removed: true })
  })

  it('an answer without text is a failed load', async () => {
    stubFetch({ [`GET ${HTML_URL}`]: () => answer(200, { html: '  ' }) })
    await expect(fetchEditHtml(SLUG, KEY)).rejects.toThrow()
  })
})

describe('the sheet', () => {
  it('is one document: the stylesheet, a white A4 sheet, and the html inside it', () => {
    const page = sheetDocument('.edited p { color: #123456; }', wire().html)
    expect(page).toContain('.edited p { color: #123456; }')
    expect(page).toContain('<div class="hv-sheet"><div class="edited"><p class="ed-title">Covering letter</p>')
    expect(page).toContain('width: 210mm')
    expect(page).not.toContain('<script')
    // html that came without its wrapper gets one; a stylesheet cannot close its own element
    expect(sheetDocument('', '<p>bare</p>')).toContain('<div class="hv-sheet"><div class="edited"><p>bare</p></div></div>')
    expect(sheetDocument('a{}</style><p>x', '<p>y</p>')).not.toContain('a{}</style>')
  })

  it('is scaled to the room there is, within limits', () => {
    expect(sheetZoom(794 + 72)).toBe(1)
    expect(sheetZoom(2400)).toBe(1.2)
    expect(sheetZoom(200)).toBe(0.4)
    expect(sheetZoom(0)).toBe(1)
    expect(sheetZoom(500)).toBeCloseTo((500 - 72) / 794, 2)
  })

  it('loads the document into a sandboxed frame and makes its text editable', async () => {
    const { s, sheet, fetch } = await opened()
    expect(fetch).toHaveBeenCalledWith(HTML_URL, expect.anything())
    expect(s.get()).toMatchObject({ phase: 'ready', sheet: 1, dirty: false, stored: null })

    const page = html(s)
    expect(page).toMatch(/<iframe[^>]*sandbox="allow-same-origin"/)
    expect(page).not.toContain('allow-scripts')
    // the frame's document carries the service's stylesheet and html
    expect(page).toContain('.edited p { margin: 0 0 7pt; }')
    expect(page).toContain('&lt;p class=&quot;ed-title&quot;&gt;Covering letter&lt;/p&gt;')
    expect(page).toContain('Showing the generated document')

    expect(sheet.root.contentEditable).toBe('true')
    expect(sheet.attrs.get('aria-label')).toBe('Document text')
    expect(sheet.execCommand).toHaveBeenCalledWith('defaultParagraphSeparator', false, 'p')
    expect(sheet.root.focus).toHaveBeenCalled()
    for (const type of ['input', 'selectionchange', 'keydown', 'paste', 'drop']) expect(sheet.listening(type)).toBe(1)
  })

  it('stops listening when it is let go', async () => {
    const { s, sheet } = await opened()
    s.dispose()
    for (const type of ['input', 'selectionchange', 'keydown', 'paste', 'drop']) expect(sheet.listening(type)).toBe(0)
  })

  it('shows paper with grey lines while the document is on its way', () => {
    const { s } = session()
    const page = html(s)
    expect(page).toContain('aria-busy="true"')
    expect(page).toContain('Opening the document')
    expect(page).not.toContain('<iframe')
    // the toolbar is there already, switched off
    expect(page).toMatch(/<button[^>]*aria-label="Bold"[^>]*disabled=""/)
  })
})

describe('the toolbar', () => {
  it('has a named button for every action', async () => {
    const { s } = await opened()
    const labels = buttons(<EditorToolbar state={s.get()} on={s} />).map((b) => b.props['aria-label'])
    expect(labels).toEqual([
      'Bold',
      'Italic',
      'Underline',
      'Normal text',
      'Title',
      'Heading 1',
      'Heading 2',
      'Bulleted list',
      'Numbered list',
      'Align left',
      'Align centre',
      'Align right',
      'Justify',
      'Undo',
      'Redo',
    ])
    expect(html(s)).toContain('role="toolbar"')
  })

  it.each([
    ['Bold', 'bold'],
    ['Italic', 'italic'],
    ['Underline', 'underline'],
    ['Bulleted list', 'insertUnorderedList'],
    ['Numbered list', 'insertOrderedList'],
    ['Align left', 'justifyLeft'],
    ['Align centre', 'justifyCenter'],
    ['Align right', 'justifyRight'],
    ['Justify', 'justifyFull'],
    ['Undo', 'undo'],
    ['Redo', 'redo'],
  ])('%s runs the browser’s %s on the sheet and hands the caret back', async (label, command) => {
    const { s, sheet } = await opened()
    sheet.execCommand.mockClear()
    sheet.root.focus.mockClear()
    const { down } = press(s, label)
    expect(sheet.execCommand).toHaveBeenCalledTimes(1)
    expect(sheet.execCommand).toHaveBeenCalledWith(command, false)
    // the click never takes the selection off the sheet
    expect(down.preventDefault).toHaveBeenCalled()
    expect(sheet.root.focus).toHaveBeenCalled()
  })

  it.each([
    ['Title', 'ed-title'],
    ['Heading 1', 'ed-h1'],
    ['Heading 2', 'ed-h2'],
  ])('%s sets the paragraph’s class to %s and counts as a change', async (label, cls) => {
    const { s, sheet } = await opened({}, fakeSheet({ paraClass: 'ed-h3 ed-li' }))
    press(s, label)
    // the old heading class goes; other classes stay
    expect(sheet.para.className).toBe(`${cls} ed-li`)
    expect(s.get().dirty).toBe(true)
    expect(html(s)).toContain('Unsaved changes')
  })

  it('Normal text takes the heading class off', async () => {
    const { s, sheet } = await opened({}, fakeSheet({ paraClass: 'ed-title' }))
    expect(s.get().format.block).toBe('title')
    press(s, 'Normal text')
    expect(sheet.para.className).toBe('')
    expect(sheet.para.removeAttribute).toHaveBeenCalledWith('class')
    expect(s.get().format.block).toBe('normal')
  })

  it('shows what the caret is in as pressed', async () => {
    const sheet = fakeSheet({ paraClass: 'ed-h1', states: ['bold', 'justifyCenter'] })
    expect(readFormat(sheet.doc)).toMatchObject({ bold: true, italic: false, align: 'center', block: 'h1', inTable: false, canUndo: true })
    const { s } = await opened({}, sheet)
    const pressed = (label: string) => buttons(<EditorToolbar state={s.get()} on={s} />).find((b) => b.props['aria-label'] === label)?.props['aria-pressed']
    expect(pressed('Bold')).toBe(true)
    expect(pressed('Italic')).toBe(false)
    expect(pressed('Heading 1')).toBe(true)
    expect(pressed('Normal text')).toBe(false)
    expect(pressed('Align centre')).toBe(true)
    expect(pressed('Align left')).toBe(false)
    // undo and redo are not on or off
    expect(pressed('Undo')).toBeUndefined()
  })

  it('a selection that ends at the start of the next paragraph leaves that paragraph alone', () => {
    const sheet = fakeSheet()
    const next = { nodeType: 1, tagName: 'P', className: '', contains: (n: unknown) => n === next }
    sheet.root.querySelectorAll = () => [sheet.para, next]
    Object.assign(sheet.range, { collapsed: false, endContainer: next, commonAncestorContainer: sheet.root })
    expect(selectedBlocks(sheet.doc)).toEqual([sheet.para])
  })

  it('says, only inside a table, that its rows and columns stay', async () => {
    const hint = 'In a table you can change the text. Rows and columns stay as they are.'
    const plain = await opened()
    expect(html(plain.s)).not.toContain(hint)
    vi.unstubAllGlobals()
    const table = await opened({}, fakeSheet({ inTable: true }))
    expect(table.s.get().format.inTable).toBe(true)
    expect(html(table.s)).toContain(hint)
  })
})

describe('typing on the sheet', () => {
  it('a paste comes in as plain text', async () => {
    const { sheet } = await opened()
    sheet.execCommand.mockClear()
    const paste = { preventDefault: vi.fn(), clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'Line one\r\nLine two' : '<h1 style="color:red">Line one</h1>') } }
    sheet.fire('paste', paste)
    expect(paste.preventDefault).toHaveBeenCalled()
    expect(sheet.execCommand).toHaveBeenCalledTimes(1)
    expect(sheet.execCommand).toHaveBeenCalledWith('insertText', false, 'Line one\nLine two')
  })

  it('nothing is dropped in from outside', async () => {
    const { sheet } = await opened()
    const drop = { preventDefault: vi.fn() }
    sheet.fire('drop', drop)
    expect(drop.preventDefault).toHaveBeenCalled()
  })

  it('Ctrl+S and Cmd+S on the sheet save; other keys are left to the browser', async () => {
    const { s, sheet, fetch } = await opened()
    fetch.mockClear()
    const b = { key: 'b', ctrlKey: true, metaKey: false, altKey: false, preventDefault: vi.fn() }
    sheet.fire('keydown', b)
    expect(b.preventDefault).not.toHaveBeenCalled()
    // nothing changed yet: the key is taken (the browser's own Save dialog stays shut), nothing is sent
    const idle = { key: 's', ctrlKey: true, metaKey: false, altKey: false, preventDefault: vi.fn() }
    sheet.fire('keydown', idle)
    expect(idle.preventDefault).toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()

    sheet.fire('input')
    expect(s.get().dirty).toBe(true)
    vi.unstubAllGlobals()
    const put = stubFetch({ [`PUT ${HTML_URL}`]: () => answer(200, { key: KEY, filename: 'x.docx', bytes: 1, updatedAt: '' }) })
    sheet.fire('keydown', { key: 'S', ctrlKey: false, metaKey: true, altKey: false, preventDefault: vi.fn() })
    expect(put).toHaveBeenCalledTimes(1)
  })
})

describe('saving', () => {
  it('sends the text element’s html to the service, then tells the page and closes', async () => {
    const { s, sheet, onSaved, onClose } = await opened()
    // nothing to save yet
    expect(html(s)).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/)
    expect(await s.save()).toBe(false)

    sheet.fire('input')
    expect(html(s)).not.toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/)
    vi.unstubAllGlobals()
    let release: (r: Response) => void = () => {}
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      void url
      void init
      return new Promise<Response>((resolve) => (release = resolve))
    })
    vi.stubGlobal('fetch', fetch)

    const saving = s.save()
    // progress while the service has it
    expect(s.get().saving).toBe(true)
    expect(html(s)).toContain('Saving…')
    expect(onSaved).not.toHaveBeenCalled()
    release(answer(200, { key: KEY, filename: 'Covering letter.docx', bytes: 2048, updatedAt: '2026-12-07T10:00:00Z' }))
    expect(await saving).toBe(true)

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(HTML_URL)
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({ html: sheet.root.innerHTML })
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSaved.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0])
    expect(s.get()).toMatchObject({ saving: false, dirty: false })
  })

  it('shows the service’s own sentence when it cannot read the text, and keeps the text', async () => {
    const { s, sheet, onSaved, onClose } = await opened()
    sheet.fire('input')
    vi.unstubAllGlobals()
    stubFetch({ [`PUT ${HTML_URL}`]: () => answer(422, { detail: 'The table in section 2 has a row that could not be read.' }) })
    expect(await s.save()).toBe(false)
    expect(s.get()).toMatchObject({ phase: 'ready', saving: false, dirty: true, notice: 'The table in section 2 has a row that could not be read.' })
    const page = html(s)
    expect(page).toMatch(/role="alert"[^>]*>.*The table in section 2 has a row that could not be read\./)
    // the sheet is still up with its text, and Save can be tried again
    expect(page).toContain('<iframe')
    expect(page).not.toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/)
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    [409, 'This document cannot be edited, so it was not saved.'],
    [413, 'Not saved: the document is over 15 MB. Take out a picture and save again.'],
    [500, 'Not saved. Your text is still here. Try again.'],
  ])('a %i says what happened in plain words', async (status, sentence) => {
    const { s, sheet } = await opened()
    sheet.fire('input')
    vi.unstubAllGlobals()
    stubFetch({ [`PUT ${HTML_URL}`]: () => answer(status, { detail: 'internal: edit_not_allowed' }) })
    await s.save()
    expect(s.get().notice).toBe(sentence)
    expect(s.get().dirty).toBe(true)
  })

  it('a service out of reach keeps the text and says so', () => {
    expect(saveFailure(new TypeError('x'))).toBe('Not saved. Your text is still here. Try again.')
    expect(loadFailure(new TypeError('x'))).toEqual({ phase: 'failed', message: 'This document could not be opened. Try again.' })
  })
})

describe('leaving with unsaved changes', () => {
  it('Cancel closes at once when nothing changed', async () => {
    const { s, onClose } = await opened()
    s.cancel()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(s.get().asking).toBeNull()
  })

  it('Cancel asks first when something changed; only "Discard changes" closes', async () => {
    const { s, sheet, onClose, onSaved } = await opened()
    sheet.fire('input')
    s.cancel()
    expect(onClose).not.toHaveBeenCalled()
    expect(s.get().asking).toBe('discard')
    const page = html(s)
    expect(page).toContain('Close without saving? Your changes will be lost.')
    expect(page).toContain('Keep editing')
    expect(page).toContain('Discard changes')

    s.answer(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(s.get()).toMatchObject({ asking: null, dirty: true })

    s.cancel()
    s.answer(true)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('the browser is told to ask before the window goes', () => {
    const handlers: ((e: unknown) => void)[] = []
    const win = {
      addEventListener: vi.fn((type: string, fn: (e: unknown) => void) => void (type === 'beforeunload' && handlers.push(fn))),
      removeEventListener: vi.fn(),
    }
    const stop = warnBeforeUnload(win as unknown as Window)
    expect(handlers).toHaveLength(1)
    const e = { preventDefault: vi.fn(), returnValue: undefined as unknown }
    handlers[0](e)
    expect(e.preventDefault).toHaveBeenCalled()
    expect(e.returnValue).toBe('')
    stop()
    expect(win.removeEventListener).toHaveBeenCalledWith('beforeunload', handlers[0])
  })
})

describe('an edited copy and the generated version', () => {
  const EDITED = { source: 'edited' as const, filename: 'Covering letter.docx', updatedAt: '2026-12-06T08:30:00Z' }

  it('says whose text is shown and offers the way back', async () => {
    const { s } = await opened(EDITED)
    expect(stateLine(s.get())).toBe('Showing your edited copy · saved 6 Dec 2026')
    const page = html(s)
    expect(page).toContain('Showing your edited copy · saved 6 Dec 2026')
    expect(page).toContain('Back to the generated version')
    // a document nobody edited has no way back to offer
    vi.unstubAllGlobals()
    const plain = await opened()
    expect(html(plain.s)).not.toContain('Back to the generated version')
  })

  it('loads the generated version onto the sheet; the edited copy goes only on Save', async () => {
    const { s, sheet, onSaved, onClose } = await opened(EDITED)
    vi.unstubAllGlobals()
    const fetch = stubFetch({
      [`GET ${HTML_URL}&fresh=1`]: () => answer(200, wire({ html: '<div class="edited"><p>As generated.</p></div>' })),
      [`DELETE ${COPY_URL}`]: () => answer(200, { removed: true }),
    })
    s.showGenerated()
    await vi.waitFor(() => expect(s.get().swapping).toBe(false))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(s.get()).toMatchObject({ sheet: 2, reverted: true, dirty: false })
    expect(s.get().doc?.html).toContain('As generated.')
    const page = html(s)
    expect(page).toContain('Showing the generated version · your edited copy stays until you save')
    expect(page).toContain('Back to my edited copy')
    expect(page).toContain('Unsaved changes')

    // Save with nothing typed since: the edited copy is removed, so the generated document prints
    s.attach(sheet.doc)
    expect(await s.save()).toBe(true)
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'DELETE' })
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('typing on the generated version saves it as the new edited copy', async () => {
    const { s, sheet } = await opened(EDITED)
    vi.unstubAllGlobals()
    const fetch = stubFetch({
      [`GET ${HTML_URL}&fresh=1`]: () => answer(200, wire()),
      [`PUT ${HTML_URL}`]: () => answer(200, { key: KEY, filename: 'x.docx', bytes: 1, updatedAt: '' }),
    })
    s.showGenerated()
    await vi.waitFor(() => expect(s.get().reverted).toBe(true))
    s.attach(sheet.doc)
    sheet.fire('input')
    await s.save()
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'PUT' })
  })

  it('asks before the generated version replaces unsaved typing', async () => {
    const { s, sheet } = await opened(EDITED)
    sheet.fire('input')
    vi.unstubAllGlobals()
    const fetch = stubFetch({ [`GET ${HTML_URL}&fresh=1`]: () => answer(200, wire()) })
    s.showGenerated()
    expect(s.get().asking).toBe('generated')
    expect(fetch).not.toHaveBeenCalled()
    expect(html(s)).toContain('Put the generated version on the sheet? The changes you have not saved will be lost.')
    s.answer(true)
    await vi.waitFor(() => expect(s.get().reverted).toBe(true))
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the sheet as it is when the generated version cannot be loaded', async () => {
    const { s } = await opened(EDITED)
    vi.unstubAllGlobals()
    stubFetch({ [`GET ${HTML_URL}&fresh=1`]: () => answer(500, {}) })
    s.showGenerated()
    await vi.waitFor(() => expect(s.get().swapping).toBe(false))
    expect(s.get()).toMatchObject({ phase: 'ready', sheet: 1, reverted: false, notice: 'The generated version could not be loaded. Try again.' })
  })
})

describe('when the document cannot be put on the sheet', () => {
  it('a service without the route says editing in the app is not there yet, and can be tried again', async () => {
    let status = 404
    const fetch = stubFetch({ [`GET ${HTML_URL}`]: () => (status === 404 ? answer(404, { detail: 'Not Found' }) : answer(200, wire())) })
    const { s, onClose } = session()
    await s.open()
    expect(s.get()).toMatchObject({ phase: 'unavailable', doc: null })
    const page = html(s)
    expect(page).toContain('Editing in the app is not available on this service yet')
    expect(page).toContain('You can still change this document with Edit in Word.')
    expect(page).toContain('Try again')
    expect(page).not.toContain('<iframe')
    expect(page).not.toContain('role="toolbar"')
    expect(page).not.toMatch(/>Save</)

    // "Try again" reads it again; "Close" just closes
    status = 200
    await s.open()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(s.get().phase).toBe('ready')
    s.cancel()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a document that is not editable says so, with nothing to retry', async () => {
    stubFetch({ [`GET ${HTML_URL}`]: () => answer(409, { detail: 'not editable' }) })
    const { s } = session()
    await s.open()
    expect(s.get().phase).toBe('readonly')
    const page = html(s)
    expect(page).toContain('This document cannot be edited')
    expect(page).toContain('It goes into the bid pack as it is.')
    expect(page).not.toContain('Try again')
    expect(page).toContain('Close')
  })

  it('a service out of reach is a clear error with a retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network')
      }),
    )
    const { s } = session()
    await s.open()
    expect(s.get()).toMatchObject({ phase: 'failed', message: 'Could not reach HIVE. Check the connection and try again.' })
    const page = html(s)
    expect(page).toContain('The document did not open')
    expect(page).toContain('Could not reach HIVE. Check the connection and try again.')
    expect(page).toContain('Try again')
  })

  it('an answer that arrives after the editor was let go changes nothing', async () => {
    let release: (r: Response) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (release = resolve))),
    )
    const { s } = session()
    const opening = s.open()
    s.dispose()
    release(answer(200, wire()))
    await opening
    expect(s.get().phase).toBe('loading')
    expect(s.get().format).toBe(NO_FORMAT)
  })
})
