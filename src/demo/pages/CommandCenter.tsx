import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowRight,
  BadgeCheck,
  CalendarDays,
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
import { daysUntil, fmtDate, relTime } from '../lib/format'
import { useDemoStore, type TenderStatus } from '../state/store'
import AiOrb from '../ui/AiOrb'
import { Button, ButtonLink, Countdown, Pill, SourceBadge, StatTile, VerdictBadge } from '../ui/primitives'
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
    <div className="relative shrink-0" style={{ width: size, height: size }} title="Match against the watch profile">
      <svg width={size} height={size} className="-rotate-90">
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
): { label: string; tone: Tone; action: string; run: boolean; scanning: boolean } | null {
  if (!summary || summary.kind !== 'tender') return null
  if (summary.status === 'running' || isRunActive(summary.latestRun))
    return { label: 'Kieth is reading', tone: 'brandtone', action: 'Watch the run', run: false, scanning: true }
  if (summary.status === 'failed')
    return { label: 'Run failed', tone: 'danger', action: 'See what failed', run: false, scanning: false }
  if (summary.status === 'ingested')
    return { label: 'Uploaded · not analysed', tone: 'info', action: 'Run Kieth', run: true, scanning: false }
  return null
}

function FeedCard({ item, index }: { item: FeedItem; index: number }) {
  const store = useDemoStore()
  const { live, getBundle, getSummary } = useData()
  const t = store.tender(item.id)
  const bundle = getBundle(item.id)
  const summary = live ? getSummary(item.id) : undefined
  const chip = liveChip(summary)
  const deadline = bundle ? submissionDeadline(bundle) : item.deadline
  const status = STATUS[t.status]
  const analyzed = t.status !== 'new' && t.status !== 'analyzing' && !chip
  const isEnquiry = item.kind === 'enquiry'
  // Live mode counts from the service's summary; static mode from the assessment.
  const have = summary ? summary.docsReady : (bundle?.assessment.documentChecklist.filter((d) => d.status === 'Have').length ?? 0)
  const total = summary ? summary.docsTotal : (bundle?.assessment.documentChecklist.length ?? 0)
  const verdict = summary?.verdict ?? bundle?.assessment.verdict

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 * index, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="group relative overflow-hidden rounded-2xl border border-line bg-card p-5 transition hover:border-line-strong"
    >
      {(chip ? chip.scanning : t.status === 'analyzing') && <div className="ti-scanline" />}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SourceBadge source={item.source} />
            <Pill tone="neutral">{item.category}</Pill>
            <span className="text-[11px] text-fg-faint">captured {relTime(item.source.capturedAt)}</span>
          </div>
          <h3 className="mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug text-fg">{item.title}</h3>
          <div className="mt-1 text-sm text-fg-subtle">
            {item.authority}
            <span className="mx-1.5 text-fg-faint">·</span>
            <span className="font-mono text-xs">{item.referenceNo}</span>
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
          <Countdown to={deadline} prefix="Bid closes · " />
          {deadline && (
            <Pill tone="neutral">
              <CalendarDays size={11} />
              {fmtDate(deadline)}
            </Pill>
          )}
          {item.emd && <Pill tone="warn">EMD {item.emd}</Pill>}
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
              {summary?.latestRun?.error && (
                <span className="line-clamp-1 max-w-md font-mono text-[11px] text-tone-danger-fg" title={summary.latestRun.error}>
                  {summary.latestRun.error}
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
              <span className="hidden items-center gap-1 text-[11px] text-fg-faint sm:inline-flex">
                matched: {item.matchedKeywords.slice(0, 3).join(' · ')}
              </span>
            </>
          )}
        </div>
        {isEnquiry ? (
          <Button size="sm" variant="ghost" disabled>
            Parked until the RFP arrives
          </Button>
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
                <div className="truncate text-[11px] text-fg-subtle">{c.detail}</div>
              </div>
              <div className="shrink-0 text-[10.5px] text-fg-faint">{relTime(c.lastSync)}</div>
            </li>
          )
        })}
        <li className="flex items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-xs text-fg-faint">
          <Plug size={13} />
          Add a source — state portals, WhatsApp forwards, partner feeds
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
      <div className="mt-3 text-[11px] text-fg-faint">
        Excluded: {WATCH_PROFILE.excluded.join(' · ')}
      </div>
    </div>
  )
}

