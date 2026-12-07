import type {
  TeamBidLine,
  TeamChoiceInput,
  TeamCv,
  TeamCvSource,
  TeamDegreeAsk,
  TeamDegreeLevel,
  TeamDoc,
  TeamDocKind,
  TeamFamily,
  TeamListing,
  TeamMeets,
  TeamPerson,
  TeamPersonDegree,
  TeamRole,
  TeamRoleChoice,
  TeamRoleSource,
  TeamSpecInput,
  TeamYears,
} from '../api/types'
import { ARCHIVE_DETAIL, TEAM_DETAIL } from '../api/types'
import { plural, transientFromError } from './archive'
import { createBlockMemory, failureOf, OPEN_ALL_UP_TO, saveOutcomeUnknown, type BlockChoices, type BlockMemory, type PastWorkFailure } from './pastWork'

/**
 * Pure logic behind the live "Team" panel (report/TeamPanel.tsx): labels, the role's asks as
 * chips and the edits made through them, the PUT bodies for add / remove / swap and for adding,
 * removing and putting back a role, failure wording, defensive reads of the service's answers and
 * the panel's state reducer. No React, no fetches.
 *
 * Staff privacy: the readers below build every object field by field from what the screen shows,
 * so nothing else an answer might carry (contact details, ID numbers, date of birth, family, pay)
 * survives the read, and a staff document of any kind but cv, qualification or experience is
 * dropped. Warnings, history and confidence are for the screen; lib/packTeam.ts reads only the
 * lines fit to print.
 */

export { failureOf, saveOutcomeUnknown }
export type TeamFailure = PastWorkFailure

// ── Labels ─────────────────────────────────────────────────────────────────

/** The role families in the service's order, with display labels (the service's own labels win when sent). */
export const FAMILY_LABELS: Readonly<Record<string, string>> = {
  team_leader: 'Team leader',
  project_manager: 'Project manager',
  event_manager: 'Event manager',
  operations_production: 'Operations and production',
  creative_head: 'Creative head',
  graphic_design: 'Graphic designer',
  three_d: '3D designer',
  video_photo: 'Video and photography',
  content_writer: 'Content writer',
  social_media: 'Social media',
  digital_marketing: 'Digital marketing',
  media_pr: 'Media and PR',
  client_servicing: 'Client servicing',
  research_analytics: 'Research and analytics',
  engineer_technical: 'Engineer or technical expert',
  leadership: 'Company leadership',
  other: 'Other role',
}
export const FAMILIES: readonly string[] = Object.keys(FAMILY_LABELS)

