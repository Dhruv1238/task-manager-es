import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, CircleCheck, ListChecks, LoaderCircle, Paperclip, PencilLine, Eye, UserRound } from 'lucide-react'
import { fetchChecklist } from '../api/client'
import type { ChecklistItem, ChecklistKind, SubmissionChecklist } from '../api/types'
import { useData } from '../data/useData'
import { ATTACH_HINT, type AttachNote } from './attach'
import { CHECKLIST_WAIT_MS, checklistGroups, KIND_META, leftLine, openChecklist, rowAction, rowTitle, runRowAction, type RowAction, type RowDoc, type StripActions } from './checklist'
import { useTenderExtras } from './feedback'

/**
 * Live mode, under the Documents tab's header: what is left before the bid can be submitted, as
 * one line. A chip per group with its count; clicking a chip opens just that group. Each row is a
 * single line with the one action that moves it forward (attach the file, edit the document, open
 * the CV, review the drafts); the long explanation sits behind "why".
 */

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
const ACTION = `inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`
const ACTION_STRONG = `${ACTION} border-brand-edge bg-brand-soft font-semibold text-brand hover:brightness-110`
const ACTION_PLAIN = `${ACTION} border-line bg-fill-2 text-fg-strong hover:bg-fill-4 hover:text-fg`

const ACTION_ICON: Record<RowAction['kind'], typeof Paperclip> = { attach: Paperclip, edit: PencilLine, review: Eye, show: Eye, cv: UserRound }

