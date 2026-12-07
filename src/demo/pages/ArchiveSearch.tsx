import { Fragment, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Archive,
  Building2,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  FolderOpen,
  LoaderCircle,
  Lock,
  RefreshCw,
  Search,
  SearchX,
  ServerCrash,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
  WifiOff,
} from 'lucide-react'
import { HiveApiError, fetchArchiveFacets, fetchArchiveStatus, searchArchive } from '../api/client'
import type { ArchiveFacets, ArchiveHit, ArchiveSearchResult, ArchiveSource, ArchiveStatus } from '../api/types'
import { useData } from '../data/useData'
import {
  ARCHIVE_K,
  ARCHIVE_K_MAX,
  ARCHIVE_QUERY_MAX,
  ARCHIVE_ROLES,
  NO_FILTERS,
  activeFilterCount,
  archiveParams,
  buildSearchRequest,
  fmtCount,
  foldersInOrder,
  groupSources,
  highlightSegments,
  limitGroups,
  matchedBy,
  monthsNewestFirst,
  moreSourcesLabel,
  normalizeArchiveStatus,
  normalizeFacets,
  normalizeQuery,
  mergeSameText,
  normalizeSearchResult,
  noteFromStatus,
  outageFromError,
  outageFromStatus,
  pageRangeLabel,
  parseArchiveParams,
  passagePreview,
  plural,
  resultCountLabel,
  safeHref,
  searchKindHint,
  searchKindLabel,
  tidyPassage,
  transientFromError,
  withheldLabel,
  type ArchiveFilters,
  type ArchiveOutageKind,
  type ArchiveQueryState,
  type SourceGroup,
} from '../lib/archive'
import { DEMO_BASE } from '../routes'
import AiOrb from '../ui/AiOrb'
import { Button, ButtonLink, EmptyState, Pill } from '../ui/primitives'
import type { Tone } from '../ui/tones'

/**
 * Live mode: search everything the company holds (hive-intel's read-only
 * /api/archive), which the client knows as the Document Vault. The body checks
 * the archive's status first; when it
 * is off or out of reach (it sits on the office VPN) a calm notice with a retry
 * replaces the page. The submitted search and its filters live in the URL, so a
 * reload or a shared link lands on the same results. Logic is in lib/archive.ts.
 *
 * `ArchiveSearchBody` is the whole search experience and is embedded in the
 * Document Vault page (`embedded`: no page title, and other URL params such as
 * ?view= are kept). The default export is a thin page wrapper, used for the old
 * /demo/archive route in static mode, where it only shows a notice.
 */

interface Failure {
  status: number
  message: string
}
type Loaded<T> = { key: string; data: T; error?: undefined } | { key: string; data?: undefined; error: Failure }

const failureOf = (e: unknown): Failure =>
  e instanceof HiveApiError ? { status: e.status, message: e.message } : { status: 0, message: e instanceof Error ? e.message : String(e) }

const ROLE_TONE: Record<string, Tone> = {
  'tender-side': 'info',
  submitted: 'brandtone',
  presentation: 'accent',
  experience: 'mint',
  'work-order': 'success',
  empanelment: 'cool',
  vault: 'neutral',
  unsorted: 'neutral',
}

const OUTAGE_ICON: Record<ArchiveOutageKind, ReactNode> = {
  unreachable: <WifiOff size={18} />,
  'not-configured': <Unplug size={18} />,
  guard: <Lock size={18} />,
  unsupported: <Archive size={18} />,
}

const EXAMPLES = [
  'exhibition pavilion design and fabrication',
  'manpower deployment at the venue',
  'social media agency scope of work',
  'completion certificate for an event',
]

/** Source rows shown per result before "show more". */
const SOURCES_SHOWN = 4

const LABEL = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'
const FIELD =
  'w-full rounded-lg border border-line bg-fill-1 px-3 py-2 text-sm text-fg focus:border-brand-edge focus:outline-none focus:ring-2 focus:ring-brand-ring disabled:cursor-not-allowed disabled:text-fg-faint'
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'
/** Text-only buttons and links: at least 24px tall so they are not a tiny target. */
const TEXT_BTN = `inline-flex min-h-6 items-center gap-1 rounded-md text-xs font-medium text-brand transition ${FOCUS}`

export default function ArchiveSearch() {
  const { live } = useData()
  return live ? <ArchiveSearchBody /> : <ArchiveStaticNotice />
}

/** The URL params this body does not own (e.g. the vault's ?view=), carried through every search change. */
const FOREIGN_PARAMS = ['view'] as const

