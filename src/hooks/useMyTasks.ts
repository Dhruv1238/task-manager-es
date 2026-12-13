import { useEffect, useState } from 'react'
import {
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Task } from '../types/models'
import { listBackendWorkItems, mapBackendWorkItems } from '../lib/backendApi'

// Firestore will prompt (once) for a composite index on: assigneeId, updatedAt.
export function useMyTasks(uid: string | undefined) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!uid) {
      setTasks([])
      setLoading(false)
      return
    }
    setLoading(true)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      listBackendWorkItems(token, { assigneeId: uid, limit: '200' }).then(async (first) => {
        const rows = [...first.items]
        let cursor = first.nextCursor
        let more = first.hasMore
        while (more && cursor && !cancelled) {
          const page = await listBackendWorkItems(token, { assigneeId: uid, cursor, limit: '200' })
          rows.push(...page.items)
          cursor = page.nextCursor
          more = page.hasMore
        }
        if (!cancelled) { setTasks(await mapBackendWorkItems(token, rows)); setError(null) }
      }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load your tasks.') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    const q = query(
      tenantCol('tasks'),
      where('assigneeId', '==', uid),
      orderBy('updatedAt', 'desc'),
    )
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
  }, [uid])

  return { tasks, loading, error }
}
