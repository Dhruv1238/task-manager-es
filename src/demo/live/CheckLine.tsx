import { CircleAlert, CircleCheck, Paperclip, TriangleAlert } from 'lucide-react'
import type { AttachCheck } from '../api/types'
import { checkSentences, checkTitle } from './attachCheck'
import { ROW_BUTTON_PLAIN } from './WordEdit'

/**
 * Under a document with an attached file: a quiet "Looks right", an amber line with what to look
 * at, or a red line saying it looks like something else (or could not be read), with Replace file.
 */
export function CheckLine({ check, onReplace, busy = false, className = '' }: { check: AttachCheck | undefined; onReplace?: () => void; busy?: boolean; className?: string }) {
  if (!check) return null
  if (check.status === 'ok')
    return (
      <p data-check="ok" className={`flex items-center gap-1.5 text-[11px] text-tone-success-fg ${className}`} title={check.notes.join(' ') || undefined}>
        <CircleCheck size={12} className="shrink-0" aria-hidden />
        Looks right
      </p>
    )
  const red = check.status === 'mismatch' || check.status === 'unread'
  const Icon = red ? CircleAlert : TriangleAlert
  const lines = checkSentences(check)
  return (
    <div
      data-check={check.status}
      role={red ? 'alert' : 'status'}
      className={`flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
        red ? 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg' : 'border-tone-warn-bd bg-tone-warn-bg text-tone-warn-fg'
      } ${className}`}
    >
      <Icon size={13} className="mt-px shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-48 break-words">
        {lines.map((l, i) => (
          <span key={i} className={i ? 'mt-0.5 block' : 'block font-medium'}>
            {l}
          </span>
        ))}
      </span>
      {red && onReplace && (
        <button type="button" disabled={busy} onClick={onReplace} className={`${ROW_BUTTON_PLAIN} shrink-0`}>
          <Paperclip size={12} aria-hidden />
          Replace file
        </button>
      )}
    </div>
  )
}

/** On a list row: a small amber or red mark when the attached file needs a look (a file that looks right shows nothing extra). */
export function CheckMark({ check }: { check: AttachCheck | undefined }) {
  if (!check || check.status === 'ok') return null
  const red = check.status !== 'warn'
  const Icon = red ? CircleAlert : TriangleAlert
  const label = check.status === 'mismatch' ? 'Looks like a different document' : check.status === 'unread' ? 'Could not be read' : 'Worth a look'
  return (
    <span data-check-mark={check.status} title={checkTitle(check)} className={`inline-flex shrink-0 items-center gap-1 font-medium ${red ? 'text-tone-danger-fg' : 'text-tone-warn-fg'}`}>
      <Icon size={11} aria-hidden />
      {label}
    </span>
  )
}
