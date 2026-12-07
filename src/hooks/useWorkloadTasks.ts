import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { workloadStore, type PersonRequest, type WorkloadSnapshot } from '../lib/workloadStore'

/**
 * Workload Compare's read hook: subscribes to the module-level store and asks
 * it to fetch whoever in `requests` is missing or stale. No state of its own,
 * so nothing here mirrors props into state inside an effect.
 *
 * `viewerUid` resets the cache when someone else signs in (or a sandbox
 * persona switches) so one viewer never sees another's cached results.
 */
export function useWorkloadTasks(
  requests: PersonRequest[],
  viewerUid: string | null,
): WorkloadSnapshot & { refresh: () => void } {
  const snap = useSyncExternalStore(workloadStore.subscribe, workloadStore.getSnapshot)

  // Stable primitive key so a re-render with an equal selection is a no-op.
  const key = useMemo(
    () => requests.map((r) => `${r.uid}:${[...r.ledTeamIds].sort().join('+')}`).join(','),
    [requests],
  )
  // Re-derived from the key alone, so the effects below depend on primitives.
  const stableRequests = useMemo<PersonRequest[]>(
    () =>
      key
        ? key.split(',').map((part) => {
            const [uid, led] = part.split(':')
            return { uid, ledTeamIds: led ? led.split('+') : [] }
          })
        : [],
    [key],
  )

  useEffect(() => {
    workloadStore.setViewer(viewerUid)
  }, [viewerUid])

  useEffect(() => {
    workloadStore.ensure(stableRequests)
  }, [stableRequests, viewerUid])

  // Coming back to the tab after a while: refetch only what has gone stale.
  useEffect(() => {
    const onFocus = () => workloadStore.ensure(stableRequests)
    const onVisible = () => {
      if (document.visibilityState === 'visible') onFocus()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [stableRequests])

  // Stop following an opened task once the page goes away.
  useEffect(() => () => workloadStore.unwatchTask(), [])

  const refresh = useCallback(() => workloadStore.refresh(stableRequests), [stableRequests])

  return { ...snap, refresh }
}
