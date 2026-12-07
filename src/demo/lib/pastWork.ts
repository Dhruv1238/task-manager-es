import {
  ARCHIVE_DETAIL,
  PASTWORK_DETAIL,
  type EmbeddedCertificate,
  type JobClientTypeFacet,
  type JobFacets,
  type JobFamilyFacet,
  type PastJob,
  type PastJobCertificate,
  type PastJobFile,
  type PastJobService,
  type PastWorkChoiceInput,
  type PastWorkCriterion,
  type PastWorkListing,
  type ProofCertificateRef,
  type ProofFileRef,
  type ProofMeets,
  type ProofPick,
  type ProofPickService,
  type ProofPrintValue,
  type ProofSpec,
  type ProofSpecInput,
  type ProofValueScope,
} from '../api/types'
import { plural, transientFromError } from './archive'
import { fmtDate, fmtInr } from './format'

/**
 * Pure logic behind the live "Past work" panel (report/PastWorkPanel.tsx):
 * labels, the filter shown as chips and the edits made through them, the PUT
 * bodies for add / remove / swap, warning grouping, failure wording, defensive
 * reads of the service's answers and the panel's state reducer. No React, no
 * fetches. The value to print is the service's own text (`value.text`); only
 * the short figure on a card (`shortValue`) is the amount in the house format.
 */

// ── Labels ─────────────────────────────────────────────────────────────────

/** The service's kinds of work in its order, with display labels (the service's own labels win when sent). */
export const FAMILY_LABELS: Readonly<Record<string, string>> = {
  'event-management': 'Event management',
  'exhibition-pavilion': 'Exhibitions & pavilions',
  'social-media-digital': 'Social media & digital',
  pr: 'Public relations',
  'print-advertising': 'Print advertising',
  outdoor: 'Outdoor & OOH',
  'av-film-tvc': 'Films, TVCs & AV',
  radio: 'Radio',
  'printing-publication': 'Printing & publications',
  'creative-design': 'Creative & design',
  'website-app': 'Websites & apps',
  'webcast-streaming': 'Webcast & live streaming',
  'photography-videography': 'Photography & videography',
  manpower: 'Manpower',
  'hospitality-travel': 'Hospitality & travel',
  'cultural-celebrity': 'Cultural & celebrity',
  'media-buying': 'Media buying',
  other: 'Other work',
}
export const FAMILIES: readonly string[] = Object.keys(FAMILY_LABELS)

export const CLIENT_TYPE_LABELS: Readonly<Record<string, string>> = {
  'central-govt': 'Central Govt',
  'state-govt': 'State Govt',
  psu: 'PSU',
  'autonomous-body': 'Autonomous body',
  'industry-body': 'Industry body',
  private: 'Private',
  foreign: 'Foreign',
}
export const CLIENT_TYPES: readonly string[] = Object.keys(CLIENT_TYPE_LABELS)
/** What the picker reads "Govt / PSU" as. */
export const GOVT_CLIENT_TYPES: readonly string[] = ['central-govt', 'state-govt', 'psu', 'autonomous-body']

