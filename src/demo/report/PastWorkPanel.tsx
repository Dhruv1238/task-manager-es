import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Archive,
  ArrowLeftRight,
  BadgeCheck,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ServerCrash,
  TriangleAlert,
  Unplug,
  WifiOff,
  X,
} from 'lucide-react'
import { fetchJobFacets, fetchPastWork, savePastWorkChoice } from '../api/client'
import type { JobFacets, PastWorkChoiceInput, PastWorkCriterion, ProofPick, ProofSpec, ProofValueScope } from '../api/types'
import { useData } from '../data/useData'
import { fmtCount, safeHref } from '../lib/archive'
import {
  CLIENT_TYPES,
  FAMILIES,
  GOVT_CLIENT_TYPES,
  INITIAL_PAST_WORK,
  MEETS_HINT,
  MEETS_LABEL,
  SOURCE_LABEL,
  addFamily,
  addHint,
  blockMemory,
  blockSummary,
  certificateKindLabel,
  clientName,
  clientTypeLabel,
  commitChoice,
  describeFailure,
  embeddedProof,
  evidenceLabel,
  failureOf,
  familyLabel,
  fmtRupees,
  fyStart,
  isBlockOpen,
  jobDateLabel,
  minValueInRange,
  neededLine,
  normalizeJobFacets,
  normalizePastWork,
  orderLinkLabel,
  orderNoLabel,
  parseInrInput,
  pastWorkOutage,
  pastWorkReducer,
  pastWorkSummary,
  pinBody,
  reloadOnDismiss,
  removeBody,
  removeFamily,
  resetSpecBody,
  restoreBody,
  sameSpec,
  saveOutcomeUnknown,
  setClientTypes,
  setMinValue,
  setNeedsCertificate,
  setSince,
  specBody,
  specChips,
  splitCriteria,
  splitWarnings,
  swapBody,
  valueCaption,
  type BlockChoices,
  type PastWorkFailure,
  type PastWorkOutageKind,
  type PastWorkState,
} from '../lib/pastWork'
import { fmtDate } from '../lib/format'
import { packWorkFromCriteria, packWorkSignature, pastWorkPicks } from '../lib/packWork'
import { packFileStore, usePackFile } from '../live/packFileState'
import { Button, Clamp, ClauseChip, Pill } from '../ui/primitives'

/**
 * Live mode, on the Documents tab above the bid pack: for each experience
 * requirement of the tender, the past jobs HIVE picked as proof, with the
 * filter it used (editable), what was done, where the order and certificate
 * are, and alternatives to add or swap in. Every change is a PUT that answers
 * the recomputed requirement, which replaces the block. Each requirement block
 * opens and closes, with its "2 of 3 needed · 1 short" line in sight either
 * way; with more than four, only the ones short of proof start open. Logic is
 * in lib/pastWork.ts; money text comes from the service as printed.
 *
 * The picked jobs go into the bid pack (lib/packWork.ts works out which): the
 * panel says how many, publishes each answer for the Documents tab, and after a
 * change offers "Update the file" when a bid pack file was already made.
 */

const LABEL = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
const FIELD =
  'w-full rounded-lg border border-line bg-fill-1 px-3 py-2 text-sm text-fg focus:border-brand-edge focus:outline-none disabled:cursor-not-allowed disabled:text-fg-faint'
/** Controls stay focusable while a save runs (aria-disabled), so keyboard focus is not dropped. */
const WAIT = 'aria-disabled:cursor-wait aria-disabled:opacity-60'
const CHIP = `inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${FOCUS} ${WAIT}`

const OUTAGE_ICON: Record<PastWorkOutageKind, ReactNode> = {
  'not-loaded': <Archive size={16} />,
  'not-configured': <Unplug size={16} />,
  unreachable: <WifiOff size={16} />,
  guard: <Lock size={16} />,
  unsupported: <Archive size={16} />,
}

type Option = { id: string; label: string; jobs: number | null }

