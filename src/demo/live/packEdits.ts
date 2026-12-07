import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { HiveApiError, listPackEdits, PACK_EDIT_MAX_BYTES, packEditDocxUrl, removePackEdit, uploadPackEdit } from '../api/client'
import type { PackEdit, PackEditSaved, PackEditsListing } from '../api/types'
import { useData } from '../data/useData'
import { fmtDate } from '../lib/format'
import { ToastCtx, type PushToast } from '../ui/useToast'
import { EDITED_LABEL, fileSize, packFileStore, usePackFile, type PackFileStore } from './packFileState'

/**
 * Live mode only: the Word copies the team uploaded for single documents of the bid pack.
 *
 * A document (a draft, a generated page, one person's CV) is downloaded as a Word file, edited in
 * Word and uploaded back; the uploaded copy then prints in every later bid pack file in place of
 * the generated one, until it is removed. The service lists the copies and the keys that can be
 * edited this way; only those keys get the controls (see WordEdit.tsx). A service without the
 * routes, or one out of reach, answers nothing: no controls show and nothing is said about it.
 *
 * The copies are one of the inputs a bid pack file is made from (`edits` in packFileState.ts):
 * an upload or a removal marks a made file as changed and makes it again.
 */

// ── The listing, read defensively ──────────────────────────────────────────

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const size = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

function readEdit(v: unknown): PackEdit | null {
  const o = obj(v)
  if (!o) return null
  return { filename: str(o.filename).trim() || 'Word copy', bytes: size(o.bytes), updatedAt: str(o.updatedAt) }
}

/** GET /pack/edits as the screen uses it; anything unreadable is left out. */
export function readPackEdits(raw: unknown): PackEditsListing {
  const o = obj(raw)
  const edits: Record<string, PackEdit> = {}
  for (const [key, v] of Object.entries(obj(o?.edits) ?? {})) {
    const e = readEdit(v)
    if (key && e) edits[key] = e
  }
  const listed = Array.isArray(o?.editable) ? o.editable.filter((k): k is string => typeof k === 'string' && k !== '') : []
  // a document with an uploaded copy can always have it replaced or removed
  return { edits, editable: [...new Set([...listed, ...Object.keys(edits)])] }
}

/** The uploaded copies as one string: equal for two listings that would print the same. */
export const editsSignature = (edits: Readonly<Record<string, PackEdit>>): string =>
  JSON.stringify(
    Object.entries(edits)
      .map(([k, e]) => [k, e.updatedAt, e.bytes, e.filename])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  )

/** The key a Word copy of one team member's CV is stored under. */
export const cvEditKey = (personId: string): string => `cv:${personId}`

/** "Edited · Covering letter.docx · 6 Dec 2026" (no date when the service gave none). */
export function editedLine(edit: PackEdit): string {
  return [EDITED_LABEL, edit.filename, edit.updatedAt ? fmtDate(edit.updatedAt) : ''].filter(Boolean).join(' · ')
}

// ── Checking a file before it is sent ──────────────────────────────────────

export const WORD_ACCEPT = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** What the file picker takes, said next to it. */
export const WORD_HINT = 'Word files (.docx), up to 15 MB'

/** Why a picked file cannot be uploaded as a Word copy, as a sentence for the person; null when it can. */
export function checkWordFile(file: { name: string; size: number }): string | null {
  const name = file.name.trim()
  if (/\.doc$/i.test(name)) return `“${name}” is an older Word file (.doc). In Word, choose Save As, pick Word Document (.docx), and upload that.`
  if (!/\.docx$/i.test(name)) return `“${name}” is not a Word file. Upload the .docx you edited.`
  if (file.size <= 0) return `“${name}” is empty. Save it in Word and upload it again.`
  if (file.size > PACK_EDIT_MAX_BYTES) return `“${name}” is ${fileSize(file.size)}. The limit is 15 MB: compress its pictures in Word and upload it again.`
  return null
}