/** Order-insensitive form of a query string, to tell whether two searches are the same. */
const canonical = (p: URLSearchParams): string => [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('&')

/** Static walkthrough: nothing to search and nothing is fetched. */
function ArchiveStaticNotice() {
  return (
    <div className="mx-auto max-w-xl px-4 py-20">
      <EmptyState
        icon={<Archive size={22} />}
        title="Archive search is available with the live service"
        body="It reads the company's archive of past tenders through HIVE. This walkthrough runs on static data, so there is nothing to search here."
      />
      <div className="mt-4 flex justify-center">
        <ButtonLink to={DEMO_BASE} size="sm">
          Back to Command Center
        </ButtonLink>
      </div>
    </div>
  )
}

export function ArchiveSearchBody({ embedded = false }: { embedded?: boolean }) {
  const { categories: metaCategories } = useData()
  const [params, setParams] = useSearchParams()
  const paramString = params.toString()
  const view = useMemo(() => parseArchiveParams(new URLSearchParams(paramString)), [paramString])
  const request = useMemo(() => buildSearchRequest(view.q, view.filters, view.k), [view])

  // ── Status: is the archive there at all? ──
  const [statusNonce, setStatusNonce] = useState(0)
  const [statusRes, setStatusRes] = useState<Loaded<ArchiveStatus> | null>(null)
  useEffect(() => {
    let current = true
    const key = String(statusNonce)
    fetchArchiveStatus().then(
      (raw) => {
        if (current) setStatusRes({ key, data: normalizeArchiveStatus(raw) })
      },
      (e) => {
        if (current) setStatusRes({ key, error: failureOf(e) })
      },
    )
    return () => {
      current = false
    }
  }, [statusNonce])
  const statusChecking = statusRes?.key !== String(statusNonce)
  const status = statusRes?.data ?? null
  const statusOutage = status
    ? outageFromStatus(status)
    : statusRes?.error
      ? outageFromError(statusRes.error.status, statusRes.error.message)
      : null
  const statusFailure = statusRes?.error && !statusOutage ? statusRes.error : null
  const ready = status !== null && statusOutage === null

  // ── Facets: the filter options ──
  const [facetsNonce, setFacetsNonce] = useState(0)
  const [facetsRes, setFacetsRes] = useState<Loaded<ArchiveFacets> | null>(null)
  useEffect(() => {
    if (!ready) return
    let current = true
    const key = String(facetsNonce)
    fetchArchiveFacets().then(
      (raw) => {
        if (current) setFacetsRes({ key, data: normalizeFacets(raw) })
      },
      (e) => {
        if (current) setFacetsRes({ key, error: failureOf(e) })
      },
    )
    return () => {
      current = false
    }
  }, [ready, facetsNonce])
  const facets = facetsRes?.data ?? null
  const facetsLoading = ready && facetsRes?.key !== String(facetsNonce)
  const facetsOutage = facetsRes?.error ? outageFromError(facetsRes.error.status, facetsRes.error.message) : null
  const facetsFailure = facetsRes?.error && !facetsOutage ? facetsRes.error : null

  // ── Search ──
  const [searchNonce, setSearchNonce] = useState(0)
  const searchKey = request ? `${JSON.stringify(request)}#${searchNonce}` : null
  const [searchRes, setSearchRes] = useState<Loaded<ArchiveSearchResult> | null>(null)
  useEffect(() => {
    if (!request || !ready) return
    const key = `${JSON.stringify(request)}#${searchNonce}`
    const ctrl = new AbortController()
    searchArchive(request, ctrl.signal).then(
      (raw) => {
        if (!ctrl.signal.aborted) setSearchRes({ key, data: normalizeSearchResult(raw, request.q) })
      },
      (e) => {
        if (!ctrl.signal.aborted) setSearchRes({ key, error: failureOf(e) })
      },
    )
    return () => ctrl.abort()
  }, [request, ready, searchNonce])
  const current = searchRes && searchRes.key === searchKey ? searchRes : null
  const searching = searchKey !== null && ready && current === null
  // While a search runs, the previous answer stays on screen (dimmed), and a previous outage stays up.
  const onScreen = current ?? (searching ? searchRes : null)
  const searchOutage = onScreen?.error ? outageFromError(onScreen.error.status, onScreen.error.message) : null

  const outage = statusOutage ?? facetsOutage ?? searchOutage
  const retrying = statusChecking || searching || facetsLoading
  const retry = () => {
    setStatusNonce((n) => n + 1)
    setSearchNonce((n) => n + 1)
    if (!facets) setFacetsNonce((n) => n + 1)
  }

  // ── The search box (its text follows the URL on back / forward) ──
  const [draft, setDraft] = useState(view.q)
  const [seenQ, setSeenQ] = useState(view.q)
  if (seenQ !== view.q) {
    setSeenQ(view.q)
    if (normalizeQuery(draft) !== view.q) setDraft(view.q)
  }
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** Puts a search in the URL; the same search submitted again runs again. */
  const go = (next: ArchiveQueryState, opts: { replace: boolean; rerun?: boolean }) => {
    const p = archiveParams(next)
    FOREIGN_PARAMS.forEach((key) => {
      const v = params.get(key)
      if (v !== null) p.set(key, v)
    })
    if (canonical(p) === canonical(params)) {
      if (opts.rerun) setSearchNonce((n) => n + 1)
      return
    }
    setParams(p, { replace: opts.replace })
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    go({ ...view, q: draft, k: ARCHIVE_K }, { replace: false, rerun: true })
  }
  const searchFor = (q: string) => {
    setDraft(q)
    go({ ...view, q, k: ARCHIVE_K }, { replace: false, rerun: true })
  }
  const setFilters = (filters: ArchiveFilters) => go({ ...view, filters, k: ARCHIVE_K }, { replace: true })

  const categoryLabel = useMemo(() => {
    const m = new Map<string, string>()
    metaCategories.forEach((c) => m.set(c.id, c.label))
    facets?.categories.forEach((c) => m.set(c.id, c.label))
    return (id: string) => m.get(id) ?? id
  }, [metaCategories, facets])

  const [filtersOpen, setFiltersOpen] = useState(false)
  const active = activeFilterCount(view.filters)

  return (
    <div className={embedded ? '' : 'mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8'}>
      {embedded ? <EmbeddedSummary status={ready ? status : null} /> : <PageHeader status={ready ? status : null} />}

      {statusRes === null ? (
        <Connecting />
      ) : outage ? (
        <Notice
          icon={OUTAGE_ICON[outage.kind]}
          title={outage.title}
          body={outage.body}
          detail={outage.detail}
          retrying={retrying}
          onRetry={retry}
        />
      ) : statusFailure ? (
        <Notice
          icon={<ServerCrash size={18} />}
          title="Could not check the vault"
          body={statusFailure.message}
          retrying={statusChecking}
          onRetry={retry}
        />
      ) : (
        <>
          {status && noteFromStatus(status) && (
            <p role="note" className="mt-4 text-xs text-fg-subtle">
              {noteFromStatus(status)}
            </p>
          )}
          <form role="search" onSubmit={submit} className={embedded ? 'mt-3' : 'mt-6'}>
            <label htmlFor="archive-q" className="sr-only">
              Search the vault
            </label>
            <div className="flex items-center gap-2 rounded-2xl border border-line bg-card p-1.5 pl-4 transition focus-within:border-brand-edge focus-within:ring-2 focus-within:ring-brand-ring">
              <Search size={18} className="shrink-0 text-fg-faint" aria-hidden />
              <input
                id="archive-q"
                ref={inputRef}
                type="search"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={ARCHIVE_QUERY_MAX}
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                autoFocus={!view.q}
                placeholder="Search the vault: past tenders, our submissions, work orders…"
                className="h-10 min-w-0 flex-1 bg-transparent text-[15px] text-fg placeholder:text-fg-faint focus:outline-none"
              />
              <Button type="submit" variant="primary" className="shrink-0">
                {searching ? <LoaderCircle size={15} className="animate-spin" /> : <Search size={15} />}
                Search
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[11px] text-fg-subtle">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={12} className="shrink-0 text-success-dot" />
                Salary records are kept out of the vault search, and passages with pay details are withheld.
              </span>
              <span className="hidden sm:inline">
                Press <kbd className="rounded border border-line bg-fill-2 px-1 font-mono text-[10px] text-fg-muted">/</kbd> to search,{' '}
                <kbd className="rounded border border-line bg-fill-2 px-1 font-mono text-[10px] text-fg-muted">Enter</kbd> to run it
              </span>
            </div>
          </form>

          <div className="mt-4 lg:hidden">
            <Button size="sm" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen} aria-controls="archive-filters">
              <SlidersHorizontal size={13} />
              Filters{active > 0 ? ` (${active})` : ''}
              <ChevronDown size={13} className={`transition ${filtersOpen ? 'rotate-180' : ''}`} />
            </Button>
          </div>

          <div className="mt-4 grid gap-6 lg:mt-6 lg:grid-cols-[264px_minmax(0,1fr)]">
            <section
              id="archive-filters"
              aria-label="Filters"
              className={`${filtersOpen ? '' : 'hidden'} lg:sticky lg:top-20 lg:block lg:self-start`}
            >
              <FilterPanel
                filters={view.filters}
                onChange={setFilters}
                facets={facets}
                loading={facetsLoading && !facets}
                failed={facetsFailure !== null}
                onRetry={() => setFacetsNonce((n) => n + 1)}
                categoryOptions={metaCategories}
              />
            </section>

            <section aria-label="Results" className="min-w-0">
              <Results
                hasQuery={request !== null}
                current={current}
                previous={searchRes}
                searching={searching}
                k={view.k}
                filtersActive={active > 0}
                onClearFilters={() => setFilters(NO_FILTERS)}
                onMore={() => go({ ...view, k: ARCHIVE_K_MAX }, { replace: true })}
                onRetry={() => setSearchNonce((n) => n + 1)}
                onExample={searchFor}
                wordsOnly={status?.search === 'lexical'}
                categoryLabel={categoryLabel}
              />
            </section>
          </div>
        </>
      )}
    </div>
  )
}

