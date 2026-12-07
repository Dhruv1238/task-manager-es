import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  CircleCheck,
  Clock,
  FileCheck,
  Inbox,
  Mail,
  Paperclip,
  Plug,
  RefreshCw,
  Satellite,
  Sparkles,
  Target,
  Upload,
} from 'lucide-react'
import { isRunActive, type TenderSummary } from '../api/types'
import { CONNECTORS, SOURCE_META, WATCH_PROFILE } from '../data/feed'
import { submissionDeadline } from '../data'
import type { FeedItem } from '../data/types'
import { useData } from '../data/useData'
import { fmtCount, plural } from '../lib/archive'
import { daysUntil, fmtDate, relTime } from '../lib/format'
import { useArchiveOverview } from '../lib/useArchiveOverview'
import { useRunFeed } from '../lib/runFeed'
import { useDemoStore, type TenderStatus } from '../state/store'
import AiOrb from '../ui/AiOrb'
import { Button, ButtonLink, Countdown, EmptyState, Pill, SourceBadge, StatTile, VerdictBadge } from '../ui/primitives'
import { type Tone } from '../ui/tones'
import { useToast } from '../ui/useToast'
import { DEMO_BASE } from '../routes'
import UploadTenderDialog from './UploadTenderDialog'

const STATUS: Record<TenderStatus, { label: string; tone: Tone }> = {
  new: { label: 'New', tone: 'info' },
  analyzing: { label: 'Analyzing', tone: 'brandtone' },
  ready: { label: 'Report ready', tone: 'success' },
  tasks_created: { label: 'Tasks live', tone: 'mint' },
  submitted: { label: 'Submitted', tone: 'accent' },
  won: { label: 'Won', tone: 'success' },
  lost: { label: 'Lost', tone: 'danger' },
  dropped: { label: 'Dropped', tone: 'neutral' },
}