const humanize = (id: string): string => {
  const s = id.replace(/[-_]+/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : id
}

export const familyLabel = (id: string, known?: ReadonlyMap<string, string>): string =>
  known?.get(id) || FAMILY_LABELS[id] || humanize(id)

export const clientTypeLabel = (id: string): string => CLIENT_TYPE_LABELS[id] ?? humanize(id)

export const SOURCE_LABEL: Record<PastWorkCriterion['source'], string> = {
  eligibility: 'Eligibility',
  evaluation: 'Technical evaluation',
}

export const MEETS_LABEL: Record<ProofMeets, string> = {
  yes: 'Meets',
  unverified: 'Not verified',
  no: 'Does not meet',
}
export const MEETS_HINT: Record<ProofMeets, string> = {
  yes: 'Every condition holds with values read from the order',
  unverified: 'A value or date this requirement needs is not known for this job',
  no: 'A known value, date or client type falls short of this requirement',
}

const EVIDENCE_LABEL: Record<string, string> = {
  'line-item': 'line item in the order',
  'named-in-scope': 'named in the scope',
  mentioned: 'only mentioned',
}
export const evidenceLabel = (e: string): string => EVIDENCE_LABEL[e] ?? humanize(e).toLowerCase()

/** "Completion certificate" from "completion" / "completion-certificate"; "Certificate" when unknown. */
export function certificateKindLabel(kind: string | null | undefined): string {
  const k = (kind ?? '').trim()
  if (!k) return 'Certificate'
  const h = humanize(k)
  return /certificate/i.test(h) ? h : `${h} certificate`
}

export const orderLinkLabel = (page: number | null): string => (page != null && page >= 1 ? `Open order at p. ${page}` : 'Open order')

/** The client as the card shows it, and the full name for a tooltip. */
export function clientName(job: Pick<PastJob, 'client' | 'clientShort'>): { short: string; full: string } {
  const full = job.client?.trim() || job.clientShort?.trim() || ''
  const short = job.clientShort?.trim() || full
  return { short: short || 'Client not named', full }
}

/** The order date, else the period as written; null when neither is known. */
export function jobDateLabel(job: Pick<PastJob, 'orderDate' | 'periodAsWritten'>): string | null {
  if (job.orderDate) return fmtDate(job.orderDate)
  return job.periodAsWritten?.trim() || null
}

/** "WO No. <number>" as bid forms cite it (a "No." the order already prints is not doubled); null without a number. */
export function orderNoLabel(job: Pick<PastJob, 'orderNo'>): string | null {
  const raw = job.orderNo?.trim() ?? ''
  const n = raw.replace(/^(?:(?:w\.?\s*o\.?|work\s+order)\s*)?no(?:\.|:|\s)\s*[:.-]?\s*/i, '').trim()
  return n ? `WO No. ${n}` : null
}

/** A certificate printed inside one of the job's files, and where: the order file, or another file of the job. */
export interface EmbeddedProof {
  certificate: EmbeddedCertificate
  /** The other job file it is printed in, by name; null when it is in the order file. */
  otherFile: string | null
  /** The file the service names as holding it, opened at the certificate's page; null when it names none. */
  file: ProofFileRef | null
  /** The certificate's page, as the service gives it. */
  page: number | null
}

/**
 * The embedded certificate a pick can cite, placed as the service places it: in the order file
 * when `certificateInOrderFile` says so, else in the file `embeddedCertificateFile` names, else in
 * the file the job's record names (shown, never linked); null when the service places it nowhere.
 * The link is always the service's: no file is looked up here by name.
 */
export function embeddedProof(pick: Pick<ProofPick, 'job' | 'certificateInOrderFile' | 'embeddedCertificateFile'>): EmbeddedProof | null {
  const e = pick.job.embeddedCertificate
  if (!e) return null
  const file = pick.embeddedCertificateFile
  const page = file?.page ?? e.page
  if (pick.certificateInOrderFile) return { certificate: e, otherFile: null, file, page }
  const name = file?.fileName.trim() || e.inFile?.trim() || ''
  return name ? { certificate: e, otherFile: name, file, page } : null
}

/** What the printed value is: "value of this service" / "order value", then the composite note when there is one. */
export function valueCaption(v: Pick<ProofPrintValue, 'scope' | 'compositeNote'>): string {
  const what = v.scope === 'service' ? 'value of this service' : 'order value'
  const note = v.compositeNote?.trim()
  return note ? `${what}, ${note}` : what
}

/** The year a job is filed under on its card: the order's, else its period's first; null when neither is known. */
export function jobYear(job: Pick<PastJob, 'orderDate' | 'periodStart' | 'periodAsWritten'>): string | null {
  const iso = /^(\d{4})-\d{2}/.exec(job.orderDate ?? '') ?? /^(\d{4})-\d{2}/.exec(job.periodStart ?? '')
  if (iso) return iso[1]
  return /\b(?:19|20)\d{2}\b/.exec(job.periodAsWritten ?? '')?.[0] ?? null
}

/**
 * The value on a card, short: the amount in the house format ("₹7.2 L"), or the service's own text
 * when it sends no amount; "" when there is no value. The text as printed stays one click away.
 */
export function shortValue(v: Pick<ProofPrintValue, 'amountInr' | 'text'>): string {
  if (!v.text) return ''
  return v.amountInr != null && v.amountInr > 0 ? fmtInr(v.amountInr) : v.text
}

/** Warnings that belong on the certificate line, and the rest for the warning list. */
export function splitWarnings(warnings: readonly string[]): { certificate: string[]; other: string[] } {
  const certificate: string[] = []
  const other: string[] = []
  for (const w of warnings) (/certificate/i.test(w) ? certificate : other).push(w)
  return { certificate, other }
}

// ── Money (the filter's minimum only; picks carry their own text) ──────────

/** Indian digit grouping: 30000000 → "Rs 3,00,00,000". */
export const fmtRupees = (n: number): string => `Rs ${Math.round(n).toLocaleString('en-IN')}`

const UNIT: Record<string, number> = {
  cr: 1e7,
  crs: 1e7,
  crore: 1e7,
  crores: 1e7,
  l: 1e5,
  lac: 1e5,
  lacs: 1e5,
  lakh: 1e5,
  lakhs: 1e5,
  k: 1e3,
  thousand: 1e3,
}

/** "3 Cr", "3.5 crore", "50 lakh", "Rs 5,00,00,000", "₹500000" → rupees; null when it is not a positive amount. */
export function parseInrInput(text: string): number | null {
  const t = text
    .toLowerCase()
    .replace(/₹|\brs\.?|\binr\b|\/-/g, ' ')
    .replace(/,/g, '')
    .trim()
  const m = /^(\d+(?:\.\d+)?|\.\d+)\s*([a-z]+)?\.?$/.exec(t)
  if (!m) return null
  const unit = m[2] ? UNIT[m[2]] : 1
  if (unit === undefined) return null
  const value = Math.round(Number(m[1]) * unit)
  return Number.isFinite(value) && value > 0 ? value : null
}

/** The minimum values a filter may carry: what the service reads from tender wording and accepts back. */
export const MIN_VALUE_FLOOR_INR = 10_000
export const MIN_VALUE_CEILING_INR = 1e12 // Rs 1,00,000 crore
export const minValueInRange = (n: number): boolean => n >= MIN_VALUE_FLOOR_INR && n <= MIN_VALUE_CEILING_INR

// ── The filter as chips, and the edits made through them ───────────────────

export type SpecChip =
  | { kind: 'family'; id: string; label: string }
  | { kind: 'any-family'; label: string }
  | { kind: 'min-value'; label: string; set: boolean }
  | { kind: 'since'; label: string; set: boolean }
  | { kind: 'clients'; label: string; set: boolean }
  | { kind: 'certificate'; label: string; on: boolean }

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))

/** "Any client", "Govt / PSU clients", or the types named ("PSU / Private clients"). */
export function clientTypesLabel(types: readonly string[]): string {
  if (!types.length) return 'Any client'
  if (sameSet([...new Set(types)], GOVT_CLIENT_TYPES)) return 'Govt / PSU clients'
  return `${types.map(clientTypeLabel).join(' / ')} clients`
}

