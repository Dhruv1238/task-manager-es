import { useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { fetchPackManifest, generatePack, packPageUrl } from '../api/client'
import type {
  AuthoredDocument,
  PackCopy,
  PackFiles,
  PackFormat,
  PackGenerateResult,
  PackManifestChild,
  PackOpenPoint,
  PackPdfFile,
  PackToInsert,
  ServerPack,
} from '../api/types'
import { NO_EXTRAS, useData, type TenderExtras } from '../data/useData'
import { fmtDateTime } from '../lib/format'
import { PASTWORK_KEY, TEAM_KEY } from '../pack/model'
import type { Tone } from '../ui/tones'
import { ToastCtx } from '../ui/useToast'

/**
 * Live mode only: the bid pack file the service made (the submission-style PDF), read defensively
 * (every house-pack field is optional on the wire), and whether the pack changed in this session
 * since that file was made. Every caller sits behind `live`.
 *
 * "Changed since this file was made" compares states, not clocks (the service may run on a frozen
 * clock). Each kind of input the file is made from is kept as a signature: the drafts, stored
 * uploads and report version (`inputs`, noted for every tender as the data loads, see
 * `useWatchPackInputs`), the jobs the past-work section encloses (`picks`), the people the team
 * section holds (`team`), and the pack order, approvals and this browser's uploads (`order`,
 * `approved`, `uploads`, noted when they are edited), and the Word copies uploaded for single
 * documents (`edits`, see live/packEdits.ts). Making a file records the signatures it was
 * made from; the file is behind while any signature differs from them, so undoing an edit makes it
 * current again. A file that already existed when the page opened is taken as made from what the
 * page first showed.
 */

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ── The file, read defensively ─────────────────────────────────────────────

export interface ManifestRow {
  key: string
  title: string
  startPage: number
  endPage: number
  attached: boolean
  /** An uploaded Word copy stands in for the page HIVE would have written. */
  edited: boolean
  children: PackManifestChild[]
}

export interface PackPdfInfo {
  documentId: string
  pages: number
  bytes: number
  manifest: ManifestRow[]
  /** null on a file made before the house pack. */
  copy: PackCopy | null
  toInsert: PackToInsert[]
  openPoints: PackOpenPoint[]
  notes: string[]
  pastWork: { jobs: number; pages: number } | null
  team: { people: number; pages: number } | null
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0)

function readChild(v: unknown): PackManifestChild | null {
  const o = obj(v)
  if (!o) return null
  const startPage = int(o.startPage)
  if (!startPage) return null
  return {
    title: str(o.title),
    startPage,
    endPage: Math.max(startPage, int(o.endPage)),
    // only when the service sends them (a file made before Word copies has neither)
    ...(str(o.key) ? { key: str(o.key) } : null),
    ...(o.edited === true ? { edited: true } : null),
  }
}

function readRow(v: unknown): ManifestRow | null {
  const o = obj(v)
  if (!o || !str(o.key)) return null
  const startPage = int(o.startPage)
  return {
    key: str(o.key),
    title: str(o.title) || str(o.key),
    startPage,
    endPage: Math.max(startPage, int(o.endPage)),
    attached: o.attached === true,
    edited: o.edited === true,
    children: list(o.children).flatMap((c) => readChild(c) ?? []),
  }
}

/** The PDF entry as the screen uses it; null when there is none. Older files read with empty extras. */
export function readPackPdf(pdf: PackPdfFile | null | undefined): PackPdfInfo | null {
  const o = obj(pdf)
  if (!o || !str(o.documentId)) return null
  const work = obj(o.pastWork)
  const team = obj(o.team)
  return {
    documentId: str(o.documentId),
    pages: int(o.pages),
    bytes: int(o.bytes),
    manifest: list(o.manifest).flatMap((r) => readRow(r) ?? []),
    copy: o.copy === 'final' || o.copy === 'review' ? o.copy : null,
    toInsert: list(o.toInsert).flatMap((t) => {
      const x = obj(t)
      return x && (str(x.title) || str(x.key)) ? [{ key: str(x.key), title: str(x.title) || str(x.key), reason: str(x.reason) }] : []
    }),
    openPoints: list(o.openPoints).flatMap((p) => {
      const x = obj(p)
      return x && str(x.requirement) ? [{ requirement: str(x.requirement), status: str(x.status) }] : []
    }),
    notes: list(o.notes).filter((n): n is string => typeof n === 'string' && n.trim() !== ''),
    pastWork: work && int(work.jobs) > 0 ? { jobs: int(work.jobs), pages: int(work.pages) } : null,
    team: team && int(team.people) > 0 ? { people: int(team.people), pages: int(team.pages) } : null,
  }
}

/** Whether a PDF entry carries the house pack's review state (a record that does not may only have left it out). */
export function hasReviewState(pdf: PackPdfFile | null | undefined): boolean {
  const o = obj(pdf)
  return Boolean(o && ('copy' in o || 'toInsert' in o || 'notes' in o))
}

/** A generate answer carries only the formats it rendered; keep any other one from before. */
export function mergeFiles(prev: PackFiles | null, res: PackGenerateResult): PackFiles {
  // The Word copy was asked for and could not be made: the older one no longer matches the new PDF.
  const wordFailed = res.docx === null && Boolean(res.errors?.docx)
  return {
    generatedAt: res.generatedAt,
    pdf: res.pdf ?? prev?.pdf ?? null,
    docx: wordFailed ? null : (res.docx ?? prev?.docx ?? null),
    docxError: wordFailed ? (res.errors?.docx ?? null) : res.docx ? null : (prev?.docxError ?? null),
  }
}

/**
 * `next`, the service's newer record of the files, keeping what `prev` knew about the same PDF:
 * a record that does not carry the review state (the tender detail of an older service) cannot
 * drop it from the screen.
 */
export function keepFileFields(prev: PackFiles | null, next: PackFiles | null): PackFiles | null {
  const a = prev?.pdf
  const b = next?.pdf
  if (!next || !a || !b || a.documentId !== b.documentId) return next
  // the same PDF: what this page learned about its Word copy still holds
  return { ...next, pdf: { ...a, ...b }, docxError: next.docx ? null : (prev?.docxError ?? null) }
}

/**
 * A tender's extras after its detail was read again: the new detail, keeping what the page fetched
 * on its own and the detail does not carry. The submission checklist stays until its next fetch
 * (it is fetched when the pack changes, not on a refresh), and the PDF entry keeps the review state
 * it was read with when it is the same file (an older service's detail leaves that state out).
 */
export function refreshedExtras(prev: TenderExtras | undefined, next: TenderExtras): TenderExtras {
  if (!prev) return next
  return { ...next, checklist: next.checklist ?? prev.checklist, packFiles: keepFileFields(prev.packFiles, next.packFiles) }
}

// ── The strip's reasons ────────────────────────────────────────────────────

// Notes that only restate the to-insert list or the open points, shown in full beside them.
const RESTATES = [/still to be inserted\.?$/i, /left out of the compliance statement/i]

/** The notes worth showing beside the to-insert list and the open points (none restating them). */
export const ownNotes = (pdf: PackPdfInfo): string[] => pdf.notes.filter((n) => !RESTATES.some((re) => re.test(n.trim())))

/** How many things the reasons list: each document to insert, each open point, each other note. */
export const reasonCount = (pdf: PackPdfInfo): number => pdf.toInsert.length + pdf.openPoints.length + ownNotes(pdf).length

/** The words for a part of the pack that prints from the team's own copy (edited in the app, or in Word and uploaded). */
export const EDITED_LABEL = 'Edited'

/** What a part of the file is, in plain words: still to insert, a Word copy the team uploaded, an attached file, the past jobs' documents, the team's CVs, or a typed page. */
export function partLabel(key: string, attached: boolean, pdf: PackPdfInfo | null): { label: string; tone: Tone } {
  if (pdf?.toInsert.some((t) => t.key === key)) return { label: 'To be inserted', tone: 'warn' }
  if (pdf?.manifest.some((r) => r.key === key && r.edited)) return { label: EDITED_LABEL, tone: 'info' }
  if (key === PASTWORK_KEY) return { label: 'Work orders and certificates', tone: 'brandtone' }
  if (key === TEAM_KEY) return { label: 'CVs and certificates', tone: 'brandtone' }
  if (attached) return { label: 'Attached file', tone: 'success' }
  return { label: 'Typed page', tone: 'neutral' }
}

/**
 * When the file was made, as the screen says it: "made in this session" for a file made here,
 * the service's time otherwise, nothing when the service runs on a frozen clock (every file would
 * show the same time).
 */
export function madeLabel(generatedAt: string | null | undefined, opts: { madeHere: boolean; clockFrozen: boolean }): string {
  if (opts.madeHere) return 'made in this session'
  return generatedAt && !opts.clockFrozen ? `made ${fmtDateTime(generatedAt)}` : ''
}

/** "68 MB" / "420 KB"; "" when the size is not known. */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) {
    const mb = bytes / 1024 / 1024
    return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

// ── The pages pane ─────────────────────────────────────────────────────────

/** Space between pages and around them in the pane (Tailwind p-4 / gap-4), in px. */
export const PAGE_GAP = 16
/**
 * Page pictures load once scrolling has stopped this long (the first ones too, by when the pane
 * has its size), so a long jump does not ask for every page on the way.
 */
export const SETTLE_MS = 150
/** A jump further than this many pages moves straight there rather than scrolling through. */
export const SMOOTH_PAGES = 3

/**
 * The page image width to ask the service for: the slot's width in device pixels (at most 2x),
 * rounded up to one of the widths the service keeps (`PAGE_WIDTHS` in packgen), so small resizes
 * reuse the same images and no near-duplicate is made.
 */
export const PAGE_WIDTHS = [300, 600, 900, 1200, 1600] as const
export function pageImageWidth(slotWidth: number, devicePixelRatio = 1): number {
  const ratio = Math.min(2, Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1))
  const px = Number.isFinite(slotWidth) && slotWidth > 0 ? slotWidth * ratio : 900
  return PAGE_WIDTHS.find((w) => w >= px) ?? 1600
}

