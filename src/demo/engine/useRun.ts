import { useMemo } from 'react'
import { LIVE } from '../api/config'
import { useData } from '../data/useData'
import type { TenderBundle } from '../data/types'
import { buildRunScript } from './runScript'
import type { RunState } from './runState'
import { useAiRun } from './useAiRun'
import { useLiveRun } from './useLiveRun'

export interface RunTarget {
  /** Feed id / service slug. */
  id: string
  /** Static mode always has one; live mode only once the service has a report + assessment. */
  bundle?: TenderBundle
}

export interface RunOptions {
  speed: number
  completed: boolean
  /** The run finished successfully (live mode: after the tender's bundle has been re-fetched). */
  onDone?: () => void
  /** Live mode: the run to attach to or replay (the tender's latest run). Ignored in static mode. */
  runId?: string | null
  /** Live mode: the kind of `runId` ('tender', 'reassess', 'seed'). */
  runKind?: string | null
  /** Live mode: the run failed or the stream was lost. */
  onFailed?: () => void
}

export interface RunHandle {
  state: RunState
  start: () => void
  /** Scripted: drains the rest of the run. Live: no-op (see `canSkip`). */
  skip: () => void
  total: number
  canSkip: boolean
  /** Live mode: why the run failed. Always null for the scripted run. */
  error: string | null
  /** Live mode: the POST that starts a run is in flight. */
  starting: boolean
  /** Live mode: re-assess with the team's answers (POST /reassess), then follow that run. Undefined in static mode. */
  reassess?: () => void
  /** Live mode: the kind of the run being shown ('tender', 'reassess', …). Always null for the scripted run. */
  kind: string | null
}

/** Static mode: the narrated script built from the bundle, played on the virtual clock. */
function useScriptedRunAdapter(target: RunTarget, opts: RunOptions): RunHandle {
  const { company } = useData()
  const { bundle } = target
  const script = useMemo(() => (bundle ? buildRunScript(bundle, company) : []), [bundle, company])
  const run = useAiRun(script, { speed: opts.speed, completed: opts.completed, onDone: opts.onDone })
  return { ...run, canSkip: true, error: null, starting: false, kind: null }
}

/** Live mode: the service's real pipeline run, replayed from events.json or followed over SSE. */
function useLiveRunAdapter(target: RunTarget, opts: RunOptions): RunHandle {
  const { refreshTender } = useData()
  const { onDone, onFailed } = opts
  const run = useLiveRun({
    slug: target.id,
    runId: opts.runId ?? null,
    completed: opts.completed,
    runKind: opts.runKind ?? null,
    onStarted: () => void refreshTender(target.id),
    onFinished: (ok) => {
      // Pull the fresh report/assessment (or the failed status) before handing over to the reveal.
      void refreshTender(target.id).finally(() => (ok ? onDone?.() : onFailed?.()))
    },
  })
  return { ...run, canSkip: false }
}

/** Picked once at module load from VITE_HIVE_AI_URL, so hook order never changes between renders. */
export const useRun: (target: RunTarget, opts: RunOptions) => RunHandle = LIVE ? useLiveRunAdapter : useScriptedRunAdapter
