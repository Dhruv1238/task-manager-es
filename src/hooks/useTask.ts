import { useCallback, useEffect, useState } from 'react'
import {  onSnapshot } from 'firebase/firestore'
import { tenantDoc } from '../lib/firestore'
import type { Task } from '../types/models'
import { getBackendWorkItem, getEffectiveAccess, mapBackendWorkItems } from '../lib/backendApi'
import { useAuth } from '../contexts/AuthContext'
import { hasBackendCapability, hasBackendItemPermission } from '../lib/backendPermissions'

export function useTask(taskId: string | undefined) {
  const { backendAccess } = useAuth()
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
      if (!hasBackendCapability(backendAccess, 'item_view')) {
        setTask(null)
        setLoading(false)
        return () => { cancelled = true }
      }
      getEffectiveAccess(token, taskId).then(async (access) => {
        if (!hasBackendItemPermission(access, 'item_view')) {
          if (!cancelled) { setTask(null); setLoading(false) }
          return null
        }
        return getBackendWorkItem(token, taskId)
      }).then(async (item) => {
        if (!item) return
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
  }, [taskId, refreshKey, backendAccess])

  return { task, loading, refresh }
}
