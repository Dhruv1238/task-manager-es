import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  FileText,
  Italic,
  List,
  ListOrdered,
  LoaderCircle,
  Lock,
  Redo2,
  RotateCcw,
  TriangleAlert,
  Underline,
  Undo2,
} from 'lucide-react'
import { Button } from '../ui/primitives'
import {
  ASK_TEXT,
  createEditorSession,
  fetchEditHtml,
  hasUnsaved,
  isSaveKey,
  removeEditedCopy,
  saveEditHtml,
  sheetDocument,
  sheetZoom,
  stateLine,
  warnBeforeUnload,
  type BlockStyle,
  type Command,
  type EditorSession,
  type EditorState,
} from './inPlaceEdit'

/**
 * Live mode: one document of the bid pack, edited on the page ("Edit here").
 *
 * A full-screen editor: the document's name and what is being shown at the top, a quiet toolbar,
 * and the document itself as a white A4 sheet on the app's backdrop. The sheet lives in a
 * sandboxed frame that runs no scripts; this page drives it (see inPlaceEdit.ts). Save stores the
 * text as the document's edited copy, tells the page and closes.
 */

type Actions = Pick<EditorSession, 'open' | 'command' | 'style' | 'save' | 'cancel' | 'showGenerated' | 'showEdited' | 'answer' | 'focusSheet'>

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand'
const TOOL = `inline-flex h-8 shrink-0 items-center justify-center rounded-md text-xs font-medium transition ${FOCUS} disabled:cursor-not-allowed disabled:text-fg-faint disabled:hover:bg-transparent`
const TOOL_OFF = 'text-fg-muted hover:bg-fill-3 hover:text-fg'
const TOOL_ON = 'bg-brand-soft text-brand'

/** Said under the sheet while the caret is in a table (this version does not add or remove rows and columns). */
const TABLE_HINT = 'In a table you can change the text. Rows and columns stay as they are.'

/** "Ctrl+" or the Mac's command sign, for the buttons' hints. */
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'

/** One toolbar button. The caret stays on the sheet when it is clicked. */
function Tool({
  label,
  hint,
  pressed,
  disabled,
  wide = false,
  onRun,
  onDone,
  children,
}: {
  label: string
  /** The keyboard shortcut, shown on hover. */
  hint?: string
  /** Left out for buttons that are not on or off (undo, redo). */
  pressed?: boolean
  disabled: boolean
  /** A button with words on it. */
  wide?: boolean
  onRun: () => void
  onDone: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={hint ? `${label} (${hint})` : label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        onRun()
        // a mouse click hands the caret back to the sheet; a keyboard press stays on the button
        if (e.detail > 0) onDone()
      }}
      className={`${TOOL} ${wide ? 'px-2.5' : 'w-8'} ${pressed ? TOOL_ON : TOOL_OFF}`}
    >
      {children}
    </button>
  )
}

const Divider = () => <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-line" />

const MARKS: { command: Command; label: string; hint: string; icon: ReactNode; on: (s: EditorState) => boolean }[] = [
  { command: 'bold', label: 'Bold', hint: `${MOD}B`, icon: <Bold size={15} strokeWidth={2.4} />, on: (s) => s.format.bold },
  { command: 'italic', label: 'Italic', hint: `${MOD}I`, icon: <Italic size={15} />, on: (s) => s.format.italic },
  { command: 'underline', label: 'Underline', hint: `${MOD}U`, icon: <Underline size={15} />, on: (s) => s.format.underline },
]
const STYLES: { style: BlockStyle; label: string }[] = [
  { style: 'normal', label: 'Normal text' },
  { style: 'title', label: 'Title' },
  { style: 'h1', label: 'Heading 1' },
  { style: 'h2', label: 'Heading 2' },
]
const LISTS: { command: Command; label: string; icon: ReactNode; on: (s: EditorState) => boolean }[] = [
  { command: 'insertUnorderedList', label: 'Bulleted list', icon: <List size={16} />, on: (s) => s.format.bullets },
  { command: 'insertOrderedList', label: 'Numbered list', icon: <ListOrdered size={16} />, on: (s) => s.format.numbers },
]
const ALIGNS: { command: Command; label: string; icon: ReactNode; on: (s: EditorState) => boolean }[] = [
  { command: 'justifyLeft', label: 'Align left', icon: <AlignLeft size={16} />, on: (s) => s.format.align === 'left' },
  { command: 'justifyCenter', label: 'Align centre', icon: <AlignCenter size={16} />, on: (s) => s.format.align === 'center' },
  { command: 'justifyRight', label: 'Align right', icon: <AlignRight size={16} />, on: (s) => s.format.align === 'right' },
  { command: 'justifyFull', label: 'Justify', icon: <AlignJustify size={16} />, on: (s) => s.format.align === 'justify' },
]

