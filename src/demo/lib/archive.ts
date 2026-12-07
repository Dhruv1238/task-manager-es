import {
  ARCHIVE_DETAIL,
  type ArchiveCategoryFacet,
  type ArchiveFacets,
  type ArchiveHit,
  type ArchiveMonthFacet,
  type ArchiveRoleFacet,
  type ArchiveSearchInput,
  type ArchiveSearchKind,
  type ArchiveSearchResult,
  type ArchiveSource,
  type ArchiveStatus,
  type ArchiveTenderFacet,
} from '../api/types'

/**
 * Pure logic behind the live Archive page (pages/ArchiveSearch.tsx): request
 * building, URL state, labels, source grouping, outage classification and
 * defensive reads of the service's answers. No React, no fetches.
 */

export const ARCHIVE_K = 20
export const ARCHIVE_K_MAX = 50
export const ARCHIVE_QUERY_MAX = 500

/** The document types (the service's roles) in display order, with the service's labels. */
export const ARCHIVE_ROLES: readonly { id: string; label: string }[] = [
  { id: 'tender-side', label: 'Tender document' },
  { id: 'submitted', label: 'Our submission' },
  { id: 'presentation', label: 'Our presentation' },
  { id: 'experience', label: 'Experience papers' },
  { id: 'work-order', label: 'Work order' },
  { id: 'empanelment', label: 'Empanelment letter' },
  { id: 'vault', label: 'Company document' },
  { id: 'unsorted', label: 'Unsorted' },
]
const ROLE_RANK = new Map(ARCHIVE_ROLES.map((r, i) => [r.id, i]))
const ROLE_LABEL = new Map(ARCHIVE_ROLES.map((r) => [r.id, r.label]))

export const roleLabel = (id: string): string => ROLE_LABEL.get(id) ?? id

// ── Numbers and words ──────────────────────────────────────────────────────

/** Indian digit grouping, as the rest of the prototype formats: 133593 → "1,33,593". */
export const fmtCount = (n: number): string => n.toLocaleString('en-IN')

/** "1 passage" / "2,401 passages". */
export const plural = (n: number, one: string, many: string): string => `${fmtCount(n)} ${n === 1 ? one : many}`

/** "p. 12" for one page, "pp. 12–14" for a range; null when the pages are unknown. */
export function pageRangeLabel(start: number | null | undefined, end: number | null | undefined): string | null {
  const page = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null)
  const a = page(start)
  const b = page(end)
  if (a === null && b === null) return null
  if (a === null || b === null || a === b) return `p. ${a ?? b}`
  return `pp. ${Math.min(a, b)}–${Math.max(a, b)}`
}

export const searchKindLabel = (kind: ArchiveSearchKind): string => (kind === 'hybrid' ? 'Meaning + words' : 'Words only')

export const searchKindHint = (kind: ArchiveSearchKind): string =>
  kind === 'hybrid'
    ? 'Ranked by what each passage means and by the words you typed'
    : 'Ranked by the words you typed; meaning search is off on this service'

/** "3 passages withheld (pay details)"; null when nothing was withheld. */
export const withheldLabel = (n: number): string | null =>
  n > 0 ? `${plural(n, 'passage', 'passages')} withheld (pay details)` : null

/** "Also in 3 other places, not listed here"; null when every place is listed. */
export const moreSourcesLabel = (n: number): string | null =>
  n > 0 ? `Also in ${fmtCount(n)} other ${n === 1 ? 'place' : 'places'}, not listed here` : null

/**
 * The line above the results: "7 passages", "No passages", or "Top 20 passages"
 * when the page came back full (`k` asked for, `k` returned), so the reader
 * does not take the page size for the number of matches.
 */
export function resultCountLabel(count: number, k: number): string {
  if (count <= 0) return 'No passages'
  return count >= k && count > 1 ? `Top ${plural(count, 'passage', 'passages')}` : plural(count, 'passage', 'passages')
}