function RelevanceRing({ value }: { value: number }) {
  const size = 46
  const stroke = 4
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${Math.round(value * 100)}% match with the watch profile`}
      title={`${Math.round(value * 100)}% match with the watch profile`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-brand)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * value} ${c}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-[11px] font-semibold text-fg">
        {Math.round(value * 100)}
      </div>
    </div>
  )
}

/**
 * Live mode: what the service says about a tender that is not simply "report
 * ready" — a run in flight, a failed run, or an upload never run. Null when the
 * walkthrough status should show instead.
 */
function liveChip(
  summary: TenderSummary | undefined,
): { label: string; tone: Tone; action: string; run: boolean; scanning: boolean; failed: boolean } | null {
  if (!summary || summary.kind !== 'tender') return null
  if (summary.status === 'running' || isRunActive(summary.latestRun))
    return { label: 'Kieth is reading', tone: 'brandtone', action: 'Watch progress', run: false, scanning: true, failed: false }
  if (summary.status === 'failed')
    return { label: 'Analysis failed', tone: 'danger', action: 'See what failed', run: false, scanning: false, failed: true }
  if (summary.status === 'ingested')
    return { label: 'Uploaded · not analyzed yet', tone: 'info', action: 'Analyze with Kieth', run: true, scanning: false, failed: false }
  return null
}

/** Greeting by the viewer's local hour. */
function greeting(hour: number): string {
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

/** "1 tender" / "3 tenders". */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * The leading fact of a long value read from a tender ("₹5,00,000 (Rupees Five
 * Lakh only), deposited online…" → "₹5,00,000"). The caller keeps the full
 * text in a title.
 */
function lead(text: string, cuts: string[]): string {
  let end = text.length
  for (const c of cuts) {
    const i = text.indexOf(c)
    if (i >= 3 && i < end) end = i
  }
  return text.slice(0, end).trim()
}

type FeedFilter = 'all' | 'pending' | 'ready' | 'closing' | 'enquiry'

/** The feed only gets filter chips once it is long enough to need them. */
const FILTER_FROM = 7
/** "Closing soon" means the bid closes within this many days. */
const CLOSING_DAYS = 14

// Keyboard focus comes from the shared outline rule in demo.css.
const chipButton = 'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition'

/** Where one feed row stands; the card and the feed filters read the same answer. */
function rowState(
  item: FeedItem,
  status: TenderStatus,
  bundle: ReturnType<ReturnType<typeof useData>['getBundle']>,
  summary: TenderSummary | undefined,
) {
  const chip = liveChip(summary)
  const deadline = bundle ? submissionDeadline(bundle) : item.deadline
  const days = deadline ? daysUntil(deadline) : null
  const isEnquiry = item.kind === 'enquiry'
  return {
    chip,
    deadline,
    days,
    isEnquiry,
    analyzed: status !== 'new' && status !== 'analyzing' && !chip,
    // Past deadlines (live mode can run on the real clock) are not "closing".
    closing: !isEnquiry && days !== null && days >= 0 && days <= CLOSING_DAYS,
  }
}

const FILTERS: { id: FeedFilter; label: string; match: (r: ReturnType<typeof rowState>) => boolean }[] = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'pending', label: 'No report yet', match: (r) => !r.isEnquiry && !r.analyzed },
  { id: 'ready', label: 'Report ready', match: (r) => !r.isEnquiry && r.analyzed },
  { id: 'closing', label: `Closing in ${CLOSING_DAYS} days`, match: (r) => r.closing },
  { id: 'enquiry', label: 'Enquiries', match: (r) => r.isEnquiry },
]

function FeedCard({ item, index }: { item: FeedItem; index: number }) {
  const store = useDemoStore()
  const { live, getBundle, getSummary } = useData()
  const t = store.tender(item.id)
  const bundle = getBundle(item.id)
  const summary = live ? getSummary(item.id) : undefined
  const { chip, deadline, days, isEnquiry, analyzed } = rowState(item, t.status, bundle, summary)
  const status = STATUS[t.status]
  // Live mode counts from the service's summary; static mode from the assessment.
  const have = summary ? summary.docsReady : (bundle?.assessment.documentChecklist.filter((d) => d.status === 'Have').length ?? 0)
  const total = summary ? summary.docsTotal : (bundle?.assessment.documentChecklist.length ?? 0)
  const verdict = summary?.verdict ?? bundle?.assessment.verdict
  // Live: until the service has read a tender, its feed row only carries placeholders.
  const unread = Boolean(summary && summary.kind === 'tender' && summary.authority === null)
  const authority = unread && !chip?.scanning ? 'Buyer and reference appear once the tender is analyzed.' : item.authority
  const referenceLead = unread ? '' : lead(item.referenceNo, [' (', '; '])
  // A report that found no number says so in a sentence; the card says it in three words.
  const reference = /^not (specified|stated|given|mentioned)\.?$/i.test(referenceLead) ? 'Reference not specified' : referenceLead
  const emd = item.emd ? lead(item.emd, [' (', ', ', '; ']) : ''

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 * Math.min(index, 4), duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="group relative overflow-hidden rounded-2xl border border-line bg-card p-5 transition hover:border-line-strong"
    >
      {(chip ? chip.scanning : t.status === 'analyzing') && <div className="ti-scanline" />}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {!live && <SourceBadge source={item.source} />}
            <span className="inline-flex min-w-0 max-w-[20rem]">
              <Pill tone="neutral" title={item.category}>
                <span className="truncate">{item.category}</span>
              </Pill>
            </span>
            <span className="text-[11px] text-fg-subtle">{live ? 'uploaded' : 'captured'} {relTime(item.source.capturedAt)}</span>
          </div>
          <h3 className="mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug text-fg" title={item.title}>
            {item.title}
          </h3>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm text-fg-subtle">
            <span className="line-clamp-2 min-w-0" title={authority}>
              {authority}
            </span>
            {reference && (
              <span className="max-w-full truncate font-mono text-xs" title={`Reference: ${item.referenceNo}`}>
                {reference}
              </span>
            )}
          </div>
        </div>
        <RelevanceRing value={item.relevance} />
      </div>

      {isEnquiry ? (
        <div className="mt-4 rounded-xl border border-dashed border-line bg-fill-1 p-3 text-xs text-fg-muted">
          <div className="flex items-center gap-2 text-fg">
            <Mail size={13} className="text-pink-dot" />
            <span className="font-medium">{item.source.subject}</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-fg-subtle">from {item.source.sender}</div>
          <p className="mt-2">{item.note}</p>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {unread && !deadline ? (
            <Pill tone="neutral">
              <Clock size={11} />
              Closing date not read yet
            </Pill>
          ) : (
            <Countdown to={deadline} prefix={days !== null && days < 0 ? 'Bid closed · ' : 'Bid closes · '} />
          )}
          {deadline && (
            <Pill tone="neutral">
              <CalendarDays size={11} />
              {fmtDate(deadline)}
            </Pill>
          )}
          {item.emd && (
            <span className="inline-flex min-w-0 max-w-[16rem]">
              <Pill tone="warn" title={`EMD ${item.emd}`}>
                <span className="truncate">EMD {emd}</span>
              </Pill>
            </span>
          )}
          {item.attachment && (
            <Pill tone="neutral">
              <Paperclip size={11} />
              {item.attachment.pages} pages
            </Pill>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {isEnquiry ? (
            <Pill tone="pink" dot>
              Awaiting attachment
            </Pill>
          ) : chip ? (
            <>
              <Pill tone={chip.tone} dot>
                {chip.label}
              </Pill>
              {chip.failed && (
                <span className="text-xs text-tone-danger-fg" title={summary?.latestRun?.error ?? undefined}>
                  It stopped before the report was ready.
                </span>
              )}
            </>
          ) : analyzed && bundle && verdict ? (
            <>
              <VerdictBadge verdict={verdict} />
              <Pill tone={status.tone} dot>
                {status.label}
              </Pill>
              <Pill tone="neutral">
                <FileCheck size={11} />
                {have}/{total} docs ready
              </Pill>
              <Pill tone="brandtone">{bundle.assessment.vertical.name}</Pill>
            </>
          ) : (
            <>
              <Pill tone={status.tone} dot>
                {status.label}
              </Pill>
              <span className="hidden items-center gap-1 text-[11px] text-fg-subtle sm:inline-flex">
                matched: {item.matchedKeywords.slice(0, 3).join(' · ')}
              </span>
            </>
          )}
        </div>
        {isEnquiry ? (
          <span className="text-xs text-fg-subtle">Parked until the RFP arrives</span>
        ) : chip ? (
          <ButtonLink
            size="sm"
            variant={chip.run ? 'primary' : 'secondary'}
            to={`${DEMO_BASE}/tenders/${item.id}${chip.run ? '?run=1' : ''}`}
          >
            {chip.action}
            {chip.run ? <Sparkles size={14} /> : <ArrowRight size={14} />}
          </ButtonLink>
        ) : (
          <ButtonLink
            size="sm"
            variant={analyzed ? 'secondary' : 'primary'}
            to={`${DEMO_BASE}/tenders/${item.id}${analyzed ? '' : '?run=1'}`}
          >
            {analyzed ? 'Open workspace' : 'Analyze with Kieth'}
            {analyzed ? <ArrowRight size={14} /> : <Sparkles size={14} />}
          </ButtonLink>
        )}
      </div>
    </motion.article>
  )
}

function SourcesPanel({ scanning }: { scanning: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Sources</div>
        <Pill tone={scanning ? 'brandtone' : 'success'} dot size="xs">
          {scanning ? 'Scanning' : 'All connected'}
        </Pill>
      </div>
      <ul className="mt-3 space-y-2">
        {CONNECTORS.map((c) => {
          const meta = SOURCE_META[c.platform]
          return (
            <li key={c.platform} className="flex items-center gap-3 rounded-xl border border-line-subtle bg-fill-1 px-3 py-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line bg-surface font-mono text-[10px] font-bold text-fg-muted">
                {c.platform === 'email' ? <Mail size={12} /> : meta.short}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium text-fg">
                  {meta.label}
                  <span className={`h-1.5 w-1.5 rounded-full bg-success-dot ${scanning ? 'animate-pulse' : ''}`} />
                </div>
                <div className="line-clamp-2 text-[11px] text-fg-subtle" title={c.detail}>
                  {c.detail}
                </div>
              </div>
              <div className="shrink-0 text-[10.5px] text-fg-subtle" title={`Last checked ${relTime(c.lastSync)}`}>
                {relTime(c.lastSync)}
              </div>
            </li>
          )
        })}
        <li className="flex items-start gap-2 px-1 pt-1 text-[11px] text-fg-subtle">
          <Plug size={13} className="mt-px shrink-0" aria-hidden />
          More sources can be added — state portals, WhatsApp forwards, partner feeds
        </li>
      </ul>
    </div>
  )
}

function WatchProfile() {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-center justify-between">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Watch profile</div>
        <Pill tone="neutral" size="xs">
          <Target size={10} />
          min match {Math.round(WATCH_PROFILE.minRelevance * 100)}%
        </Pill>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {WATCH_PROFILE.keywords.map((k) => (
          <Pill key={k} tone="brandtone" size="xs">
            {k}
          </Pill>
        ))}
      </div>
      <div className="mt-3 text-[11px] text-fg-subtle">
        Excluded: {WATCH_PROFILE.excluded.join(' · ')}
      </div>
    </div>
  )
}

function ProfileHealth() {
  const { live, company, gaps } = useData()
  const p0 = gaps.missingCompanyDocuments.filter((d) => d.priority === 'P0').length
  const overview = useArchiveOverview(live)
  // Live: the vault is everything the company holds, read from the archive; the seeded count only when it cannot be reached.
  const ready = overview.state === 'ready' ? overview : null
  const total = ready ? ready.counts.files : company.repository.length
  const pending = live && overview.state === 'loading'
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Company profile</div>
      <div className="mt-2 flex items-baseline gap-2">
        {pending ? (
          <span className="ti-shimmer inline-block h-7 w-16 rounded" role="status" aria-label="Loading" />
        ) : (
          <span className="text-2xl font-semibold tracking-tight text-fg">{fmtCount(total)}</span>
        )}
        <span className="text-xs text-fg-subtle">
          {pending || !live || ready ? 'documents in the vault' : 'standing company documents'}
        </span>
      </div>
      {ready && <div className="mt-0.5 text-xs text-fg-muted">{plural(ready.counts.tenders, 'past tender', 'past tenders')}</div>}
      <div className="mt-2 text-xs text-fg-muted">{company.legalName}</div>
      <div className="mt-0.5 text-xs text-fg-subtle">
        GSTIN <span className="font-mono">{company.gstin}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Pill tone="success" size="xs" dot>
          GST · PAN · audited FY26
        </Pill>
        {!live && p0 > 0 && (
          <Pill tone="danger" size="xs" dot>
            {count(p0, 'must-have document', 'must-have documents')} missing
          </Pill>
        )}
      </div>
      <ButtonLink to={`${DEMO_BASE}/vault`} size="sm" variant="ghost" className="mt-3 -ml-2">
        Open Document Vault <ArrowRight size={13} />
      </ButtonLink>
    </div>
  )
}

export default function CommandCenter() {
  const store = useDemoStore()
  const navigate = useNavigate()
  const toast = useToast()
  const { live, getBundle, getSummary, refresh } = useData()
  // Live: only tenders that have actually been run; every count below reads this one list.
  const { feed, bundles } = useRunFeed()
  const [scanning, setScanning] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [filter, setFilter] = useState<FeedFilter>('all')

  useEffect(() => {
    if (!scanning) return
    if (live) {
      // Live: the re-scan is a real re-read of the service's feed.
      let cancelled = false
      refresh().finally(() => {
        if (cancelled) return
        setScanning(false)
        toast('Refreshed.', 'ok')
      })
      return () => {
        cancelled = true
      }
    }
    const t = window.setTimeout(() => {
      setScanning(false)
      toast('Re-scan complete — nothing new since 09:12. The feed is current.', 'ok')
    }, 2200)
    return () => window.clearTimeout(t)
  }, [scanning, toast, live, refresh])

  const tenders = feed.filter((f) => f.kind === 'tender')
  const enquiries = feed.filter((f) => f.kind === 'enquiry')
  const analyzed = bundles.filter((b) => {
    const s = store.tender(b.feed.id).status
    return s !== 'new' && s !== 'analyzing'
  })
  // Live mode only queues tenders that have never been run; static mode, every "new" one.
  const firstNew = tenders.find(
    (f) => store.tender(f.id).status === 'new' && (!live || (getSummary(f.id)?.status === 'ingested' && !getSummary(f.id)?.latestRun)),
  )

  const verdicts = useMemo(() => {
    const c = { GO: 0, 'CONDITIONAL GO': 0, 'NO-GO': 0 }
    analyzed.forEach((b) => {
      c[getSummary(b.feed.id)?.verdict ?? b.assessment.verdict] += 1
    })
    return c
  }, [analyzed, getSummary])

  const docs = useMemo(() => {
    let have = 0
    let total = 0
    analyzed.forEach((b) => {
      const s = getSummary(b.feed.id)
      have += s ? s.docsReady : b.assessment.documentChecklist.filter((d) => d.status === 'Have').length
      total += s ? s.docsTotal : b.assessment.documentChecklist.length
    })
    return { have, total }
  }, [analyzed, getSummary])

  const nextDeadline = useMemo(() => {
    const upcoming = bundles
      .map((b) => ({ b, d: submissionDeadline(b) }))
      .filter((x): x is { b: (typeof bundles)[number]; d: string } => Boolean(x.d))
      .map((x) => ({ ...x, days: daysUntil(x.d) ?? 999 }))
      .filter((x) => x.days >= 0)
      .sort((a, b) => a.days - b.days)
    return upcoming[0]
  }, [bundles])

  const urgent = bundles.filter((b) => {
    const d = daysUntil(submissionDeadline(b) ?? '')
    // Past deadlines (live mode runs on the real clock) are not "closing".
    return d !== null && d >= 0 && d <= CLOSING_DAYS
  }).length

  // One answer per feed row, shared by the filter chips and the list under them.
  const rows = feed.map((item) => ({
    item,
    ...rowState(item, store.tender(item.id).status, getBundle(item.id), live ? getSummary(item.id) : undefined),
  }))
  const tabs = FILTERS.map((f) => ({ ...f, n: rows.filter(f.match).length }))
  const showFilters = feed.length >= FILTER_FROM
  // A chip whose rows are gone (a refresh, a finished analysis) falls back to the full list.
  const activeTab = (showFilters && tabs.find((f) => f.id === filter && f.n > 0)) || tabs[0]
  const shown = rows.filter(activeTab.match)
  const allAnalyzed = tenders.length > 0 && rows.every((r) => r.isEnquiry || r.analyzed)

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Hero */}
      <div className="flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
        <div className="flex min-w-0 items-center gap-5">
          <AiOrb size={84} working={scanning} />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              HIVE · Command Center
            </div>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-fg">
              {live ? greeting(new Date().getHours()) : 'Good morning'}, Tender Cell.
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-fg-muted">
              {!live && <>Kieth scanned {CONNECTORS.length} sources overnight. </>}
              {live && feed.length > 0 ? (
                <>
                  <span className="text-fg">{count(tenders.length, 'tender', 'tenders')}</span> analyzed or in progress ·{' '}
                  {urgent} {urgent === 1 ? 'closes' : 'close'} within two weeks.
                </>
              ) : feed.length === 0 ? (
                <span className="text-fg">{live ? 'Upload an RFP and Kieth will read it and prepare the bid.' : 'Nothing in the feed yet.'}</span>
              ) : (
                <>
                  <span className="text-fg">
                    {count(tenders.length, 'tender', 'tenders')} and {count(enquiries.length, 'enquiry', 'enquiries')}
                  </span>{' '}
                  {feed.length === 1 ? 'matches' : 'match'} the watch profile · {urgent} {urgent === 1 ? 'closes' : 'close'}{' '}
                  within two weeks.
                </>
              )}
            </p>
          </div>
        </div>
        {/* One primary action: analyze what is new; with nothing new, live mode leads with the upload. */}
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0 xl:justify-end">
          {!firstNew && allAnalyzed && (
            <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-fg-subtle">
              <CircleCheck size={14} className="text-success-dot" aria-hidden />
              Every tender is analyzed
            </span>
          )}
          <Button variant="secondary" onClick={() => setScanning(true)} disabled={scanning}>
            <RefreshCw size={15} className={scanning ? 'animate-spin' : ''} />
            {live ? (scanning ? 'Refreshing…' : 'Refresh') : scanning ? 'Scanning sources…' : 'Re-scan sources'}
          </Button>
          {live && (
            <Button variant={firstNew ? 'secondary' : 'primary'} onClick={() => setUploading(true)}>
              <Upload size={15} />
              Upload an RFP
            </Button>
          )}
          {firstNew && (
            <Button variant="primary" onClick={() => navigate(`${DEMO_BASE}/tenders/${firstNew.id}?run=1&queue=1`)}>
              <Sparkles size={15} />
              Analyze new tenders
            </Button>
          )}
        </div>
      </div>

      {/* Stat tiles */}
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {live ? (
          <StatTile
            label="Tenders"
            value={tenders.length}
            hint={`${urgent} closing within two weeks`}
            icon={<Inbox size={16} />}
            tone="brandtone"
          />
        ) : (
          <StatTile
            label="Relevant this week"
            value={`${tenders.length} + ${enquiries.length}`}
            hint={`${count(tenders.length, 'tender', 'tenders')} · ${count(enquiries.length, 'inbox enquiry', 'inbox enquiries')}`}
            icon={<Inbox size={16} />}
            tone="brandtone"
          />
        )}
        <StatTile
          label="Decisions"
          value={
            analyzed.length ? (
              <span className="flex flex-wrap items-center gap-1.5 text-base">
                <Pill tone="success" size="md" title={`${verdicts.GO} GO`}>
                  {verdicts.GO} GO
                </Pill>
                <Pill tone="warn" size="md" title={`${verdicts['CONDITIONAL GO']} conditional GO`}>
                  {verdicts['CONDITIONAL GO']} COND
                </Pill>
                <Pill tone="danger" size="md" title={`${verdicts['NO-GO']} NO-GO`}>
                  {verdicts['NO-GO']} NO-GO
                </Pill>
              </span>
            ) : (
              <span className="text-fg-faint">—</span>
            )
          }
          hint={analyzed.length ? `${analyzed.length} of ${tenders.length} analyzed` : 'No tender analyzed yet'}
          icon={<BadgeCheck size={16} />}
          tone="success"
        />
        <StatTile
          // what the tender cell still has to do, not what happened by itself
          label="Documents to arrange"
          value={analyzed.length ? docs.total - docs.have : <span className="text-fg-faint">—</span>}
          hint={
            analyzed.length
              ? docs.total - docs.have === 0
                ? `all ${docs.total} ready from the vault`
                : `${docs.have} of ${docs.total} already ready from the vault`
              : 'across analyzed tenders'
          }
          icon={<FileCheck size={16} />}
          tone={analyzed.length && docs.total - docs.have > 0 ? 'warn' : 'mint'}
        />
        <StatTile
          label="Next deadline"
          value={
            nextDeadline ? (nextDeadline.days === 0 ? 'Today' : count(nextDeadline.days, 'day', 'days')) : '—'
          }
          hint={
            nextDeadline ? (
              <span title={`${nextDeadline.b.feed.title} · ${nextDeadline.b.feed.referenceNo}`}>
                {fmtDate(nextDeadline.d)} · {lead(nextDeadline.b.feed.referenceNo, [' (', '; '])}
              </span>
            ) : (
              'No open closing dates'
            )
          }
          icon={<CalendarDays size={16} />}
          tone={nextDeadline && nextDeadline.days <= 7 ? 'danger' : 'warn'}
        />
      </div>

      {/* Main grid */}
      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-fg">
              <Satellite size={15} className="text-brand" aria-hidden />
              {live ? 'Tenders' : 'Inbound feed'}
              <span className="text-xs font-normal text-fg-subtle">
                {shown.length === feed.length ? feed.length : `${shown.length} of ${feed.length}`}
              </span>
            </h2>
            {!live && <span className="text-xs text-fg-subtle">Ranked by relevance · newest capture first</span>}
          </div>
          {showFilters && (
            <div role="group" aria-label="Filter the feed" className="mb-3 flex flex-wrap gap-1.5">
              {tabs
                .filter((f) => f.id === 'all' || f.n > 0)
                .map((f) => {
                  const on = f.id === activeTab.id
                  return (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFilter(f.id)}
                      className={`${chipButton} ${
                        on
                          ? 'border-brand-edge bg-brand-soft text-fg'
                          : 'border-line bg-fill-1 text-fg-muted hover:bg-fill-2 hover:text-fg'
                      }`}
                    >
                      {f.label}
                      <span className={on ? 'text-fg-muted' : 'text-fg-subtle'}>{f.n}</span>
                    </button>
                  )
                })}
            </div>
          )}
          <AnimatePresence>
            {scanning && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-3 overflow-hidden"
              >
                <div className="relative flex items-center gap-3 overflow-hidden rounded-xl border border-brand-edge bg-brand-soft px-4 py-3 text-xs text-fg">
                  <span className="relative grid h-7 w-7 place-items-center overflow-hidden rounded-full border border-brand-edge">
                    <span className="ti-radar-sweep absolute inset-0" />
                    <span className="h-1.5 w-1.5 rounded-full bg-brand" />
                  </span>
                  {live
                    ? 'Checking for new and updated tenders…'
                    : 'Sweeping TenderTiger, GeM, CPPP, PRANIT and the tenders@ inbox for new listings…'}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {feed.length === 0 ? (
            <EmptyState
              icon={<Inbox size={22} />}
              title={live ? 'No tenders analyzed yet' : 'No tenders yet'}
              body={
                live
                  ? 'Choose "Upload an RFP" above. Kieth reads it and prepares the eligibility report and bid pack.'
                  : 'Nothing matches the watch profile right now. Re-scan the sources to check again.'
              }
            />
          ) : (
            <div className="space-y-4">
              {shown.map((r, i) => (
                <FeedCard key={r.item.id} item={r.item} index={i} />
              ))}
            </div>
          )}
        </section>

        <aside className="space-y-4">
          {!live && <SourcesPanel scanning={scanning} />}
          {!live && <WatchProfile />}
          <ProfileHealth />
        </aside>
      </div>
      {live && <UploadTenderDialog open={uploading} onClose={() => setUploading(false)} />}
    </div>
  )
}