// ── Page chrome ────────────────────────────────────────────────────────────

function PageHeader({ status }: { status: ArchiveStatus | null }) {
  const c = status?.counts ?? null
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Archive</div>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-fg">Past tenders and company papers</h1>
        <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">
          Search what the company has bid on before: tender documents, what we submitted, work orders and company papers.
          Every result quotes the passage and says where it sits, with a link to the original when one is stored.
        </p>
      </div>
      {status && (c || status.search) && (
        <div className="flex flex-wrap gap-1.5 lg:justify-end">
          {c && (
            <>
              <Pill tone="neutral">{plural(c.tenders, 'tender', 'tenders')}</Pill>
              <Pill tone="neutral" title={`${fmtCount(c.linkedFiles)} with a stored original`}>
                {plural(c.files, 'file', 'files')}
              </Pill>
              <Pill tone="neutral" title={`${fmtCount(c.texts)} distinct texts`}>
                {plural(c.passages, 'passage', 'passages')}
              </Pill>
            </>
          )}
          {status.search && (
            <Pill tone="brandtone" dot title={searchKindHint(status.search)}>
              {searchKindLabel(status.search)}
            </Pill>
          )}
        </div>
      )}
    </div>
  )
}

/** In the vault page the title and counts are above the tabs; this is only the search's own state. */
function EmbeddedSummary({ status }: { status: ArchiveStatus | null }) {
  if (!status?.search) return null
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-fg-subtle">
      <span>
        {status.counts ? `${plural(status.counts.passages, 'passage', 'passages')} searchable` : 'Searchable'}, quoted with the place they came from.
      </span>
      <Pill tone="brandtone" dot size="xs" title={searchKindHint(status.search)}>
        {searchKindLabel(status.search)}
      </Pill>
    </div>
  )
}