/** What went wrong with an upload or a removal, as a sentence for the person. A 422 carries the service's own sentence. */
export function editFailure(e: unknown, action: 'upload' | 'remove'): string {
  const status = e instanceof HiveApiError ? e.status : -1
  const message = e instanceof Error ? e.message.trim() : ''
  // request() falls back to the status line when the answer had no sentence
  const own = message && !/^\d{3}\b/.test(message) ? message : ''
  if (status === 422 && own) return own
  if (status === 409) return 'This document cannot be edited in Word.'
  if (status === 413) return 'That file is over 15 MB. Compress its pictures in Word and upload it again.'
  if (status === 404) return 'HIVE cannot take Word copies for this tender yet. Try again in a while.'
  if (status === 0) return 'Could not reach HIVE. Check the connection and try again.'
  const what = action === 'upload' ? 'The Word copy was not uploaded' : 'The Word copy was not removed'
  return own ? `${what}: ${own}` : `${what}. Try again.`
}

// ── The copies of each tender (this page's life) ───────────────────────────

export type EditBusy = 'upload' | 'remove'

export interface PackEditsEntry {
  /** `none` until the service answered; `ready` once it listed the copies; `off` when it could not (no controls show). */
  status: 'none' | 'ready' | 'off'
  /** The listing is being fetched. */
  loading: boolean
  edits: Readonly<Record<string, PackEdit>>
  editable: readonly string[]
  /** Keys with an upload or a removal on its way. */
  busy: Readonly<Record<string, EditBusy>>
  /** The last failure of each key, as a sentence. */
  errors: Readonly<Record<string, string>>
}

type Listener = () => void

export interface PackEditsStore {
  get: (slug: string) => PackEditsEntry
  subscribe: (fn: Listener) => () => void
  set: (slug: string, fn: (prev: PackEditsEntry) => PackEditsEntry) => void
  /** Starts a read or a change: answers of earlier reads are dropped (`current` is false for them). */
  begin: (slug: string) => number
  current: (slug: string, n: number) => boolean
}

const FRESH: PackEditsEntry = Object.freeze({
  status: 'none',
  loading: false,
  edits: Object.freeze({}),
  editable: Object.freeze([]) as readonly string[],
  busy: Object.freeze({}),
  errors: Object.freeze({}),
})

export function createPackEditsStore(): PackEditsStore {
  const entries = new Map<string, PackEditsEntry>()
  const seq = new Map<string, number>()
  const listeners = new Set<Listener>()
  const get = (slug: string) => entries.get(slug) ?? FRESH
  return {
    get,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    set: (slug, fn) => {
      const prev = get(slug)
      const next = fn(prev)
      if (next === prev) return
      entries.set(slug, next)
      listeners.forEach((l) => l())
    },
    begin: (slug) => {
      const n = (seq.get(slug) ?? 0) + 1
      seq.set(slug, n)
      return n
    },
    current: (slug, n) => (seq.get(slug) ?? 0) === n,
  }
}

export const packEditsStore: PackEditsStore = createPackEditsStore()

