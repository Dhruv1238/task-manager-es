import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, CircleX, FlaskConical, Gavel, ShieldCheck, Wrench } from 'lucide-react'
import type { OpenQuestion } from '../api/types'
import { useData } from '../data/useData'
import type { ComplianceStatus, EligibilityItem, IneligibilityReason, TenderBundle } from '../data/types'
import { fmtDate, fmtInr } from '../lib/format'
import { Cell, Clamp, ClauseChip, ComplianceChip, MoreList, Pill, Row, Section, TableWrap, VerdictBadge } from '../ui/primitives'
import { TD, TH } from '../ui/tones'
import { sortQuestions, useTenderExtras } from '../live/feedback'
import { QuestionCard, QuestionsBanner } from '../live/Questions'

type Filter = 'all' | 'mandatory' | 'issues'

function MetChip({ met }: { met: boolean | 'unknown' }) {
  if (met === true)
    return (
      <Pill tone="success" dot>
        Met
      </Pill>
    )
  if (met === false)
    return (
      <Pill tone="danger" dot>
        Not met
      </Pill>
    )
  return (
    <Pill tone="warn" dot>
      Cannot confirm
    </Pill>
  )
}

/** One blocking gap: a scannable header, details on demand. */
function GapCard({ r, question, slug }: { r: IneligibilityReason; question?: OpenQuestion; slug: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0 rounded-xl border border-tone-danger-bd bg-tone-danger-bg p-3.5">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-start gap-2 text-left" aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug text-fg">{r.criterion}</span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <Pill tone={r.fixable ? 'warn' : 'danger'} size="xs">
              <Wrench size={10} />
              {r.fixable ? 'fixable' : 'not fixable in time'}
            </Pill>
            <ClauseChip refText={r.pageClause} />
          </span>
          {!open && (
            <span className="mt-1.5 line-clamp-1 block text-xs text-fg-muted" title={r.required}>
              <span className="font-medium text-fg-subtle">Required · </span>
              {r.required}
            </span>
          )}
        </span>
        <ChevronDown size={15} className={`mt-0.5 shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-[10.5px] uppercase tracking-wider text-fg-subtle">Required</dt>
              <dd className="text-fg">{r.required}</dd>
              <dt className="text-[10.5px] uppercase tracking-wider text-fg-subtle">We have</dt>
              <dd className="text-fg-muted">{r.weHave}</dd>
              <dt className="text-[10.5px] uppercase tracking-wider text-fg-subtle">How to fix</dt>
              <dd className="text-fg-muted">{r.howToFix}</dd>
            </dl>
          </motion.div>
        )}
      </AnimatePresence>
      {question && (
        <div className="mt-3">
          <QuestionCard q={question} slug={slug} />
        </div>
      )}
    </div>
  )
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()

function StatedTable({ title, items }: { title: string; items: EligibilityItem[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-2 text-xs font-semibold text-fg">{title}</div>
      <TableWrap>
        <thead className="bg-fill-1">
          <tr>
            <th className={TH}>Requirement</th>
            <th className={TH}>As stated in the tender</th>
            <th className={TH}>Page / clause</th>
            <th className={TH}>Mandatory</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <Row key={e.requirement + e.pageClause}>
              <td className={`${TD} max-w-[220px] font-medium text-fg`}>{e.requirement}</td>
              <td className={`${TD} max-w-[420px]`}>
                <Cell text={e.asStated} lines={3} />
              </td>
              <td className={TD}>
                <ClauseChip refText={e.pageClause} />
              </td>
              <td className={TD}>{e.mandatory ? <span className="text-warn-dot">★ Yes</span> : 'No'}</td>
            </Row>
          ))}
        </tbody>
      </TableWrap>
    </div>
  )
}

export default function EligibilityTab({
  bundle,
  onReassess,
  reassessing,
}: {
  bundle: TenderBundle
  /** Live mode: re-assess with the answers (the workspace starts and shows the run). */
  onReassess?: () => void
  reassessing?: boolean
}) {
  const { experience, live } = useData()
  const { report, assessment: a } = bundle
  const slug = bundle.feed.id
  const extras = useTenderExtras(slug)
  const questions = live ? sortQuestions(extras.questions) : []
  // A gap card shows its own question (matched by criterion); every other question sits under the banner.
  const questionFor = new Map<string, OpenQuestion>()
  a.ineligibilityReasons.forEach((r) => {
    const q =
      questions.find((x) => x.source === 'ineligibility' && x.sourceKey === r.criterion) ??
      questions.find((x) => x.source === 'ineligibility' && norm(x.sourceKey) === norm(r.criterion))
    if (q) questionFor.set(r.criterion, q)
  })
  const shown = new Set([...questionFor.values()].map((q) => q.id))
  const others = questions.filter((q) => !shown.has(q.id) && q.status !== 'dismissed')
  const [filter, setFilter] = useState<Filter>('all')
  const [cannot, setCannot] = useState<Set<string>>(() => new Set())
  const blocked = a.ineligibilityReasons.filter((r) => cannot.has(r.criterion))
  const toggle = (c: string) =>
    setCannot((prev) => {
      const next = new Set(prev)
      if (next.has(c)) next.delete(c)
      else next.add(c)
      return next
    })
  const rows = a.complianceMatrix.filter((c) =>
    filter === 'all' ? true : filter === 'mandatory' ? c.mandatory : c.status !== 'Compliant',
  )
  const counts: Record<ComplianceStatus, number> = { Compliant: 0, 'Non-Compliant': 0, 'Needs Verification': 0 }
  a.complianceMatrix.forEach((c) => {
    counts[c.status] += 1
  })
  const thrMet = a.experienceMatch.thresholdsMet.filter((t) => t.met === true).length
  const finMet = a.financialMatch.filter((f) => f.met === true).length
  const stated =
    report.eligibility.company.length +
    report.eligibility.experience.length +
    report.eligibility.financial.length +
    report.eligibility.other.length

  return (
    <div className="space-y-3">
      {live && <QuestionsBanner slug={slug} questions={questions} others={others} onReassess={onReassess} busy={reassessing} />}
      {/* Verdict */}
      <Section
        id="verdict"
        eyebrow="Decision"
        title="Eligibility verdict"
        navLabel="Verdict"
        defaultOpen
        description={a.headline}
        summary={
          <>
            <VerdictBadge verdict={a.verdict} />
            <Pill tone="success" dot>
              {counts.Compliant}
            </Pill>
            <Pill tone="warn" dot>
              {counts['Needs Verification']}
            </Pill>
            <Pill tone="danger" dot>
              {counts['Non-Compliant']}
            </Pill>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={a.verdict} size="lg" />
          <Pill tone="neutral">eligibility score {a.eligibilityScore}%</Pill>
          <Pill tone="neutral">confidence {a.confidence}%</Pill>
          <Pill tone="success" dot>
            {counts.Compliant} compliant
          </Pill>
          <Pill tone="warn" dot>
            {counts['Needs Verification']} needs verification
          </Pill>
          <Pill tone="danger" dot>
            {counts['Non-Compliant']} non-compliant
          </Pill>
        </div>
        <Clamp text={a.whyInOneParagraph} lines={3} className="mt-4 max-w-4xl text-sm leading-relaxed text-fg-muted" />

        {a.ineligibilityReasons.length > 0 && (
          <div className="mt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-tone-danger-fg">
              <CircleX size={13} />
              {a.verdict === 'NO-GO' ? 'Why this tender is ineligible' : `${a.ineligibilityReasons.length} blocking gaps · open any for the fix`}
            </div>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              {a.ineligibilityReasons.map((r) => (
                <GapCard key={r.criterion} r={r} slug={slug} question={questionFor.get(r.criterion)} />
              ))}
            </div>
          </div>
        )}

        {a.ineligibilityReasons.length > 0 && (
          <div className="mt-5 rounded-xl border border-line bg-fill-1 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                <FlaskConical size={13} className="text-brand" />
                What-if: which gates can we not clear in time?
              </div>
              <span className="text-[11px] text-fg-faint">Each one is a pass / fail clause — tick what the team cannot deliver</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {a.ineligibilityReasons.map((r) => {
                const on = cannot.has(r.criterion)
                return (
                  <button
                    key={r.criterion}
                    type="button"
                    onClick={() => toggle(r.criterion)}
                    aria-pressed={on}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                      on ? 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${on ? 'bg-danger-dot' : 'bg-fg-faint'}`} />
                    <span className="truncate">{r.criterion}</span>
                  </button>
                )
              })}
            </div>
            <AnimatePresence>
              {blocked.length > 0 && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="mt-3 rounded-xl border border-tone-danger-bd bg-tone-danger-bg p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <VerdictBadge verdict="NO-GO" size="lg" />
                      <span className="text-sm font-semibold text-fg">
                        Verdict flips to NO-GO — {blocked.length} mandatory gate{blocked.length > 1 ? 's' : ''} cannot be met
                      </span>
                    </div>
                    <ul className="mt-3 space-y-2 text-sm text-fg-muted">
                      {blocked.map((r) => (
                        <li key={r.criterion} className="flex gap-2">
                          <CircleX size={14} className="mt-0.5 shrink-0 text-danger-dot" />
                          <span>
                            <span className="font-medium text-fg">{r.criterion}</span> — the tender requires {r.required}
                            {r.pageClause && !/not specified/i.test(r.pageClause) ? ` (${r.pageClause.split(';')[0]})` : ''}; we have {r.weHave}.
                            Without it the bid is summarily rejected, so Kieth would file this as NO-GO and release the teams.
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {a.conditions.length > 0 && (
          <div className="mt-5 rounded-xl border border-tone-warn-bd bg-tone-warn-bg p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-tone-warn-fg">
              <ShieldCheck size={13} />
              {a.conditions.length} conditions for a firm GO
            </div>
            <MoreList items={a.conditions} initial={3} noun="conditions" className="mt-2">
              {(c, i) => (
                <div key={c} className="flex gap-2 py-0.5 text-sm text-fg-muted">
                  <span className="font-mono text-xs text-fg-subtle">{i + 1}.</span>
                  <Clamp text={c} lines={2} as="span" />
                </div>
              )}
            </MoreList>
          </div>
        )}
      </Section>

      {/* §7 Compliance matrix */}
      <Section
        id="matrix"
        number="7"
        title="Compliance matrix"
        navLabel="Compliance"
        description="Every requirement from sections 5 and 6 matched with our proof. Compliant only when a repository document or work order evidences it."
        summary={
          <>
            <Pill tone="neutral">{a.complianceMatrix.length} checks</Pill>
            <Pill tone="warn" dot>
              {counts['Needs Verification']} to verify
            </Pill>
          </>
        }
        actions={
          <div className="flex gap-1 rounded-lg border border-line bg-fill-1 p-0.5">
            {(
              [
                ['all', 'All'],
                ['mandatory', '★ Mandatory'],
                ['issues', 'Issues'],
              ] as [Filter, string][]
            ).map(([f, label]) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${filter === f ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'}`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <TableWrap>
          <thead className="bg-fill-1">
            <tr>
              <th className={TH}>Requirement</th>
              <th className={TH}>Page / clause</th>
              <th className={TH}>Our evidence / document</th>
              <th className={TH}>Status</th>
              <th className={TH}>Remarks / action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <Row key={c.requirement + c.pageClause}>
                <td className={`${TD} max-w-[240px]`}>
                  <div className="font-medium text-fg">
                    {c.mandatory && <span className="mr-1 text-warn-dot">★</span>}
                    {c.requirement}
                  </div>
                </td>
                <td className={TD}>
                  <ClauseChip refText={c.pageClause} />
                </td>
                <td className={`${TD} max-w-[300px]`}>
                  <Cell text={c.ourEvidence} />
                  {c.evidenceRefs.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.evidenceRefs.slice(0, 3).map((r) => (
                        <Pill key={r} tone="neutral" size="xs" className="max-w-[160px]">
                          {r}
                        </Pill>
                      ))}
                      {c.evidenceRefs.length > 3 && (
                        <Pill tone="neutral" size="xs">
                          +{c.evidenceRefs.length - 3}
                        </Pill>
                      )}
                    </div>
                  )}
                </td>
                <td className={TD}>
                  <ComplianceChip status={c.status} />
                </td>
                <td className={`${TD} max-w-[280px] text-xs`}>
                  <Cell text={c.remarks} />
                </td>
              </Row>
            ))}
          </tbody>
        </TableWrap>
      </Section>

      {/* Experience match */}
      <Section
        id="experience"
        eyebrow="Evidence"
        title="Experience match"
        navLabel="Experience"
        description={`Similar work as the tender defines it: ${a.experienceMatch.similarWorkDefinition}`}
        summary={
          <>
            <Pill tone={thrMet === a.experienceMatch.thresholdsMet.length ? 'success' : 'warn'} dot>
              {thrMet}/{a.experienceMatch.thresholdsMet.length} thresholds met
            </Pill>
            <Pill tone="neutral">{a.experienceMatch.matchingWorkOrders.length} matching orders</Pill>
          </>
        }
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-2 lg:col-span-1">
            {a.experienceMatch.thresholdsMet.map((t) => (
              <div key={t.threshold} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 min-w-0 text-sm font-medium text-fg" title={t.threshold}>
                    {t.threshold}
                  </span>
                  <MetChip met={t.met} />
                </div>
                <Clamp text={t.evidence} lines={2} className="mt-1 text-xs text-fg-subtle" />
              </div>
            ))}
            <div className="rounded-xl border border-dashed border-line p-3 text-xs text-fg-subtle">
              Searched {experience.overall.count} work orders across {experience.categories.length} categories · {experience.overall.fyRange}
            </div>
          </div>
          <div className="lg:col-span-2">
            <TableWrap>
              <thead className="bg-fill-1">
                <tr>
                  <th className={TH}>Client</th>
                  <th className={TH}>Work</th>
                  <th className={TH}>Value</th>
                  <th className={TH}>Date</th>
                  <th className={TH}>Why it counts</th>
                </tr>
              </thead>
              <tbody>
                {a.experienceMatch.matchingWorkOrders.map((w) => (
                  <Row key={w.client + w.date + w.description}>
                    <td className={`${TD} max-w-[160px] font-medium text-fg`}>
                      <Cell text={w.client} />
                    </td>
                    <td className={`${TD} max-w-[260px] text-xs`}>
                      <Cell text={w.description} />
                    </td>
                    <td className={`${TD} whitespace-nowrap font-mono text-xs`}>{fmtInr(w.amountInr)}</td>
                    <td className={`${TD} whitespace-nowrap text-xs`}>{fmtDate(w.date)}</td>
                    <td className={`${TD} max-w-[240px] text-xs`}>
                      <Cell text={w.whyItCounts} />
                    </td>
                  </Row>
                ))}
              </tbody>
            </TableWrap>
          </div>
        </div>
      </Section>

      {/* Financial match */}
      <Section
        id="financial"
        eyebrow="Evidence"
        title="Financial thresholds"
        navLabel="Financial"
        description="Required by the tender vs the audited statements in the repository."
        summary={
          <Pill tone={finMet === a.financialMatch.length ? 'success' : 'warn'} dot>
            {finMet}/{a.financialMatch.length} met
          </Pill>
        }
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {a.financialMatch.map((f) => (
            <div key={f.requirement} className="min-w-0 rounded-xl border border-line-subtle bg-fill-1 p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="line-clamp-2 min-w-0 text-sm font-medium text-fg" title={f.requirement}>
                  {f.requirement}
                </span>
                <MetChip met={f.met} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="min-w-0 rounded-lg bg-surface p-2">
                  <dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Required</dt>
                  <dd className="mt-0.5 line-clamp-3 text-fg" title={f.required}>
                    {f.required}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-surface p-2">
                  <dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Actual</dt>
                  <dd className="mt-0.5 line-clamp-3 text-fg" title={f.actual}>
                    {f.actual}
                  </dd>
                </div>
              </dl>
              {f.note && <Clamp text={f.note} lines={2} className="mt-2 text-xs text-fg-subtle" />}
            </div>
          ))}
        </div>
      </Section>

      {/* §5 + §6 as stated */}
      <Section
        id="stated"
        number="5 · 6"
        title="As written in the tender"
        navLabel="As written"
        description="The exact eligibility wording and every clause that can get the bid rejected."
        summary={
          <>
            <Pill tone="neutral">{stated} criteria</Pill>
            <Pill tone="danger">
              <Gavel size={11} />
              {report.disqualification.length} rejection clauses
            </Pill>
          </>
        }
      >
        <div className="space-y-6">
          <StatedTable title="Company eligibility" items={report.eligibility.company} />
          <StatedTable title="Experience requirements" items={report.eligibility.experience} />
          <StatedTable title="Financial requirements" items={report.eligibility.financial} />
          <StatedTable title="Other mandatory requirements" items={report.eligibility.other} />
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-fg">
              <Gavel size={13} className="text-danger-dot" />
              Disqualification & mandatory clauses ★
            </div>
            <TableWrap>
              <thead className="bg-fill-1">
                <tr>
                  <th className={TH}>Clause</th>
                  <th className={TH}>What the tender says</th>
                  <th className={TH}>Page / clause</th>
                </tr>
              </thead>
              <tbody>
                {report.disqualification.map((d) => (
                  <Row key={d.clause + d.pageClause}>
                    <td className={`${TD} max-w-[220px] font-medium text-fg`}>{d.clause}</td>
                    <td className={`${TD} max-w-[460px]`}>
                      <Cell text={d.whatTenderSays} lines={3} />
                    </td>
                    <td className={TD}>
                      <ClauseChip refText={d.pageClause} />
                    </td>
                  </Row>
                ))}
              </tbody>
            </TableWrap>
          </div>
        </div>
      </Section>
    </div>
  )
}