function Connecting() {
  return (
    <div className="mx-auto mt-14 flex max-w-xl flex-col items-center text-center" role="status">
      <AiOrb size={64} working />
      <div className="mt-4 text-sm font-medium text-fg">Connecting to the vault…</div>
      <div className="mt-1 text-xs text-fg-subtle">It sits on the office network, so this can take a few seconds.</div>
    </div>
  )
}

/** The full-page notice when the archive cannot be searched; Retry checks again. */
function Notice({
  icon,
  title,
  body,
  detail,
  retrying,
  onRetry,
}: {
  icon: ReactNode
  title: string
  body: string
  detail?: string | null
  retrying: boolean
  onRetry: () => void
}) {
  return (
    <div className="mx-auto mt-10 max-w-xl">
      <div className="rounded-3xl border border-line bg-card p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-fill-2 text-fg-muted">{icon}</span>
          <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2>
        </div>
        <p className="mt-4 text-sm text-fg-muted">{body}</p>
        {detail && (
          <div className="mt-3 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2 font-mono text-xs text-fg-subtle">
            <span className="text-fg-faint">HIVE said:</span> {detail}
          </div>
        )}
        <div className="mt-5 flex items-center gap-3">
          <Button variant="primary" onClick={onRetry} disabled={retrying}>
            {retrying ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            {retrying ? 'Checking…' : 'Retry'}
          </Button>
          <span role="status" className="text-xs text-fg-subtle">
            {retrying ? 'Checking the vault…' : ''}
          </span>
        </div>
      </div>
    </div>
  )
}

// ── Filters ────────────────────────────────────────────────────────────────

function CheckRow({
  checked,
  onChange,
  label,
  count,
  countOf,
  loading,
}: {
  checked: boolean
  onChange: (on: boolean) => void
  label: string
  count?: number | null
  /** What the count counts, for its tooltip: ['file', 'files']. */
  countOf?: readonly [string, string]
  loading?: boolean
}) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-[13px] transition hover:bg-fill-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-ring lg:min-h-7">
      <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden
        className={`grid h-4 w-4 shrink-0 place-items-center rounded border transition ${
          checked ? 'border-transparent bg-brand text-white' : 'border-line-strong bg-surface'
        }`}
      >
        {checked && <Check size={11} strokeWidth={3} />}
      </span>
      <span className={`min-w-0 flex-1 truncate ${checked ? 'font-medium text-fg' : 'text-fg-muted'}`} title={label}>
        {label}
      </span>
      {typeof count === 'number' ? (
        <span className="shrink-0 font-mono text-[11px] text-fg-subtle" title={countOf ? plural(count, countOf[0], countOf[1]) : undefined}>
          {fmtCount(count)}
        </span>
      ) : loading ? (
        <span className="ti-shimmer h-3 w-8 shrink-0 rounded" aria-hidden />
      ) : null}
    </label>
  )
}