/** Page `n`'s picture: the file's page at `width`, `retry` added to ask again after a failure. */
export const pageImageSrc = (slug: string, n: number, width: number, documentId: string, retry = 0): string =>
  `${packPageUrl(slug, n, width, documentId)}${retry ? `&r=${retry}` : ''}`

/** A page picture that did not load is asked for again by itself this many times before the page offers "Try again". */
export const PAGE_AUTO_RETRIES = 1
/** How long to wait before asking again. */
export const PAGE_RETRY_MS = 1200
/** What to do when page `n`'s picture failed after `tries` automatic retries: ask again, or show the failure. */
export const afterPageFailure = (tries: number): 'retry' | 'failed' => (tries < PAGE_AUTO_RETRIES ? 'retry' : 'failed')

/** Scroll smoothly to a nearby page, straight to a distant one. */
export const jumpBehavior = (from: number, to: number): ScrollBehavior => (Math.abs(to - from) > SMOOTH_PAGES ? 'auto' : 'smooth')

/**
 * For a scroll position of the pages pane (every page the same height, `PAGE_GAP` apart and
 * around): the pages to load (those in view and one either side) and the page being read.
 */
export function pagesInView(scrollTop: number, viewHeight: number, pageHeight: number, total: number): { first: number; last: number; current: number } {
  const step = pageHeight + PAGE_GAP
  if (step <= 0 || total <= 0) return { first: 1, last: Math.min(total, 1), current: 1 }
  const clampPage = (n: number) => Math.min(total, Math.max(1, n))
  // page n spans [GAP + (n-1)·step, GAP + (n-1)·step + pageHeight]
  const firstSeen = Math.floor((scrollTop - PAGE_GAP - pageHeight) / step) + 2
  const lastSeen = Math.floor((scrollTop + viewHeight - PAGE_GAP) / step) + 1
  return {
    first: clampPage(firstSeen - 1),
    last: clampPage(lastSeen + 1),
    current: clampPage(Math.floor((scrollTop + viewHeight * 0.3 - PAGE_GAP) / step) + 1),
  }
}

