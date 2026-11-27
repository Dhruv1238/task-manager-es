import { Link } from 'react-router-dom'
import { AlertCircle, ArrowRight, Hourglass, X } from 'lucide-react'
import { formatDuration } from '../../lib/duration'
import type { Team, User } from '../../types/models'
import Avatar from '../ui/Avatar'
import { STATUS_COLOR, STATUS_LABEL } from '../charts/chartTheme'
import { isActiveUser, type Focus, type PersonSummary } from '../../lib/workloadDerive'
import type { PersonEntry } from '../../lib/workloadStore'

interface Props {
  uid: string
  user: User | undefined
  usersLoading: boolean
  teams: Team[]
  entry: PersonEntry | undefined
  summary: PersonSummary
  /** The figure currently filtering the table, if it belongs to this person. */
  activeFocus: Focus | null
  onFocus: (focus: Focus) => void
  onRemove: () => void
  onRetry: () => void
}

/**
 * One person's plate at a glance. Deliberately quiet: a single headline number,
 * then only the signals that need attention (overdue, due today, blocked) —
 * a zero risk figure reads as calm, not as another number to parse. Every
 * figure is a button that narrows the task table to exactly those tasks.
 */
export default function PersonWorkloadCard({
  uid,
  user,
  usersLoading,
  teams,
  entry,
  summary,
  activeFocus,
  onFocus,
  onRemove,
  onRetry,
}: Props) {
  const name = user?.displayName || user?.email || (usersLoading ? 'Loading…' : 'Unknown user')
  const teamNames = teams
    .filter((t) => t.leadId === uid || (t.memberIds ?? []).includes(uid))
    .map((t) => (t.leadId === uid ? `${t.name} (lead)` : t.name))
  const firstLoad = !entry || (entry.loading && !entry.tasks)
  const open = summary.open.length

  return (
    <article
      className={`flex flex-col rounded-2xl border bg-card p-4 transition ${
        activeFocus ? 'border-brand-edge ring-2 ring-brand-ring' : 'border-line'
      }`}
      aria-label={`${name}'s workload`}
    >
      {/* Who */}
      <header className="flex items-start gap-3">
        <Avatar user={user} name={name} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-fg-strong">{name}</h3>
            {user && !isActiveUser(user) && (
              <span className="shrink-0 rounded-full bg-fill-4 px-1.5 py-0.5 text-[10px] text-fg-subtle">
                Deactivated
              </span>
            )}
          </div>
          <p className="truncate text-xs text-fg-subtle" title={teamNames.join(', ')}>
            {teamNames.length ? teamNames.join(', ') : 'No team'}
          </p>
        </div>
        <button
          type="button"
          onClick={onRemove}
          className="-mr-1 -mt-1 rounded-md p-1 text-fg-faint transition hover:bg-fill-2 hover:text-fg"
          aria-label={`Remove ${name} from comparison`}
          title="Remove from comparison"
        >
          <X size={14} aria-hidden />
        </button>
      </header>

      {entry?.error ? (
        <div className="mt-4 flex-1 rounded-lg border border-tone-danger-bd bg-tone-danger-bg p-3 text-xs text-tone-danger-fg">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertCircle size={14} aria-hidden /> Couldn’t load tasks
          </p>
          {/* Verbatim: a missing-index error carries the console link to create it. */}
          <p className="mt-1 break-words opacity-80">{entry.error}</p>
          <button type="button" onClick={onRetry} className="mt-2 font-medium underline">
            Try again
          </button>
        </div>
      ) : firstLoad ? (
        <div className="mt-4 flex-1 animate-pulse space-y-3" aria-label="Loading">
          <div className="h-8 w-16 rounded bg-fill-3" />
          <div className="h-1.5 rounded bg-fill-3" />
          <div className="h-6 w-3/4 rounded bg-fill-2" />
        </div>
      ) : (
        <div className="mt-4 flex flex-1 flex-col">
          {/* Headline */}
          <button
            type="button"
            onClick={() => onFocus('open')}
            className={`-mx-1 flex items-baseline gap-2 rounded-lg px-1 text-left transition hover:bg-fill-1 ${
              activeFocus === 'open' ? 'bg-fill-2' : ''
            }`}
            title="Show these tasks below"
          >
            <span className="text-3xl font-semibold tabular-nums text-fg-strong">{open}</span>
            <span className="text-sm text-fg-subtle">open {open === 1 ? 'task' : 'tasks'}</span>
          </button>

          {/* Expected effort: how big the plate is, not just how many items.
              The "not estimated" count is a button so gaps are easy to chase. */}
          {open > 0 && (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-fg-muted">
              <Hourglass size={12} aria-hidden className="text-fg-faint" />
              {summary.estimatedMinutes > 0 ? (
                <>
                  <span title="Sum of the estimates on their open tasks">
                    ≈ <span className="font-medium tabular-nums text-fg">{formatDuration(summary.estimatedMinutes)}</span>{' '}
                    estimated
                  </span>
                  {summary.unestimated.length > 0 && (
                    <>
                      <span className="text-fg-faint" aria-hidden>
                        ·
                      </span>
                      <button
                        type="button"
                        onClick={() => onFocus('unestimated')}
                        title="Show the tasks that have no estimate"
                        className={`underline-offset-2 transition hover:text-fg-strong hover:underline ${
                          activeFocus === 'unestimated' ? 'font-medium text-fg-strong' : 'text-fg-subtle'
                        }`}
                      >
                        {summary.unestimated.length} not estimated
                      </button>
                    </>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onFocus('unestimated')}
                  title="Show their tasks — open one to add an estimate"
                  className={`underline-offset-2 transition hover:text-fg-strong hover:underline ${
                    activeFocus === 'unestimated' ? 'font-medium text-fg-strong' : 'text-fg-subtle'
                  }`}
                >
                  No estimates yet
                </button>
              )}
            </p>
          )}

          {/* Status mix: a thin stacked bar; hover a segment for the status. */}
          <div
            className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-fill-3"
            role="img"
            aria-label={summary.byStatus.map((s) => `${s.count} ${STATUS_LABEL[s.status]}`).join(', ') || 'No open tasks'}
          >
            {summary.byStatus.map((s) => (
              <span
                key={s.status}
                style={{ width: `${(s.count / Math.max(open, 1)) * 100}%`, background: STATUS_COLOR[s.status] }}
                title={`${s.count} ${STATUS_LABEL[s.status]}`}
              />
            ))}
          </div>
          {/* Attention signals */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Signal
              label="Overdue"
              count={summary.overdue.length}
              tone="danger"
              active={activeFocus === 'overdue'}
              onClick={() => onFocus('overdue')}
            />
            <Signal
              label="Due today"
              count={summary.today.length}
              tone="warn"
              active={activeFocus === 'today'}
              onClick={() => onFocus('today')}
            />
            <Signal
              label="Next 7 days"
              count={summary.week.length}
              tone="info"
              active={activeFocus === 'week'}
              onClick={() => onFocus('week')}
            />
            {summary.blocked.length > 0 && (
              <Signal
                label="Blocked"
                count={summary.blocked.length}
                tone="danger"
                active={activeFocus === 'blocked'}
                onClick={() => onFocus('blocked')}
              />
            )}
          </div>

          {/* Work that is theirs to act on without being assigned to them. Shown only when present. */}
          {(summary.led.length > 0 || summary.reviews.length > 0) && (
            <ul className="mt-3 space-y-1 border-t border-line-subtle pt-3 text-xs">
              {summary.led.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => onFocus('led')}
                    className={`text-left text-fg-muted transition hover:text-fg-strong hover:underline ${
                      activeFocus === 'led' ? 'font-medium text-fg-strong' : ''
                    }`}
                    title="Unassigned tasks on teams this person leads — theirs to delegate"
                  >
                    + {summary.led.length} unassigned on teams they lead
                  </button>
                </li>
              )}
              {summary.reviews.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => onFocus('reviews')}
                    className={`text-left text-fg-muted transition hover:text-fg-strong hover:underline ${
                      activeFocus === 'reviews' ? 'font-medium text-fg-strong' : ''
                    }`}
                    title="Other people's tasks waiting on this person's review"
                  >
                    + {summary.reviews.length} waiting on their review
                  </button>
                </li>
              )}
            </ul>
          )}
          {entry?.partialError && (
            <p className="mt-2 text-[11px] text-tone-warn-fg" title={entry.partialError}>
              Team-lead and review extras couldn’t load.
            </p>
          )}
        </div>
      )}

      {/* CTA */}
      <Link
        to={`/admin/member-tasks/${uid}`}
        className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-fill-1 px-3 py-2 text-xs font-medium text-fg-muted transition hover:border-brand-edge hover:bg-brand-soft hover:text-fg-strong"
      >
        {user?.displayName?.trim()
          ? `View all of ${user.displayName.trim().split(/\s+/)[0]}’s tasks`
          : 'View all their tasks'}
        <ArrowRight size={14} aria-hidden />
      </Link>
    </article>
  )
}

const TONES = {
  danger: 'border-tone-danger-bd bg-tone-danger-bg text-tone-danger-fg',
  warn: 'border-tone-warn-bd bg-tone-warn-bg text-tone-warn-fg',
  info: 'border-tone-info-bd bg-tone-info-bg text-tone-info-fg',
} as const

function Signal({
  label,
  count,
  tone,
  active,
  onClick,
}: {
  label: string
  count: number
  tone: keyof typeof TONES
  active: boolean
  onClick: () => void
}) {
  // A zero reads as calm and isn't clickable — nothing to show.
  if (count === 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-line-subtle px-2 py-0.5 text-[11px] text-fg-faint">
        <span className="tabular-nums">0</span> {label.toLowerCase()}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-110 ${TONES[tone]} ${
        active ? 'ring-2 ring-brand-ring' : ''
      }`}
      title="Show these tasks below"
    >
      <span className="tabular-nums">{count}</span> {label.toLowerCase()}
    </button>
  )
}