const toggled = (ids: string[], id: string, on: boolean) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id))

const FILES = ['file', 'files'] as const
const TENDERS = ['past tender', 'past tenders'] as const

function FilterPanel({
  filters,
  onChange,
  facets,
  loading,
  failed,
  onRetry,
  categoryOptions,
}: {
  filters: ArchiveFilters
  onChange: (f: ArchiveFilters) => void
  facets: ArchiveFacets | null
  loading: boolean
  failed: boolean
  onRetry: () => void
  categoryOptions: { id: string; label: string }[]
}) {
  // Rows render before the facets land (labels known, counts pending) so nothing moves when they arrive.
  const roles: { id: string; label: string; files: number | null }[] = facets?.roles.length
    ? facets.roles
    : ARCHIVE_ROLES.map((r) => ({ ...r, files: null }))
  const categories: { id: string; label: string; tenders: number | null }[] = facets?.categories.length
    ? facets.categories
    : categoryOptions.map((c) => ({ ...c, tenders: null }))
  const months = facets ? monthsNewestFirst(facets.months) : []
  const month = months.find((m) => m.month === filters.month) ?? null
  const tenders = month ? foldersInOrder(month.tenders) : []
  const active = activeFilterCount(filters)

  return (
    // On a wide screen the panel sticks beside the results; when it is taller than the window it scrolls inside its own frame.
    <div className="scrollbar-themed rounded-2xl border border-line bg-card p-3 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
      <div className="flex h-7 items-center justify-between gap-2 px-1">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-fg">
          <SlidersHorizontal size={14} className="text-brand" aria-hidden />
          Filters
          {active > 0 && (
            <span className="rounded-full bg-brand-soft px-1.5 py-px text-[11px] font-semibold text-brand">
              {active}
              <span className="sr-only"> on</span>
            </span>
          )}
        </span>
        {active > 0 && (
          <button type="button" onClick={() => onChange(NO_FILTERS)} className={`${TEXT_BTN} px-2 hover:bg-brand-soft`}>
            Clear all
          </button>
        )}
      </div>

      {failed && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-line-subtle bg-fill-1 py-1 pl-2.5 pr-1 text-xs text-fg-muted">
          <span className="min-w-0 flex-1">Filter options did not load.</span>
          <button type="button" onClick={onRetry} className={`${TEXT_BTN} shrink-0 px-1.5 hover:bg-brand-soft`}>
            Retry
          </button>
        </div>
      )}

      <fieldset className="mt-3">
        <legend className={`px-1 ${LABEL}`}>Document type</legend>
        <div className="mt-1.5 space-y-0.5">
          {roles.map((r) => (
            <CheckRow
              key={r.id}
              label={r.label}
              count={r.files}
              countOf={FILES}
              loading={loading}
              checked={filters.roles.includes(r.id)}
              onChange={(on) => onChange({ ...filters, roles: toggled(filters.roles, r.id, on) })}
            />
          ))}
        </div>
      </fieldset>

      <div className="ti-hairline my-3 lg:my-2" />

      <fieldset className="space-y-2.5 px-1">
        <legend className={LABEL}>Past tender</legend>
        <label className="mt-1.5 block">
          <span className="mb-1 block text-xs text-fg-subtle">Month</span>
          <select
            value={filters.month}
            onChange={(e) => onChange({ ...filters, month: e.target.value, tenderFolder: '' })}
            disabled={!facets && !filters.month}
            className={FIELD}
          >
            <option value="">{facets ? 'Any month' : loading ? 'Loading months…' : 'Any month'}</option>
            {months.map((m) => (
              <option key={m.month} value={m.month}>
                {m.month} · {plural(m.tenders.length, 'tender', 'tenders')}
              </option>
            ))}
            {filters.month && !month && <option value={filters.month}>{filters.month}</option>}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-fg-subtle">Tender</span>
          <select
            value={filters.month ? filters.tenderFolder : ''}
            onChange={(e) => onChange({ ...filters, tenderFolder: e.target.value })}
            disabled={!filters.month || (!month && !filters.tenderFolder)}
            className={FIELD}
          >
            <option value="">{filters.month ? `Any tender in ${filters.month}` : 'Pick a month first'}</option>
            {tenders.map((t) => (
              <option key={t.folder} value={t.folder}>
                {t.folder}
              </option>
            ))}
            {filters.month && filters.tenderFolder && !tenders.some((t) => t.folder === filters.tenderFolder) && (
              <option value={filters.tenderFolder}>{filters.tenderFolder}</option>
            )}
          </select>
        </label>
      </fieldset>

      <div className="ti-hairline my-3 lg:my-2" />

      <fieldset>
        <legend className={`px-1 ${LABEL}`}>Category</legend>
        <div className="mt-0.5 px-1 text-[11px] text-fg-subtle">Kieth's pick for each past tender</div>
        <div className="mt-1.5 space-y-0.5">
          {categories.length === 0 && loading
            ? [0, 1, 2].map((i) => <div key={i} className="ti-shimmer mx-2 my-2 h-4 rounded" aria-hidden />)
            : categories.map((c) => (
                <CheckRow
                  key={c.id}
                  label={c.label}
                  count={c.tenders}
                  countOf={TENDERS}
                  loading={loading}
                  checked={filters.categories.includes(c.id)}
                  onChange={(on) => onChange({ ...filters, categories: toggled(filters.categories, c.id, on) })}
                />
              ))}
        </div>
      </fieldset>

      <div className="ti-hairline my-3 lg:my-2" />

      <CheckRow
        label="With a stored original only"
        checked={filters.linkedOnly}
        onChange={(on) => onChange({ ...filters, linkedOnly: on })}
      />
      <div className="px-2 pb-1 pl-8 text-[11px] text-fg-subtle">Files you can open from the result</div>
    </div>
  )
}

