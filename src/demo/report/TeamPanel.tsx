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
  type Ref,
} from 'react'
import {
  Archive,
  ArrowLeftRight,
  BadgeCheck,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardX,
  ExternalLink,
  FileUser,
  GraduationCap,
  History,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ServerCrash,
  TriangleAlert,
  Unplug,
  Users,
  WifiOff,
  X,
} from 'lucide-react'
import { fetchTeam, saveTeam } from '../api/client'
import type { TeamChoiceInput, TeamDegreeLevel, TeamPerson, TeamRole, TeamSpecInput } from '../api/types'
import { useData } from '../data/useData'
import { plural, safeHref } from '../lib/archive'
import { packTeamFromRoles, packTeamSignature, teamPicks } from '../lib/packTeam'
import {
  CONFIDENCE_HINT,
  CONFIDENCE_LABEL,
  CV_HINT,
  CV_LABEL,
  DEGREE_LEVELS,
  INITIAL_TEAM,
  MAX_COUNT,
  MAX_FIELD_CHARS,
  MAX_MIN_YEARS,
  MEETS_HINT,
  MEETS_LABEL,
  ROLES_TARGET,
  SOURCE_LABEL,
  addRoleBody,
  bidLineLabel,
  blockSummary,
  commitTeamChoice,
  degreeLevelLabel,
  describeFailure,
  docKindLabel,
  failureOf,
  familyLabel,
  familyOptions,
  historyLabel,
  isRoleOpen,
  neededLine,
  normalizeTeam,
  parseWhole,
  pinBody,
  reloadOnDismiss,
  removeBody,
  removeRoleBody,
  resetSpecBody,
  restoreBody,
  restoreRoleBody,
  roleChips,
  sameSpec,
  saveOutcomeUnknown,
  setCount,
  setDegree,
  setMinYears,
  specBody,
  specOf,
  swapBody,
  teamBlockMemory,
  teamOutage,
  teamReducer,
  teamSummary,
  yearsLabel,
  type TeamFailure,
  type TeamOutageKind,
  type TeamState,
} from '../lib/team'
import type { BlockChoices } from '../lib/pastWork'
import { packFileStore, usePackFile } from '../live/packFileState'
import { Button, ClauseChip, Pill } from '../ui/primitives'
import { EditorButtons, QuietNotice, WarningList } from './PastWorkPanel'

/**
 * Live mode, on the Documents tab beside Past work: for each role the tender asks for (or, when it
 * names none, the team the company usually proposes for this kind of work), the people HIVE picked
 * from the staff records and past bids, with what the role asks (people, minimum years, degree:
 * editable), each person's years and their basis, degree and its proof, the bids they were last
 * proposed in, where their CV comes from and what does not fit, and alternatives to add or swap
 * in. Roles can be added from the family list and removed. Every change is one PUT answered with
 * the whole new listing; one change saves at a time. Logic is in lib/team.ts.
 *
 * The picked people go into the bid pack's team section (lib/packTeam.ts works out who): the panel
 * says how many, publishes each answer for the Documents tab, and after a change offers "Update the
 * file" when a bid pack file was already made.
 */

const LABEL = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
const FIELD =
  'w-full rounded-lg border border-line bg-fill-1 px-3 py-2 text-sm text-fg focus:border-brand-edge focus:outline-none disabled:cursor-not-allowed disabled:text-fg-faint'
/** Controls stay focusable while a save runs (aria-disabled), so keyboard focus is not dropped. */
const WAIT = 'aria-disabled:cursor-wait aria-disabled:opacity-60'
const CHIP = `inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${FOCUS} ${WAIT}`
const LINK = `inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-brand transition hover:bg-brand-soft ${FOCUS}`

const OUTAGE_ICON: Record<TeamOutageKind, ReactNode> = {
  unsupported: <Users size={16} />,
  'no-report': <ClipboardX size={16} />,
  'not-loaded': <Archive size={16} />,
  'not-configured': <Unplug size={16} />,
  unreachable: <WifiOff size={16} />,
  guard: <Lock size={16} />,
  unavailable: <Users size={16} />,
}

