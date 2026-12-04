import type { Assessment, FeedItem, RfpReport, Verdict } from '../data/types'
import type { RunEvent } from '../engine/runScript'

// Wire shapes of the hive-intel service (live mode only). Report, assessment,
// feed and profile payloads are the data/types.ts contracts unchanged; these
// are the envelopes around them.

export type TenderLifecycle = 'ingested' | 'running' | 'ready' | 'failed'
export type RunStatus = 'queued' | 'running' | 'done' | 'failed'

export interface RunUsage {
  input_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  output_tokens: number
}

export interface RunSummary {
  id: string
  tenderId: string
  /** 'tender' for a pipeline run, 'seed' for the imported gold data. */
  kind: string
  status: RunStatus
  model: string | null
  usage: RunUsage
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  promptVersions: Record<string, string>
  meta: Record<string, unknown>
}

export interface TenderSummary {
  id: string
  slug: string
  kind: FeedItem['kind']
  status: TenderLifecycle
  title: string
  authority: string | null
  referenceNo: string | null
  category: string | null
  feed: FeedItem
  verdict: Verdict | null
  reportVersion: number | null
  assessmentVersion: number | null
  docsReady: number
  docsTotal: number
  latestRun: RunSummary | null
  createdAt: string
  updatedAt: string
  /** Categories build: absent on a service that predates it. */
  categories?: TenderCategories
}

// ── Tender categories (a person's input vs Kieth's pick) ───────────────────

/** One of the company's tender categories, as `/api/meta` and `GET /api/categories` list them. */
export interface CategoryOption {
  id: string
  label: string
}

/**
 * The two independent takes on a tender's categories. `input` is what a person
 * tagged (kept for comparison only, never sent to Kieth); `model` is Kieth's
 * own multi-select read of the report. Either is null until it exists.
 */
export interface TenderCategories {
  input: { categories: string[]; updatedAt: string } | null
  model: {
    categories: string[]
    /** Category id → the one-sentence reason Kieth gave for picking it. */
    reasons: Record<string, string>
    model: string | null
    reportVersion: number | null
    at: string
  } | null
}

const stringList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Reads a `categories` payload defensively; an empty side counts as missing, anything unreadable as null. */
export function normalizeCategories(v: unknown): TenderCategories | null {
  if (!v || typeof v !== 'object') return null
  const c = v as { input?: unknown; model?: unknown }
  let input: TenderCategories['input'] = null
  if (c.input && typeof c.input === 'object') {
    const i = c.input as { categories?: unknown; updatedAt?: unknown }
    const ids = stringList(i.categories)
    if (ids.length) input = { categories: ids, updatedAt: typeof i.updatedAt === 'string' ? i.updatedAt : '' }
  }
  let model: TenderCategories['model'] = null
  if (c.model && typeof c.model === 'object') {
    const m = c.model as { categories?: unknown; reasons?: unknown; model?: unknown; reportVersion?: unknown; at?: unknown }
    const ids = stringList(m.categories)
    if (ids.length) {
      const reasons: Record<string, string> = {}
      if (m.reasons && typeof m.reasons === 'object') {
        Object.entries(m.reasons as Record<string, unknown>).forEach(([k, r]) => {
          if (typeof r === 'string' && r.trim()) reasons[k] = r
        })
      }
      model = {
        categories: ids,
        reasons,
        model: typeof m.model === 'string' ? m.model : null,
        reportVersion: typeof m.reportVersion === 'number' ? m.reportVersion : null,
        at: typeof m.at === 'string' ? m.at : '',
      }
    }
  }
  return { input, model }
}

/** What `versions` held before the feedback build (a service that predates it may still send it). */
export interface VersionCounters {
  report: number | null
  assessment: number | null
}

export interface TenderDetail {
  feed: FeedItem
  report: RfpReport | null
  assessment: Assessment | null
  status: TenderLifecycle
  gate: GateSummary | null
  /**
   * The assessment version list, newest first. A service that predates the
   * feedback build sends the old counters here instead, so read it through
   * `assessmentVersions()`; the counters now live in reportVersion /
   * assessmentVersion.
   */
  versions: AssessmentVersion[] | VersionCounters
  reportVersion?: number | null
  assessmentVersion?: number | null
  latestRun: RunSummary | null
  // Feedback build: absent on a service that predates it.
  questions?: OpenQuestion[]
  facts?: CompanyFact[]
  pack?: ServerPack | null
  // Bid-pack + outcome build: absent on a service that predates it.
  outcome?: TenderOutcome | null
  lessons?: string[]
  packFiles?: PackFiles | null
  // Authoring build: the documents HIVE drafted for the pack.
  documents?: AuthoredDocument[]
  // Submission-covers build: the split of the pack into portal-sized covers.
  // Categories build: a person's category input beside Kieth's pick.
  categories?: TenderCategories
}