/** Which of the two searches found the passage. */
export function matchedBy(hit: Pick<ArchiveHit, 'lexicalRank' | 'vectorRank'>): string | null {
  const words = hit.lexicalRank != null
  const meaning = hit.vectorRank != null
  if (words && meaning) return 'Matched by words and meaning'
  if (meaning) return 'Matched by meaning'
  if (words) return 'Matched by words'
  return null
}

/** Only http(s) originals become links; anything else (javascript:, data:, garbage) is not linkable. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
  } catch {
    return null
  }
}

// ── Filters, request and URL state ─────────────────────────────────────────

export interface ArchiveFilters {
  roles: string[]
  /** '' = any month. */
  month: string
  /** '' = any tender; only meaningful with a month. */
  tenderFolder: string
  categories: string[]
  linkedOnly: boolean
}

export const NO_FILTERS: ArchiveFilters = { roles: [], month: '', tenderFolder: '', categories: [], linkedOnly: false }

/** What the page's URL holds: the submitted query, the filters and the result count. */
export interface ArchiveQueryState {
  q: string
  filters: ArchiveFilters
  k: number
}

/** Whitespace collapsed, trimmed, cut to the service's 500 characters. */
export const normalizeQuery = (q: string): string => q.replace(/\s+/g, ' ').trim().slice(0, ARCHIVE_QUERY_MAX).trim()

const clampK = (k: number): number => (Number.isFinite(k) ? Math.min(ARCHIVE_K_MAX, Math.max(1, Math.round(k))) : ARCHIVE_K)

/** Distinct non-empty ids; roles in display order (unknown ids last), anything else sorted. */
const roleIds = (ids: string[]): string[] =>
  [...new Set(ids.filter(Boolean))].sort(
    (a, b) => (ROLE_RANK.get(a) ?? 99) - (ROLE_RANK.get(b) ?? 99) || a.localeCompare(b),
  )
const sortedIds = (ids: string[]): string[] => [...new Set(ids.filter(Boolean))].sort()

/**
 * The POST /api/archive/search body, or null when there is nothing to search
 * for. Unset filters are left out; a tender folder is sent only with its month;
 * list order is canonical so the same search always builds the same body.
 */
export function buildSearchRequest(q: string, filters: ArchiveFilters = NO_FILTERS, k = ARCHIVE_K): ArchiveSearchInput | null {
  const query = normalizeQuery(q)
  if (!query) return null
  const body: ArchiveSearchInput = { q: query, k: clampK(k) }
  const roles = roleIds(filters.roles)
  if (roles.length) body.roles = roles
  if (filters.month.trim()) {
    body.month = filters.month.trim()
    if (filters.tenderFolder.trim()) body.tenderFolder = filters.tenderFolder
  }
  const categories = sortedIds(filters.categories)
  if (categories.length) body.categories = categories
  if (filters.linkedOnly) body.linkedOnly = true
  return body
}

/** How many filters narrow the search (each role and category counts once). */
export const activeFilterCount = (f: ArchiveFilters): number =>
  f.roles.length + f.categories.length + (f.month ? 1 : 0) + (f.month && f.tenderFolder ? 1 : 0) + (f.linkedOnly ? 1 : 0)

/** Reads ?q=&role=&month=&tender=&category=&linked=1&k= (unknown or malformed values fall back to defaults). */
export function parseArchiveParams(p: URLSearchParams): ArchiveQueryState {
  const month = (p.get('month') ?? '').trim()
  const kRaw = Number.parseInt(p.get('k') ?? '', 10)
  return {
    q: normalizeQuery(p.get('q') ?? ''),
    filters: {
      roles: roleIds(p.getAll('role')),
      month,
      tenderFolder: month ? (p.get('tender') ?? '') : '',
      categories: sortedIds(p.getAll('category')),
      linkedOnly: p.get('linked') === '1',
    },
    k: Number.isFinite(kRaw) ? clampK(kRaw) : ARCHIVE_K,
  }
}

