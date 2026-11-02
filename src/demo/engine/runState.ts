import type { LogLine } from '../ui/TypewriterLog'
import type { StepStatus } from '../ui/PipelineStepper'
import { RUN_STEP_IDS, type Finding, type RunEvent, type RunStepId } from './runScript'

/**
 * The run view's state, shared by the scripted player (useAiRun) and the live
 * SSE follower (useLiveRun) so the workspace renders either the same way.
 */
export interface RunState {
  phase: 'idle' | 'running' | 'done'
  step: RunStepId | null
  stepStatus: Record<RunStepId, StepStatus>
  stepDetail: Partial<Record<RunStepId, string>>
  logs: LogLine[]
  findings: Finding[]
  progress: number
}

function emptyStatus(): Record<RunStepId, StepStatus> {
  return Object.fromEntries(RUN_STEP_IDS.map((s) => [s, 'pending'])) as Record<RunStepId, StepStatus>
}

export function blankRun(): RunState {
  return {
    phase: 'idle',
    step: null,
    stepStatus: emptyStatus(),
    stepDetail: {},
    logs: [],
    findings: [],
    progress: 0,
  }
}

/** Folds one event into the state; progress is left to the caller. */
export function reduceEvent(next: RunState, e: RunEvent): RunState {
  switch (e.kind) {
    case 'step': {
      const stepStatus = { ...next.stepStatus }
      if (next.step) stepStatus[next.step] = 'done'
      stepStatus[e.step] = 'active'
      return { ...next, step: e.step, stepStatus, stepDetail: { ...next.stepDetail, [e.step]: e.detail } }
    }
    case 'log':
      return { ...next, logs: [...next.logs, e.line].slice(-240) }
    case 'finding':
      return { ...next, findings: [...next.findings, e.finding] }
    case 'done': {
      const stepStatus = { ...next.stepStatus }
      RUN_STEP_IDS.forEach((s) => {
        stepStatus[s] = 'done'
      })
      return { ...next, phase: 'done', step: null, stepStatus }
    }
  }
  return next
}

/** The scripted player's fold: progress follows the virtual clock. */
export function applyEvents(state: RunState, events: RunEvent[], total: number, virtual: number): RunState {
  let next = state
  for (const e of events) next = reduceEvent(next, e)
  const progress = next.phase === 'done' ? 1 : Math.min(0.99, total ? virtual / total : 0)
  return { ...next, progress }
}
