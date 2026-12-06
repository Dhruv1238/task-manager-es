import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RefreshCw, ServerCrash } from 'lucide-react'
import {
  fetchCompany,
  fetchExperience,
  fetchFeed,
  fetchGaps,
  fetchMeta,
  fetchTender,
  fetchTenders,
} from '../api/client'
import { HIVE_API, LIVE } from '../api/config'
import {
  assessmentVersions,
  isRunActive,
  normalizeCategories,
  type CategoryOption,
  type TenderDetail,
  type TenderSummary,
} from '../api/types'
import { setDemoNow } from '../lib/clock'
import { refreshedExtras, useWatchPackInputs } from '../live/packFileState'
import { useDemoStore } from '../state/store'
import AiOrb from '../ui/AiOrb'
import { Button } from '../ui/primitives'
import type { CompanyProfile, Experience, FeedItem, Gaps, TenderBundle } from './types'
import { DataCtx, NO_EXTRAS, STATIC_DATA, useData, type DemoData, type TenderExtras } from './useData'

interface Snapshot {
  now: Date
  clockFrozen: boolean
  /** Live: the service has a company logo for the pack letterhead. */
  brandLogo: boolean
  /** The company's tender categories (empty when the service predates them). */
  categories: CategoryOption[]
  feed: FeedItem[]
  summaries: TenderSummary[]
  /** slug → bundle, for tenders the service reports as 'ready'. */
  bundles: Record<string, TenderBundle>
  /** slug → questions / facts / versions / pack, for every tender whose detail was read. */
  extras: Record<string, TenderExtras>
  company: CompanyProfile
  experience: Experience
  gaps: Gaps
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** `/api/meta` categories, read defensively: well-formed {id, label} entries only, in the service's order. */
function categoryOptions(v: unknown): CategoryOption[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((c) =>
    c && typeof c === 'object' && typeof c.id === 'string' && typeof c.label === 'string' && c.id && c.label
      ? [{ id: c.id, label: c.label }]
      : [],
  )
}

/** The feedback-loop fields of a detail; each is optional so an older service yields empty lists. */
function extrasOf(d: TenderDetail): TenderExtras {
  return {
    questions: Array.isArray(d.questions) ? d.questions : [],
    facts: Array.isArray(d.facts) ? d.facts : [],
    versions: assessmentVersions(d),
    pack:
      d.pack && Array.isArray(d.pack.order)
        ? { order: d.pack.order, approved: d.pack.approved ?? [], uploads: d.pack.uploads ?? {} }
        : null,
    gate: d.gate ?? null,
    outcome: d.outcome && typeof d.outcome === 'object' && d.outcome.result ? d.outcome : null,
    lessons: Array.isArray(d.lessons) ? d.lessons : [],
    packFiles: d.packFiles && typeof d.packFiles === 'object' && d.packFiles.generatedAt ? d.packFiles : null,
    documents: Array.isArray(d.documents) ? d.documents.filter((x) => x && x.content && x.status !== 'superseded') : [],
    checklist: null,
    categories: normalizeCategories(d.categories),
  }
}

interface Loaded {
  bundle: TenderBundle | null
  extras: TenderExtras | null
}

/** Full report + assessment for each slug; a slug that fails or is still partial has a null bundle. */
async function loadBundles(slugs: string[]): Promise<Record<string, Loaded>> {
  const rows = await Promise.all(
    slugs.map(async (slug): Promise<[string, Loaded]> => {
      try {
        const d = await fetchTender(slug)
        return [
          slug,
          {
            bundle: d.report && d.assessment ? { feed: d.feed, report: d.report, assessment: d.assessment } : null,
            extras: extrasOf(d),
          },
        ]
      } catch {
        return [slug, { bundle: null, extras: null }]
      }
    }),
  )
  return Object.fromEntries(rows)
}

const readySlugs = (summaries: TenderSummary[]) =>
  summaries.filter((s) => s.kind === 'tender' && s.status === 'ready').map((s) => s.slug)

const POLL_MS = 5000

/** Everything a live page needs: meta (clock), feed, tender list, profile, and a bundle per ready tender. */
async function fetchSnapshot(): Promise<Snapshot> {
  const [meta, feed, summaries, company, experience, gaps] = await Promise.all([
    fetchMeta(),
    fetchFeed(),
    fetchTenders(),
    fetchCompany(),
    fetchExperience(),
    fetchGaps(),
  ])
  const found = await loadBundles(readySlugs(summaries))
  const bundles: Record<string, TenderBundle> = {}
  const extras: Record<string, TenderExtras> = {}
  Object.entries(found).forEach(([slug, l]) => {
    if (l.bundle) bundles[slug] = l.bundle
    if (l.extras) extras[slug] = l.extras
  })
  return {
    now: new Date(meta.now),
    clockFrozen: Boolean(meta.frozenClock),
    brandLogo: Boolean(meta.brandLogo),
    categories: categoryOptions(meta.categories),
    feed,
    summaries,
    bundles,
    extras,
    company,
    experience,
    gaps,
  }
}

function LiveDataProvider({ children }: { children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const snapRef = useRef<Snapshot | null>(null)
  useEffect(() => {
    snapRef.current = snap
  }, [snap])

  const apply = useCallback((next: Snapshot) => {
    // Before the state lands, so the first render of every page already counts from the service clock.
    setDemoNow(next.now)
    setSnap(next)
    setError(null)
    setLoading(false)
  }, [])
  const fail = useCallback((e: unknown) => {
    setError(message(e))
    setLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchSnapshot().then(
      (next) => !cancelled && apply(next),
      (e) => !cancelled && fail(e),
    )
    return () => {
      cancelled = true
    }
  }, [apply, fail])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      apply(await fetchSnapshot())
    } catch (e) {
      fail(e)
    }
  }, [apply, fail])

  /** Re-reads the feed + tender list; re-fetches the bundle of every tender whose status moved (or `force`). */
  const syncList = useCallback(async (force: string[] = []) => {
    const [feed, summaries] = await Promise.all([fetchFeed(), fetchTenders()])
    const prev = snapRef.current?.summaries ?? []
    const moved = summaries.filter((s) => {
      const p = prev.find((x) => x.slug === s.slug)
      return force.includes(s.slug) || !p || p.status !== s.status || p.updatedAt !== s.updatedAt
    })
    const found = await loadBundles(readySlugs(moved))
    setSnap((cur) => {
      if (!cur) return cur
      const bundles = { ...cur.bundles }
      const extras = { ...cur.extras }
      moved.forEach((s) => {
        const b = found[s.slug]?.bundle
        if (b) bundles[s.slug] = b
        else delete bundles[s.slug]
        const x = found[s.slug]?.extras
        if (x) extras[s.slug] = refreshedExtras(cur.extras[s.slug], x)
      })
      Object.keys(bundles).forEach((slug) => {
        if (!summaries.some((s) => s.slug === slug)) delete bundles[slug]
      })
      return { ...cur, feed, summaries, bundles, extras }
    })
  }, [])

  const refreshTender = useCallback(
    async (slug: string) => {
      try {
        await syncList([slug])
        setError(null)
      } catch (e) {
        setError(message(e))
      }
    },
    [syncList],
  )

  const patchExtras = useCallback((slug: string, fn: (x: TenderExtras) => TenderExtras) => {
    setSnap((cur) => {
      if (!cur) return cur
      const prev = cur.extras[slug] ?? NO_EXTRAS
      return { ...cur, extras: { ...cur.extras, [slug]: fn(prev) } }
    })
  }, [])

  // While any run is active, keep the feed and status chips current.
  const active = snap?.summaries.some((s) => s.status === 'running' || isRunActive(s.latestRun)) ?? false
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      syncList().catch(() => {
        // transient — the next tick retries
      })
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [active, syncList])

  const value = useMemo<DemoData>(() => {
    const feed = snap?.feed ?? []
    const map = snap?.bundles ?? {}
    const extras = snap?.extras ?? {}
    const bundles = feed.flatMap((f) => (map[f.id] ? [map[f.id]] : []))
    const summaries = snap?.summaries ?? []
    return {
      live: true,
      now: snap?.now ?? STATIC_DATA.now,
      clockFrozen: snap?.clockFrozen ?? false,
      brandLogo: snap?.brandLogo ?? false,
      categories: snap?.categories ?? [],
      feed,
      bundles,
      getBundle: (id) => (id ? map[id] : undefined),
      getFeedItem: (id) => feed.find((f) => f.id === id),
      getSummary: (id) => summaries.find((s) => s.slug === id),
      // Placeholders until the first load lands; DataGate keeps pages from rendering before then.
      company: snap?.company ?? STATIC_DATA.company,
      experience: snap?.experience ?? STATIC_DATA.experience,
      gaps: snap?.gaps ?? STATIC_DATA.gaps,
      summaries,
      loaded: snap !== null,
      loading,
      error,
      refresh,
      refreshTender,
      getExtras: (id) => (id ? extras[id] : undefined),
      patchExtras,
    }
  }, [snap, loading, error, refresh, refreshTender, patchExtras])

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>
}

