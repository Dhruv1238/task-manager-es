import { todayDateKey } from '../../lib/duration'
import {
  COMPLETED_PRESETS,
  completedSinceKey,
  type CompletedRange,
} from '../../lib/myTasksDerive'

interface Props {
  value: CompletedRange
  onChange: (next: CompletedRange) => void
  /** Finished tasks the lists are showing right now — instant feedback. */
  shownCount: number
}

/**
 * The question "Show completed" asks: completed since when?
 *
 * One date is the answer; the chips are shortcuts that fill it in. The field
 * always shows the day the current choice starts from, so a preset is never a
 * black box ("Last 7 days" visibly means "since 21 Nov"), and typing or picking
 * a day in the field is the custom range — no separate mode to discover.
 */
export default function CompletedSinceControl({ value, onChange, shownCount }: Props) {
  const today = todayDateKey()
  const sinceKey = completedSinceKey(value, today)

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-fill-1 px-3 py-2"
      role="group"
      aria-label="How far back to show completed tasks"
    >
      <label htmlFor="completed-since" className="text-sm text-fg-muted">
        Completed since
      </label>
      <input
        id="completed-since"
        type="date"
        value={sinceKey ?? ''}
        max={today}
        onChange={(e) => onChange(e.target.value ? { since: e.target.value } : 'all')}
        className="rounded-lg border border-line bg-fill-2 px-2.5 py-1 text-sm text-fg outline-none transition focus:border-brand-edge focus:ring-2 focus:ring-brand-ring"
      />
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick ranges">
        {COMPLETED_PRESETS.map((p) => {
          const active = value === p.value
          return (
            <button
              key={p.value}
              type="button"
              onClick={() => onChange(p.value)}
              aria-pressed={active}
              className={`rounded-full border px-2.5 py-1 text-xs transition ${
                active
                  ? 'border-brand-edge bg-brand-soft font-medium text-fg-strong'
                  : 'border-line bg-fill-1 text-fg-muted hover:bg-fill-2 hover:text-fg'
              }`}
            >
              {p.label}
            </button>
          )
        })}
      </div>
      <span className="text-xs text-fg-subtle" aria-live="polite">
        {shownCount === 0
          ? 'Nothing finished in this period'
          : `${shownCount} finished ${shownCount === 1 ? 'task' : 'tasks'} shown`}
      </span>
    </div>
  )
}