// ── Authored documents (drafts HIVE fills for the pack) ────────────────────

export interface DraftField {
  label: string
  value: string
  source: string
}
export interface DraftTable {
  caption: string
  columns: string[]
  rows: string[][]
}
export interface DraftSection {
  heading: string
  paragraphs: string[]
  numbered: string[]
  fields: DraftField[]
  table: DraftTable | null
}
/** `DraftDocument` in hive_intel/schemas/authoring.py; rendered by DraftBody in pack/Pages.tsx. */
export interface DraftDocument {
  key: string
  typeId: string
  producer: 'attach' | 'fill' | 'draft' | 'human' | 'none'
  title: string
  annexure: string
  kind: string
  addressee: string
  subject: string
  sections: DraftSection[]
  signatory: boolean
  onLetterhead: boolean
  stampPaper: boolean
  notarised: boolean
  witnesses: boolean
  missing: string[]
  notes: string
  pages: number
}
export interface AuthoredDocument {
  id: string
  key: string
  typeId: string
  producer: DraftDocument['producer']
  version: number
  status: 'draft' | 'approved' | 'superseded'
  title: string
  pages: number
  missing: string[]
  model: string
  createdAt: string
  supersedesId: string | null
  content: DraftDocument
}
export interface DocumentsListing {
  documents: AuthoredDocument[]
  fillable: { key: string; typeId: string; name: string; producer: string }[]
  formats: string[]
}

// ── Generated bid pack (server-rendered PDF / Word) ────────────────────────

export type PackFormat = 'pdf' | 'docx'

export interface PackManifestEntry {
  key: string
  title: string
  startPage: number
  endPage: number
  /** True when the item's own file bytes were embedded (else a cover page only). */
  attached: boolean
}

export interface PackPdfFile {
  documentId: string
  pages: number
  bytes: number
  manifest: PackManifestEntry[]
}

export interface PackDocxFile {
  documentId: string
  bytes: number
}

/** The answer of POST /pack/generate (only the requested formats are present). */
export interface PackGenerateResult {
  generatedAt: string
  pdf?: PackPdfFile
  docx?: PackDocxFile
}

/** GET /pack/manifest, and `packFiles` on the tender detail: the latest generated files.
 *  `generatedAt` (and both files) are null before anything was generated. */
export interface PackFiles {
  generatedAt: string | null
  pdf: PackPdfFile | null
  docx: PackDocxFile | null
}

// ── Submission covers + checklist ──────────────────────────────────────────


/** One upload slot / envelope the pack is split into. `keys` are pack keys (`sys:…` for generated pages). */

/** GET /pack/plan: how the pack divides across the portal's uploads. */


/** POST /pack/covers, GET /pack/covers, and `packCovers` on the tender detail. */

export type ChecklistKind =
  | 'sign_every_page'
  | 'stamp_paper'
  | 'notary'
  | 'physical_original'
  | 'blank'
  | 'unembedded'
    | 'approval'
  | 'separate'

export interface ChecklistItem {
  id: string
  kind: ChecklistKind
  title: string
  detail: string
  keys: string[]
}

/** GET /pack/checklist: what is left to do by hand before the pack can be submitted. */
export interface SubmissionChecklist {
  items: ChecklistItem[]
  counts: Record<string, number>
}

// ── Outcome + lessons ──────────────────────────────────────────────────────

export type OutcomeResult = 'won' | 'lost' | 'not_submitted'

/** The body of POST /tenders/{id}/outcome. */
export interface OutcomeInput {
  result: OutcomeResult
  reason?: string
  technicalScore?: number
  rank?: number
  ourPrice?: number
  l1Price?: number
  evaluatorNotes?: string
}

export interface TenderOutcome extends OutcomeInput {
  recordedAt: string
}

export interface OutcomeResponse {
  outcome: TenderOutcome
  /** On a failed lessons call: the lessons kept from an earlier run (possibly none). */
  lessons: string[]
  chunksIndexed: number
  /** Set when Kieth could not draw lessons; the outcome itself was still recorded. */
  lessonsError?: string
}

/** GET /tenders/{id}/outcome. */
export interface OutcomeRecord {
  outcome: TenderOutcome
  lessons: string[]
}