const humanize = (id: string): string => {
  const s = id.replace(/[-_]+/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : id
}

export const familyLabel = (id: string, known?: ReadonlyMap<string, string>): string => known?.get(id) || FAMILY_LABELS[id] || humanize(id)

/** The families to offer for "Add a role": the service's list when it sends one, else the built-in one. */
export const familyOptions = (families: readonly TeamFamily[]): TeamFamily[] =>
  families.length ? [...families] : FAMILIES.map((id) => ({ id, label: FAMILY_LABELS[id] }))

export const SOURCE_LABEL: Record<TeamRoleSource, string> = {
  tender: 'From the tender',
  house: "The company's usual team",
}

export const MEETS_LABEL: Record<TeamMeets, string> = {
  yes: 'Meets',
  partly: 'Partly meets',
  unverified: 'Not verified',
  no: 'Does not meet',
}
export const MEETS_HINT: Record<TeamMeets, string> = {
  yes: 'The staff records show every ask of this role',
  partly: 'The staff records show some asks of this role, not all',
  unverified: 'The staff records do not say enough to check what this role asks',
  no: 'A fact in the staff records falls short of what this role asks',
}

export const CV_LABEL: Record<TeamCvSource, string> = {
  file: 'CV on file',
  'past bid': 'CV from a past bid',
  none: 'CV to collect',
}
export const CV_HINT: Record<TeamCvSource, string> = {
  file: "The CV in this person's staff folder",
  'past bid': "The company's CV form is filled from the CV this person had in an earlier bid",
  none: 'No CV on file or in a past bid: the bid pack keeps a page to insert one',
}

const DOC_KIND_LABEL: Record<TeamDocKind, string> = { cv: 'CV', qualification: 'Degree certificate', experience: 'Experience letter' }
export const docKindLabel = (kind: TeamDocKind): string => DOC_KIND_LABEL[kind]

export const CONFIDENCE_LABEL: Readonly<Record<string, string>> = {
  high: 'Full staff record',
  medium: 'Partial staff record',
  low: 'Thin staff record',
}
export const CONFIDENCE_HINT = 'How complete and consistent the staff record behind this suggestion is'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Oct 2026" from "2026-10-01"; "" for anything that is not an ISO month. */
export function monthLabel(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso ?? '')
  const month = m ? Number(m[2]) : 0
  return m && month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${m[1]}` : ''
}

/** Years as the screen and the team table write them: 12 → "12", 6.5 → "6.5" (one decimal at most). */
export const fmtYears = (n: number): string => String(Math.round(n * 10) / 10)

/** "12 years" / "1 year"; "Years not known" when they could not be counted. */
export function yearsLabel(years: Pick<TeamYears, 'value'>): string {
  if (years.value == null) return 'Years not known'
  return `${fmtYears(years.value)} ${years.value === 1 ? 'year' : 'years'}`
}

/** "Team leader · Oct 2026 · 8 years stated", the tender first; parts not known are left out. */
export function bidLineLabel(b: TeamBidLine): string {
  const parts = [b.tender, monthLabel(b.month), b.role]
  if (b.years != null) parts.push(`${fmtYears(b.years)} ${b.years === 1 ? 'year' : 'years'} stated`)
  return parts.filter(Boolean).join(' · ')
}

/** "Proposed in 13 past bids" / "Not proposed in a past bid". */
export const historyLabel = (count: number): string =>
  count > 0 ? `Proposed in ${plural(count, 'past bid', 'past bids')}` : 'Not proposed in a past bid'

// ── The role's asks as chips, and the edits made through them ──────────────

const LEVEL_LABEL: Record<TeamDegreeLevel, string> = { graduate: 'Graduate', postgraduate: 'Postgraduate' }
export const DEGREE_LEVELS: readonly TeamDegreeLevel[] = ['graduate', 'postgraduate']
export const degreeLevelLabel = (level: TeamDegreeLevel): string => LEVEL_LABEL[level]

/** Most people a role can ask for, and the most years an ask can name (the editors keep within them). */
export const MAX_COUNT = 20
export const MAX_MIN_YEARS = 40
export const MAX_FIELD_CHARS = 80
export const MAX_ROLE_CHARS = 200

export const countLabel = (count: number): string => plural(count, 'person', 'people')
export const minYearsLabel = (minYears: number | null): string =>
  minYears != null && minYears > 0 ? `Min ${fmtYears(minYears)} ${minYears === 1 ? 'year' : 'years'}` : 'No minimum years'

/** "Graduate in mass communication", "Postgraduate", "Degree in fine arts", the tender's own words, or "Any degree". */
export function degreeAskLabel(d: Pick<TeamDegreeAsk, 'level' | 'field'> & { text?: string } | null): string {
  if (!d) return 'Any degree'
  const field = d.field?.trim()
  if (d.level) return field ? `${LEVEL_LABEL[d.level]} in ${field}` : LEVEL_LABEL[d.level]
  if (field) return `Degree in ${field}`
  return d.text?.trim() || 'Any degree'
}

export type RoleChip =
  | { kind: 'count'; label: string }
  | { kind: 'years'; label: string; set: boolean }
  | { kind: 'degree'; label: string; set: boolean }

/** The role's asks as the chips show them, in a fixed order: people, minimum years, degree. */
export function roleChips(r: Pick<TeamRole, 'count' | 'minYears' | 'degree'>): RoleChip[] {
  return [
    { kind: 'count', label: countLabel(r.count) },
    { kind: 'years', label: minYearsLabel(r.minYears), set: r.minYears != null && r.minYears > 0 },
    { kind: 'degree', label: degreeAskLabel(r.degree), set: Boolean(r.degree && (r.degree.level || r.degree.field)) },
  ]
}

/** What the role asks in one line, for the closed state: "1 person · min 4 years · Graduate", "2 people · no minimum years · any degree". */
export function askSummary(r: Pick<TeamRole, 'count' | 'minYears' | 'degree'>): string {
  return roleChips(r)
    .map((c) => c.label.replace(/^(Min|No minimum|Any)\b/, (m) => m.toLowerCase()))
    .join(' · ')
}

/** Points to check across a role's picked people (their warnings): the closed row's amber chip counts them. */
export const roleToCheck = (r: Pick<TeamRole, 'picks'>): number => r.picks.reduce((n, p) => n + p.warnings.length, 0)

/** "5 to check"; "" when there is nothing to check. */
export const toCheckLabel = (n: number): string => (n > 0 ? `${n} to check` : '')

/** "Senior Manager · Events · New Delhi"; the parts not on file are left out, a missing designation is said. */
export const personLine = (p: Pick<TeamPerson, 'designation' | 'department' | 'location'>): string =>
  [p.designation || 'Designation not on file', p.department, p.location].filter(Boolean).join(' · ')

/** The role as a PUT sends it (every field the reviewer can change); a degree that names neither level nor field is none. */
export function specOf(r: Pick<TeamRole, 'role' | 'family' | 'count' | 'minYears' | 'degree'>): TeamSpecInput {
  const field = r.degree?.field?.trim() || null
  return {
    role: r.role,
    family: r.family,
    count: r.count,
    minYears: r.minYears,
    degree: r.degree && (r.degree.level || field) ? { level: r.degree.level, field } : null,
  }
}

/** A whole number of people, 1 to MAX_COUNT. */
export const setCount = (spec: TeamSpecInput, n: number): TeamSpecInput => ({
  ...spec,
  count: Number.isFinite(n) ? Math.min(MAX_COUNT, Math.max(1, Math.round(n))) : spec.count,
})

/** A whole number of years up to MAX_MIN_YEARS; none (null) for an empty, zero or unreadable value. */
export const setMinYears = (spec: TeamSpecInput, n: number | null): TeamSpecInput => ({
  ...spec,
  minYears: n != null && Number.isFinite(n) && n > 0 ? Math.min(MAX_MIN_YEARS, Math.round(n)) : null,
})

/** The degree asked for; none when it names neither a level nor a field. */
export function setDegree(spec: TeamSpecInput, level: TeamDegreeLevel | null, field: string | null): TeamSpecInput {
  const words = (field ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FIELD_CHARS).trim() || null
  return { ...spec, degree: level || words ? { level, field: words } : null }
}

/** "3" / "3 years" / "" → a number, or null when it is not a plain number. */
export function parseWhole(text: string): number | null {
  const m = /^\s*(\d{1,3})(?:\s*(?:years?|yrs?|people|persons?))?\s*$/i.exec(text)
  return m ? Number(m[1]) : null
}

/** True when two specs ask for the same thing (an editor applied without a change saves nothing). */
export const sameSpec = (a: TeamSpecInput, b: TeamSpecInput): boolean => JSON.stringify(a) === JSON.stringify(b)

// ── PUT bodies (a role's choice is sent whole: pins, removals and its spec) ─

/** An edited or added role sends its spec so it survives the save; an unedited one keeps the tender's (null). */
const keptSpec = (r: TeamRole): TeamSpecInput | null => (r.edited || r.added ? specOf(r) : null)
const dropping = (ids: readonly string[], ...out: string[]) => ids.filter((x) => !out.includes(x))

/** Add (pin) a person to the role: they stay in its picks whatever they meet, after the people already added. */
export const pinBody = (r: TeamRole, personId: string): TeamRoleChoice => ({
  key: r.key,
  pinned: [...dropping(r.pinned, personId), personId],
  removed: dropping(r.removed, personId),
  spec: keptSpec(r),
})

/** Remove a person from the role: they leave its picks and are not offered for it again. */
export const removeBody = (r: TeamRole, personId: string): TeamRoleChoice => ({
  key: r.key,
  pinned: dropping(r.pinned, personId),
  removed: [...dropping(r.removed, personId), personId],
  spec: keptSpec(r),
})

/**
 * Swap one picked person for an alternative in one PUT: the old one is removed and the new one
 * added (in the old one's place among the people added, when they were added). Other picks stay.
 */
export function swapBody(r: TeamRole, outId: string, inId: string): TeamRoleChoice {
  const pinned = r.pinned.includes(outId) ? [...new Set(r.pinned.map((x) => (x === outId ? inId : x)))] : [...dropping(r.pinned, inId), inId]
  return { key: r.key, pinned, removed: [...dropping(r.removed, outId, inId), outId], spec: keptSpec(r) }
}

/** Puts every person removed from the role back in play. */
export const restoreBody = (r: TeamRole): TeamRoleChoice => ({ key: r.key, pinned: [...r.pinned], removed: [], spec: keptSpec(r) })

/** Saves an edited role (its people, years or degree). */
export const specBody = (r: TeamRole, spec: TeamSpecInput): TeamRoleChoice => ({
  key: r.key,
  pinned: [...r.pinned],
  removed: [...r.removed],
  spec: { ...spec, degree: spec.degree ? { ...spec.degree } : null },
})

/** Back to what the tender's wording gives. */
export const resetSpecBody = (r: TeamRole): TeamRoleChoice => ({ key: r.key, pinned: [...r.pinned], removed: [...r.removed], spec: null })

/** A new role of a family: one person, worded as the family, no minimum years or degree. */
export const addRoleBody = (family: string, label: string): TeamChoiceInput => ({
  addRole: { role: label.trim().slice(0, MAX_ROLE_CHARS) || humanize(family), family, count: 1, minYears: null, degree: null },
})

/** Takes a role out of the team (one the reviewer added is dropped; one of the tender's can be put back). */
export const removeRoleBody = (r: Pick<TeamRole, 'key'>): TeamChoiceInput => ({ removeRole: r.key })

export const restoreRoleBody = (key: string): TeamChoiceInput => ({ restoreRole: key })

// ── Counts ─────────────────────────────────────────────────────────────────

export interface NeededLine {
  /** Picked people who meet the role, up to what is needed. */
  covered: number
  needed: number
  /** How many more people meeting the role it asks for. */
  short: number
  /** A role the service could not work out (it needs nobody). */
  failed: boolean
  /** "1 of 2 needed"; "Not worked out" for a failed role. */
  label: string
}

/**
 * "1 of 2 needed": picked people who meet the role against how many it asks for. `covered` is the
 * service's; a service that sends none is read as the picks that meet every ask.
 */
export function neededLine(r: Pick<TeamRole, 'needed' | 'covered' | 'picks'>): NeededLine {
  const needed = Math.max(0, r.needed)
  if (needed === 0) return { covered: 0, needed: 0, short: 0, failed: true, label: 'Not worked out' }
  const met = r.covered ?? r.picks.filter((p) => p.meets === 'yes').length
  const covered = Math.min(needed, Math.max(0, met))
  return { covered, needed, short: needed - covered, failed: false, label: `${covered} of ${needed} needed` }
}

/** The one line a role block shows, open or closed: "1 of 2 needed · 1 short" / "2 of 2 needed". */
export function blockSummary(r: Pick<TeamRole, 'needed' | 'covered' | 'picks'>): string {
  const n = neededLine(r)
  return n.short > 0 ? `${n.label} · ${n.short} short` : n.label
}

/** The panel header's hint: "4 roles · 1 short", "the company's usual team · 5 roles · all covered". */
export function teamSummary(listing: Pick<TeamListing, 'roles' | 'source'>): string {
  const roles = listing.roles
  if (roles.length === 0) return 'no roles to fill'
  const lines = roles.map(neededLine)
  const failed = lines.filter((n) => n.failed).length
  const short = lines.filter((n) => !n.failed && n.short > 0).length
  const parts = [plural(roles.length, 'role', 'roles')]
  if (short) parts.push(`${short} short`)
  if (failed) parts.push(`${failed} not worked out`)
  const text = parts.length > 1 ? parts.join(' · ') : `${parts[0]} · all covered`
  return listing.source === 'house' ? `the company's usual team · ${text}` : text
}

