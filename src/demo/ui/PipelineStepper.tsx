import type { LucideIcon } from 'lucide-react'
import { Check, X } from 'lucide-react'

/** 'error' only comes from a failed live run; the scripted walkthrough never sets it. */
export type StepStatus = 'pending' | 'active' | 'done' | 'error'
export interface StepDef {
  id: string
  label: string
  icon: LucideIcon
  hint: string
}

export default function PipelineStepper({
  steps,
  status,
  details = {},
  className = '',
}: {
  steps: StepDef[]
  status: Record<string, StepStatus>
  details?: Record<string, string | undefined>
  className?: string
}) {
  return (
    <ol className={`grid gap-2 sm:grid-cols-2 lg:flex lg:items-stretch lg:gap-0 ${className}`} aria-label="AI pipeline">
      {steps.map((s, i) => {
        const st = status[s.id] ?? 'pending'
        const Icon = s.icon
        return (
          <li key={s.id} className="relative flex min-w-0 flex-1 items-center">
            <div
              className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 py-2.5 transition ${
                st === 'active'
                  ? 'border-brand-edge bg-brand-soft'
                  : st === 'done'
                    ? 'border-line bg-fill-1'
                    : st === 'error'
                      ? 'border-tone-danger-bd bg-tone-danger-bg'
                      : 'border-line-subtle bg-transparent'
              }`}
            >
              <span className="relative grid h-9 w-9 shrink-0 place-items-center">
                {st === 'active' && (
                  <span className="absolute inset-0 animate-spin rounded-full border-2 border-brand/70 border-t-transparent" />
                )}
                <span
                  className={`grid h-7 w-7 place-items-center rounded-full ${
                    st === 'done'
                      ? 'bg-brand-gradient text-white'
                      : st === 'active'
                        ? 'bg-surface text-brand'
                        : st === 'error'
                          ? 'bg-surface text-tone-danger-fg'
                          : 'border border-line bg-fill-2 text-fg-faint'
                  }`}
                >
                  {st === 'done' ? <Check size={14} /> : st === 'error' ? <X size={14} /> : <Icon size={14} />}
                </span>
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-xs font-semibold ${st === 'pending' ? 'text-fg-faint' : 'text-fg'}`}>
                  {s.label}
                </span>
                <span className="block truncate text-[11px] text-fg-subtle">
                  {details[s.id] ?? (st === 'active' ? s.hint : st === 'done' ? 'Done' : st === 'error' ? 'Failed' : 'Queued')}
                </span>
              </span>
            </div>
            {i < steps.length - 1 && (
              <span className="hidden h-px w-5 shrink-0 lg:block" aria-hidden>
                <span className={`block h-full w-full transition ${st === 'done' ? 'bg-brand' : 'bg-line'}`} />
              </span>
            )}
          </li>
        )
      })}
    </ol>
  )
}
