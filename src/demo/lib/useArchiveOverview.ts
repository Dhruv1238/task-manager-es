import { useEffect, useState } from 'react'
import { fetchArchiveFacets, fetchArchiveStatus } from '../api/client'
import type { ArchiveCounts } from '../api/types'
import { normalizeArchiveStatus, normalizeFacets, outageFromStatus } from './archive'

/** The facet id of the work-order document type. */
const WORK_ORDER_ROLE = 'work-order'

/**
 * What the vault holds, in numbers: read from the archive's status and facets
 * (read-only GETs). `loading` until the status answers; `unavailable` when the
 * archive is off or cannot be reached, so callers fall back to the seeded figures.
 * `workOrders` is the count of work-order files, or null while the facets load
 * (`workOrdersLoading`) or when the service does not list that type.
 */
export type ArchiveOverview =
  | { state: 'idle' | 'loading' | 'unavailable' }
  | { state: 'ready'; counts: ArchiveCounts; workOrders: number | null; workOrdersLoading: boolean }

type Loaded = { counts: ArchiveCounts | null; workOrders: number | null; failed: boolean; facetsDone: boolean }

export function useArchiveOverview(enabled: boolean): ArchiveOverview {
  const [res, setRes] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!enabled) return
    let current = true
    fetchArchiveStatus().then(
      (raw) => {
        if (!current) return
        const status = normalizeArchiveStatus(raw)
        if (outageFromStatus(status) || !status.counts) {
          setRes({ counts: null, workOrders: null, failed: true, facetsDone: true })
          return
        }
        setRes({ counts: status.counts, workOrders: null, failed: false, facetsDone: false })
        fetchArchiveFacets().then(
          (f) => {
            if (!current) return
            const role = normalizeFacets(f).roles.find((r) => r.id === WORK_ORDER_ROLE)
            setRes((prev) => (prev ? { ...prev, workOrders: role ? role.files : null, facetsDone: true } : prev))
          },
          () => {
            if (current) setRes((prev) => (prev ? { ...prev, facetsDone: true } : prev))
          },
        )
      },
      () => {
        if (current) setRes({ counts: null, workOrders: null, failed: true, facetsDone: true })
      },
    )
    return () => {
      current = false
    }
  }, [enabled])
  if (!enabled) return { state: 'idle' }
  if (!res) return { state: 'loading' }
  if (res.failed || !res.counts) return { state: 'unavailable' }
  return { state: 'ready', counts: res.counts, workOrders: res.workOrders, workOrdersLoading: !res.facetsDone }
}
