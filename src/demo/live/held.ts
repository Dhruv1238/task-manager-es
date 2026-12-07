import { useCallback, useEffect, useMemo, useState } from 'react'
import { HiveApiError, attachHeldDocument, detachHeldDocument, fetchPackMissing } from '../api/client'
import type { HeldSuggestion, MissingItem, PackMissing } from '../api/types'
import { useData } from '../data/useData'
import { fmtDate } from '../lib/format'

/**
 * Documents the pack still has to insert that the company already holds (live mode).
 *
 * The service lists every "To be inserted" page with the vault files that are the same kind of
 * document. Nothing is inserted by itself: one click ties a file to the document exactly as an
 * upload for it would, and another click takes it out again.
 */

/** "Document Vault · 6 pages · valid till 30 Jun 2027": where a suggested file comes from. */
export function heldLine(s: Pick<HeldSuggestion, 'sourceLabel' | 'pages' | 'validTill'>): string {
  const parts = [s.sourceLabel]
  if (s.pages > 0) parts.push(`${s.pages} ${s.pages === 1 ? 'page' : 'pages'}`)
  if (s.validTill) parts.push(`valid till ${fmtDate(s.validTill)}`)
  return parts.join(' · ')
}

/** "3 of these are in the vault already": the line over the list, or '' when there is nothing to say. */
export function heldSummary(data: Pick<PackMissing, 'suggested'> | null): string {
  const n = data?.suggested ?? 0
  if (n <= 0) return ''
  return n === 1 ? '1 of these is in the vault already' : `${n} of these are in the vault already`
}

const errText = (e: unknown) => (e instanceof HiveApiError ? e.message : 'HIVE could not be reached')

export interface HeldApi {
  /** What the service found for each document still to insert, by document key. */
  byKey: ReadonlyMap<string, MissingItem>
  /** The documents a vault file was inserted into (what "Take it out" undoes), by document key. */
  inserted: ReadonlyMap<string, { documentId: string; filename: string }>
  /** How many documents have at least one file to suggest. */
  suggested: number
  /** The document being changed right now, if any. */
  busy: string | null
  /** Why the last insert or undo did not happen, by document key. */
  errors: Readonly<Record<string, string>>
  insert: (key: string, s: HeldSuggestion) => Promise<boolean>
  undo: (key: string) => Promise<boolean>
}

const NOTHING: HeldApi = {
  byKey: new Map(),
  inserted: new Map(),
  suggested: 0,
  busy: null,
  errors: {},
  insert: () => Promise.resolve(false),
  undo: () => Promise.resolve(false),
}

/**
 * `version` is anything that changes when the tender's attached files change (the list is read
 * again then). `onChanged` runs after a file was inserted or taken out: the caller makes the bid
 * pack file again when one exists. A service without this route simply suggests nothing.
 */
export function useHeld(slug: string, enabled: boolean, version: string, onChanged?: () => void): HeldApi {
  const { patchExtras } = useData()
  const [data, setData] = useState<PackMissing | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!enabled) return
    const ac = new AbortController()
    fetchPackMissing(slug, { signal: ac.signal }).then(
      (res) => setData(res),
      () => {
        if (!ac.signal.aborted) setData(null)
      },
    )
    return () => ac.abort()
  }, [slug, enabled, version])

  const apply = useCallback(
    (res: PackMissing) => {
      setData(res)
      // the page's own copy of the tender's stored files, so the row, the preview and the checklist follow
      patchExtras(slug, (x) => ({ ...x, pack: { order: x.pack?.order ?? [], approved: x.pack?.approved ?? [], uploads: res.uploads } }))
      onChanged?.()
    },
    [slug, patchExtras, onChanged],
  )

  const change = useCallback(
    async (key: string, call: () => Promise<PackMissing>) => {
      setBusy(key)
      setErrors((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      try {
        apply(await call())
        return true
      } catch (e) {
        setErrors((prev) => ({ ...prev, [key]: errText(e) }))
        return false
      } finally {
        setBusy(null)
      }
    },
    [apply],
  )

  const insert = useCallback((key: string, s: HeldSuggestion) => change(key, () => attachHeldDocument(slug, key, s.documentId)), [change, slug])
  const undo = useCallback((key: string) => change(key, () => detachHeldDocument(slug, key)), [change, slug])

  return useMemo(() => {
    if (!enabled || !data) return NOTHING
    return {
      byKey: new Map(data.items.map((i) => [i.key, i])),
      inserted: new Map(data.inserted.map((i) => [i.key, { documentId: i.documentId, filename: i.filename }])),
      suggested: data.suggested,
      busy,
      errors,
      insert,
      undo,
    }
  }, [enabled, data, busy, errors, insert, undo])
}