/** Static mode: the bundled JSON, synchronously, no fetches. Live mode: the hive-intel service. */
export function DataProvider({ children }: { children: ReactNode }) {
  if (LIVE) return <LiveDataProvider>{children}</LiveDataProvider>
  return <DataCtx.Provider value={STATIC_DATA}>{children}</DataCtx.Provider>
}

/**
 * Holds the pages back until the first live load lands (loading orb, or an
 * error panel with the API URL and a retry). A refresh that fails later keeps
 * the pages up and shows a slim banner instead. Static mode renders straight through.
 */
export function DataGate({ children }: { children: ReactNode }) {
  const { live, loaded, loading, error, refresh } = useData()
  if (!live) return <>{children}</>

  if (!loaded) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        {error && !loading ? (
          <div className="rounded-3xl border border-tone-danger-bd bg-card p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg">
                <ServerCrash size={18} />
              </span>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-tone-danger-fg">Live mode</div>
                <h2 className="text-lg font-semibold tracking-tight text-fg">Could not reach the HIVE service</h2>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2 font-mono text-xs text-fg-muted">{HIVE_API}</div>
            <p className="mt-3 text-sm text-fg-muted">{error}</p>
            <p className="mt-2 text-xs text-fg-subtle">
              Start the service (<span className="font-mono">uv run uvicorn app.main:app --port 8000</span> in hive-intel), or
              unset <span className="font-mono">VITE_HIVE_AI_URL</span> for the static walkthrough.
            </p>
            <Button variant="primary" className="mt-5" onClick={() => void refresh()}>
              <RefreshCw size={15} />
              Retry
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <AiOrb size={84} working />
            <div className="mt-5 text-sm font-medium text-fg">Connecting to HIVE…</div>
            <div className="mt-1 font-mono text-xs text-fg-subtle">{HIVE_API}</div>
            <div className="mt-8 grid w-full gap-3">
              <div className="ti-shimmer h-20 rounded-2xl" />
              <div className="ti-shimmer h-20 rounded-2xl" />
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {error && (
        <div className="mx-auto mt-4 flex max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex w-full flex-wrap items-center gap-3 rounded-xl border border-tone-danger-bd bg-tone-danger-bg px-4 py-2.5 text-xs text-tone-danger-fg">
            <ServerCrash size={14} />
            <span className="min-w-0 flex-1">
              Lost contact with <span className="font-mono">{HIVE_API}</span> — {error}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Retry
            </Button>
          </div>
        </div>
      )}
      {children}
    </>
  )
}

/**
 * Live mode: a tender the service already analysed counts as analysed in the
 * walkthrough store too, so every page that reads `store.tender(id).status`
 * treats it as "Report ready". markAnalyzed only promotes new/analyzing, so a
 * tender further along (tasks live, submitted, an outcome) is left alone.
 */
export function LiveStoreSync() {
  const { live, summaries } = useData()
  const store = useDemoStore()
  // and, from the first load on, what each tender's bid pack file is made from (drafts, stored files, report)
  useWatchPackInputs()
  useEffect(() => {
    if (!live) return
    summaries.forEach((s) => {
      if (s.kind !== 'tender' || s.status !== 'ready' || isRunActive(s.latestRun)) return
      const status = store.tender(s.slug).status
      if (status === 'new' || status === 'analyzing') store.markAnalyzed(s.slug)
    })
  }, [live, summaries, store])
  return null
}
