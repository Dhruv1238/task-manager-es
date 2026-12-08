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

/** A part of a manifest entry: one past job's files inside the past-work section, or one person inside the team section. */
export interface PackManifestChild {
  title: string
  startPage: number
  endPage: number
  /** The team section's people: `cv:<personId>`, the key a Word copy of that CV is uploaded under (absent on older files). */
  key?: string
  /** An uploaded Word copy stands in for this part. */
  edited?: boolean
}

export interface PackManifestEntry {
  key: string
  title: string
  startPage: number
  endPage: number
  /** True when the item's own file bytes were embedded. Otherwise a typed page: a form, a page HIVE
   *  wrote, or (house pack) a "To be inserted" page; an older file printed a cover page only. */
  attached: boolean
  /** House pack: the past-work jobs, or the team's people, inside the section (absent on older files). */
  children?: PackManifestChild[]
  /** An uploaded Word copy stands in for the page HIVE would have written (absent on older files). */
  edited?: boolean
}

/** "final" when nothing is left to insert, approve or fill; "review" otherwise (every page carries a review tag). */
export type PackCopy = 'final' | 'review'

/** An item whose content is not in the file yet; it prints as a "To be inserted" page. */
export interface PackToInsert {
  key: string
  title: string
  /** Plain words: "No file attached", "Not drafted yet", "Original not in the vault". */
  reason: string
}

/** A requirement the compliance statement does not claim. */
export interface PackOpenPoint {
  requirement: string
  status: string
}

export interface PackPdfFile {
  documentId: string
  pages: number
  bytes: number
  manifest: PackManifestEntry[]
  // House pack build: every field below is absent on a file made before it.
  copy?: PackCopy
  toInsert?: PackToInsert[]
  openPoints?: PackOpenPoint[]
  /** For the screen, never printed: what keeps the file from final, a job left out, … */
  notes?: string[]
  /** The past-work section: enclosed jobs and the pages they take; null when the file has none. */
  pastWork?: { jobs: number; pages: number } | null
  /** The team section: people in it and the pages their CVs and certificates take; null when the file has none. */
  team?: { people: number; pages: number } | null
}

export interface PackDocxFile {
  documentId: string
  bytes: number
}

/** The answer of POST /pack/generate (only the requested formats are present). */
export interface PackGenerateResult {
  generatedAt: string
  pdf?: PackPdfFile
  /** null when the Word copy was asked for and could not be made (the PDF still is): see `errors`. */
  docx?: PackDocxFile | null
  /** Why a format is missing, in a sentence fit to show. */
  errors?: { docx?: string }
}

/** GET /pack/manifest, and `packFiles` on the tender detail: the latest generated files.
 *  `generatedAt` (and both files) are null before anything was generated. */
export interface PackFiles {
  generatedAt: string | null
  pdf: PackPdfFile | null
  docx: PackDocxFile | null
  /** This page only: the Word copy could not be made with the PDF shown (the service's sentence). */
  docxError?: string | null
}

// ── Word copies of pack documents (download, edit in Word, upload back) ─────

/** A Word copy the team uploaded for one pack document: it replaces the generated one until removed. */
export interface PackEdit {
  filename: string
  bytes: number
  /** ISO time of the upload. */
  updatedAt: string
}

/** GET /pack/edits: the uploaded copies by key, and the keys that can be edited this way. */
export interface PackEditsListing {
  /** By pack item key, or `cv:<personId>` for one team member's CV. */
  edits: Record<string, PackEdit>
  editable: string[]
}

