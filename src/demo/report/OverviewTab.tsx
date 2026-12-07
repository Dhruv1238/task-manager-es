import { ArrowRight, CalendarDays, FileWarning, Flag, ListTodo, Quote, ShieldCheck, TriangleAlert } from 'lucide-react'
import { submissionDeadline } from '../data'
import type { ImportantDate, SnapshotKey, TenderBundle } from '../data/types'
import { useData } from '../data/useData'
import { Categories } from '../live/Categories'
import { sortQuestions, useTenderExtras } from '../live/feedback'
import { OutcomeChip } from '../live/Outcome'
import { VerdictHistory } from '../live/VerdictHistory'
import { daysUntil, fmtDate } from '../lib/format'
import { Button, Clamp, ClauseChip, Countdown, KeyValue, Meter, MoreList, Pill, Section, SeverityChip, VerdictBadge } from '../ui/primitives'
import { verdictTone } from '../ui/tones'
import { fmtDateText, hasTime, isoDays, leadValue, notSpecified, relDays } from './values'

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

type TabId = 'overview' | 'eligibility' | 'documents' | 'scope' | 'financials' | 'risks' | 'plan'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Card heading inside the summary: small caps label, optional figure on the right. */
const CARD_LABEL = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'
/** A MoreList laid out as a grid: its "Show all" toggle takes its own row, left-aligned. */
const GRID_TOGGLE = '[&>button]:col-span-full [&>button]:justify-self-start'

/** One line for a card with nothing to list. */
function Nothing({ children }: { children: string }) {
  return <p className="mt-2 text-sm text-fg-muted">{children}</p>
}