// ── Feedback loop (open questions, uploads, reassess) ──────────────────────

export type QuestionSource = 'ineligibility' | 'condition' | 'checklist'
export type QuestionKind = 'attach_document' | 'confirm' | 'provide_value'
export type IfNegative = 'NO-GO' | 'CONDITIONAL GO' | 'none'
export type QuestionStatus = 'open' | 'answered' | 'dismissed'

export interface Answer {
  confirmed?: boolean
  value?: string
  documentId?: string
  note?: string
  at: string
}

/** The body of POST /tenders/{id}/questions/{qid}/answer. */
export type AnswerInput = Omit<Answer, 'at'>

export interface OpenQuestion {
  id: string
  tenderId: string
  assessmentId: string
  source: QuestionSource
  /** Criterion text (ineligibility), condition text (condition) or document name (checklist). */
  sourceKey: string
  kind: QuestionKind
  docType?: string
  evidenceKind?: string
  prompt: string
  why: string
  owner: string
  dueBy?: string
  ifNegative: IfNegative
  linkedChecklistDocument?: string
  status: QuestionStatus
  answer?: Answer
  createdAt: string
  updatedAt: string
}

export interface VaultFacts {
  docType: string
  evidenceKind: string
  issuer: string
  issuedOn: string
  validTill: string
  subjectName: string
  nameMatchesCompany: boolean
  summary: string
  confidence: 'high' | 'medium' | 'low'
}

export interface CompanyFact {
  key: string
  value: string
  source: 'answer' | 'upload' | 'manual'
  validFrom: string
  validTill?: string
  tenderId?: string
  questionId?: string
}

export interface GateSummary {
  verdict?: Verdict
  llmVerdict?: Verdict
  reasons?: string[]
  changed?: boolean
  source?: string
  [key: string]: unknown
}

export interface AssessmentVersion {
  id: string
  version: number
  verdict: Verdict
  gate: GateSummary | null
  createdAt: string
  runId: string | null
  supersedesId: string | null
  openQuestions: number
  answeredQuestions: number
}

/** The bid pack as the service mirrors it from feedback events. */
export interface ServerPack {
  order: string[]
  approved: string[]
  /** Files uploaded for a checklist document (by document name), or added to the pack on their own (by `up:…` key). */
  uploads?: Record<string, { documentId: string; vaultDocumentId: string; filename: string; pages?: number }>
}

export interface DocumentUploadOptions {
  questionId?: string
  /** A documentChecklist document name. */
  forKey?: string
  /** The `up:…` key of a file added to the pack on its own, so the service embeds it there. */
  packKey?: string
}

export interface DocumentUploadResult {
  documentId: string
  filename: string
  pages: number
  vaultDocumentId: string
  facts: VaultFacts
  linkedQuestionId?: string
  linkedChecklistDocument?: string
  /** Set when the file was stored but Kieth could not read it; `facts` is then a placeholder. */
  factsError?: string
}

/** True for the placeholder facts the service returns when extraction failed. */
export function factsUnread(facts: VaultFacts | undefined): boolean {
  return !!facts && facts.docType === 'unknown' && facts.evidenceKind === 'unknown'
}

export type FeedbackKind = 'approve' | 'unapprove' | 'include' | 'exclude' | 'reorder' | 'note'

export interface FeedbackInput {
  kind: FeedbackKind
  targetKey?: string
  payload?: Record<string, unknown>
}

export function assessmentVersions(detail: Pick<TenderDetail, 'versions'>): AssessmentVersion[] {
  return Array.isArray(detail.versions) ? detail.versions : []
}

export interface HiveMeta {
  now: string
  frozenClock: boolean
  /** True when the service has a company logo file for the pack letterhead (`GET /api/company/logo`). */
  brandLogo?: boolean
  models: Record<string, string>
  promptVersions: Record<string, string>
  /** The company's tender categories (categories build; absent on an older service). */
  categories?: CategoryOption[]
  [key: string]: unknown
}

export interface HiveHealth {
  ok: boolean
  [key: string]: unknown
}

export interface UploadOptions {
  platform?: FeedItem['source']['platform']
  title?: string
  slug?: string
  url?: string
  autorun?: boolean
  /** Category ids a person tagged the tender with (stored for comparison only; Kieth never sees them). */
  categories?: string[]
}

export interface UploadResult {
  tender: TenderSummary
  /** The provisional primary document (largest PDF) until the run classifies the files. */
  documentId: string
  pages: number
  documents: { documentId: string; filename: string; pages: number; mime: string }[]
  runId: string | null
}

