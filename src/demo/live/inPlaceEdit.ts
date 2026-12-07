import { HiveApiError } from '../api/client'
import { HIVE_API } from '../api/config'
import { fmtDate } from '../lib/format'

/**
 * Live mode only: one document of the bid pack, edited right in the app ("Edit here").
 *
 * The service hands the document over as plain html plus the stylesheet that makes it look as
 * printed; the screen puts both on an A4 sheet inside a sandboxed frame (no scripts run in it),
 * the person types on the sheet, and Save sends the sheet's html back. What is saved is the same
 * stored copy "Edit in Word" uses (see packEdits.ts), so either way sees the other's result.
 *
 * This file holds everything that is not the look: the calls, the sheet's document, what the
 * toolbar does to it, and the editor's life (load, change, save, leave). InPlaceEditor.tsx draws it.
 */

// ── The calls ──────────────────────────────────────────────────────────────

/** GET /pack/edits/html: the document as the sheet takes it. */
export interface EditHtml {
  key: string
  title: string
  /** Server-made: `<div class="edited">…</div>`. */
  html: string
  /** The stylesheet that makes the html look as printed. */
  css: string
  /** `edited` when the team's stored copy is shown, `generated` for the document as HIVE made it. */
  source: 'generated' | 'edited'
  filename: string | null
  updatedAt: string | null
}

/** PUT /pack/edits/html: the stored copy as the service now holds it. */
export interface EditSaved {
  key: string
  filename: string
  bytes: number
  updatedAt: string
}

const enc = encodeURIComponent
const editsPath = (slug: string) => `${HIVE_API}/api/tenders/${enc(slug)}/pack/edits`

/** Where the document's html is read (`fresh` asks for the generated version) and saved. */
export const editHtmlUrl = (slug: string, key: string, fresh = false) => `${editsPath(slug)}/html?key=${enc(key)}${fresh ? '&fresh=1' : ''}`
/** Where the stored copy of a document is removed. */
export const editCopyUrl = (slug: string, key: string) => `${editsPath(slug)}?key=${enc(key)}`

function detailOf(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const d = (body as { detail?: unknown }).detail
  if (typeof d === 'string') return d
  if (Array.isArray(d)) return d.map((x) => (x && typeof x === 'object' && 'msg' in x ? String(x.msg) : String(x))).join('; ')
  return undefined
}

