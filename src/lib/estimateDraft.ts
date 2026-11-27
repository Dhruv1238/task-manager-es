/**
 * The hours + minutes draft behind every effort-estimate input (task screen
 * popover, new task, new subtask). Strings so a field can be blank; minutes
 * over 59 roll into hours, as in the time logger.
 */
import { MAX_ESTIMATE_MINUTES, composeMinutes, splitMinutes } from './duration'

export interface EstimateDraft {
  hours: string
  minutes: string
}

export const EMPTY_ESTIMATE: EstimateDraft = { hours: '', minutes: '' }

export function draftTotal(d: EstimateDraft): number {
  return composeMinutes(Number(d.hours || 0), Number(d.minutes || 0))
}

export function draftFromMinutes(total: number | null | undefined): EstimateDraft {
  if (!total || total < 1) return EMPTY_ESTIMATE
  const { hours, minutes } = splitMinutes(total)
  return { hours: hours ? String(hours) : '', minutes: minutes ? String(minutes) : '' }
}

/** The draft as whole minutes, or null when blank / zero. */
export function draftToMinutes(d: EstimateDraft): number | null {
  const total = draftTotal(d)
  return total >= 1 ? total : null
}

export function draftError(d: EstimateDraft): string | null {
  return draftTotal(d) > MAX_ESTIMATE_MINUTES ? `Keep it under ${MAX_ESTIMATE_MINUTES / 60} hours.` : null
}