export function PastWorkPanel({ tenderId }: { tenderId: string }) {
  const { getSummary } = useData()
  const reportVersion = getSummary(tenderId)?.reportVersion ?? null
  const [state, dispatch] = useReducer(pastWorkReducer, INITIAL_PAST_WORK)
  const [nonce, setNonce] = useState(0)
  const loadKey = `${tenderId}#${reportVersion ?? ''}#${nonce}`

  useEffect(() => {
    let current = true
    fetchPastWork(tenderId).then(
      (raw) => {
        if (current) dispatch({ type: 'loaded', key: loadKey, criteria: normalizePastWork(raw).criteria })
      },
      (e) => {
        if (current) dispatch({ type: 'load-failed', key: loadKey, failure: failureOf(e) })
      },
    )
    return () => {
      current = false
    }
  }, [tenderId, loadKey])

  // The filter options (labels and job counts); built-in labels stand in when they do not load.
  const hasCriteria = (state.criteria?.length ?? 0) > 0
  const [facets, setFacets] = useState<JobFacets | null>(null)
  useEffect(() => {
    if (!hasCriteria || facets) return
    let current = true
    fetchJobFacets().then(
      (raw) => {
        if (current) setFacets(normalizeJobFacets(raw))
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [hasCriteria, facets])

  const save = useCallback(
    (key: string, body: PastWorkChoiceInput) => void commitChoice((b) => savePastWorkChoice(tenderId, key, b), key, body, dispatch),
    [tenderId],
  )

  // The jobs that go into the bid pack: published for the Documents tab; a different set later
  // (Add, Remove, Swap, a filter edit, a reload) means a made file no longer matches.
  const selection = useMemo(() => packWorkFromCriteria(state.criteria), [state.criteria])
  useEffect(() => {
    pastWorkPicks.set(tenderId, state.criteria)
    if (state.criteria) packFileStore.note(tenderId, 'picks', packWorkSignature(selection))
  }, [tenderId, state.criteria, selection])
  const file = usePackFile(tenderId)
  // A save with no readable answer may or may not be stored: dismissing it re-reads what is saved.
  const dismiss = (key: string) => {
    if (reloadOnDismiss(state, key)) setNonce((n) => n + 1)
    dispatch({ type: 'dismiss', key })
  }

  // Which blocks the reviewer opened or closed: kept for the page's life, per tender and criterion key.
  const readBlocks = useCallback(() => blockMemory.choices(tenderId), [tenderId])
  const openBlocks = useSyncExternalStore(blockMemory.subscribe, readBlocks, readBlocks)
  const setBlocks = useCallback((changes: Record<string, boolean>) => blockMemory.set(tenderId, changes), [tenderId])

  return (
    <PastWorkView
      state={state}
      loading={state.answeredKey !== loadKey}
      facets={facets}
      openBlocks={openBlocks}
      onBlocks={setBlocks}
      onRetry={() => setNonce((n) => n + 1)}
      onSave={save}
      onDismiss={dismiss}
      pack={{
        jobs: selection.jobs.length,
        leftOut: selection.leftOut.length,
        // what the made file holds, once it matches the pack (a file from before the house pack has no section to count)
        inFile: file.pdf?.copy && !file.stale ? (file.pdf.pastWork?.jobs ?? 0) : null,
        hasFile: Boolean(file.pdf),
        stale: file.stale,
        busy: file.busy,
        onUpdate: () => void file.regenerate(),
      }}
    />
  )
}

/** What the panel says about the bid pack: how many picked jobs go in, and whether the made file is behind. */
export interface PastWorkPackLine {
  /** Picked jobs the bid pack encloses. */
  jobs: number
  /** Picked jobs left out (no stored work order). */
  leftOut: number
  /** Jobs the made file encloses, when it matches the pack; null otherwise (no file, changed since, or an older file). */
  inFile?: number | null
  hasFile: boolean
  stale: boolean
  busy: boolean
  onUpdate: () => void
}

const jobsText = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`

function PackLine({ pack }: { pack: PastWorkPackLine }) {
  return (
    <div data-past-work-pack className="mx-3.5 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line-subtle bg-fill-1 px-3 py-2 text-xs">
      <BookOpenCheck size={14} className="shrink-0 text-fg-subtle" aria-hidden />
      <p className="min-w-0 flex-1 basis-64 text-fg-muted">
        Picked jobs go into the bid pack with their work orders and completion certificates
        {pack.inFile != null && pack.inFile !== pack.jobs ? (
          <>
            {' · '}
            <span className="font-medium text-fg">
              {pack.inFile} of {jobsText(pack.jobs)} in the file
            </span>
            {pack.inFile < pack.jobs && <span className="text-fg-subtle"> (the file's notes say why)</span>}
          </>
        ) : pack.jobs > 0 ? (
          <>
            {' · '}
            <span className="font-medium text-fg">{jobsText(pack.jobs)} in</span>
          </>
        ) : (
          <> · none in yet</>
        )}
        {pack.leftOut > 0 && (
          <span className="text-fg-subtle">
            {' · '}
            {pack.leftOut === 1 ? '1 picked job stays out: its work order is not stored' : `${pack.leftOut} picked jobs stay out: their work orders are not stored`}
          </span>
        )}
      </p>
      {pack.hasFile && pack.stale && (
        <span role="status" className="flex flex-wrap items-center gap-2">
          <span className="text-tone-warn-fg">The bid pack changed since its file was made.</span>
          <Button size="sm" variant="primary" disabled={pack.busy} aria-busy={pack.busy} onClick={pack.onUpdate}>
            {pack.busy ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {pack.busy ? 'Updating…' : 'Update the file'}
          </Button>
        </span>
      )}
    </div>
  )
}

/** The panel for a given state; exported for the render test. */
export function PastWorkView({
  state,
  loading,
  facets,
  openBlocks,
  onBlocks,
  onRetry,
  onSave,
  onDismiss,
  pack,
}: {
  state: PastWorkState
  loading: boolean
  facets: JobFacets | null
  /** The reviewer's open / closed choices by criterion key; a block without one follows its default. */
  openBlocks: BlockChoices
  onBlocks: (changes: Record<string, boolean>) => void
  onRetry: () => void
  onSave: (key: string, body: PastWorkChoiceInput) => void
  onDismiss: (key: string) => void
  /** Live: the bid pack line (how many picked jobs go in, Update the file); absent, no line. */
  pack?: PastWorkPackLine
}) {
  const [open, setOpen] = useState(true)
  const bodyId = useId()
  const { criteria, loadError } = state
  const outage = loadError ? pastWorkOutage(loadError.status, loadError.message) : null
  const { requirements, context } = splitCriteria(criteria ?? [])
  const allBlocks = (to: boolean) => onBlocks(Object.fromEntries(requirements.map((c) => [c.key, to])))

  // Labels: the service's own (facets, then each pick's service), else the built-in table.
  const labels = useMemo(() => {
    const m = new Map<string, string>()
    facets?.families.forEach((f) => m.set(f.id, f.label))
    criteria?.forEach((c) =>
      [...c.picks, ...c.alternatives].forEach((p) => {
        if (p.service && !m.has(p.service.family)) m.set(p.service.family, p.service.label)
      }),
    )
    return m
  }, [facets, criteria])
  const familyOptions: Option[] = facets?.families.length
    ? facets.families
    : FAMILIES.map((id) => ({ id, label: familyLabel(id, labels), jobs: null }))
  const clientOptions: Option[] = facets?.clientTypes.filter((t) => t.id !== 'unknown').length
    ? facets.clientTypes.filter((t) => t.id !== 'unknown')
    : CLIENT_TYPES.map((id) => ({ id, label: clientTypeLabel(id), jobs: null }))

  const hint = criteria
    ? pastWorkSummary(criteria)
    : outage
      ? outage.title
      : loadError
        ? 'did not load'
        : 'finding past work…'

  return (
    <section data-past-work className="mb-4 min-w-0 rounded-xl border border-line bg-card" aria-label="Past work">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className={`flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left ${FOCUS}`}
      >
        <span className="text-sm font-semibold text-fg">Past work</span>
        <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{hint}</span>
        {loading && criteria && <LoaderCircle size={13} className="shrink-0 animate-spin text-fg-subtle" aria-hidden />}
        <ChevronDown size={14} className={`ml-auto shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line-subtle pb-1">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5 px-3.5 pt-3">
          <p className="min-w-0 flex-1 basis-72 text-xs text-fg-subtle">
            Proof of similar work for each experience requirement, picked from the company's work orders. Add, remove or swap jobs; your
            choices are saved for this tender.
          </p>
          {requirements.length > 1 && (
            <div role="group" aria-label="All requirements" className="flex shrink-0 items-center gap-1.5 text-xs">
              <button type="button" onClick={() => allBlocks(true)} className={`rounded font-medium text-brand hover:underline ${FOCUS}`}>
                Open all
              </button>
              <span aria-hidden className="text-fg-faint">
                ·
              </span>
              <button type="button" onClick={() => allBlocks(false)} className={`rounded font-medium text-brand hover:underline ${FOCUS}`}>
                Close all
              </button>
            </div>
          )}
        </div>
        {pack && criteria && requirements.length > 0 && <PackLine pack={pack} />}
        {loadError &&
          (outage ? (
            <QuietNotice
              icon={OUTAGE_ICON[outage.kind]}
              title={outage.title}
              body={outage.body}
              detail={outage.kind === 'not-loaded' || outage.kind === 'unsupported' ? null : outage.detail}
              checking={loading}
              onRetry={onRetry}
            />
          ) : (
            <div className="px-3.5 pt-3">
              <InlineError failure={loadError} action="load" retrying={loading} onRetry={onRetry} />
            </div>
          ))}
        {criteria === null ? (
          !loadError && <Loading />
        ) : requirements.length === 0 ? (
          <p className="px-3.5 py-4 text-sm text-fg-subtle">
            This tender's report has no experience requirement that asks for past work, so there is nothing to prove.
          </p>
        ) : (
          <div className={`mt-1 transition-opacity ${loading ? 'opacity-70' : ''}`}>
            {requirements.map((c, i) => (
              <CriterionBlock
                key={c.key}
                criterion={c}
                index={i}
                total={requirements.length}
                open={isBlockOpen(openBlocks, state.defaultOpen, c, requirements.length)}
                onOpen={(to) => onBlocks({ [c.key]: to })}
                saving={c.key in state.saving}
                saved={Boolean(state.saved[c.key])}
                saveError={state.saveErrors[c.key]}
                labelOf={(id) => familyLabel(id, labels)}
                familyOptions={familyOptions}
                clientOptions={clientOptions}
                onSave={(body) => onSave(c.key, body)}
                onDismiss={() => onDismiss(c.key)}
              />
            ))}
          </div>
        )}
        {context.length > 0 && <ContextNotes criteria={context} />}
      </div>
    </section>
  )
}

/** Experience wording that asks for no particular job (definitions, "not specified", document lists): text only, collapsed. */
function ContextNotes({ criteria }: { criteria: PastWorkCriterion[] }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <div data-past-work-context className="border-t border-line-subtle px-3.5 py-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={listId}
        className={`inline-flex items-center gap-1 rounded text-xs text-fg-subtle hover:text-fg ${FOCUS}`}
      >
        Other experience notes ({criteria.length})
        <ChevronDown size={12} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <div id={listId} hidden={!open} className="mt-2">
        <p className="text-[11px] text-fg-faint">From the tender's experience wording; none of these asks for a particular past job, so nothing is picked for them.</p>
        <ul className="mt-1.5 space-y-1.5">
          {criteria.map((c) => (
            <li key={c.key} className="min-w-0 break-words text-xs leading-snug text-fg-muted">
              {c.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// ── States ─────────────────────────────────────────────────────────────────

function Loading() {
  return (
    <div aria-busy="true" className="space-y-5 px-3.5 py-4">
      <span className="sr-only" role="status">
        Finding past work for this tender…
      </span>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-2">
          <div className="ti-shimmer h-4 w-2/3 rounded" />
          <div className="ti-shimmer h-3 w-1/2 rounded" />
          <div className="ti-shimmer h-24 rounded-lg" />
        </div>
      ))}
    </div>
  )
}

/** Past work cannot be shown at all (not loaded, no archive, out of reach): a calm note with a re-check. The Team panel shares it. */
export function QuietNotice({
  icon,
  title,
  body,
  detail,
  checking,
  onRetry,
}: {
  icon: ReactNode
  title: string
  body: string
  detail: string | null
  checking: boolean
  onRetry: () => void
}) {
  return (
    <div className="mx-3.5 my-3 flex flex-wrap items-start gap-3 rounded-lg border border-line-subtle bg-fill-1 px-3.5 py-3" role="status">
      <span className="mt-0.5 shrink-0 text-fg-subtle">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">{title}</div>
        <p className="mt-0.5 text-xs text-fg-muted">{body}</p>
        {detail && <p className="mt-1 font-mono text-[11px] text-fg-faint">HIVE said: {detail}</p>}
      </div>
      <Button size="sm" variant="ghost" onClick={onRetry} disabled={checking}>
        {checking ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
        {checking ? 'Checking…' : 'Check again'}
      </Button>
    </div>
  )
}

/** A failed load or save: what happened and a retry. A busy or slow archive reads amber, anything else red. */
function InlineError({
  failure,
  action,
  retrying = false,
  onRetry,
  onDismiss,
}: {
  failure: PastWorkFailure
  action: 'load' | 'save'
  retrying?: boolean
  onRetry: () => void
  onDismiss?: () => void
}) {
  const text = describeFailure(failure, action)
  const slow = text.transient
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-start gap-3 rounded-lg border bg-card px-3.5 py-3 ${slow ? 'border-tone-warn-bd' : 'border-tone-danger-bd'}`}
    >
      <span className={`mt-0.5 shrink-0 ${slow ? 'text-warn-dot' : 'text-danger-dot'}`}>
        <ServerCrash size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">{text.title}</div>
        <div className="mt-0.5 text-xs text-fg-muted">{text.body}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" onClick={onRetry} disabled={retrying}>
          {retrying ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          Retry
        </Button>
        {onDismiss && (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            {action === 'save' && saveOutcomeUnknown(failure) ? 'Reload' : 'Dismiss'}
          </Button>
        )}
      </div>
    </div>
  )
}

// ── One requirement ────────────────────────────────────────────────────────

type Editor = 'min-value' | 'since' | 'clients'

function CriterionBlock({
  criterion: c,
  index,
  total,
  open,
  onOpen,
  saving,
  saved,
  saveError,
  labelOf,
  familyOptions,
  clientOptions,
  onSave,
  onDismiss,
}: {
  criterion: PastWorkCriterion
  index: number
  total: number
  open: boolean
  onOpen: (open: boolean) => void
  saving: boolean
  saved: boolean
  saveError?: { failure: PastWorkFailure; body: PastWorkChoiceInput }
  labelOf: (family: string) => string
  familyOptions: Option[]
  clientOptions: Option[]
  onSave: (body: PastWorkChoiceInput) => void
  onDismiss: () => void
}) {
  const need = neededLine(c)
  const pinned = new Set(c.pinned)
  const automaticPicks = c.picks.filter((p) => !pinned.has(p.job.jobId)).length
  const sectionRef = useRef<HTMLElement>(null)
  const bodyId = useId()
  const summaryId = useId()
  const send = (body: PastWorkChoiceInput) => {
    if (!saving) onSave(body)
  }
  const saveSpec = (spec: ProofSpec) => send(specBody(c, spec))

  // A removed or swapped card takes keyboard focus with it: hand it to the block instead.
  const wasSaving = useRef(saving)
  useEffect(() => {
    if (wasSaving.current && !saving && document.activeElement === document.body) sectionRef.current?.focus()
    wasSaving.current = saving
  }, [saving])

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={`${SOURCE_LABEL[c.source]} requirement ${index + 1} of ${total}`}
      aria-busy={saving}
      data-past-work-block={open ? 'open' : 'closed'}
      className="border-t border-line-subtle px-3.5 py-3 first:border-t-0 focus:outline-none"
    >
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5">
        {/* The header opens and closes the block; the summary beside it reads the same either way. */}
        <button
          type="button"
          onClick={() => onOpen(!open)}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={summaryId}
          className={`flex min-w-0 flex-1 basis-72 items-start gap-2.5 rounded-lg text-left ${FOCUS}`}
        >
          <span
            aria-hidden
            className={`mt-px grid h-5 w-5 shrink-0 place-items-center rounded-md border border-line bg-fill-2 text-fg-subtle transition ${open ? 'rotate-90 text-brand' : ''}`}
          >
            <ChevronRight size={13} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-brand">{SOURCE_LABEL[c.source]}</span>
              <ClauseChip refText={c.pageClause} />
            </span>
            {/* Closed, the requirement keeps two lines; open, it reads in full. */}
            <span className={`mt-1 break-words text-sm font-medium leading-snug text-fg ${open ? 'block' : 'line-clamp-2'}`}>{c.text}</span>
          </span>
        </button>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <span id={summaryId} data-block-summary className="inline-flex max-w-full">
            <Pill
              tone={need.failed || need.short ? 'warn' : 'success'}
              dot
              title={need.failed ? 'The picks for this requirement could not be worked out' : need.short ? 'Fewer jobs meet every condition than the buyer asks for' : undefined}
            >
              {blockSummary(c)}
            </Pill>
          </span>
          <span role="status" className="flex items-center gap-1 text-[11px] text-fg-subtle">
            {saving ? (
              <>
                <LoaderCircle size={11} className="animate-spin" aria-hidden />
                Saving…
              </>
            ) : saved && !saveError ? (
              <>
                <Check size={11} className="text-success-dot" aria-hidden />
                Saved
              </>
            ) : c.considered != null ? (
              <span className="text-fg-faint">{`${fmtCount(c.considered)} ${c.considered === 1 ? 'job' : 'jobs'} looked at`}</span>
            ) : null}
          </span>
        </div>
      </div>

      {/* A failed save stays in sight when the block is closed. */}
      {saveError && (
        <div className="mt-3">
          <InlineError failure={saveError.failure} action="save" onRetry={() => onSave(saveError.body)} onDismiss={onDismiss} />
        </div>
      )}

      <div id={bodyId} hidden={!open} className="sm:pl-7.5">
        {c.notes.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs text-fg-muted">
            {c.notes.map((n, i) => (
              <li key={`${i}:${n}`}>{n}</li>
            ))}
          </ul>
        )}

        <FilterChips
          criterion={c}
          busy={saving}
          labelOf={labelOf}
          familyOptions={familyOptions}
          clientOptions={clientOptions}
          onSpec={saveSpec}
          onReset={() => send(resetSpecBody(c))}
        />

        <div className="mt-4">
          <div className={LABEL}>Picked for the bid · {c.picks.length}</div>
          {c.picks.length === 0 ? (
            <p className="mt-2 text-xs text-fg-subtle">
              {c.alternatives.length
                ? 'No job meets this requirement yet. Add one of the alternatives below, or loosen the filter.'
                : 'No job in the archive matches this filter. Loosen it to see more.'}
            </p>
          ) : (
            <ol className="mt-2 space-y-2">
              {c.picks.map((p) => (
                <li key={p.job.jobId}>
                  <PickCard
                    pick={p}
                    pinned={pinned.has(p.job.jobId)}
                    busy={saving}
                    alternatives={c.alternatives}
                    onRemove={() => send(removeBody(c, p.job.jobId))}
                    onSwap={(inId) => send(swapBody(c, p.job.jobId, inId))}
                  />
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="mt-4">
          <div className={LABEL}>Alternatives · {c.alternatives.length}</div>
          {c.alternatives.length === 0 ? (
            <p className="mt-2 text-xs text-fg-subtle">No other job matches this filter.</p>
          ) : (
            <ul className="mt-2 overflow-hidden rounded-lg border border-line-subtle">
              {c.alternatives.map((p) => (
                <AlternativeRow
                  key={p.job.jobId}
                  pick={p}
                  busy={saving}
                  addTitle={addHint(p.meets, automaticPicks)}
                  onAdd={() => send(pinBody(c, p.job.jobId))}
                />
              ))}
            </ul>
          )}
        </div>

        {c.removed.length > 0 && (
          <p className="mt-3 flex flex-wrap items-center gap-x-2 text-xs text-fg-subtle">
            {c.removed.length === 1 ? '1 job removed by you.' : `${c.removed.length} jobs removed by you.`}
            <button
              type="button"
              aria-disabled={saving}
              onClick={() => send(restoreBody(c))}
              className={`inline-flex items-center gap-1 rounded font-medium text-brand hover:underline ${FOCUS} ${WAIT}`}
            >
              <RotateCcw size={11} aria-hidden />
              Put {c.removed.length === 1 ? 'it' : 'them'} back
            </button>
          </p>
        )}
      </div>
    </section>
  )
}

// ── The filter, as chips ───────────────────────────────────────────────────

function FilterChips({
  criterion: c,
  busy,
  labelOf,
  familyOptions,
  clientOptions,
  onSpec,
  onReset,
}: {
  criterion: PastWorkCriterion
  busy: boolean
  labelOf: (family: string) => string
  familyOptions: Option[]
  clientOptions: Option[]
  onSpec: (spec: ProofSpec) => void
  onReset: () => void
}) {
  const { now } = useData()
  const [editing, setEditing] = useState<Editor | null>(null)
  const editorId = useId()
  const chipRefs = useRef<Partial<Record<Editor, HTMLButtonElement | null>>>({})
  const chips = specChips(c.spec, labelOf)
  const addable = familyOptions.filter((o) => !c.spec.families.includes(o.id))

  const close = (kind: Editor) => {
    chipRefs.current[kind]?.focus()
    setEditing(null)
  }
  const apply = (kind: Editor, spec: ProofSpec) => {
    close(kind)
    if (!sameSpec(spec, c.spec)) onSpec(spec)
  }
  const toggle = (kind: Editor) => {
    if (!busy) setEditing((e) => (e === kind ? null : kind))
  }
  const editable = (kind: Editor, label: string, set: boolean) => (
    <button
      key={kind}
      ref={(el) => {
        chipRefs.current[kind] = el
      }}
      type="button"
      aria-disabled={busy}
      aria-expanded={editing === kind}
      aria-controls={editing === kind ? editorId : undefined}
      onClick={() => toggle(kind)}
      className={`${CHIP} ${
        set ? 'border-line bg-surface text-fg-strong hover:border-line-strong' : 'border-dashed border-line text-fg-muted hover:text-fg'
      } ${editing === kind ? 'border-brand-edge' : ''}`}
    >
      <span className="truncate">{label}</span>
      <Pencil size={10} className="shrink-0 text-fg-faint" aria-hidden />
    </button>
  )

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What HIVE looks for">
        <span className={`mr-1 ${LABEL}`}>Looking for</span>
        {chips.map((chip) => {
          switch (chip.kind) {
            case 'family':
              return (
                <span key={`f:${chip.id}`} className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-full border border-line bg-surface py-0.5 pl-2.5 pr-0.5 text-xs text-fg-strong">
                  <span className="truncate">{chip.label}</span>
                  <button
                    type="button"
                    aria-disabled={busy}
                    aria-label={`Remove ${chip.label}`}
                    onClick={() => !busy && onSpec(removeFamily(c.spec, chip.id))}
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-fg-subtle hover:bg-fill-3 hover:text-fg ${FOCUS} ${WAIT}`}
                  >
                    <X size={11} />
                  </button>
                </span>
              )
            case 'any-family':
              return (
                <span key="any" className="inline-flex items-center rounded-full border border-line-subtle px-2.5 py-1 text-xs text-fg-muted">
                  {chip.label}
                </span>
              )
            case 'min-value':
              return editable('min-value', chip.label, chip.set)
            case 'since':
              return editable('since', chip.label, chip.set)
            case 'clients':
              return editable('clients', chip.label, chip.set)
            case 'certificate':
              return (
                <button
                  key="certificate"
                  type="button"
                  aria-disabled={busy}
                  aria-pressed={chip.on}
                  onClick={() => !busy && onSpec(setNeedsCertificate(c.spec, !chip.on))}
                  className={`${CHIP} ${
                    chip.on ? 'border-line bg-surface text-fg-strong hover:border-line-strong' : 'border-dashed border-line text-fg-muted hover:text-fg'
                  }`}
                >
                  {chip.on && <Check size={11} className="shrink-0 text-success-dot" aria-hidden />}
                  {chip.label}
                </button>
              )
          }
        })}
        {addable.length > 0 && (
          <label className="relative inline-flex">
            <span className="sr-only">Add a kind of work</span>
            <select
              value=""
              aria-disabled={busy}
              onChange={(e) => {
                if (!busy && e.target.value) onSpec(addFamily(c.spec, e.target.value))
              }}
              className={`cursor-pointer appearance-none rounded-full border border-dashed border-line bg-transparent py-1 pl-2.5 pr-6 text-xs text-fg-muted transition hover:text-fg ${FOCUS} ${WAIT}`}
            >
              <option value="">+ Kind of work</option>
              {addable.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.jobs != null ? `${o.label} (${fmtCount(o.jobs)})` : o.label}
                </option>
              ))}
            </select>
            <ChevronDown size={11} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-fg-faint" aria-hidden />
          </label>
        )}
        {c.edited && (
          <span className="inline-flex items-center gap-1.5 pl-1 text-[11px] text-fg-subtle">
            Edited by you
            <button
              type="button"
              aria-disabled={busy}
              onClick={() => !busy && onReset()}
              className={`rounded font-medium text-brand hover:underline ${FOCUS} ${WAIT}`}
            >
              Use the tender's wording
            </button>
          </span>
        )}
      </div>

      {editing && (
        <div id={editorId} className="mt-2 rounded-lg border border-line-subtle bg-fill-1 p-3">
          {editing === 'min-value' && (
            <MinValueEditor spec={c.spec} onApply={(s) => apply('min-value', s)} onCancel={() => close('min-value')} />
          )}
          {editing === 'since' && <SinceEditor spec={c.spec} now={now} onApply={(s) => apply('since', s)} onCancel={() => close('since')} />}
          {editing === 'clients' && (
            <ClientsEditor spec={c.spec} options={clientOptions} onApply={(s) => apply('clients', s)} onCancel={() => close('clients')} />
          )}
        </div>
      )}
    </div>
  )
}

