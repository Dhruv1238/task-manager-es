import type { CompanyProfile, ComplianceRow, DocumentChecklistRow, Experience, RepositoryDoc, TenderBundle } from '../data/types'
import type { DraftDocument, DraftField, DraftSection, ServerPack } from '../api/types'
import type { PackState, UploadMeta } from '../state/store'

/**
 * The bid pack: every document a tender asks for, plus the pages HIVE
 * generates around them (cover, covering letter, index, compliance sheet).
 * Pure functions only — the components live in ./Pages.tsx and the tab.
 */

export type SysId = 'cover' | 'letter' | 'index' | 'compliance'
export type ItemStatus = 'ready' | 'draft' | 'approved' | 'missing' | 'attached' | 'generated'
export type ExcludeReason = 'post-award' | 'separate' | 'not-applicable' | 'whole-pack' | 'generated'

export interface PackItem {
  key: string
  kind: 'sys' | 'doc' | 'vault' | 'upload'
  title: string
  format?: string
  requiredBy?: string
  owner?: string
  note?: string
  mandatory?: boolean
  status: ItemStatus
  row?: DocumentChecklistRow
  repo?: RepositoryDoc
  sys?: SysId
  upload?: UploadMeta
  /** Why the item is left out of the pack by default (the user can still add it). */
  defaultOut?: ExcludeReason
  /** For a row the pack generates itself: the sys page that stands in for it. */
  generatedBy?: SysId
  pages: number
  /** Live mode: the document HIVE drafted for this row (rendered by DraftBody). */
  draft?: DraftInfo
}

/** What the pack needs to know about an authored document (`DraftInfo` in bidpack/model.py). */
export interface DraftInfo {
  key: string
  typeId: string
  title: string
  pages: number
  approved: boolean
  version: number
  content: DraftDocument
}

// ── Draft page estimate (mirrors hive_intel/authoring/fills.py) ──────────────
export const LINES_PER_PAGE = 44
export const FIRST_PAGE_OVERHEAD = 12
export const CHARS_PER_LINE = 95

export function sectionLines(s: DraftSection): number {
  let n = s.heading ? 2 : 0
  for (const p of s.paragraphs) n += Math.max(1, Math.ceil(p.length / CHARS_PER_LINE)) + 1
  for (const c of s.numbered) n += Math.max(1, Math.ceil(c.length / CHARS_PER_LINE))
  n += 2 * s.fields.length
  if (s.table) n += 2 + (s.table.caption ? 1 : 0) + s.table.rows.reduce((acc, r) => acc + tableRowLines(r, s.table!.columns.length), 0)
  return n
}

/** Lines a table row takes: its longest cell wrapped at the column width (narrow columns wrap more). */
export function tableRowLines(row: string[], columns: number): number {
  const perLine = columns >= 5 ? 24 : 56
  return Math.max(2, ...row.map((c) => Math.ceil(c.length / perLine)), 1)
}

function tablePart(s: DraftSection, rows: string[][], contd: boolean): DraftSection {
  const t = s.table!
  return {
    heading: contd && s.heading ? `${s.heading} (contd.)` : s.heading,
    paragraphs: contd ? [] : [...s.paragraphs],
    numbered: contd ? [] : [...s.numbered],
    fields: contd ? [] : [...s.fields],
    table: { caption: contd ? '' : t.caption, columns: [...t.columns], rows },
  }
}

type ProseUnit = { kind: 'p' | 'n' | 'f'; unit: string | DraftField; lines: number }

/**
 * The part of a prose section that fits in `avail` lines and the remainder (null when it all fits);
 * [null, s] when not even the first unit fits. Units: paragraphs, then numbered clauses, then fields.
 * Mirrors `_split_prose` in hive_intel/authoring/fills.py.
 */