function ProfileHealth() {
  const { company, gaps } = useData()
  const p0 = gaps.missingCompanyDocuments.filter((d) => d.priority === 'P0').length
  const total = company.repository.length
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Company profile</div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tracking-tight text-fg">{total}</span>
        <span className="text-xs text-fg-subtle">documents in the repository</span>
      </div>
      <div className="mt-2 text-xs text-fg-muted">
        {company.legalName} · GSTIN {company.gstin}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Pill tone="success" size="xs" dot>
          GST · PAN · audited FY26
        </Pill>
        {p0 > 0 && (
          <Pill tone="danger" size="xs" dot>
            {p0} must-have documents missing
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
  const { live, feed, bundles, getSummary, refresh } = useData()
  const [scanning, setScanning] = useState(false)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (!scanning) return
    if (live) {
      // Live: the re-scan is a real re-read of the service's feed.
      let cancelled = false
      refresh().finally(() => {
        if (cancelled) return
        setScanning(false)
        toast('Feed refreshed from HIVE.', 'ok')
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
    return d !== null && d >= 0 && d <= 14
  }).length

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Hero */}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex items-center gap-5">
          <AiOrb size={84} working={scanning} />
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">
              HIVE · Command Center
            </div>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-fg">Good morning, Tender Cell.</h1>
            <p className="mt-1.5 max-w-2xl text-sm text-fg-muted">
              Kieth scanned {CONNECTORS.length} sources overnight.{' '}
              <span className="text-fg">
                {tenders.length} tenders and {enquiries.length} enquiry
              </span>{' '}
              match the watch profile · {urgent} close within two weeks.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {live && (
            <Button variant="secondary" onClick={() => setUploading(true)}>
              <Upload size={15} />
              Upload an RFP
            </Button>
          )}
          <Button variant="secondary" onClick={() => setScanning(true)} disabled={scanning}>
            <RefreshCw size={15} className={scanning ? 'animate-spin' : ''} />
            {scanning ? 'Scanning sources…' : 'Re-scan sources'}
          </Button>
          <Button
            variant="primary"
            disabled={!firstNew}
            onClick={() => firstNew && navigate(`${DEMO_BASE}/tenders/${firstNew.id}?run=1&queue=1`)}
          >
            <Sparkles size={15} />
            {firstNew ? 'Analyze new tenders' : 'Everything analyzed'}
          </Button>
        </div>
      </div>

      {/* Stat tiles */}
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Relevant this week"
          value={`${tenders.length} + ${enquiries.length}`}
          hint={`${tenders.length} tenders · ${enquiries.length} inbox enquiry`}
          icon={<Inbox size={16} />}
          tone="brandtone"
        />
        <StatTile
          label="Decisions"
          value={
            analyzed.length ? (
              <span className="flex flex-wrap items-center gap-1.5 text-base">
                <Pill tone="success">{verdicts.GO} GO</Pill>
                <Pill tone="warn">{verdicts['CONDITIONAL GO']} COND</Pill>
                <Pill tone="danger">{verdicts['NO-GO']} NO-GO</Pill>
              </span>
            ) : (
              <span className="text-fg-faint">—</span>
            )
          }
          hint={analyzed.length ? `${analyzed.length} of ${tenders.length} analyzed` : 'Run Kieth to decide'}
          icon={<BadgeCheck size={16} />}
          tone="success"
        />
        <StatTile
          label="Documents auto-attached"
          value={analyzed.length ? `${docs.have} / ${docs.total}` : <span className="text-fg-faint">—</span>}
          hint={analyzed.length ? 'pulled from the repository, no uploads' : 'across analyzed tenders'}
          icon={<FileCheck size={16} />}
          tone="mint"
        />
        <StatTile
          label="Next deadline"
          value={nextDeadline ? `${nextDeadline.days} days` : '—'}
          hint={nextDeadline ? `${nextDeadline.b.feed.referenceNo} · ${fmtDate(nextDeadline.d)}` : ''}
          icon={<CalendarDays size={16} />}
          tone={nextDeadline && nextDeadline.days <= 7 ? 'danger' : 'warn'}
        />
      </div>

      {/* Main grid */}
      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-fg">
              <Satellite size={15} className="text-brand" />
              Inbound feed
            </h2>
            <span className="text-xs text-fg-subtle">Ranked by relevance · newest capture first</span>
          </div>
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
                  Sweeping TenderTiger, GeM, CPPP, PRANIT and the tenders@ inbox for new listings…
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          <div className="space-y-4">
            {feed.map((item, i) => (
              <FeedCard key={item.id} item={item} index={i} />
            ))}
          </div>
        </section>

        <aside className="space-y-4">
          <SourcesPanel scanning={scanning} />
          <WatchProfile />
          <ProfileHealth />
        </aside>
      </div>
      {live && <UploadTenderDialog open={uploading} onClose={() => setUploading(false)} />}
    </div>
  )
}