/** The inverse of parseArchiveParams; defaults are left out so a plain search keeps a short URL. */
export function archiveParams(s: ArchiveQueryState): URLSearchParams {
  const p = new URLSearchParams()
  const q = normalizeQuery(s.q)
  if (q) p.set('q', q)
  roleIds(s.filters.roles).forEach((r) => p.append('role', r))
  if (s.filters.month) {
    p.set('month', s.filters.month)
    if (s.filters.tenderFolder) p.set('tender', s.filters.tenderFolder)
  }
  sortedIds(s.filters.categories).forEach((c) => p.append('category', c))
  if (s.filters.linkedOnly) p.set('linked', '1')
  const k = clampK(s.k)
  if (k !== ARCHIVE_K) p.set('k', String(k))
  return p
}

// ── Months ─────────────────────────────────────────────────────────────────

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** 'April 2026' → a sortable number; null for anything else. */
export function monthKey(label: string): number | null {
  const m = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(label.trim())
  if (!m) return null
  const idx = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase())
  return idx < 0 ? null : Number(m[2]) * 12 + idx
}

/** Newest month first; labels that do not parse keep their order, after the rest. */
export function monthsNewestFirst<T extends { month: string }>(months: readonly T[]): T[] {
  return months
    .map((m, i) => ({ m, i, key: monthKey(m.month) }))
    .sort((a, b) => {
      if (a.key !== null && b.key !== null) return b.key - a.key || a.i - b.i
      if (a.key !== null) return -1
      if (b.key !== null) return 1
      return a.i - b.i
    })
    .map((x) => x.m)
}

/** Tender folders in natural order ("2. …" before "10. …"). */
export const foldersInOrder = <T extends { folder: string }>(tenders: readonly T[]): T[] =>
  [...tenders].sort((a, b) => a.folder.localeCompare(b.folder, 'en', { numeric: true, sensitivity: 'base' }))

// ── Sources ────────────────────────────────────────────────────────────────

/** A past tender's folder, or one kind of company paper kept outside tender folders. */
export interface SourceGroup {
  key: string
  kind: 'tender' | 'papers'
  /** Tender folder name, or e.g. "Work orders". */
  title: string
  /** 'April 2026' for a tender; null otherwise. */
  month: string | null
  /** Category ids of the tender (model-made); [] for papers. */
  categories: string[]
  sources: ArchiveSource[]
}

const PAPERS_TITLE: Record<string, string> = {
  'tender-side': 'Tender documents',
  submitted: 'Our submissions',
  presentation: 'Our presentations',
  experience: 'Experience papers',
  'work-order': 'Work orders',
  empanelment: 'Empanelment letters',
  vault: 'Company documents',
  unsorted: 'Unsorted files',
}

/**
 * Groups a hit's sources by tender (month + folder) or, outside tender folders,
 * by document type. Groups and rows keep the service's order (linked first,
 * then by document type). A row repeated at the same visible place is dropped:
 * the same file, in the same folder, on the same pages reads as one line however
 * many times the passage occurs there. A file of the same name with different
 * contents keeps its own row, and so does the same file on another page.
 */
export function groupSources(sources: readonly ArchiveSource[]): SourceGroup[] {
  const groups = new Map<string, SourceGroup>()
  const seen = new Set<string>()
  for (const s of sources) {
    const dedupe = [
      // Without a content hash two rows are only "the same file" when they are the same passage and link.
      s.sha256 || `${s.passageId}\u0001${s.url ?? ''}`,
      s.role,
      s.category ?? '',
      s.month ?? '',
      s.tenderFolder ?? '',
      s.fileName,
      pageRangeLabel(s.startPage, s.endPage) ?? '',
    ].join('\u0000')
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    const inTender = Boolean(s.month && s.tenderFolder)
    const key = inTender ? `tender\u0000${s.month}\u0000${s.tenderFolder}` : `papers\u0000${s.role}`
    let g = groups.get(key)
    if (!g) {
      g = inTender
        ? { key, kind: 'tender', title: s.tenderFolder as string, month: s.month, categories: [...s.tenderCategories], sources: [] }
        : { key, kind: 'papers', title: PAPERS_TITLE[s.role] ?? (s.roleLabel || s.role), month: null, categories: [], sources: [] }
      groups.set(key, g)
    }
    g.sources.push(s)
  }
  return [...groups.values()]
}

