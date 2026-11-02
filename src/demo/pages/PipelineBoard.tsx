import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Mail, Trophy } from 'lucide-react'
import { isRunActive, type TenderSummary } from '../api/types'
import { submissionDeadline } from '../data'
import type { FeedItem, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { useDemoStore, type TenderStatus } from '../state/store'
import { Countdown, Pill, SourceBadge, StatTile, VerdictBadge } from '../ui/primitives'
import { DOT, type Tone } from '../ui/tones'
import { DEMO_BASE } from '../routes'

const COLUMNS: { id: string; label: string; statuses: TenderStatus[]; tone: Tone }[] = [
  { id: 'new', label: 'New', statuses: ['new', 'analyzing'], tone: 'info' },
  { id: 'ready', label: 'Report ready', statuses: ['ready'], tone: 'brandtone' },
  { id: 'tasks', label: 'Tasks live', statuses: ['tasks_created'], tone: 'mint' },
  { id: 'submitted', label: 'Submitted', statuses: ['submitted'], tone: 'accent' },
  { id: 'outcome', label: 'Outcome', statuses: ['won', 'lost', 'dropped'], tone: 'success' },
]

/** Live mode: the chip for a tender the service is running, failed on, or has not run yet. */
function liveStatus(summary: TenderSummary | undefined): { label: string; tone: Tone } | null {
  if (!summary || summary.kind !== 'tender') return null
  if (summary.status === 'running' || isRunActive(summary.latestRun)) return { label: 'Kieth is reading', tone: 'brandtone' }
  if (summary.status === 'failed') return { label: 'Run failed', tone: 'danger' }
  if (summary.status === 'ingested') return { label: 'Not analysed', tone: 'info' }
  return null
}

/** Live mode: a tender the service knows but has no report for yet — always in the "New" column. */
function PendingCard({ feed, chip, error }: { feed: FeedItem; chip: { label: string; tone: Tone }; error?: string | null }) {
  return (
    <motion.div layout layoutId={`pipe-${feed.id}`}>
      <Link
        to={`${DEMO_BASE}/tenders/${feed.id}`}
        className="relative block overflow-hidden rounded-xl border border-line-subtle bg-fill-1 p-3 transition hover:border-line-strong hover:bg-fill-2"
      >
        {chip.tone === 'brandtone' && <div className="ti-scanline" />}
        <SourceBadge source={feed.source} />
        <div className="mt-2 line-clamp-3 text-sm font-medium leading-snug text-fg">{feed.title}</div>
        <div className="mt-1 font-mono text-[11px] text-fg-subtle">{feed.referenceNo}</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Pill tone={chip.tone} dot>
            {chip.label}
          </Pill>
        </div>
        {error && (
          <div className="mt-2 line-clamp-2 font-mono text-[10.5px] text-tone-danger-fg" title={error}>
            {error}
          </div>
        )}
      </Link>
    </motion.div>
  )
}

export default function PipelineBoard() {
  const store = useDemoStore()
  const { live, feed, bundles, getBundle, getSummary } = useData()
  const enquiry = feed.find((f) => f.kind === 'enquiry')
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
        <StatTile label="In pipeline" value={tenderCount + (enquiry ? 1 : 0)} hint={`${tenderCount} tenders · ${enquiry ? 1 : 0} enquiry`} />
        <StatTile label="Pursuing" value={go} hint="GO or conditional GO after analysis" tone="success" />
        <StatTile label="Outcomes recorded" value={outcomes.length} hint={`${won} won · ${lost} lost`} icon={<Trophy size={16} />} tone="warn" />
        <StatTile label="Win rate" value={won + lost ? `${Math.round((won / (won + lost)) * 100)}%` : '—'} hint="of decided bids" tone="brandtone" />
      </div>

      <div className="mt-8 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {COLUMNS.map((col) => {
          const items = bundles.filter((b) => col.statuses.includes(store.tender(b.feed.id).status))
          const showEnquiry = col.id === 'new' && enquiry
          const extra = col.id === 'new' ? pending : []
          return (
            <div key={col.id} className="flex min-h-[260px] flex-col rounded-2xl border border-line bg-card p-3">
              <div className="flex items-center justify-between px-1">
                <span className="flex items-center gap-2 text-xs font-semibold text-fg">
                  <span className={`h-2 w-2 rounded-full ${DOT[col.tone]}`} />
                  {col.label}
                </span>
                <span className="font-mono text-[11px] text-fg-faint">{items.length + extra.length + (showEnquiry ? 1 : 0)}</span>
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
                        className="block rounded-xl border border-line-subtle bg-fill-1 p-3 transition hover:border-line-strong hover:bg-fill-2"
                      >
                        <SourceBadge source={b.feed.source} />
                        <div className="mt-2 line-clamp-3 text-sm font-medium leading-snug text-fg">{b.feed.title}</div>
                        <div className="mt-1 font-mono text-[11px] text-fg-subtle">{b.feed.referenceNo}</div>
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
                    <div className="mt-2 line-clamp-3 text-sm font-medium leading-snug text-fg">{enquiry.title}</div>
                    <div className="mt-1 text-[11px] text-fg-subtle">Parked until the RFP attachment arrives</div>
                  </div>
                )}
                {items.length === 0 && extra.length === 0 && !showEnquiry && (
                  <div className="rounded-xl border border-dashed border-line-subtle p-3 text-center text-xs text-fg-faint">Empty</div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
