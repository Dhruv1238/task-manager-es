import { useCallback, useEffect, useRef, useState } from 'react'
import {  onSnapshot, orderBy, query } from 'firebase/firestore'
import { tenantCol } from '../lib/firestore'
import type { User } from '../types/models'
import { searchBackendProfiles } from '../lib/backendApi'

export function useAllUsers() {
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(() => Boolean(__IS_SANDBOX__ && !localStorage.getItem('es_access_token')))
  const [searchError, setSearchError] = useState<string | null>(null)
  const requestSequence = useRef(0)
  const clearUsers = useCallback(() => {
    requestSequence.current += 1
    setUsers([])
    setSearchError(null)
    setLoading(false)
  }, [])
  const searchUsers = useCallback(async (queryText: string) => {
    const token = localStorage.getItem('es_access_token')
    if (!token) {
      setUsers([])
      setSearchError('Your backend session has expired. Sign in again to search profiles.')
      setLoading(false)
      return
    }
    const requestId = ++requestSequence.current
    const query = queryText.trim()
    setLoading(true)
    setSearchError(null)
    try {
      const profiles = await searchBackendProfiles(token, query)
      if (requestId !== requestSequence.current) return
      setUsers(profiles)
      setSearchError(null)
    } catch (error) {
      if (requestId !== requestSequence.current) return
      setUsers([])
      setSearchError(error instanceof Error ? error.message : 'Could not search profiles')
    } finally { if (requestId === requestSequence.current) setLoading(false) }
  }, [])
  const getUsersByIds = useCallback(async (ids: string[]) => {
    const token = localStorage.getItem('es_access_token')
    if (!token || ids.length === 0) return
    const requestId = ++requestSequence.current
    setLoading(true)
    try {
      const profiles = await searchBackendProfiles(token, '', ids)
      if (requestId !== requestSequence.current) return
      setUsers(profiles)
      setSearchError(null)
    } catch (error) {
      if (requestId === requestSequence.current) setSearchError(error instanceof Error ? error.message : 'Could not resolve profiles')
    }
    finally { if (requestId === requestSequence.current) setLoading(false) }
  }, [])

  useEffect(() => {
    let unsubscribe: (() => void) | undefined
    const initialize = async () => {
      const token = localStorage.getItem('es_access_token')
      if (token) return
      if (!__IS_SANDBOX__) {
        setUsers([])
        setSearchError('Backend session required to load profiles.')
        setLoading(false)
        return
      }
      const q = query(tenantCol('users'), orderBy('displayName'))
      unsubscribe = onSnapshot(
        q,
        (snap) => {
          setUsers(snap.docs.map((d) => d.data() as User))
          setLoading(false)
        },
        () => setLoading(false),
      )
    }
    void initialize()
    return () => unsubscribe?.()
  }, [])

  return { users, loading, searchUsers, getUsersByIds, clearUsers, searchError }
}
