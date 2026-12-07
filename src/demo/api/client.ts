import type { CompanyProfile, Experience, FeedItem, Gaps } from '../data/types'
import { HIVE_API } from './config'
import type {
  AnswerInput,
  ArchiveFacets,
  ArchiveFile,
  ArchivePassages,
  ArchiveSearchInput,
  ArchiveSearchResult,
  ArchiveStatus,
  AssessmentVersion,
  AuthoredDocument,
  CompanyFact,
  DocumentsListing,
  DocumentUploadOptions,
  DocumentUploadResult,
  DraftDocument,
  FeedbackInput,
  HiveHealth,
  HiveMeta,
  JobFacets,
  LiveRunEvent,
  OpenQuestion,
  OutcomeInput,
  OutcomeRecord,
  OutcomeResponse,
  PackEditSaved,
  PackEditsListing,
  PackFiles,
  PackFormat,
  PackGenerateResult,
  PackChecks,
  PackMissing,
  PastWorkChoiceInput,
  PastWorkCriterion,
  PastWorkListing,
  RunSummary,
  SubmissionChecklist,
  TeamChoiceInput,
  TeamListing,
  TenderCategories,
  TenderDetail,
  TenderSummary,
  UploadOptions,
  UploadResult,
} from './types'

/** A non-2xx answer from the service; `message` carries FastAPI's `detail`. */
export class HiveApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HiveApiError'
    this.status = status
  }
}

function detailOf(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const d = (body as { detail?: unknown }).detail
  if (typeof d === 'string') return d
  if (Array.isArray(d)) return d.map((x) => (x && typeof x === 'object' && 'msg' in x ? String(x.msg) : String(x))).join('; ')
  return undefined
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${HIVE_API}${path}`, { ...init, headers: { Accept: 'application/json', ...init?.headers } })
  } catch {
    throw new HiveApiError(0, `Could not reach the HIVE service at ${HIVE_API}`)
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`.trim()
    try {
      message = detailOf(await res.json()) ?? message
    } catch {
      // not JSON — keep the status line
    }
    throw new HiveApiError(res.status, message)
  }
  return (await res.json()) as T
}

const enc = encodeURIComponent

export const fetchMeta = () => request<HiveMeta>('/api/meta')
/** The company logo for the pack letterhead (404 until one is dropped into the service's data/seed/brand/). */
export const logoUrl = () => `${HIVE_API}/api/company/logo`
export const fetchHealth = () => request<HiveHealth>('/api/health')
export const fetchFeed = () => request<FeedItem[]>('/api/feed')
export const fetchTenders = () => request<TenderSummary[]>('/api/tenders')
/** `partial` (the default) answers even before the report/assessment exist. */
export const fetchTender = (slug: string, partial = true) =>
  request<TenderDetail>(`/api/tenders/${enc(slug)}${partial ? '?partial=1' : ''}`)
export const fetchTenderRuns = (slug: string) => request<RunSummary[]>(`/api/tenders/${enc(slug)}/runs`)
export const fetchRun = (runId: string) => request<RunSummary>(`/api/runs/${enc(runId)}`)
/** Every persisted event of a run, for an instant replay of a finished one. */
export const fetchRunEvents = (runId: string, after = 0) =>
  request<LiveRunEvent[]>(`/api/runs/${enc(runId)}/events.json?after=${after}`)
export const fetchCompany = () => request<CompanyProfile>('/api/company')
export const fetchExperience = () => request<Experience>('/api/experience')
export const fetchGaps = () => request<Gaps>('/api/gaps')