// ── Which role blocks are open ─────────────────────────────────────────────

/** Open by default: every block when there are few roles (as Past work counts them), else a block short of people or not worked out. */
export function roleOpenByDefault(r: Pick<TeamRole, 'needed' | 'covered' | 'picks'>, roles: number): boolean {
  if (roles <= OPEN_ALL_UP_TO) return true
  const n = neededLine(r)
  return n.failed || n.short > 0
}

/** Each role's default as a listing gives it. */
export function roleDefaults(roles: readonly TeamRole[]): Record<string, boolean> {
  return Object.fromEntries(roles.map((r) => [r.key, roleOpenByDefault(r, roles.length)]))
}

/** The reviewer's choice, else the default fixed when the block was first shown, else its default now. */
export const isRoleOpen = (choices: BlockChoices, defaults: BlockChoices, r: Pick<TeamRole, 'key' | 'needed' | 'covered' | 'picks'>, roles: number): boolean =>
  choices[r.key] ?? defaults[r.key] ?? roleOpenByDefault(r, roles)

/** The page's memory of open role blocks (per tender and role key, this page's life). */
export const teamBlockMemory: BlockMemory = createBlockMemory()

// ── Failures ───────────────────────────────────────────────────────────────

/** Every outage reads the same; the body says why. */
export const TEAM_UNAVAILABLE = 'Team suggestions are not available right now'