/**
 * Runs `fn` once calls stop for `ms` (each call restarts the wait). The page pictures load
 * through it, so scrolling past pages does not load them.
 */
export function settle(fn: () => void, ms = SETTLE_MS): { poke: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return {
    poke: () => {
      cancel()
      timer = setTimeout(() => {
        timer = null
        fn()
      }, ms)
    },
    cancel,
  }
}

/** Page pictures are not coming at all (an older service, or the stored file is gone): page 1 failed, or two failed with none loaded. */
export const picturesUnavailable = (failed: ReadonlySet<number>, loadedOk: number): boolean => failed.has(1) || (failed.size >= 2 && loadedOk === 0)

// ── What the file was made from, per tender (this page's life) ─────────────

/**
 * Inputs the screen keeps as signatures: `inputs` (drafts, stored uploads, report version),
 * `picks` (the jobs the past-work section encloses), `team` (the people the team section holds),
 * `order` (the pack order), `approved` (approved drafts), `uploads` (files this browser attached),
 * `edits` (the Word copies uploaded for single documents).
 */
export type PackInput = 'inputs' | 'picks' | 'team' | 'order' | 'approved' | 'uploads' | 'edits'
type Signatures = Readonly<Partial<Record<PackInput, string>>>

export interface PackFileEntry {
  /** Pack changes counted without a signature (`bump`). */
  edits: number
  /** `edits` included in the latest file made here (0: a file from before this session). */
  madeAt: number
  /** The latest signature of each input. */
  seen: Signatures
  /** The signature of each input the latest file was made from (the first one seen, for a file from before this session). */
  base: Signatures
  /** The document id of the PDF made in this session, if any. */
  madeId: string | null
  /** A file is being made. */
  busy: boolean
}