/** 202 → the new run; 409 when a run is already active for the tender. */
export const startRun = (slug: string) =>
  request<{ runId: string; tenderId: string }>(`/api/tenders/${enc(slug)}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })

/** One or more tender-side files (RFP, corrigenda, GeM sheet, BoQ spreadsheet, Word); the service classifies them. */
export function uploadTender(files: File | File[], opts: UploadOptions = {}): Promise<UploadResult> {
  const form = new FormData()
  for (const f of Array.isArray(files) ? files : [files]) form.append('files', f, f.name)
  if (opts.slug) form.append('slug', opts.slug)
  if (opts.platform) form.append('platform', opts.platform)
  if (opts.url) form.append('url', opts.url)
  if (opts.title) form.append('title', opts.title)
  for (const id of opts.categories ?? []) form.append('categories', id)
  form.append('autorun', String(opts.autorun ?? true))
  return request<UploadResult>('/api/tenders', { method: 'POST', body: form })
}

// ── Categories (a person's input vs Kieth's pick) ──────────────────────────

/** Replaces the person's category input (an empty list clears it); never shown to Kieth. 422 on an unknown id. */
export const setInputCategories = (slug: string, ids: string[]) =>
  request<TenderCategories>(`/api/tenders/${enc(slug)}/categories/input`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ categories: ids }),
  })
/** Kieth categorises the tender from its report (synchronous, one small call); 409 before a report exists. */
export const categorizeTender = (slug: string) =>
  request<TenderCategories>(`/api/tenders/${enc(slug)}/categorize`, { method: 'POST' })

// ── Feedback loop ──────────────────────────────────────────────────────────

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const fetchQuestions = (slug: string) => request<OpenQuestion[]>(`/api/tenders/${enc(slug)}/questions`)
export const answerQuestion = (slug: string, questionId: string, answer: AnswerInput) =>
  request<OpenQuestion>(`/api/tenders/${enc(slug)}/questions/${enc(questionId)}/answer`, json(answer))
export const postFeedback = (slug: string, feedback: FeedbackInput) =>
  request<{ id: string; createdAt: string }>(`/api/tenders/${enc(slug)}/feedback`, json(feedback))
/** 202 → the new reassess run; 409 when a run is already active for the tender. */
export const reassess = (slug: string) => request<{ runId: string }>(`/api/tenders/${enc(slug)}/reassess`, json({}))
export const fetchVersions = (slug: string) =>
  request<AssessmentVersion[]>(`/api/tenders/${enc(slug)}/assessment/versions`)
export const fetchFacts = (slug: string) => request<CompanyFact[]>(`/api/tenders/${enc(slug)}/facts`)
/** The stored bytes of an uploaded document (for previews and links). */
export const fileUrl = (documentId: string) => `${HIVE_API}/api/uploads/${enc(documentId)}/file`

/** A PDF answering an open question (`questionId`) or filling a checklist row (`forKey`). */
export function uploadDocument(slug: string, file: File, opts: DocumentUploadOptions = {}): Promise<DocumentUploadResult> {
  const form = new FormData()
  form.append('file', file, file.name)
  if (opts.questionId) form.append('questionId', opts.questionId)
  if (opts.forKey) form.append('forKey', opts.forKey)
  if (opts.packKey) form.append('packKey', opts.packKey)
  return request<DocumentUploadResult>(`/api/tenders/${enc(slug)}/uploads`, { method: 'POST', body: form })
}
/** One page of a stored upload or vault original as PNG (the pack preview draws attachments page by page). */
export const pageUrl = (documentId: string, pageNo: number) => `${HIVE_API}/api/uploads/${enc(documentId)}/pages/${pageNo}.png`

// ── Authored documents ─────────────────────────────────────────────────────

export const fetchDocuments = (slug: string) => request<DocumentsListing>(`/api/tenders/${enc(slug)}/documents`)
/** Starts an authoring run (formats read once with Haiku, every fillable row filled); 409 while another run is active. */
export const generateDocuments = (slug: string, opts: { keys?: string[]; force?: boolean } = {}) =>
  request<{ runId: string }>(`/api/tenders/${enc(slug)}/documents/generate`, json({ keys: opts.keys ?? null, force: opts.force ?? false }))
/** Saves an edited draft; the service stores it as a new version and returns it. */
export const saveDocumentEdit = (slug: string, key: string, content: DraftDocument) =>
  request<AuthoredDocument>(`/api/tenders/${enc(slug)}/documents/${encodeURIComponent(key)}`, { ...json({ content }), method: 'PUT' })
export const approveDocument = (slug: string, key: string, on = true) =>
  request<AuthoredDocument>(`/api/tenders/${enc(slug)}/documents/${encodeURIComponent(key)}/approve?on=${on}`, { method: 'POST' })

// ── Generated bid pack + outcome ───────────────────────────────────────────

/** Renders the bid pack on the service (synchronous; the PDF takes about a second). */
export const generatePack = (slug: string, formats: PackFormat[] = ['pdf', 'docx']) =>
  request<PackGenerateResult>(`/api/tenders/${enc(slug)}/pack/generate`, json({ formats }))
export const fetchPackManifest = (slug: string) => request<PackFiles>(`/api/tenders/${enc(slug)}/pack/manifest`)
/** The latest generated file (served as an attachment); 404 until one was generated. */
export const packFileUrl = (slug: string, fmt: PackFormat) => `${HIVE_API}/api/tenders/${enc(slug)}/pack/files/${fmt}`
/**
 * Page `n` (1-based) of a generated PDF as a JPEG, `w` px wide (the service rounds it up to one of
 * 300/600/900/1200/1600); 404 when there is no file or no such page. `v` (the file's document id)
 * names the file the page comes from, so the browser may keep the picture for good.
 */
export const packPageUrl = (slug: string, n: number, w = 900, v?: string) =>
  `${HIVE_API}/api/tenders/${enc(slug)}/pack/pages/${n}.jpg?w=${w}${v ? `&v=${enc(v)}` : ''}`

// ── Word copies of pack documents ──────────────────────────────────────────
// One document of the pack as a Word file: download it, edit it in Word, upload it back. The
// uploaded copy replaces the generated one in every later bid pack file until it is removed.
// `key` is a pack item's key as the made file's manifest gives it, or `cv:<personId>` for one
// team member's CV. A service without these routes answers 404.

/** The Word file type the service takes. */
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** The largest Word copy the service takes (it answers 413 above this). */
export const PACK_EDIT_MAX_BYTES = 15 * 1024 * 1024

/** The uploaded Word copies of a tender, and the keys that can be edited this way. */
export const listPackEdits = (slug: string, init?: { signal?: AbortSignal }) =>
  request<PackEditsListing>(`/api/tenders/${enc(slug)}/pack/edits`, init)
/** The document as a Word file (an attachment): the latest uploaded copy when there is one, else a freshly made one. */
export const packEditDocxUrl = (slug: string, key: string) => `${HIVE_API}/api/tenders/${enc(slug)}/pack/edits/docx?key=${enc(key)}`
/**
 * Stores an edited Word copy (the raw .docx bytes). 422 carries a sentence for the person, 409
 * means the document cannot be edited this way, 413 that the file is over the size limit.
 */
export const uploadPackEdit = (slug: string, key: string, file: Blob, filename: string) =>
  request<PackEditSaved>(`/api/tenders/${enc(slug)}/pack/edits?key=${enc(key)}&filename=${enc(filename)}`, {
    method: 'PUT',
    headers: { 'Content-Type': DOCX_MIME },
    body: file,
  })
/** Removes the uploaded copy, so the generated document prints again; `removed` is false when there was none. */
export const removePackEdit = (slug: string, key: string) =>
  request<{ removed: boolean }>(`/api/tenders/${enc(slug)}/pack/edits?key=${enc(key)}`, { method: 'DELETE' })

// ── Documents still to insert, and the ones the company already holds ─────

/** Every "To be inserted" document of the pack, with the vault files that are the same kind of document. */
export const fetchPackMissing = (slug: string, init?: { signal?: AbortSignal }) =>
  request<PackMissing>(`/api/tenders/${enc(slug)}/pack/missing`, init)
/** Inserts a file the company already holds into the document `key` (no upload). 409 carries a sentence for the person. */
export const attachHeldDocument = (slug: string, key: string, documentId: string) =>
  request<PackMissing>(`/api/tenders/${enc(slug)}/pack/missing/attach`, json({ key, documentId }))
/** Takes a file inserted that way out again; a file the team uploaded themselves is never removed. */
export const detachHeldDocument = (slug: string, key: string) =>
  request<PackMissing & { removed: boolean }>(`/api/tenders/${enc(slug)}/pack/missing/attach?key=${enc(key)}`, { method: 'DELETE' })

/** Whether each attached file looks like what its document asks for (no model call: the facts already read). */
export const fetchPackChecks = (slug: string, init?: { signal?: AbortSignal }) =>
  request<PackChecks>(`/api/tenders/${enc(slug)}/pack/checks`, init)

// ── Pre-submission checklist ───────────────────────────────────────────────

/** What a person must still do to the pack before it goes out (signatures, stamp paper, originals, blanks). */
export const fetchChecklist = (slug: string, init?: { signal?: AbortSignal }) =>
  request<SubmissionChecklist>(`/api/tenders/${enc(slug)}/pack/checklist`, init)
/** Records (or replaces) the tender's outcome; Kieth turns it into lessons for similar tenders. */
export const recordOutcome = (slug: string, outcome: OutcomeInput) =>
  request<OutcomeResponse>(`/api/tenders/${enc(slug)}/outcome`, json(outcome))
export const fetchOutcome = (slug: string) => request<OutcomeRecord>(`/api/tenders/${enc(slug)}/outcome`)

// ── Archive (read-only; the archive database sits on the office VPN) ───────
// Every call but status answers 503 (ARCHIVE_DETAIL) when the archive is off, out of reach or busy, or 504 when a query timed out.

/** Always 200: whether the archive is configured and reachable, how it searches, and what it holds. */
export const fetchArchiveStatus = () => request<ArchiveStatus>('/api/archive/status')
/** The filter options: document types, months with their tender folders, categories. */
export const fetchArchiveFacets = () => request<ArchiveFacets>('/api/archive/facets')
/** Passages matching `input.q` (meaning + words, or words only); 422 on an unknown role or category id. */
export const searchArchive = (input: ArchiveSearchInput, signal?: AbortSignal) =>
  request<ArchiveSearchResult>('/api/archive/search', { ...json(input), signal })
/** One archived file and every folder it sits in; 404 when unknown or restricted. */
export const fetchArchiveFile = (sha256: string) => request<ArchiveFile>(`/api/archive/files/${enc(sha256)}`)
/** A file's passages in order (`limit` 1..200); a pay-like passage comes back withheld, without text. */
export const fetchArchivePassages = (sha256: string, offset = 0, limit = 50) =>
  request<ArchivePassages>(`/api/archive/files/${enc(sha256)}/passages?offset=${offset}&limit=${limit}`)

// ── Past work (proof of previous work, read from the archive's job records) ─
// Same failures as the archive calls, plus 503 PASTWORK_DETAIL.notLoaded while the job tables are missing.
// Answers are raw wire: read them through lib/pastWork.ts.

/** Every experience criterion of the tender with its picks, alternatives and the saved choices. */
export const fetchPastWork = (tenderId: string) => request<PastWorkListing>(`/api/tenders/${enc(tenderId)}/past-work`)
/**
 * Saves one criterion's pins, removals and filter edits; answers the recomputed criterion. A failed
 * PUT saved nothing. `label` is never sent, even when the spec passed in carries one: the service
 * derives it from the tender and rejects an over-long one.
 */
export function savePastWorkChoice(tenderId: string, key: string, body: PastWorkChoiceInput) {
  const spec = body.spec ? Object.fromEntries(Object.entries(body.spec).filter(([field]) => field !== 'label')) : null
  const wire = { pinned: body.pinned, removed: body.removed, spec }
  return request<PastWorkCriterion>(`/api/tenders/${enc(tenderId)}/past-work/${enc(key)}`, { ...json(wire), method: 'PUT' })
}
/** Kinds of work (with job counts), client types and the years the job records cover. */
export const fetchJobFacets = () => request<JobFacets>('/api/archive/jobs/facets')

// ── Team for a bid (people and CVs, read from the archive's staff records) ──
// Same failures as past work: 404 unknown tender (or a service without the team routes), 409 no
// report yet, 503 / 504 when the archive is off, out of reach, busy or slow, or the staff tables
// are missing. Answers are raw wire: read them through lib/team.ts, which keeps only what the
// screen shows.

/** The roles the tender asks for (or the company's usual team), each with picked people and alternatives. */
export const fetchTeam = (tenderId: string) => request<TeamListing>(`/api/tenders/${enc(tenderId)}/team`)
/** Saves one change (a role's pins, removals and edits; or adding, removing, putting back a role); answers the new listing. */
export const saveTeam = (tenderId: string, body: TeamChoiceInput) =>
  request<TeamListing>(`/api/tenders/${enc(tenderId)}/team`, { ...json(body), method: 'PUT' })

const RUN_EVENT_NAMES = ['step', 'log', 'finding', 'done'] as const

/**
 * Follows a run over server-sent events. The service replays persisted events
 * first, then streams live ones, and ends the stream after `done` / `error`;
 * we close the EventSource there so the browser does not reconnect. A dropped
 * connection mid-run is left to EventSource's own retry, which resumes from
 * Last-Event-ID. `seq` is the event's sequence number (the SSE `id:`).
 *
 * The service's failure event is named `error`, which shares the listener with
 * EventSource's native connection error: a MessageEvent carrying data is the
 * server's, anything else is the transport's.
 */
export function subscribeRun(
  runId: string,
  onEvent: (event: LiveRunEvent, seq: number) => void,
  onError: (message: string) => void,
  after = 0,
): () => void {
  const es = new EventSource(`${HIVE_API}/api/runs/${enc(runId)}/events${after ? `?after=${after}` : ''}`)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    es.close()
  }
  const handle = (msg: MessageEvent) => {
    if (closed || typeof msg.data !== 'string' || !msg.data) return
    let event: LiveRunEvent
    try {
      event = JSON.parse(msg.data) as LiveRunEvent
    } catch {
      return
    }
    onEvent(event, Number(msg.lastEventId) || 0)
    if (event.kind === 'done' || event.kind === 'error') close()
  }
  RUN_EVENT_NAMES.forEach((name) => es.addEventListener(name, handle))
  es.addEventListener('error', (e: Event) => {
    if (e instanceof MessageEvent && typeof e.data === 'string' && e.data) {
      handle(e)
      return
    }
    if (!closed && es.readyState === EventSource.CLOSED) {
      close()
      onError(`Lost the event stream from ${HIVE_API}`)
    }
  })
  es.onmessage = handle
  return close
}