export type TeamOutageKind = 'unsupported' | 'no-report' | 'not-loaded' | 'not-configured' | 'unreachable' | 'guard' | 'unavailable'

export interface TeamOutage {
  kind: TeamOutageKind
  title: string
  body: string
  /** What the service said (never a URL or credentials); null when it adds nothing. */
  detail: string | null
}

const OUTAGE_BODY: Record<TeamOutageKind, string> = {
  unsupported: 'The HIVE service running now has no team picker. Once it is updated, check again.',
  'no-report': "People are suggested from the tender's report, and this tender has no report yet. Run the analysis, then check again.",
  'not-loaded': 'The staff records are not in the archive database yet. Once they are loaded, check again.',
  'not-configured': 'People are suggested from the company archive, and this HIVE service has no archive connection configured.',
  unreachable: 'People are suggested from the archive database, which is reachable only on the office VPN. Connect to the VPN, then check again.',
  guard: 'HIVE could not find the list of restricted files it uses to keep salary records out, so it is not reading the archive.',
  unavailable: 'HIVE could not read the staff records just now. Check again in a while.',
}

/**
 * Why team suggestions cannot be shown at all (a quiet notice), or null for a failure shown as an
 * inline, retryable error. Every 503 but a busy archive is an outage; a 404 (no team routes, or a
 * tender the service does not know) and a 409 (no report yet) are outages only for the load, so
 * pass `missingRoute: false` for a save.
 */