/** The formatting buttons; pressed ones follow the caret. */
export function EditorToolbar({ state, on }: { state: EditorState; on: Actions }) {
  const off = state.phase !== 'ready' || state.saving || state.swapping
  const run = (command: Command) => () => on.command(command)
  return (
    <div className="scrollbar-themed shrink-0 overflow-x-auto border-b border-line bg-surface">
      <div role="toolbar" aria-label="Formatting" className="mx-auto flex w-max items-center gap-0.5 px-3 py-1.5">
        {MARKS.map((m) => (
          <Tool key={m.command} label={m.label} hint={m.hint} pressed={!off && m.on(state)} disabled={off} onRun={run(m.command)} onDone={on.focusSheet}>
            {m.icon}
          </Tool>
        ))}
        <Divider />
        {STYLES.map((s) => (
          <Tool key={s.style} label={s.label} pressed={!off && state.format.block === s.style} disabled={off} wide onRun={() => on.style(s.style)} onDone={on.focusSheet}>
            {s.label}
          </Tool>
        ))}
        <Divider />
        {LISTS.map((m) => (
          <Tool key={m.command} label={m.label} pressed={!off && m.on(state)} disabled={off} onRun={run(m.command)} onDone={on.focusSheet}>
            {m.icon}
          </Tool>
        ))}
        <Divider />
        {ALIGNS.map((m) => (
          <Tool key={m.command} label={m.label} pressed={!off && m.on(state)} disabled={off} onRun={run(m.command)} onDone={on.focusSheet}>
            {m.icon}
          </Tool>
        ))}
        <Divider />
        <Tool label="Undo" hint={`${MOD}Z`} disabled={off || !state.format.canUndo} onRun={run('undo')} onDone={on.focusSheet}>
          <Undo2 size={16} />
        </Tool>
        <Tool label="Redo" hint={`${MOD}Y`} disabled={off || !state.format.canRedo} onRun={run('redo')} onDone={on.focusSheet}>
          <Redo2 size={16} />
        </Tool>
      </div>
    </div>
  )
}

/** The sheet while its document is on the way: paper with grey lines where the text will be. */
function SheetSkeleton() {
  const line = (w: string, key: number) => <div key={key} className="h-2.5 animate-pulse rounded-sm bg-black/[0.07]" style={{ width: w }} />
  return (
    <div className="h-full overflow-hidden px-4 pt-7 sm:px-7" role="status" aria-busy="true" aria-label="Opening the document">
      <div className="mx-auto h-full w-full max-w-[794px] rounded-t-sm bg-white px-[9%] pt-[15%] shadow-[0_0_0_1px_rgb(0_0_0/0.07),0_18px_44px_-14px_rgb(0_0_0/0.38)]">
        <div className="h-4 w-2/5 animate-pulse rounded-sm bg-black/10" />
        <div className="mt-7 space-y-3.5">{['96%', '100%', '91%', '64%'].map(line)}</div>
        <div className="mt-8 space-y-3.5">{['100%', '94%', '98%', '88%', '42%'].map(line)}</div>
        <div className="mt-8 space-y-3.5">{['97%', '100%', '71%'].map(line)}</div>
      </div>
    </div>
  )
}

