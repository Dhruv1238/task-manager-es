import type { CompanyProfile, TenderBundle } from '../data/types'
import type { LogLine } from '../ui/TypewriterLog'
import type { Tone } from '../ui/tones'
import { SOURCE_META } from '../data/feed'
import { fmtDate, fmtDateTime, relTime } from '../lib/format'

/**
 * The scripted "AI run" for one tender. Every line is derived from the real
 * report + assessment so the animation narrates facts, not filler. Times are
 * milliseconds at 1× speed; the hook scales them.
 */

export type RunStepId = 'ingest' | 'parse' | 'extract' | 'match' | 'eligibility' | 'classify' | 'plan'
export const RUN_STEP_IDS: RunStepId[] = ['ingest', 'parse', 'extract', 'match', 'eligibility', 'classify', 'plan']

export interface Finding {
  id: string
  step: RunStepId
  label: string
  value: string
  tone?: Tone
  pageClause?: string
}

export type RunEvent =
  | { at: number; kind: 'step'; step: RunStepId; detail: string }
  | { at: number; kind: 'log'; line: LogLine }
  | { at: number; kind: 'finding'; finding: Finding }
  | { at: number; kind: 'done' }

function notSpecified(v: string | undefined): boolean {
  return !v || /^not specified/i.test(v.trim())
}