export function teamOutage(status: number, message: string, { missingRoute = true } = {}): TeamOutage | null {
  const m = message.toLowerCase()
  const outage = (kind: TeamOutageKind, detail: string | null = message.trim() || null): TeamOutage => ({ kind, title: TEAM_UNAVAILABLE, body: OUTAGE_BODY[kind], detail })
  if (missingRoute && status === 404) return outage('unsupported', null)
  if (missingRoute && status === 409) return outage('no-report', null)
  if (status !== 503 || transientFromError(status, message)) return null
  // the guard's own message names a missing table too: it is read before "tables missing"
  if (m.includes(ARCHIVE_DETAIL.guardMissing) || m.includes('guard')) return outage('guard')
  if (m.includes(ARCHIVE_DETAIL.notConfigured) || m.includes('not configured')) return outage('not-configured')
  if (m.includes(ARCHIVE_DETAIL.unreachable) || m.includes('unreachable') || m.includes('vpn')) return outage('unreachable')
  if (m.includes(TEAM_DETAIL.notLoaded) || m.includes('not loaded') || m.includes('tables missing') || m.includes('table missing')) return outage('not-loaded', null)
  return outage('unavailable')
}

const TRANSIENT_TEXT = {
  timeout: { title: 'The archive took too long to answer', body: 'Picking people ran past the time limit. Try again.' },
  busy: { title: 'The archive is busy', body: 'Other searches are using it right now. Try again in a moment.' },
} as const

const NOTHING_SAVED = 'Nothing was saved.'

/** The title and body of an inline error for a failed load or save; `transient` for a busy or slow archive. */
export function describeFailure(f: TeamFailure, action: 'load' | 'save'): { title: string; body: string; transient: boolean } {
  if (action === 'save' && saveOutcomeUnknown(f)) {
    return {
      title: 'This page cannot tell whether that change was saved',
      body: `${f.message.trim() || 'HIVE gave no answer.'} Retry sends it again; Reload shows what is saved.`,
      transient: false,
    }
  }
  const said = (body: string) => (action === 'save' ? `${NOTHING_SAVED} ${body}` : body)
  const slow = transientFromError(f.status, f.message)
  if (slow) return { title: TRANSIENT_TEXT[slow.kind].title, body: said(TRANSIENT_TEXT[slow.kind].body), transient: true }
  const outage = action === 'save' ? teamOutage(f.status, f.message, { missingRoute: false }) : null
  if (outage) return { title: outage.title, body: said(outage.body), transient: false }
  return {
    title: action === 'load' ? 'Team suggestions did not load' : 'That change was not saved',
    body: f.message.trim() || 'HIVE gave no reason.',
    transient: false,
  }
}

