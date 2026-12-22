import { useEffect, useState } from 'react'
import {  onSnapshot } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Task } from '../types/models'
import { listBackendWorkItems, mapBackendWorkItems } from '../lib/backendApi'
import type { BackendApiRecord } from '../lib/backendApi'

// Live subscription to every task in Firestore. Used only by the admin dashboard
// (Flow 9 / §10.4) where org-wide aggregation is required. Don't use elsewhere —
// scoped hooks keep reads bounded everywhere else.
export function useAllTasks() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      async function load() {
        setLoading(true)
        setError(null)
        try {
          const rows: BackendApiRecord[] = []
          let cursor: string | undefined
          do {
            const page = await listBackendWorkItems(token!, { limit: '200', cursor })
            rows.push(...page.items)
            cursor = page.hasMore ? page.nextCursor ?? undefined : undefined
          } while (cursor && !cancelled)
          if (cancelled) return
          setTasks(await mapBackendWorkItems(token!, rows))
        } catch (reason) {
          if (!cancelled) {
            setTasks([])
            setError(reason instanceof Error ? reason.message : 'Could not load tasks.')
          }
        } finally {
          if (!cancelled) setLoading(false)
        }
      }
      void load()
      return () => { cancelled = true }
    }
    if (!__IS_SANDBOX__) {
      let cancelled = false
      queueMicrotask(() => {
        if (cancelled) return
        setTasks([])
        setError('Backend session required to load tasks.')
        setLoading(false)
      })
      return () => { cancelled = true }
    }
    setLoading(true)
    return onSnapshot(
      tenantCol('tasks'),
      (snap) => {
        setTasks(snap.docs.map((d) => ({ ...(d.data() as Task), id: d.id })))
        setLoading(false)
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )
  }, [])

  return { tasks, loading, error }
}
