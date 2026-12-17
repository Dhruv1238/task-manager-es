import { useEffect, useState, useSyncExternalStore } from 'react'
import {  onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Team } from '../types/models'
import { listBackendGroups, type BackendMappedTeam } from '../lib/backendApi'

interface BackendTeamsSnapshot {
  teams: BackendMappedTeam[]
  loading: boolean
  error: string | null
}

const backendListeners = new Set<() => void>()
let backendSnapshot: BackendTeamsSnapshot = { teams: [], loading: true, error: null }
let backendRequest: Promise<void> | null = null
let backendRequestToken: string | null = null
let backendToken: string | null = null
let backendInitialized = false
let refreshAfterRequest = false
let refreshTimer: ReturnType<typeof setTimeout> | null = null

function publishBackendTeams(snapshot: BackendTeamsSnapshot): void {
  backendSnapshot = snapshot
  for (const listener of backendListeners) listener()
}

function subscribeBackendTeams(listener: () => void): () => void {
  backendListeners.add(listener)
  return () => backendListeners.delete(listener)
}

function loadBackendTeams(token: string, force = false): Promise<void> {
  if (token !== backendToken) {
    backendToken = token
    backendInitialized = false
    publishBackendTeams({ teams: [], loading: true, error: null })
  }
  if (backendRequest) {
    if (force || backendRequestToken !== token) refreshAfterRequest = true
    return backendRequest
  }
  if (backendInitialized && !force) return Promise.resolve()

  backendInitialized = true
  publishBackendTeams({ ...backendSnapshot, loading: true, error: null })
  const pending = listBackendGroups(token)
    .then((teams) => { if (backendToken === token) publishBackendTeams({ teams, loading: false, error: null }) })
    .catch((reason: unknown) => { if (backendToken === token) publishBackendTeams({
      ...backendSnapshot,
      loading: false,
      error: reason instanceof Error ? reason.message : 'Could not load teams.',
    }) })
    .finally(() => {
      if (backendRequest === pending) {
        backendRequest = null
        backendRequestToken = null
      }
      if (refreshAfterRequest) {
        refreshAfterRequest = false
        backendInitialized = false
        scheduleBackendTeamRefresh()
      }
    })
  backendRequest = pending
  backendRequestToken = token
  return pending
}

function scheduleBackendTeamRefresh(): void {
  if (backendRequest) {
    refreshAfterRequest = true
    return
  }
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    const token = localStorage.getItem('es_access_token')
    if (token) void loadBackendTeams(token, true)
  }, 100)
}

if (typeof window !== 'undefined') {
  window.addEventListener('backend-teams-changed', scheduleBackendTeamRefresh)
}

export function useAllTeams() {
  const token = localStorage.getItem('es_access_token')
  const backendTeams = useSyncExternalStore(subscribeBackendTeams, () => backendSnapshot, () => backendSnapshot)
  const [teams, setTeams] = useState<Team[]>([])
  const [loading, setLoading] = useState(() => !token && __IS_SANDBOX__)
  const error = token ? backendTeams.error : __IS_SANDBOX__ ? null : 'Backend session required to load teams.'

  useEffect(() => {
    if (token) {
      void loadBackendTeams(token)
      return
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
  }, [token])

  return token ? backendTeams : { teams, loading, error }
}
