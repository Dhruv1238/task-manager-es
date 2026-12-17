import { useCallback, useEffect, useState } from 'react'
import { Timestamp, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { TimeEntry } from '../types/models'
import { listBackendWorkItemTime } from '../lib/backendApi'

// A single task accumulates a handful of entries, not a feed. The cap is a
// runaway guard, not pagination.
const FETCH_LIMIT = 100

/**
 * Live reader for one task's time log (features.timeTracking).
 *
 * Subscribes rather than fetching once because this hook backs a section that
 * also *writes*: a just-logged entry, an edit and a delete all have to appear
 * without refetch plumbing. Cost is one listener per open task detail — the
 * same class as the comments listener the page already holds.
 *
 * The feature gate lives at the call site: TaskDetailContent only renders the
 * section (and so only mounts this hook) when the flag is on or the task
 * already has logged time, so a tenant with the flag off pays zero reads.
 *
 * Needs the composite index timeEntries(taskId ASC, createdAt DESC); until it
 * is deployed the query throws failed-precondition (surfaced as `error`).
 */
export function useTaskTimeEntries(taskId: string | undefined) {
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!taskId) {
      setEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      listBackendWorkItemTime(token, taskId).then((rows) => {
        if (cancelled) return
        setEntries(rows.flatMap((row) => {
          const id = row.id ?? row.entryId
          const startedAt = row.startedAt ?? row.createdAt
          if (!id || (typeof startedAt !== 'string' && typeof startedAt !== 'number')) return []
          const createdAt = typeof row.createdAt === 'string' || typeof row.createdAt === 'number' ? row.createdAt : startedAt
          return [{
            id,
            taskId,
            uid: row.userId ?? row.principalId ?? '',
            userName: row.userName ?? row.principalName ?? '',
            taskTitle: row.taskTitle ?? '',
            projectId: row.projectId ?? '',
            projectTitle: row.projectTitle ?? '',
            teamId: row.teamId ?? '',
            minutes: typeof row.minutes === 'number' ? row.minutes : 0,
            dateKey: String(startedAt).slice(0, 10),
            createdAt: Timestamp.fromDate(new Date(createdAt)),
            note: row.note ?? '',
          }]
        }))
      }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load time entries') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    const q = query(
      tenantCol('timeEntries'),
      where('taskId', '==', taskId),
      orderBy('createdAt', 'desc'),
      limit(FETCH_LIMIT),
    )
    return onSnapshot(
      q,
      (snap) => {
        setEntries(snap.docs.map((d) => ({ ...(d.data() as Omit<TimeEntry, 'id'>), id: d.id })))
        setLoading(false)
      },
      (e) => {
        setError(e instanceof Error ? e.message : 'Failed to load time entries')
        setLoading(false)
      },
    )
  }, [taskId, refreshKey])

  return { entries, loading, error, refresh }
}
