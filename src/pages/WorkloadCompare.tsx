import { useCallback, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw, Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useAllTeams } from '../hooks/useAllTeams'
import { useAllUsers } from '../hooks/useAllUsers'
import { useWorkloadTasks } from '../hooks/useWorkloadTasks'
import PeopleCompareBar from '../components/workload/PeopleCompareBar'
import PersonWorkloadCard from '../components/workload/PersonWorkloadCard'
import WorkloadTaskTable, { type WorkloadView } from '../components/workload/WorkloadTaskTable'
import { todayDateKey } from '../lib/duration'
import { resolveTaskStatusMeta } from '../lib/taskStatus'
import {
  DEFAULT_SORT,
  EMPTY_FILTER,
  buildMatrix,
  buildRows,
  filterRows,
  formatHoursCompact,
  groupRows,
  recommendPeople,
  resolveSelection,
  serializePeople,
  sortRows,
  summarizePerson,
  teamPeople,
  toCsv,
  type CompareBy,
  type Focus,
  type GroupBy,
  type PersonTasks,
  type RowFilter,
  type SortState,
} from '../lib/workloadDerive'
import { pushRecent, readRecents, type RecentGroup } from '../lib/workloadRecents'
import { workloadStore, type PersonRequest } from '../lib/workloadStore'

const VIEW_KEY = 'workload:view'

/**
 * Workload Compare — open work for a hand-picked set of people, side by side,
 * so whoever is delegating today can see who is overloaded, what is late and
 * who has room.
 *
 * The URL is the single source of truth for WHO is compared (`?people=`, or an
 * inbound `?team=` shortcut), same doctrine as Member Tasks: back/forward and
 * shared links work for free, and nothing mirrors a param into state.
 */