/** Where a dated entry sits against today. A single day gets a countdown; a period ("… to …") does not. */
function timing(d: ImportantDate) {
  const days = isoDays(d.date)
  const first = days.length ? daysUntil(days[0]) : null
  const last = days.length ? daysUntil(days[days.length - 1]) : null
  return {
    days: days.length === 1 ? first : null,
    past: last !== null && last < 0,
    soon: first !== null && first >= 0 && first <= 7,
  }
}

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
  // Dates the tender fixes, in calendar order; then the ones it leaves open, in the tender's own order.
  const dated = report.importantDates
    .filter((d) => isoDays(d.date).length > 0)
    .sort((x, y) => isoDays(x.date)[0].localeCompare(isoDays(y.date)[0]))
  const undated = report.importantDates.filter((d) => isoDays(d.date).length === 0)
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
            <Pill tone={missingDocs.length ? 'danger' : 'success'} dot>
              {missingDocs.length ? `${plural(missingDocs.length, 'doc')} missing` : 'no docs missing'}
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
                  <TriangleAlert size={13} aria-hidden />
                  {plural(a.conditions.length, 'condition')} to clear before a firm GO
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
                  <ShieldCheck size={13} aria-hidden />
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
                  Full reasoning <ArrowRight size={13} aria-hidden />
                </Button>
              </div>
            )}
          </div>
          <div className="min-w-0 space-y-3">
            <div className="rounded-2xl border border-line bg-fill-1 p-4">
              <div className={`flex items-center justify-between ${CARD_LABEL}`}>
                Our eligibility status
                <span className="font-mono text-fg">{a.eligibilityScore}%</span>
              </div>
              <Meter value={a.eligibilityScore / 100} tone={verdictTone(a.verdict)} className="mt-2" label="Our eligibility status" />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Pill tone={compliant ? 'success' : 'neutral'} size="xs" dot>
                  {compliant} compliant
                </Pill>
                <Pill tone={verify ? 'warn' : 'neutral'} size="xs" dot>
                  {verify} to verify
                </Pill>
                <Pill tone={non ? 'danger' : 'neutral'} size="xs" dot>
                  {non} non-compliant
                </Pill>
              </div>
              <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('eligibility')}>
                Eligibility check <ArrowRight size={13} aria-hidden />
              </Button>
            </div>
            <div className="rounded-2xl border border-line bg-fill-1 p-4">
              <div className={`flex items-center justify-between ${CARD_LABEL}`}>
                Missing documents
                <span className="font-mono text-fg">{missingDocs.length}</span>
              </div>
              {missingDocs.length === 0 ? (
                <div className="mt-2 text-sm text-fg-muted">
                  Nothing missing. {plural(prepDocs.length, 'bid form')} to prepare.
                </div>
              ) : (
                <ul className="mt-2 space-y-1 text-sm text-fg-muted">
                  {missingDocs.slice(0, 3).map((d) => (
                    <li key={d.document} className="flex items-start gap-2">
                      <FileWarning size={13} className="mt-0.5 shrink-0 text-danger-dot" aria-hidden />
                      <span className="line-clamp-2" title={d.document}>
                        {d.document}
                      </span>
                    </li>
                  ))}
                  {missingDocs.length > 3 && <li className="pl-[21px] text-xs text-fg-subtle">and {missingDocs.length - 3} more</li>}
                </ul>
              )}
              <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('documents')}>
                Document checklist <ArrowRight size={13} aria-hidden />
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className={`flex items-center justify-between gap-2 ${CARD_LABEL}`}>
              <span>
                Key requirements{' '}
                <span className="text-warn-dot" title="Mandatory" aria-label="mandatory">
                  ★
                </span>
              </span>
              <span className="font-mono text-fg">{mandatory.length}</span>
            </div>
            {mandatory.length === 0 ? (
              <Nothing>The tender marks no requirement as mandatory.</Nothing>
            ) : (
              <MoreList items={mandatory} initial={3} noun="mandatory requirements" className="mt-2">
                {(m) => (
                  <div key={m.requirement + m.pageClause} className="border-t border-line-subtle py-2 text-sm first:border-t-0">
                    <div className="font-medium leading-snug text-fg">{m.requirement}</div>
                    <Clamp text={m.asStated} lines={2} className="mt-0.5 text-xs leading-snug text-fg-subtle" />
                    <ClauseChip refText={m.pageClause} className="mt-1" />
                  </div>
                )}
              </MoreList>
            )}
          </div>
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className={CARD_LABEL}>Critical deadlines</div>
            {criticalDates.length === 0 ? (
              <Nothing>No critical deadline in the work plan yet.</Nothing>
            ) : (
              <ul className="mt-2 space-y-2.5">
                {criticalDates.map((t) => {
                  const d = daysUntil(t.date)
                  const soon = d !== null && d >= 0 && d <= 7
                  return (
                    <li key={t.milestone + t.date} className="flex items-start gap-2 text-sm">
                      <CalendarDays size={13} className={`mt-0.5 shrink-0 ${soon ? 'text-danger-dot' : 'text-brand'}`} aria-hidden />
                      <span className="min-w-0">
                        <span className="line-clamp-2 font-medium leading-snug text-fg" title={t.milestone}>
                          {t.milestone}
                        </span>
                        <span className="mt-0.5 block text-xs text-fg-subtle">
                          {fmtDate(t.date)}
                          {d !== null && (
                            <>
                              {' · '}
                              <span className={soon ? 'font-medium text-tone-danger-fg' : ''}>{relDays(d)}</span>
                            </>
                          )}
                        </span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
          <div className="min-w-0 rounded-2xl border border-line bg-fill-1 p-4">
            <div className={CARD_LABEL}>Top risks</div>
            {topRisks.length === 0 ? (
              <Nothing>No risk flagged for this bid.</Nothing>
            ) : (
              <ul className="mt-2 space-y-2.5">
                {topRisks.map((r) => (
                  <li key={r.risk} className="flex items-start gap-2 text-sm">
                    {/* The chip keeps its width; only the sentence gives way. */}
                    <span className="shrink-0">
                      <SeverityChip severity={r.severity} />
                    </span>
                    <span className="line-clamp-3 min-w-0 leading-snug text-fg-muted" title={r.risk}>
                      {r.risk}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => onGo('risks')}>
              All risks & queries <ArrowRight size={13} aria-hidden />
            </Button>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-line bg-fill-1 p-4">
          <div className={`flex items-center gap-2 ${CARD_LABEL}`}>
            <Flag size={12} className="text-brand" aria-hidden />
            Next steps
            <span className="font-mono text-fg">{a.nextSteps.length}</span>
          </div>
          {a.nextSteps.length === 0 ? (
            <Nothing>No next step listed. The work plan has the full task list.</Nothing>
          ) : (
            <MoreList items={a.nextSteps} initial={4} noun="next steps" className={`mt-2 grid gap-2 md:grid-cols-2 ${GRID_TOGGLE}`}>
              {(n) => (
                <div key={n.action} className="flex items-start gap-3 rounded-xl border border-line-subtle bg-surface px-3 py-2 text-sm">
                  <span className="line-clamp-2 min-w-0 flex-1 text-fg" title={n.action}>
                    {n.action}
                  </span>
                  <span className="shrink-0 text-right text-xs text-fg-subtle">
                    <span className="block max-w-[11rem] truncate font-medium text-fg-muted" title={`Owner: ${n.owner}`}>
                      {n.owner}
                    </span>
                    <span className="block">Due {fmtDate(n.due)}</span>
                  </span>
                </div>
              )}
            </MoreList>
          )}
          <Button size="sm" variant={a.verdict === 'NO-GO' ? 'secondary' : 'primary'} className="mt-3" onClick={() => onGo('plan')}>
            <ListTodo size={13} aria-hidden />
            Open the work plan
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
            {!notSpecified(snap.emd?.value) && (
              <Pill tone="warn" title={snap.emd.value}>
                EMD · {leadValue(snap.emd.value)}
              </Pill>
            )}
            {!notSpecified(snap.estimatedBudget?.value) && (
              <Pill tone="neutral" title={snap.estimatedBudget.value}>
                Budget · {leadValue(snap.estimatedBudget.value)}
              </Pill>
            )}
            {!notSpecified(snap.bidValidityDays?.value) && (
              <Pill tone="neutral" title={snap.bidValidityDays.value}>
                Validity · {leadValue(snap.bidValidityDays.value, 18)}
              </Pill>
            )}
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
            {pres && !notSpecified(pres.date) && <Pill tone="accent">Presentation · {fmtDateText(pres.date)}</Pill>}
          </>
        }
      >
        {report.importantDates.length === 0 && <Nothing>The tender lists no dates.</Nothing>}
        {dated.length > 0 && (
          <ol className="relative ml-2 border-l border-line pl-5">
            {dated.map((d) => {
              const { days, past, soon } = timing(d)
              return (
                <li key={d.event + d.date} className="relative grid gap-x-4 gap-y-0.5 pb-3.5 last:pb-0 sm:grid-cols-[9rem_minmax(0,1fr)]">
                  <span
                    className={`absolute -left-[26px] top-1 h-3 w-3 rounded-full border-2 border-surface ${
                      past ? 'bg-fg-faint' : soon ? 'bg-danger-dot' : 'bg-brand'
                    }`}
                    aria-hidden
                  />
                  <div className={`text-xs leading-5 ${past ? 'text-fg-subtle' : 'text-fg-muted'}`}>
                    <span className="font-medium">{fmtDateText(d.date)}</span>
                    {hasTime(d.time) && <span className="block text-fg-subtle">{d.time}</span>}
                  </div>
                  <div className="min-w-0">
                    <div className={`text-sm font-medium leading-5 ${past ? 'text-fg-subtle' : 'text-fg'}`}>{d.event}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 empty:hidden">
                      {days !== null && (
                        <Pill tone={past ? 'neutral' : soon ? 'danger' : 'info'} size="xs">
                          {relDays(days)}
                        </Pill>
                      )}
                      <ClauseChip refText={d.pageClause} />
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        {undated.length > 0 && (
          <>
            <div className={`${dated.length > 0 ? 'mt-5 border-t border-line-subtle pt-4' : ''} ${CARD_LABEL}`}>
              No date fixed in the tender <span className="font-mono text-fg">{undated.length}</span>
            </div>
            <ul className="mt-2 grid gap-x-6 gap-y-3 md:grid-cols-2">
              {undated.map((d) => (
                <li key={d.event + d.date} className="min-w-0 border-l-2 border-line pl-3">
                  <div className="text-sm font-medium leading-5 text-fg">{d.event}</div>
                  <div className="mt-0.5 text-xs leading-snug text-fg-subtle">
                    {d.date || 'Not specified'}
                    {hasTime(d.time) ? ` · ${d.time}` : ''}
                  </div>
                  <ClauseChip refText={d.pageClause} className="mt-1" />
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      {/* Key clauses */}
      <Section
        id="clauses"
        eyebrow="Source"
        title="Key clauses, verbatim"
        navLabel="Key clauses"
        description="The sentences that decide this bid, quoted from the RFP so nobody has to trust a summary."
        summary={<Pill tone="neutral">{plural(report.keyClauses.length, 'quote')}</Pill>}
      >
        {report.keyClauses.length === 0 ? (
          <Nothing>No clause was quoted from this tender.</Nothing>
        ) : (
          <MoreList items={report.keyClauses} initial={6} noun="clauses" className={`grid gap-3 md:grid-cols-2 ${GRID_TOGGLE}`}>
            {(c) => (
              <blockquote key={c.label + c.pageClause} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-fg" title={c.label}>
                    {c.label}
                  </span>
                  <ClauseChip refText={c.pageClause} className="shrink-0" />
                </div>
                <div className="mt-1.5 flex gap-2 text-sm leading-relaxed text-fg-muted">
                  <Quote size={12} className="mt-1 shrink-0 text-brand" aria-hidden />
                  <Clamp text={c.quote} lines={3} as="span" />
                </div>
              </blockquote>
            )}
          </MoreList>
        )}
      </Section>
    </div>
  )
}