/** Escape closes an editor or the swap list (and goes no further). */
function onEscape(e: KeyboardEvent, close: () => void) {
  if (e.key !== 'Escape') return
  e.preventDefault()
  e.stopPropagation()
  close()
}

export function EditorButtons({ applyDisabled, clearLabel, onClear, onCancel }: { applyDisabled?: boolean; clearLabel: string; onClear: () => void; onCancel: () => void }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant="primary" disabled={applyDisabled}>
        Apply
      </Button>
      <Button size="sm" variant="secondary" onClick={onClear}>
        {clearLabel}
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  )
}

function MinValueEditor({ spec, onApply, onCancel }: { spec: ProofSpec; onApply: (s: ProofSpec) => void; onCancel: () => void }) {
  const inputId = useId()
  const hintId = useId()
  const [text, setText] = useState(spec.minValueInr != null ? Math.round(spec.minValueInr).toLocaleString('en-IN') : '')
  const [scope, setScope] = useState<ProofValueScope>(spec.valueScope)
  const parsed = parseInrInput(text)
  const amount = parsed != null && minValueInRange(parsed) ? parsed : null
  // Without a kind of work there is no service to hold the minimum to.
  const scoped = spec.families.length > 0
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (amount != null) onApply(setMinValue(spec, amount, scope))
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="Minimum value">
      <label htmlFor={inputId} className="mb-1 block text-xs text-fg-subtle">
        Minimum value of a past job
      </label>
      <input
        id={inputId}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        placeholder="e.g. 3 Cr, 50 lakh or 3,00,00,000"
        aria-describedby={hintId}
        aria-invalid={text.trim() !== '' && amount == null}
        className={`${FIELD} max-w-xs`}
      />
      <p id={hintId} className="mt-1 min-h-4 text-[11px] text-fg-subtle" aria-live="polite">
        {amount != null
          ? `= ${fmtRupees(amount)}`
          : parsed != null
            ? 'Type an amount between Rs 10,000 and Rs 1,00,000 crore.'
            : text.trim()
              ? 'Type an amount such as 3 Cr, 50 lakh or 3,00,00,000.'
              : ''}
      </p>
      {scoped ? (
        <fieldset className="mt-2">
          <legend className="mb-1 text-xs text-fg-subtle">The minimum applies to</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['service', 'The value of this service'],
                ['order', 'The whole order'],
              ] as const
            ).map(([v, label]) => (
              <label
                key={v}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ring ${
                  scope === v ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line text-fg-muted hover:text-fg'
                }`}
              >
                <input type="radio" name={`${inputId}-scope`} value={v} checked={scope === v} onChange={() => setScope(v)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="mt-2 text-xs text-fg-subtle">The minimum applies to the whole order, since no kind of work is set.</p>
      )}
      <EditorButtons applyDisabled={amount == null} clearLabel="No minimum" onClear={() => onApply(setMinValue(spec, null, scope))} onCancel={onCancel} />
    </form>
  )
}

const SINCE_PRESETS = [3, 5, 7] as const

function SinceEditor({ spec, now, onApply, onCancel }: { spec: ProofSpec; now: Date; onApply: (s: ProofSpec) => void; onCancel: () => void }) {
  const inputId = useId()
  const [day, setDay] = useState(spec.since ?? '')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (day) onApply(setSince(spec, day))
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="Order date">
      <label htmlFor={inputId} className="mb-1 block text-xs text-fg-subtle">
        Orders dated on or after
      </label>
      <input id={inputId} type="date" autoFocus value={day} onChange={(e) => setDay(e.target.value)} className={`${FIELD} max-w-xs`} />
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-fg-subtle">Or the last</span>
        {SINCE_PRESETS.map((years) => {
          const iso = fyStart(now, years)
          return (
            <button
              key={years}
              type="button"
              onClick={() => setDay(iso)}
              aria-pressed={day === iso}
              title={`From ${fmtDate(iso)}`}
              className={`rounded-full border px-2.5 py-0.5 transition ${FOCUS} ${
                day === iso ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line text-fg-muted hover:text-fg'
              }`}
            >
              {years} financial years
            </button>
          )
        })}
      </div>
      <EditorButtons applyDisabled={!day} clearLabel="Any date" onClear={() => onApply(setSince(spec, null))} onCancel={onCancel} />
    </form>
  )
}

function ClientsEditor({
  spec,
  options,
  onApply,
  onCancel,
}: {
  spec: ProofSpec
  options: Option[]
  onApply: (s: ProofSpec) => void
  onCancel: () => void
}) {
  const [chosen, setChosen] = useState<string[]>(spec.clientTypes)
  const toggle = (id: string, on: boolean) => setChosen((ids) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id)))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onApply(setClientTypes(spec, chosen))
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="Client types">
      <fieldset>
        <legend className="mb-1 text-xs text-fg-subtle">Clients the past job may be for</legend>
        <div className="flex flex-wrap gap-1.5">
          {options.map((o, i) => (
            <label
              key={o.id}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ring ${
                chosen.includes(o.id) ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line text-fg-muted hover:text-fg'
              }`}
            >
              <input
                type="checkbox"
                autoFocus={i === 0}
                checked={chosen.includes(o.id)}
                onChange={(e) => toggle(o.id, e.target.checked)}
                className="sr-only"
              />
              {chosen.includes(o.id) && <Check size={11} aria-hidden />}
              {o.label}
              {o.jobs != null && <span className="font-mono text-[10px] text-fg-faint">{fmtCount(o.jobs)}</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <button type="button" onClick={() => setChosen([...GOVT_CLIENT_TYPES])} className={`mt-2 rounded text-xs font-medium text-brand hover:underline ${FOCUS}`}>
        Govt / PSU only
      </button>
      <EditorButtons applyDisabled={chosen.length === 0} clearLabel="Any client" onClear={() => onApply(setClientTypes(spec, []))} onCancel={onCancel} />
    </form>
  )
}

// ── A picked job ───────────────────────────────────────────────────────────

const Dot = () => (
  <span aria-hidden className="text-fg-faint">
    ·
  </span>
)

/** Client · WO No. <number> · date · place; long names and numbers wrap. */
function JobMeta({ pick, className = '' }: { pick: ProofPick; className?: string }) {
  const client = clientName(pick.job)
  const date = jobDateLabel(pick.job)
  const orderNo = orderNoLabel(pick.job)
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-1.5 text-fg-muted ${className}`}>
      <span className="min-w-0 break-words" title={client.full || undefined}>
        {client.short}
      </span>
      <Dot />
      {orderNo && (
        <>
          <span className="min-w-0 break-all">{orderNo}</span>
          <Dot />
        </>
      )}
      <span className="shrink-0">{date ?? 'date not on the order'}</span>
      {pick.job.place && (
        <>
          <Dot />
          <span className="min-w-0 break-words">{pick.job.place}</span>
        </>
      )}
    </div>
  )
}

/** Green "Meets" for a job that meets every condition; amber "Not verified" and red "Does not meet" for the others. */
function MeetsPill({ meets }: { meets: ProofPick['meets'] }) {
  return (
    <Pill tone={meets === 'yes' ? 'success' : meets === 'no' ? 'danger' : 'warn'} size="xs" title={MEETS_HINT[meets]}>
      {MEETS_LABEL[meets]}
    </Pill>
  )
}

/** Why the job qualifies, as ticks on the card. */
function ReasonTicks({ reasons }: { reasons: string[] }) {
  if (!reasons.length) return null
  return (
    <ul aria-label="Why it qualifies" className="mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] leading-snug text-fg-muted">
      {reasons.map((r, i) => (
        <li key={`${i}:${r}`} className="flex min-w-0 items-start gap-1 break-words">
          <Check size={11} className="mt-0.5 shrink-0 text-success-dot" aria-hidden />
          <span className="min-w-0">{r}</span>
        </li>
      ))}
    </ul>
  )
}

export function WarningList({ warnings, id, className = '' }: { warnings: string[]; id?: string; className?: string }) {
  if (!warnings.length) return null
  return (
    <ul id={id} aria-label="Warnings" className={`space-y-0.5 border-l-2 border-tone-warn-bd pl-2.5 text-[11.5px] leading-snug text-tone-warn-fg ${className}`}>
      {warnings.map((w) => (
        <li key={w}>{w}</li>
      ))}
    </ul>
  )
}

/**
 * Kind / issued by / date / names this service, or the certificate warning; nothing when there is
 * nothing to say. A linked certificate wins; else one printed in a job file (the order file, or
 * another file of the job), opened at its page through the file the service names.
 */
function CertificateLine({ pick, warnings }: { pick: ProofPick; warnings: string[] }) {
  const cert = pick.certificate
  const embedded = cert ? null : embeddedProof(pick)
  const href = safeHref(cert ? cert.url : embedded?.file?.url)
  const linkName = cert
    ? cert.fileName || certificateKindLabel(cert.kind)
    : embedded
      ? embedded.file?.fileName.trim() || embedded.otherFile || 'the order file'
      : ''
  if (!cert && !embedded && !warnings.length) return null
  const parts: string[] = []
  let names = false
  if (cert) {
    parts.push(certificateKindLabel(cert.kind))
    if (cert.issuedBy) parts.push(`issued by ${cert.issuedBy}`)
    if (cert.date) parts.push(fmtDate(cert.date))
    names = cert.namesService
  } else if (embedded) {
    const e = embedded.certificate
    parts.push(`${certificateKindLabel(e.kind)} in ${embedded.otherFile ?? 'the order file'}`)
    if (e.issuedBy) parts.push(`issued by ${e.issuedBy}`)
    if (e.date) parts.push(fmtDate(e.date))
    if (embedded.page != null) parts.push(`p. ${embedded.page}`)
    names = Boolean(pick.service && e.namesFamilies.includes(pick.service.family))
  }
  return (
    <div className="mt-1.5 flex min-w-0 items-start gap-2 text-xs">
      <BadgeCheck size={14} className={`mt-px shrink-0 ${cert || embedded ? 'text-fg-subtle' : 'text-warn-dot'}`} aria-hidden />
      <div className="min-w-0 flex-1">
        {parts.length > 0 && (
          <span className="break-words text-fg-muted">
            {parts.join(' · ')}
            {names && (
              <>
                <span className="text-fg-faint"> · </span>
                <span className="text-tone-success-fg">names this service</span>
              </>
            )}
          </span>
        )}
        {warnings.map((w) => (
          <span key={w} className="block text-[11.5px] leading-snug text-tone-warn-fg">
            {w}
          </span>
        ))}
      </div>
      {href && linkName && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={linkName}
          aria-label={`Open certificate: ${linkName} (opens in a new tab)`}
          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-brand transition hover:bg-brand-soft ${FOCUS}`}
        >
          Open certificate
          <ExternalLink size={11} aria-hidden />
        </a>
      )}
    </div>
  )
}

