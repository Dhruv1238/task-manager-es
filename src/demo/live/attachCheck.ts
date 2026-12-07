import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { fetchPackChecks, HiveApiError } from '../api/client'
import type { AttachCheck, PackCheck } from '../api/types'
import type { PackItem } from '../pack/model'

/**
 * Whether an attached file looks like what its document asks for (live mode). The team is not
 * trusted blindly: HIVE compares what it read from the file with the document it was attached to,
 * and says so under the document (an upload answers with its check; GET /pack/checks gives every
 * attached file's, also for files inserted from the vault). A service without that route, and
 * static mode, show nothing.
 */

// ── The checks uploads answered with, by stored document id ───────────────

type Listener = () => void
let fromUploads: ReadonlyMap<string, AttachCheck> = new Map()
const listeners = new Set<Listener>()

export const uploadChecks = {
  get: (documentId: string) => fromUploads.get(documentId),
  set(documentId: string, check: AttachCheck) {
    fromUploads = new Map(fromUploads).set(documentId, check)
    for (const l of listeners) l()
  },
  subscribe(l: Listener) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  snapshot: () => fromUploads,
  /** Tests. */
  clear() {
    fromUploads = new Map()
    for (const l of listeners) l()
  },
}

/** Keeps only a well-formed check (the service may be older or newer than this page). */
export function readCheck(raw: unknown): AttachCheck | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as { status?: unknown; notes?: unknown }
  if (o.status !== 'ok' && o.status !== 'warn' && o.status !== 'mismatch' && o.status !== 'unread') return undefined
  const notes = Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim()) : []
  return { status: o.status, notes }
}

/**
 * The check of the file attached to `item` now: the listed one when it is about that same file, else
 * the one its upload answered with. A file with no stored copy (static mode, an image) has none.
 */
export function checkFor(
  item: Pick<PackItem, 'key' | 'upload'>,
  listed: Readonly<Record<string, PackCheck>> | null,
  uploaded: ReadonlyMap<string, AttachCheck>,
): AttachCheck | undefined {
  const id = item.upload?.documentId
  if (!id) return undefined
  const l = listed?.[item.key]
  if (l && l.documentId === id) return l
  return uploaded.get(id)
}

/** GET /pack/checks as this page reads it: well-formed entries only, by pack item key. */
export function readPackChecks(raw: unknown): Record<string, PackCheck> {
  const out: Record<string, PackCheck> = {}
  const checks = raw && typeof raw === 'object' ? (raw as { checks?: unknown }).checks : undefined
  if (!checks || typeof checks !== 'object') return out
  for (const [k, v] of Object.entries(checks as Record<string, unknown>)) {
    const c = readCheck(v)
    const o = v as { documentId?: unknown; filename?: unknown }
    if (c && typeof o.documentId === 'string') out[k] = { ...c, documentId: o.documentId, filename: typeof o.filename === 'string' ? o.filename : '' }
  }
  return out
}

/** A 404 from GET /pack/checks: this service predates it (the page is reloaded once it is deployed). */
let noRoute = false

export interface ChecksApi {
  of: (item: Pick<PackItem, 'key' | 'upload'>) => AttachCheck | undefined
}

export const NO_CHECKS: ChecksApi = { of: () => undefined }

/**
 * Live: the checks of every attached file, read again whenever `version` changes (anything that
 * changes when the tender's attached files change, as for the vault suggestions).
 */
export function usePackChecks(slug: string, enabled: boolean, version: string): ChecksApi {
  const [listed, setListed] = useState<Record<string, PackCheck> | null>(null)
  const uploaded = useSyncExternalStore(uploadChecks.subscribe, uploadChecks.snapshot, uploadChecks.snapshot)
  useEffect(() => {
    if (!enabled || noRoute) return
    const ac = new AbortController()
    fetchPackChecks(slug, { signal: ac.signal }).then(
      (res) => setListed(readPackChecks(res)),
      // an older service has no such route: nothing to show, nothing to say, and not asked again
      (e: unknown) => {
        // FastAPI's own "Not Found" is a missing route; an unknown tender says so in its own words
        if (e instanceof HiveApiError && e.status === 404 && e.message === 'Not Found') noRoute = true
        if (!ac.signal.aborted) setListed(null)
      },
    )
    return () => ac.abort()
  }, [slug, enabled, version])
  return useMemo(() => (enabled ? { of: (item) => checkFor(item, listed, uploaded) } : NO_CHECKS), [enabled, listed, uploaded])
}

// ── What the page shows (drawn by CheckLine.tsx) ───────────────────────────

const MISMATCH_DEFAULT = 'This looks like a different document.'
const UNREAD_LEAD = 'HIVE could not read this file, so it could not check it.'
const WARN_DEFAULT = 'Worth a second look before you submit.'

/** The sentences to show for a check, in order (the service's own notes, with a lead where they say nothing). */
export function checkSentences(c: AttachCheck): string[] {
  if (c.status === 'ok') return []
  if (c.status === 'mismatch') return c.notes.length ? c.notes : [MISMATCH_DEFAULT]
  if (c.status === 'unread') return [UNREAD_LEAD, ...c.notes.filter((n) => n !== UNREAD_LEAD)]
  return c.notes.length ? c.notes : [WARN_DEFAULT]
}

/** A short title for the list row's mark. */
export function checkTitle(c: AttachCheck): string {
  if (c.status === 'ok') return 'Looks right'
  return checkSentences(c).join(' ')
}
