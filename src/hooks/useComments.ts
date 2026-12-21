import { useCallback, useEffect, useState } from 'react'
import { Timestamp, onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Comment } from '../types/models'
import { listBackendWorkItemComments } from '../lib/backendApi'

export function useComments(taskId: string | undefined, enabled = true) {
  const [comments, setComments] = useState<Comment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  useEffect(() => {
    if (!taskId || !enabled) {
      setComments([])
      setError(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      listBackendWorkItemComments(token, taskId).then((rows) => {
        if (cancelled) return
        setComments(rows.flatMap((row) => {
          const id = row.id ?? row.commentId
          const date = row.createdAt ?? row.createdDate
          if (!id || (typeof date !== 'string' && typeof date !== 'number')) return []
          return [{
            id,
            taskId,
            authorId: row.authorUserId ?? row.authorId ?? '',
            authorName: row.authorName ?? row.author?.displayName ?? '',
            content: row.body ?? (typeof row.content === 'string' ? row.content : ''),
            attachments: [],
            createdAt: Timestamp.fromDate(new Date(date)),
          }]
        }))
      }).catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'Could not load comments.')
      }).finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    const q = query(
      tenantCol('tasks', taskId, 'comments'),
      orderBy('createdAt', 'asc'),
    )
    return onSnapshot(
      q,
      (snap) => {
        setComments(snap.docs.map((d) => ({ ...(d.data() as Comment), id: d.id })))
        setLoading(false)
      },
      () => setLoading(false),
    )
  }, [taskId, refreshKey, enabled])

  return { comments, loading, error, refresh }
}
