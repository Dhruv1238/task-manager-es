import { useState } from 'react'
import { ArrowRight, ChevronDown, CircleHelp, History } from 'lucide-react'
import type { AssessmentVersion, OpenQuestion } from '../api/types'
import { fmtDateTime } from '../lib/format'
import { Pill, VerdictBadge } from '../ui/primitives'

/**
 * Live mode, top of the Overview: "Open questions: N" (to the Eligibility tab)
 * and, once Kieth has re-assessed, the verdict history with the gate's
 * reasons for each version.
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
  const chain = [...versions].sort((x, y) => x.version - y.version)
  const openCount = questions.filter((q) => q.status === 'open').length
  const answers = questions.filter((q) => q.status === 'answered')
  const documents = answers.filter((q) => q.answer?.documentId).length
  return (
    <div className="rounded-2xl border border-line bg-card px-4 py-3" data-testid="verdict-history">
      <div className="flex flex-wrap items-center gap-2">
        {chain.length > 1 && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-left text-sm"
            title="Show why each version got its verdict"
          >
            <History size={14} className="shrink-0 text-brand" />
            {chain.map((v, i) => (
              <span key={v.id} className="inline-flex items-center gap-1.5">
                {i > 0 && <ArrowRight size={12} className="text-fg-faint" />}
                <span className="font-mono text-xs text-fg-subtle">v{v.version}</span>
                <VerdictBadge verdict={v.verdict} />
              </span>
            ))}
            <span className="text-xs text-fg-subtle">
              · {answers.length} answer{answers.length === 1 ? '' : 's'}, {documents} document{documents === 1 ? '' : 's'}
            </span>
            <ChevronDown size={14} className={`text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
        {chain.length <= 1 && (
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-fg-subtle">
            <History size={14} className="shrink-0 text-brand" />
            {chain[0] ? `v${chain[0].version} · ` : ''}
            {answers.length
              ? `${answers.length} answer${answers.length === 1 ? '' : 's'}, ${documents} document${documents === 1 ? '' : 's'} since this verdict`
              : 'No answers from the team yet'}
          </span>
        )}
        <button type="button" onClick={onQuestions} className="ml-auto" title="Answer them on the Eligibility tab">
          <Pill tone={openCount ? 'warn' : 'neutral'} dot>
            <CircleHelp size={11} />
            Open questions: {openCount}
          </Pill>
        </button>
      </div>
      {open && chain.length > 1 && (
        <ol className="mt-3 space-y-2 border-t border-line-subtle pt-3">
          {[...chain].reverse().map((v) => (
            <li key={v.id} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-fg-subtle">v{v.version}</span>
                <VerdictBadge verdict={v.verdict} />
                <span className="text-fg-faint">{fmtDateTime(v.createdAt)}</span>
                <span className="text-fg-faint">
                  · {v.answeredQuestions} answered, {v.openQuestions} open
                </span>
              </div>
              {v.gate?.reasons && v.gate.reasons.length > 0 && (
                <ul className="ml-8 mt-1 list-disc space-y-0.5 pl-4 text-fg-muted">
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
