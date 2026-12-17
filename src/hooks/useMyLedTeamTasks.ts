import { useEffect, useState } from 'react'
import {
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Task } from '../types/models'
import { useAllTeams } from './useAllTeams'
import { listBackendProjects, listBackendWorkItems, mapBackendWorkItems } from '../lib/backendApi'
import type { BackendApiRecord } from '../lib/backendApi'

// Team-level tasks (parentTaskId === null) for every team where this user is the lead.
// Used on /me to surface team-owned work to the accountable person.
// Firestore will prompt for a composite index on (teamId, parentTaskId).
export function useMyLedTeamTasks(uid: string | undefined) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { teams } = useAllTeams()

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
      const ledTeamIds = new Set(teams.filter((team) => team.leadId === uid).map((team) => team.id))
      if (ledTeamIds.size === 0) { setTasks([]); setLoading(false); return }
      ;(async () => {
        const projects: Awaited<ReturnType<typeof listBackendProjects>>['projects'] = []
        let page = await listBackendProjects(token, { limit: 200 })
        projects.push(...page.projects)
        while (page.nextCursor && !cancelled) {
          page = await listBackendProjects(token, { cursor: page.nextCursor, limit: 200 })
          projects.push(...page.projects)
        }
        const projectRows = await Promise.all(projects.map(async (project) => {
          const projectId = project.id ?? project.spaceId
          if (!projectId) return []
          const rows: BackendApiRecord[] = []
          let workPage = await listBackendWorkItems(token, { spaceId: projectId, limit: '200' })
          rows.push(...workPage.items)
          while (workPage.hasMore && workPage.nextCursor && !cancelled) {
            workPage = await listBackendWorkItems(token, { spaceId: projectId, cursor: workPage.nextCursor, limit: '200' })
            rows.push(...workPage.items)
          }
          return rows.filter((item) => typeof item.teamId === 'string' && ledTeamIds.has(item.teamId) && !item.parentId)
        }))
        const mapped = await mapBackendWorkItems(token, projectRows.flat())
        if (!cancelled) { setTasks(mapped); setError(null) }
      })().catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load team tasks.') })
        .finally(() => { if (!cancelled) setLoading(false) })
      return () => { cancelled = true }
    }
    let taskUnsub: Unsubscribe | null = null

    const teamsUnsub = onSnapshot(
      query(tenantCol('teams'), where('leadId', '==', uid)),
      (teamsSnap) => {
        const ledIds = teamsSnap.docs.map((d) => d.id)

        if (taskUnsub) {
          taskUnsub()
          taskUnsub = null
        }

        if (ledIds.length === 0) {
          setTasks([])
          setLoading(false)
          return
        }

        taskUnsub = onSnapshot(
          query(
            tenantCol('tasks'),
            where('teamId', 'in', ledIds.slice(0, 30)),
            where('parentTaskId', '==', null),
          ),
          (snap) => {
            setTasks(snap.docs.map((d) => ({ ...(d.data() as Task), id: d.id })))
            setLoading(false)
          },
          (err) => {
            setError(err.message)
            setLoading(false)
          },
        )
      },
      (err) => {
        setError(err.message)
        setLoading(false)
      },
    )

    return () => {
      if (taskUnsub) taskUnsub()
      teamsUnsub()
    }
  }, [uid, teams])

  return { tasks, loading, error }
}