export default function WorkloadCompare() {
  const { user, profile, effectiveUid, effectiveProfile } = useAuth()
  const viewerUid = (__IS_SANDBOX__ ? (effectiveUid ?? user?.uid) : user?.uid) ?? null
  const viewer = (__IS_SANDBOX__ ? (effectiveProfile ?? profile) : profile) ?? null

  // Loaded once here and handed down as maps — never per card.
  const { users, loading: usersLoading } = useAllUsers()
  const { teams, loading: teamsLoading } = useAllTeams()
  const usersById = useMemo(() => new Map(users.map((u) => [u.uid, u])), [users])

  // ─── Selection (URL) ──────────────────────────────────────────────────────
  const [searchParams, setSearchParams] = useSearchParams()
  const peopleParam = searchParams.get('people')
  const teamParam = searchParams.get('team')
  const selection = useMemo(
    () => resolveSelection(peopleParam, teamParam, teams, usersById),
    [peopleParam, teamParam, teams, usersById],
  )

  const [recentsState, setRecentsState] = useState<{ uid: string | null; list: RecentGroup[] }>(() => ({
    uid: viewerUid,
    list: readRecents(viewerUid),
  }))
  const recents = recentsState.uid === viewerUid ? recentsState.list : readRecents(viewerUid)

  const [filter, setFilter] = useState<RowFilter>(EMPTY_FILTER)
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT)
  const [groupBy, setGroupBy] = useState<GroupBy>('person')
  // Side by side is the default; the choice is remembered on this device.
  const [view, setViewState] = useState<WorkloadView>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'compare'
    } catch {
      return 'compare'
    }
  })
  const setView = (v: WorkloadView) => {
    setViewState(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      // Storage blocked — the toggle still works for this visit.
    }
  }
  // Rows default to projects: "who is on what" is the first delegation question.
  const [compareBy, setCompareBy] = useState<CompareBy>('project')
  const [showSubmitted, setShowSubmitted] = useState(false)
  const [todayKey, setTodayKey] = useState(todayDateKey)
  const tableRef = useRef<HTMLDivElement>(null)

  const setSelection = useCallback(
    (next: string[]) => {
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev)
          // Any edit turns a ?team= shortcut into an explicit list, so someone
          // removed from the team's set stays removed.
          p.delete('team')
          if (next.length) p.set('people', serializePeople(next))
          else p.delete('people')
          return p
        },
        { replace: true },
      )
      if (next.length >= 2) setRecentsState({ uid: viewerUid, list: pushRecent(viewerUid, next) })
      setFilter((f) => (f.focus && !next.includes(f.focus.uid) ? { ...f, focus: null } : f))
    },
    [setSearchParams, viewerUid],
  )

  // ─── Data ─────────────────────────────────────────────────────────────────
  const ledTeamIdsByUid = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const t of teams) if (t.leadId) m.set(t.leadId, [...(m.get(t.leadId) ?? []), t.id])
    return m
  }, [teams])

  // Held back until teams load: a person's led teams are part of their fetch,
  // and asking before then would fetch everyone twice.
  const requests = useMemo<PersonRequest[]>(
    () => (teamsLoading ? [] : selection.map((uid) => ({ uid, ledTeamIds: ledTeamIdsByUid.get(uid) ?? [] }))),
    [teamsLoading, selection, ledTeamIdsByUid],
  )
  const { people, projectStatus, refresh } = useWorkloadTasks(requests, viewerUid)

  const byUid = useMemo(() => {
    const m = new Map<string, PersonTasks>()
    for (const uid of selection) {
      const tasks = people[uid]?.tasks
      if (tasks) m.set(uid, tasks)
    }
    return m
  }, [people, selection])

  const rows = useMemo(
    () => buildRows(selection, byUid, todayKey, { projectStatusById: projectStatus, showSubmitted }),
    [selection, byUid, todayKey, projectStatus, showSubmitted],
  )
  const summaries = useMemo(() => new Map(selection.map((uid) => [uid, summarizePerson(uid, rows)])), [selection, rows])

  const personName = useCallback(
    (uid: string) => {
      const u = usersById.get(uid)
      return u?.displayName || u?.email || 'Unknown user'
    },
    [usersById],
  )

  const visible = useMemo(() => filterRows(rows, filter), [rows, filter])
  const sorted = useMemo(() => sortRows(visible, sort, personName), [visible, sort, personName])
  const groups = useMemo(() => groupRows(sorted, groupBy, { selection, personName }), [sorted, groupBy, selection, personName])

  // Side by side: everyone selected gets a column, even with nothing in it —
  // unless a card figure is focused, which narrows to that one person.
  const focusUid = filter.focus?.uid ?? null
  const columns = useMemo(() => (focusUid ? [focusUid] : selection), [focusUid, selection])
  const matrix = useMemo(
    () => buildMatrix(sorted, compareBy, columns, (s) => resolveTaskStatusMeta(s).label),
    [sorted, compareBy, columns],
  )

  const suggestions = useMemo(
    () => recommendPeople(selection, viewer, users, teams),
    [selection, viewer, users, teams],
  )

  // Team-level totals for the summary line.
  const totals = useMemo(() => {
    let open = 0
    let overdue = 0
    let today = 0
    let unassigned = 0
    let estimated = 0
    for (const s of summaries.values()) {
      open += s.open.length
      overdue += s.overdue.length
      today += s.today.length
      unassigned += s.led.length
      estimated += s.estimatedMinutes
    }
    return { open, overdue, today, unassigned, estimated }
  }, [summaries])

  const selectedEntries = selection.map((uid) => people[uid]).filter(Boolean)
  const anyLoading = teamsLoading || selectedEntries.some((e) => e.loading)
  const oldestFetch = selectedEntries.reduce<number | null>(
    (min, e) => (e.fetchedAt == null ? min : min == null ? e.fetchedAt : Math.min(min, e.fetchedAt)),
    null,
  )

  // ─── Handlers ─────────────────────────────────────────────────────────────
  const onRefresh = () => {
    setTodayKey(todayDateKey())
    refresh()
  }

  const onFocus = (uid: string, focus: Focus) => {
    setFilter((f) =>
      f.focus?.uid === uid && f.focus.focus === focus ? { ...f, focus: null } : { ...f, focus: { uid, focus } },
    )
    // Bring the answer into view when it's below the fold.
    const el = tableRef.current
    if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const onExport = () => {
    const csv = toCsv(sorted, { personName, statusLabel: (s) => resolveTaskStatusMeta(s).label })
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `workload-${todayKey}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const starterTeams = useMemo(
    () =>
      [...teams]
        .map((t) => ({ team: t, size: teamPeople(t, usersById).length }))
        .filter((x) => x.size > 0)
        .sort((a, b) => b.size - a.size || a.team.name.localeCompare(b.team.name))
        .slice(0, 9),
    [teams, usersById],
  )

  return (
    // Full width on purpose (no max-w-7xl): every extra bit of room — a wider
    // window, or zooming out — fits more people across the cards and the grid.
    <main className="w-full px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-fg-faint">Admin</p>
          <h1 className="mt-1 text-2xl font-semibold text-fg-strong">Team Workload</h1>
          <p className="mt-2 max-w-3xl text-sm text-fg-subtle">
            Open work for several people, side by side. See who is stretched, what is late and who has room
            before you delegate today’s tasks.
          </p>
        </div>
        {selection.length > 0 && (
          <div className="flex items-center gap-3 text-xs text-fg-subtle">
            {oldestFetch != null && (
              <span title="Figures are a snapshot; refresh to re-check">
                Updated {new Date(oldestFetch).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={anyLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-fill-1 px-3 py-1.5 font-medium text-fg-muted transition hover:bg-fill-2 hover:text-fg disabled:opacity-60"
            >
              <RefreshCw size={13} aria-hidden className={anyLoading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
        )}
      </header>

      <PeopleCompareBar
        selection={selection}
        onChange={setSelection}
        users={users}
        usersById={usersById}
        usersLoading={usersLoading}
        teams={teams}
        suggestions={suggestions}
        recents={recents}
      />

      {selection.length === 0 && teamParam && peopleParam == null && teamsLoading ? (
        // A shared ?team= link resolves once teams load — don't flash the empty state.
        <div className="flex min-h-[30vh] items-center justify-center text-fg-subtle">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-line-strong border-t-fg-strong" />
        </div>
      ) : selection.length === 0 ? (
        <section className="mt-6 rounded-2xl border border-dashed border-line bg-card p-6 sm:p-10">
          <div className="mx-auto max-w-2xl text-center">
            <Users size={28} aria-hidden className="mx-auto text-fg-faint" />
            <h2 className="mt-3 text-lg font-medium text-fg">Pick who to compare</h2>
            <p className="mt-2 text-sm text-fg-subtle">
              Start with a whole team, then remove or add people. You’ll see each person’s open tasks, what’s
              overdue or due today, and one list of all their work.
            </p>
          </div>
          {starterTeams.length > 0 && (
            <div className="mx-auto mt-6 grid max-w-3xl gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {starterTeams.map(({ team, size }) => (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => setSelection(teamPeople(team, usersById))}
                  className="rounded-xl border border-line bg-fill-1 px-4 py-3 text-left transition hover:border-brand-edge hover:bg-brand-soft"
                >
                  <span className="block truncate text-sm font-medium text-fg-strong">{team.name}</span>
                  <span className="block truncate text-xs text-fg-subtle">
                    {size} {size === 1 ? 'person' : 'people'}
                    {team.leadId && usersById.get(team.leadId) ? ` · led by ${personName(team.leadId)}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* One-line picture of the whole group */}
          <p className="mt-6 text-sm text-fg-muted" aria-live="polite">
            <span className="font-semibold text-fg-strong">{selection.length}</span>{' '}
            {selection.length === 1 ? 'person' : 'people'} ·{' '}
            <span className="font-semibold text-fg-strong">{totals.open}</span> open tasks
            {totals.estimated > 0 && (
              <>
                {' '}· ≈ <span className="font-semibold text-fg-strong">{formatHoursCompact(totals.estimated)}</span>{' '}
                estimated
              </>
            )}
            {totals.overdue > 0 && (
              <>
                {' '}· <span className="font-semibold text-tone-danger-fg">{totals.overdue} overdue</span>
              </>
            )}
            {totals.today > 0 && (
              <>
                {' '}· <span className="font-semibold text-tone-warn-fg">{totals.today} due today</span>
              </>
            )}
            {totals.unassigned > 0 && (
              <>
                {' '}· {totals.unassigned} unassigned on their teams
              </>
            )}
          </p>

          {/* As many cards per row as fit at 15rem each — not a fixed 4. */}
          <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
            {selection.map((uid) => (
              <PersonWorkloadCard
                key={uid}
                uid={uid}
                user={usersById.get(uid)}
                usersLoading={usersLoading}
                teams={teams}
                entry={people[uid]}
                summary={summaries.get(uid) ?? summarizePerson(uid, [])}
                activeFocus={filter.focus?.uid === uid ? filter.focus.focus : null}
                onFocus={(f) => onFocus(uid, f)}
                onRemove={() => setSelection(selection.filter((u) => u !== uid))}
                onRetry={() => workloadStore.refresh([{ uid, ledTeamIds: ledTeamIdsByUid.get(uid) ?? [] }])}
              />
            ))}
          </div>

          <div ref={tableRef} className="mt-6 scroll-mt-20">
            <WorkloadTaskTable
              view={view}
              onView={setView}
              compareBy={compareBy}
              onCompareBy={setCompareBy}
              columns={columns}
              matrix={matrix}
              usersById={usersById}
              allRows={rows}
              groups={groups}
              visibleCount={visible.length}
              filter={filter}
              onFilter={setFilter}
              onClearFilter={() => setFilter(EMPTY_FILTER)}
              sort={sort}
              onSort={setSort}
              groupBy={groupBy}
              onGroupBy={setGroupBy}
              showSubmitted={showSubmitted}
              onShowSubmitted={setShowSubmitted}
              personName={personName}
              todayKey={todayKey}
              onOpenTask={(id) => workloadStore.watchTask(id)}
              onExport={onExport}
            />
          </div>
        </>
      )}
    </main>
  )
}
