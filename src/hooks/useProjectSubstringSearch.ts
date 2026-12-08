import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Timestamp } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import type { Project } from '../types/models'
import { app } from '../lib/firebase'

interface SearchRequest {
  searchTerm: string
  status?: string
  workflowIds?: string[]
  stageId?: string
  headUid?: string
  cursor?: { titleLower: string; id: string } | null
}

interface SearchResponse {
  projects: Array<{ id: string; data: unknown }>
  nextCursor: { titleLower: string; id: string } | null
  hasMore: boolean
}

interface Options {
  enabled: boolean
  searchTerm: string
  status?: string
  workflowIds: string[]
  stageId?: string
  headUid?: string
}

function revive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(revive)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const stamp = record.__firestoreTimestamp as { seconds?: unknown; nanoseconds?: unknown } | undefined
    if (
      stamp &&
      typeof stamp.seconds === 'number' &&
      typeof stamp.nanoseconds === 'number' &&
      Object.keys(record).length === 1
    ) {
      return new Timestamp(stamp.seconds, stamp.nanoseconds)
    }
    return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, revive(child)]))
  }
  return value
}

export function useProjectSubstringSearch({
  enabled,
  searchTerm,
  status,
  workflowIds,
  stageId,
  headUid,
}: Options) {
  const [items, setItems] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const cursorRef = useRef<SearchResponse['nextCursor']>(null)
  const requestIdRef = useRef(0)
  const workflowKey = workflowIds.join('\u001f')
  const searchCallable = useMemo(
    () => httpsCallable<SearchRequest, SearchResponse>(getFunctions(app, 'us-central1'), 'searchProjects'),
    [],
  )

  const fetchPage = useCallback(
    async (mode: 'reset' | 'append') => {
      const requestId = ++requestIdRef.current
      if (!enabled) {
        if (mode === 'reset') {
          setItems([])
          setHasMore(false)
          setLoading(false)
          setError(null)
        }
        return
      }
      if (mode === 'reset') {
        cursorRef.current = null
        setLoading(true)
      } else {
        setLoadingMore(true)
      }
      try {
        const result = await searchCallable({
          searchTerm,
          ...(status ? { status } : {}),
          ...(workflowKey ? { workflowIds: workflowKey.split('\u001f') } : {}),
          ...(stageId ? { stageId } : {}),
          ...(headUid ? { headUid } : {}),
          cursor: mode === 'append' ? cursorRef.current : null,
        })
        if (requestId !== requestIdRef.current) return
        const next = result.data.projects.map(({ id, data }) => ({ ...(revive(data) as Project), id }))
        setItems((previous) => (mode === 'append' ? [...previous, ...next] : next))
        cursorRef.current = result.data.nextCursor
        setHasMore(result.data.hasMore)
        setError(null)
      } catch (cause) {
        if (requestId !== requestIdRef.current) return
        setError(cause instanceof Error ? cause : new Error(String(cause)))
        setHasMore(false)
      } finally {
        if (requestId === requestIdRef.current) {
          if (mode === 'reset') setLoading(false)
          else setLoadingMore(false)
        }
      }
    },
    [enabled, headUid, searchCallable, searchTerm, stageId, status, workflowKey],
  )

  useEffect(() => {
    // Data fetching is driven by query inputs; state updates happen in the async request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchPage('reset')
  }, [fetchPage])

  const loadMore = useCallback(() => {
    if (!loading && !loadingMore && hasMore) void fetchPage('append')
  }, [fetchPage, hasMore, loading, loadingMore])

  return { items, loading, loadingMore, hasMore, error, loadMore }
}