function splitProse(s: DraftSection, avail: number, contd: boolean): [DraftSection | null, DraftSection | null] {
  const heading = contd && s.heading ? `${s.heading} (contd.)` : s.heading
  let lines = heading ? 2 : 0
  const units: ProseUnit[] = [
    ...s.paragraphs.map((p): ProseUnit => ({ kind: 'p', unit: p, lines: Math.max(1, Math.ceil(p.length / CHARS_PER_LINE)) + 1 })),
    ...s.numbered.map((c): ProseUnit => ({ kind: 'n', unit: c, lines: Math.max(1, Math.ceil(c.length / CHARS_PER_LINE)) })),
    ...s.fields.map((f): ProseUnit => ({ kind: 'f', unit: f, lines: 2 })),
  ]
  let taken = 0
  for (const u of units) {
    if (lines + u.lines > avail) break
    lines += u.lines
    taken += 1
  }
  if (taken === 0) return [null, s]
  const pick = (list: ProseUnit[], kind: ProseUnit['kind']) => list.filter((u) => u.kind === kind).map((u) => u.unit)
  const head: DraftSection = {
    heading,
    paragraphs: pick(units.slice(0, taken), 'p') as string[],
    numbered: pick(units.slice(0, taken), 'n') as string[],
    fields: pick(units.slice(0, taken), 'f') as DraftField[],
    table: null,
  }
  if (taken === units.length) return [head, null]
  const rest = units.slice(taken)
  const tail: DraftSection = {
    heading: s.heading,
    paragraphs: pick(rest, 'p') as string[],
    numbered: pick(rest, 'n') as string[],
    fields: pick(rest, 'f') as DraftField[],
    table: null,
  }
  return [head, tail]
}

/**
 * Sections per drawn page, greedy by estimated lines; a table that does not fit is continued on the
 * next page row by row. Mirrors `layout_pages` in hive_intel/authoring/fills.py: both renderers must
 * agree on which page shows what.
 */
export function layoutPages(sections: DraftSection[], signatory: boolean): DraftSection[][] {
  const pages: DraftSection[][] = [[]]
  let used = FIRST_PAGE_OVERHEAD
  const budget = LINES_PER_PAGE
  const newPage = () => {
    pages.push([])
    used = 4
  }
  const last = () => pages[pages.length - 1]
  for (const s of sections) {
    const need = sectionLines(s)
    if (used + need <= budget || (!last().length && need <= budget - used)) {
      last().push(s)
      used += need
      continue
    }
    if (!s.table || !s.table.rows.length) {
      // prose: continue paragraph by paragraph (then clause by clause, field by field)
      if (last().length && used + Math.min(need, 6) > budget) newPage()
      let rest: DraftSection | null = s
      let first = true
      while (rest) {
        const [head, tail] = splitProse(rest, budget - used, !first)
        if (!head) {
          if (last().length) {
            newPage()
            continue
          }
          last().push(rest)
          used += sectionLines(rest)
          break
        }
        last().push(head)
        used += sectionLines(head)
        first = false
        rest = tail
        if (rest) newPage()
      }
      continue
    }
    const cols = s.table.columns.length
    const head = sectionLines({ heading: s.heading, paragraphs: s.paragraphs, numbered: s.numbered, fields: s.fields, table: null })
    if (used + head + 2 + tableRowLines(s.table.rows[0], cols) > budget && last().length) newPage()
    let rows = [...s.table.rows]
    let contd = false
    while (rows.length) {
      const avail = budget - used - (contd ? 2 : head) - 2 - (s.table.caption && !contd ? 1 : 0)
      const take: string[][] = []
      let lines = 0
      for (const r of rows) {
        const rl = tableRowLines(r, cols)
        if (take.length && lines + rl > avail) break
        take.push(r)
        lines += rl
        if (lines > avail) break
      }
      const part = tablePart(s, take, contd)
      last().push(part)
      rows = rows.slice(take.length)
      contd = true
      if (rows.length) newPage()
      else used += sectionLines(part)
    }
  }
  if (signatory && used + 6 > budget) newPage()
  return pages
}

