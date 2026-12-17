import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FolderSearch,
  Layers,
  ListChecks,
  ListTodo,
  Play,
  Radar,
  RotateCcw,
  ScanText,
  ShieldCheck,
  SkipForward,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { isRunActive, type TenderSummary } from '../api/types'
import { submissionDeadline } from '../data'
import type { FeedItem, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { type Finding } from '../engine/runScript'
import { useRun } from '../engine/useRun'
import { fmtDate, refLabel } from '../lib/format'
import { keptPartsLine, runFailure } from '../lib/runFailure'
import { useTenderExtras } from '../live/feedback'
import { useDemoStore } from '../state/store'
import AiOrb from '../ui/AiOrb'
import PipelineStepper, { type StepDef } from '../ui/PipelineStepper'
import TypewriterLog from '../ui/TypewriterLog'
import {
  Button,
  ButtonLink,
  ClauseChip,
  ConfirmButton,
  Countdown,
  EmptyState,
  Meter,
  Pill,
  SourceBadge,
  VerdictBadge,
} from '../ui/primitives'
import { verdictTone, PILL } from '../ui/tones'
import { useToast } from '../ui/useToast'
import { SectionNav, SectionProvider } from '../ui/sections'
import OverviewTab from '../report/OverviewTab'
import EligibilityTab from '../report/EligibilityTab'
import DocumentsTab from '../report/DocumentsTab'
import ScopeTab from '../report/ScopeTab'
import FinancialsTab from '../report/FinancialsTab'
import RisksTab from '../report/RisksTab'
import PlanTab from '../report/PlanTab'
import { DEMO_BASE } from '../routes'

const STEPS: StepDef[] = [
  // Short names: seven of these share one row in the run view.
  { id: 'ingest', label: 'Get tender', icon: Radar, hint: 'Fetching the listing and files' },
  { id: 'parse', label: 'Read pages', icon: ScanText, hint: 'Reading every page' },
  { id: 'extract', label: 'Fill report', icon: ListChecks, hint: 'Filling the 19 sections' },
  { id: 'match', label: 'Find documents', icon: FolderSearch, hint: 'Looking in the vault' },
  { id: 'eligibility', label: 'Eligibility', icon: ShieldCheck, hint: 'Checking each clause' },
  { id: 'classify', label: 'Pick vertical', icon: Layers, hint: 'Vertical and work types' },
  { id: 'plan', label: 'Plan work', icon: ListTodo, hint: 'Tasks and timeline' },
]

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'eligibility', label: 'Eligibility' },
  { id: 'documents', label: 'Documents' },
  { id: 'scope', label: 'Scope & Evaluation' },
  { id: 'financials', label: 'Financials' },
  { id: 'risks', label: 'Risks & Queries' },
  { id: 'plan', label: 'Plan & Tasks' },
] as const
type TabId = (typeof TABS)[number]['id']

type View = 'intro' | 'run' | 'reveal' | 'report'

function FindingCard({ f }: { f: Finding }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="rounded-xl border border-line bg-card px-3 py-2.5"
    >
      <div className="text-[10.5px] font-medium uppercase tracking-wider text-fg-subtle">{f.label}</div>
      <div className={`mt-0.5 text-sm font-medium leading-snug ${f.tone ? '' : 'text-fg'}`}>
        {f.tone ? (
          <span className={`inline-block rounded-md border px-1.5 py-0.5 ${PILL[f.tone]}`}>{f.value}</span>
        ) : (
          f.value
        )}
      </div>
      {f.pageClause && <ClauseChip refText={f.pageClause} className="mt-1.5" />}
    </motion.div>
  )
}

/**
 * Where a live tender opens: an active run attaches ('run'), a failed one shows
 * its error ('run'), one never run offers "Run Kieth" ('intro'), a ready one
 * opens on the report. Static mode only distinguishes analysed / not.
 */
function initialView(analyzed: boolean, summary: TenderSummary | undefined, live: boolean, hasBundle: boolean): View {
  if (!live) return analyzed ? 'report' : 'intro'
  if (summary && (summary.status === 'running' || isRunActive(summary.latestRun))) return 'run'
  if (summary?.status === 'failed') return 'run'
  return analyzed && hasBundle ? 'report' : 'intro'
}