function StripRow({ row, action, note, on, whyOpen }: { row: ChecklistItem; action: RowAction | null; note?: AttachNote; on: StripActions; whyOpen: boolean }) {
  const [why, setWhy] = useState(whyOpen)
  const whyId = useId()
  const title = rowTitle(row)
  const sending = note?.kind === 'sending'
  const Icon = action ? ACTION_ICON[action.kind] : null
  return (
    <li data-strip-row={row.id} className="border-t border-line-subtle px-3 py-1.5 first:border-t-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg" title={title}>
          {title}
        </span>
        {row.detail && (
          <button
            type="button"
            onClick={() => setWhy((v) => !v)}
            aria-expanded={why}
            aria-controls={whyId}
            aria-label={`Why: ${title}`}
            className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-fg-subtle hover:text-fg ${FOCUS}`}
          >
            why
            <ChevronDown size={11} className={`transition ${why ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        )}
        {action && Icon && (
          <>
            {action.kind === 'attach' && !note && <span className="hidden shrink-0 text-[11px] text-fg-subtle sm:inline">{ATTACH_HINT}</span>}
            <button
              type="button"
              data-strip-action={action.kind}
              data-doc-key={'docKey' in action ? action.docKey : undefined}
              disabled={sending}
              aria-busy={sending || undefined}
              aria-label={`${action.label}: ${title}${action.kind === 'attach' ? ` (${ATTACH_HINT})` : ''}`}
              onClick={() => runRowAction(action, on)}
              className={action.kind === 'attach' || action.kind === 'review' ? ACTION_STRONG : ACTION_PLAIN}
            >
              {sending ? <LoaderCircle size={12} className="animate-spin" aria-hidden /> : <Icon size={12} aria-hidden />}
              {sending ? 'Sending…' : action.label}
            </button>
          </>
        )}
      </div>
      {note && note.kind !== 'sending' && (
        <p role={note.kind === 'error' ? 'alert' : 'status'} className={`mt-1 break-words text-[11px] ${note.kind === 'error' ? 'text-tone-danger-fg' : 'text-fg-muted'}`}>
          {note.text}
        </p>
      )}
      {row.detail && (
        <p id={whyId} hidden={!why} className="mt-1 text-[11px] leading-snug text-fg-subtle">
          {row.detail}
        </p>
      )}
    </li>
  )
}

/** The strip as it is drawn (no fetching): tests render it with a checklist in hand. */
export function SubmitStripView({
  checklist,
  docs,
  notes = {},
  on,
  loading = false,
  error = null,
  onRetry,
  openKind = null,
  whyOpen = false,
}: {
  checklist: SubmissionChecklist | null
  docs: ReadonlyMap<string, RowDoc>
  /** What is happening to a document's file, by document key. */
  notes?: Readonly<Record<string, AttachNote>>
  on: StripActions
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  /** The group that starts open (none by default). */
  openKind?: ChecklistKind | null
  /** Every "why" starts open (tests). */
  whyOpen?: boolean
}) {
  const [open, setOpen] = useState<ChecklistKind | null>(openKind)
  const bodyId = useId()
  const { groups, total } = useMemo(() => checklistGroups(checklist), [checklist])
  const shown = groups.find((g) => g.kind === open) ?? null

  if (!checklist) {
    return (
      <div data-submit-strip={error ? 'error' : 'loading'} className="mb-4 flex min-w-0 items-center gap-2 rounded-xl border border-line bg-card px-3.5 py-2 text-xs text-fg-subtle">
        {error ? (
          <>
            <span className="min-w-0 flex-1">Could not check what is left before submitting.</span>
            {onRetry && (
              <button type="button" onClick={onRetry} className={`shrink-0 rounded font-medium text-brand hover:underline ${FOCUS}`}>
                Try again
              </button>
            )}
          </>
        ) : (
          <>
            <LoaderCircle size={12} className="shrink-0 animate-spin" aria-hidden />
            <span role="status">Checking what is left before submitting…</span>
          </>
        )}
      </div>
    )
  }

  if (total === 0) {
    return (
      <div data-submit-strip="ready" className="mb-4 flex min-w-0 items-center gap-2 rounded-xl border border-tone-success-bd bg-tone-success-bg px-3.5 py-2 text-xs">
        <CircleCheck size={14} className="shrink-0 text-success-dot" aria-hidden />
        <span className="font-semibold text-tone-success-fg">Ready to submit</span>
        <span className="min-w-0 truncate text-fg-muted">Nothing is left to do by hand.</span>
      </div>
    )
  }

  return (
    <section data-submit-strip="open" aria-label="Before you submit" aria-busy={loading || undefined} className="mb-4 min-w-0 rounded-xl border border-line bg-card">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-fg">
          <ListChecks size={14} className="shrink-0 text-warn-dot" aria-hidden />
          {leftLine(total)}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {groups.map((g) => {
            const meta = KIND_META[g.kind]
            const on_ = open === g.kind
            return (
              <button
                key={g.kind}
                type="button"
                data-strip-group={g.kind}
                aria-expanded={on_}
                aria-controls={bodyId}
                onClick={() => setOpen(on_ ? null : g.kind)}
                className={`inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition ${FOCUS} ${
                  on_ ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-fill-1 text-fg-muted hover:bg-fill-3 hover:text-fg'
                }`}
              >
                <span className="truncate">{meta.label}</span>
                <span className="font-mono text-[10.5px] font-semibold text-fg">{g.rows.length}</span>
              </button>
            )
          })}
        </div>
      </div>
      <div id={bodyId} hidden={!shown}>
        {shown && (
          // keyed, so each group's rows start with their "why" closed
          <ul key={shown.kind} data-strip-open={shown.kind} aria-label={KIND_META[shown.kind].label} className="scrollbar-themed max-h-[19rem] overflow-y-auto border-t border-line-subtle">
            {shown.rows.map((row) => {
              const action = rowAction(row, docs)
              return <StripRow key={row.id} row={row} action={action} note={action && 'docKey' in action ? notes[action.docKey] : undefined} on={on} whyOpen={whyOpen} />
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Reads the checklist from the service: at once on the first read; after a pack edit (`version`
 * changes), once edits pause, with a superseded check dropped.
 */
function useChecklist(slug: string, version: string) {
  const { patchExtras } = useData()
  const { checklist } = useTenderExtras(slug)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [nonce, setNonce] = useState(0)
  const firstRead = useRef(true)
  useEffect(() => {
    let cancelled = false
    const ctl = new AbortController()
    const read = async () => {
      setLoading(true)
      try {
        const res: SubmissionChecklist = await fetchChecklist(slug, { signal: ctl.signal })
        if (cancelled) return
        patchExtras(slug, (x) => ({ ...x, checklist: res }))
        setError(null)
      } catch (e) {
        if (!cancelled) setError(errText(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    // (marked read only once it starts, so a mount the cleanup undoes, as StrictMode does, keeps the quick first read)
    const timer = setTimeout(
      () => {
        firstRead.current = false
        void read()
      },
      firstRead.current ? 0 : CHECKLIST_WAIT_MS,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
      ctl.abort()
    }
  }, [slug, version, nonce, patchExtras])
  return { checklist, error, loading, retry: () => setNonce((n) => n + 1) }
}

/** The strip of one tender. `version` changes whenever the pack does; `stored` holds the documents whose file the service has. */
export function SubmitStrip({
  slug,
  version,
  docs,
  stored,
  notes,
  on,
}: {
  slug: string
  version: string
  docs: ReadonlyMap<string, RowDoc>
  stored: ReadonlySet<string>
  notes?: Readonly<Record<string, AttachNote>>
  on: StripActions
}) {
  const { checklist, error, loading, retry } = useChecklist(slug, version)
  const open = useMemo(() => openChecklist(checklist, stored), [checklist, stored])
  return <SubmitStripView checklist={open} docs={docs} notes={notes} on={on} loading={loading} error={error} onRetry={retry} />
}
