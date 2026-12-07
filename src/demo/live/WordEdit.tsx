import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, FileText, LoaderCircle, PencilLine, Trash2, Upload } from 'lucide-react'
import { Button, Pill } from '../ui/primitives'
import { EDIT_HERE_READY } from './EditHere'
import { editedLine, WORD_ACCEPT, WORD_HINT, type PackEditsApi } from './packEdits'

/**
 * Live mode: the controls that change one document of the bid pack.
 *
 * `header` (a document's preview header): "Edit" as a split button. The main half opens the in-app
 * editor ("Edit here"); the arrow lists every way: Edit here, Edit in Word (downloads the document
 * as a Word file) and Upload edited copy (a .docx picker). Once the team's own copy is stored:
 * "Replace" and "Remove edit" (asked twice: the generated version comes back). The tag that says
 * so, "Edited · file · date", is `EditedTag`, placed with the document's other tags.
 *
 * `row` (a person's card in the Team panel): the tag, then "Edit in Word", "Upload edited copy" /
 * "Replace" and "Remove edit" side by side.
 *
 * Renders nothing for a key the service did not list as editable, so static mode and an older
 * service show no trace of it.
 */

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
/** The compact buttons of a list row: big enough to hit, quiet enough to repeat down a list. */
export const ROW_BUTTON = `inline-flex h-7 max-w-full items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`
export const ROW_BUTTON_STRONG = `${ROW_BUTTON} border-brand-edge bg-brand-soft font-semibold text-brand hover:brightness-110`
export const ROW_BUTTON_PLAIN = `${ROW_BUTTON} border-line bg-fill-2 text-fg-strong hover:bg-fill-4 hover:text-fg`
export const ROW_BUTTON_QUIET = `${ROW_BUTTON} border-transparent text-fg-subtle hover:bg-tone-danger-bg hover:text-tone-danger-fg`

/** "Edited · file · date": the team's own copy of this document is what prints. Nothing without one. */
export function EditedTag({ api, itemKey, short = false, className = '' }: { api: PackEditsApi; itemKey: string; short?: boolean; className?: string }) {
  const edit = api.editable(itemKey) ? api.edit(itemKey) : null
  if (!edit) return null
  const line = editedLine(edit)
  return (
    <Pill tone="info" size="xs" title={`${line}. Your copy prints in the bid pack in place of the generated version, until you remove it.`} className={`max-w-full ${className}`}>
      <FileText size={10} className="shrink-0" aria-hidden />
      {short ? line.split(' · ')[0] : line}
    </Pill>
  )
}