/** The answer of PUT /pack/edits. */
export interface PackEditSaved extends PackEdit {
  key: string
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
  /** A requirement the bid pack file's compliance statement leaves out until its proof is in the file. */
  | 'compliance'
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

/** A file the company already holds that could go where a document is still missing. */
export interface HeldSuggestion {
  documentId: string
  vaultDocumentId: string
  /** The document's name in the vault. */
  name: string
  filename: string
  pages: number
  source: 'vault' | 'upload'
  /** "Document Vault", "Uploaded for this tender" or "Uploaded for <tender>". */
  sourceLabel: string
  validTill: string | null
  /** "same": the same kind of document. "related": covers part of it, or needs a look inside. */
  match: 'same' | 'related'
  /** One sentence saying why it is suggested. */
  why: string
}

/** One document the pack still prints "To be inserted" for. */
export interface MissingItem {
  key: string
  title: string
  reason: string | null
  /** What it needs: a file, a clean copy of an unreadable one, signing on stamp paper, writing, or nothing yet. */
  fix: 'attach' | 'reupload' | 'execute' | 'write' | 'wait'
  hint: string
  mandatory: boolean
  suggestions: HeldSuggestion[]
}

export interface PackMissing {
  total: number
  missing: number
  /** How many of the missing documents have at least one file to suggest. */
  suggested: number
  items: MissingItem[]
  /** Documents a vault file was inserted into from this list. */
  inserted: { key: string; title: string; documentId: string; filename: string }[]
  /** The tender's stored files after the call (what `ServerPack.uploads` holds). */
  uploads: NonNullable<ServerPack['uploads']>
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
  /** Whether the file looks like the document it was attached to (an older service sends none). */
  check?: AttachCheck
}

/**
 * Whether an attached file looks like what the pack asks for, so the team is not trusted blindly:
 * `ok` it looks right; `warn` something to look at (expiry close or unknown, a poor read, a partial
 * match, issued long ago); `mismatch` it looks like a different document (another kind of paper,
 * another company's name, expired before the bid closes); `unread` the file could not be read.
 */
export type AttachCheckStatus = 'ok' | 'warn' | 'mismatch' | 'unread'

export interface AttachCheck {
  status: AttachCheckStatus
  /** Plain sentences, said as they are. */
  notes: string[]
}

/** One pack item's attached file and its check (GET /pack/checks). */
export interface PackCheck extends AttachCheck {
  documentId: string
  filename: string
}

/** GET /pack/checks: every pack item with an attached file now, by pack item key (`doc:…`, `up:…`). */
export interface PackChecks {
  checks: Record<string, PackCheck>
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

// ── Past work (proof of previous work picked from the archive's job records) ──
// Money arrives preformatted in `ProofPrintValue.text`; the numbers beside it are for sorting
// and checks only. A Decimal may arrive as a JSON number or a numeric string; lib/pastWork.ts
// reads both.

/** How strongly an order shows a kind of work; only the first two qualify a job. */
export type JobEvidence = 'line-item' | 'named-in-scope' | 'mentioned'
/** "yes": every hard condition holds with known values; "unverified": a needed value or date is unknown. */
export type ProofMeets = 'yes' | 'unverified' | 'no'
/** Whether the minimum value applies to the matched service or to the whole order. */
export type ProofValueScope = 'service' | 'order'

/** The filter behind one criterion (the service's ProofSpec, camelCase). `since` is "YYYY-MM-DD". */
export interface ProofSpec {
  label: string
  /** Any-of; [] = any kind of work. */
  families: string[]
  minValueInr: number | null
  valueScope: ProofValueScope
  since: string | null
  /** The end of the period the tender counts ("last 3 years ending 31.03.2026"), read by the service; never edited here. */
  until?: string | null
  /** [] = any client. */
  clientTypes: string[]
  /** Works the buyer asks for; null when the text names no number. */
  count: number | null
  needsCertificate: boolean
  keywords: string[]
}

/**
 * The filter as a PUT sends it: every field the reviewer can edit, never `label` (the tender's
 * wording, which the service derives itself and caps in length).
 */
export type ProofSpecInput = Omit<ProofSpec, 'label' | 'until'>

export interface PastJobService {
  family: string
  evidence: JobEvidence | string
  whatWasDone: string | null
  valueInr: number | null
  valueBasis: string | null
  valueAsWritten: string | null
  page: number | null
  addedByCheck: boolean
}

export interface PastJobFile {
  sha256: string
  fileName: string
  part: number
  pages: string | null
  docKind: string | null
  isPrimary: boolean
  /** The stored original's extension ("pdf"), when the service says. */
  ext: string | null
  /** The stored original (with #page=N for a PDF), or null when it is not stored. */
  url: string | null
}

export interface PastJobCertificate {
  sha256: string
  fileName: string
  kind: string | null
  selfIssued: boolean
  /** The job wire's key is `certDate` (a pick's certificate says `date`). */
  certDate: string | null
  familiesNamed: string[]
  performanceRemark: string | null
  match: 'strong' | 'probable' | string
  url: string | null
}

/** A certificate printed inside one of the job's files: the order file unless `inFile` names another. */
export interface EmbeddedCertificate {
  kind: string | null
  issuedBy: string | null
  date: string | null
  namesFamilies: string[]
  page: number | null
  /** The job file it is printed in (by file name); null when the service does not say. */
  inFile: string | null
}

/** One past job (GET /api/archive/jobs/{id}, and `job` in every pick). */
export interface PastJob {
  jobId: string
  client: string | null
  clientShort: string | null
  clientType: string
  parent: string | null
  endClient: string | null
  addressedTo: string | null
  jobTitle: string | null
  eventName: string | null
  orderNo: string | null
  tenderRef: string | null
  orderDate: string | null
  periodStart: string | null
  periodEnd: string | null
  periodAsWritten: string | null
  place: string | null
  amountInr: number | null
  amountBasis: string
  amountAsWritten: string | null
  amountPage: number | null
  amountSure: boolean
  amountComputed: number | null
  amountFormula: string | null
  scopeDetail: string | null
  docKind: string | null
  status: string
  confidence: string
  cautions: string[]
  folderCategories: string[]
  relatedGroup: string | null
  inRegister: boolean
  embeddedCertificate: EmbeddedCertificate | null
  services: PastJobService[]
  files: PastJobFile[]
  certificates: PastJobCertificate[]
}

/** The service a pick was matched on. */
export interface ProofPickService {
  family: string
  label: string
  evidence: JobEvidence | string
  whatWasDone: string | null
  valueInr: number | null
  page: number | null
}

/** The value to print for a pick. `text` is "" when there is none; `scope` "none" then. */
export interface ProofPrintValue {
  amountInr: number | null
  basis: string
  scope: 'service' | 'order' | 'none'
  text: string
  compositeNote: string | null
}

/** A job file and the page to open it at; `url` is the stored original opened there (null when not stored). */
export interface ProofFileRef {
  sha256: string
  fileName: string
  url: string | null
  page: number | null
}

/** Where the proof sits: the order file and the page to open it at. */
export type ProofOrderRef = ProofFileRef

export interface ProofCertificateRef {
  sha256: string
  fileName: string
  url: string | null
  kind: string | null
  date: string | null
  match: 'strong' | 'probable' | string
  namesService: boolean
  /** The job's client (short name, else full) for a client certificate; null when self-issued or not known. */
  issuedBy: string | null
}

export interface ProofPick {
  job: PastJob
  service: ProofPickService | null
  score: number
  title: string
  value: ProofPrintValue
  meets: ProofMeets
  reasons: string[]
  /** Short plain sentences, worst first as the service orders them. */
  warnings: string[]
  order: ProofOrderRef | null
  certificate: ProofCertificateRef | null
  certificateInOrderFile: boolean
  /**
   * The job file holding the certificate printed in the job's files (the order file, or another
   * file of the job), opened at the certificate's page; null when there is none or the service
   * found no such file. The service decides which file it is: the page never matches file names.
   */
  embeddedCertificateFile: ProofFileRef | null
}

export type PastWorkSource = 'eligibility' | 'evaluation'

/** One experience criterion of a tender with its picks and the reviewer's saved choices. */
export interface PastWorkCriterion {
  /** First 16 hex of sha256 of `text`; the PUT path segment. */
  key: string
  source: PastWorkSource
  text: string
  pageClause: string
  spec: ProofSpec
  picks: ProofPick[]
  alternatives: ProofPick[]
  /**
   * Jobs the buyer asks for, as the service counts them (the spec's count, else 1); 0 for context
   * and for a requirement whose picks could not be worked out. From a service that does not send
   * it, worked out the same way here.
   */
  needed: number
  shortfall: number
  /** Plain-word notes, e.g. why there is a shortfall. */
  notes: string[]
  /** Job ids the reviewer added (in order) and took out. */
  pinned: string[]
  removed: string[]
  /** True when the reviewer changed the filter from what the tender text gave. */
  edited: boolean
  /** Jobs the picker looked at (0 for context); null from a service that predates it. */
  considered: number | null
  /**
   * False for context: wording that names no kind of work, minimum value or count and has no saved
   * choice. The picker is not run for it (no picks or alternatives, needed and shortfall 0) and the panel lists
   * its text only. True from a service that predates the flag.
   */
  isRequirement: boolean
}

/** GET /api/tenders/{id}/past-work. */
export interface PastWorkListing {
  criteria: PastWorkCriterion[]
}

/**
 * PUT /api/tenders/{id}/past-work/{key}. The demo always sends `spec`: the full edited spec (every
 * editable field, so the saved overrides are complete; never `label`) or null when the filter is
 * the tender's own. The service saves nothing when it cannot answer (503 / 504): a failed PUT
 * changed nothing.
 */
export interface PastWorkChoiceInput {
  pinned: string[]
  removed: string[]
  spec: ProofSpecInput | null
}

export interface JobFamilyFacet {
  id: string
  label: string
  /** Jobs with strong evidence of this kind of work. */
  jobs: number
}

export interface JobClientTypeFacet {
  id: string
  label: string
  jobs: number | null
}

/** GET /api/archive/jobs/facets. */
export interface JobFacets {
  available: boolean
  total: number
  families: JobFamilyFacet[]
  clientTypes: JobClientTypeFacet[]
  firstYear: number | null
  lastYear: number | null
}

/** The `detail` of the 503 the past-work endpoints answer while the job tables are not loaded. */
export const PASTWORK_DETAIL = {
  notLoaded: 'past work not loaded',
} as const

// ── Team for a bid (people and CVs picked for the roles a tender asks for) ──
// GET / PUT /api/tenders/{id}/team. Staff privacy: these types hold only what the screen shows.
// lib/team.ts copies these fields and nothing else out of an answer, so contact details, ID
// numbers, dates of birth, family details or pay can never reach the screen even if an answer
// carried them, and it keeps only documents of kind cv, qualification or experience. Every field
// is optional on the wire; the reader fills the defaults.

/** The `detail` of the 503 the team endpoints answer while the people tables are not loaded (`ArchivePeopleMissing`). */
export const TEAM_DETAIL = {
  notLoaded: 'people not loaded',
} as const

/** How a person measures up to a role: "partly" when some asks are met and none is known to fail. */
export type TeamMeets = 'yes' | 'partly' | 'no' | 'unverified'
/** "tender": the tender names the role; "house": the team the company usually proposes for this kind of work. */
export type TeamRoleSource = 'tender' | 'house'
/** The degree levels a role can ask for (a person's own degree may also be school, diploma or doctorate). */
export type TeamDegreeLevel = 'graduate' | 'postgraduate'

/** A role family (fixed ids shared with the service, e.g. "team_leader"). */
export interface TeamFamily {
  id: string
  label: string
}

/** The degree a role asks for: `text` as the tender states it; `field` the subject words, when it names one. */
export interface TeamDegreeAsk {
  level: TeamDegreeLevel | null
  field: string | null
  text: string
}

/** Years of experience counted to the bid date; `basis` says how in plain words (null `value`: could not be counted). */
export interface TeamYears {
  value: number | null
  basis: string
}

/** A person's highest degree; `proofed` when a proof page of it is on file. */
export interface TeamPersonDegree {
  text: string
  level: string | null
  proofed: boolean
}

/** One past bid the person was proposed in (`month` "YYYY-MM-DD", the first of the month). */
export interface TeamBidLine {
  tender: string
  month: string | null
  role: string
  /** The years that bid stated (a claim, not the record). */
  years: number | null
}

export type TeamCvSource = 'file' | 'past bid' | 'none'

/** Where the person's CV comes from; `url` opens the original on file (null when not stored). */
export interface TeamCv {
  source: TeamCvSource
  url: string | null
  pages: string | null
}

/** The only kinds of staff document the screen ever shows or links. */
export type TeamDocKind = 'cv' | 'qualification' | 'experience'

export interface TeamDoc {
  kind: TeamDocKind
  title: string
  url: string | null
  pages: string | null
}

/** A person picked for a role, or offered as an alternative. */
export interface TeamPerson {
  id: string
  name: string
  designation: string
  department: string
  location: string
  /** On the company's current staff list. */
  onStaffList: boolean
  /** "folder": a staff card; "bids": known only from CVs in past bids. */
  source: 'folder' | 'bids'
  years: TeamYears
  degree: TeamPersonDegree | null
  meets: TeamMeets
  /** What fits the role, in short plain sentences. */
  reasons: string[]
  /** For the screen only (never printed): not on the staff list, no CV, years not confirmed, … */
  warnings: string[]
  /** The reviewer added this person. */
  pinned: boolean
  /** Past bids the person was proposed in: how many, and the latest (up to 3). */
  history: { count: number; last: TeamBidLine[] }
  cv: TeamCv
  docs: TeamDoc[]
  /** How complete the staff record is: "high" | "medium" | "low". */
  confidence: string
}

/** One role of the team with its picks, alternatives and the reviewer's saved changes. */
export interface TeamRole {
  /** Stable short hash of family and wording; names the role in a PUT. */
  key: string
  /** The tender's wording (fit to print). */
  role: string
  family: string
  familyLabel: string
  count: number
  minYears: number | null
  degree: TeamDegreeAsk | null
  clause: string
  source: TeamRoleSource
  /** The reviewer changed the wording, count, minimum years, degree or family. */
  edited: boolean
  /** The reviewer added this role. */
  added: boolean
  /** Plain words, e.g. how a doubtful reading was taken. */
  note: string
  /** People the role needs (its count), as the service counts them. */
  needed: number
  /** Picked people who meet the role; null when the service does not say. */
  covered: number | null
  picks: TeamPerson[]
  alternatives: TeamPerson[]
  /** Person ids the reviewer added, in order (from the role's own list, else the picks marked pinned). */
  pinned: string[]
  /** Person ids the reviewer took out ([] when the service does not send them). */
  removed: string[]
}

/** GET /api/tenders/{id}/team, and the answer of every PUT. */
export interface TeamListing {
  tenderId: string
  /** The day the years are counted to ("YYYY-MM-DD"), when the service says. */
  asOf: string | null
  source: TeamRoleSource
  note: string
  families: TeamFamily[]
  roles: TeamRole[]
  /** Roles of the tender the reviewer removed, to put back. */
  removedRoles: { key: string; role: string }[]
}

/** A role as a PUT sends it: every field the reviewer can change. */
export interface TeamSpecInput {
  role: string
  family: string
  count: number
  minYears: number | null
  degree: { level: TeamDegreeLevel | null; field: string | null } | null
}

/**
 * PUT /api/tenders/{id}/team: one change per request, answered with the whole new listing. A
 * role's choice is sent whole (pins in order, removals, and the edited spec, or null when the role
 * keeps the tender's wording), as past work does; adding, removing and putting back a role name
 * only that. A failed PUT saved nothing.
 */
export type TeamChoiceInput = TeamRoleChoice | { addRole: TeamSpecInput } | { removeRole: string } | { restoreRole: string }

/** One role's whole choice: the people added (in order) and removed, and its edited spec (null: the tender's). */
export interface TeamRoleChoice {
  key: string
  pinned: string[]
  removed: string[]
  spec: TeamSpecInput | null
}