/** The state a file is being made from (`mark`), handed back to `made` once it is made. */
export interface PackFileMark {
  edits: number
  seen: Signatures
}

type Listener = () => void

export interface PackFileStore {
  get: (id: string) => PackFileEntry
  subscribe: (fn: Listener) => () => void
  /** One change to the pack that has no signature. */
  bump: (id: string) => void
  /** An input's latest signature; the first one seen is what a file from before this session was made from. */
  note: (id: string, kind: PackInput, signature: string) => void
  /** An edit of an input: `before` is noted first (the baseline when it is the first seen), then `after`. */
  change: (id: string, kind: PackInput, before: string, after: string) => void
  /** The pack as a file starts being made from it. */
  mark: (id: string) => PackFileMark
  /** A file (PDF `documentId`) was made from the pack as it stood at `at`. */
  made: (id: string, at: PackFileMark, documentId?: string | null) => void
  setBusy: (id: string, busy: boolean) => void
}

const FRESH: PackFileEntry = Object.freeze({ edits: 0, madeAt: 0, seen: Object.freeze({}), base: Object.freeze({}), madeId: null, busy: false })

function noted(e: PackFileEntry, kind: PackInput, signature: string): PackFileEntry {
  if (e.seen[kind] === signature && e.base[kind] !== undefined) return e
  return {
    ...e,
    seen: { ...e.seen, [kind]: signature },
    base: e.base[kind] === undefined ? { ...e.base, [kind]: signature } : e.base,
  }
}

export function createPackFileStore(): PackFileStore {
  const entries = new Map<string, PackFileEntry>()
  const listeners = new Set<Listener>()
  const get = (id: string) => entries.get(id) ?? FRESH
  const put = (id: string, next: PackFileEntry) => {
    if (next === get(id)) return
    entries.set(id, next)
    listeners.forEach((fn) => fn())
  }
  return {
    get,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    bump: (id) => {
      const e = get(id)
      put(id, { ...e, edits: e.edits + 1 })
    },
    note: (id, kind, signature) => put(id, noted(get(id), kind, signature)),
    change: (id, kind, before, after) => put(id, noted(noted(get(id), kind, before), kind, after)),
    mark: (id) => {
      const e = get(id)
      return { edits: e.edits, seen: e.seen }
    },
    made: (id, at, documentId = null) => {
      const e = get(id)
      put(id, { ...e, madeAt: Math.max(e.madeAt, at.edits), base: { ...e.base, ...at.seen }, madeId: documentId ?? null })
    },
    setBusy: (id, busy) => {
      const e = get(id)
      if (e.busy !== busy) put(id, { ...e, busy })
    },
  }
}