/** The scripted RunEvent union plus the service's terminal failure event. */
export type LiveRunEvent = RunEvent | { at?: number; kind: 'error'; message: string }

export function isRunActive(run: RunSummary | null | undefined): boolean {
  return run?.status === 'queued' || run?.status === 'running'
}

// ── Archive (read-only search over the company's past tenders; office VPN only) ──

/** How the service matched: by meaning and words (embeddings on), or by words only. */
export type ArchiveSearchKind = 'hybrid' | 'lexical'

export interface ArchiveCounts {
  files: number
  /** Files whose original is stored and can be opened. */
  linkedFiles: number
  /** Distinct passage texts. */
  texts: number
  passages: number
  tenders: number
}

/** GET /api/archive/status (always 200). `reason` says why the archive cannot be used; null when it can. */
export interface ArchiveStatus {
  configured: boolean
  reachable: boolean
  reason: string | null
  search: ArchiveSearchKind | null
  counts: ArchiveCounts | null
  vectorIndex: boolean | null
}

/** A document type (the service calls it a role), with how many files have it. */
export interface ArchiveRoleFacet {
  id: string
  label: string
  files: number
}
export interface ArchiveTenderFacet {
  folder: string
  categories: string[]
  files: number
}
/** `month` is a label like 'April 2026'; months come in chronological order. */
export interface ArchiveMonthFacet {
  month: string
  tenders: ArchiveTenderFacet[]
}
export interface ArchiveCategoryFacet {
  id: string
  label: string
  tenders: number
}
/** GET /api/archive/facets: the filter options. */
export interface ArchiveFacets {
  roles: ArchiveRoleFacet[]
  months: ArchiveMonthFacet[]
  categories: ArchiveCategoryFacet[]
}

/** The body of POST /api/archive/search. `q` is 1..500 characters; `k` 1..50 (default 20). */
export interface ArchiveSearchInput {
  q: string
  k?: number
  roles?: string[]
  month?: string
  tenderFolder?: string
  categories?: string[]
  linkedOnly?: boolean
}

/** One place a passage occurs: a file, its folder location and pages. `url` (the stored original) may be null. */
export interface ArchiveSource {
  passageId: string
  sha256: string
  fileName: string
  /** normalizeSource coerces the service's null to ''. */
  ext: string
  /** normalizeSource coerces the service's null to ''. */
  role: string
  roleLabel: string
  root: string
  category: string | null
  month: string | null
  tenderFolder: string | null
  tenderCategories: string[]
  startPage: number | null
  endPage: number | null
  filePages: number | null
  url: string | null
}

/** One distinct passage text. `moreSources` counts the places beyond the listed `sources`. */
export interface ArchiveHit {
  textHash: string
  text: string
  score: number
  lexicalRank: number | null
  vectorRank: number | null
  moreSources: number
  sources: ArchiveSource[]
}

/** `withheld` counts matching passages kept back because they look like pay records. */
export interface ArchiveSearchResult {
  query: string
  search: ArchiveSearchKind
  withheld: number
  hits: ArchiveHit[]
}

export interface ArchiveFilePath {
  root: string
  /** null when the service could not classify the file. */
  role: string | null
  roleLabel: string
  category: string | null
  month: string | null
  tenderFolder: string | null
  relPath: string
  fileName: string
}

/** GET /api/archive/files/{sha256}; 404 when unknown or restricted. */
export interface ArchiveFile {
  sha256: string
  /** null for a file with no extension. */
  ext: string | null
  sizeBytes: number | null
  pages: number | null
  passages: number
  url: string | null
  paths: ArchiveFilePath[]
}

/** `text` is null (and `withheld` true) for a passage that looks like a pay record. */
export interface ArchivePassage {
  passageId: string
  idx: number
  startPage: number | null
  endPage: number | null
  text: string | null
  withheld: boolean
}

/** GET /api/archive/files/{sha256}/passages. */
export interface ArchivePassages {
  total: number
  passages: ArchivePassage[]
}

/** The `detail` of each 503 the archive endpoints answer with. */
export const ARCHIVE_DETAIL = {
  notConfigured: 'archive not configured',
  unreachable: 'archive unreachable (is the VPN connected?)',
  guardMissing: 'archive guard table missing',
  /** 504, and a status reason: the query ran too long. Inline and retryable. */
  timeout: 'archive query timed out',
  /** 503 and a status reason: the service's connection pool is full. Inline and retryable. */
  busy: 'archive busy, retry shortly',
} as const