/** As `request` in api/client.ts: a non-2xx answer throws a HiveApiError carrying the service's `detail`. */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } })
  } catch {
    throw new HiveApiError(0, `Could not reach the HIVE service at ${HIVE_API}`)
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`.trim()
    try {
      message = detailOf(await res.json()) ?? message
    } catch {
      // not JSON: keep the status line
    }
    throw new HiveApiError(res.status, message)
  }
  return (await res.json()) as T
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The service's answer as the sheet uses it; an answer without html is a failed load. */
export function readEditHtml(raw: unknown, key: string): EditHtml {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const html = text(o.html)
  if (!html.trim()) throw new Error('The service sent no text for this document.')
  return {
    key: text(o.key) || key,
    title: text(o.title),
    html,
    css: text(o.css),
    source: o.source === 'edited' ? 'edited' : 'generated',
    filename: text(o.filename) || null,
    updatedAt: text(o.updatedAt) || null,
  }
}

/** The document for the sheet: the stored copy when there is one, else as generated; `fresh` always as generated. */
export const fetchEditHtml = async (slug: string, key: string, opts: { fresh?: boolean } = {}): Promise<EditHtml> =>
  readEditHtml(await request<unknown>(editHtmlUrl(slug, key, opts.fresh)), key)

/** Stores the sheet's html as the document's edited copy. 422 carries a sentence for the person. */
export const saveEditHtml = (slug: string, key: string, html: string) =>
  request<EditSaved>(editHtmlUrl(slug, key), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html }) })

/** Removes the edited copy, so the generated document prints again. */
export const removeEditedCopy = (slug: string, key: string) => request<{ removed: boolean }>(editCopyUrl(slug, key), { method: 'DELETE' })

// ── What went wrong, in the person's words ─────────────────────────────────

const statusOf = (e: unknown): number => (e instanceof HiveApiError ? e.status : -1)
/** The service's own sentence, when it sent one (not the bare status line the request falls back to). */
function ownSentence(e: unknown): string {
  const message = e instanceof Error ? e.message.trim() : ''
  return message && !/^\d{3}\b/.test(message) && !/^not found$/i.test(message) ? message : ''
}

export const UNAVAILABLE_TEXT = 'Editing in the app is not available on this service yet.'
export const READ_ONLY_TEXT = 'This document cannot be edited. It goes into the bid pack as it is.'

export interface LoadFailure {
  /** `unavailable`: the service has no such route (or document) yet; `readonly`: not an editable document. */
  phase: 'unavailable' | 'readonly' | 'failed'
  message: string
}

/** Why the document could not be put on the sheet. */
export function loadFailure(e: unknown): LoadFailure {
  const status = statusOf(e)
  if (status === 404) return { phase: 'unavailable', message: UNAVAILABLE_TEXT }
  if (status === 409) return { phase: 'readonly', message: READ_ONLY_TEXT }
  if (status === 0) return { phase: 'failed', message: 'Could not reach HIVE. Check the connection and try again.' }
  return { phase: 'failed', message: 'This document could not be opened. Try again.' }
}

/** Why Save did not go through. The text stays on the sheet, and the sentence says so where it helps. */
export function saveFailure(e: unknown): string {
  const status = statusOf(e)
  const own = ownSentence(e)
  if (status === 422) return own || 'HIVE could not read this text. Check the last change and save again.'
  if (status === 409) return 'This document cannot be edited, so it was not saved.'
  if (status === 413) return 'Not saved: the document is over 15 MB. Take out a picture and save again.'
  if (status === 404) return 'Not saved: this service cannot store edits made in the app yet. Your text is still here.'
  if (status === 0) return 'Not saved: could not reach HIVE. Your text is still here. Check the connection and save again.'
  return 'Not saved. Your text is still here. Try again.'
}

// ── The sheet's document ───────────────────────────────────────────────────

/** A4 at 96 dpi. */
export const SHEET_WIDTH = 794
/** The backdrop left around the sheet inside the frame, per side. */
export const SHEET_GUTTER = 28

/**
 * How the document reads when the service's stylesheet says nothing about a part of it. Every
 * rule sits in `:where()`, so anything the service's stylesheet says wins.
 */
const FALLBACK_CSS = `
:where(.edited) { font-family: Arial, Helvetica, "Liberation Sans", Arimo, sans-serif; font-size: 10.5pt; line-height: 1.38; color: #000; font-variant-ligatures: none; }
:where(.edited p) { margin: 0 0 7pt; }
:where(.edited .ed-title) { font-size: 12.5pt; font-weight: bold; line-height: 1.3; margin: 0 0 9pt; }
:where(.edited .ed-h1) { font-size: 12pt; font-weight: bold; margin: 12pt 0 6pt; }
:where(.edited .ed-h2) { font-size: 11pt; font-weight: bold; margin: 12pt 0 6pt; }
:where(.edited .ed-h3) { font-size: 10.5pt; font-weight: bold; margin: 9pt 0 4pt; }
:where(.edited .ed-mark) { display: inline-block; min-width: 14pt; }
:where(.edited ul, .edited ol) { margin: 0 0 8pt; padding-left: 20pt; }
:where(.edited li) { margin: 0 0 4pt; }
:where(.edited table) { width: 100%; border-collapse: collapse; margin: 0 0 10pt; font-size: 9pt; line-height: 1.28; }
:where(.edited td, .edited th) { border: 0.6pt solid #000; padding: 2.8pt 4.5pt; text-align: left; vertical-align: middle; overflow-wrap: break-word; }
:where(.edited table.plain td, .edited table.plain th) { border: 0; }
:where(.edited td p, .edited th p) { margin: 0; }
`

/**
 * The frame's own rules, after the service's: a white A4 sheet with the house margins (the
 * letterhead takes the top 39 mm and the bottom 45 mm of the printed page) on a see-through
 * backdrop, so the app's theme shows around it. `--hv-zoom` fits the sheet to the frame's width.
 */
const FRAME_CSS = `
* { box-sizing: border-box; }
html { color-scheme: light; background: transparent; scrollbar-width: thin; scrollbar-color: rgb(128 128 128 / 0.55) transparent; }
body { margin: 0; padding: ${SHEET_GUTTER}px ${SHEET_GUTTER}px 72px; background: transparent; }
.hv-sheet {
  position: relative; width: 210mm; min-height: 297mm; margin: 0 auto; padding: 39mm 18mm 45mm;
  background: #fff; color: #000; border-radius: 2px; zoom: var(--hv-zoom, 1);
  box-shadow: 0 0 0 1px rgb(0 0 0 / 0.07), 0 1px 3px rgb(0 0 0 / 0.12), 0 18px 44px -14px rgb(0 0 0 / 0.38);
}
.hv-sheet::before, .hv-sheet::after {
  position: absolute; left: 18mm; right: 18mm; font: 600 6.5pt/1 Arial, Helvetica, sans-serif;
  letter-spacing: 0.14em; text-transform: uppercase; color: #b4b4b4; pointer-events: none; user-select: none;
}
.hv-sheet::before { content: "Letterhead"; top: 0; height: 31mm; padding-bottom: 2.5mm; border-bottom: 1px dashed #dcdcdc; display: flex; align-items: flex-end; }
.hv-sheet::after { content: "Letterhead"; bottom: 0; height: 37mm; padding-top: 2.5mm; border-top: 1px dashed #dcdcdc; }
.edited { min-height: 120mm; outline: none; overflow-wrap: break-word; cursor: text; }
.edited img { max-width: 100%; }
.edited ::selection { background: rgb(124 58 237 / 0.22); }
`

/** A stylesheet's text, safe inside a `<style>` element. */
const inStyle = (css: string): string => css.replace(/<\/(?=style)/gi, '<\\/')

/** The whole document written into the frame: the fallback look, the service's stylesheet, the sheet, the html. */
export function sheetDocument(css: string, html: string): string {
  const body = /class="[^"]*\bedited\b/.test(html) ? html : `<div class="edited">${html}</div>`
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Document</title>' +
    `<style>${FALLBACK_CSS}</style><style>${inStyle(css)}</style><style>${FRAME_CSS}</style>` +
    `</head><body><div class="hv-sheet">${body}</div></body></html>`
  )
}

/** The scale that fits the sheet to a frame `width` px wide: never unreadably small, never blown up. */
export function sheetZoom(width: number): number {
  if (!(width > 0)) return 1
  const z = (width - 2 * SHEET_GUTTER - 16) / SHEET_WIDTH
  return Math.round(Math.min(1.2, Math.max(0.4, z)) * 1000) / 1000
}

// ── What the toolbar does to the sheet ─────────────────────────────────────

/** The browser's own editing commands the toolbar uses, by their names. */
export type Command =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'insertUnorderedList'
  | 'insertOrderedList'
  | 'justifyLeft'
  | 'justifyCenter'
  | 'justifyRight'
  | 'justifyFull'
  | 'undo'
  | 'redo'

/** The paragraph styles the toolbar sets. */
export type BlockStyle = 'normal' | 'title' | 'h1' | 'h2'
export type Align = 'left' | 'center' | 'right' | 'justify'

const STYLE_CLASS: Record<Exclude<BlockStyle, 'normal'>, string> = { title: 'ed-title', h1: 'ed-h1', h2: 'ed-h2' }
const HEADING_CLASSES = ['ed-title', 'ed-h1', 'ed-h2', 'ed-h3']
const BLOCKS = 'p, li, h1, h2, h3'

/** The element the person types in. */
export const editedRoot = (doc: Document): HTMLElement | null => doc.querySelector<HTMLElement>('.edited')

const elementOf = (n: Node | null | undefined): Element | null => (!n ? null : n.nodeType === 1 ? (n as Element) : n.parentElement)

/**
 * Makes the sheet's text editable. The text element is the editing host (not the whole document
 * in design mode): select-all and delete then empties the text and keeps the sheet.
 */
export function makeEditable(doc: Document): HTMLElement | null {
  const root = editedRoot(doc)
  if (!root) return null
  root.contentEditable = 'true'
  root.spellcheck = true
  root.setAttribute('role', 'textbox')
  root.setAttribute('aria-multiline', 'true')
  root.setAttribute('aria-label', 'Document text')
  try {
    doc.execCommand('defaultParagraphSeparator', false, 'p')
    doc.execCommand('styleWithCSS', false, 'false')
  } catch {
    // a browser without these keeps its defaults
  }
  return root
}

/** Runs one of the browser's editing commands on the sheet's selection. */
export function runCommand(doc: Document, command: Command): boolean {
  try {
    return doc.execCommand(command, false)
  } catch {
    return false
  }
}

/** The paragraphs the selection touches (the one the caret is in, when nothing is selected). */
export function selectedBlocks(doc: Document): HTMLElement[] {
  const root = editedRoot(doc)
  const sel = doc.getSelection()
  if (!root || !sel || sel.rangeCount === 0) return []
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return []
  if (range.collapsed) {
    const block = elementOf(range.startContainer)?.closest<HTMLElement>(BLOCKS)
    return block && block !== root && root.contains(block) ? [block] : []
  }
  let hit = Array.from(root.querySelectorAll<HTMLElement>(BLOCKS)).filter((b) => range.intersectsNode(b))
  // a selection that ends at the very start of the next paragraph does not take that paragraph
  const last = hit[hit.length - 1]
  if (hit.length > 1 && range.endOffset === 0 && last.contains(range.endContainer)) hit = hit.slice(0, -1)
  // the innermost ones only (a paragraph inside a list item, not the list item too)
  return hit.filter((b) => !hit.some((o) => o !== b && b.contains(o)))
}

/** Sets the paragraph style of the selected paragraphs by their `ed-*` class; answers how many changed hands. */
export function setBlockStyle(doc: Document, style: BlockStyle): number {
  let blocks = selectedBlocks(doc)
  if (blocks.length === 0) {
    // text typed straight onto the sheet: make it a paragraph first
    try {
      doc.execCommand('formatBlock', false, 'p')
    } catch {
      // nothing to style
    }
    blocks = selectedBlocks(doc)
  }
  for (const b of blocks) {
    const kept = b.className.split(/\s+/).filter((c) => c && !HEADING_CLASSES.includes(c))
    const next = style === 'normal' ? kept : [STYLE_CLASS[style], ...kept]
    if (next.length > 0) b.className = next.join(' ')
    else b.removeAttribute('class')
  }
  return blocks.length
}

/** The style a paragraph has now; `other` for one the toolbar has no button for (a third-level heading). */
export function blockStyleOf(block: Element): BlockStyle | 'other' {
  const classes = block.className.split(/\s+/)
  if (classes.includes('ed-title')) return 'title'
  if (classes.includes('ed-h1')) return 'h1'
  if (classes.includes('ed-h2')) return 'h2'
  if (classes.includes('ed-h3') || /^H[1-6]$/.test(block.tagName)) return 'other'
  return 'normal'
}

/** What the toolbar shows as pressed: the formatting at the caret. */
export interface Format {
  bold: boolean
  italic: boolean
  underline: boolean
  bullets: boolean
  numbers: boolean
  /** null while the caret is not on the sheet. */
  align: Align | null
  block: BlockStyle | 'other' | null
  /** The caret is in a table: its text can change, its rows and columns cannot. */
  inTable: boolean
  canUndo: boolean
  canRedo: boolean
}

export const NO_FORMAT: Format = Object.freeze({
  bold: false,
  italic: false,
  underline: false,
  bullets: false,
  numbers: false,
  align: null,
  block: null,
  inTable: false,
  canUndo: false,
  canRedo: false,
})

/** Reads the formatting at the caret from the sheet's document. */
export function readFormat(doc: Document): Format {
  const root = editedRoot(doc)
  const at = elementOf(doc.getSelection()?.anchorNode)
  const on = (command: string): boolean => {
    try {
      return doc.queryCommandState(command)
    } catch {
      return false
    }
  }
  const can = (command: string): boolean => {
    try {
      return doc.queryCommandEnabled(command)
    } catch {
      return false
    }
  }
  if (!root || !at || !root.contains(at)) return { ...NO_FORMAT, canUndo: can('undo'), canRedo: can('redo') }
  const block = at.closest(BLOCKS)
  return {
    bold: on('bold'),
    italic: on('italic'),
    underline: on('underline'),
    bullets: on('insertUnorderedList'),
    numbers: on('insertOrderedList'),
    align: on('justifyCenter') ? 'center' : on('justifyRight') ? 'right' : on('justifyFull') ? 'justify' : 'left',
    block: block && block !== root && root.contains(block) ? blockStyleOf(block) : 'normal',
    inTable: Boolean(at.closest('table')),
    canUndo: can('undo'),
    canRedo: can('redo'),
  }
}

const sameFormat = (a: Format, b: Format): boolean => (Object.keys(a) as (keyof Format)[]).every((k) => a[k] === b[k])

/** A paste arrives as plain text: whatever formatting the clipboard carried stays out of the document. */
export function pastePlain(doc: Document, e: Pick<ClipboardEvent, 'preventDefault' | 'clipboardData'>): void {
  e.preventDefault()
  const pasted = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n')
  if (!pasted) return
  try {
    doc.execCommand('insertText', false, pasted)
  } catch {
    // nothing is pasted
  }
}

/** Ctrl+S or Cmd+S. */
export const isSaveKey = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean =>
  (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's'

const INLINE = /^(B|STRONG|I|EM|U|SPAN|BR|IMG|A|FONT|SUB|SUP|S)$/

/**
 * Puts a copy of the text in the shape the service reads back. Two things the browser leaves
 * behind are set right: a list it nested inside a paragraph moves out of the paragraph, and text
 * typed straight onto an emptied sheet becomes a paragraph.
 */
function tidy(root: Element, doc: Document): void {
  for (const list of Array.from(root.querySelectorAll<HTMLElement>('p > ul, p > ol'))) {
    const p = list.parentElement as HTMLElement | null
    if (!p || !p.parentNode) continue
    const parts: Node[] = []
    let run: Element | null = null
    for (const n of Array.from(p.childNodes)) {
      if (n.nodeType === 1 && /^(UL|OL)$/.test((n as Element).tagName)) {
        run = null
        if (p.style?.textAlign && !(n as HTMLElement).style.textAlign) (n as HTMLElement).style.textAlign = p.style.textAlign
        parts.push(n)
        continue
      }
      if (n.nodeType === 3 && !(n.textContent ?? '').trim() && !run) continue
      if (!run) {
        run = p.cloneNode(false) as Element
        parts.push(run)
      }
      run.appendChild(n)
    }
    p.replaceWith(...parts)
  }
  let para: Element | null = null
  for (const n of Array.from(root.childNodes)) {
    const loose = n.nodeType === 3 ? Boolean((n.textContent ?? '').trim()) || para !== null : n.nodeType === 1 && INLINE.test((n as Element).tagName)
    if (!loose) {
      para = null
      continue
    }
    if (!para) {
      para = doc.createElement('p')
      root.insertBefore(para, n)
    }
    para.appendChild(n)
  }
}

/** The sheet's text as it is saved: the inside of the text element, tidied. null when the sheet has none. */
export function readHtml(doc: Document): string | null {
  const root = editedRoot(doc)
  if (!root) return null
  const copy = root.cloneNode(true) as Element
  tidy(copy, doc)
  return copy.innerHTML
}

// ── The editor's life ──────────────────────────────────────────────────────

/** What the person is being asked before unsaved changes are thrown away. */
export type Ask = 'discard' | 'generated' | 'edited'

export interface EditorState {
  /** `loading` until the document is on the sheet; `ready` to type; else why it is not (see LoadFailure). */
  phase: 'loading' | 'ready' | LoadFailure['phase']
  /** Why the document is not on the sheet. */
  message: string
  /** The document on the sheet. */
  doc: EditHtml | null
  /** Goes up each time another document goes onto the sheet. */
  sheet: number
  /** The edited copy the service holds, if any. */
  stored: { updatedAt: string | null } | null
  /** The generated version was put on the sheet over a stored edited copy; the copy goes on Save. */
  reverted: boolean
  /** The text on the sheet changed since it was loaded. */
  dirty: boolean
  /** Another version is on its way onto the sheet. */
  swapping: boolean
  saving: boolean
  /** The last thing that went wrong while the sheet was up, as a sentence. */
  notice: string
  asking: Ask | null
  format: Format
}

const START: EditorState = Object.freeze({
  phase: 'loading',
  message: '',
  doc: null,
  sheet: 0,
  stored: null,
  reverted: false,
  dirty: false,
  swapping: false,
  saving: false,
  notice: '',
  asking: null,
  format: NO_FORMAT,
})

/** There is something Save would store, and leaving would lose. */
export const hasUnsaved = (s: Pick<EditorState, 'dirty' | 'reverted'>): boolean => s.dirty || s.reverted

/**
 * While there are unsaved changes: the browser asks before the window is closed or reloaded.
 * Answers the undo.
 */
export function warnBeforeUnload(win: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
  const warn = (e: BeforeUnloadEvent) => {
    e.preventDefault()
    // older browsers ask only when this is set
    e.returnValue = ''
  }
  win.addEventListener('beforeunload', warn)
  return () => win.removeEventListener('beforeunload', warn)
}

/** "Showing your edited copy · saved 6 Dec 2026". */
export function stateLine(s: Pick<EditorState, 'doc' | 'stored' | 'reverted'>): string {
  if (s.reverted) return 'Showing the generated version · your edited copy stays until you save'
  if (s.doc?.source === 'edited') {
    const when = s.doc.updatedAt ?? s.stored?.updatedAt ?? ''
    return ['Showing your edited copy', when ? `saved ${fmtDate(when)}` : ''].filter(Boolean).join(' · ')
  }
  return 'Showing the generated document'
}

/** The question asked before unsaved changes go, and the two answers. */
export const ASK_TEXT: Record<Ask, { question: string; yes: string; no: string }> = {
  discard: { question: 'Close without saving? Your changes will be lost.', yes: 'Discard changes', no: 'Keep editing' },
  generated: { question: 'Put the generated version on the sheet? The changes you have not saved will be lost.', yes: 'Show the generated version', no: 'Keep editing' },
  edited: { question: 'Put your edited copy back on the sheet? The changes you have not saved will be lost.', yes: 'Show my edited copy', no: 'Keep editing' },
}

export interface EditorDeps {
  slug: string
  itemKey: string
  fetchHtml: (slug: string, key: string, opts: { fresh?: boolean }) => Promise<EditHtml>
  saveHtml: (slug: string, key: string, html: string) => Promise<unknown>
  removeEdit: (slug: string, key: string) => Promise<unknown>
}

export interface EditorHandlers {
  /** The document was saved (or its edited copy removed): the pack should be read again. */
  onSaved: () => void
  /** The editor should go away. */
  onClose: () => void
}

export interface EditorSession {
  get: () => EditorState
  subscribe: (fn: () => void) => () => void
  /** Who hears about a save and a close; set again whenever they change. */
  setHandlers: (h: EditorHandlers) => void
  /** Loads the document (again, after a failure). */
  open: () => Promise<void>
  /** The frame's document is ready: makes its text editable and listens to it. Answers the undo. */
  attach: (doc: Document) => () => void
  /** A toolbar command on the sheet's selection. */
  command: (command: Command) => void
  /** A paragraph style on the selected paragraphs. */
  style: (style: BlockStyle) => void
  /** Stores what is on the sheet; then tells the page and closes. True when it was stored. */
  save: () => Promise<boolean>
  /** Closes, after asking when there are unsaved changes. */
  cancel: () => void
  /** Puts the generated version on the sheet (asks first when there are unsaved changes). */
  showGenerated: () => void
  /** Puts the stored edited copy back on the sheet. */
  showEdited: () => void
  /** The answer to the question in `asking`. */
  answer: (yes: boolean) => void
  /** Puts the caret back on the sheet (after a toolbar click). */
  focusSheet: () => void
  /** Stops listening and drops answers still on their way. */
  dispose: () => void
}

/** One document being edited: state the screen draws, and what its buttons do. */
export function createEditorSession(deps: EditorDeps): EditorSession {
  const { slug, itemKey } = deps
  let state: EditorState = START
  let handlers: EditorHandlers = { onSaved: () => {}, onClose: () => {} }
  let seq = 0
  let sheetDoc: Document | null = null
  let detach: (() => void) | null = null
  const listeners = new Set<() => void>()

  const set = (patch: Partial<EditorState>) => {
    state = { ...state, ...patch }
    listeners.forEach((l) => l())
  }
  const refresh = () => {
    if (!sheetDoc) return
    const format = readFormat(sheetDoc)
    if (!sameFormat(format, state.format)) set({ format })
  }
  const busy = () => state.saving || state.swapping

  const open = async () => {
    const n = ++seq
    set({ ...START, sheet: state.sheet })
    try {
      const doc = await deps.fetchHtml(slug, itemKey, {})
      if (n !== seq) return
      set({ phase: 'ready', doc, sheet: state.sheet + 1, stored: doc.source === 'edited' ? { updatedAt: doc.updatedAt } : null })
    } catch (e) {
      if (n !== seq) return
      set({ ...loadFailure(e) })
    }
  }

  /** Another version onto the sheet; the one there stays if it cannot be loaded. */
  const swap = async (to: 'generated' | 'edited') => {
    if (state.phase !== 'ready' || busy()) return
    const n = ++seq
    set({ swapping: true, notice: '', asking: null })
    try {
      const doc = await deps.fetchHtml(slug, itemKey, { fresh: to === 'generated' })
      if (n !== seq) return
      set({ doc, sheet: state.sheet + 1, dirty: false, swapping: false, reverted: to === 'generated' && state.stored !== null, format: NO_FORMAT })
    } catch {
      if (n !== seq) return
      set({ swapping: false, notice: to === 'generated' ? 'The generated version could not be loaded. Try again.' : 'Your edited copy could not be loaded. Try again.' })
    }
  }

  const save = async (): Promise<boolean> => {
    if (state.phase !== 'ready' || busy() || !hasUnsaved(state)) return false
    const n = seq
    // back on the generated version with nothing typed since: the edited copy is what goes
    const remove = state.reverted && !state.dirty
    const html = remove || !sheetDoc ? null : readHtml(sheetDoc)
    if (!remove && html === null) {
      set({ notice: 'The text could not be read from the sheet. Close the editor and open the document again.' })
      return false
    }
    set({ saving: true, notice: '', asking: null })
    try {
      if (remove) await deps.removeEdit(slug, itemKey)
      else await deps.saveHtml(slug, itemKey, html ?? '')
    } catch (e) {
      if (n === seq) set({ saving: false, notice: saveFailure(e) })
      return false
    }
    if (n !== seq) return true
    set({ saving: false, dirty: false, reverted: false })
    handlers.onSaved()
    handlers.onClose()
    return true
  }

  const attach = (doc: Document) => {
    detach?.()
    sheetDoc = doc
    const root = makeEditable(doc)
    const onInput = () => {
      if (!state.dirty) set({ dirty: true })
      refresh()
    }
    const onKey = (e: KeyboardEvent) => {
      if (!isSaveKey(e)) return
      e.preventDefault()
      void save()
    }
    const onPaste = (e: ClipboardEvent) => pastePlain(doc, e)
    // nothing is dragged in from outside (it would bring its own formatting)
    const onDrop = (e: Event) => e.preventDefault()
    doc.addEventListener('input', onInput)
    doc.addEventListener('selectionchange', refresh)
    doc.addEventListener('keydown', onKey)
    doc.addEventListener('paste', onPaste)
    doc.addEventListener('drop', onDrop)
    refresh()
    try {
      root?.focus({ preventScroll: true })
    } catch {
      // the sheet takes the caret on the first click
    }
    const undo = () => {
      doc.removeEventListener('input', onInput)
      doc.removeEventListener('selectionchange', refresh)
      doc.removeEventListener('keydown', onKey)
      doc.removeEventListener('paste', onPaste)
      doc.removeEventListener('drop', onDrop)
      if (sheetDoc === doc) sheetDoc = null
      if (detach === undo) detach = null
    }
    detach = undo
    return undo
  }

  return {
    get: () => state,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    setHandlers: (h) => {
      handlers = h
    },
    open,
    attach,
    command: (command) => {
      if (!sheetDoc || state.phase !== 'ready' || busy()) return
      runCommand(sheetDoc, command)
      refresh()
    },
    style: (style) => {
      if (!sheetDoc || state.phase !== 'ready' || busy()) return
      // a class change is not something the browser reports, so it is noted here
      if (setBlockStyle(sheetDoc, style) > 0 && !state.dirty) set({ dirty: true })
      refresh()
    },
    save,
    cancel: () => {
      if (state.saving) return
      if (state.phase === 'ready' && hasUnsaved(state)) set({ asking: 'discard' })
      else handlers.onClose()
    },
    showGenerated: () => {
      if (state.phase !== 'ready' || busy() || !state.stored || state.reverted) return
      if (state.dirty) set({ asking: 'generated' })
      else void swap('generated')
    },
    showEdited: () => {
      if (state.phase !== 'ready' || busy() || !state.reverted) return
      if (state.dirty) set({ asking: 'edited' })
      else void swap('edited')
    },
    answer: (yes) => {
      const asked = state.asking
      if (!asked) return
      set({ asking: null })
      if (!yes) return
      if (asked === 'discard') handlers.onClose()
      else void swap(asked)
    },
    focusSheet: () => {
      try {
        if (sheetDoc) editedRoot(sheetDoc)?.focus({ preventScroll: true })
      } catch {
        // the caret stays where it was
      }
    },
    dispose: () => {
      seq += 1
      detach?.()
    },
  }
}