/** The page layout trimmed or padded to `parts` pages (the item's page count in the pack). */
export function splitSections(sections: DraftSection[], parts: number): DraftSection[][] {
  let pages = layoutPages(sections, false)
  while (pages.length < parts) pages.push([])
  if (pages.length > parts) {
    const tail = pages.slice(parts - 1).flat()
    pages = [...pages.slice(0, parts - 1), tail]
  }
  return pages
}

export const EXCLUDE_LABEL: Record<ExcludeReason, string> = {
  'post-award': 'Post-award',
  separate: 'Submitted separately',
  'not-applicable': 'Not applicable',
  'whole-pack': 'Applies to the whole pack',
  generated: 'Generated in the pack',
}

export const STATUS_LABEL: Record<ItemStatus, string> = {
  ready: 'Ready',
  draft: 'Draft',
  approved: 'Approved',
  missing: 'Missing',
  attached: 'Attached',
  generated: 'Generated',
}

const SYS_TITLE: Record<SysId, string> = {
  cover: 'Cover page',
  letter: 'Covering letter',
  index: 'Index',
  compliance: 'Compliance sheet',
}

const notSpecified = (v?: string) => !v || /^not specified/i.test(v.trim())

function classify(row: DocumentChecklistRow): { out?: ExcludeReason; generatedBy?: SysId } {
  const text = `${row.document} ${row.formatAnnexure}`
  if (/covering letter/i.test(row.document)) return { generatedBy: 'letter', out: 'generated' }
  if (/compliance table/i.test(row.document)) return { generatedBy: 'compliance', out: 'generated' }
  if (/post-award/i.test(text)) return { out: 'post-award' }
  if (/sequentially paginated|all rfe pages signed/i.test(text)) return { out: 'whole-pack' }
  if (/\bLLP\b|partnership firm/i.test(row.document) || /^not applicable/i.test(row.note)) return { out: 'not-applicable' }
  if (
    /financial bid|\bboq\b|excel bid forms|technical presentation|pre-bid quer|short films|samples of|gem seller document|tender fee dd/i.test(
      row.document,
    ) ||
    /gem upload/i.test(row.formatAnnexure)
  )
    return { out: 'separate' }
  return {}
}

/** First page number in a clause reference like "p.16 · Stage 1 Sl. 1"; used for RFP order. */
function firstPage(ref?: string): number {
  const m = ref?.match(/p\.?\s*(\d+)/i)
  return m ? Number(m[1]) : 999
}

const ROWS_PER_INDEX_PAGE = 22
const ROWS_PER_COMPLIANCE_PAGE = 14
export const WORK_ORDERS_PER_PAGE = 7

export function isDataSheet(row: DocumentChecklistRow): boolean {
  return /data sheet|form b|experience|similar[- ]work|proofs|work orders|project/i.test(row.document) && !!row.repositoryId?.startsWith('work-details')
}

/** Pages of a stored attachment the pack embeds after its divider sheet (0 when unknown or local only). */
export function attachedPages(upload: UploadMeta | undefined): number {
  return upload?.documentId && upload.pages ? Math.max(0, upload.pages) : 0
}

function rowPages(row: DocumentChecklistRow, status: ItemStatus, repo: RepositoryDoc | undefined, bundle: TenderBundle, upload?: UploadMeta): number {
  if (status === 'attached') return 1 + attachedPages(upload)
  if (status === 'missing') return 1
  if (status === 'ready' && repo) return Math.max(1, repo.pages)
  if (isDataSheet(row)) return Math.max(1, Math.ceil(bundle.assessment.experienceMatch.matchingWorkOrders.length / WORK_ORDERS_PER_PAGE))
  return 1
}

export function complianceRows(bundle: TenderBundle) {
  return bundle.assessment.complianceMatrix.filter((c) => c.mandatory)
}

/**
 * Stable pack keys for checklist rows: by document name (a repeated name gets `#2`, `#3`…), not by
 * position, so approvals and order the service keeps survive a re-assessment that reorders rows.
 */
