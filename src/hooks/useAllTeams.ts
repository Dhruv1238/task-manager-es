import { useEffect, useState, useSyncExternalStore } from 'react'
import {  onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { Team } from '../types/models'
import { listBackendTeams, type BackendMappedTeam } from '../lib/backendApi'
import { useAuth } from '../contexts/AuthContext'
import { hasBackendCapability } from '../lib/backendPermissions'

interface BackendTeamsSnapshot {
  teams: BackendMappedTeam[]
  loading: boolean
  error: string | null
}

const EMPTY_TEAMS: Team[] = []

export function teamsVisibleToBackendViewer(canReadBackendTeams: boolean, teams: Team[]): Team[] {
  return canReadBackendTeams ? teams : EMPTY_TEAMS
}

const backendListeners = new Set<() => void>()
let backendSnapshot: BackendTeamsSnapshot = { teams: [], loading: true, error: null }
let backendRequest: Promise<void> | null = null
let backendRequestToken: string | null = null
let backendToken: string | null = null
let backendInitialized = false
let backendIncludesPrincipalIds = false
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

function loadBackendTeams(token: string, includePrincipalIds = false, force = false): Promise<void> {
  if (token !== backendToken) {
    backendToken = token
    backendInitialized = false
    backendIncludesPrincipalIds = false
    publishBackendTeams({ teams: [], loading: true, error: null })
  }
  if (backendRequest) {
    if (force || backendRequestToken !== token || (includePrincipalIds && !backendIncludesPrincipalIds)) refreshAfterRequest = true
    if (includePrincipalIds) backendIncludesPrincipalIds = true
    return backendRequest
  }
  if (backendInitialized && (!includePrincipalIds || backendIncludesPrincipalIds) && !force) return Promise.resolve()

  backendInitialized = true
  backendIncludesPrincipalIds = includePrincipalIds
  publishBackendTeams({ ...backendSnapshot, loading: true, error: null })
  const pending = listBackendTeams(token, { includePrincipalIds })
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
        if (token) void loadBackendTeams(token, backendIncludesPrincipalIds, true)
  }, 100)
}

if (typeof window !== 'undefined') {
  window.addEventListener('backend-teams-changed', scheduleBackendTeamRefresh)
}

export function useAllTeams(options: { backendOnly?: boolean } = {}) {
  const token = localStorage.getItem('es_access_token')
  const { backendAccess } = useAuth()
  const canManageBackendTeams = hasBackendCapability(backendAccess, 'role_assign')
  const canReadBackendTeams = canManageBackendTeams || hasBackendCapability(backendAccess, 'team_view')
  const backendOnly = options.backendOnly ?? false
  const backendTeams = useSyncExternalStore(subscribeBackendTeams, () => backendSnapshot, () => backendSnapshot)
  const [teams, setTeams] = useState<Team[]>([])
  const [loading, setLoading] = useState(() => !token && __IS_SANDBOX__ && !backendOnly)
  const error = token ? canReadBackendTeams ? backendTeams.error : 'WMS team directory access requires team_view or role_assign.' : backendOnly || !__IS_SANDBOX__ ? 'Backend session required to load teams.' : null

  useEffect(() => {
    if (token) {
      if (canReadBackendTeams) void loadBackendTeams(token, canManageBackendTeams)
      return
    }
    if (backendOnly || !__IS_SANDBOX__) {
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
  }, [token, backendOnly, canReadBackendTeams, canManageBackendTeams])

  if (!token) return { teams, loading, error }
  if (canReadBackendTeams) return backendTeams
  return {
    teams: teamsVisibleToBackendViewer(false, backendTeams.teams),
    loading: false,
    error,
  }
}