function Workspace({ feed, bundle, summary }: { feed: FeedItem; bundle?: TenderBundle; summary?: TenderSummary }) {
  const id = feed.id
  const { live, bundles } = useData()
  const store = useDemoStore()
  const navigate = useNavigate()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const state = store.tender(id)
  const runActive = live && Boolean(summary && (summary.status === 'running' || isRunActive(summary.latestRun)))
  // Live: the service's "ready" counts even before LiveStoreSync has promoted the walkthrough status.
  const serverReady = live && summary?.status === 'ready' && Boolean(bundle)
  const analyzed = (serverReady || (state.status !== 'new' && state.status !== 'analyzing')) && !runActive
  const queue = params.get('queue') === '1'

  const [view, setView] = useState<View>(() => initialView(analyzed, summary, live, Boolean(bundle)))

  const run = useRun(
    { id, bundle },
    {
      speed: store.speed,
      // Live: anything not running replays its last run's events at once (ready, or failed with its error).
      completed: live ? !runActive : analyzed,
      runId: summary?.latestRun?.id ?? null,
      runKind: summary?.latestRun?.kind ?? null,
      onDone: () => {
        store.markAnalyzed(id)
        setView('reveal')
      },
      onFailed: () => {
        if (store.tender(id).status === 'analyzing') store.setStatus(id, 'new')
      },
    },
  )
  // A failed run in plain words, and whether the service kept the sections it had finished.
  const failure = runFailure(run.error)
  const keptParts = keptPartsLine((summary?.latestRun as { partsSaved?: unknown[] } | null | undefined)?.partsSaved)

  const begin = useCallback(() => {
    store.setStatus(id, 'analyzing')
    setView('run')
    run.start()
  }, [store, id, run])

  // ?run=1 — arrived from "Analyze with Kieth": start without another click. Live mode only
  // auto-starts a tender that has never been run (an active run is attached to instead, a
  // failed one waits for "Run again").
  const autoRun = params.get('run') === '1' && (!live || (summary?.status === 'ingested' && !summary.latestRun))
  const startedRef = useRef(false)
  useEffect(() => {
    if (autoRun && !analyzed && !startedRef.current) {
      startedRef.current = true
      begin()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The verdict reveal hands over to the report by itself.
  useEffect(() => {
    if (view !== 'reveal') return
    const t = window.setTimeout(() => setView('report'), 3600)
    return () => window.clearTimeout(t)
  }, [view])

  const tab = (params.get('tab') as TabId | null) ?? 'overview'
  const setTab = (next: TabId) => {
    const p = new URLSearchParams(params)
    if (next !== tab) p.delete('view')
    p.set('tab', next)
    p.delete('run')
    setParams(p, { replace: true })
  }

  const nextNew = bundles.find((b) => b.feed.id !== id && store.tender(b.feed.id).status === 'new')
  const deadline = bundle ? submissionDeadline(bundle) : feed.deadline
  const a = bundle?.assessment
  const running = run.state.phase === 'running'
  const have = a ? a.documentChecklist.filter((d) => d.status === 'Have').length : 0
  const pages = bundle?.report.pages ?? feed.attachment?.pages
  const reassessing = run.kind === 'reassess'
  const rerun = () => {
    if (store.tender(id).status === 'new') store.setStatus(id, 'analyzing')
    setView('run')
    // A failed re-assessment retries as one (it does not re-read the RFP).
    if (reassessing && run.reassess) run.reassess()
    else run.start()
  }
  // Live: "Re-run Kieth" on the Eligibility tab — re-assess with the team's answers and watch that run here.
  const reassess = () => {
    if (!run.reassess) return
    setView('run')
    run.reassess()
  }
  const extras = useTenderExtras(id)
  // Newest first: the verdict this tender had before the latest assessment.
  const previous = live && extras.versions.length > 1 ? extras.versions[1] : undefined
  // The header carries the verdict only once the report is on screen (the reveal shows it first).
  const shown = analyzed && view === 'report' ? a : undefined

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <Link
        to={DEMO_BASE}
        className="inline-flex items-center gap-1.5 rounded text-xs font-medium text-fg-subtle transition hover:text-fg"
      >
        <ArrowLeft size={13} aria-hidden />
        Command Center
      </Link>
      <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
        <div className="min-w-0">
          {/* One line of labels: a long reference or category is cut with the full text on hover. */}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {!live && <SourceBadge source={feed.source} className="shrink-0" />}
            {refLabel(feed.referenceNo) && (
              <span className="min-w-0 max-w-full truncate font-mono text-xs text-fg-subtle sm:max-w-md" title={feed.referenceNo}>
                {refLabel(feed.referenceNo)}
              </span>
            )}
            {feed.category && (
              <Pill tone="neutral" className="sm:max-w-md" title={feed.category}>
                {feed.category}
              </Pill>
            )}
            {shown && (
              <Pill tone="brandtone" title={`Vertical: ${shown.vertical.name}`}>
                {shown.vertical.name}
              </Pill>
            )}
          </div>
          <h1 className="mt-2 max-w-4xl text-xl font-semibold leading-snug tracking-tight text-fg sm:text-2xl">
            {feed.title}
          </h1>
          <div className="mt-1 max-w-4xl text-sm text-fg-muted">{feed.authority}</div>
        </div>
        {/* Verdict first, deadline under it: the two facts the page is opened for. */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 lg:max-w-xs lg:flex-col lg:items-end">
          {shown && <VerdictBadge verdict={shown.verdict} size="lg" />}
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <Countdown to={deadline} prefix="Bid closes · " />
            {deadline && <Pill tone="neutral">{fmtDate(deadline)}</Pill>}
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {view === 'intro' && (
          <motion.div
            key="intro"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="mt-8"
          >
            <div className="grid gap-6 rounded-3xl border border-line bg-card p-6 sm:p-8 lg:grid-cols-[auto_1fr]">
              <AiOrb size={132} />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Ready to analyze</div>
                <h2 className="mt-1 text-2xl font-semibold tracking-tight text-fg">
                  {pages
                    ? `Kieth will read all ${pages} pages and come back with a decision.`
                    : 'Kieth will read the RFP and come back with a decision.'}
                </h2>
                <p className="mt-2 max-w-2xl text-sm text-fg-muted">
                  You get the full 19-section tender report, the documents already in the vault matched to the
                  checklist, every eligibility clause checked against the company profile, the vertical that
                  should take it, and a work plan counted back from the deadline.
                </p>
                <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="What Kieth does, in order">
                  {STEPS.map((s, i) => (
                    <li key={s.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-2 text-xs text-fg-muted">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-fill-3 font-mono text-[10px] text-fg-subtle" aria-hidden>
                        {i + 1}
                      </span>
                      <span className="min-w-0 truncate" title={s.label}>
                        {s.label}
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Button variant="primary" size="lg" onClick={begin} disabled={run.starting}>
                    <Play size={16} aria-hidden />
                    {run.starting ? 'Starting…' : live ? 'Run Kieth' : 'Start analysis'}
                  </Button>
                  <span className="text-xs text-fg-subtle">
                    {live
                      ? 'Usually takes 3–6 minutes. You can leave this page and come back.'
                      : 'About 25 seconds at 1× · change the speed in the top bar'}
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {view === 'run' && (
          <motion.div key="run" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-6">
            <PipelineStepper
              steps={STEPS}
              status={
                reassessing ? { ...run.state.stepStatus, ingest: 'done', parse: 'done', extract: 'done' } : run.state.stepStatus
              }
              details={
                reassessing
                  ? { ingest: 'Kept from the last run', parse: 'Kept from the last run', extract: 'Kept from the last run', ...run.state.stepDetail }
                  : run.state.stepDetail
              }
            />
            <div className="mt-3 flex items-center gap-3">
              <Meter value={run.state.progress} className="flex-1" label="Analysis progress" />
              <span className="w-10 shrink-0 text-right font-mono text-xs text-fg-subtle">{Math.round(run.state.progress * 100)}%</span>
              {run.canSkip ? (
                <Button size="sm" variant="ghost" onClick={run.skip} disabled={!running}>
                  <SkipForward size={13} aria-hidden />
                  Skip to report
                </Button>
              ) : (
                <>
                  <Pill tone={run.error ? 'danger' : running ? 'brandtone' : 'neutral'} dot className="shrink-0">
                    {run.error
                      ? 'Run failed'
                      : running
                        ? reassessing
                          ? 'Re-assessing'
                          : 'Running'
                        : run.state.phase === 'done'
                          ? 'Run finished'
                          : 'No run yet'}
                  </Pill>
                  {/* Looking back at a finished run: the way back to the report is right here. */}
                  {!running && !run.error && bundle && a && (
                    <Button size="sm" variant="secondary" onClick={() => setView('report')}>
                      Back to the report
                      <ArrowRight size={13} aria-hidden />
                    </Button>
                  )}
                </>
              )}
            </div>
            {run.error && (
              <div
                role="alert"
                className="mt-4 flex flex-wrap items-start gap-3 rounded-2xl border border-tone-danger-bd bg-tone-danger-bg p-4"
              >
                <TriangleAlert size={18} className="mt-0.5 shrink-0 text-tone-danger-fg" aria-hidden />
                <div className="min-w-0 flex-1 basis-64">
                  <div className="text-sm font-semibold text-tone-danger-fg">Kieth could not finish this run</div>
                  {/* what happened and what to do, in plain words; the service's own text sits under Details */}
                  <div data-run-failure className="mt-0.5 text-xs leading-relaxed text-tone-danger-fg">
                    {failure.what} {failure.next}
                    {bundle ? ' The last report is unchanged, so you can keep working from it.' : keptParts ? ` ${keptParts}` : ''}
                  </div>
                  <details className="mt-1.5 text-[11px] text-tone-danger-fg/80">
                    <summary className="cursor-pointer select-none font-medium">Details for the HIVE team</summary>
                    <div className="mt-1 break-words font-mono">{run.error}</div>
                  </details>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {bundle && (
                    <Button size="sm" variant="secondary" onClick={() => setView('report')}>
                      Open the last report
                    </Button>
                  )}
                  <Button size="sm" variant="primary" onClick={rerun} disabled={run.starting}>
                    <RotateCcw size={13} aria-hidden />
                    {run.starting ? 'Starting…' : 'Run again'}
                  </Button>
                </div>
              </div>
            )}
            <div className="mt-4 grid gap-4 lg:grid-cols-5">
              <div className="lg:col-span-3">
                <div className="mb-3 flex items-center gap-3">
                  <AiOrb size={48} working={running} />
                  {reassessing ? (
                    <div className="min-w-0 text-sm text-fg-muted">
                      <span className="font-medium text-fg">
                        {run.error ? 'Kieth stopped' : running ? 'Re-assessing with your answers' : 'Re-assessed with your answers'}
                      </span>{' '}
                      — answers, attached documents and company facts against the last report
                    </div>
                  ) : (
                    <div className="min-w-0 break-words text-sm text-fg-muted">
                      <span className="font-medium text-fg">
                        {run.error ? 'Kieth stopped' : running || !live ? 'Kieth is working' : 'Kieth finished'}
                      </span>{' '}
                      — reading{' '}
                      {feed.sourceDocuments && feed.sourceDocuments.length > 1
                        ? `${feed.sourceDocuments.length} documents (${feed.sourceDocuments.map((d) => d.roleLabel).join(', ')})`
                        : feed.attachment?.name}
                    </div>
                  )}
                </div>
                <TypewriterLog lines={run.state.logs} running={running} maxHeight={440} />
              </div>
              <div className="lg:col-span-2">
                <div className="mb-3 flex items-center justify-between text-xs">
                  <span className="font-semibold uppercase tracking-wider text-fg-subtle">Findings so far</span>
                  <span className="font-mono text-fg-subtle" aria-label={`${run.state.findings.length} findings`}>
                    {run.state.findings.length}
                  </span>
                </div>
                {run.state.findings.length === 0 ? (
                  running ? (
                    <div className="ti-shimmer h-24 rounded-xl" role="status" aria-label="Waiting for the first findings" />
                  ) : (
                    <div className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-fg-subtle">
                      {run.error ? 'The run stopped before it found anything.' : 'No findings to show for this run.'}
                    </div>
                  )
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    <AnimatePresence initial={false}>
                      {[...run.state.findings].reverse().map((f) => (
                        <FindingCard key={f.id} f={f} />
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {view === 'reveal' && !a && (
          <motion.div key="reveal-wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-8">
            <div className="mx-auto flex max-w-3xl flex-col items-center rounded-3xl border border-line bg-card p-8 text-center">
              <AiOrb size={76} working />
              <div className="mt-4 text-sm font-medium text-fg" role="status">
                Opening the report…
              </div>
              <div className="ti-shimmer mt-6 h-16 w-full rounded-xl" />
            </div>
          </motion.div>
        )}

        {view === 'reveal' && a && (
          <motion.div
            key="reveal"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="mt-8"
          >
            <div
              className="ti-glow mx-auto max-w-3xl rounded-3xl border bg-card p-8 text-center"
              // The border takes the verdict's tone too (a bare `border` would fall back to the text colour).
              style={{
                borderColor: `var(--color-tone-${verdictTone(a.verdict)}-bd)`,
                ['--ti-glow' as string]: `var(--color-${verdictTone(a.verdict)}-dot)`,
                ['--ti-glow-border' as string]: `var(--color-tone-${verdictTone(a.verdict)}-bd)`,
              }}
            >
              <div className="flex justify-center">
                <AiOrb size={76} />
              </div>
              <div className="mt-4 text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Kieth's recommendation</div>
              <div className="mt-3 flex justify-center">
                <VerdictBadge verdict={a.verdict} size="lg" className="text-base" />
              </div>
              {previous && (
                <div className="mt-2 flex items-center justify-center gap-1.5 text-xs text-fg-subtle">
                  was <VerdictBadge verdict={previous.verdict} /> in v{previous.version}
                  {previous.verdict === a.verdict ? ' · unchanged by the answers' : ''}
                </div>
              )}
              <h2 className="mt-4 text-xl font-semibold tracking-tight text-fg sm:text-2xl">{a.headline}</h2>
              <div className="mx-auto mt-6 grid max-w-xl gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line-subtle bg-fill-1 p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-fg-subtle">Eligibility</div>
                  <div className="mt-1 text-lg font-semibold text-fg">{a.eligibilityScore}%</div>
                  <Meter
                    value={a.eligibilityScore / 100}
                    tone={verdictTone(a.verdict)}
                    className="mt-1.5"
                    height={4}
                    label="Eligibility"
                  />
                </div>
                <div className="rounded-xl border border-line-subtle bg-fill-1 p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-fg-subtle">Vertical</div>
                  <div className="mt-1 text-sm font-semibold leading-snug text-fg">{a.vertical.name}</div>
                </div>
                <div className="rounded-xl border border-line-subtle bg-fill-1 p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-fg-subtle">Documents</div>
                  <div className="mt-1 text-lg font-semibold text-fg">
                    {have}
                    <span className="text-sm text-fg-subtle"> / {a.documentChecklist.length}</span>
                  </div>
                  <div className="text-[11px] text-fg-subtle">ready</div>
                </div>
              </div>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <Button variant="primary" onClick={() => setView('report')}>
                  Open the full report
                  <ArrowRight size={15} aria-hidden />
                </Button>
                {queue && nextNew && (
                  <Button variant="secondary" onClick={() => navigate(`${DEMO_BASE}/tenders/${nextNew.feed.id}?run=1&queue=1`)}>
                    <Sparkles size={15} aria-hidden />
                    <span className="max-w-[18rem] truncate" title={nextNew.feed.referenceNo}>
                      Analyze next: {nextNew.feed.referenceNo}
                    </span>
                  </Button>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {view === 'report' && bundle && a && (
          <motion.div key="report" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
            <SectionProvider key={tab}>
              {/* Tab bar + section index, both sticky under the shell header */}
              <div className="ti-glass sticky top-14 z-20 -mx-4 border-y border-line px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
                <div className="flex items-center gap-2">
                  {/* The tabs scroll on their own, so the actions on the right never slide out of view. */}
                  <nav
                    aria-label="Report tabs"
                    className="scrollbar-themed flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-2"
                  >
                    {TABS.map((t) => {
                      const missing = t.id === 'documents' && a.documentChecklist.some((d) => d.status === 'Missing')
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTab(t.id)}
                          aria-current={tab === t.id ? 'page' : undefined}
                          title={missing ? 'Some documents are still missing' : undefined}
                          className={`relative shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition focus-visible:-outline-offset-2 ${
                            tab === t.id ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:bg-fill-2 hover:text-fg'
                          }`}
                        >
                          {t.label}
                          {missing && (
                            <>
                              <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-danger-dot" aria-hidden />
                              <span className="sr-only"> (documents missing)</span>
                            </>
                          )}
                        </button>
                      )
                    })}
                  </nav>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Download the report as a Word file"
                      onClick={() => toast('Word export of the report is not part of this prototype yet.')}
                    >
                      <Download size={13} aria-hidden />
                      <span className="sr-only lg:not-sr-only">Export .docx</span>
                    </Button>
                    {live && summary?.latestRun && summary.latestRun.kind !== 'seed' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="See what Kieth did on the last run"
                        onClick={() => setView('run')}
                      >
                        <Radar size={13} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Last run</span>
                      </Button>
                    )}
                    {live ? (
                      // A live run takes minutes and replaces this report: ask once before starting.
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        disabled={run.starting}
                        title="Read the tender again and replace this report. Usually takes 3–6 minutes."
                        confirmLabel={
                          <>
                            <RotateCcw size={13} aria-hidden />
                            Confirm: run again
                          </>
                        }
                        onConfirm={() => {
                          setView('run')
                          run.start()
                        }}
                      >
                        <RotateCcw size={13} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Run again</span>
                      </ConfirmButton>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Play the analysis again"
                        onClick={() => {
                          setView('run')
                          run.start()
                        }}
                      >
                        <RotateCcw size={13} aria-hidden />
                        <span className="sr-only lg:not-sr-only">Replay run</span>
                      </Button>
                    )}
                    {nextNew && (
                      <Button
                        size="sm"
                        variant="secondary"
                        title={`Open and analyze the next new tender: ${nextNew.feed.referenceNo}`}
                        onClick={() => navigate(`${DEMO_BASE}/tenders/${nextNew.feed.id}?run=1&queue=1`)}
                      >
                        <Sparkles size={13} aria-hidden />
                        Next tender
                      </Button>
                    )}
                  </div>
                </div>
                <SectionNav className="border-t border-line-subtle" />
              </div>

              <div className="ti-rise mt-4">
                {tab === 'overview' && <OverviewTab bundle={bundle} onGo={setTab} />}
                {tab === 'eligibility' && (
                  <EligibilityTab bundle={bundle} onReassess={live && run.reassess ? reassess : undefined} reassessing={run.starting} />
                )}
                {tab === 'documents' && <DocumentsTab bundle={bundle} onGo={setTab} />}
                {tab === 'scope' && <ScopeTab bundle={bundle} />}
                {tab === 'financials' && <FinancialsTab bundle={bundle} />}
                {tab === 'risks' && <RisksTab bundle={bundle} />}
                {tab === 'plan' && <PlanTab bundle={bundle} />}
              </div>
            </SectionProvider>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default function TenderWorkspace() {
  const { id } = useParams()
  const { live, getBundle, getFeedItem, getSummary } = useData()
  const bundle = getBundle(id)
  // Live mode opens any tender the service knows, analysed or not; static mode needs the bundle.
  const feed = live ? (bundle?.feed ?? getFeedItem(id)) : bundle?.feed
  if (!feed || feed.kind !== 'tender') {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <EmptyState
          title="Tender not found"
          body={
            <>
              <span className="block">
                {live
                  ? 'This link does not match any tender. It may have been removed, or the link is incomplete.'
                  : 'This link does not match any of the three sample tenders.'}
              </span>
              <ButtonLink to={DEMO_BASE} size="sm" className="mt-4">
                <ArrowLeft size={13} aria-hidden />
                Back to the Command Center
              </ButtonLink>
            </>
          }
        />
      </div>
    )
  }
  return <Workspace key={feed.id} feed={feed} bundle={bundle} summary={getSummary(id)} />
}