/**
 * The first `max` source rows across groups, and how many are left out. A
 * single leftover row is shown rather than hidden behind a "show 1 more".
 */
export function limitGroups(groups: readonly SourceGroup[], max: number): { groups: SourceGroup[]; hidden: number } {
  const total = groups.reduce((n, g) => n + g.sources.length, 0)
  if (total <= max + 1) return { groups: [...groups], hidden: 0 }
  const out: SourceGroup[] = []
  let left = max
  for (const g of groups) {
    if (left <= 0) break
    const take = g.sources.slice(0, left)
    left -= take.length
    out.push({ ...g, sources: take })
  }
  return { groups: out, hidden: total - max }
}

// ── Passage text ───────────────────────────────────────────────────────────

/** OCR and PDF text tidied for reading: one space between words, at most one blank line between paragraphs. */
export function tidyPassage(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\xa0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The collapsed preview of a tidied passage: paragraph gaps closed up, line breaks kept. */
export const passagePreview = (tidied: string): string => tidied.replace(/\n{2,}/g, '\n')

const STOP = new Set(
  'the and for with from that this these those into onto over under are was were has have had not but any all our its their'
    .split(' ')
    .concat('can may shall will should would must per via etc who whom which what when where how than then there here'.split(' ')),
)

/** Crude English stem so "tenders" also marks "tender" and "deployed" marks "deployment". */
function stem(w: string): string {
  if (w.length > 6 && w.endsWith('ies')) return w.slice(0, -3)
  if (w.length > 6 && w.endsWith('ing')) return w.slice(0, -3)
  if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2)
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

/** The query's words worth marking in a passage (lower-case stems, longest first, at most 12). */
export function queryTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const terms = new Set<string>()
  for (const w of words) {
    if (STOP.has(w)) continue
    if (w.length < 3 && !/\d/.test(w)) continue
    terms.add(stem(w))
  }
  return [...terms].sort((a, b) => b.length - a.length).slice(0, 12)
}

export interface TextSegment {
  text: string
  hit: boolean
}

