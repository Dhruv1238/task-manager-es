import { formatDuration } from '../../lib/duration'
import { draftTotal, type EstimateDraft } from '../../lib/estimateDraft'

/**
 * The hours + minutes pair for an effort estimate, shared by the task screen's
 * estimate popover and the two task-creation forms so the input is the same
 * everywhere. The draft helpers live in lib/estimateDraft.ts. Minutes over 59
 * roll into hours, and the composed total is echoed so "90m" visibly means
 * 1h 30m.
 */
const fieldCls =
  'w-16 rounded-lg border border-line bg-fill-2 px-2.5 py-2 text-right text-sm tabular-nums text-fg placeholder:text-fg-faint outline-none transition focus:border-brand-edge focus:bg-fill-3 focus:ring-2 focus:ring-brand-ring disabled:opacity-60'

interface Props {
  value: EstimateDraft
  onChange: (next: EstimateDraft) => void
  disabled?: boolean
  /** Prefix for the two inputs' ids (labels and the platform's form restore). */
  idPrefix: string
  autoFocus?: boolean
  onEnter?: () => void
}

export default function EstimateFields({ value, onChange, disabled, idPrefix, autoFocus, onEnter }: Props) {
  const total = draftTotal(value)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && onEnter) {
      e.preventDefault()
      onEnter()
    }
  }
  return (
    <div className="flex items-center gap-1.5">
      <input
        id={`${idPrefix}-hours`}
        type="number"
        inputMode="numeric"
        min={0}
        max={999}
        step={1}
        value={value.hours}
        onChange={(e) => onChange({ ...value, hours: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="0"
        aria-label="Estimated hours"
        disabled={disabled}
        autoFocus={autoFocus}
        className={fieldCls}
      />
      <span className="text-xs text-fg-subtle">h</span>
      <input
        id={`${idPrefix}-minutes`}
        type="number"
        inputMode="numeric"
        min={0}
        step={5}
        value={value.minutes}
        onChange={(e) => onChange({ ...value, minutes: e.target.value })}
        onKeyDown={onKeyDown}
        placeholder="0"
        aria-label="Estimated minutes"
        disabled={disabled}
        className={fieldCls}
      />
      <span className="text-xs text-fg-subtle">m</span>
      {Number(value.minutes || 0) >= 60 && total > 0 && (
        <span className="ml-0.5 whitespace-nowrap text-xs tabular-nums text-fg-muted">= {formatDuration(total)}</span>
      )}
    </div>
  )
}