function short(v: string, max = 72): string {
  const t = v.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

export function buildRunScript(bundle: TenderBundle, company: CompanyProfile): RunEvent[] {
  const { feed, report, assessment } = bundle
  const ev: RunEvent[] = []
  let t = 0
  let n = 0
  const id = () => `${feed.id}-${n++}`

  const step = (s: RunStepId, detail: string) => ev.push({ at: t, kind: 'step', step: s, detail })
  const log = (kind: LogLine['kind'], text: string, dt: number, meta?: string) => {
    t += dt
    ev.push({ at: t, kind: 'log', line: { id: id(), kind, text, meta } })
  }
  const finding = (s: RunStepId, label: string, value: string, dt: number, tone?: Tone, pageClause?: string) => {
    t += dt
    ev.push({ at: t, kind: 'finding', finding: { id: id(), step: s, label, value, tone, pageClause } })
  }

  const src = SOURCE_META[feed.source.platform]
  const mirror = feed.source.mirrorOf ? SOURCE_META[feed.source.mirrorOf] : null
  const pages = report.pages || feed.attachment?.pages || 0
  const clauseRefs = new Set<string>()
  const collect = (ref?: string) => {
    if (ref && !notSpecified(ref)) clauseRefs.add(ref)
  }
  Object.values(report.snapshot).forEach((s) => collect(s.pageClause))
  report.importantDates.forEach((d) => collect(d.pageClause))
  ;[
    ...report.eligibility.company,
    ...report.eligibility.experience,
    ...report.eligibility.financial,
    ...report.eligibility.other,
  ].forEach((e) => collect(e.pageClause))
  report.disqualification.forEach((d) => collect(d.pageClause))
  report.documentsRequired.forEach((d) => collect(d.pageClause))
  report.financial.forEach((f) => collect(f.pageClause))
  report.risks.forEach((r) => collect(r.pageClause))
  const annexures = report.documentsRequired.filter((d) => /annex|form|format|appendix/i.test(d.formatAnnexure)).length

  // ── 1. Ingest ──────────────────────────────────────────────────────────
  step('ingest', `Pulling from ${src.label}`)
  log('step', `Watching ${src.label}${mirror ? ` (mirror of ${mirror.label})` : ''} for new listings…`, 150)
  log(
    'info',
    `Matched watch profile — "${feed.category}" · relevance ${Math.round(feed.relevance * 100)}%`,
    650,
    feed.matchedKeywords.slice(0, 3).join(' · '),
  )
  log('ok', `Captured ${feed.referenceNo} · ${relTime(feed.source.capturedAt)}`, 550)
  if (feed.attachment) {
    log('info', `Downloading ${feed.attachment.name} · ${feed.attachment.pages} pages · ${feed.attachment.sizeMb.toFixed(1)} MB`, 500)
  }
  finding('ingest', 'Source', `${src.label}${mirror ? ` via ${mirror.label}` : ''}`, 350, src.tone as Tone)
  finding('ingest', 'Authority', short(feed.authority, 60), 300)
  log('ok', assessment.aiNarrative.ingest, 500)

  // ── 2. Parse ───────────────────────────────────────────────────────────
  step('parse', `Parsing ${pages} pages`)
  log('step', `Layout parse + OCR on ${pages} pages`, 250)
  const checkpoints = [Math.round(pages * 0.3), Math.round(pages * 0.65), pages]
  checkpoints.forEach((p, i) =>
    log(
      'info',
      `Page ${p}/${pages} — ${i === 0 ? 'instructions to bidders' : i === 1 ? 'eligibility & evaluation' : 'annexures & forms'}`,
      520,
    ),
  )
  log('ok', `Indexed ${clauseRefs.size} clause references · ${annexures} annexures / forms`, 450)
  finding('parse', 'Document', `${pages} pages · ${clauseRefs.size} clause refs`, 200, 'cool')
  log('ok', assessment.aiNarrative.parse, 400)

  // ── 3. Extract ─────────────────────────────────────────────────────────
  step('extract', 'Building the 19-section report')
  log('step', 'Filling the Tender Command Center template (sections 1–19)', 250)
  const snap = report.snapshot
  const pick: { key: keyof typeof snap; label: string; tone?: Tone }[] = [
    { key: 'referenceNo', label: 'Reference' },
    { key: 'projectType', label: 'Project type', tone: 'brandtone' },
    { key: 'estimatedBudget', label: 'Estimated budget' },
    { key: 'tenderFee', label: 'Tender fee' },
    { key: 'emd', label: 'EMD', tone: 'warn' },
    { key: 'emdExemption', label: 'EMD exemption' },
    { key: 'performanceSecurity', label: 'Performance security' },
    { key: 'bidValidityDays', label: 'Bid validity' },
    { key: 'consortiumAllowed', label: 'Consortium' },
  ]
  pick.forEach((p) => {
    const s = snap[p.key]
    if (!s) return
    const missing = notSpecified(s.value)
    finding('extract', p.label, missing ? 'Not specified — logged in §15' : short(s.value), 330, missing ? 'neutral' : p.tone, s.pageClause)
  })
  const deadline = report.importantDates.find((d) => /submission|closing|bid end/i.test(d.event))
  if (deadline)
    finding(
      'extract',
      'Bid submission',
      `${fmtDate(deadline.date)}${deadline.time && !notSpecified(deadline.time) ? ` · ${deadline.time}` : ''}`,
      350,
      'danger',
      deadline.pageClause,
    )
  const pres = report.importantDates.find((d) => /presentation/i.test(d.event))
  if (pres)
    finding(
      'extract',
      'Technical presentation',
      `${fmtDate(pres.date)}${pres.time && !notSpecified(pres.time) ? ` · ${pres.time}` : ''}`,
      300,
      'accent',
      pres.pageClause,
    )
  finding(
    'extract',
    'Evaluation',
    `${short(report.evaluation.method, 48)}${notSpecified(report.evaluation.technicalWeightage) ? '' : ` · T ${short(report.evaluation.technicalWeightage, 24)} / F ${short(report.evaluation.financialWeightage, 24)}`}`,
    320,
    'info',
    report.evaluation.pageClause,
  )
  const criteria =
    report.eligibility.company.length +
    report.eligibility.experience.length +
    report.eligibility.financial.length +
    report.eligibility.other.length
  log(
    'info',
    `${criteria} eligibility criteria · ${report.disqualification.length} rejection clauses · ${report.documentsRequired.length} documents required`,
    400,
  )
  if (report.missingUnclear.length)
    log('warn', `${report.missingUnclear.length} items missing / unclear in the RFP → pre-bid queries drafted`, 400)
  log('ok', assessment.aiNarrative.extract, 450)

  // ── 4. Match repository ────────────────────────────────────────────────
  step('match', 'Matching document repository')
  log(
    'step',
    `Scanning the company repository (${company.repository.length} documents) against ${assessment.documentChecklist.length} required`,
    250,
  )
  const have = assessment.documentChecklist.filter((d) => d.status === 'Have')
  const missing = assessment.documentChecklist.filter((d) => d.status === 'Missing' || d.status === 'Expired')
  const prepare = assessment.documentChecklist.filter((d) => d.status === 'To Prepare' || d.status === 'In Progress')
  have.slice(0, 6).forEach((d) => {
    const repo = company.repository.find((r) => r.id === d.repositoryId)
    log('ok', `${d.document} — attached from repository`, 330, repo ? repo.file : undefined)
  })
  if (have.length > 6) log('ok', `…and ${have.length - 6} more attached automatically`, 250)
  missing.slice(0, 5).forEach((d) => log('warn', `${d.document} — not in repository → task for ${d.owner}`, 360))
  if (missing.length > 5) log('warn', `…${missing.length - 5} more missing`, 200)
  log('info', `${prepare.length} bid forms / undertakings to prepare from the RFP annexures`, 350)
  finding(
    'match',
    'Documents',
    `${have.length} ready · ${prepare.length} to prepare · ${missing.length} missing`,
    250,
    missing.length ? 'warn' : 'success',
  )
  log('ok', assessment.aiNarrative.match, 450)

  // ── 5. Eligibility ─────────────────────────────────────────────────────
  step('eligibility', 'Checking eligibility')
  log('step', `Running ${assessment.complianceMatrix.length} compliance checks against the company profile`, 250)
  const ordered = [...assessment.complianceMatrix].sort((a, b) => Number(b.mandatory) - Number(a.mandatory))
  ordered.slice(0, 8).forEach((c) => {
    const kind = c.status === 'Compliant' ? 'ok' : c.status === 'Non-Compliant' ? 'error' : 'warn'
    log(kind, `${c.mandatory ? '★ ' : ''}${c.requirement} — ${c.status}`, 380, c.pageClause)
  })
  if (ordered.length > 8) log('info', `…${ordered.length - 8} further checks recorded in the compliance matrix`, 250)
  const compliant = assessment.complianceMatrix.filter((c) => c.status === 'Compliant').length
  const nonCompliant = assessment.complianceMatrix.filter((c) => c.status === 'Non-Compliant').length
  const verify = assessment.complianceMatrix.filter((c) => c.status === 'Needs Verification').length
  finding(
    'eligibility',
    'Compliance',
    `${compliant} compliant · ${verify} to verify · ${nonCompliant} non-compliant`,
    300,
    nonCompliant ? 'danger' : verify ? 'warn' : 'success',
  )
  log('ok', assessment.aiNarrative.eligibility, 500)

  // ── 6. Classify ────────────────────────────────────────────────────────
  step('classify', 'Routing to a vertical')
  log('step', `Classifying scope: ${assessment.vertical.projectType}`, 250)
  log('info', assessment.vertical.rationale, 600)
  finding('classify', 'Vertical', assessment.vertical.name, 300, 'brandtone')
  finding('classify', 'Work types', assessment.vertical.workType.join(' · '), 250, 'accent')
  log('ok', assessment.aiNarrative.classify, 400)

  // ── 7. Plan ────────────────────────────────────────────────────────────
  step('plan', 'Generating the work plan')
  const teams = new Set(assessment.tasks.map((x) => x.team))
  log('step', `Drafting ${assessment.tasks.length} tasks across ${teams.size} teams, back-planned from the deadline`, 250)
  if (assessment.presentation.required) {
    log(
      'info',
      `Presentation required — ${assessment.presentation.when}. Deck to be ready by ${fmtDate(assessment.presentation.prepareBy)}`,
      500,
    )
  } else {
    log('info', 'No technical presentation in this evaluation — plan skips deck production', 400)
  }
  const critical = assessment.tasks.filter((x) => x.priority === 'critical')
  log('info', `${critical.length} critical-path tasks · first due ${critical[0] ? fmtDateTime(critical[0].due) : '—'}`, 400)
  finding('plan', 'Tasks', `${assessment.tasks.length} tasks · ${teams.size} teams`, 250, 'mint')
  log('ok', assessment.aiNarrative.plan, 450)
  log('step', `Verdict ready: ${assessment.verdict} — ${assessment.headline}`, 500)
  t += 600
  ev.push({ at: t, kind: 'done' })
  return ev
}

export function scriptDuration(script: RunEvent[]): number {
  return script.length ? script[script.length - 1].at : 0
}