// ── Results ────────────────────────────────────────────────────────────────

/** The results column: intro, loading, error, empty, or the list. Exported for the render test. */
export function Results({
  hasQuery,
  current,
  previous,
  searching,
  k,
  filtersActive,
  onClearFilters,
  onMore,
  onRetry,
  onExample,
  wordsOnly = false,
  categoryLabel,
}: {
  hasQuery: boolean
  current: Loaded<ArchiveSearchResult> | null
  previous: Loaded<ArchiveSearchResult> | null
  searching: boolean
  k: number
  filtersActive: boolean
  onClearFilters: () => void
  onMore: () => void
  onRetry: () => void
  onExample: (q: string) => void
  /** The service is matching by words only (no meaning search right now). */
  wordsOnly?: boolean
  categoryLabel: (id: string) => string
}) {
  if (!hasQuery) return <Intro onExample={onExample} wordsOnly={wordsOnly} />

  const data = current?.data ?? (searching ? previous?.data : undefined)
  if (!data) {
    if (current?.error) {
      const slow = transientFromError(current.error.status, current.error.message)
      return (
        <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-tone-danger-bd bg-card p-4 sm:p-5" role="alert">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg">
            <ServerCrash size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-fg">{slow ? slow.title : 'The search did not go through'}</div>
            <div className="mt-0.5 text-xs text-fg-muted">{slow ? slow.body : current.error.message}</div>
          </div>
          <Button size="sm" onClick={onRetry}>
            <RefreshCw size={13} />
            Retry
          </Button>
        </div>
      )
    }
    return (
      <div aria-busy="true">
        {/* Same height as the count line that replaces it, so the cards below do not jump. */}
        <div className="flex min-h-6 items-center gap-2 text-sm text-fg-muted" role="status">
          <LoaderCircle size={14} className="shrink-0 animate-spin text-brand" aria-hidden />
          Searching the vault…
        </div>
        <div className="mt-3 space-y-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ti-shimmer h-40 rounded-2xl" />
          ))}
        </div>
      </div>
    )
  }

  const withheld = withheldLabel(data.withheld)
  const canMore = !searching && data.hits.length >= k && k < ARCHIVE_K_MAX
  // the same passage copied into two files is listed once, with both places under it
  const hits = mergeSameText(data.hits)
  return (
    <div aria-busy={searching}>
      <div className="flex min-h-6 flex-wrap items-center gap-x-2.5 gap-y-1.5" role="status" aria-live="polite">
        <span className="text-sm text-fg">
          <span className="font-semibold">{resultCountLabel(hits.length, data.hits.length >= k ? hits.length : Infinity)}</span>
          <span className="text-fg-muted"> for “{data.query}”</span>
        </span>
        <Pill tone="brandtone" size="xs" title={searchKindHint(data.search)}>
          {searchKindLabel(data.search)}
        </Pill>
        {withheld && (
          <Pill tone="warn" size="xs" title="Passages that look like payslips, salary sheets or PF / ESI contribution lists are never shown">
            <ShieldCheck size={10} />
            {withheld}
          </Pill>
        )}
        {searching && (
          <span className="inline-flex items-center gap-1 text-xs text-fg-subtle">
            <LoaderCircle size={12} className="animate-spin" />
            Updating…
          </span>
        )}
      </div>

      {data.hits.length === 0 ? (
        <EmptyState
          className="mt-3"
          icon={<SearchX size={22} />}
          title="Nothing in the vault matches"
          body={
            <>
              {filtersActive ? 'Try fewer words, or clear the filters.' : 'Try different or fewer words.'}
              {filtersActive && (
                <span className="mt-3 flex justify-center">
                  <Button size="sm" onClick={onClearFilters}>
                    Clear filters
                  </Button>
                </span>
              )}
            </>
          }
        />
      ) : (
        <ol className={`mt-3 space-y-3 transition-opacity ${searching ? 'opacity-60' : ''}`}>
          {hits.map((hit, i) => (
            <li key={hit.textHash || i}>
              <ResultCard hit={hit} query={data.query} categoryLabel={categoryLabel} />
            </li>
          ))}
        </ol>
      )}

      {canMore && (
        <div className="mt-4 flex justify-center">
          <Button onClick={onMore}>Show more results</Button>
        </div>
      )}
      {!searching && data.hits.length >= ARCHIVE_K_MAX && (
        <p className="mt-4 text-center text-xs text-fg-subtle">
          Showing the top {ARCHIVE_K_MAX}. Add words or filters to reach others.
        </p>
      )}
    </div>
  )
}