export const packFileStore: PackFileStore = createPackFileStore()

/** The inputs that differ from what the latest file was made from. */
export const changedInputs = (e: PackFileEntry): PackInput[] =>
  (Object.keys(e.seen) as PackInput[]).filter((k) => e.base[k] !== undefined && e.seen[k] !== e.base[k])

/** True when the pack changed in this session after the file was made (false without a file). */
export const isStale = (e: PackFileEntry, hasFile: boolean): boolean => hasFile && (e.edits > e.madeAt || changedInputs(e).length > 0)

/** The file of that format was made in this session from the pack as it stands: it can be opened as it is. */
export function fileIsCurrent(e: PackFileEntry, files: PackFiles | null | undefined, fmt: PackFormat): boolean {
  const pdf = files?.pdf
  if (!pdf || !files?.[fmt] || !e.madeId || e.madeId !== pdf.documentId) return false
  return !isStale(e, true)
}

// ── Signatures ─────────────────────────────────────────────────────────────

/** The pack order as a signature. */
export const orderSignature = (order: readonly string[]): string => JSON.stringify(order)

/** A set of keys (approved drafts, attached files) as a signature: order and repeats do not count. */
export const keySetSignature = (keys: Iterable<string>): string => JSON.stringify([...new Set(keys)].sort())

/** The drafts, the files the service stores for the pack, and the report version, as one signature. */
export function packInputsSignature(
  documents: readonly Pick<AuthoredDocument, 'key' | 'version' | 'status'>[] | null | undefined,
  uploads: ServerPack['uploads'] | null | undefined,
  reportVersion: number | null | undefined,
): string {
  const drafts = (documents ?? []).map((a) => `${a.key}@${a.version}:${a.status}`).sort()
  const stored = Object.entries(uploads ?? {})
    .map(([k, u]) => `${k}=${u?.documentId ?? ''}`)
    .sort()
  return JSON.stringify([reportVersion ?? null, drafts, stored])
}

/**
 * Live: notes the `inputs` signature of every loaded tender each time the data changes, from the
 * first load on, whichever tab is open (mounted once beside the data provider). A drafting run, a
 * new analysis or a question's file then reads as a change to a file made before it.
 */
export function useWatchPackInputs() {
  const { live, summaries, getExtras } = useData()
  useEffect(() => {
    if (!live) return
    for (const s of summaries) {
      const x = getExtras(s.slug)
      if (x) packFileStore.note(s.slug, 'inputs', packInputsSignature(x.documents, x.pack?.uploads, s.reportVersion))
    }
  }, [live, summaries, getExtras])
}

// ── Making the file ────────────────────────────────────────────────────────

export interface MakeDeps {
  slug: string
  store: PackFileStore
  generate: (slug: string) => Promise<PackGenerateResult>
  fetchManifest: (slug: string) => Promise<PackFiles>
  /** Applies a change to the tender's files. */
  patchFiles: (fn: (prev: PackFiles | null) => PackFiles | null) => void
}

export type MakeResult = { ok: true; res: PackGenerateResult } | { ok: false; busy: true } | { ok: false; busy: false; error: string }

/**
 * Makes the file (PDF and Word together, so both match) unless one is being made: records what it
 * was made from, shows the answer, then the service's own record of the files (the same answer,
 * unless another tab made one since). Shared by "Update the file" and the download buttons.
 */
