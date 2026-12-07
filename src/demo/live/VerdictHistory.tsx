import { useId, useState } from 'react'
import { ArrowRight, ChevronDown, CircleHelp, History } from 'lucide-react'
import type { AssessmentVersion, OpenQuestion } from '../api/types'
import { fmtDateTime } from '../lib/format'
import { VerdictBadge } from '../ui/primitives'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * Live mode, top of the Overview: the open questions (a button to the
 * Eligibility tab, where they are answered) and, once Kieth has re-assessed,
 * the verdict history with the gate's reasons for each version.
 */
export function VerdictHistory({
  versions,
  questions,
  onQuestions,
}: {
  /** Newest first, as the service lists them. */
  versions: AssessmentVersion[]
  questions: OpenQuestion[]
  onQuestions: () => void
}) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const chain = [...versions].sort((x, y) => x.version - y.version)
  const openCount = questions.filter((q) => q.status === 'open').length
  const answers = questions.filter((q) => q.status === 'answered')
  const documents = answers.filter((q) => q.answer?.documentId).length
  const fromTeam = `${plural(answers.length, 'answer')}, ${plural(documents, 'document')}`
  return (
    <div className="rounded-2xl border border-line bg-card px-4 py-3" data-testid="verdict-history">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {chain.length > 1 && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={listId}
            className="-mx-1.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg px-1.5 py-1 text-left text-sm transition hover:bg-fill-2"
            title={open ? 'Hide the reasons' : 'Show why each version got its verdict'}
          >
            <History size={14} className="shrink-0 text-brand" aria-hidden />
            <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Verdict history</span>
            {chain.map((v, i) => (
              <span key={v.id} className="inline-flex items-center gap-1.5">
                {i > 0 && <ArrowRight size={12} className="text-fg-faint" aria-label="then" />}
                <span className="font-mono text-xs text-fg-subtle">v{v.version}</span>
                <VerdictBadge verdict={v.verdict} />
              </span>
            ))}
            <span className="text-xs text-fg-subtle">· {fromTeam} from the team</span>
            <ChevronDown size={14} className={`shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} aria-hidden />
          </button>
        )}
        {chain.length <= 1 && (
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 py-1 text-xs text-fg-subtle">
            <History size={14} className="shrink-0 text-brand" aria-hidden />
            <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-wider">Verdict history</span>
            {chain[0] ? `v${chain[0].version} · ` : ''}
            {answers.length ? `${fromTeam} from the team since this verdict` : 'No answers from the team yet'}
          </span>
        )}
        <button
          type="button"
          onClick={onQuestions}
          title={openCount ? 'Answer them on the Eligibility tab' : 'See the answered questions on the Eligibility tab'}
          className={`ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
            openCount
              ? 'border-tone-warn-bd bg-tone-warn-bg text-tone-warn-fg hover:brightness-110'
              : 'border-line bg-fill-2 text-fg-muted hover:bg-fill-4 hover:text-fg'
          }`}
        >
          <CircleHelp size={13} aria-hidden />
          {openCount ? `Answer ${plural(openCount, 'open question')}` : 'No open questions'}
          <ArrowRight size={13} aria-hidden />
        </button>
      </div>
      {open && chain.length > 1 && (
        <ol id={listId} className="mt-3 space-y-2.5 border-t border-line-subtle pt-3">
          {[...chain].reverse().map((v, i) => (
            <li key={v.id} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-6 font-mono text-fg-subtle">v{v.version}</span>
                <VerdictBadge verdict={v.verdict} />
                {i === 0 && <span className="font-medium text-fg-muted">current</span>}
                <span className="text-fg-subtle">
                  {fmtDateTime(v.createdAt)} · {v.answeredQuestions} answered, {v.openQuestions} open
                </span>
              </div>
              {v.gate?.reasons && v.gate.reasons.length > 0 && (
                <ul className="ml-8 mt-1 list-disc space-y-0.5 pl-4 leading-relaxed text-fg-muted">
                  {v.gate.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