// ── Defensive reads of the service's answers ───────────────────────────────

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const strOrNull = (v: unknown): string | null => str(v) || null
const bool = (v: unknown): boolean => v === true
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const strList = (v: unknown): string[] => [...new Set(list(v).filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))]
/** A number, or the numeric string a Decimal arrives as. */
const decimal = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return null
}
const wholeOrNull = (v: unknown): number | null => {
  const n = decimal(v)
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null
}
/** "YYYY-MM-DD" from a day or a month ("2026-10" reads as its first day); null otherwise. */
const isoDay = (v: unknown): string | null => {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(str(v))
  return m ? `${m[1]}-${m[2]}-${m[3] ?? '01'}` : null
}
/** Years: a non-negative figure below a working life; anything else is not known. */
const yearsOrNull = (v: unknown): number | null => {
  const n = decimal(v)
  return n !== null && n >= 0 && n < 80 ? n : null
}

const MEETS = new Set<TeamMeets>(['yes', 'partly', 'unverified', 'no'])
const DOC_KINDS = new Set<TeamDocKind>(['cv', 'qualification', 'experience'])
const LEVELS = new Set<TeamDegreeLevel>(['graduate', 'postgraduate'])

function readYears(v: unknown): TeamYears {
  const o = obj(v)
  if (!o) return { value: yearsOrNull(v), basis: '' }
  return { value: yearsOrNull(o.value), basis: str(o.basis) }
}

function readPersonDegree(v: unknown): TeamPersonDegree | null {
  const o = obj(v)
  const text = str(o?.text)
  if (!o || !text) return null
  return { text, level: strOrNull(o.level), proofed: bool(o.proofed) }
}

function readBidLine(v: unknown): TeamBidLine | null {
  const o = obj(v)
  if (!o) return null
  const tender = str(o.tender)
  const role = str(o.role)
  if (!tender && !role) return null
  return { tender, month: isoDay(o.month), role, years: yearsOrNull(o.years) }
}

/** "past bid" as the contract spells it, or a near spelling; a source this page does not know is no CV. */
function cvSource(v: unknown): TeamCvSource {
  const s = str(v).toLowerCase().replace(/[\s_-]+/g, '')
  if (s === 'file' || s === 'folder') return 'file'
  if (s === 'pastbid' || s === 'bid' || s === 'bids') return 'past bid'
  return 'none'
}

function readCv(v: unknown): TeamCv {
  const o = obj(v) ?? {}
  const source = cvSource(o.source)
  // with no CV there is nothing to open
  return { source, url: source === 'none' ? null : strOrNull(o.url), pages: source === 'none' ? null : strOrNull(o.pages) }
}

/** A staff document, or null for any kind but cv, qualification or experience (never an offer, review or resignation paper). */
export function readDoc(v: unknown): TeamDoc | null {
  const o = obj(v)
  const kind = str(o?.kind).toLowerCase() as TeamDocKind
  if (!o || !DOC_KINDS.has(kind)) return null
  return { kind, title: str(o.title) || DOC_KIND_LABEL[kind], url: strOrNull(o.url), pages: strOrNull(o.pages) }
}

/** A person, or null without an id. Only the fields the screen shows are read. */
export function normalizePerson(v: unknown): TeamPerson | null {
  const o = obj(v)
  const id = str(o?.id)
  if (!o || !id) return null
  const h = obj(o.history) ?? {}
  const last = list(h.last).flatMap((x) => readBidLine(x) ?? []).slice(0, 3)
  const confidence = str(o.confidence).toLowerCase()
  return {
    id,
    name: str(o.name) || 'Name not on file',
    designation: str(o.designation),
    department: str(o.department),
    location: str(o.location),
    onStaffList: bool(o.onStaffList),
    source: o.source === 'bids' ? 'bids' : 'folder',
    years: readYears(o.years),
    degree: readPersonDegree(o.degree),
    meets: MEETS.has(o.meets as TeamMeets) ? (o.meets as TeamMeets) : 'unverified',
    reasons: strList(o.reasons),
    warnings: strList(o.warnings),
    pinned: bool(o.pinned),
    history: { count: Math.max(wholeOrNull(h.count) ?? 0, last.length), last },
    cv: readCv(o.cv),
    docs: list(o.docs).flatMap((d) => readDoc(d) ?? []),
    confidence: Object.hasOwn(CONFIDENCE_LABEL, confidence) ? confidence : '',
  }
}