export function docKeys(rows: DocumentChecklistRow[]): string[] {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const n = (seen.get(row.document) ?? 0) + 1
    seen.set(row.document, n)
    return n === 1 ? `doc:${row.document}` : `doc:${row.document}#${n}`
  })
}

/**
 * Every item the pack can contain, in checklist order, with live statuses. `serverUploads` (live
 * mode: files the service stored per checklist document) fill rows this browser has no upload for.
 */
export function buildItems(
  bundle: TenderBundle,
  repository: RepositoryDoc[],
  pack: PackState | undefined,
  serverUploads?: ServerPack['uploads'],
  drafts?: Map<string, DraftInfo>,
): PackItem[] {
  const approved = new Set(pack?.approved ?? [])
  const uploads = pack?.uploads ?? []
  const attachedFor = new Map(uploads.filter((u) => u.forKey).map((u) => [u.forKey as string, u]))
  const repoById = new Map(repository.map((r) => [r.id, r]))
  const rows = bundle.assessment.documentChecklist
  const keys = docKeys(rows)
  const fromServer = (row: DocumentChecklistRow, key: string): UploadMeta | undefined => {
    const u = serverUploads?.[row.document]
    return u ? { key: `srv:${u.documentId}`, name: u.filename, type: 'application/pdf', size: 0, forKey: key, documentId: u.documentId, pages: u.pages } : undefined
  }

  const letterRow = rows.find((r) => classify(r).generatedBy === 'letter')
  const complianceRow = rows.find((r) => classify(r).generatedBy === 'compliance')

  const docs: PackItem[] = rows.map((row, i) => {
    const key = keys[i]
    const { out, generatedBy } = classify(row)
    const repo = row.repositoryId ? repoById.get(row.repositoryId) : undefined
    const upload = attachedFor.get(key) ?? fromServer(row, key)
    const draft = drafts?.get(key)
    let status: ItemStatus
    if (generatedBy) status = 'generated'
    else if (upload) status = 'attached'
    else if (draft) status = approved.has(key) || draft.approved ? 'approved' : 'draft'
    else if (row.status === 'Have') status = 'ready'
    else if (row.status === 'Missing' || row.status === 'Expired') status = 'missing'
    else status = approved.has(key) ? 'approved' : 'draft'
    const drafted = draft && (status === 'draft' || status === 'approved') ? draft : undefined
    return {
      key,
      kind: 'doc',
      title: row.document,
      format: notSpecified(row.formatAnnexure) ? undefined : row.formatAnnexure,
      requiredBy: row.requiredBy,
      owner: row.owner,
      note: row.note,
      mandatory: row.mandatory,
      status,
      row,
      repo: status === 'ready' ? repo : undefined,
      upload,
      defaultOut: out,
      generatedBy,
      pages: drafted ? Math.max(1, drafted.pages) : rowPages(row, status, repo, bundle, upload),
      draft: drafted,
    }
  })

  const sys = (id: SysId, row?: DocumentChecklistRow): PackItem => ({
    key: `sys:${id}`,
    kind: 'sys',
    sys: id,
    title: SYS_TITLE[id],
    format: row && !notSpecified(row.formatAnnexure) ? row.formatAnnexure : undefined,
    requiredBy: row?.requiredBy,
    owner: row?.owner ?? 'Generated by HIVE',
    mandatory: row?.mandatory,
    status: 'generated',
    row,
    pages: id === 'compliance' ? Math.max(1, Math.ceil(complianceRows(bundle).length / ROWS_PER_COMPLIANCE_PAGE)) : 1,
  })

  const vaultExtras: PackItem[] = (pack?.order ?? [])
    .filter((k) => k.startsWith('vault:'))
    .map((k) => repoById.get(k.slice('vault:'.length)))
    .filter((r): r is RepositoryDoc => Boolean(r))
    .map((r) => ({
      key: `vault:${r.id}`,
      kind: 'vault',
      title: r.name,
      owner: 'Document vault',
      note: r.notes,
      status: 'ready',
      repo: r,
      pages: Math.max(1, r.pages),
    }))

  // Files added to the pack on their own: this browser's, plus any the service stored under an
  // `up:…` key that this browser no longer holds (another session, or a cleared store).
  const known = new Set(uploads.map((u) => u.key))
  const serverExtras: UploadMeta[] = Object.entries(serverUploads ?? {})
    .filter(([k, u]) => k.startsWith('up:') && !known.has(k) && u.documentId)
    .map(([k, u]) => ({ key: k, name: u.filename, type: 'application/pdf', size: 0, documentId: u.documentId, pages: u.pages }))
  const uploadExtras: PackItem[] = [...uploads, ...serverExtras]
    .filter((u) => !u.forKey)
    .map((u) => ({
      key: u.key,
      kind: 'upload',
      title: u.name.replace(/\.[a-z0-9]+$/i, ''),
      owner: 'Attached by you',
      status: 'attached',
      upload: u,
      pages: 1 + attachedPages(u),
    }))

  return [sys('cover'), sys('letter', letterRow), sys('index'), sys('compliance', complianceRow), ...docs, ...vaultExtras, ...uploadExtras]
}

