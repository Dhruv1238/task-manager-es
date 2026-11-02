import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { scriptDuration, type RunEvent } from './runScript'
import { applyEvents, blankRun as blank, type RunState } from './runState'

export type { RunState } from './runState'

/**
 * Plays a scripted run against a virtual clock. The interval lives in an
 * effect keyed on the running phase, so StrictMode's simulated remount (or a
 * fast-refresh) recreates it instead of leaving the run stuck. `speed` can
 * change mid-run; `skip()` drains every remaining event at once. When
 * `completed` is true the hook starts finished, so revisiting a tender is
 * instant.
 */
export function useAiRun(script: RunEvent[], opts: { speed: number; completed?: boolean; onDone?: () => void }) {
  const total = useMemo(() => scriptDuration(script), [script])
  const completed = opts.completed ?? false
  const [state, setState] = useState<RunState>(() =>
    completed ? applyEvents(blank(), script, total, total) : blank(),
  )
  const cursor = useRef(0)
  const virtual = useRef(0)
  const lastTick = useRef(0)
  const speedRef = useRef(opts.speed)
  const onDoneRef = useRef(opts.onDone)
  useEffect(() => {
    speedRef.current = opts.speed
  }, [opts.speed])
  useEffect(() => {
    onDoneRef.current = opts.onDone
  }, [opts.onDone])

  const drain = useCallback(() => {
    const due: RunEvent[] = []
    while (cursor.current < script.length && script[cursor.current].at <= virtual.current) {
      due.push(script[cursor.current])
      cursor.current += 1
    }
    if (!due.length) {
      const progress = Math.min(0.99, total ? virtual.current / total : 0)
      setState((s) => (s.phase === 'running' && Math.abs(progress - s.progress) > 0.004 ? { ...s, progress } : s))
      return
    }
    const finished = due.some((e) => e.kind === 'done')
    const v = virtual.current
    setState((s) => applyEvents(s, due, total, v))
    if (finished) onDoneRef.current?.()
  }, [script, total])

  const tick = useCallback(() => {
    const now = performance.now()
    virtual.current += (now - lastTick.current) * speedRef.current
    lastTick.current = now
    drain()
  }, [drain])

  const running = state.phase === 'running'
  useEffect(() => {
    if (!running) return
    lastTick.current = performance.now()
    const timer = window.setInterval(tick, 50)
    return () => window.clearInterval(timer)
  }, [running, tick])

  const start = useCallback(() => {
    cursor.current = 0
    virtual.current = 0
    setState({ ...blank(), phase: 'running' })
  }, [])

  const skip = useCallback(() => {
    if (!running) return
    virtual.current = total + 1
    drain()
  }, [running, total, drain])

  return { state, start, skip, total }
}