const people = (v: unknown, skip: ReadonlySet<string> = new Set()): TeamPerson[] => {
  const seen = new Set(skip)
  return list(v).flatMap((x) => {
    const p = normalizePerson(x)
    if (!p || seen.has(p.id)) return []
    seen.add(p.id)
    return [p]
  })
}

function readDegreeAsk(v: unknown): TeamDegreeAsk | null {
  const o = obj(v)
  if (!o) return null
  const level = LEVELS.has(o.level as TeamDegreeLevel) ? (o.level as TeamDegreeLevel) : null
  const field = strOrNull(o.field)
  const text = str(o.text)
  return level || field || text ? { level, field, text } : null
}

/**
 * A role, or null without a key. A person listed as a pick is not offered again as an
 * alternative. `needed` is the service's, else the role's count; `pinned` is the role's own list,
 * else the picks marked as added; `removed` is [] unless the service sends it.
 */
export function normalizeRole(v: unknown): TeamRole | null {
  const o = obj(v)
  const key = str(o?.key)
  if (!o || !key) return null
  const family = str(o.family) || 'other'
  const label = str(o.familyLabel) || familyLabel(family)
  const count = wholeOrNull(o.count)
  const minYears = yearsOrNull(o.minYears)
  const picks = people(o.picks)
  const needed = wholeOrNull(o.needed)
  return {
    key,
    role: str(o.role) || label,
    family,
    familyLabel: label,
    count: count !== null && count > 0 ? count : 1,
    minYears: minYears !== null && minYears > 0 ? minYears : null,
    degree: readDegreeAsk(o.degree),
    clause: str(o.clause),
    source: o.source === 'house' ? 'house' : 'tender',
    edited: bool(o.edited),
    added: bool(o.added),
    note: str(o.note),
    needed: needed ?? (count !== null && count > 0 ? count : 1),
    covered: wholeOrNull(o.covered),
    picks,
    alternatives: people(o.alternatives, new Set(picks.map((p) => p.id))),
    pinned: Array.isArray(o.pinned) ? strList(o.pinned) : picks.filter((p) => p.pinned).map((p) => p.id),
    removed: strList(o.removed),
  }
}

/**
 * The tender's team with malformed entries dropped (and a repeated key kept once). A role note
 * that only repeats the listing's note (the house team's "The tender names no roles…") is left
 * out: the panel shows that note once, above the roles.
 */
export function normalizeTeam(v: unknown): TeamListing {
  const o = obj(v) ?? {}
  const note = str(o.note)
  const seen = new Set<string>()
  const roles = list(o.roles).flatMap((x) => {
    const r = normalizeRole(x)
    if (!r || seen.has(r.key)) return []
    seen.add(r.key)
    return [note && r.note === note ? { ...r, note: '' } : r]
  })
  const famSeen = new Set<string>()
  const families = list(o.families).flatMap((x): TeamFamily[] => {
    const f = obj(x)
    const id = str(f?.id)
    if (!f || !id || famSeen.has(id)) return []
    famSeen.add(id)
    return [{ id, label: str(f.label) || familyLabel(id) }]
  })
  const gone = new Set<string>()
  const removedRoles = list(o.removedRoles).flatMap((x) => {
    const r = obj(x)
    const key = str(r?.key)
    if (!r || !key || gone.has(key) || seen.has(key)) return []
    gone.add(key)
    return [{ key, role: str(r.role) || 'A role of the tender' }]
  })
  return {
    tenderId: str(o.tenderId),
    asOf: isoDay(o.asOf),
    source: o.source === 'house' ? 'house' : 'tender',
    note,
    families,
    roles,
    removedRoles,
  }
}

