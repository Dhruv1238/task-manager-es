import { useEffect, useState } from 'react'
import {  onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Project } from '../types/models'
import { listBackendProjects, mapBackendProject } from '../lib/backendApi'

export function useAllProjects() {
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('es_access_token')) || __IS_SANDBOX__)
  const [error, setError] = useState<string | null>(() => !localStorage.getItem('es_access_token') && !__IS_SANDBOX__ ? 'Backend session required to load projects.' : null)

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      listBackendProjects(token, { limit: 200 }).then(async ({ projects: first, nextCursor: next }) => {
        const rows = [...first]
        let cursor = next
        while (cursor && !cancelled) {
          const page = await listBackendProjects(token, { cursor, limit: 200 })
          rows.push(...page.projects)
          cursor = page.nextCursor
        }
        if (!cancelled) { setProjects(rows.map(mapBackendProject)); setError(null) }
      }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load projects.') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    if (!__IS_SANDBOX__) {
      return
    }
    const q = query(tenantCol('projects'), orderBy('createdAt', 'desc'))
    return onSnapshot(
      q,
      (snap) => {
        setProjects(snap.docs.map((d) => ({ ...(d.data() as Project), id: d.id })))
        setLoading(false)
      },
      () => setLoading(false),
    )
  }, [])

  return { projects, loading, error }
}