export function WordEditControls({
  api,
  itemKey,
  title,
  layout,
  emphasis = false,
  confirmOpen = false,
  menuOpen = false,
  variant = 'primary',
  onEditHere,
  hereReady = EDIT_HERE_READY,
  children,
}: {
  api: PackEditsApi
  /** The pack item's key, or `cv:<personId>`. */
  itemKey: string
  /** What the document is called, for the labels a screen reader hears. */
  title: string
  layout: 'header' | 'row'
  /** A draft: the main case, so "Edit in Word" stands out in a row. */
  emphasis?: boolean
  /** The "Remove edit" question starts open (tests). */
  confirmOpen?: boolean
  /** `header` only: the list of ways to edit starts open (from "Edit" elsewhere on the page, and tests). */
  menuOpen?: boolean
  /** `header` only: how the "Edit" button is drawn (secondary when another button is the step to take). */
  variant?: 'primary' | 'secondary'
  /** Opens the in-app editor for this document. */
  onEditHere?: () => void
  /** The in-app editor is part of this build (tests). */
  hereReady?: boolean
  /** `header` only: more buttons after these. */
  children?: ReactNode
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const [confirming, setConfirming] = useState(confirmOpen)
  const [menu, setMenu] = useState(menuOpen)
  // the list closes on a click elsewhere and on Escape (focus goes back to its arrow)
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.querySelector('[data-edit-split]')?.contains(e.target as Node)) setMenu(false)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenu(false)
      rootRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])
  if (!api.editable(itemKey)) return null

  const edit = api.edit(itemKey)
  const busy = api.busy(itemKey)
  const error = api.error(itemKey)
  const header = layout === 'header'
  const pick = () => inputRef.current?.click()
  const closeConfirm = () => {
    setConfirming(false)
    rootRef.current?.querySelector<HTMLButtonElement>('[data-remove-edit]')?.focus()
  }
  const onConfirmKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    closeConfirm()
  }

  const download = (
    <a
      href={api.docxUrl(itemKey)}
      download
      data-word-download
      title={edit ? 'Downloads your uploaded Word copy, to change it again' : 'Downloads this document as a Word file'}
      aria-label={`Edit ${title} in Word (downloads a Word file)`}
      className={edit || !emphasis || (onEditHere && hereReady) ? ROW_BUTTON_PLAIN : ROW_BUTTON_STRONG}
    >
      <FileText size={12} aria-hidden />
      Edit in Word
    </a>
  )
  const uploadLabel = busy === 'upload' ? 'Uploading…' : edit ? 'Replace' : 'Upload edited copy'
  const uploadIcon = busy === 'upload' ? <LoaderCircle size={header ? 13 : 12} className="animate-spin" aria-hidden /> : <Upload size={header ? 13 : 12} aria-hidden />
  const uploadAria = edit ? `Replace the edited copy of ${title} with a Word file` : `Upload the edited Word copy of ${title}`
  const removeLabel = busy === 'remove' ? 'Removing…' : 'Remove edit'

  const input = (
    <input
      ref={inputRef}
      type="file"
      accept={WORD_ACCEPT}
      className="hidden"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (f) void api.upload(itemKey, f)
      }}
    />
  )
  const confirm = confirming && edit && (
    <div
      role="group"
      aria-label={`Remove the edited copy of ${title}`}
      onKeyDown={onConfirmKey}
      className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-tone-warn-bd bg-tone-warn-bg px-2.5 py-2 text-xs text-tone-warn-fg"
    >
      <span className="min-w-0 flex-1 basis-48">Remove your edited copy? The generated version comes back in the bid pack.</span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Button
          size="sm"
          variant="danger"
          disabled={busy !== null}
          onClick={() => {
            setConfirming(false)
            void api.remove(itemKey)
          }}
        >
          Remove edit
        </Button>
        <Button size="sm" variant="secondary" autoFocus onClick={closeConfirm}>
          Keep it
        </Button>
      </span>
    </div>
  )
  const failure = error && (
    <p role="alert" className="mt-2 flex items-start gap-2 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-2.5 py-1.5 text-xs text-tone-danger-fg">
      <span className="min-w-0 flex-1 break-words">{error}</span>
      <button type="button" onClick={() => api.dismissError(itemKey)} className={`shrink-0 rounded font-medium underline-offset-2 hover:underline ${FOCUS}`}>
        Dismiss
      </button>
    </p>
  )
  const tag = edit && (
    <Pill tone="info" size="xs" title={editedLine(edit)} className={header ? 'max-w-full sm:max-w-md' : 'max-w-full'}>
      <FileText size={10} className="shrink-0" aria-hidden />
      {editedLine(edit)}
    </Pill>
  )

  if (header) {
    const canHere = hereReady && Boolean(onEditHere)
    const uploading = busy === 'upload'
    const editHere = () => {
      setMenu(false)
      onEditHere?.()
    }
    const ITEM = `flex w-full items-start gap-2.5 px-3 py-2 text-left transition hover:bg-fill-2 focus:bg-fill-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-transparent`
    const itemText = (label: string, hint: string) => (
      <span className="min-w-0">
        <span className="block text-xs font-medium text-fg">{label}</span>
        <span className="block text-[11px] leading-snug text-fg-subtle">{hint}</span>
      </span>
    )
    const SPLIT = variant === 'primary' ? 'bg-brand-gradient text-white shadow-lg shadow-purple-900/25 hover-brand-gradient' : 'border border-line bg-fill-2 text-fg-strong hover:bg-fill-4 hover:text-fg'
    return (
      <div ref={rootRef} data-word-edit={edit ? 'edited' : 'ready'} className="contents">
        {input}
        <span data-edit-split className="relative inline-flex">
          <button
            type="button"
            data-edit-main
            disabled={busy !== null}
            aria-busy={uploading || undefined}
            aria-label={canHere ? `Edit ${title} here` : `Edit ${title}`}
            title={canHere ? 'Change the wording right here' : 'Choose how to edit this document'}
            onClick={canHere ? editHere : () => setMenu((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-l-lg px-3 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS} ${SPLIT}`}
          >
            {uploading ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <PencilLine size={13} aria-hidden />}
            {uploading ? 'Uploading…' : 'Edit'}
          </button>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu}
            aria-controls={menuId}
            aria-label={`Ways to edit ${title}`}
            disabled={busy !== null}
            onClick={() => setMenu((v) => !v)}
            className={`inline-flex h-8 items-center rounded-r-lg border-l border-white/25 px-1.5 transition disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS} ${SPLIT}`}
          >
            <ChevronDown size={13} className={`transition ${menu ? 'rotate-180' : ''}`} aria-hidden />
          </button>
          {menu && (
            <div id={menuId} role="menu" aria-label={`Ways to edit ${title}`} className="absolute left-0 top-9 z-30 w-64 max-w-[80vw] overflow-hidden rounded-xl border border-line bg-elevated shadow-xl">
              {/* TODO(edit-here): the button turns on by itself once live/InPlaceEditor.tsx is in the tree (see EditHere.tsx). */}
              <button type="button" role="menuitem" data-edit-here disabled={!canHere} title={canHere ? undefined : 'Coming next'} onClick={editHere} className={ITEM}>
                <PencilLine size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                {itemText('Edit here', canHere ? 'Change the wording on this page.' : 'Coming next.')}
              </button>
              <a role="menuitem" href={api.docxUrl(itemKey)} download data-word-download onClick={() => setMenu(false)} className={`${ITEM} border-t border-line-subtle`}>
                <FileText size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                {itemText('Edit in Word', edit ? 'Downloads your edited copy as a Word file.' : 'Downloads this document as a Word file.')}
              </a>
              <button
                type="button"
                role="menuitem"
                data-word-upload
                onClick={() => {
                  setMenu(false)
                  pick()
                }}
                className={`${ITEM} border-t border-line-subtle`}
              >
                <Upload size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden />
                {itemText(edit ? 'Replace with a Word file' : 'Upload edited copy', `${WORD_HINT}.`)}
              </button>
            </div>
          )}
        </span>
        {edit && (
          <>
            <Button size="sm" variant="secondary" disabled={busy !== null} aria-busy={uploading || undefined} aria-label={uploadAria} onClick={pick} title={WORD_HINT}>
              {uploadIcon}
              {uploadLabel}
            </Button>
            <Button data-remove-edit size="sm" variant="ghost" disabled={busy !== null} aria-busy={busy === 'remove' || undefined} aria-expanded={confirming} onClick={() => setConfirming(true)}>
              {busy === 'remove' ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <Trash2 size={13} aria-hidden />}
              {removeLabel}
            </Button>
          </>
        )}
        {children}
        {confirm && <div className="w-full">{confirm}</div>}
        {failure && <div className="w-full">{failure}</div>}
      </div>
    )
  }

  return (
    <div ref={rootRef} data-word-edit={edit ? 'edited' : 'ready'} className="mt-1.5 min-w-0">
      {input}
      {tag}
      <div className={`flex flex-wrap items-center gap-1.5 ${edit ? 'mt-1.5' : ''}`}>
        {onEditHere && hereReady && (
          <button type="button" data-edit-here aria-label={`Edit ${title} here`} disabled={busy !== null} onClick={onEditHere} className={ROW_BUTTON_STRONG}>
            <PencilLine size={12} aria-hidden />
            Edit here
          </button>
        )}
        {download}
        <button type="button" disabled={busy !== null} aria-busy={busy === 'upload'} aria-label={uploadAria} onClick={pick} title={WORD_HINT} className={ROW_BUTTON_PLAIN}>
          {uploadIcon}
          {uploadLabel}
        </button>
        {edit && (
          <button
            data-remove-edit
            type="button"
            disabled={busy !== null}
            aria-busy={busy === 'remove'}
            aria-expanded={confirming}
            aria-label={`Remove the edited copy of ${title}`}
            onClick={() => setConfirming(true)}
            className={ROW_BUTTON_QUIET}
          >
            {busy === 'remove' && <LoaderCircle size={12} className="animate-spin" aria-hidden />}
            {removeLabel}
          </button>
        )}
      </div>
      {confirm}
      {failure}
    </div>
  )
}
