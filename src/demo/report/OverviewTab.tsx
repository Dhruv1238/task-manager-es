import { ArrowRight, CalendarDays, FileWarning, Flag, Quote, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react'
import { submissionDeadline } from '../data'
import type { SnapshotKey, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { Categories } from '../live/Categories'
import { sortQuestions, useTenderExtras } from '../live/feedback'
import { OutcomeChip } from '../live/Outcome'
import { VerdictHistory } from '../live/VerdictHistory'
import { daysUntil, fmtDate } from '../lib/format'
import { Button, Clamp, ClauseChip, Countdown, KeyValue, Meter, MoreList, Pill, Section, SeverityChip, VerdictBadge } from '../ui/primitives'
import { verdictTone } from '../ui/tones'

const SNAPSHOT_LABELS: Record<SnapshotKey, string> = {
  referenceNo: 'Tender reference no.',
  authority: 'Tender authority',
  department: 'Department / Ministry',
  title: 'Tender title',
  projectType: 'Project type',
  portal: 'Tender portal',
  submissionMode: 'Submission mode',
  eventDate: 'Event / project date',
  venue: 'Venue / location',
  estimatedBudget: 'Estimated budget',
  tenderFee: 'Tender fee',
  emd: 'EMD',
  emdExemption: 'EMD exemption (MSE / Startup)',
  performanceSecurity: 'Performance security',
  consortiumAllowed: 'Consortium allowed',
  projectDuration: 'Project duration',
  bidValidityDays: 'Bid validity (days)',
  corrigenda: 'Corrigenda / addenda',
}
const SNAPSHOT_ORDER: SnapshotKey[] = [
  'referenceNo', 'authority', 'department', 'projectType', 'portal', 'submissionMode', 'eventDate', 'venue',
  'estimatedBudget', 'tenderFee', 'emd', 'emdExemption', 'performanceSecurity', 'consortiumAllowed',
  'projectDuration', 'bidValidityDays', 'corrigenda',
]

const notSpecified = (v: string) => !v || /^not specified/i.test(v.trim())
const short = (v: string, n = 26) => {
  const t = v.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}

type TabId = 'overview' | 'eligibility' | 'documents' | 'scope' | 'financials' | 'risks' | 'plan'

export default function OverviewTab({ bundle, onGo }: { bundle: TenderBundle; onGo: (t: TabId) => void }) {
  const { report, assessment: a } = bundle
  const { live } = useData()
  const extras = useTenderExtras(bundle.feed.id)
  const mandatory = [
    ...report.eligibility.company,
    ...report.eligibility.experience,
    ...report.eligibility.financial,
    ...report.eligibility.other,
  ].filter((e) => e.mandatory)
  const compliant = a.complianceMatrix.filter((c) => c.status === 'Compliant').length
  const verify = a.complianceMatrix.filter((c) => c.status === 'Needs Verification').length
  const non = a.complianceMatrix.filter((c) => c.status === 'Non-Compliant').length
  const missingDocs = a.documentChecklist.filter((d) => d.status === 'Missing' || d.status === 'Expired')
  const prepDocs = a.documentChecklist.filter((d) => d.status === 'To Prepare' || d.status === 'In Progress')
  const criticalDates = [...a.timeline].filter((t) => t.critical).sort((x, y) => x.date.localeCompare(y.date)).slice(0, 5)
  const topRisks = [...a.topRisks].sort((x, y) => (x.severity === 'High' ? -1 : 1) - (y.severity === 'High' ? -1 : 1)).slice(0, 3)
  const deadline = submissionDeadline(bundle)
  const dates = [...report.importantDates].sort((x, y) => (x.date || '').localeCompare(y.date || ''))
  const pres = report.importantDates.find((d) => /presentation/i.test(d.event))
  const snap = report.snapshot

  return (
    <div className="space-y-3">
      {live && <VerdictHistory versions={extras.versions} questions={sortQuestions(extras.questions)} onQuestions={() => onGo('eligibility')} />}
      {live && <Categories key={bundle.feed.id} slug={bundle.feed.id} value={extras.categories} />}
      {/* §1 Executive summary */}
      <Section
        id="s1"
        number="1"
        title="Executive summary"
        navLabel="Summary"
        defaultOpen
        description={report.oneLine}
        summary={
          <>
            {live && extras.outcome && <OutcomeChip outcome={extras.outcome} />}
            <VerdictBadge verdict={a.verdict} />
            <Pill tone="neutral">eligibility {a.eligibilityScore}%</Pill>
            <Pill tone="danger" dot>
              {missingDocs.length} docs missing
            </Pill>
          </>
        }
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4 lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <VerdictBadge verdict={a.verdict} size="lg" />
              <Pill tone="neutral">confidence {a.confidence}%</Pill>
              {live && extras.outcome && <OutcomeChip outcome={extras.outcome} size="md" />}
            </div>
            <div className="mt-3 text-base font-semibold leading-snug text-fg">{a.headline}</div>
            <Clamp text={a.whyInOneParagraph} lines={3} className="mt-2 text-sm leading-relaxed text-fg-muted" />
            {a.conditions.length > 0 && (
              <div className="mt-4 rounded-xl border border-tone-warn-bd bg-tone-warn-bg p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-tone-warn-fg">
                  <TriangleAlert size={13} />
                  {a.conditions.length} conditions to clear before a firm GO
                </div>
                <MoreList items={a.conditions} initial={3} noun="conditions" className="mt-2">
                  {(c) => (
                    <div key={c} className="flex gap-2 py-0.5 text-sm text-fg-muted">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warn-dot" />
                      <Clamp text={c} lines={2} as="span" />
                    </div>
                  )}
                </MoreList>
              </div>
            )}
            {a.verdict === 'NO-GO' && a.ineligibilityReasons.length > 0 && (
              <div className="mt-4 rounded-xl border border-tone-danger-bd bg-tone-danger-bg p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-tone-danger-fg">
                  <ShieldCheck size={13} />
                  Why this tender is not eligible
                </div>
                <MoreList items={a.ineligibilityReasons} initial={3} noun="reasons" className="mt-2">
                  {(r) => (
                    <div key={r.criterion} className="flex gap-2 py-0.5 text-sm text-fg-muted">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-danger-dot" />
                      <span>
                        <span className="font-medium text-fg">{r.criterion}:</span> requires {r.required}; we have {r.weHave}.
                      </span>
                    </div>
                  )}
                </MoreList>
                <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('eligibility')}>
                  Full reasoning <ArrowRight size={13} />
                </Button>
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-3">
            <div className="rounded-2xl border border-line bg-fill-1 p-4">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                Our eligibility status
                <span className="font-mono text-fg">{a.eligibilityScore}%</span>
              </div>
              <Meter value={a.eligibilityScore / 100} tone={verdictTone(a.verdict)} className="mt-2" />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Pill tone="success" size="xs" dot>
                  {compliant} compliant
                </Pill>
                <Pill tone="warn" size="xs" dot>
                  {verify} to verify
                </Pill>
                <Pill tone="danger" size="xs" dot>
                  {non} non-compliant
                </Pill>
              </div>
            </div>
            <div className="rounded-2xl border border-line bg-fill-1 p-4">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                Missing documents
                <span className="font-mono text-fg">{missingDocs.length}</span>
              </div>
              {missingDocs.length === 0 ? (
                <div className="mt-2 text-sm text-fg-muted">Nothing missing — {prepDocs.length} bid forms to prepare.</div>
              ) : (
                <ul className="mt-2 space-y-1 text-sm text-fg-muted">
                  {missingDocs.slice(0, 3).map((d) => (
                    <li key={d.document} className="flex items-start gap-2">
                      <FileWarning size={13} className="mt-0.5 shrink-0 text-danger-dot" />
                      <span className="line-clamp-1" title={d.document}>
                        {d.document}
                      </span>
                    </li>
                  ))}
                  {missingDocs.length > 3 && <li className="text-xs text-fg-faint">+{missingDocs.length - 3} more</li>}
                </ul>
              )}
              <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('documents')}>
                Document checklist <ArrowRight size={13} />
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
              Key requirements ★ <span className="font-mono text-fg-faint">{mandatory.length}</span>
            </div>
            <MoreList items={mandatory} initial={3} noun="mandatory requirements" className="mt-2">
              {(m) => (
                <div key={m.requirement + m.pageClause} className="border-t border-line-subtle py-2 text-sm first:border-t-0">
                  <div className="font-medium leading-snug text-fg">{m.requirement}</div>
                  <Clamp text={m.asStated} lines={2} className="mt-0.5 text-xs leading-snug text-fg-subtle" />
                  <ClauseChip refText={m.pageClause} className="mt-1" />
                </div>
              )}
            </MoreList>
          </div>
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Critical deadlines</div>
            <ul className="mt-2 space-y-2">
              {criticalDates.map((t) => {
                const d = daysUntil(t.date)
                return (
                  <li key={t.milestone + t.date} className="flex items-start gap-2 text-sm">
                    <CalendarDays size={13} className={`mt-0.5 shrink-0 ${d !== null && d <= 7 ? 'text-danger-dot' : 'text-brand'}`} />
                    <span className="min-w-0">
                      <span className="line-clamp-1 font-medium text-fg" title={t.milestone}>
                        {t.milestone}
                      </span>
                      <span className="text-xs text-fg-subtle">
                        {fmtDate(t.date)} · {d === null ? '' : d < 0 ? `${-d}d ago` : d === 0 ? 'today' : `in ${d}d`}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Top risks</div>
            <ul className="mt-2 space-y-2">
              {topRisks.map((r) => (
                <li key={r.risk} className="flex items-start gap-2 text-sm">
                  <SeverityChip severity={r.severity} />
                  <span className="line-clamp-2 min-w-0 text-fg-muted" title={r.risk}>
                    {r.risk}
                  </span>
                </li>
              ))}
            </ul>
            <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('risks')}>
              All risks & queries <ArrowRight size={13} />
            </Button>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-line bg-fill-1 p-4">
          <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
            <Flag size={12} className="text-brand" />
            Next steps (action · owner · due)
          </div>
          <MoreList items={a.nextSteps} initial={4} noun="next steps" className="mt-2 grid gap-2 md:grid-cols-2">
            {(n) => (
              <div key={n.action} className="flex items-start gap-3 rounded-xl border border-line-subtle bg-surface px-3 py-2 text-sm">
                <span className="line-clamp-2 min-w-0 flex-1 text-fg" title={n.action}>
                  {n.action}
                </span>
                <span className="shrink-0 text-right text-xs text-fg-subtle">
                  <span className="block max-w-[140px] truncate">{n.owner}</span>
                  <span className="block font-mono">{fmtDate(n.due)}</span>
                </span>
              </div>
            )}
          </MoreList>
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => onGo('plan')}>
            <Sparkles size={13} />
            See the generated work plan
          </Button>
        </div>
      </Section>

      {/* §2 Snapshot */}
      <Section
        id="s2"
        number="2"
        title="Tender snapshot"
        navLabel="Snapshot"
        description="Every value carries its page / clause and a basis: S stated in the tender, C calculated, A assumption."
        summary={
          <>
            {!notSpecified(snap.emd?.value) && <Pill tone="warn">EMD · {short(snap.emd.value)}</Pill>}
            {!notSpecified(snap.estimatedBudget?.value) && <Pill tone="neutral">Budget · {short(snap.estimatedBudget.value)}</Pill>}
            {!notSpecified(snap.bidValidityDays?.value) && <Pill tone="neutral">Validity · {short(snap.bidValidityDays.value, 18)}</Pill>}
          </>
        }
      >
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {SNAPSHOT_ORDER.map((k) => {
            const s = snap[k]
            if (!s) return null
            const missing = notSpecified(s.value)
            return (
              <KeyValue
                key={k}
                label={SNAPSHOT_LABELS[k]}
                value={s.value || 'Not specified'}
                clause={s.pageClause}
                basis={missing ? undefined : s.basis}
                muted={missing}
              />
            )
          })}
        </div>
      </Section>

      {/* §3 Important dates */}
      <Section
        id="s3"
        number="3"
        title="Important dates"
        navLabel="Dates"
        summary={
          <>
            <Countdown to={deadline} prefix="Bid closes · " />
            {pres && !notSpecified(pres.date) && <Pill tone="accent">Presentation · {fmtDate(pres.date)}</Pill>}
          </>
        }
      >
        <ol className="relative ml-2 border-l border-line pl-5">
          {dates.map((d) => {
            const days = daysUntil(d.date)
            const past = days !== null && days < 0
            const soon = days !== null && days >= 0 && days <= 7
            return (
              <li key={d.event + d.date} className="relative pb-3 last:pb-0">
                <span
                  className={`absolute -left-[26px] top-1 h-3 w-3 rounded-full border-2 border-surface ${
                    past ? 'bg-fg-faint' : soon ? 'bg-danger-dot' : 'bg-brand'
                  }`}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-sm font-medium ${past ? 'text-fg-subtle' : 'text-fg'}`}>{d.event}</span>
                  <span className="font-mono text-xs text-fg-subtle">
                    {notSpecified(d.date) ? 'Not specified' : fmtDate(d.date)}
                    {d.time && !notSpecified(d.time) ? ` · ${d.time}` : ''}
                  </span>
                  {days !== null && (
                    <Pill tone={past ? 'neutral' : soon ? 'danger' : 'info'} size="xs">
                      {days < 0 ? `${-days}d ago` : days === 0 ? 'today' : `in ${days}d`}
                    </Pill>
                  )}
                  <ClauseChip refText={d.pageClause} />
                </div>
              </li>
            )
          })}
        </ol>
      </Section>

      {/* Key clauses */}
      <Section
        id="clauses"
        eyebrow="Source"
        title="Key clauses, verbatim"
        navLabel="Key clauses"
        description="The sentences that decide this bid, quoted from the RFP so nobody has to trust a summary."
        summary={<Pill tone="neutral">{report.keyClauses.length} quotes</Pill>}
      >
        <MoreList items={report.keyClauses} initial={6} noun="clauses" className="grid gap-3 md:grid-cols-2">
          {(c) => (
            <blockquote key={c.label + c.pageClause} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-fg">{c.label}</span>
                <ClauseChip refText={c.pageClause} />
              </div>
              <div className="mt-1.5 flex gap-2 text-sm leading-relaxed text-fg-muted">
                <Quote size={12} className="mt-1 shrink-0 text-brand" />
                <Clamp text={c.quote} lines={3} as="span" />
              </div>
            </blockquote>
          )}
        </MoreList>
      </Section>
    </div>
  )
}