/**
 * One picked job: title with its Meets pill, client · WO No. · date, value, what was done (with the
 * order page), certificate, why it qualifies (ticks) and its warnings (amber), Remove and Swap.
 */
export function PickCard({
  pick: p,
  pinned,
  busy,
  alternatives,
  onRemove,
  onSwap,
}: {
  pick: ProofPick
  pinned: boolean
  busy: boolean
  alternatives: ProofPick[]
  onRemove: () => void
  onSwap: (jobId: string) => void
}) {
  const [swapping, setSwapping] = useState(false)
  const swapId = useId()
  const card = useRef<HTMLElement>(null)
  const grouped = splitWarnings(p.warnings)
  const orderHref = safeHref(p.order?.url)
  const closeSwap = () => {
    setSwapping(false)
    card.current?.querySelector<HTMLButtonElement>('[data-swap]')?.focus()
  }

  return (
    <article ref={card} className="min-w-0 rounded-lg border border-line-subtle bg-fill-1 p-3 sm:p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="min-w-0 break-words text-sm font-semibold leading-snug text-fg">{p.title}</h3>
        {pinned && (
          <Pill tone="brandtone" size="xs">
            Added by you
          </Pill>
        )}
        <MeetsPill meets={p.meets} />
      </div>
      <JobMeta pick={p} className="mt-0.5 text-xs" />
      {/* The value as one line: the amount, then what it is (and the composite order it is part of, when it is). */}
      <p data-value-line className="mt-1.5 min-w-0 break-words text-xs leading-snug text-fg-subtle">
        {p.value.text ? (
          <>
            <span className="text-[13px] font-semibold text-fg">{p.value.text}</span>
            <span className="text-fg-faint"> · </span>
            {valueCaption(p.value)}
          </>
        ) : (
          <span className="text-fg-faint">Value not on file</span>
        )}
      </p>

      <div className="mt-2.5 flex min-w-0 items-start gap-2 text-xs">
        <ClipboardList size={14} className="mt-px shrink-0 text-fg-subtle" aria-hidden />
        <div className="min-w-0 flex-1">
          {p.service ? (
            <span>
              <span className="font-medium text-fg-strong">{p.service.label}</span>
              {p.service.evidence && <span className="text-fg-faint"> · {evidenceLabel(p.service.evidence)}</span>}
            </span>
          ) : (
            <span className="text-fg-subtle">Any kind of work</span>
          )}
          {p.service?.whatWasDone && <Clamp text={p.service.whatWasDone} lines={2} className="mt-0.5 text-fg-muted" />}
        </div>
        {orderHref ? (
          <a
            href={orderHref}
            target="_blank"
            rel="noopener noreferrer"
            title={p.order?.fileName}
            aria-label={`${orderLinkLabel(p.order?.page ?? null)}: ${p.order?.fileName || p.title} (opens in a new tab)`}
            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-brand transition hover:bg-brand-soft ${FOCUS}`}
          >
            {orderLinkLabel(p.order?.page ?? null)}
            <ExternalLink size={11} aria-hidden />
          </a>
        ) : (
          <span className="shrink-0 text-[11px] text-fg-faint" title="The original of this work order has not been uploaded">
            order not stored
          </span>
        )}
      </div>

      <CertificateLine pick={p} warnings={grouped.certificate} />
      <ReasonTicks reasons={p.reasons} />
      <WarningList warnings={grouped.other} className="mt-1.5" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" aria-disabled={busy} onClick={() => !busy && onRemove()} aria-label={`Remove ${p.title}`} className={WAIT}>
            <X size={13} aria-hidden />
            Remove
          </Button>
          <Button
            data-swap
            size="sm"
            variant="secondary"
            aria-disabled={busy || alternatives.length === 0}
            aria-expanded={swapping}
            aria-controls={swapping ? swapId : undefined}
            title={alternatives.length ? undefined : 'No alternative to swap in'}
            onClick={() => !busy && alternatives.length > 0 && setSwapping((v) => !v)}
            aria-label={`Swap ${p.title}`}
            className={WAIT}
          >
            <ArrowLeftRight size={13} aria-hidden />
            Swap
          </Button>
        </div>
      </div>
      {swapping && (
        <div id={swapId} role="group" aria-label={`Swap ${p.title} for`} onKeyDown={(e) => onEscape(e, closeSwap)} className="mt-2 rounded-lg border border-line bg-card p-1.5">
          <div className="px-1.5 pb-1 pt-0.5 text-[11px] text-fg-subtle">Put one of the alternatives in its place; the other picks stay</div>
          <ul>
            {alternatives.map((a, i) => (
              <li key={a.job.jobId}>
                <button
                  type="button"
                  autoFocus={i === 0}
                  onClick={() => {
                    setSwapping(false)
                    onSwap(a.job.jobId)
                  }}
                  className={`flex w-full min-w-0 items-start gap-3 rounded-md px-1.5 py-1.5 text-left transition hover:bg-fill-2 ${FOCUS}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-xs font-medium text-fg">{a.title}</span>
                    <JobMeta pick={a} className="text-[11px]" />
                  </span>
                  <span className="shrink-0 text-[11px] text-fg-muted">{a.value.text}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="px-1.5 pt-1">
            <Button size="sm" variant="ghost" onClick={closeSwap}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </article>
  )
}

/**
 * One alternative: title, client + order number + date, value, its warnings on demand, and Add
 * (pins it; `addTitle` says what that does to the picks).
 */
export function AlternativeRow({ pick: p, busy, addTitle, onAdd }: { pick: ProofPick; busy: boolean; addTitle: string; onAdd: () => void }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const n = p.warnings.length
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 border-t border-line-subtle px-3 py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 break-words text-[13px] font-medium text-fg-strong">{p.title}</span>
          <MeetsPill meets={p.meets} />
        </div>
        <JobMeta pick={p} className="mt-0.5 text-[11px]" />
        {n > 0 && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            className={`mt-1 inline-flex items-center gap-1 rounded text-[11px] text-tone-warn-fg hover:underline ${FOCUS}`}
          >
            <TriangleAlert size={11} aria-hidden />
            {n === 1 ? '1 warning' : `${n} warnings`}
            <ChevronDown size={11} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        )}
        {open && <WarningList warnings={p.warnings} id={listId} className="mt-1" />}
      </div>
      <span className="shrink-0 pt-0.5 text-xs text-fg-muted">{p.value.text || <span className="text-fg-faint">value not on file</span>}</span>
      <Button
        size="sm"
        variant="secondary"
        aria-disabled={busy}
        onClick={() => !busy && onAdd()}
        aria-label={`Add ${p.title}`}
        title={addTitle}
        className={`shrink-0 ${WAIT}`}
      >
        <Plus size={13} aria-hidden />
        Add
      </Button>
    </li>
  )
}