/** Kieth's default: generated pages first, then every in-scope document in RFP clause order. */
export function defaultOrder(items: PackItem[]): string[] {
  const head = ['sys:cover', 'sys:letter', 'sys:index', 'sys:compliance']
  const docs = items
    .filter((i) => i.kind === 'doc' && !i.defaultOut)
    .map((i, n) => ({ key: i.key, p: firstPage(i.requiredBy), n }))
    .sort((a, b) => a.p - b.p || a.n - b.n)
    .map((x) => x.key)
  return [...head, ...docs]
}

export function rfpSorted(order: string[], byKey: Map<string, PackItem>): string[] {
  const sys = order.filter((k) => k.startsWith('sys:'))
  const rest = order
    .filter((k) => !k.startsWith('sys:'))
    .map((k, n) => ({ k, p: firstPage(byKey.get(k)?.requiredBy), n }))
    .sort((a, b) => a.p - b.p || a.n - b.n)
    .map((x) => x.k)
  return [...sys, ...rest]
}

export interface Paged {
  item: PackItem
  start: number
  end: number
  /** Position in the index (1-based), excluding the cover. */
  sno: number
}

/** Assigns page ranges. The index and compliance sheet size themselves to their rows. */
export function paginate(order: string[], byKey: Map<string, PackItem>, bundle: TenderBundle): { paged: Paged[]; total: number } {
  const items = order.map((k) => byKey.get(k)).filter((i): i is PackItem => Boolean(i))
  const listed = items.filter((i) => i.sys !== 'cover').length
  let page = 1
  let sno = 0
  const paged = items.map((item) => {
    let pages = item.pages
    if (item.sys === 'index') pages = Math.max(1, Math.ceil(listed / ROWS_PER_INDEX_PAGE))
    if (item.sys === 'compliance') pages = Math.max(1, Math.ceil(complianceRows(bundle).length / ROWS_PER_COMPLIANCE_PAGE))
    const start = page
    page += pages
    if (item.sys !== 'cover') sno += 1
    return { item: { ...item, pages }, start, end: start + pages - 1, sno: item.sys === 'cover' ? 0 : sno }
  })
  return { paged, total: page - 1 }
}

export const INDEX_ROWS_PER_PAGE = ROWS_PER_INDEX_PAGE
export const COMPLIANCE_ROWS_PER_PAGE = ROWS_PER_COMPLIANCE_PAGE

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out.length ? out : [[]]
}

export interface Readiness {
  missing: PackItem[]
  drafts: PackItem[]
  ready: boolean
}

export function readiness(order: string[], byKey: Map<string, PackItem>): Readiness {
  const items = order.map((k) => byKey.get(k)).filter((i): i is PackItem => Boolean(i))
  const missing = items.filter((i) => i.status === 'missing')
  const drafts = items.filter((i) => i.status === 'draft')
  return { missing, drafts, ready: missing.length === 0 && drafts.length === 0 }
}

