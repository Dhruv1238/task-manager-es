import { useMemo, useState } from 'react'
import { Check, History, Link2, Sparkles, X } from 'lucide-react'
import type { Team, User } from '../../types/models'
import Avatar from '../ui/Avatar'
import TeamPicker from '../ui/TeamPicker'
import UserPicker from '../ui/UserPicker'
import {
  MAX_PEOPLE,
  addPeople,
  firstName,
  isActiveUser,
  teamPeople,
  type Suggestion,
} from '../../lib/workloadDerive'
import type { RecentGroup } from '../../lib/workloadRecents'

interface Props {
  selection: string[]
  onChange: (next: string[]) => void
  users: User[]
  usersById: Map<string, User>
  usersLoading: boolean
  teams: Team[]
  suggestions: Suggestion[]
  recents: RecentGroup[]
}

/**
 * Who is being compared. Everything here edits ONE flat list of people — a team
 * is only a shortcut that drops its members in, after which each of them is an
 * ordinary chip that can be removed on its own.
 */
export default function PeopleCompareBar({
  selection,
  onChange,
  users,
  usersById,
  usersLoading,
  teams,
  suggestions,
  recents,
}: Props) {
  const [notice, setNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)

  const activeUids = useMemo(() => users.filter(isActiveUser).map((u) => u.uid), [users])
  const full = selection.length >= MAX_PEOPLE
  const nameOf = (uid: string) => {
    const u = usersById.get(uid)
    return u?.displayName || u?.email || (usersLoading ? 'Loading…' : 'Unknown user')
  }

  function add(uids: string[], source?: string) {
    const { next, overflow } = addPeople(selection, uids)
    const added = next.length - selection.length
    if (overflow.length > 0) {
      setNotice(
        `Up to ${MAX_PEOPLE} people can be compared at once — ${overflow.length} ${
          overflow.length === 1 ? 'person' : 'people'
        }${source ? ` from ${source}` : ''} didn't fit. Remove someone to make room.`,
      )
    } else if (source && added === 0) {
      setNotice(`Everyone in ${source} is already here.`)
    } else {
      setNotice(null)
    }
    if (added > 0) onChange(next)
  }

  function remove(uid: string) {
    setNotice(null)
    onChange(selection.filter((u) => u !== uid))
  }

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied('ok')
    } catch {
      setCopied('fail')
    }
    window.setTimeout(() => setCopied(null), 2500)
  }

  const recentLabel = (g: RecentGroup) => {
    const names = g.uids.map((uid) => firstName(usersById.get(uid)))
    return names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`
  }
  const currentKey = [...selection].sort().join(',')
  const visibleRecents = recents.filter((g) => [...g.uids].sort().join(',') !== currentKey).slice(0, 3)

  return (
    <section className="rounded-2xl border border-line bg-card p-4 sm:p-5" aria-label="People to compare">
      {/* Selected people */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-baseline gap-2">
            <h2 className="text-xs font-medium uppercase tracking-wider text-fg-subtle">Comparing</h2>
            <span className="text-xs text-fg-faint">
              {selection.length} of {MAX_PEOPLE}
            </span>
          </div>
          {selection.length === 0 ? (
            <p className="text-sm text-fg-subtle">Nobody yet. Add a team or a person below.</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {selection.map((uid) => {
                const u = usersById.get(uid)
                const inactive = u && !isActiveUser(u)
                return (
                  <li
                    key={uid}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-fill-2 py-0.5 pl-0.5 pr-1 text-xs text-fg-strong"
                  >
                    <Avatar user={u} name={nameOf(uid)} size={20} />
                    <span className="max-w-[10rem] truncate">{nameOf(uid)}</span>
                    {inactive && (
                      <span className="rounded-full bg-fill-4 px-1.5 text-[10px] text-fg-subtle">Deactivated</span>
                    )}
                    <button
                      type="button"
                      onClick={() => remove(uid)}
                      className="rounded-full p-0.5 text-fg-subtle transition hover:bg-fill-4 hover:text-fg"
                      aria-label={`Remove ${nameOf(uid)}`}
                      title="Remove from comparison"
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {selection.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={share}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-fill-1 px-3 py-1.5 text-xs font-medium text-fg-muted transition hover:bg-fill-2 hover:text-fg"
              title="Copy a link to this exact comparison"
            >
              {copied === 'ok' ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
              {copied === 'ok' ? 'Link copied' : copied === 'fail' ? 'Copy the address bar' : 'Share'}
            </button>
            <button
              type="button"
              onClick={() => {
                setNotice(null)
                onChange([])
              }}
              className="rounded-lg px-2 py-1.5 text-xs text-fg-subtle transition hover:bg-fill-2 hover:text-fg"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Add */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="workload-add-team" className="mb-1.5 block text-xs font-medium text-fg-subtle">
            Add a whole team
          </label>
          <TeamPicker
            id="workload-add-team"
            value={null}
            placeholder={full ? 'Comparison is full' : 'Choose a team…'}
            onChange={(teamId) => {
              const team = teams.find((t) => t.id === teamId)
              if (team) add(teamPeople(team, usersById), team.name)
            }}
          />
        </div>
        <div>
          <label htmlFor="workload-add-person" className="mb-1.5 block text-xs font-medium text-fg-subtle">
            Add a person
          </label>
          <UserPicker
            id="workload-add-person"
            mode="single"
            value={null}
            includeUids={activeUids}
            excludeUids={selection}
            placeholder={full ? 'Comparison is full' : 'Search by name or email…'}
            onChange={(uid) => uid && add([uid])}
          />
        </div>
      </div>

      {notice && (
        <p className="mt-3 rounded-lg border border-tone-warn-bd bg-tone-warn-bg px-3 py-2 text-xs text-tone-warn-fg" role="status">
          {notice}
        </p>
      )}

      {/* Quick picks */}
      {(suggestions.length > 0 || visibleRecents.length > 0) && (
        <div className="mt-4 space-y-3 border-t border-line-subtle pt-4">
          {suggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                <Sparkles size={12} aria-hidden />
                Suggested
              </span>
              {suggestions.map((s) => {
                const u = usersById.get(s.uid)
                return (
                  <button
                    key={s.uid}
                    type="button"
                    disabled={full}
                    onClick={() => add([s.uid])}
                    title={`${s.reason} — click to add`}
                    className="group inline-flex items-center gap-1.5 rounded-full border border-dashed border-line bg-fill-1 py-0.5 pl-0.5 pr-2.5 text-xs text-fg-muted transition hover:border-brand-edge hover:bg-brand-soft hover:text-fg-strong disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Avatar user={u} size={20} />
                    <span>{u?.displayName || u?.email}</span>
                    <span className="hidden text-[10px] text-fg-faint sm:inline">· {s.reason}</span>
                    <span className="text-fg-faint group-hover:text-brand" aria-hidden>
                      +
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {visibleRecents.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                <History size={12} aria-hidden />
                Recent
              </span>
              {visibleRecents.map((g) => (
                <button
                  key={g.at}
                  type="button"
                  onClick={() => {
                    setNotice(null)
                    onChange(g.uids)
                  }}
                  title="Replace the current comparison with this group"
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-fill-1 px-2.5 py-1 text-xs text-fg-muted transition hover:bg-fill-2 hover:text-fg"
                >
                  {recentLabel(g)}
                  <span className="text-fg-faint">({g.uids.length})</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
