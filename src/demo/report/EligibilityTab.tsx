import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, CircleX, FlaskConical, Gavel, ShieldCheck, Wrench } from 'lucide-react'
import type { OpenQuestion } from '../api/types'
import { useData } from '../data/useData'
import type { ComplianceRow, ComplianceStatus, EligibilityItem, IneligibilityReason, TenderBundle } from '../data/types'
import { fmtDate, fmtInr } from '../lib/format'
import { Cell, Clamp, ClauseChip, ComplianceChip, MoreList, Pill, Row, Section, TableWrap, VerdictBadge } from '../ui/primitives'
import { TD, TH, type Tone } from '../ui/tones'
import { sortQuestions, useTenderExtras } from '../live/feedback'
import { QuestionCard, QuestionsBanner } from '../live/Questions'

type Filter = 'all' | 'mandatory' | 'issues'

/** Keyboard focus ring for the plain buttons on this tab (same ring as the shared Button). */
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring'

const notStated = (v: string | undefined) => !v || /^not specified\.?$/i.test(v.trim())

/** The chip keeps its full label; the text beside it wraps instead. */
function MetChip({ met }: { met: boolean | 'unknown' }) {
  if (met === true)
    return (
      <Pill tone="success" dot className="shrink-0">
        Met
      </Pill>
    )
  if (met === false)
    return (
      <Pill tone="danger" dot className="shrink-0">
        Not met
      </Pill>
    )
  return (
    <Pill tone="warn" dot className="shrink-0">
      Cannot confirm
    </Pill>
  )
}

/** Card edge for a threshold: open ones carry their status colour so they stand out in the stack. */
const metEdge = (met: boolean | 'unknown') =>
  met === true ? 'border-line-subtle' : met === false ? 'border-tone-danger-bd' : 'border-tone-warn-bd'

