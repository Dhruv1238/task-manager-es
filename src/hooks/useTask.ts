import { useCallback, useEffect, useState } from 'react'
import {  onSnapshot } from 'firebase/firestore'
import { tenantDoc } from '../lib/firestore'
import type { Task } from '../types/models'
import { getBackendWorkItem, mapBackendWorkItems } from '../lib/backendApi'

export function useTask(taskId: string | undefined) {
  const [task, setTask] = useState<Task | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!taskId) {
      setTask(null)
      setLoading(false)
      return
    }
    setLoading(true)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      getBackendWorkItem(token, taskId).then(async (item) => {
        if (cancelled) return
        setTask((await mapBackendWorkItems(token, [item]))[0] ?? null)
        setLoading(false)
      }).catch(() => { if (!cancelled) { setTask(null); setLoading(false) } })
      return () => { cancelled = true }
    }
    if (!__IS_SANDBOX__) {
      setTask(null)
      setLoading(false)
      return
    }
    return onSnapshot(
      tenantDoc('tasks', taskId),
      (snap) => {
        setTask(snap.exists() ? ({ ...(snap.data() as Task), id: snap.id }) : null)
        setLoading(false)
      },
      () => setLoading(false),
    )
  }, [taskId, refreshKey])

  return { task, loading, refresh }
}