export function TeamPanel({ tenderId }: { tenderId: string }) {
  const { getSummary } = useData()
  const reportVersion = getSummary(tenderId)?.reportVersion ?? null
  const [state, dispatch] = useReducer(teamReducer, INITIAL_TEAM)
  const [nonce, setNonce] = useState(0)
  const loadKey = `${tenderId}#${reportVersion ?? ''}#${nonce}`

  useEffect(() => {
    let current = true
    fetchTeam(tenderId).then(
      (raw) => {
        if (current) dispatch({ type: 'loaded', key: loadKey, listing: normalizeTeam(raw) })
      },
      (e) => {
        if (current) dispatch({ type: 'load-failed', key: loadKey, failure: failureOf(e) })
      },
    )
    return () => {
      current = false
    }
  }, [tenderId, loadKey])

  const save = useCallback(
    (target: string, body: TeamChoiceInput) => void commitTeamChoice((b) => saveTeam(tenderId, b), target, body, dispatch),
    [tenderId],
  )

  // The people who go into the bid pack: published for the Documents tab; a different set later
  // (Add, Remove, Swap, an edited or added role, a reload) means a made file no longer matches.
  const roles = state.listing?.roles ?? null
  const selection = useMemo(() => packTeamFromRoles(roles), [roles])
  useEffect(() => {
    teamPicks.set(tenderId, roles)
    if (roles) packFileStore.note(tenderId, 'team', packTeamSignature(selection))
  }, [tenderId, roles, selection])
  const file = usePackFile(tenderId)
  // A save with no readable answer may or may not be stored: dismissing it re-reads what is saved.
  const dismiss = (target: string) => {
    if (reloadOnDismiss(state, target)) setNonce((n) => n + 1)
    dispatch({ type: 'dismiss', target })
  }

  // Which role blocks the reviewer opened or closed: kept for the page's life, per tender and role key.
  const readBlocks = useCallback(() => teamBlockMemory.choices(tenderId), [tenderId])
  const openBlocks = useSyncExternalStore(teamBlockMemory.subscribe, readBlocks, readBlocks)
  const setBlocks = useCallback((changes: Record<string, boolean>) => teamBlockMemory.set(tenderId, changes), [tenderId])

  return (
    <TeamView
      state={state}
      loading={state.answeredKey !== loadKey}
      openBlocks={openBlocks}
      onBlocks={setBlocks}
      onRetry={() => setNonce((n) => n + 1)}
      onSave={save}
      onDismiss={dismiss}
      pack={{
        people: selection.members.length,
        toCollect: selection.toCollect.length,
        // what the made file holds, once it matches the pack (a file from before the team section has none to count)
        inFile: file.pdf?.copy && !file.stale ? (file.pdf.team?.people ?? 0) : null,
        hasFile: Boolean(file.pdf),
        stale: file.stale,
        busy: file.busy,
        onUpdate: () => void file.regenerate(),
      }}
    />
  )
}

/** What the panel says about the bid pack: how many picked people go in, and whether the made file is behind. */
export interface TeamPackLine {
  /** Picked people the team section holds. */
  people: number
  /** Of them, people whose CV is still to collect. */
  toCollect: number
  /** People the made file holds, when it matches the pack; null otherwise (no file, changed since, or an older file). */
  inFile?: number | null
  hasFile: boolean
  stale: boolean
  busy: boolean
  onUpdate: () => void
}

const peopleText = (n: number) => plural(n, 'person', 'people')