/** True for an answer that is a listing at all (an object with a roles list): anything else is not shown. */
export const isTeamListing = (v: unknown): boolean => Array.isArray(obj(v)?.roles)

// ── Panel state ────────────────────────────────────────────────────────────

/** The panel-level changes (add a role, put one back) save under this target; a role's own changes under its key. */
export const ROLES_TARGET = '+roles'

export interface TeamState {
  /** The load the state answers (the panel is loading while its current key differs). */
  answeredKey: string | null
  /** null until the first answer lands; kept on screen while a later load runs or fails. */
  listing: TeamListing | null
  loadError: TeamFailure | null
  /**
   * The change being saved and its target. One at a time: every answer is the whole listing, so a
   * second save in flight could answer before the first and be overwritten by the older one.
   */
  saving: { target: string; body: TeamChoiceInput } | null
  /** Target → the failed save, kept so Retry sends the same body. */
  saveErrors: Record<string, { failure: TeamFailure; body: TeamChoiceInput }>
  /** Targets saved since the panel opened. */
  saved: Record<string, true>
  /** Role key → open by default, fixed by the first listing that showed the block. */
  defaultOpen: Record<string, boolean>
}

export const INITIAL_TEAM: TeamState = {
  answeredKey: null,
  listing: null,
  loadError: null,
  saving: null,
  saveErrors: {},
  saved: {},
  defaultOpen: {},
}

export type TeamAction =
  | { type: 'loaded'; key: string; listing: TeamListing }
  | { type: 'load-failed'; key: string; failure: TeamFailure }
  | { type: 'save'; target: string; body: TeamChoiceInput }
  | { type: 'saved'; target: string; listing: TeamListing }
  | { type: 'save-failed'; target: string; failure: TeamFailure; body: TeamChoiceInput }
  | { type: 'dismiss'; target: string }

function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(rec)) if (k !== key) out[k] = v
  return out
}

/**
 * Every answer replaces the listing whole; `key` on load actions is the load's key. A block's
 * default open state is fixed by the first listing that shows it: a save or a reload never changes it.
 */
export function teamReducer(state: TeamState, action: TeamAction): TeamState {
  switch (action.type) {
    case 'loaded':
      return {
        ...state,
        answeredKey: action.key,
        listing: action.listing,
        loadError: null,
        saveErrors: {},
        defaultOpen: { ...roleDefaults(action.listing.roles), ...state.defaultOpen },
      }
    case 'load-failed':
      return { ...state, answeredKey: action.key, loadError: action.failure }
    case 'save':
      return { ...state, saving: { target: action.target, body: action.body }, saveErrors: omit(state.saveErrors, action.target) }
    case 'saved':
      return {
        ...state,
        listing: action.listing,
        saving: null,
        saveErrors: omit(state.saveErrors, action.target),
        saved: { ...state.saved, [action.target]: true },
        defaultOpen: { ...roleDefaults(action.listing.roles), ...state.defaultOpen },
      }
    case 'save-failed':
      return { ...state, saving: null, saveErrors: { ...state.saveErrors, [action.target]: { failure: action.failure, body: action.body } } }
    case 'dismiss':
      return { ...state, saveErrors: omit(state.saveErrors, action.target) }
  }
}

/** Dismissing a failed save reloads the listing only when the save got no readable answer (what is shown may not be what is stored). */
export function reloadOnDismiss(state: Pick<TeamState, 'saveErrors'>, target: string): boolean {
  const failed = state.saveErrors[target]
  return Boolean(failed && saveOutcomeUnknown(failed.failure))
}

/**
 * Sends one change through `save` (the PUT) and puts the service's answer, or the failure, in the
 * state. A failure leaves the listing as it was (the service saved nothing).
 */
export async function commitTeamChoice(
  save: (body: TeamChoiceInput) => Promise<unknown>,
  target: string,
  body: TeamChoiceInput,
  dispatch: (action: TeamAction) => void,
): Promise<boolean> {
  dispatch({ type: 'save', target, body })
  try {
    const raw = await save(body)
    if (!isTeamListing(raw)) throw new Error('HIVE answered with something this page cannot read.')
    dispatch({ type: 'saved', target, listing: normalizeTeam(raw) })
    return true
  } catch (e) {
    dispatch({ type: 'save-failed', target, failure: failureOf(e), body })
    return false
  }
}
