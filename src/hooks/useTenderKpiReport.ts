import { useEffect, useRef, useState } from 'react'
import { getBackendTenderKpis, getBackendUsersByIds, type TenderKpiReport } from '../lib/backendApi'
import { hasBackendCapability } from '../lib/backendPermissions'
import { mapTenderKpiRoster } from '../lib/kpi/backendReportMapping'
import { useAuth } from '../contexts/AuthContext'

export function useTenderKpiReport(filters: { projectWorkflowId?: string; includeEscalation?: boolean; onTimeMonth?: string; rosterMonth?: string }) {
  const { projectWorkflowId, includeEscalation, onTimeMonth, rosterMonth } = filters
  const { backendAccess } = useAuth()
  const [report, setReport] = useState<TenderKpiReport | null>(null)
  const [roster, setRoster] = useState<Array<{ userId: string; displayName?: string; email?: string }>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const sequence = useRef(0)
  const canView = hasBackendCapability(backendAccess, 'report_view') || hasBackendCapability(backendAccess, 'app:app_work:report_view')

  useEffect(() => {
    const requestId = ++sequence.current
    const token = localStorage.getItem('es_access_token')
    if (!canView) {
      queueMicrotask(() => {
        if (!isLatestTenderKpiRequest(sequence.current, requestId)) return
        setReport(null); setRoster([]); setLoading(false); setError('You do not have permission to view reports.')
      })
      return () => { sequence.current += 1 }
    }
    if (!token) {
      queueMicrotask(() => {
        if (!isLatestTenderKpiRequest(sequence.current, requestId)) return
        setReport(null); setRoster([]); setLoading(false); setError('A WMS session is required to load reports.')
      })
      return () => { sequence.current += 1 }
    }
    queueMicrotask(() => {
      if (!isLatestTenderKpiRequest(sequence.current, requestId)) return
      setLoading(true); setError(null); setReport(null); setRoster([])
    })
    void getBackendTenderKpis(token, { projectWorkflowId, includeEscalation, onTimeMonth, rosterMonth })
      .then(async (data) => {
        if (!isLatestTenderKpiRequest(sequence.current, requestId)) return
        setReport(data)
        const userIds = data.roster?.userIds ?? []
        if (!userIds.length) { setRoster([]); return }
        setRoster(userIds.map((userId) => ({ userId, displayName: 'Unknown user', email: '' })))
        try {
          const users = await getBackendUsersByIds(token, userIds)
          if (isLatestTenderKpiRequest(sequence.current, requestId)) {
            setRoster(mapTenderKpiRoster(userIds, users))
          }
        } catch (lookupError) {
          if (isLatestTenderKpiRequest(sequence.current, requestId)) setError(lookupError instanceof Error ? lookupError.message : 'Could not resolve roster identities.')
        }
      })
      .catch((requestError: unknown) => {
        if (!isLatestTenderKpiRequest(sequence.current, requestId)) return
        setReport(null); setRoster([])
        const status = typeof requestError === 'object' && requestError !== null && 'status' in requestError ? Number(requestError.status) : undefined
        setError(status === 400 ? 'The selected report filters are invalid.' : status === 403 ? 'You do not have permission to view this report.' : status === 404 ? 'The report or selected workflow is unavailable.' : status === 502 || status === 503 || status === 504 ? 'The report service is temporarily unavailable.' : requestError instanceof Error ? requestError.message : 'Could not load the KPI report.')
      })
      .finally(() => { if (isLatestTenderKpiRequest(sequence.current, requestId)) setLoading(false) })
    return () => { sequence.current += 1 }
  }, [canView, projectWorkflowId, includeEscalation, onTimeMonth, rosterMonth])

  return { report, roster, loading, error, canView }
}

export function isLatestTenderKpiRequest(latestRequestId: number, responseRequestId: number): boolean {
  return latestRequestId === responseRequestId
}