const without = <T,>(map: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> => {
  if (!(key in map)) return map
  const next = { ...map }
  delete next[key]
  return next
}

// ── Reading, uploading, removing ───────────────────────────────────────────

export interface EditDeps {
  slug: string
  store: PackEditsStore
  /** Where "changed since the file was made" is kept. */
  files: Pick<PackFileStore, 'note' | 'change'>
  list: (slug: string) => Promise<unknown>
  upload: (slug: string, key: string, file: Blob, filename: string) => Promise<PackEditSaved>
  remove: (slug: string, key: string) => Promise<{ removed: boolean }>
  /** A bid pack file was already made for the tender. */
  hasFile: () => boolean
  /** Makes the bid pack file again. */
  regenerate: () => Promise<boolean>
  toast?: PushToast
}

/**
 * Reads the copies from the service. A failed first read turns the feature off quietly; a failed
 * later read keeps what was known. `force` reads even while another read is on its way (after a
 * change, whose answer the earlier read cannot hold).
 */
export async function loadPackEdits(d: Pick<EditDeps, 'slug' | 'store' | 'files' | 'list'>, opts: { force?: boolean } = {}): Promise<boolean> {
  const { slug, store } = d
  if (store.get(slug).loading && !opts.force) return false
  const n = store.begin(slug)
  store.set(slug, (x) => ({ ...x, loading: true }))
  try {
    const listing = readPackEdits(await d.list(slug))
    if (!store.current(slug, n)) return false
    store.set(slug, (x) => ({ ...x, status: 'ready', loading: false, edits: listing.edits, editable: listing.editable }))
    d.files.note(slug, 'edits', editsSignature(listing.edits))
    return true
  } catch {
    if (store.current(slug, n)) store.set(slug, (x) => ({ ...x, loading: false, status: x.status === 'ready' ? 'ready' : 'off' }))
    return false
  }
}

/** After a change was stored: the service's own listing, the made file marked as changed, and the file made again. */
async function settle(d: EditDeps, before: string, done: string): Promise<void> {
  await loadPackEdits(d, { force: true })
  d.files.change(d.slug, 'edits', before, editsSignature(d.store.get(d.slug).edits))
  if (d.hasFile()) {
    d.toast?.(`${done} Updating the bid pack file…`.trim(), 'ok')
    void d.regenerate()
  } else if (done) d.toast?.(done, 'ok')
}

/**
 * After the in-app editor ("Edit here") saved a document: the same stored copy changed, so the
 * listing is read again, a made file is marked as changed and made again. The editor says "saved"
 * itself; this only adds that the file is being updated.
 */
export async function settleSavedEdit(d: EditDeps): Promise<void> {
  await settle(d, editsSignature(d.store.get(d.slug).edits), '')
}

/**
 * Uploads an edited Word copy for `key`. A file that is not a .docx, or is over the limit, is
 * turned away before anything is sent. True when the service stored it.
 */
export async function sendPackEdit(d: EditDeps, key: string, file: Blob & { name: string }): Promise<boolean> {
  const { slug, store } = d
  if (store.get(slug).busy[key]) return false
  const bad = checkWordFile(file)
  if (bad) {
    store.set(slug, (x) => ({ ...x, errors: { ...x.errors, [key]: bad } }))
    return false
  }
  store.set(slug, (x) => ({ ...x, busy: { ...x.busy, [key]: 'upload' }, errors: without(x.errors, key) }))
  try {
    const saved = await d.upload(slug, key, file, file.name)
    const before = editsSignature(store.get(slug).edits)
    const edit: PackEdit = { filename: str(saved?.filename).trim() || file.name, bytes: size(saved?.bytes) || file.size, updatedAt: str(saved?.updatedAt) }
    store.begin(slug)
    store.set(slug, (x) => ({ ...x, edits: { ...x.edits, [key]: edit }, editable: x.editable.includes(key) ? x.editable : [...x.editable, key] }))
    await settle(d, before, `${edit.filename} uploaded. It replaces the generated version in the bid pack.`)
    return true
  } catch (e) {
    store.set(slug, (x) => ({ ...x, errors: { ...x.errors, [key]: editFailure(e, 'upload') } }))
    return false
  } finally {
    store.set(slug, (x) => ({ ...x, busy: without(x.busy, key) }))
  }
}

/** Removes the uploaded copy of `key`, so the generated version prints again. True when it is gone. */
export async function dropPackEdit(d: EditDeps, key: string): Promise<boolean> {
  const { slug, store } = d
  if (store.get(slug).busy[key]) return false
  store.set(slug, (x) => ({ ...x, busy: { ...x.busy, [key]: 'remove' }, errors: without(x.errors, key) }))
  try {
    await d.remove(slug, key)
    const before = editsSignature(store.get(slug).edits)
    store.begin(slug)
    store.set(slug, (x) => ({ ...x, edits: without(x.edits, key) }))
    await settle(d, before, 'Word copy removed. The generated version is back in the bid pack.')
    return true
  } catch (e) {
    store.set(slug, (x) => ({ ...x, errors: { ...x.errors, [key]: editFailure(e, 'remove') } }))
    return false
  } finally {
    store.set(slug, (x) => ({ ...x, busy: without(x.busy, key) }))
  }
}

// ── For the screen ─────────────────────────────────────────────────────────

/** What the controls of one tender read and do. */
export interface PackEditsApi {
  /** Whether `key` can be edited in Word (always false in static mode and until the service listed it). */
  editable: (key: string) => boolean
  /** The uploaded copy of `key`, if any. */
  edit: (key: string) => PackEdit | null
  busy: (key: string) => EditBusy | null
  error: (key: string) => string | null
  /** The document as a Word file: the uploaded copy when there is one, else a freshly made one. */
  docxUrl: (key: string) => string
  upload: (key: string, file: File) => Promise<boolean>
  remove: (key: string) => Promise<boolean>
  dismissError: (key: string) => void
  /** The in-app editor saved a document: reads the copies again and makes a made bid pack file again. */
  saved: () => Promise<void>
  /** Changes whenever the uploaded copies change. */
  signature: string
}

const NEVER = Promise.resolve(false)
const NOTHING = Promise.resolve()

/** Static mode, and anywhere without the service: nothing is editable. */
export const NO_PACK_EDITS: PackEditsApi = Object.freeze({
  editable: () => false,
  edit: () => null,
  busy: () => null,
  error: () => null,
  docxUrl: () => '',
  upload: () => NEVER,
  remove: () => NEVER,
  dismissError: () => {},
  saved: () => NOTHING,
  signature: '',
})

/** The controls' view of one tender's entry. */
export function packEditsApi(slug: string, entry: PackEditsEntry, deps: () => EditDeps): PackEditsApi {
  if (entry.status !== 'ready') return NO_PACK_EDITS
  const editable = new Set(entry.editable)
  return {
    editable: (key) => editable.has(key),
    edit: (key) => entry.edits[key] ?? null,
    busy: (key) => entry.busy[key] ?? null,
    error: (key) => entry.errors[key] ?? null,
    docxUrl: (key) => packEditDocxUrl(slug, key),
    upload: (key, file) => sendPackEdit(deps(), key, file),
    remove: (key) => dropPackEdit(deps(), key),
    dismissError: (key) => deps().store.set(slug, (x) => ({ ...x, errors: without(x.errors, key) })),
    saved: () => settleSavedEdit(deps()),
    signature: editsSignature(entry.edits),
  }
}

/** What an upload that finishes later needs from the page, per tender: the made file as it is then, and where to say so. */
const hosts = new Map<string, { hasFile: boolean; regenerate: () => Promise<boolean>; toast?: PushToast }>()

/**
 * The Word copies of a tender, read once the page shows them and again after each upload or
 * removal. Static mode never fetches and answers `NO_PACK_EDITS`.
 */
export function usePackEdits(slug: string): PackEditsApi {
  const { live } = useData()
  // Optional: the Team panel also renders outside a toast provider (its own tests).
  const toast = useContext(ToastCtx)
  const file = usePackFile(slug)
  const entry = useSyncExternalStore(
    packEditsStore.subscribe,
    () => packEditsStore.get(slug),
    () => packEditsStore.get(slug),
  )
  const hasFile = Boolean(file.pdf)
  const regenerate = file.regenerate
  useEffect(() => {
    hosts.set(slug, { hasFile, regenerate, toast })
  }, [slug, hasFile, regenerate, toast])

  useEffect(() => {
    if (live) void loadPackEdits({ slug, store: packEditsStore, files: packFileStore, list: listPackEdits })
  }, [live, slug])

  return useMemo(() => {
    if (!live) return NO_PACK_EDITS
    return packEditsApi(slug, entry, () => ({
      slug,
      store: packEditsStore,
      files: packFileStore,
      list: listPackEdits,
      upload: uploadPackEdit,
      remove: removePackEdit,
      hasFile: () => hosts.get(slug)?.hasFile ?? false,
      regenerate: () => hosts.get(slug)?.regenerate() ?? Promise.resolve(false),
      toast: (text, kind) => hosts.get(slug)?.toast?.(text, kind),
    }))
  }, [live, slug, entry])
}