function Intro({ onExample, wordsOnly }: { onExample: (q: string) => void; wordsOnly: boolean }) {
  return (
    <div className="rounded-2xl border border-dashed border-line px-6 py-10 text-center">
      <Archive size={22} className="mx-auto text-fg-faint" />
      <div className="mt-3 text-sm font-medium text-fg">Search everything the company has bid on</div>
      <p className="mx-auto mt-1 max-w-md text-xs text-fg-subtle">
        {wordsOnly
          ? 'Type the words you expect to find in the document. Right now HIVE matches by words only, and the filters narrow it to a document type, a past tender or a category.'
          : 'Type what you are looking for in your own words. HIVE finds passages that match the meaning as well as the words, and the filters narrow it to a document type, a past tender or a category.'}
      </p>
      <div className="mt-5 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Try</div>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        {EXAMPLES.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onExample(q)}
            className={`rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg-muted transition hover:border-line-strong hover:text-fg ${FOCUS}`}
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  )
}

/** One passage and the places it sits in. Exported for the render test. */
export function ResultCard({ hit, query, categoryLabel }: { hit: ArchiveHit; query: string; categoryLabel: (id: string) => string }) {
  const groups = useMemo(() => groupSources(hit.sources), [hit.sources])
  const [allPlaces, setAllPlaces] = useState(false)
  const limited = limitGroups(groups, SOURCES_SHOWN)
  const shown = allPlaces ? groups : limited.groups
  const more = moreSourcesLabel(hit.moreSources)
  const how = matchedBy(hit)
  return (
    <article className="min-w-0 rounded-2xl border border-line bg-card p-4 sm:p-5">
      <PassageText text={hit.text} query={query} />
      <div className="mt-3 border-t border-line-subtle pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className={LABEL}>Found in</span>
          {how && <span className="text-[11px] text-fg-subtle">{how}</span>}
        </div>
        {shown.length === 0 ? (
          <div className="text-xs text-fg-subtle">The places this passage sits in are not listed.</div>
        ) : (
          <div className="space-y-2">
            {shown.map((g) => (
              <SourceGroupView key={g.key} group={g} categoryLabel={categoryLabel} />
            ))}
          </div>
        )}
        {(limited.hidden > 0 || more) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
            {limited.hidden > 0 && (
              <button
                type="button"
                onClick={() => setAllPlaces((v) => !v)}
                aria-expanded={allPlaces}
                className={`${TEXT_BTN} hover:underline`}
              >
                {allPlaces ? 'Show fewer places' : `Show ${limited.hidden} more ${limited.hidden === 1 ? 'place' : 'places'}`}
              </button>
            )}
            {more && (
              <span className="text-fg-subtle" title="The vault holds this passage in more places than it lists here">
                {more}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

/** The passage, clamped to five lines with an expand control; query words are marked. */
function PassageText({ text, query }: { text: string; query: string }) {
  const id = useId()
  const tidy = useMemo(() => tidyPassage(text), [text])
  const preview = useMemo(() => passagePreview(tidy), [tidy])
  const [open, setOpen] = useState(false)
  // Collapsed, blank lines are dropped so the five lines carry text, not a lone "…".
  const shown = open ? tidy : preview
  const segments = useMemo(() => highlightSegments(shown, query), [shown, query])
  const ref = useRef<HTMLDivElement>(null)
  // A first guess from the length; the observer corrects it once the text is laid out.
  const [clipped, setClipped] = useState(() => preview.length > 420 || preview.split('\n').length > 5)
  useEffect(() => {
    const el = ref.current
    if (!el || open || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setClipped(el.scrollHeight > el.clientHeight + 1))
    ro.observe(el)
    return () => ro.disconnect()
  }, [open, preview])
  return (
    <div className="min-w-0">
      <div
        id={id}
        ref={ref}
        className={`whitespace-pre-line break-words text-sm leading-relaxed text-fg-strong ${open ? '' : 'line-clamp-5'}`}
      >
        {segments.map((s, i) =>
          s.hit ? (
            <mark key={i} className="rounded-sm bg-brand-soft px-px text-fg">
              {s.text}
            </mark>
          ) : (
            <Fragment key={i}>{s.text}</Fragment>
          ),
        )}
      </div>
      {(clipped || open) && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
          className={`${TEXT_BTN} -mb-1 mt-1 hover:underline`}
        >
          {open ? 'Show less' : 'Show full passage'}
          <ChevronDown size={12} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      )}
    </div>
  )
}

function SourceGroupView({ group, categoryLabel }: { group: SourceGroup; categoryLabel: (id: string) => string }) {
  return (
    <div className="rounded-xl border border-line-subtle bg-fill-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pt-2.5 text-xs">
        {group.kind === 'tender' ? (
          <FolderOpen size={13} className="shrink-0 text-brand" aria-hidden />
        ) : (
          <Building2 size={13} className="shrink-0 text-fg-subtle" aria-hidden />
        )}
        {/* The tender (or kind of paper) is the heading of its files, so it outweighs them. */}
        <span className="min-w-0 max-w-full truncate text-[13px] font-semibold text-fg" title={group.title}>
          {group.title}
        </span>
        {group.month && <span className="shrink-0 text-fg-subtle">· {group.month}</span>}
        {group.categories.map((id) => (
          <Pill key={id} tone="neutral" size="xs">
            {categoryLabel(id)}
          </Pill>
        ))}
      </div>
      <ul className="px-1.5 pb-1.5 pt-1">
        {group.sources.map((s, i) => (
          <SourceRow key={`${s.passageId}:${s.sha256}:${s.role}:${i}`} source={s} showCategory={group.kind === 'papers'} />
        ))}
      </ul>
    </div>
  )
}

function SourceRow({ source: s, showCategory }: { source: ArchiveSource; showCategory: boolean }) {
  const pages = pageRangeLabel(s.startPage, s.endPage)
  const href = safeHref(s.url)
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-1.5 py-1 transition-colors hover:bg-fill-4 sm:flex-nowrap">
      <FileText size={14} className="shrink-0 text-fg-faint" aria-hidden />
      {/* On a narrow screen the name keeps the line and the details wrap under it. */}
      <span className="min-w-0 flex-1 basis-48 truncate text-[13px] text-fg sm:basis-auto" title={s.fileName}>
        {s.fileName}
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 pl-5 sm:pl-0">
        <Pill tone={ROLE_TONE[s.role] ?? 'neutral'} size="xs">
          {s.roleLabel}
        </Pill>
        {showCategory && s.category && <span className="text-[11px] text-fg-subtle">{s.category}</span>}
        {pages && (
          <span className="font-mono text-[11px] text-fg-subtle" title={s.filePages ? `${pages} of ${s.filePages}` : undefined}>
            {pages}
          </span>
        )}
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open original: ${s.fileName}${pages ? `, ${pages}` : ''} (opens in a new tab)`}
            className={`${TEXT_BTN} px-1.5 hover:bg-brand-soft`}
          >
            Open original
            <ExternalLink size={11} aria-hidden />
          </a>
        ) : (
          <span className="inline-flex min-h-6 items-center px-1.5 text-[11px] text-fg-subtle" title="The original of this file has not been uploaded">
            original not stored
          </span>
        )}
      </span>
    </li>
  )
}
