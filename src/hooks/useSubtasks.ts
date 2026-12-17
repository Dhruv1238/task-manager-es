import { useCallback, useEffect, useState } from 'react'
import {  onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Task } from '../types/models'
import { getMappedBackendWorkItemSubtree } from '../lib/backendApi'

// Firestore will prompt (once) for a composite index on: parentTaskId, createdAt.
export function useSubtasks(parentTaskId: string | undefined) {
  const [subtasks, setSubtasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!parentTaskId) {
      setSubtasks([])
      setLoading(false)
      return
    }
    setLoading(true)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      getMappedBackendWorkItemSubtree(token, parentTaskId).then((items) => {
        if (cancelled) return
        setSubtasks(items.filter((item) => item.id !== parentTaskId && item.parentTaskId === parentTaskId))
        setError(null)
      }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load subtasks') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    const q = query(
      tenantCol('tasks'),
      where('parentTaskId', '==', parentTaskId),
      orderBy('createdAt', 'asc'),
    )
    return onSnapshot(
      q,
      (snap) => {
        setSubtasks(snap.docs.map((d) => ({ ...(d.data() as Task), id: d.id })))
        setLoading(false)
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )
  }, [parentTaskId, refreshKey])

  return { subtasks, loading, error, refresh }
}