export const minValueLabel = (spec: Pick<ProofSpec, 'minValueInr' | 'valueScope'>): string =>
  spec.minValueInr != null
    ? `Min ${fmtRupees(spec.minValueInr)} · ${spec.valueScope === 'service' ? 'this service' : 'whole order'}`
    : 'No minimum value'

/** The spec as the chips show it, in a fixed order: kinds of work, minimum, since, clients, certificate. */
export function specChips(spec: ProofSpec, labelOf: (family: string) => string = (f) => familyLabel(f)): SpecChip[] {
  const chips: SpecChip[] = spec.families.length
    ? spec.families.map((id) => ({ kind: 'family' as const, id, label: labelOf(id) }))
    : [{ kind: 'any-family', label: 'Any kind of work' }]
  chips.push({ kind: 'min-value', label: minValueLabel(spec), set: spec.minValueInr != null })
  const until = spec.until ? fmtDate(spec.until) : null
  const period = spec.since
    ? until ? `${fmtDate(spec.since)} to ${until}` : `Since ${fmtDate(spec.since)}`
    : until ? `Up to ${until}` : 'Any date'
  chips.push({ kind: 'since', label: period, set: Boolean(spec.since || until) })
  chips.push({ kind: 'clients', label: clientTypesLabel(spec.clientTypes), set: spec.clientTypes.length > 0 })
  chips.push({
    kind: 'certificate',
    label: spec.needsCertificate ? 'Certificate needed' : 'No certificate needed',
    on: spec.needsCertificate,
  })
  return chips
}

export const addFamily = (spec: ProofSpec, id: string): ProofSpec =>
  spec.families.includes(id) ? spec : { ...spec, families: [...spec.families, id] }

/** With no kind of work left there is no service to hold a minimum to: it applies to the whole order. */
export function removeFamily(spec: ProofSpec, id: string): ProofSpec {
  const families = spec.families.filter((f) => f !== id)
  return { ...spec, families, valueScope: families.length ? spec.valueScope : 'order' }
}

