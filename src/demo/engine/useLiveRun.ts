import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchRunEvents, fetchTenderRuns, HiveApiError, reassess as postReassess, startRun, subscribeRun } from '../api/client'
import { isRunActive, type LiveRunEvent } from '../api/types'
import { RUN_STEP_IDS, type RunStepId } from './runScript'
import { blankRun, reduceEvent, type RunState } from './runState'

/**
 * Live mode's run player: the same RunState contract as useAiRun, fed by the
 * hive-intel service instead of a script.
 *
 * - `completed` → fetch the run's persisted events once (events.json) and apply
 *   them all at once; the state lands finished (or failed).
 * - otherwise, with a `runId` → follow it over SSE, applying events as they arrive.
 * - `start()` → POST /api/tenders/{slug}/run, then follow the new run. A 409
 *   (a run is already active) attaches to that run instead.
 * - `reassess()` → POST /api/tenders/{slug}/reassess (re-assess with the
 *   team's answers, steps match → plan only), then follow it like `start()`.
 * - `skip()` is a no-op: a real run cannot be fast-forwarded. The workspace
 *   hides the skip button in live mode.
 *
 * There is no known total duration (a run takes minutes, most of it between
 * the extract and match steps), so `progress` advances with the step index and
 * `total` is the number of steps.
 */

export type LiveRunKind = 'tender' | 'reassess' | (string & {})

interface Session {
  runId: string | null
  mode: 'replay' | 'follow'
  /** The run's kind ('tender', 'reassess', 'seed'), when known. */
  kind: LiveRunKind | null
}

export interface LiveRunOptions {
  slug: string
  runId: string | null
  completed: boolean
  /** The kind of `runId`, from the run summary. */
  runKind?: string | null
  /** The new run was accepted by the service. */
  onStarted?: (runId: string) => void
  /** The run reached `done` (ok) or `error`. */
  onFinished?: (ok: boolean) => void
}

/** A reassess run re-uses the extracted report: it starts at the match step. */
const REASSESS_STEPS: RunStepId[] = ['match', 'eligibility', 'classify', 'plan']

const stepsFor = (kind: LiveRunKind | null): RunStepId[] => (kind === 'reassess' ? REASSESS_STEPS : RUN_STEP_IDS)

/** Halfway through the current step: there is no duration to measure against. */
function stepProgress(step: RunStepId, steps: RunStepId[] = RUN_STEP_IDS): number {
  const i = steps.indexOf(step)
  return Math.min(0.99, ((i < 0 ? 0 : i) + 0.5) / steps.length)
}

function failed(state: RunState, text: string, seq: number, steps: RunStepId[] = RUN_STEP_IDS): RunState {
  const stepStatus = { ...state.stepStatus }
  if (state.step) stepStatus[state.step] = 'error'
  return {
    ...state,
    phase: 'done',
    step: null,
    stepStatus,
    progress: state.step ? stepProgress(state.step, steps) : state.progress,
    logs: [...state.logs, { id: `run-error-${seq}`, kind: 'error' as const, text }].slice(-240),
  }
}

/** Folds live events; returns the new state and the failure message, if any. */
function applyLive(
  state: RunState,
  events: { event: LiveRunEvent; seq: number }[],
  steps: RunStepId[] = RUN_STEP_IDS,
): { state: RunState; error: string | null } {
  let next = state
  let error: string | null = null
  for (const { event, seq } of events) {
    if (event.kind === 'error') {
      error = event.message || 'The run failed'
      next = failed(next, error, seq, steps)
    } else {
      next = reduceEvent(next, event)
      next = { ...next, progress: next.phase === 'done' ? 1 : next.step ? stepProgress(next.step, steps) : next.progress }
    }
  }
  return { state: next, error }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function useLiveRun(opts: LiveRunOptions) {
  const { slug } = opts
  const [session, setSession] = useState<Session>(() => ({
    runId: opts.runId,
    mode: opts.completed ? 'replay' : 'follow',
    kind: opts.runId ? (opts.runKind ?? null) : null,
  }))
  const [state, setState] = useState<RunState>(() =>
    !opts.completed && opts.runId ? { ...blankRun(), phase: 'running' } : blankRun(),
  )
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const onStartedRef = useRef(opts.onStarted)
  const onFinishedRef = useRef(opts.onFinished)
  useEffect(() => {
    onStartedRef.current = opts.onStarted
    onFinishedRef.current = opts.onFinished
  }, [opts.onStarted, opts.onFinished])

  useEffect(() => {
    const { runId, mode } = session
    if (!runId) return
    let cancelled = false
    const steps = stepsFor(session.kind)

    if (mode === 'replay') {
      fetchRunEvents(runId)
        .then((events) => {
          if (cancelled) return
          const folded = applyLive(
            blankRun(),
            events.map((event, i) => ({ event, seq: (event as { seq?: number }).seq ?? i + 1 })),
            steps,
          )
          // A finished run always lands finished, even when it persisted no events (seeded gold data).
          const s = folded.state
          setState(s.phase === 'done' ? s : { ...reduceEvent(s, { at: 0, kind: 'done' }), progress: 1 })
          setError(folded.error)
        })
        .catch((e) => {
          if (cancelled) return
          setState((s) => ({ ...s, phase: 'done' }))
          setError(errText(e))
        })
      return () => {
        cancelled = true
      }
    }

    let last = 0
    const unsubscribe = subscribeRun(
      runId,
      (event, seq) => {
        if (cancelled || (seq && seq <= last)) return
        if (seq) last = seq
        setState((s) => applyLive(s, [{ event, seq }], steps).state)
        if (event.kind === 'error') {
          setError(event.message || 'The run failed')
          onFinishedRef.current?.(false)
        } else if (event.kind === 'done') {
          onFinishedRef.current?.(true)
        }
      },
      (message) => {
        if (cancelled) return
        setState((s) => failed(s, message, last + 1, steps))
        setError(message)
        onFinishedRef.current?.(false)
      },
    )
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [session])

  const launch = useCallback(
    (kind: 'tender' | 'reassess') => {
      if (starting) return
      setStarting(true)
      setError(null)
      setState({ ...blankRun(), phase: 'running' })
      // Known before the POST lands, so the header and "Run again" match the kind even if it fails.
      setSession({ runId: null, mode: 'follow', kind })
      const follow = (runId: string, runKind: LiveRunKind | null = kind) => {
        setSession({ runId, mode: 'follow', kind: runKind })
        onStartedRef.current?.(runId)
      }
      const post = kind === 'reassess' ? postReassess(slug) : startRun(slug)
      post
        .then(({ runId }) => follow(runId))
        .catch(async (e) => {
          // 409: a run is already active — watch that one instead of failing.
          if (e instanceof HiveApiError && e.status === 409) {
            try {
              const active = (await fetchTenderRuns(slug)).find(isRunActive)
              if (active) {
                follow(active.id, active.kind)
                return
              }
            } catch {
              // fall through to the original error
            }
          }
          const message = errText(e)
          setState((s) => failed(s, message, 0, stepsFor(kind)))
          setError(message)
        })
        .finally(() => setStarting(false))
    },
    [slug, starting],
  )
  const start = useCallback(() => launch('tender'), [launch])
  const reassess = useCallback(() => launch('reassess'), [launch])

  // A real run cannot be fast-forwarded.
  const skip = useCallback(() => {}, [])

  return { state, start, reassess, skip, total: stepsFor(session.kind).length, error, starting, kind: session.kind }
}