/** Why there is no sheet, and what to do about it. */
function Stopped({ state, on }: { state: EditorState; on: Actions }) {
  const readOnly = state.phase === 'readonly'
  const heading =
    state.phase === 'unavailable' ? 'Editing in the app is not available on this service yet' : readOnly ? 'This document cannot be edited' : 'The document did not open'
  const body = state.phase === 'unavailable' ? 'You can still change this document with Edit in Word.' : readOnly ? 'It goes into the bid pack as it is.' : state.message
  return (
    <div className="grid h-full place-items-center overflow-y-auto p-6">
      <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-elevated px-6 py-7 text-center shadow-xl">
        <div className={`mx-auto grid h-11 w-11 place-items-center rounded-full ${readOnly ? 'bg-fill-3 text-fg-muted' : 'bg-tone-warn-bg text-tone-warn-fg'}`}>
          {readOnly ? <Lock size={18} /> : <TriangleAlert size={18} />}
        </div>
        <h3 className="mt-4 text-base font-semibold text-fg">{heading}</h3>
        <p className="mt-1.5 text-sm text-fg-muted">{body}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {!readOnly && (
            <Button variant="primary" onClick={() => void on.open()}>
              <RotateCcw size={14} />
              Try again
            </Button>
          )}
          <Button onClick={on.cancel}>Close</Button>
        </div>
      </div>
    </div>
  )
}

/** Tab does not leave the editor for the page behind it: past the last control it comes round to the first. */
function focusEdge(from: HTMLElement, to: 'first' | 'last'): void {
  const all = from.closest('[role="dialog"]')?.querySelectorAll<HTMLElement>('button:not([disabled]), iframe')
  if (all && all.length > 0) all[to === 'first' ? 0 : all.length - 1].focus()
}

/** The editor as drawn from its state. `frameRef` and `onFrameLoad` connect the sheet's frame to the session. */
export function InPlaceEditorView({
  title,
  state,
  on,
  frameRef,
  onFrameLoad,
  rootRef,
}: {
  title: string
  state: EditorState
  on: Actions
  frameRef?: RefObject<HTMLIFrameElement | null>
  onFrameLoad?: () => void
  rootRef?: RefObject<HTMLDivElement | null>
}) {
  const titleId = useId()
  const ready = state.phase === 'ready' && state.doc !== null
  const unsaved = ready && hasUnsaved(state)
  const busy = state.saving || state.swapping
  const doc = state.doc
  const srcDoc = useMemo(() => (doc ? sheetDocument(doc.css, doc.html) : ''), [doc])
  const ask = state.asking ? ASK_TEXT[state.asking] : null

  const onKeyDown = (e: KeyboardEvent) => {
    if (isSaveKey(e)) {
      e.preventDefault()
      void on.save()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (state.asking) on.answer(false)
      else on.cancel()
    }
  }
  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="ti-root fixed inset-0 z-[70] flex flex-col bg-canvas text-fg outline-none"
    >
      <span tabIndex={0} aria-hidden="true" onFocus={(e) => focusEdge(e.currentTarget, 'last')} />
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-4 py-2.5 sm:px-5">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-fill-2 text-fg-muted">
          <FileText size={17} />
        </div>
        <div className="min-w-0 flex-1 basis-56">
          <h2 id={titleId} className="truncate text-[15px] font-semibold leading-snug text-fg" title={title}>
            {title}
          </h2>
          <p className="flex flex-wrap items-center gap-x-2.5 text-xs leading-relaxed text-fg-subtle" aria-live="polite">
            {(ready || state.phase === 'loading') && <span>{ready ? stateLine(state) : 'Opening the document…'}</span>}
            {unsaved && (
              <span className="inline-flex items-center gap-1.5 font-medium text-tone-warn-fg">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                Unsaved changes
              </span>
            )}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {ready && state.stored && !state.reverted && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={on.showGenerated}>
              <RotateCcw size={13} />
              Back to the generated version
            </Button>
          )}
          {ready && state.reverted && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={on.showEdited}>
              <RotateCcw size={13} />
              Back to my edited copy
            </Button>
          )}
          {ready ? (
            <>
              <Button size="sm" className="min-w-[4.5rem]" disabled={state.saving} onClick={on.cancel}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" className="min-w-[5.5rem]" disabled={!unsaved || busy} aria-keyshortcuts="Control+S Meta+S" title={`Save (${MOD}S)`} onClick={() => void on.save()}>
                {state.saving ? (
                  <>
                    <LoaderCircle size={13} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  'Save'
                )}
              </Button>
            </>
          ) : (
            <Button size="sm" className="min-w-[4.5rem]" onClick={on.cancel}>
              Close
            </Button>
          )}
        </div>
      </header>

      {ask && (
        <div role="alertdialog" aria-label={ask.question} className="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-tone-warn-bd bg-tone-warn-bg px-5 py-2.5">
          <p className="text-sm font-medium text-tone-warn-fg">{ask.question}</p>
          <div className="flex gap-2">
            <Button size="sm" autoFocus onClick={() => on.answer(false)}>
              {ask.no}
            </Button>
            <Button size="sm" variant="danger" onClick={() => on.answer(true)}>
              {ask.yes}
            </Button>
          </div>
        </div>
      )}
      {state.notice && !ask && (
        <div role="alert" className="flex shrink-0 items-start justify-center gap-2 border-b border-tone-danger-bd bg-tone-danger-bg px-5 py-2.5 text-sm text-tone-danger-fg">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" />
          <p>{state.notice}</p>
        </div>
      )}

      {(ready || state.phase === 'loading') && <EditorToolbar state={state} on={on} />}

      <div className="relative min-h-0 flex-1 bg-fill-3">
        {state.phase === 'loading' && <SheetSkeleton />}
        {ready && (
          <iframe
            key={state.sheet}
            ref={frameRef}
            title={`${title}: the text, ready to edit`}
            sandbox="allow-same-origin"
            srcDoc={srcDoc}
            onLoad={onFrameLoad}
            className={`absolute inset-0 block h-full w-full border-0 bg-transparent transition-opacity ${busy ? 'pointer-events-none opacity-60' : ''}`}
            style={{ colorScheme: 'light' }}
          />
        )}
        {ready && state.swapping && (
          <div role="status" className="absolute left-1/2 top-6 inline-flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-elevated px-3.5 py-1.5 text-xs font-medium text-fg-muted shadow-lg">
            <LoaderCircle size={13} className="animate-spin" />
            Loading…
          </div>
        )}
        {!ready && state.phase !== 'loading' && <Stopped state={state} on={on} />}
      </div>
      {ready && (
        <p role="status" className="shrink-0 truncate border-t border-line bg-surface px-4 py-1.5 text-center text-[11px] leading-4 text-fg-subtle sm:px-5">
          {state.format.inTable ? TABLE_HINT : 'Pasted text comes in as plain text.'}
        </p>
      )}
      <span tabIndex={0} aria-hidden="true" onFocus={(e) => focusEdge(e.currentTarget, 'first')} />
    </div>
  )
}