/** A count chip: coloured only when there is something to count, and readable without the colour. */
function CountPill({ n, tone, label, compact = false }: { n: number; tone: Tone; label: string; compact?: boolean }) {
  return (
    <Pill tone={n > 0 ? tone : 'neutral'} dot={n > 0} title={`${n} ${label}`}>
      {n}
      {compact ? <span className="sr-only"> {label}</span> : ` ${label}`}
    </Pill>
  )
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase()

/** One blocking gap: a scannable header, details on demand. */
function GapCard({ r, question, slug }: { r: IneligibilityReason; question?: OpenQuestion; slug: string }) {
  const [open, setOpen] = useState(false)
  // The ask below usually restates the requirement word for word ("Attach: <required>"): say it once.
  const restated = !!question && norm(question.prompt).includes(norm(r.required))
  return (
    <div className="min-w-0 rounded-xl border border-tone-danger-bd bg-tone-danger-bg p-3.5">
      <button type="button" onClick={() => setOpen((v) => !v)} className={`flex w-full items-start gap-2 rounded-md text-left ${FOCUS}`} aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-snug text-fg">{r.criterion}</span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <Pill tone={r.fixable ? 'warn' : 'danger'} size="xs">
              <Wrench size={10} aria-hidden />
              {r.fixable ? 'Fixable' : 'Not fixable in time'}
            </Pill>
            <ClauseChip refText={r.pageClause} />
          </span>
          {!open && !restated && (
            <span className="mt-1.5 line-clamp-2 text-xs text-fg-muted" title={r.required}>
              <span className="font-medium text-fg-subtle">Required · </span>
              {r.required}
            </span>
          )}
        </span>
        <ChevronDown size={15} aria-hidden className={`mt-0.5 shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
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
          <QuestionCard q={question} slug={slug} brief />
        </div>
      )}
    </div>
  )
}

/** Columns shared by the four "as written" tables, so they line up under each other. */
const STATED_TABLE = '[&>table]:table-fixed [&>table]:min-w-[760px]'

function StatedTable({ title, items }: { title: string; items: EligibilityItem[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2 text-xs font-semibold text-fg">
        {title}
        <span className="font-mono text-[11px] font-normal text-fg-subtle">{items.length}</span>
      </div>
      <TableWrap className={STATED_TABLE}>
        <colgroup>
          <col className="w-[24%]" />
          <col />
          <col className="w-[200px]" />
          <col className="w-[110px]" />
        </colgroup>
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
              <td className={`${TD} break-words font-medium text-fg`}>{e.requirement}</td>
              <td className={`${TD} break-words ${notStated(e.asStated) ? 'italic text-fg-subtle' : ''}`}>{e.asStated}</td>
              <td className={TD}>
                <div className="flex min-w-0">
                  <ClauseChip refText={e.pageClause} />
                </div>
              </td>
              <td className={`${TD} whitespace-nowrap`}>
                {e.mandatory ? (
                  <span className="font-medium text-warn-dot">
                    <span aria-hidden>★ </span>Yes
                  </span>
                ) : (
                  <span className="text-fg-subtle">No</span>
                )}
              </td>
            </Row>
          ))}
        </tbody>
      </TableWrap>
    </div>
  )
}

/** Left edge of a compliance row: open rows carry their status colour down the side. */
const ROW_EDGE: Record<ComplianceStatus, string> = {
  Compliant: '',
  'Needs Verification': 'shadow-[inset_3px_0_0_var(--color-warn-dot)]',
  'Non-Compliant': 'shadow-[inset_3px_0_0_var(--color-danger-dot)]',
}

/**
 * One check. Open rows (to verify, not compliant) print in full because they are the work;
 * compliant rows fold to two lines and open on demand, so the table scans fast.
 */
function MatrixRow({ c }: { c: ComplianceRow }) {
  const isOpenItem = c.status !== 'Compliant'
  const [expanded, setExpanded] = useState(false)
  // Without ResizeObserver we cannot tell whether text is cut, so the toggle is always offered.
  const [cut, setCut] = useState(() => typeof ResizeObserver === 'undefined')
  const cellRef = useRef<HTMLTableCellElement>(null)
  const folded = !isOpenItem && !expanded
  const fold = folded ? 'line-clamp-2' : ''

  useEffect(() => {
    const row = cellRef.current?.parentElement
    if (!folded || !row || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const parts = Array.from(row.querySelectorAll<HTMLElement>('[data-fold]'))
      setCut(parts.some((el) => el.scrollHeight > el.clientHeight + 1))
    })
    ro.observe(row)
    return () => ro.disconnect()
  }, [folded])

  return (
    <Row className={c.status === 'Non-Compliant' ? 'bg-tone-danger-bg/40' : ''}>
      <td ref={cellRef} className={`${TD} ${ROW_EDGE[c.status]}`}>
        <div data-fold className={`break-words font-medium text-fg ${folded ? 'line-clamp-3' : ''}`} title={folded ? c.requirement : undefined}>
          {c.mandatory && (
            <span className="mr-1 text-warn-dot" title="Mandatory">
              <span aria-hidden>★</span>
              <span className="sr-only">Mandatory: </span>
            </span>
          )}
          {c.requirement}
        </div>
      </td>
      <td className={TD}>
        <div className="flex min-w-0">
          <ClauseChip refText={c.pageClause} />
        </div>
      </td>
      <td className={TD}>
        <div data-fold className={`break-words ${fold}`} title={folded ? c.ourEvidence : undefined}>
          {c.ourEvidence}
        </div>
        {c.evidenceRefs.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {c.evidenceRefs.slice(0, 3).map((r) => (
              <Pill key={r} tone="neutral" size="xs" className="max-w-[160px]" title={r}>
                {r}
              </Pill>
            ))}
            {c.evidenceRefs.length > 3 && (
              <Pill tone="neutral" size="xs" title={c.evidenceRefs.slice(3).join(', ')}>
                +{c.evidenceRefs.length - 3}
              </Pill>
            )}
          </div>
        )}
      </td>
      <td className={TD}>
        <ComplianceChip status={c.status} />
      </td>
      <td className={`${TD} text-xs`}>
        <div data-fold className={`break-words ${isOpenItem ? 'text-fg' : ''} ${fold}`} title={folded ? c.remarks : undefined}>
          {c.remarks}
        </div>
      </td>
      <td className="py-2 pr-1 align-top">
        {!isOpenItem && (cut || expanded) && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Show less' : 'Show full text'}: ${c.requirement}`}
            title={expanded ? 'Show less' : 'Show full text'}
            className={`grid h-7 w-7 place-items-center rounded-md text-fg-subtle transition hover:bg-fill-3 hover:text-fg ${FOCUS}`}
          >
            <ChevronDown size={15} aria-hidden className={`transition ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
      </td>
    </Row>
  )
}

const FILTER_EMPTY: Record<Filter, string> = {
  all: 'No checks were produced for this tender.',
  mandatory: 'The tender marks none of these requirements as mandatory.',
  issues: 'Nothing open: every check is compliant.',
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
  const openCount = counts['Needs Verification'] + counts['Non-Compliant']
  const mandatoryCount = a.complianceMatrix.filter((c) => c.mandatory).length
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
            <CountPill compact n={counts.Compliant} tone="success" label="compliant" />
            <CountPill compact n={counts['Needs Verification']} tone="warn" label="to verify" />
            <CountPill compact n={counts['Non-Compliant']} tone="danger" label="not compliant" />
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={a.verdict} size="lg" />
          <Pill tone="neutral">Eligibility score {a.eligibilityScore}%</Pill>
          <Pill tone="neutral">Confidence {a.confidence}%</Pill>
          <CountPill n={counts.Compliant} tone="success" label="compliant" />
          <CountPill n={counts['Needs Verification']} tone="warn" label="to verify" />
          <CountPill n={counts['Non-Compliant']} tone="danger" label="not compliant" />
        </div>
        <Clamp text={a.whyInOneParagraph} lines={3} className="mt-4 max-w-4xl text-sm leading-relaxed text-fg-muted" />

        {a.ineligibilityReasons.length > 0 && (
          <div className="mt-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-tone-danger-fg">
              <CircleX size={13} aria-hidden />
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
                <FlaskConical size={13} aria-hidden className="text-brand" />
                What-if: which gates can we not clear in time?
              </div>
              <span className="text-[11px] text-fg-subtle">Each one is a pass / fail clause. Select what the team cannot deliver.</span>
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
                    title={r.criterion}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${FOCUS} ${
                      on ? 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${on ? 'bg-danger-dot' : 'bg-fg-faint'}`} />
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
                          <CircleX size={14} aria-hidden className="mt-0.5 shrink-0 text-danger-dot" />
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
              <ShieldCheck size={13} aria-hidden />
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
        description="Every requirement from sections 5 and 6, matched with our proof. A check is compliant only when a document on file or a work order proves it. Open checks are shown in full."
        summary={
          <>
            <Pill tone="neutral">{a.complianceMatrix.length} checks</Pill>
            <CountPill n={counts['Needs Verification']} tone="warn" label="to verify" />
            {counts['Non-Compliant'] > 0 && <CountPill n={counts['Non-Compliant']} tone="danger" label="not compliant" />}
          </>
        }
        actions={
          <div role="group" aria-label="Filter the checks" className="flex gap-1 rounded-lg border border-line bg-fill-1 p-0.5">
            {(
              [
                ['all', 'All', a.complianceMatrix.length],
                ['mandatory', '★ Mandatory', mandatoryCount],
                ['issues', 'Open', openCount],
              ] as [Filter, string, number][]
            ).map(([f, label, n]) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${FOCUS} ${
                  filter === f ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'
                }`}
              >
                {label}
                <span className={`font-mono text-[10.5px] ${f === 'issues' && n > 0 ? 'text-warn-dot' : 'text-fg-subtle'}`}>{n}</span>
              </button>
            ))}
          </div>
        }
      >
        <TableWrap className="[&>table]:min-w-[940px] [&>table]:table-fixed">
          <colgroup>
            <col className="w-[21%]" />
            <col className="w-[204px]" />
            <col className="w-[26%]" />
            <col className="w-[156px]" />
            <col />
            <col className="w-[36px]" />
          </colgroup>
          <thead className="bg-fill-1">
            <tr>
              <th className={TH}>Requirement</th>
              <th className={TH}>Page / clause</th>
              <th className={TH}>Our evidence / document</th>
              <th className={TH}>Status</th>
              <th className={TH}>Remarks / action</th>
              <th className="py-2 pr-1">
                <span className="sr-only">Show full text</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <MatrixRow key={c.requirement + c.pageClause} c={c} />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className={`${TD} py-6 text-center text-fg-subtle`}>
                  {FILTER_EMPTY[filter]}
                </td>
              </tr>
            )}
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
              <div key={t.threshold} className={`min-w-0 rounded-xl border bg-fill-1 p-3 ${metEdge(t.met)}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-3 min-w-0 break-words text-sm font-medium text-fg" title={t.threshold}>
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
                {a.experienceMatch.matchingWorkOrders.length === 0 && (
                  <tr>
                    <td colSpan={5} className={`${TD} py-6 text-center text-fg-subtle`}>
                      No past work order matches this tender's definition of similar work.
                    </td>
                  </tr>
                )}
                {a.experienceMatch.matchingWorkOrders.map((w) => (
                  <Row key={w.client + w.date + w.description}>
                    <td className={`${TD} max-w-[160px] break-words font-medium text-fg`}>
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
        description="What the tender requires against our audited statements on file."
        summary={
          <Pill tone={finMet === a.financialMatch.length ? 'success' : 'warn'} dot>
            {finMet}/{a.financialMatch.length} met
          </Pill>
        }
      >
        {a.financialMatch.length === 0 && <p className="text-sm text-fg-subtle">This tender sets no financial thresholds.</p>}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {a.financialMatch.map((f) => (
            <div key={f.requirement} className={`min-w-0 rounded-xl border bg-fill-1 p-4 ${metEdge(f.met)}`}>
              <div className="flex items-start justify-between gap-2">
                <span className="line-clamp-3 min-w-0 break-words text-sm font-medium text-fg" title={f.requirement}>
                  {f.requirement}
                </span>
                <MetChip met={f.met} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="min-w-0 rounded-lg bg-surface p-2">
                  <dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Required</dt>
                  <dd className={`mt-0.5 break-words text-fg ${f.met === true ? 'line-clamp-3' : ''}`} title={f.required}>
                    {f.required}
                  </dd>
                </div>
                <div className="min-w-0 rounded-lg bg-surface p-2">
                  <dt className="text-[10px] uppercase tracking-wider text-fg-subtle">Actual</dt>
                  <dd className={`mt-0.5 break-words text-fg ${f.met === true ? 'line-clamp-3' : ''}`} title={f.actual}>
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
              <Gavel size={11} aria-hidden />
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
              <Gavel size={13} aria-hidden className="text-danger-dot" />
              Disqualification & mandatory clauses
              <span className="font-mono text-[11px] font-normal text-fg-subtle">{report.disqualification.length}</span>
            </div>
            <TableWrap className={STATED_TABLE}>
              <colgroup>
                <col className="w-[24%]" />
                <col />
                <col className="w-[310px]" />
              </colgroup>
              <thead className="bg-fill-1">
                <tr>
                  <th className={TH}>Clause</th>
                  <th className={TH}>What the tender says</th>
                  <th className={TH}>Page / clause</th>
                </tr>
              </thead>
              <tbody>
                {report.disqualification.length === 0 && (
                  <tr>
                    <td colSpan={3} className={`${TD} py-6 text-center text-fg-subtle`}>
                      No rejection clauses were found in this tender.
                    </td>
                  </tr>
                )}
                {report.disqualification.map((d) => (
                  <Row key={d.clause + d.pageClause}>
                    <td className={`${TD} break-words font-medium text-fg`}>{d.clause}</td>
                    <td className={`${TD} break-words`}>{d.whatTenderSays}</td>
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
