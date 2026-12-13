import { useEffect, useState } from 'react'
import {  onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Team } from '../types/models'
import { listBackendGroups } from '../lib/backendApi'

export function useAllTeams() {
  const [teams, setTeams] = useState<Team[]>([])
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('es_access_token')) || __IS_SANDBOX__)
  const [error, setError] = useState<string | null>(() => !localStorage.getItem('es_access_token') && !__IS_SANDBOX__ ? 'Backend session required to load teams.' : null)

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (token) {
      let cancelled = false
      const load = () => listBackendGroups(token).then((groups) => {
        if (cancelled) return
        setTeams(groups)
        setError(null)
        setLoading(false)
      }).catch((reason) => { if (!cancelled) { setError(reason instanceof Error ? reason.message : 'Could not load teams.'); setLoading(false) } })
      void load()
      const refresh = () => { setLoading(true); void load() }
      window.addEventListener('backend-teams-changed', refresh)
      return () => { cancelled = true; window.removeEventListener('backend-teams-changed', refresh) }
    }
    if (!__IS_SANDBOX__) {
      return
    }
    const q = query(tenantCol('teams'), orderBy('name'))
    return onSnapshot(
      q,
      (snap) => {
        setTeams(snap.docs.map((d) => ({ ...(d.data() as Team), id: d.id })))
        setLoading(false)
      },
      () => setLoading(false),
    )
  }, [])

  return { teams, loading, error }
}