function PackLine({ pack }: { pack: TeamPackLine }) {
  return (
    <div data-team-pack className="mx-3.5 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line-subtle bg-fill-1 px-3 py-2 text-xs">
      <Users size={14} className="shrink-0 text-fg-subtle" aria-hidden />
      <p className="min-w-0 flex-1 basis-64 text-fg-muted">
        Picked people go into the bid pack with CV and certificates
        {pack.inFile != null && pack.inFile !== pack.people ? (
          <>
            {' · '}
            <span className="font-medium text-fg">
              {pack.inFile} of {peopleText(pack.people)} in the file
            </span>
            {pack.inFile < pack.people && <span className="text-fg-subtle"> (the file's notes say why)</span>}
          </>
        ) : pack.people > 0 ? (
          <>
            {' · '}
            <span className="font-medium text-fg">{peopleText(pack.people)} in</span>
          </>
        ) : (
          <> · none in yet</>
        )}
        {pack.toCollect > 0 && (
          <span className="text-fg-subtle">
            {' · '}
            {pack.toCollect === 1 ? '1 CV to collect: the pack keeps a page for it' : `${pack.toCollect} CVs to collect: the pack keeps a page for each`}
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
export function TeamView({
  state,
  loading,
  openBlocks,
  onBlocks,
  onRetry,
  onSave,
  onDismiss,
  pack,
}: {
  state: TeamState
  loading: boolean
  /** The reviewer's open / closed choices by role key; a block without one follows its default. */
  openBlocks: BlockChoices
  onBlocks: (changes: Record<string, boolean>) => void
  onRetry: () => void
  onSave: (target: string, body: TeamChoiceInput) => void
  onDismiss: (target: string) => void
  /** Live: the bid pack line (how many picked people go in, Update the file); absent, no line. */
  pack?: TeamPackLine
}) {
  const [open, setOpen] = useState(true)
  const bodyId = useId()
  const { listing, loadError } = state
  const outage = loadError ? teamOutage(loadError.status, loadError.message) : null
  const roles = listing?.roles ?? []
  const busy = state.saving !== null
  const allBlocks = (to: boolean) => onBlocks(Object.fromEntries(roles.map((r) => [r.key, to])))

  // Labels: the service's own (its family list, then each role's), else the built-in table.
  const labels = useMemo(() => {
    const m = new Map<string, string>()
    listing?.families.forEach((f) => m.set(f.id, f.label))
    listing?.roles.forEach((r) => {
      if (!m.has(r.family)) m.set(r.family, r.familyLabel)
    })
    return m
  }, [listing])
  const families = familyOptions(listing?.families ?? []).map((f) => ({ ...f, label: familyLabel(f.id, labels) }))

  // A finished save whose control went away with it (a removed card or role) hands focus to its block, else the roles footer.
  const blockRefs = useRef(new Map<string, HTMLElement>())
  const footerRef = useRef<HTMLDivElement>(null)
  const lastTarget = useRef<string | null>(null)
  useEffect(() => {
    const was = lastTarget.current
    lastTarget.current = state.saving?.target ?? null
    if (!was || state.saving || document.activeElement !== document.body) return
    ;(blockRefs.current.get(was) ?? footerRef.current)?.focus()
  }, [state.saving])

  const hint = listing ? teamSummary(listing) : outage ? outage.title : loadError ? 'did not load' : 'finding people…'

  return (
    <section data-team className="mb-4 min-w-0 rounded-xl border border-line bg-card" aria-label="Team">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className={`flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left ${FOCUS}`}
      >
        <span className="text-sm font-semibold text-fg">Team</span>
        <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{hint}</span>
        {loading && listing && <LoaderCircle size={13} className="shrink-0 animate-spin text-fg-subtle" aria-hidden />}
        <ChevronDown size={14} className={`ml-auto shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line-subtle pb-1">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-1.5 px-3.5 pt-3">
          <p className="min-w-0 flex-1 basis-72 text-xs text-fg-subtle">
            People and CVs for the roles of this bid, picked from the company's staff records and past bids. Add, remove or swap people,
            change what a role asks, or add a role; your choices are saved for this tender.
          </p>
          {roles.length > 1 && (
            <div role="group" aria-label="All roles" className="flex shrink-0 items-center gap-1.5 text-xs">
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
        {listing?.note && <p className="mx-3.5 mt-2 rounded-lg border border-line-subtle bg-fill-1 px-3 py-2 text-xs text-fg-muted">{listing.note}</p>}
        {pack && listing && roles.length > 0 && <PackLine pack={pack} />}
        {loadError &&
          (outage ? (
            <QuietNotice
              icon={OUTAGE_ICON[outage.kind]}
              title={outage.title}
              body={outage.body}
              detail={outage.kind === 'unavailable' || outage.kind === 'not-configured' || outage.kind === 'unreachable' || outage.kind === 'guard' ? outage.detail : null}
              checking={loading}
              onRetry={onRetry}
            />
          ) : (
            <div className="px-3.5 pt-3">
              <InlineError failure={loadError} action="load" retrying={loading} onRetry={onRetry} />
            </div>
          ))}
        {listing === null ? (
          !loadError && <Loading />
        ) : (
          <>
            {roles.length === 0 ? (
              <p className="px-3.5 py-4 text-sm text-fg-subtle">No role is left to fill. Add one from the list below, or put back a role you removed.</p>
            ) : (
              <div className={`mt-1 transition-opacity ${loading ? 'opacity-70' : ''}`}>
                {roles.map((r, i) => (
                  <RoleBlock
                    key={r.key}
                    blockRef={(el) => {
                      if (el) blockRefs.current.set(r.key, el)
                      else blockRefs.current.delete(r.key)
                    }}
                    role={r}
                    index={i}
                    total={roles.length}
                    open={isRoleOpen(openBlocks, state.defaultOpen, r, roles.length)}
                    onOpen={(to) => onBlocks({ [r.key]: to })}
                    busy={busy}
                    saving={state.saving?.target === r.key}
                    saved={Boolean(state.saved[r.key])}
                    saveError={state.saveErrors[r.key]}
                    onSave={(body) => onSave(r.key, body)}
                    onDismiss={() => onDismiss(r.key)}
                  />
                ))}
              </div>
            )}
            <RolesFooter
              footerRef={footerRef}
              families={families}
              removedRoles={listing.removedRoles}
              busy={busy}
              saving={state.saving?.target === ROLES_TARGET}
              saveError={state.saveErrors[ROLES_TARGET]}
              onSave={(body) => onSave(ROLES_TARGET, body)}
              onDismiss={() => onDismiss(ROLES_TARGET)}
            />
          </>
        )}
      </div>
    </section>
  )
}

// ── States ─────────────────────────────────────────────────────────────────

function Loading() {
  return (
    <div aria-busy="true" className="space-y-5 px-3.5 py-4">
      <span className="sr-only" role="status">
        Finding people for this tender…
      </span>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-2">
          <div className="ti-shimmer h-4 w-1/2 rounded" />
          <div className="ti-shimmer h-3 w-1/3 rounded" />
          <div className="ti-shimmer h-20 rounded-lg" />
        </div>
      ))}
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
  failure: TeamFailure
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

/** "Saving…", "Saved", or nothing. */
function SaveStatus({ saving, saved }: { saving: boolean; saved: boolean }) {
  return (
    <span role="status" className="flex items-center gap-1 text-[11px] text-fg-subtle">
      {saving ? (
        <>
          <LoaderCircle size={11} className="animate-spin" aria-hidden />
          Saving…
        </>
      ) : saved ? (
        <>
          <Check size={11} className="text-success-dot" aria-hidden />
          Saved
        </>
      ) : null}
    </span>
  )
}

// ── One role ───────────────────────────────────────────────────────────────

function RoleBlock({
  blockRef,
  role: r,
  index,
  total,
  open,
  onOpen,
  busy,
  saving,
  saved,
  saveError,
  onSave,
  onDismiss,
}: {
  blockRef: (el: HTMLElement | null) => void
  role: TeamRole
  index: number
  total: number
  open: boolean
  onOpen: (open: boolean) => void
  /** A change (to any role) is being saved: controls wait. */
  busy: boolean
  /** The change being saved is this role's. */
  saving: boolean
  saved: boolean
  saveError?: { failure: TeamFailure; body: TeamChoiceInput }
  onSave: (body: TeamChoiceInput) => void
  onDismiss: () => void
}) {
  const need = neededLine(r)
  const pinned = new Set(r.pinned)
  const bodyId = useId()
  const summaryId = useId()
  const send = (body: TeamChoiceInput) => {
    if (!busy) onSave(body)
  }
  const origin = r.added ? 'Added by you' : SOURCE_LABEL[r.source]

  return (
    <section
      ref={blockRef}
      tabIndex={-1}
      aria-label={`Role ${index + 1} of ${total}: ${r.role}`}
      aria-busy={saving}
      data-team-role={open ? 'open' : 'closed'}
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
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-brand">{origin}</span>
              <ClauseChip refText={r.clause} />
            </span>
            <span className={`mt-1 break-words text-sm font-medium leading-snug text-fg ${open ? 'block' : 'line-clamp-2'}`}>{r.role}</span>
            {r.familyLabel.toLowerCase() !== r.role.toLowerCase() && <span className="mt-0.5 block text-[11px] text-fg-subtle">{r.familyLabel}</span>}
          </span>
        </button>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          <span id={summaryId} data-block-summary className="inline-flex max-w-full">
            <Pill
              tone={need.failed || need.short ? 'warn' : 'success'}
              dot
              title={need.failed ? 'The picks for this role could not be worked out' : need.short ? 'Fewer picked people meet this role than it asks for' : undefined}
            >
              {blockSummary(r)}
            </Pill>
          </span>
          <SaveStatus saving={saving} saved={saved && !saveError} />
        </div>
      </div>

      {/* A failed save stays in sight when the block is closed. */}
      {saveError && (
        <div className="mt-3">
          <InlineError failure={saveError.failure} action="save" onRetry={() => onSave(saveError.body)} onDismiss={onDismiss} />
        </div>
      )}

      <div id={bodyId} hidden={!open} className="sm:pl-7.5">
        {r.note && <p className="mt-2 text-xs text-fg-muted">{r.note}</p>}

        <RoleChips role={r} busy={busy} onSpec={(spec) => send(specBody(r, spec))} onReset={() => send(resetSpecBody(r))} />

        <div className="mt-4">
          <div className={LABEL}>Picked for the bid · {r.picks.length}</div>
          {r.picks.length === 0 ? (
            <p className="mt-2 text-xs text-fg-subtle">
              {r.alternatives.length
                ? 'Nobody is picked for this role yet. Add one of the alternatives below, or ease what the role asks.'
                : 'Nobody in the staff records fits this role. Ease what it asks to see more people.'}
            </p>
          ) : (
            <ol className="mt-2 space-y-2">
              {r.picks.map((p) => (
                <li key={p.id}>
                  <PersonCard
                    person={p}
                    pinned={pinned.has(p.id) || p.pinned}
                    busy={busy}
                    alternatives={r.alternatives}
                    onRemove={() => send(removeBody(r, p.id))}
                    onSwap={(inId) => send(swapBody(r, p.id, inId))}
                  />
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="mt-4">
          <div className={LABEL}>Alternatives · {r.alternatives.length}</div>
          {r.alternatives.length === 0 ? (
            <p className="mt-2 text-xs text-fg-subtle">Nobody else in the staff records fits this role.</p>
          ) : (
            <ul className="mt-2 overflow-hidden rounded-lg border border-line-subtle">
              {r.alternatives.map((p) => (
                <AlternativeRow key={p.id} person={p} busy={busy} onAdd={() => send(pinBody(r, p.id))} />
              ))}
            </ul>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-subtle">
          {r.removed.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2">
              {r.removed.length === 1 ? '1 person removed by you.' : `${r.removed.length} people removed by you.`}
              <button
                type="button"
                aria-disabled={busy}
                onClick={() => send(restoreBody(r))}
                className={`inline-flex items-center gap-1 rounded font-medium text-brand hover:underline ${FOCUS} ${WAIT}`}
              >
                <RotateCcw size={11} aria-hidden />
                Put {r.removed.length === 1 ? 'them' : 'them all'} back
              </button>
            </span>
          )}
          <button
            type="button"
            aria-disabled={busy}
            onClick={() => send(removeRoleBody(r))}
            title={r.added ? 'Drops the role you added' : 'Takes the role out of the team; you can put it back from the list below'}
            aria-label={`Remove the role ${r.role}`}
            className={`ml-auto inline-flex items-center gap-1 rounded px-1 py-0.5 text-fg-subtle hover:text-tone-danger-fg ${FOCUS} ${WAIT}`}
          >
            <X size={12} aria-hidden />
            Remove this role
          </button>
        </div>
      </div>
    </section>
  )
}

// ── What the role asks, as chips ───────────────────────────────────────────

type Editor = 'count' | 'years' | 'degree'

function RoleChips({ role: r, busy, onSpec, onReset }: { role: TeamRole; busy: boolean; onSpec: (spec: TeamSpecInput) => void; onReset: () => void }) {
  const [editing, setEditing] = useState<Editor | null>(null)
  const editorId = useId()
  const chipRefs = useRef<Partial<Record<Editor, HTMLButtonElement | null>>>({})
  const spec = specOf(r)

  const close = (kind: Editor) => {
    chipRefs.current[kind]?.focus()
    setEditing(null)
  }
  const apply = (kind: Editor, next: TeamSpecInput) => {
    close(kind)
    if (!sameSpec(next, spec)) onSpec(next)
  }
  const toggle = (kind: Editor) => {
    if (!busy) setEditing((e) => (e === kind ? null : kind))
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What the role asks">
        <span className={`mr-1 ${LABEL}`}>Asks for</span>
        {roleChips(r).map((chip) => {
          const set = chip.kind === 'count' || chip.set
          return (
            <button
              key={chip.kind}
              ref={(el) => {
                chipRefs.current[chip.kind] = el
              }}
              type="button"
              aria-disabled={busy}
              aria-expanded={editing === chip.kind}
              aria-controls={editing === chip.kind ? editorId : undefined}
              onClick={() => toggle(chip.kind)}
              className={`${CHIP} ${
                set ? 'border-line bg-surface text-fg-strong hover:border-line-strong' : 'border-dashed border-line text-fg-muted hover:text-fg'
              } ${editing === chip.kind ? 'border-brand-edge' : ''}`}
            >
              <span className="truncate">{chip.label}</span>
              <Pencil size={10} className="shrink-0 text-fg-faint" aria-hidden />
            </button>
          )
        })}
        {r.edited && !r.added && (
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
      {r.degree?.text && !r.edited && (
        <p className="mt-1.5 text-[11px] text-fg-subtle">
          The tender says: <span className="text-fg-muted">{r.degree.text}</span>
        </p>
      )}

      {editing && (
        <div id={editorId} className="mt-2 rounded-lg border border-line-subtle bg-fill-1 p-3">
          {editing === 'count' && <CountEditor spec={spec} onApply={(s) => apply('count', s)} onCancel={() => close('count')} />}
          {editing === 'years' && <YearsEditor spec={spec} onApply={(s) => apply('years', s)} onCancel={() => close('years')} />}
          {editing === 'degree' && <DegreeEditor spec={spec} onApply={(s) => apply('degree', s)} onCancel={() => close('degree')} />}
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

function CountEditor({ spec, onApply, onCancel }: { spec: TeamSpecInput; onApply: (s: TeamSpecInput) => void; onCancel: () => void }) {
  const inputId = useId()
  const [text, setText] = useState(String(spec.count))
  const n = parseWhole(text)
  const valid = n != null && n >= 1 && n <= MAX_COUNT
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (valid) onApply(setCount(spec, n))
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="People for this role">
      <label htmlFor={inputId} className="mb-1 block text-xs text-fg-subtle">
        People this role needs
      </label>
      <input
        id={inputId}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={text.trim() !== '' && !valid}
        className={`${FIELD} max-w-[8rem]`}
      />
      <p className="mt-1 min-h-4 text-[11px] text-fg-subtle" aria-live="polite">
        {text.trim() && !valid ? `Type a whole number from 1 to ${MAX_COUNT}.` : ''}
      </p>
      <EditorButtons applyDisabled={!valid} clearLabel="One person" onClear={() => onApply(setCount(spec, 1))} onCancel={onCancel} />
    </form>
  )
}

function YearsEditor({ spec, onApply, onCancel }: { spec: TeamSpecInput; onApply: (s: TeamSpecInput) => void; onCancel: () => void }) {
  const inputId = useId()
  const [text, setText] = useState(spec.minYears != null ? String(spec.minYears) : '')
  const n = parseWhole(text)
  const valid = n != null && n >= 1 && n <= MAX_MIN_YEARS
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (valid) onApply(setMinYears(spec, n))
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="Minimum years">
      <label htmlFor={inputId} className="mb-1 block text-xs text-fg-subtle">
        Minimum years of experience
      </label>
      <input
        id={inputId}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        inputMode="numeric"
        autoComplete="off"
        placeholder="e.g. 5"
        aria-invalid={text.trim() !== '' && !valid}
        className={`${FIELD} max-w-[8rem]`}
      />
      <p className="mt-1 min-h-4 text-[11px] text-fg-subtle" aria-live="polite">
        {text.trim() && !valid ? `Type a whole number of years from 1 to ${MAX_MIN_YEARS}.` : 'Counted to the bid date. People whose years are not known stay in, marked not verified.'}
      </p>
      <EditorButtons applyDisabled={!valid} clearLabel="No minimum" onClear={() => onApply(setMinYears(spec, null))} onCancel={onCancel} />
    </form>
  )
}

function DegreeEditor({ spec, onApply, onCancel }: { spec: TeamSpecInput; onApply: (s: TeamSpecInput) => void; onCancel: () => void }) {
  const fieldId = useId()
  const [level, setLevel] = useState<TeamDegreeLevel | null>(spec.degree?.level ?? null)
  const [field, setField] = useState(spec.degree?.field ?? '')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onApply(setDegree(spec, level, field))
  }
  const options: [TeamDegreeLevel | null, string][] = [[null, 'Any level'], ...DEGREE_LEVELS.map((l): [TeamDegreeLevel, string] => [l, degreeLevelLabel(l)])]
  return (
    <form onSubmit={submit} onKeyDown={(e) => onEscape(e, onCancel)} aria-label="Degree">
      <fieldset>
        <legend className="mb-1 text-xs text-fg-subtle">Degree this role asks for</legend>
        <div className="flex flex-wrap gap-2">
          {options.map(([v, label], i) => (
            <label
              key={label}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ring ${
                level === v ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line text-fg-muted hover:text-fg'
              }`}
            >
              <input type="radio" name={`${fieldId}-level`} autoFocus={i === 0} checked={level === v} onChange={() => setLevel(v)} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={fieldId} className="mb-1 mt-3 block text-xs text-fg-subtle">
        In (optional)
      </label>
      <input
        id={fieldId}
        value={field}
        onChange={(e) => setField(e.target.value)}
        maxLength={MAX_FIELD_CHARS}
        autoComplete="off"
        placeholder="e.g. mass communication"
        className={`${FIELD} max-w-xs`}
      />
      <EditorButtons clearLabel="Any degree" onClear={() => onApply(setDegree(spec, null, null))} onCancel={onCancel} />
    </form>
  )
}

// ── Adding a role, and the roles removed ───────────────────────────────────

function RolesFooter({
  footerRef,
  families,
  removedRoles,
  busy,
  saving,
  saveError,
  onSave,
  onDismiss,
}: {
  footerRef: Ref<HTMLDivElement>
  families: { id: string; label: string }[]
  removedRoles: { key: string; role: string }[]
  busy: boolean
  saving: boolean
  saveError?: { failure: TeamFailure; body: TeamChoiceInput }
  onSave: (body: TeamChoiceInput) => void
  onDismiss: () => void
}) {
  return (
    <div ref={footerRef} tabIndex={-1} data-team-roles className="border-t border-line-subtle px-3.5 py-2.5 focus:outline-none">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <label className="relative inline-flex">
          <span className="sr-only">Add a role</span>
          <select
            value=""
            aria-disabled={busy}
            onChange={(e) => {
              const f = families.find((x) => x.id === e.target.value)
              if (!busy && f) onSave(addRoleBody(f.id, f.label))
            }}
            className={`cursor-pointer appearance-none rounded-full border border-dashed border-line bg-transparent py-1 pl-2.5 pr-6 text-xs text-fg-muted transition hover:text-fg ${FOCUS} ${WAIT}`}
          >
            <option value="">+ Add a role</option>
            {families.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <ChevronDown size={11} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-fg-faint" aria-hidden />
        </label>
        {removedRoles.length > 0 && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-fg-subtle">
            Removed by you:
            {removedRoles.map((r) => (
              <span key={r.key} className="inline-flex min-w-0 items-center gap-1">
                <span className="min-w-0 break-words text-fg-muted">{r.role}</span>
                <button
                  type="button"
                  aria-disabled={busy}
                  onClick={() => !busy && onSave(restoreRoleBody(r.key))}
                  aria-label={`Put back the role ${r.role}`}
                  className={`inline-flex items-center gap-1 rounded font-medium text-brand hover:underline ${FOCUS} ${WAIT}`}
                >
                  <RotateCcw size={11} aria-hidden />
                  Put back
                </button>
              </span>
            ))}
          </span>
        )}
        <span className="ml-auto">
          <SaveStatus saving={saving} saved={false} />
        </span>
      </div>
      {saveError && (
        <div className="mt-2">
          <InlineError failure={saveError.failure} action="save" onRetry={() => onSave(saveError.body)} onDismiss={onDismiss} />
        </div>
      )}
    </div>
  )
}

// ── A picked person ────────────────────────────────────────────────────────

const Dot = () => (
  <span aria-hidden className="text-fg-faint">
    ·
  </span>
)

/** Green "Meets"; amber "Partly meets" and "Not verified"; red "Does not meet". */
function MeetsPill({ meets }: { meets: TeamPerson['meets'] }) {
  return (
    <Pill tone={meets === 'yes' ? 'success' : meets === 'no' ? 'danger' : 'warn'} size="xs" title={MEETS_HINT[meets]}>
      {MEETS_LABEL[meets]}
    </Pill>
  )
}

/** "Not on the staff list" (and "Known from past bids" for someone with no staff folder). */
function StaffPills({ person: p }: { person: TeamPerson }) {
  return (
    <>
      {!p.onStaffList && (
        <Pill tone="warn" size="xs" title="Not confirmed as current staff: check before proposing">
          Not on the staff list
        </Pill>
      )}
      {p.source === 'bids' && (
        <Pill tone="neutral" size="xs" title="No staff folder: known only from the CVs in past bids">
          Known from past bids
        </Pill>
      )}
    </>
  )
}

/** Designation · department · location; long words wrap. */
function PersonMeta({ person: p, className = '' }: { person: TeamPerson; className?: string }) {
  const parts = [p.designation || 'Designation not on file', p.department, p.location].filter(Boolean)
  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-1.5 text-fg-muted ${className}`}>
      {parts.map((part, i) => (
        <span key={`${i}:${part}`} className="inline-flex min-w-0 items-center gap-x-1.5">
          {i > 0 && <Dot />}
          <span className="min-w-0 break-words">{part}</span>
        </span>
      ))}
    </div>
  )
}

/** Why the person fits, as ticks on the card. */
function ReasonTicks({ reasons }: { reasons: string[] }) {
  if (!reasons.length) return null
  return (
    <ul aria-label="Why they fit" className="mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] leading-snug text-fg-muted">
      {reasons.map((r, i) => (
        <li key={`${i}:${r}`} className="flex min-w-0 items-start gap-1 break-words">
          <Check size={11} className="mt-0.5 shrink-0 text-success-dot" aria-hidden />
          <span className="min-w-0">{r}</span>
        </li>
      ))}
    </ul>
  )
}

/** One fact line of a card: an icon, the fact, and what stands behind it. */
function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs">
      <span className="mt-px shrink-0 text-fg-subtle">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/**
 * One picked person: name with Meets, staff-list and "added by you" pills; designation; years with
 * their basis; degree and whether its proof is on file; the bids they were last proposed in; where
 * the CV comes from and the certificates on file (links only to the originals the service sends);
 * why they fit (ticks) and what does not (amber); Remove and Swap.
 */
export function PersonCard({
  person: p,
  pinned,
  busy,
  alternatives,
  onRemove,
  onSwap,
}: {
  person: TeamPerson
  pinned: boolean
  busy: boolean
  alternatives: TeamPerson[]
  onRemove: () => void
  onSwap: (personId: string) => void
}) {
  const [swapping, setSwapping] = useState(false)
  const swapId = useId()
  const card = useRef<HTMLElement>(null)
  const cvHref = safeHref(p.cv.url)
  const certificates = p.docs.filter((d) => d.kind !== 'cv')
  const closeSwap = () => {
    setSwapping(false)
    card.current?.querySelector<HTMLButtonElement>('[data-swap]')?.focus()
  }

  return (
    <article ref={card} className="min-w-0 rounded-lg border border-line-subtle bg-fill-1 p-3 sm:p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="min-w-0 break-words text-sm font-semibold leading-snug text-fg">{p.name}</h3>
        {pinned && (
          <Pill tone="brandtone" size="xs">
            Added by you
          </Pill>
        )}
        <MeetsPill meets={p.meets} />
        <StaffPills person={p} />
      </div>
      <PersonMeta person={p} className="mt-0.5 text-xs" />

      <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
        <Fact icon={<BriefcaseBusiness size={14} aria-hidden />}>
          <span className={p.years.value == null ? 'text-fg-subtle' : 'font-medium text-fg-strong'}>{yearsLabel(p.years)}</span>
          {p.years.basis && <span className="text-fg-subtle"> · {p.years.basis}</span>}
        </Fact>
        <Fact icon={<GraduationCap size={14} aria-hidden />}>
          {p.degree ? (
            <>
              <span className="break-words text-fg-strong">{p.degree.text}</span>
              {p.degree.proofed ? (
                <span className="ml-1 inline-flex items-center gap-0.5 text-tone-success-fg">
                  <BadgeCheck size={12} aria-hidden />
                  proof on file
                </span>
              ) : (
                <span className="text-fg-subtle"> · no proof on file</span>
              )}
            </>
          ) : (
            <span className="text-fg-subtle">Degree not on file</span>
          )}
        </Fact>
        <Fact icon={<FileUser size={14} aria-hidden />}>
          <span className={p.cv.source === 'none' ? 'font-medium text-tone-warn-fg' : 'text-fg-strong'} title={CV_HINT[p.cv.source]}>
            {CV_LABEL[p.cv.source]}
          </span>
          {cvHref && (
            <a href={cvHref} target="_blank" rel="noopener noreferrer" aria-label={`Open the CV of ${p.name} (opens in a new tab)`} className={`ml-1 ${LINK}`}>
              Open{p.cv.pages ? ` p. ${p.cv.pages}` : ''}
              <ExternalLink size={11} aria-hidden />
            </a>
          )}
        </Fact>
        <Fact icon={<History size={14} aria-hidden />}>
          <span className="text-fg-strong">{historyLabel(p.history.count)}</span>
          {p.history.last.length > 0 && (
            <ul aria-label="Last bids proposed in" className="mt-0.5 space-y-0.5 text-[11.5px] text-fg-muted">
              {p.history.last.map((b, i) => (
                <li key={`${i}:${b.tender}`} className="break-words">
                  {bidLineLabel(b)}
                </li>
              ))}
            </ul>
          )}
        </Fact>
      </div>

      {certificates.length > 0 && (
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="text-fg-subtle">On file:</span>
          {certificates.map((d, i) => {
            const href = safeHref(d.url)
            const name = d.title || docKindLabel(d.kind)
            return href ? (
              <a key={`${i}:${name}`} href={href} target="_blank" rel="noopener noreferrer" title={name} aria-label={`Open ${name} (opens in a new tab)`} className={LINK}>
                <span className="max-w-[16rem] truncate">{name}</span>
                <ExternalLink size={11} aria-hidden />
              </a>
            ) : (
              <span key={`${i}:${name}`} className="text-fg-muted" title="The original has not been uploaded">
                {name} <span className="text-fg-faint">(not stored)</span>
              </span>
            )
          })}
        </div>
      )}

      <ReasonTicks reasons={p.reasons} />
      <WarningList warnings={p.warnings} className="mt-1.5" />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {p.confidence && (
          <span className="text-[11px] text-fg-faint" title={CONFIDENCE_HINT}>
            {CONFIDENCE_LABEL[p.confidence]}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" aria-disabled={busy} onClick={() => !busy && onRemove()} aria-label={`Remove ${p.name}`} className={WAIT}>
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
            aria-label={`Swap ${p.name}`}
            className={WAIT}
          >
            <ArrowLeftRight size={13} aria-hidden />
            Swap
          </Button>
        </div>
      </div>
      {swapping && (
        <div id={swapId} role="group" aria-label={`Swap ${p.name} for`} onKeyDown={(e) => onEscape(e, closeSwap)} className="mt-2 rounded-lg border border-line bg-card p-1.5">
          <div className="px-1.5 pb-1 pt-0.5 text-[11px] text-fg-subtle">Put one of the alternatives in their place; the other picks stay</div>
          <ul>
            {alternatives.map((a, i) => (
              <li key={a.id}>
                <button
                  type="button"
                  autoFocus={i === 0}
                  onClick={() => {
                    setSwapping(false)
                    onSwap(a.id)
                  }}
                  className={`flex w-full min-w-0 items-start gap-3 rounded-md px-1.5 py-1.5 text-left transition hover:bg-fill-2 ${FOCUS}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-xs font-medium text-fg">{a.name}</span>
                    <PersonMeta person={a} className="text-[11px]" />
                  </span>
                  <span className="shrink-0 text-[11px] text-fg-muted">{MEETS_LABEL[a.meets]}</span>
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
 * One alternative: name, staff-list labels, designation, years and CV source, its warnings on
 * demand, and Add (the person joins the role's picks).
 */
export function AlternativeRow({ person: p, busy, onAdd }: { person: TeamPerson; busy: boolean; onAdd: () => void }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const n = p.warnings.length
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1.5 border-t border-line-subtle px-3 py-2.5 first:border-t-0">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 break-words text-[13px] font-medium text-fg-strong">{p.name}</span>
          <MeetsPill meets={p.meets} />
          <StaffPills person={p} />
        </div>
        <PersonMeta person={p} className="mt-0.5 text-[11px]" />
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-fg-subtle">
          <span>{yearsLabel(p.years)}</span>
          <Dot />
          <span className={p.cv.source === 'none' ? 'text-tone-warn-fg' : undefined}>{CV_LABEL[p.cv.source]}</span>
          {p.history.count > 0 && (
            <>
              <Dot />
              <span>{historyLabel(p.history.count)}</span>
            </>
          )}
        </div>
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
      <Button
        size="sm"
        variant="secondary"
        aria-disabled={busy}
        onClick={() => !busy && onAdd()}
        aria-label={`Add ${p.name}`}
        title="Add to the picks for this role"
        className={`shrink-0 ${WAIT}`}
      >
        <Plus size={13} aria-hidden />
        Add
      </Button>
    </li>
  )
}