/**
 * Edits one document of the bid pack in the app. `itemKey` is the pack item's key, or
 * `cv:<personId>` for one team member's CV. After a save `onSaved` runs, then `onClose`.
 */
export function InPlaceEditor({ slug, itemKey, title, onClose, onSaved }: { slug: string; itemKey: string; title: string; onClose: () => void; onSaved: () => void }) {
  const session = useMemo(() => createEditorSession({ slug, itemKey, fetchHtml: fetchEditHtml, saveHtml: saveEditHtml, removeEdit: removeEditedCopy }), [slug, itemKey])
  const state = useSyncExternalStore(session.subscribe, session.get, session.get)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    session.setHandlers({ onSaved, onClose })
  }, [session, onSaved, onClose])

  useEffect(() => {
    void session.open()
    return () => session.dispose()
  }, [session])

  // the page behind stays still, and gets the focus back when the editor goes
  useEffect(() => {
    const before = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    rootRef.current?.focus()
    return () => {
      document.body.style.overflow = overflow
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  const unsaved = state.phase === 'ready' && hasUnsaved(state)
  useEffect(() => (unsaved ? warnBeforeUnload(window) : undefined), [unsaved])

  /** The sheet scaled to the frame's width. */
  const fit = useCallback(() => {
    const frame = frameRef.current
    // the frame's document can be between two pages when this runs
    const page = frame?.contentDocument?.documentElement
    if (frame && page) page.style.setProperty('--hv-zoom', String(sheetZoom(frame.clientWidth)))
  }, [])
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(fit)
    watch.observe(frame)
    return () => watch.disconnect()
  }, [fit, state.sheet, state.phase])

  const onFrameLoad = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    if (!doc) return
    fit()
    session.attach(doc)
  }, [fit, session])

  const view = <InPlaceEditorView title={title} state={state} on={session} frameRef={frameRef} onFrameLoad={onFrameLoad} rootRef={rootRef} />
  return typeof document === 'undefined' ? view : createPortal(view, document.body)
}