/** "service" only when the filter names a kind of work; without one the minimum applies to the whole order. */
export const setMinValue = (spec: ProofSpec, amount: number | null, scope: ProofValueScope): ProofSpec => ({
  ...spec,
  minValueInr: amount != null && Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null,
  valueScope: spec.families.length ? scope : 'order',
})

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** 1 April of the financial year `years` before the one `now` falls in (the picker's window): "2023-04-01". */
export function fyStart(now: Date, years: number): string {
  const fy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
  return `${fy - years}-04-01`
}

export const setSince = (spec: ProofSpec, iso: string | null): ProofSpec => ({
  ...spec,
  since: iso && ISO_DAY.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso : null,
})

/** Distinct types in the canonical order (unknown ids last). */
export const setClientTypes = (spec: ProofSpec, ids: readonly string[]): ProofSpec => ({
  ...spec,
  clientTypes: [...new Set(ids.filter(Boolean))].sort(
    (a, b) => (CLIENT_TYPES.indexOf(a) + 1 || 99) - (CLIENT_TYPES.indexOf(b) + 1 || 99) || a.localeCompare(b),
  ),
})

export const setNeedsCertificate = (spec: ProofSpec, on: boolean): ProofSpec => ({ ...spec, needsCertificate: on })

/** Exactly the spec fields a PUT sends, arrays copied; never `label` (the service derives it from the tender). */
export const specToWire = (s: ProofSpec | ProofSpecInput): ProofSpecInput => ({
  families: [...s.families],
  minValueInr: s.minValueInr,
  valueScope: s.valueScope,
  since: s.since,
  clientTypes: [...s.clientTypes],
  count: s.count,
  needsCertificate: s.needsCertificate,
  keywords: [...s.keywords],
})

/** True when two specs ask for the same thing (an editor applied without a change saves nothing). Client types are a set. */
export function sameSpec(a: ProofSpec, b: ProofSpec): boolean {
  const key = (s: ProofSpec) => JSON.stringify({ ...specToWire(s), clientTypes: [...s.clientTypes].sort() })
  return key(a) === key(b)
}

// ── PUT bodies (each carries the whole choice: pins, removals and the filter) ──

/** An edited filter is sent back whole so it survives the save; an unedited one stays the tender's (null). */
const keptSpec = (c: PastWorkCriterion): ProofSpecInput | null => (c.edited ? specToWire(c.spec) : null)
const dropping = (ids: readonly string[], ...out: string[]) => ids.filter((x) => !out.includes(x))

/**
 * Add (pin) a job: it joins the picks whatever its score, after the jobs already pinned. A job
 * that meets every condition takes the place of the lowest automatic pick; any other job is
 * added on top of the picks.
 */
export const pinBody = (c: PastWorkCriterion, jobId: string): PastWorkChoiceInput => ({
  pinned: [...dropping(c.pinned, jobId), jobId],
  removed: dropping(c.removed, jobId),
  spec: keptSpec(c),
})

/** What Add does to the picks, for its tooltip: `automaticPicks` = picks the reviewer did not add. */
export const addHint = (meets: ProofMeets, automaticPicks: number): string =>
  meets === 'yes' && automaticPicks > 0 ? 'Add it in place of the lowest automatic pick' : 'Add it on top of the picks'

/** Remove a job: it leaves the picks and is not offered again. */
export const removeBody = (c: PastWorkCriterion, jobId: string): PastWorkChoiceInput => ({
  pinned: dropping(c.pinned, jobId),
  removed: [...dropping(c.removed, jobId), jobId],
  spec: keptSpec(c),
})

/**
 * Swap one named pick for an alternative in one PUT: the old job is removed and the new one
 * pinned (in the old one's pin slot when it had one). The other picks are untouched.
 */
export function swapBody(c: PastWorkCriterion, outId: string, inId: string): PastWorkChoiceInput {
  const pinned = c.pinned.includes(outId)
    ? [...new Set(c.pinned.map((x) => (x === outId ? inId : x)))]
    : [...dropping(c.pinned, inId), inId]
  return { pinned, removed: [...dropping(c.removed, outId, inId), outId], spec: keptSpec(c) }
}

/** Puts every removed job back in play. */
export const restoreBody = (c: PastWorkCriterion): PastWorkChoiceInput => ({ pinned: [...c.pinned], removed: [], spec: keptSpec(c) })

/** Saves an edited filter. */
export const specBody = (c: PastWorkCriterion, spec: ProofSpec): PastWorkChoiceInput => ({
  pinned: [...c.pinned],
  removed: [...c.removed],
  spec: specToWire(spec),
})

/** Back to the filter the tender's wording gives. */
export const resetSpecBody = (c: PastWorkCriterion): PastWorkChoiceInput => ({ pinned: [...c.pinned], removed: [...c.removed], spec: null })

/**
 * The filter in one line, for the closed state: "Social media & digital · any value · since 1 Apr 2023
 * · Govt / PSU clients · certificate needed". The chips say the same, one by one.
 */
export function specSummary(spec: ProofSpec, labelOf: (family: string) => string = (f) => familyLabel(f)): string {
  const quiet = (label: string) => label.replace(/^(Any|Since|Up to|Certificate|No certificate)\b/, (m) => m.toLowerCase())
  const kinds = spec.families.length ? spec.families.map(labelOf).join(', ') : 'any kind of work'
  const value =
    spec.minValueInr != null ? `min ${fmtInr(spec.minValueInr)} (${spec.valueScope === 'service' ? 'this service' : 'whole order'})` : 'any value'
  const rest = specChips(spec, labelOf)
    .filter((c) => c.kind === 'since' || c.kind === 'clients' || c.kind === 'certificate')
    .map((c) => quiet(c.label))
  return [kinds, value, ...rest].join(' · ')
}

// ── Counts ─────────────────────────────────────────────────────────────────

/** Jobs a requirement asks for when the service does not say: the spec's count, else 1. */
const neededFallback = (spec: ProofSpec): number => (spec.count != null && spec.count > 0 ? spec.count : 1)

export interface NeededLine {
  /** Jobs meeting every condition, up to what is needed. */
  met: number
  needed: number
  /** How many more jobs meeting every condition the buyer asks for. */
  short: number
  /** A requirement the service could not work out (it needs nothing and says why in its notes). */
  failed: boolean
  /** "2 of 3 needed"; "Not worked out" for a failed requirement. */
  label: string
}

/** "2 of 3 needed": jobs meeting every condition against what the service says the buyer asks for. */
export function neededLine(c: Pick<PastWorkCriterion, 'needed' | 'shortfall'>): NeededLine {
  const needed = Math.max(0, c.needed)
  if (needed === 0) return { met: 0, needed: 0, short: 0, failed: true, label: 'Not worked out' }
  const met = Math.max(0, needed - Math.max(0, c.shortfall))
  return { met, needed, short: needed - met, failed: false, label: `${met} of ${needed} needed` }
}

/** The one line a requirement block shows, open or closed: "2 of 3 needed · 1 short" / "3 of 3 needed". */
export function blockSummary(c: Pick<PastWorkCriterion, 'needed' | 'shortfall'>): string {
  const n = neededLine(c)
  return n.short > 0 ? `${n.label} · ${n.short} short` : n.label
}

// ── Which requirement blocks are open ──────────────────────────────────────

/** Up to this many requirements every block opens; with more, only the ones that need a look do. */
export const OPEN_ALL_UP_TO = 4

/** Open by default: every block when there are few requirements, else a block short of proof or not worked out. */
export function blockOpenByDefault(c: Pick<PastWorkCriterion, 'needed' | 'shortfall'>, requirements: number): boolean {
  if (requirements <= OPEN_ALL_UP_TO) return true
  const n = neededLine(c)
  return n.failed || n.short > 0
}

/** Criterion key → open (true) or closed (false), as the reviewer left it. */
export type BlockChoices = Readonly<Record<string, boolean>>
export const NO_BLOCK_CHOICES: BlockChoices = Object.freeze({})

/** Each requirement's default as the listing gives it (context has no block). */
export function blockDefaults(criteria: readonly PastWorkCriterion[]): Record<string, boolean> {
  const { requirements } = splitCriteria(criteria)
  return Object.fromEntries(requirements.map((c) => [c.key, blockOpenByDefault(c, requirements.length)]))
}

/**
 * The reviewer's choice for the block, else the default fixed when it was first shown (so a save
 * that changes its shortfall never opens or closes it), else its default now.
 */
export const isBlockOpen = (
  choices: BlockChoices,
  defaults: BlockChoices,
  c: Pick<PastWorkCriterion, 'key' | 'needed' | 'shortfall'>,
  requirements: number,
): boolean => choices[c.key] ?? defaults[c.key] ?? blockOpenByDefault(c, requirements)

export interface BlockMemory {
  /** The choices made for a tender's blocks; the same object until one changes. */
  choices: (tenderId: string) => BlockChoices
  /** Records choices for some of a tender's blocks (the others keep theirs). */
  set: (tenderId: string, changes: Record<string, boolean>) => void
  subscribe: (listener: () => void) => () => void
}

/**
 * Which blocks the reviewer opened or closed, per tender and criterion key, in memory only: kept
 * while the page is open (a reload of the listing, a save or a switch to another tab keeps
 * them), forgotten when the page is reloaded. Shaped for useSyncExternalStore.
 */
export function createBlockMemory(): BlockMemory {
  const byTender = new Map<string, BlockChoices>()
  const listeners = new Set<() => void>()
  return {
    choices: (tenderId) => byTender.get(tenderId) ?? NO_BLOCK_CHOICES,
    set: (tenderId, changes) => {
      byTender.set(tenderId, { ...byTender.get(tenderId), ...changes })
      for (const l of [...listeners]) l()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** The page's memory of open blocks. */
export const blockMemory: BlockMemory = createBlockMemory()

type Countable = { shortfall: number; isRequirement?: boolean; needed?: number }

/**
 * The panel header's hint over the requirements (context is not counted): "3 requirements · 1
 * short of proof", with the ones the service could not work out (needed 0) named apart; "all
 * covered" only when every requirement is.
 */
export function pastWorkSummary(criteria: readonly Countable[]): string {
  const reqs = criteria.filter((c) => c.isRequirement !== false)
  if (reqs.length === 0) return 'no experience requirement found'
  const failed = reqs.filter((c) => c.needed === 0).length
  const short = reqs.filter((c) => c.needed !== 0 && c.shortfall > 0).length
  const parts = [plural(reqs.length, 'requirement', 'requirements')]
  if (short) parts.push(`${short} short of proof`)
  if (failed) parts.push(`${failed} not worked out`)
  return parts.length > 1 ? parts.join(' · ') : `${parts[0]} · all covered`
}

/** Requirements (each a block with picks) and context (wording listed together, text only), each in the service's order. */
export function splitCriteria<T extends { isRequirement?: boolean }>(criteria: readonly T[]): { requirements: T[]; context: T[] } {
  const requirements: T[] = []
  const context: T[] = []
  for (const c of criteria) (c.isRequirement === false ? context : requirements).push(c)
  return { requirements, context }
}

// ── Failures ───────────────────────────────────────────────────────────────

export interface PastWorkFailure {
  status: number
  message: string
}

/** A HiveApiError (or anything with a numeric status) as a failure; anything else is status 0. */
export function failureOf(e: unknown): PastWorkFailure {
  if (e && typeof e === 'object' && typeof (e as { status?: unknown }).status === 'number') {
    return { status: (e as { status: number }).status, message: e instanceof Error ? e.message : String((e as { message?: unknown }).message ?? '') }
  }
  return { status: 0, message: e instanceof Error ? e.message : String(e) }
}

export type PastWorkOutageKind = 'not-loaded' | 'not-configured' | 'unreachable' | 'guard' | 'unsupported'

export interface PastWorkOutage {
  kind: PastWorkOutageKind
  title: string
  body: string
  /** What the service said (never a URL or credentials). */
  detail: string | null
}

const OUTAGE: Record<PastWorkOutageKind, { title: string; body: string }> = {
  'not-loaded': {
    title: 'Past work is not loaded yet',
    body: 'The job records read from the work orders are not in the archive database yet. Once they are loaded, check again.',
  },
  'not-configured': {
    title: 'The archive is not set up on this service',
    body: 'Past work is read from the company archive, and this HIVE service has no archive connection configured.',
  },
  unreachable: {
    title: 'The archive is out of reach',
    body: 'Past work is read from the archive database, which is reachable only on the office VPN. Connect to the VPN, then check again.',
  },
  guard: {
    title: 'Past work is paused for safety',
    body: 'HIVE could not find the list of restricted files it uses to keep salary records out, so it is not reading the archive.',
  },
  unsupported: {
    title: 'This HIVE service has no past-work picker',
    body: 'The service running now predates it. Update it, then check again.',
  },
}

/**
 * Why past work cannot be shown at all (a quiet notice), or null for a
 * failure that is shown as an inline, retryable error. A 404 means the
 * service has no past-work routes, so pass `missingRoute` only for the load.
 */
export function pastWorkOutage(status: number, message: string, { missingRoute = true } = {}): PastWorkOutage | null {
  const m = message.toLowerCase()
  const outage = (kind: PastWorkOutageKind, detail: string | null = message || null): PastWorkOutage => ({ kind, ...OUTAGE[kind], detail })
  if (status === 404 && missingRoute) return outage('unsupported', null)
  if (status !== 503) return null
  if (m.includes(PASTWORK_DETAIL.notLoaded)) return outage('not-loaded')
  if (m.includes(ARCHIVE_DETAIL.notConfigured) || m.includes('not configured')) return outage('not-configured')
  if (m.includes(ARCHIVE_DETAIL.guardMissing) || m.includes('guard')) return outage('guard')
  if (m.includes(ARCHIVE_DETAIL.unreachable) || m.includes('unreachable') || m.includes('vpn')) return outage('unreachable')
  return null
}

const TRANSIENT_TEXT = {
  timeout: { title: 'The archive took too long to answer', body: 'Picking past work ran past the time limit. Try again.' },
  busy: { title: 'The archive is busy', body: 'Other searches are using it right now. Try again in a moment.' },
} as const

/**
 * True when a save got no answer this page could read (the service unreachable, the connection
 * dropped, or an answer it cannot parse): the change may or may not be stored. Every answer with
 * an HTTP status saved nothing, as the service guarantees.
 */
export const saveOutcomeUnknown = (f: PastWorkFailure): boolean => f.status === 0

const NOTHING_SAVED = 'Nothing was saved.'

/** A message as a sentence of its own, so the next one does not run on from it. */
const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`)

/** The title and body of an inline error for a failed load or save; `transient` for a busy or slow archive. */
export function describeFailure(f: PastWorkFailure, action: 'load' | 'save'): { title: string; body: string; transient: boolean } {
  if (action === 'save' && saveOutcomeUnknown(f)) {
    return {
      title: 'This page cannot tell whether that change was saved',
      body: `${sentence(f.message.trim() || 'HIVE gave no answer')} Retry sends it again; Reload shows what is saved.`,
      transient: false,
    }
  }
  const said = (body: string) => (action === 'save' ? `${NOTHING_SAVED} ${body}` : body)
  const slow = transientFromError(f.status, f.message)
  if (slow) return { title: TRANSIENT_TEXT[slow.kind].title, body: said(TRANSIENT_TEXT[slow.kind].body), transient: true }
  const outage = action === 'save' ? pastWorkOutage(f.status, f.message, { missingRoute: false }) : null
  if (outage) return { title: outage.title, body: said(outage.body), transient: false }
  return {
    title: action === 'load' ? 'Past work did not load' : 'That change was not saved',
    body: f.message.trim() || 'HIVE gave no reason.',
    transient: false,
  }
}

// ── Defensive reads of the service's answers ───────────────────────────────

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const bool = (v: unknown): boolean => v === true
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const strList = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string' && x !== '')
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const num = (v: unknown): number => numOrNull(v) ?? 0
const intOrNull = (v: unknown): number | null => {
  const n = numOrNull(v)
  return n !== null && Number.isInteger(n) ? n : null
}
/** A Decimal: a JSON number, or the numeric string pydantic writes. */
const money = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v)
  return null
}
const isoDay = (v: unknown): string | null => {
  const s = strOrNull(v)?.trim() ?? null
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}
/** A key in camelCase, or the snake_case a raw jsonb dict keeps. */
const pick = (o: Obj, camel: string, snake: string): unknown => (camel in o ? o[camel] : o[snake])

const MEETS = new Set<ProofMeets>(['yes', 'unverified', 'no'])

/** A spec; "service" with no kind of work reads as "order", as the service treats it. */
export function normalizeSpec(v: unknown): ProofSpec {
  const s = obj(v) ?? {}
  const count = intOrNull(s.count)
  const families = strList(s.families)
  return {
    label: str(s.label),
    families,
    minValueInr: money(s.minValueInr),
    valueScope: s.valueScope === 'service' && families.length > 0 ? 'service' : 'order',
    since: isoDay(s.since),
    ...(isoDay(s.until) ? { until: isoDay(s.until) } : {}),
    clientTypes: strList(s.clientTypes),
    count: count !== null && count > 0 ? count : null,
    needsCertificate: bool(s.needsCertificate),
    keywords: strList(s.keywords),
  }
}

function normalizeService(v: unknown): PastJobService | null {
  const s = obj(v)
  const family = str(s?.family)
  if (!s || !family) return null
  return {
    family,
    evidence: str(s.evidence),
    whatWasDone: strOrNull(s.whatWasDone),
    valueInr: money(s.valueInr),
    valueBasis: strOrNull(s.valueBasis),
    valueAsWritten: strOrNull(s.valueAsWritten),
    page: intOrNull(s.page),
    addedByCheck: bool(s.addedByCheck),
  }
}

function normalizeFile(v: unknown): PastJobFile | null {
  const f = obj(v)
  const sha256 = str(f?.sha256)
  if (!f || !sha256) return null
  return {
    sha256,
    fileName: str(f.fileName),
    part: num(f.part),
    pages: strOrNull(f.pages),
    docKind: strOrNull(f.docKind),
    isPrimary: bool(f.isPrimary),
    ext: strOrNull(f.ext),
    url: strOrNull(f.url),
  }
}

function normalizeJobCertificate(v: unknown): PastJobCertificate | null {
  const c = obj(v)
  const sha256 = str(c?.sha256)
  if (!c || !sha256) return null
  return {
    sha256,
    fileName: str(c.fileName),
    kind: strOrNull(c.kind),
    selfIssued: bool(c.selfIssued),
    certDate: isoDay(c.certDate),
    familiesNamed: strList(c.familiesNamed),
    performanceRemark: strOrNull(c.performanceRemark),
    match: str(c.match) || 'probable',
    url: strOrNull(c.url),
  }
}

function normalizeEmbedded(v: unknown): EmbeddedCertificate | null {
  const e = obj(v)
  if (!e) return null
  return {
    kind: strOrNull(e.kind),
    issuedBy: strOrNull(pick(e, 'issuedBy', 'issued_by')),
    date: isoDay(e.date),
    namesFamilies: strList(pick(e, 'namesFamilies', 'names_families')),
    page: intOrNull(e.page),
    inFile: strOrNull(pick(e, 'inFile', 'in_file')),
  }
}

/** A job, or null without a job id. */
export function normalizeJob(v: unknown): PastJob | null {
  const j = obj(v)
  const jobId = str(j?.jobId)
  if (!j || !jobId) return null
  return {
    jobId,
    client: strOrNull(j.client),
    clientShort: strOrNull(j.clientShort),
    clientType: str(j.clientType) || 'unknown',
    parent: strOrNull(j.parent),
    endClient: strOrNull(j.endClient),
    addressedTo: strOrNull(j.addressedTo),
    jobTitle: strOrNull(j.jobTitle),
    eventName: strOrNull(j.eventName),
    orderNo: strOrNull(j.orderNo),
    tenderRef: strOrNull(j.tenderRef),
    orderDate: isoDay(j.orderDate),
    periodStart: isoDay(j.periodStart),
    periodEnd: isoDay(j.periodEnd),
    periodAsWritten: strOrNull(j.periodAsWritten),
    place: strOrNull(j.place),
    amountInr: money(j.amountInr),
    amountBasis: str(j.amountBasis) || 'unknown',
    amountAsWritten: strOrNull(j.amountAsWritten),
    amountPage: intOrNull(j.amountPage),
    amountSure: bool(j.amountSure),
    amountComputed: money(j.amountComputed),
    amountFormula: strOrNull(j.amountFormula),
    scopeDetail: strOrNull(j.scopeDetail),
    docKind: strOrNull(j.docKind),
    status: str(j.status) || 'unknown',
    confidence: str(j.confidence) || 'medium',
    cautions: strList(j.cautions),
    folderCategories: strList(j.folderCategories),
    relatedGroup: strOrNull(j.relatedGroup),
    inRegister: bool(j.inRegister),
    embeddedCertificate: normalizeEmbedded(j.embeddedCertificate),
    services: list(j.services).flatMap((s) => normalizeService(s) ?? []),
    files: list(j.files).flatMap((f) => normalizeFile(f) ?? []),
    certificates: list(j.certificates).flatMap((c) => normalizeJobCertificate(c) ?? []),
  }
}

function normalizePickService(v: unknown): ProofPickService | null {
  const s = obj(v)
  const family = str(s?.family)
  if (!s || !family) return null
  return {
    family,
    label: str(s.label) || familyLabel(family),
    evidence: str(s.evidence),
    whatWasDone: strOrNull(s.whatWasDone),
    valueInr: money(s.valueInr),
    page: intOrNull(s.page),
  }
}

function normalizeValue(v: unknown): ProofPrintValue {
  const p = obj(v) ?? {}
  const text = str(p.text).trim()
  const scope = p.scope === 'service' || p.scope === 'order' ? p.scope : 'none'
  return {
    amountInr: money(p.amountInr),
    basis: str(p.basis) || 'unknown',
    scope: text ? scope : 'none',
    text,
    compositeNote: strOrNull(p.compositeNote),
  }
}

/** The order file, or the file holding an embedded certificate; null without a hash or a name. */
function normalizeFileRef(v: unknown): ProofFileRef | null {
  const o = obj(v)
  if (!o) return null
  const sha256 = str(o.sha256)
  const fileName = str(o.fileName)
  if (!sha256 && !fileName) return null
  const page = intOrNull(o.page)
  return { sha256, fileName, url: strOrNull(o.url), page: page !== null && page >= 1 ? page : null }
}

function normalizeCertificateRef(v: unknown): ProofCertificateRef | null {
  const c = obj(v)
  if (!c) return null
  const sha256 = str(c.sha256)
  const fileName = str(c.fileName)
  if (!sha256 && !fileName) return null
  return {
    sha256,
    fileName,
    url: strOrNull(c.url),
    kind: strOrNull(c.kind),
    date: isoDay(c.date),
    match: str(c.match) || 'probable',
    namesService: bool(c.namesService),
    issuedBy: strOrNull(c.issuedBy),
  }
}

/** A pick, or null without a readable job. */
export function normalizePick(v: unknown): ProofPick | null {
  const p = obj(v)
  const job = normalizeJob(p?.job)
  if (!p || !job) return null
  return {
    job,
    service: normalizePickService(p.service),
    score: num(p.score),
    title: str(p.title).trim() || job.jobTitle || job.eventName || 'Untitled job',
    value: normalizeValue(p.value),
    meets: MEETS.has(p.meets as ProofMeets) ? (p.meets as ProofMeets) : 'unverified',
    reasons: strList(p.reasons),
    warnings: strList(p.warnings),
    order: normalizeFileRef(p.order),
    certificate: normalizeCertificateRef(p.certificate),
    certificateInOrderFile: bool(p.certificateInOrderFile),
    embeddedCertificateFile: normalizeFileRef(p.embeddedCertificateFile),
  }
}

const picks = (v: unknown): ProofPick[] => {
  const seen = new Set<string>()
  return list(v).flatMap((x) => {
    const p = normalizePick(x)
    if (!p || seen.has(p.job.jobId)) return []
    seen.add(p.job.jobId)
    return [p]
  })
}

/**
 * A criterion, or null without a key. A job listed as a pick is not offered again as an
 * alternative. Context (`isRequirement: false`) carries no picks, alternatives, needed count or
 * shortfall, whatever arrives; a service that sends no flag has only requirements. `needed` is
 * the service's; only when it sends none (or none readable) is it worked out from the spec.
 */
export function normalizeCriterion(v: unknown): PastWorkCriterion | null {
  const c = obj(v)
  const key = str(c?.key)
  if (!c || !key) return null
  const isRequirement = c.isRequirement !== false
  const chosen = isRequirement ? picks(c.picks) : []
  const ids = new Set(chosen.map((p) => p.job.jobId))
  const spec = normalizeSpec(c.spec)
  const considered = intOrNull(c.considered)
  const sent = intOrNull(c.needed)
  const needed = !isRequirement ? 0 : sent !== null && sent >= 0 ? sent : neededFallback(spec)
  return {
    key,
    source: c.source === 'evaluation' ? 'evaluation' : 'eligibility',
    text: str(c.text).trim() || spec.label,
    pageClause: str(c.pageClause),
    spec,
    picks: chosen,
    alternatives: isRequirement ? picks(c.alternatives).filter((p) => !ids.has(p.job.jobId)) : [],
    needed,
    shortfall: isRequirement ? Math.max(0, Math.round(num(c.shortfall))) : 0,
    notes: strList(c.notes),
    pinned: strList(c.pinned),
    removed: strList(c.removed),
    edited: bool(c.edited),
    considered: considered !== null && considered >= 0 ? considered : null,
    isRequirement,
  }
}

/** The tender's criteria with malformed entries dropped (and a repeated key kept once). */
export function normalizePastWork(v: unknown): PastWorkListing {
  const seen = new Set<string>()
  const criteria = list(obj(v)?.criteria).flatMap((x) => {
    const c = normalizeCriterion(x)
    if (!c || seen.has(c.key)) return []
    seen.add(c.key)
    return [c]
  })
  return { criteria }
}

export function normalizeJobFacets(v: unknown): JobFacets {
  const f = obj(v) ?? {}
  const families = list(f.families).flatMap((x): JobFamilyFacet[] => {
    const o = obj(x)
    const id = str(o?.id)
    return o && id ? [{ id, label: str(o.label) || familyLabel(id), jobs: num(o.jobs) }] : []
  })
  const clientTypes = list(f.clientTypes).flatMap((x): JobClientTypeFacet[] => {
    if (typeof x === 'string' && x) return [{ id: x, label: clientTypeLabel(x), jobs: null }]
    const o = obj(x)
    const id = str(o?.id)
    return o && id ? [{ id, label: str(o.label) || clientTypeLabel(id), jobs: numOrNull(o.jobs) }] : []
  })
  return {
    available: bool(f.available),
    total: num(f.total),
    families,
    clientTypes,
    firstYear: intOrNull(f.firstYear),
    lastYear: intOrNull(f.lastYear),
  }
}

// ── Panel state ────────────────────────────────────────────────────────────

export interface PastWorkState {
  /** The load the state answers (the panel is loading while its current key differs). */
  answeredKey: string | null
  /** null until the first answer lands; kept on screen while a later load runs or fails. */
  criteria: PastWorkCriterion[] | null
  loadError: PastWorkFailure | null
  /** Criterion key → the body being saved. */
  saving: Record<string, PastWorkChoiceInput>
  /** Criterion key → the failed save, kept so Retry sends the same body. */
  saveErrors: Record<string, { failure: PastWorkFailure; body: PastWorkChoiceInput }>
  /** Criterion keys saved since the panel opened. */
  saved: Record<string, true>
  /** Criterion key → open by default, fixed by the first listing that showed the block. */
  defaultOpen: Record<string, boolean>
}

export const INITIAL_PAST_WORK: PastWorkState = {
  answeredKey: null,
  criteria: null,
  loadError: null,
  saving: {},
  saveErrors: {},
  saved: {},
  defaultOpen: {},
}

export type PastWorkAction =
  | { type: 'loaded'; key: string; criteria: PastWorkCriterion[] }
  | { type: 'load-failed'; key: string; failure: PastWorkFailure }
  | { type: 'save'; key: string; body: PastWorkChoiceInput }
  | { type: 'saved'; key: string; criterion: PastWorkCriterion }
  | { type: 'save-failed'; key: string; failure: PastWorkFailure; body: PastWorkChoiceInput }
  | { type: 'dismiss'; key: string }

function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(rec)) if (k !== key) out[k] = v
  return out
}

/**
 * A saved criterion is replaced by the service's answer, in place; `key` on load actions is the
 * load's key. A block's default open state is fixed by the first listing that shows it: neither a
 * save nor a later reload changes it.
 */
export function pastWorkReducer(state: PastWorkState, action: PastWorkAction): PastWorkState {
  switch (action.type) {
    case 'loaded':
      return {
        ...state,
        answeredKey: action.key,
        criteria: action.criteria,
        loadError: null,
        saveErrors: {},
        defaultOpen: { ...blockDefaults(action.criteria), ...state.defaultOpen },
      }
    case 'load-failed':
      return { ...state, answeredKey: action.key, loadError: action.failure }
    case 'save':
      return { ...state, saving: { ...state.saving, [action.key]: action.body }, saveErrors: omit(state.saveErrors, action.key) }
    case 'saved':
      return {
        ...state,
        criteria: state.criteria?.map((c) => (c.key === action.key ? action.criterion : c)) ?? null,
        saving: omit(state.saving, action.key),
        saveErrors: omit(state.saveErrors, action.key),
        saved: { ...state.saved, [action.key]: true },
      }
    case 'save-failed':
      return {
        ...state,
        saving: omit(state.saving, action.key),
        saveErrors: { ...state.saveErrors, [action.key]: { failure: action.failure, body: action.body } },
      }
    case 'dismiss':
      return { ...state, saveErrors: omit(state.saveErrors, action.key) }
  }
}

/**
 * Whether dismissing a criterion's failed save should reload the listing: only when the save got
 * no readable answer, so what the screen shows may not be what is stored. Any other failure saved
 * nothing and the block on screen is still right.
 */
export function reloadOnDismiss(state: Pick<PastWorkState, 'saveErrors'>, key: string): boolean {
  const failed = state.saveErrors[key]
  return Boolean(failed && saveOutcomeUnknown(failed.failure))
}

/**
 * Sends one choice through `save` (the PUT) and puts the service's answer, or the failure, in the
 * state. A failure leaves the criterion as it was (the service saved nothing); the next answer
 * replaces it whole.
 */
export async function commitChoice(
  save: (body: PastWorkChoiceInput) => Promise<unknown>,
  key: string,
  body: PastWorkChoiceInput,
  dispatch: (action: PastWorkAction) => void,
): Promise<boolean> {
  dispatch({ type: 'save', key, body })
  try {
    const criterion = normalizeCriterion(await save(body))
    if (!criterion) throw new Error('HIVE answered with something this page cannot read.')
    dispatch({ type: 'saved', key, criterion })
    return true
  } catch (e) {
    dispatch({ type: 'save-failed', key, failure: failureOf(e), body })
    return false
  }
}
