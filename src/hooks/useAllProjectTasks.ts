import { useCallback, useEffect, useState } from 'react'
import {  onSnapshot, query, where } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Task } from '../types/models'
import { listBackendWorkItems, mapBackendWorkItems } from '../lib/backendApi'

// Live subscription to every task on a given project, including subtasks.
// Used by the project-level board view.
export function useAllProjectTasks(projectId: string | undefined) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!projectId) {
      setTasks([])
      setLoading(false)
      return
    }
    setLoading(true)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      listBackendWorkItems(token, { spaceId: projectId }).then(async ({ items, nextCursor, hasMore }) => {
        let allItems = items
        let cursor = nextCursor
        let more = hasMore
        while (more && cursor && !cancelled) {
          const page = await listBackendWorkItems(token, { spaceId: projectId, cursor })
          allItems = [...allItems, ...page.items]
          cursor = page.nextCursor
          more = page.hasMore
        }
        if (cancelled) return
        setTasks(await mapBackendWorkItems(token, allItems, projectId))
        setError(null)
      }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load tasks') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    if (!__IS_SANDBOX__) {
      setTasks([])
      setError('Backend session required to load project tasks.')
      setLoading(false)
      return
    }
    const q = query(tenantCol('tasks'), where('projectId', '==', projectId))
    return onSnapshot(
      q,
      (snap) => {
        setTasks(snap.docs.map((d) => ({ ...(d.data() as Task), id: d.id })))
        setLoading(false)
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )
  }, [projectId, refreshKey])

  return { tasks, loading, error, refresh }
}