/** Everything a page renderer needs. */
export interface PackCtx {
  bundle: TenderBundle
  company: CompanyProfile
  experience: Experience
  paged: Paged[]
  total: number
  /** Live mode: the company logo the service serves for the letterhead (absent = wordmark only). */
  logoUrl?: string
}

export type PageMode = 'screen' | 'print' | 'word'

export const WORK_REGISTER_CATEGORY: Record<string, string> = {
  'work-details-event-management': 'Event Management',
  'work-details-360-degree-advertising': '360 Degree Advertising',
  'work-details-international-exhibitions': 'International Exhibitions',
  'work-details-annual-report': 'Annual Report',
  'work-details-coffee-table-book': 'Coffee Table Book',
}

/** "180 days from the proposal due date" → "180 days"; anything else → undefined. */
export function validityDays(text?: string): string | undefined {
  const m = text?.match(/(\d+)\s*days?/i)
  return m ? `${m[1]} days` : undefined
}

export function bytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

/**
 * How many pages the renderer draws for an item: vault originals draw their first page only; a
 * stored attachment draws its divider sheet plus one sheet per page (the service's page images).
 */
export function drawnPages(item: PackItem): number {
  if (item.status === 'ready' && item.repo) return 1
  return Math.max(1, item.pages)
}

const EVIDENCE_TOPICS: [RegExp, RegExp][] = [
  [/power of attorney|authori[sz]/i, /power of attorney|board resolution|authori[sz]ation/i],
  [/blacklist|debar/i, /blacklist|debar|integrity declaration/i],
  [/integrity/i, /integrity/i],
  [/\bemd\b|earnest|bid security/i, /\bemd\b|bid security/i],
  [/solvency/i, /solvency/i],
  [/\biso\b/i, /\biso\b/i],
  [/net worth/i, /net worth|turnover/i],
  [/turnover/i, /turnover|financial statements/i],
  [/office/i, /office/i],
  [/\bgst\b/i, /\bgst\b/i],
  [/\bpan\b/i, /\bpan\b/i],
  [/incorporat|legal form|registered company|company registered/i, /incorporation|registration documents|constitution/i],
  [/manpower|professionals|key resources|team/i, /manpower|company profile|resumes|hr\//i],
  [/experience|similar work|work order|projects?\b/i, /data sheet|experience|similar[- ]work|proofs|work orders/i],
]

/**
 * The pack document that evidences a compliance requirement: by vault
 * reference, then by annexure or form number, then by topic. Undertakings
 * (validity, no deviations, no collusion) live in the covering letter.
 */
export function evidenceFor(c: ComplianceRow, paged: Paged[]): Paged | undefined {
  const docs = paged.filter((p) => p.item.sys !== 'cover' && p.item.sys !== 'index' && p.item.sys !== 'compliance')
  for (const ref of c.evidenceRefs) {
    const hit = docs.find((p) => p.item.repo?.id === ref || p.item.row?.repositoryId === ref)
    if (hit) return hit
  }
  const text = `${c.requirement} ${c.pageClause}`
  const ann = text.match(/\b(annexure|form)[\s-]*([0-9]+(?:\.[0-9]+)?|[A-Z]\b)/i)
  if (ann) {
    const re = new RegExp(`\\b${ann[1]}[\\s-]*${ann[2].replace('.', '\\.')}(?![0-9.])`, 'i')
    const hit = docs.find((p) => re.test(p.item.format ?? '') || re.test(p.item.title))
    if (hit) return hit
  }
  for (const [req, title] of EVIDENCE_TOPICS) {
    if (req.test(c.requirement)) {
      const hit = docs.find((p) => title.test(p.item.title))
      if (hit) return hit
    }
  }
  if (/validity|deviation|conditional|collusion|conflict of interest|late submission|unconditional/i.test(c.requirement)) {
    return docs.find((p) => p.item.sys === 'letter')
  }
  return undefined
}