/** Splits `text` into plain and marked runs: words that start with one of the query's terms are marked. */
export function highlightSegments(text: string, query: string): TextSegment[] {
  const terms = queryTerms(query)
  if (!text || !terms.length) return [{ text, hit: false }]
  const escaped = terms.map((t) => t.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'))
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join('|')})[\\p{L}\\p{N}]*`, 'giu')
  const out: TextSegment[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push({ text: text.slice(last, at), hit: false })
    out.push({ text: m[0], hit: true })
    last = at + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false })
  return out.length ? out : [{ text, hit: false }]
}

// ── Outages (the archive is off, out of reach or locked) ───────────────────

export type ArchiveOutageKind = 'not-configured' | 'unreachable' | 'guard' | 'unsupported'

export interface ArchiveOutage {
  kind: ArchiveOutageKind
  title: string
  body: string
  /** What the service itself said (never carries a URL or credentials), for whoever runs it. */
  detail: string | null
}

const OUTAGE: Record<ArchiveOutageKind, { title: string; body: string }> = {
  unreachable: {
    title: 'The archive is out of reach',
    body: 'The archive database is reachable only on the office VPN. Connect to the VPN, then retry.',
  },
  'not-configured': {
    title: 'Archive search is not set up yet',
    body: 'This HIVE service has no archive connection configured. Once it is added, retry.',
  },
  guard: {
    title: 'Archive search is paused for safety',
    body: 'HIVE could not find the list of restricted files it uses to keep salary records out of results, so it is not searching. Nothing has been shown.',
  },
  unsupported: {
    title: 'This HIVE service has no archive search',
    body: 'The service running now predates the archive. Update it, then retry.',
  },
}

const outage = (kind: ArchiveOutageKind, detail: string | null = null): ArchiveOutage => ({ kind, ...OUTAGE[kind], detail })

/** Why a status answer keeps the archive from being used; null when it can be searched. */
export function outageFromStatus(s: ArchiveStatus): ArchiveOutage | null {
  const reason = s.reason?.trim() || null
  if (!s.configured) return outage('not-configured', reason)
  if (reason && /guard/i.test(reason)) return outage('guard', reason)
  if (!s.reachable) return outage('unreachable', reason)
  return null
}

/**
 * An archive outage behind a failed status / facets / search call, or null for
 * any other failure (shown as an ordinary error). A 404 means the service has
 * no archive routes at all; do not use this for the per-file endpoints, where
 * 404 means "no such file".
 */
export function outageFromError(status: number, message: string): ArchiveOutage | null {
  const m = message.toLowerCase()
  if (status === 404) return outage('unsupported')
  if (status !== 503) return null
  if (m.includes(ARCHIVE_DETAIL.notConfigured) || m.includes('not configured')) return outage('not-configured', message)
  if (m.includes(ARCHIVE_DETAIL.guardMissing) || m.includes('guard')) return outage('guard', message)
  if (m.includes(ARCHIVE_DETAIL.unreachable) || m.includes('unreachable') || m.includes('vpn')) return outage('unreachable', message)
  return null
}

/** A slow or crowded archive: the search box stays usable and the failure is retryable inline. */
export interface ArchiveTransient {
  kind: 'timeout' | 'busy'
  title: string
  body: string
}

const TRANSIENT: Record<ArchiveTransient['kind'], { title: string; body: string }> = {
  timeout: {
    title: 'The archive took too long to answer',
    body: 'That search ran past the time limit. Try again, or narrow it with a filter or fewer words.',
  },
  busy: {
    title: 'The archive is busy',
    body: 'Other searches are using it right now. Try again in a moment.',
  },
}

const transient = (kind: ArchiveTransient['kind']): ArchiveTransient => ({ kind, ...TRANSIENT[kind] })

/** 504 "archive query timed out" or 503 "archive busy, retry shortly"; null for anything else. */
export function transientFromError(status: number, message: string): ArchiveTransient | null {
  const m = message.toLowerCase()
  if (status === 504 && m.includes(ARCHIVE_DETAIL.timeout)) return transient('timeout')
  if (status === 503 && m.includes(ARCHIVE_DETAIL.busy)) return transient('busy')
  return null
}

/** A quiet note for a status that is reachable but slow or busy; null otherwise (including every outage). */
export function noteFromStatus(s: ArchiveStatus): string | null {
  if (!s.configured || !s.reachable || !s.reason) return null
  const r = s.reason.toLowerCase()
  if (r.includes(ARCHIVE_DETAIL.timeout)) return 'The archive is answering slowly right now; searches may time out. Counts may be out of date.'
  if (r.includes(ARCHIVE_DETAIL.busy)) return 'The archive is busy right now. Counts may be out of date; searches can be retried.'
  return null
}

// ── Defensive reads of the service's answers ───────────────────────────────

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const boolOrNull = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const strList = (v: unknown): string[] => list(v).filter((x): x is string => typeof x === 'string' && x !== '')
const kindOf = (v: unknown): ArchiveSearchKind | null => (v === 'hybrid' || v === 'lexical' ? v : null)

export function normalizeArchiveStatus(v: unknown): ArchiveStatus {
  const s = obj(v) ?? {}
  const c = obj(s.counts)
  return {
    configured: s.configured === true,
    reachable: s.reachable === true,
    reason: strOrNull(s.reason),
    search: kindOf(s.search),
    counts: c
      ? { files: num(c.files), linkedFiles: num(c.linkedFiles), texts: num(c.texts), passages: num(c.passages), tenders: num(c.tenders) }
      : null,
    vectorIndex: boolOrNull(s.vectorIndex),
  }
}

/** Facets with malformed entries dropped; document types in display order. */
export function normalizeFacets(v: unknown): ArchiveFacets {
  const f = obj(v) ?? {}
  const roles = list(f.roles).flatMap((x): ArchiveRoleFacet[] => {
    const r = obj(x)
    const id = str(r?.id)
    return r && id ? [{ id, label: str(r.label) || roleLabel(id), files: num(r.files) }] : []
  })
  roles.sort((a, b) => (ROLE_RANK.get(a.id) ?? 99) - (ROLE_RANK.get(b.id) ?? 99))
  const months = list(f.months).flatMap((x): ArchiveMonthFacet[] => {
    const m = obj(x)
    const month = str(m?.month)
    if (!m || !month) return []
    const tenders = list(m.tenders).flatMap((t): ArchiveTenderFacet[] => {
      const o = obj(t)
      const folder = str(o?.folder)
      return o && folder ? [{ folder, categories: strList(o.categories), files: num(o.files) }] : []
    })
    return [{ month, tenders }]
  })
  const categories = list(f.categories).flatMap((x): ArchiveCategoryFacet[] => {
    const c = obj(x)
    const id = str(c?.id)
    return c && id ? [{ id, label: str(c.label) || id, tenders: num(c.tenders) }] : []
  })
  return { roles, months, categories }
}

function normalizeSource(v: unknown): ArchiveSource | null {
  const s = obj(v)
  if (!s) return null
  const role = str(s.role)
  const fileName = str(s.fileName)
  if (!fileName) return null
  return {
    passageId: str(s.passageId),
    sha256: str(s.sha256),
    fileName,
    ext: str(s.ext),
    role,
    roleLabel: str(s.roleLabel) || roleLabel(role),
    root: str(s.root),
    category: strOrNull(s.category),
    month: strOrNull(s.month),
    tenderFolder: strOrNull(s.tenderFolder),
    tenderCategories: strList(s.tenderCategories),
    startPage: numOrNull(s.startPage),
    endPage: numOrNull(s.endPage),
    filePages: numOrNull(s.filePages),
    url: strOrNull(s.url),
  }
}

/**
 * Hits whose passage reads the same (the same clause copied into two files, differing only in
 * spacing or letter case) shown once: the best-ranked one stays and takes the others' places, so a
 * result list does not repeat itself. Order is kept.
 */
export function mergeSameText(hits: readonly ArchiveHit[]): ArchiveHit[] {
  const byText = new Map<string, ArchiveHit>()
  for (const hit of hits) {
    const key = hit.text.replace(/\s+/g, ' ').trim().toLowerCase()
    const kept = byText.get(key)
    if (!kept) {
      byText.set(key, { ...hit, sources: [...hit.sources] })
      continue
    }
    const seen = new Set(kept.sources.map((s) => `${s.sha256}:${s.startPage ?? ''}`))
    for (const s of hit.sources) if (!seen.has(`${s.sha256}:${s.startPage ?? ''}`)) kept.sources.push(s)
    kept.moreSources += hit.moreSources
    kept.lexicalRank ??= hit.lexicalRank
    kept.vectorRank ??= hit.vectorRank
  }
  return [...byText.values()]
}

/** A search answer with malformed hits / sources dropped; `query` falls back to what was sent. */
export function normalizeSearchResult(v: unknown, sentQuery: string): ArchiveSearchResult {
  const r = obj(v) ?? {}
  const hits = list(r.hits).flatMap((x): ArchiveHit[] => {
    const h = obj(x)
    const text = str(h?.text)
    if (!h || !text.trim()) return []
    return [
      {
        textHash: str(h.textHash),
        text,
        score: num(h.score),
        lexicalRank: numOrNull(h.lexicalRank),
        vectorRank: numOrNull(h.vectorRank),
        moreSources: Math.max(0, num(h.moreSources)),
        sources: list(h.sources).flatMap((s) => normalizeSource(s) ?? []),
      },
    ]
  })
  return {
    query: str(r.query) || sentQuery,
    search: kindOf(r.search) ?? 'lexical',
    withheld: Math.max(0, num(r.withheld)),
    hits,
  }
}