export async function makePackFile(d: MakeDeps): Promise<MakeResult> {
  if (d.store.get(d.slug).busy) return { ok: false, busy: true }
  const at = d.store.mark(d.slug)
  d.store.setBusy(d.slug, true)
  try {
    const res = await d.generate(d.slug)
    d.patchFiles((prev) => mergeFiles(prev, res))
    d.store.made(d.slug, at, res.pdf?.documentId ?? null)
    d.fetchManifest(d.slug).then(
      (latest) => {
        if (latest && latest.generatedAt) d.patchFiles((prev) => keepFileFields(prev, latest))
      },
      () => {
        // the merged generate answer is already shown
      },
    )
    return { ok: true, res }
  } catch (e) {
    return { ok: false, busy: false, error: errText(e) }
  } finally {
    d.store.setBusy(d.slug, false)
  }
}

// Files whose review state was already asked of the service (once per file and page life).
const toppedUp = new Set<string>()

/**
 * Asks the service for the files' own record when the shown PDF lacks the review state (the
 * tender detail of an older service leaves it out); once per file.
 */
export function topUpReviewState(
  slug: string,
  files: PackFiles | null | undefined,
  deps: Pick<MakeDeps, 'fetchManifest' | 'patchFiles'>,
  asked: Set<string> = toppedUp,
): boolean {
  const pdf = files?.pdf
  if (!pdf?.documentId || hasReviewState(pdf)) return false
  const key = `${slug}\n${pdf.documentId}`
  if (asked.has(key)) return false
  asked.add(key)
  deps.fetchManifest(slug).then(
    (latest) => {
      if (latest && latest.generatedAt) deps.patchFiles((prev) => keepFileFields(prev, latest))
    },
    () => {
      // the file shows without its review state
    },
  )
  return true
}

export interface PackFileState {
  files: PackFiles | null
  pdf: PackPdfInfo | null
  stale: boolean
  busy: boolean
  /** The PDF shown was made in this session. */
  madeHere: boolean
  /** Makes the file again (PDF and Word together, so both match); true when it was made. */
  regenerate: () => Promise<boolean>
}

/** The latest file of a tender, whether the pack changed since, and a way to make it again. */
export function usePackFile(slug: string): PackFileState {
  const { live, getExtras, patchExtras } = useData()
  // Optional: the Past work and Team panels also render outside a toast provider (their own tests).
  const toast = useContext(ToastCtx)
  const files = (getExtras(slug) ?? NO_EXTRAS).packFiles
  const read = useCallback(() => packFileStore.get(slug), [slug])
  const entry = useSyncExternalStore(packFileStore.subscribe, read, read)
  const pdf = useMemo(() => readPackPdf(files?.pdf), [files])
  const patchFiles = useCallback(
    (fn: (prev: PackFiles | null) => PackFiles | null) => patchExtras(slug, (x) => ({ ...x, packFiles: fn(x.packFiles) })),
    [slug, patchExtras],
  )

  // The page loads the files from the tender detail; fill in the review state it may lack.
  useEffect(() => {
    if (live) topUpReviewState(slug, files, { fetchManifest: fetchPackManifest, patchFiles })
  }, [live, slug, files, patchFiles])

  const regenerate = useCallback(async (): Promise<boolean> => {
    const r = await makePackFile({ slug, store: packFileStore, generate: generatePack, fetchManifest: fetchPackManifest, patchFiles })
    if (r.ok && r.res.errors?.docx) toast?.(`Bid pack PDF made${r.res.pdf ? ` · ${r.res.pdf.pages} pages` : ''}. ${r.res.errors.docx}`, 'warn')
    else if (r.ok) toast?.(r.res.pdf ? `Bid pack file made · ${r.res.pdf.pages} pages.` : 'Bid pack file made.', 'ok')
    else if (!r.busy) toast?.(`HIVE could not make the bid pack file — ${r.error}`, 'warn')
    return r.ok
  }, [slug, patchFiles, toast])

  return {
    files,
    pdf,
    stale: isStale(entry, Boolean(pdf)),
    busy: entry.busy,
    madeHere: Boolean(pdf && entry.madeId === pdf.documentId),
    regenerate,
  }
}
