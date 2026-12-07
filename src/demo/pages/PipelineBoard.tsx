import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Mail, Trophy } from 'lucide-react'
import { isRunActive, type TenderSummary } from '../api/types'
import { submissionDeadline } from '../data'
import type { FeedItem, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { useRunFeed } from '../lib/runFeed'
import { useDemoStore, type TenderStatus } from '../state/store'
import { Countdown, Pill, SourceBadge, StatTile, VerdictBadge } from '../ui/primitives'
import { DOT, type Tone } from '../ui/tones'
import { DEMO_BASE } from '../routes'
import { refLabel } from '../lib/format'

const COLUMNS: { id: string; label: string; statuses: TenderStatus[]; tone: Tone; empty: string }[] = [
  { id: 'new', label: 'New', statuses: ['new', 'analyzing'], tone: 'info', empty: 'No new tenders. Fresh listings and uploads land here.' },
  { id: 'ready', label: 'Report ready', statuses: ['ready'], tone: 'brandtone', empty: 'No reports yet. A tender moves here once Kieth has read it.' },
  { id: 'tasks', label: 'Tasks live', statuses: ['tasks_created'], tone: 'mint', empty: 'Nothing in progress. A tender moves here when its tasks are created.' },
  { id: 'submitted', label: 'Submitted', statuses: ['submitted'], tone: 'accent', empty: 'No bids submitted yet.' },
  { id: 'outcome', label: 'Outcome', statuses: ['won', 'lost', 'dropped'], tone: 'success', empty: 'No results yet. Won, lost and dropped bids are recorded here.' },
]

const CARD =
  'block rounded-xl border border-line-subtle bg-fill-1 p-3 transition hover:border-line-strong hover:bg-fill-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'

/**
 * The tender's reference number. Some tenders carry a sentence here instead of a number, so it is
 * held to two lines (full text on hover); a blank or dash-only reference is not shown at all.
 */
function Reference({ value }: { value?: string | null }) {
  const text = refLabel(value)
  if (!text) return null
  return (
    <div className="mt-1 truncate font-mono text-[11px] leading-snug text-fg-subtle" title={(value ?? '').trim()}>
      {text}
    </div>
  )
}

/** Live mode: the chip for a tender the service is running, failed on, or has not run yet. */
function liveStatus(summary: TenderSummary | undefined): { label: string; tone: Tone } | null {
  if (!summary || summary.kind !== 'tender') return null
  if (summary.status === 'running' || isRunActive(summary.latestRun)) return { label: 'Kieth is reading', tone: 'brandtone' }
  if (summary.status === 'failed') return { label: 'Analysis failed', tone: 'danger' }
  if (summary.status === 'ingested') return { label: 'Not analyzed yet', tone: 'info' }
  return null
}

/** Live mode: a tender the service knows but has no report for yet — always in the "New" column. */
function PendingCard({ feed, chip, error }: { feed: FeedItem; chip: { label: string; tone: Tone }; error?: string | null }) {
  return (
    <motion.div layout layoutId={`pipe-${feed.id}`}>
      <Link
        to={`${DEMO_BASE}/tenders/${feed.id}`}
        className={`relative overflow-hidden ${CARD}`}
      >
        {chip.tone === 'brandtone' && <div className="ti-scanline" />}
        <div className="line-clamp-3 break-words text-sm font-medium leading-snug text-fg" title={feed.title}>
          {feed.title}
        </div>
        <Reference value={feed.referenceNo} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Pill tone={chip.tone} dot>
            {chip.label}
          </Pill>
        </div>
        {(chip.tone === 'danger' || error) && (
          <div className="mt-2 text-[11px] leading-snug text-fg-subtle" title={error ?? undefined}>
            {chip.tone === 'danger' ? 'Kieth could not finish the analysis.' : 'The last analysis did not finish.'} Open the
            tender to see what failed.
          </div>
        )}
      </Link>
    </motion.div>
  )
}

export default function PipelineBoard() {
  const store = useDemoStore()
  const { live, getBundle, getSummary } = useData()
  // Live: only tenders that have actually been run; the counts below read the same list.
  const { feed, bundles } = useRunFeed()
  const enquiry = live ? undefined : feed.find((f) => f.kind === 'enquiry')
  // Live mode: tenders with no report yet (running, failed, never run) — shown in "New" with a chip.
  const pending: { feed: FeedItem; chip: { label: string; tone: Tone }; error?: string | null }[] = live
    ? feed.flatMap((f) => {
        const s = getSummary(f.id)
        const chip = liveStatus(s)
        return f.kind === 'tender' && !getBundle(f.id) && chip ? [{ feed: f, chip, error: s?.latestRun?.error }] : []
      })
    : []
  const verdictOf = (b: TenderBundle) => getSummary(b.feed.id)?.verdict ?? b.assessment.verdict
  const outcomes = bundles.map((b) => store.tender(b.feed.id).outcome).filter(Boolean)
  const won = outcomes.filter((o) => o?.result === 'won').length
  const lost = outcomes.filter((o) => o?.result === 'lost').length
  const go = bundles.filter((b) => {
    const s = store.tender(b.feed.id).status
    return s !== 'new' && s !== 'analyzing' && verdictOf(b) !== 'NO-GO'
  }).length
  const tenderCount = bundles.length + pending.length

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Pipeline</div>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-fg">From listing to outcome</h1>
      <p className="mt-1.5 max-w-2xl text-sm text-fg-muted">
        Every tender moves left to right as Kieth and the teams work it. Outcomes feed the win-rate and the lessons
        Kieth applies to the next similar RFP.
      </p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="In pipeline" value={tenderCount + (enquiry ? 1 : 0)} hint={live ? `${tenderCount} ${tenderCount === 1 ? 'tender' : 'tenders'}` : `${tenderCount} tenders · ${enquiry ? 1 : 0} enquiry`} />
        <StatTile label="Pursuing" value={go} hint="GO or conditional GO after analysis" tone="success" />
        <StatTile label="Outcomes recorded" value={outcomes.length} hint={`${won} won · ${lost} lost`} icon={<Trophy size={16} />} tone="warn" />
        <StatTile label="Win rate" value={won + lost ? `${Math.round((won / (won + lost)) * 100)}%` : '—'} hint="of decided bids" tone="brandtone" />
      </div>

      <div className="mt-8 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {COLUMNS.map((col) => {
          const items = bundles.filter((b) => col.statuses.includes(store.tender(b.feed.id).status))
          const showEnquiry = col.id === 'new' && enquiry
          const extra = col.id === 'new' ? pending : []
          const count = items.length + extra.length + (showEnquiry ? 1 : 0)
          return (
            <div key={col.id} className="flex flex-col rounded-2xl border border-line bg-card p-3 xl:min-h-[260px]">
              <div className="flex items-center justify-between px-1">
                <h2 className="flex items-center gap-2 text-xs font-semibold text-fg">
                  <span className={`h-2 w-2 rounded-full ${DOT[col.tone]}`} aria-hidden />
                  {col.label}
                </h2>
                <span
                  className="min-w-5 rounded-full bg-fill-2 px-1.5 py-px text-center font-mono text-[11px] text-fg-subtle"
                  aria-label={`${count} in ${col.label}`}
                >
                  {count}
                </span>
              </div>
              <div className="mt-3 space-y-2">
                {items.map((b) => {
                  const t = store.tender(b.feed.id)
                  const analyzed = t.status !== 'new' && t.status !== 'analyzing'
                  const chip = live ? liveStatus(getSummary(b.feed.id)) : null
                  return (
                    <motion.div key={b.feed.id} layout layoutId={`pipe-${b.feed.id}`}>
                      <Link
                        to={`${DEMO_BASE}/tenders/${b.feed.id}${analyzed ? '' : '?run=1'}`}
                        className={CARD}
                      >
                        {!live && <SourceBadge source={b.feed.source} />}
                        <div className={`${live ? '' : 'mt-2 '}line-clamp-3 break-words text-sm font-medium leading-snug text-fg`} title={b.feed.title}>
                          {b.feed.title}
                        </div>
                        <Reference value={b.feed.referenceNo} />
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {chip && (
                            <Pill tone={chip.tone} dot>
                              {chip.label}
                            </Pill>
                          )}
                          {analyzed && <VerdictBadge verdict={verdictOf(b)} />}
                          {t.outcome ? (
                            <Pill tone={t.outcome.result === 'won' ? 'success' : t.outcome.result === 'lost' ? 'danger' : 'neutral'} dot>
                              {t.outcome.result === 'won' ? 'Won' : t.outcome.result === 'lost' ? 'Lost' : 'Not submitted'}
                            </Pill>
                          ) : (
                            <Countdown to={submissionDeadline(b)} />
                          )}
                        </div>
                        {analyzed && <div className="mt-2 text-[11px] text-fg-subtle">{b.assessment.vertical.name}</div>}
                      </Link>
                    </motion.div>
                  )
                })}
                {extra.map((p) => (
                  <PendingCard key={p.feed.id} feed={p.feed} chip={p.chip} error={p.error} />
                ))}
                {showEnquiry && (
                  <div className="rounded-xl border border-dashed border-line p-3">
                    <Pill tone="pink">
                      <Mail size={10} />
                      Email enquiry
                    </Pill>
                    <div className="mt-2 line-clamp-3 break-words text-sm font-medium leading-snug text-fg" title={enquiry.title}>
                      {enquiry.title}
                    </div>
                    <div className="mt-1 text-[11px] text-fg-subtle">Parked until the RFP attachment arrives</div>
                  </div>
                )}
                {count === 0 && (
                  <div className="rounded-xl border border-dashed border-line-subtle px-3 py-4 text-center text-xs leading-snug text-fg-subtle">
                    {col.empty}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
