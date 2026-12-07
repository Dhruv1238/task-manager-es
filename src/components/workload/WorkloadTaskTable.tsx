import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowUp, ChevronDown, Columns3, Download, List, SlidersHorizontal, X } from 'lucide-react'
import type { TaskPriority, TaskStatus, User } from '../../types/models'
import Dropdown from '../ui/Dropdown'
import WorkloadCompareMatrix from './WorkloadCompareMatrix'
import TaskStatusPill from '../tasks/TaskStatusPill'
import { PRIORITY_COLOR, PRIORITY_LABEL } from '../charts/chartTheme'
import { resolveTaskStatusMeta } from '../../lib/taskStatus'
import { formatDuration } from '../../lib/duration'
import {
  OPEN_STATUS_IDS,
  DUE_BUCKET_LABEL,
  DUE_BUCKET_ORDER,
  FOCUS_LABEL,
  ROLE_LABEL,
  dueHint,
  formatDue,
  formatHoursCompact,
  formatStamp,
  isFilterActive,
  projectOptions,
  rowEstimate,
  sumEstimates,
  type CompareBy,
  type DueBucket,
  type MatrixRow,
  type GroupBy,
  type RowFilter,
  type RowGroup,
  type SortKey,
  type SortState,
  type WorkloadRow,
} from '../../lib/workloadDerive'

export type WorkloadView = 'compare' | 'list'

interface Props {
  /** Side-by-side columns per person, or one flat sortable list. */
  view: WorkloadView
  onView: (v: WorkloadView) => void
  /** Side-by-side only: what the rows are, the people across the top, the grid. */
  compareBy: CompareBy
  onCompareBy: (c: CompareBy) => void
  columns: string[]
  matrix: MatrixRow[]
  usersById: Map<string, User>
  /** Every row before filtering — feeds the filter options. */
  allRows: WorkloadRow[]
  groups: RowGroup[]
  visibleCount: number
  filter: RowFilter
  onFilter: (next: RowFilter) => void
  onClearFilter: () => void
  sort: SortState
  onSort: (next: SortState) => void
  groupBy: GroupBy
  onGroupBy: (g: GroupBy) => void
  showSubmitted: boolean
  onShowSubmitted: (v: boolean) => void
  personName: (uid: string) => string
  todayKey: string
  onOpenTask: (taskId: string) => void
  onExport: () => void
}

const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: 'person', label: 'Person' },
  { value: 'project', label: 'Project' },
  { value: 'due', label: 'Due date' },
  { value: 'none', label: 'None' },
]

const COMPARE_OPTIONS: { value: CompareBy; label: string }[] = [
  { value: 'project', label: 'Project' },
  { value: 'due', label: 'Due date' },
  { value: 'status', label: 'Status' },
]

const PAGE = 25

/**
 * Everyone's open work in one place, two ways:
 *  - Side by side (default): a column per person, rows by due date / project /
 *    status — read across to see who has what in the same slice.
 *  - List: one flat, sortable table for scanning and exporting.
 * Search and filters apply to both. Clicking a task opens it as a modal.
 */
export default function WorkloadTaskTable({
  view,
  onView,
  compareBy,
  onCompareBy,
  columns,
  matrix,
  usersById,
  allRows,
  groups,
  visibleCount,
  filter,
  onFilter,
  onClearFilter,
  sort,
  onSort,
  groupBy,
  onGroupBy,
  showSubmitted,
  onShowSubmitted,
  personName,
  todayKey,
  onOpenTask,
  onExport,
}: Props) {
  const location = useLocation()
  const backgroundLocation =
    (location.state as { backgroundLocation?: typeof location } | null)?.backgroundLocation ?? location
  const [moreOpen, setMoreOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const projects = useMemo(() => projectOptions(allRows), [allRows])
  // Only statuses that actually occur — no tech-set options for a team that
  // doesn't use them, and never an option that would empty the table.
  const statuses = useMemo(() => {
    const present = new Set(allRows.map((r) => r.task.status))
    return OPEN_STATUS_IDS.filter((s) => present.has(s))
  }, [allRows])
  const advancedCount =
    (filter.status !== 'all' ? 1 : 0) +
    (filter.projectId !== 'all' ? 1 : 0) +
    (filter.priority !== 'all' ? 1 : 0) +
    (filter.due !== 'all' ? 1 : 0) +
    (filter.estimate !== 'all' ? 1 : 0) +
    (!filter.includeIndirect ? 1 : 0) +
    (showSubmitted ? 1 : 0)
  const showPerson = groupBy !== 'person'
  const total = allRows.length

  const toggleSet = (set: Set<string>, key: string) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }

  const header = (key: SortKey, label: string, className = '') => {
    const active = sort.key === key
    return (
      <th scope="col" className={`px-3 py-2 text-left font-medium ${className}`}>
        <button
          type="button"
          onClick={() =>
            onSort(active ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'updated' || key === 'created' ? 'desc' : 'asc' })
          }
          className={`inline-flex items-center gap-1 transition hover:text-fg ${active ? 'text-fg' : ''}`}
          aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
        >
          {label}
          {active && (sort.dir === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
        </button>
      </th>
    )
  }

  return (
    <section className="rounded-2xl border border-line bg-card" aria-label="Tasks">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3 sm:p-4">
        <h2 className="mr-auto text-sm font-semibold text-fg-strong">
          Tasks{' '}
          <span className="font-normal text-fg-subtle">
            {visibleCount === total ? total : `${visibleCount} of ${total}`}
          </span>
        </h2>
        <input
          type="search"
          value={filter.search}
          onChange={(e) => onFilter({ ...filter, search: e.target.value })}
          placeholder="Search tasks, projects…"
          aria-label="Search tasks"
          className="w-full rounded-lg border border-line bg-fill-2 px-3 py-1.5 text-sm text-fg outline-none placeholder:text-fg-faint focus:border-brand-edge focus:ring-2 focus:ring-brand-ring sm:w-56"
        />
        <div className="inline-flex rounded-lg border border-line bg-fill-1 p-0.5" role="group" aria-label="View">
          <button
            type="button"
            onClick={() => onView('compare')}
            aria-pressed={view === 'compare'}
            title="A column per person — compare the same slice of everyone's work"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition ${
              view === 'compare' ? 'bg-fill-4 font-medium text-fg' : 'text-fg-subtle hover:text-fg'
            }`}
          >
            <Columns3 size={13} aria-hidden />
            Side by side
          </button>
          <button
            type="button"
            onClick={() => onView('list')}
            aria-pressed={view === 'list'}
            title="One sortable list of every task"
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition ${
              view === 'list' ? 'bg-fill-4 font-medium text-fg' : 'text-fg-subtle hover:text-fg'
            }`}
          >
            <List size={13} aria-hidden />
            List
          </button>
        </div>
        <div className="inline-flex items-center gap-1.5">
          <span className="text-[11px] text-fg-faint">{view === 'compare' ? 'Rows' : 'Group'}</span>
          <div
            className="inline-flex rounded-lg border border-line bg-fill-1 p-0.5"
            role="group"
            aria-label={view === 'compare' ? 'Rows' : 'Group by'}
          >
            {view === 'compare'
              ? COMPARE_OPTIONS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => onCompareBy(c.value)}
                    aria-pressed={compareBy === c.value}
                    className={`rounded-md px-2.5 py-1 text-xs transition ${
                      compareBy === c.value ? 'bg-fill-4 font-medium text-fg' : 'text-fg-subtle hover:text-fg'
                    }`}
                  >
                    {c.label}
                  </button>
                ))
              : GROUP_OPTIONS.map((g) => (
                  <button
                    key={g.value}
                    type="button"
                    onClick={() => onGroupBy(g.value)}
                    aria-pressed={groupBy === g.value}
                    className={`rounded-md px-2.5 py-1 text-xs transition ${
                      groupBy === g.value ? 'bg-fill-4 font-medium text-fg' : 'text-fg-subtle hover:text-fg'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMoreOpen((o) => !o)}
          aria-expanded={moreOpen}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition ${
            advancedCount > 0
              ? 'border-brand-edge bg-brand-soft text-fg-strong'
              : 'border-line bg-fill-1 text-fg-muted hover:bg-fill-2'
          }`}
        >
          <SlidersHorizontal size={13} aria-hidden />
          Filters{advancedCount > 0 ? ` · ${advancedCount}` : ''}
        </button>
        <button
          type="button"
          onClick={onExport}
          disabled={visibleCount === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-fill-1 px-2.5 py-1.5 text-xs text-fg-muted transition hover:bg-fill-2 disabled:cursor-not-allowed disabled:opacity-50"
          title="Download the tasks shown as a spreadsheet"
        >
          <Download size={13} aria-hidden />
          CSV
        </button>
      </div>

      {/* Secondary filters */}
      {moreOpen && (
        <div className="grid gap-3 border-b border-line bg-fill-1 p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-5">
          <FilterField label="Status">
            <Dropdown
              value={filter.status}
              onChange={(v) => onFilter({ ...filter, status: v as TaskStatus | 'all' })}
              options={[
                { value: 'all', label: 'Any status' },
                ...statuses.map((s) => ({ value: s, label: resolveTaskStatusMeta(s).label })),
              ]}
            />
          </FilterField>
          <FilterField label="Project">
            <Dropdown
              value={filter.projectId}
              onChange={(v) => onFilter({ ...filter, projectId: v })}
              searchable={projects.length > 8}
              options={[{ value: 'all', label: 'Any project' }, ...projects.map((p) => ({ value: p.id, label: p.title }))]}
            />
          </FilterField>
          <FilterField label="Priority">
            <Dropdown
              value={filter.priority}
              onChange={(v) => onFilter({ ...filter, priority: v as TaskPriority | 'all' })}
              options={[
                { value: 'all', label: 'Any priority' },
                { value: 'high', label: 'High' },
                { value: 'medium', label: 'Medium' },
                { value: 'low', label: 'Low' },
              ]}
            />
          </FilterField>
          <FilterField label="Due">
            <Dropdown
              value={filter.due}
              onChange={(v) => onFilter({ ...filter, due: v as DueBucket | 'all' })}
              options={[
                { value: 'all', label: 'Any time' },
                ...DUE_BUCKET_ORDER.map((b) => ({ value: b, label: DUE_BUCKET_LABEL[b] })),
              ]}
            />
          </FilterField>
          <FilterField label="Estimate">
            <Dropdown
              value={filter.estimate}
              onChange={(v) => onFilter({ ...filter, estimate: v === 'missing' ? 'missing' : 'all' })}
              options={[
                { value: 'all', label: 'Any' },
                { value: 'missing', label: 'Not estimated' },
              ]}
            />
          </FilterField>
          <label className="flex items-start gap-2 text-xs text-fg-muted sm:col-span-2">
            <input
              type="checkbox"
              checked={filter.includeIndirect}
              onChange={(e) => onFilter({ ...filter, includeIndirect: e.target.checked })}
              className="mt-0.5 accent-[var(--color-brand)]"
            />
            <span>
              Include work they aren’t assigned to
              <span className="block text-fg-faint">Unassigned tasks on teams they lead, and reviews waiting on them</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs text-fg-muted sm:col-span-2">
            <input
              type="checkbox"
              checked={showSubmitted}
              onChange={(e) => onShowSubmitted(e.target.checked)}
              className="mt-0.5 accent-[var(--color-brand)]"
            />
            <span>
              Show tasks on submitted projects
              <span className="block text-fg-faint">Hidden by default, as on Member Tasks — the work is off their plate</span>
            </span>
          </label>
        </div>
      )}

      {/* What is narrowing the list right now */}
      {isFilterActive(filter) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs sm:px-4">
          {filter.focus && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-edge bg-brand-soft py-0.5 pl-2.5 pr-1 text-fg-strong">
              {personName(filter.focus.uid)} · {FOCUS_LABEL[filter.focus.focus]}
              <button
                type="button"
                onClick={() => onFilter({ ...filter, focus: null })}
                className="rounded-full p-0.5 hover:bg-fill-3"
                aria-label="Stop focusing on this person"
              >
                <X size={12} aria-hidden />
              </button>
            </span>
          )}
          <button type="button" onClick={onClearFilter} className="text-fg-subtle underline-offset-2 hover:text-fg hover:underline">
            Clear filters
          </button>
        </div>
      )}

      {visibleCount === 0 ? (
        <div className="px-4 py-12 text-center text-sm text-fg-subtle">
          {total === 0 ? 'No open tasks for the people selected. Plenty of room to delegate.' : 'No tasks match these filters.'}
        </div>
      ) : view === 'compare' ? (
        <WorkloadCompareMatrix
          columns={columns}
          matrix={matrix}
          by={compareBy}
          usersById={usersById}
          personName={personName}
          todayKey={todayKey}
          onOpenTask={onOpenTask}
        />
      ) : (
        <div className="scrollbar-themed overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead className="text-xs text-fg-subtle">
              <tr className="border-b border-line">
                {header('title', 'Task', 'w-[34%]')}
                {showPerson && header('person', 'Person')}
                {header('project', 'Project')}
                {header('status', 'Status')}
                {header('priority', 'Priority')}
                {header('due', 'Due')}
                {header('estimate', 'Estimate')}
                {header('created', 'Created', 'hidden md:table-cell')}
                {header('updated', 'Updated', 'hidden xl:table-cell')}
              </tr>
            </thead>
            {groups.map((g) => {
              const isCollapsed = collapsed.has(g.key)
              const showAll = expanded.has(g.key)
              const shown = showAll ? g.rows : g.rows.slice(0, PAGE)
              const overdue = g.rows.filter((r) => r.bucket === 'overdue').length
              const colSpan = showPerson ? 9 : 8
              const groupEstimate = sumEstimates(g.rows)
              return (
                <tbody key={g.key} className="border-b border-line last:border-0">
                  {groupBy !== 'none' && (
                    <tr className="bg-fill-1">
                      <th scope="rowgroup" colSpan={colSpan} className="px-3 py-2 text-left">
                        <button
                          type="button"
                          onClick={() => setCollapsed((s) => toggleSet(s, g.key))}
                          aria-expanded={!isCollapsed}
                          className="inline-flex items-center gap-2 text-xs font-semibold text-fg-strong"
                        >
                          <ChevronDown size={14} aria-hidden className={`transition ${isCollapsed ? '-rotate-90' : ''}`} />
                          {g.label}
                          <span className="font-normal text-fg-subtle">{g.rows.length}</span>
                          {groupEstimate.minutes > 0 && (
                            <span
                              className="font-normal tabular-nums text-fg-subtle"
                              title={
                                groupEstimate.missing
                                  ? `${groupEstimate.missing} of these tasks are not estimated`
                                  : 'All of these tasks are estimated'
                              }
                            >
                              · ≈ {formatHoursCompact(groupEstimate.minutes)}
                            </span>
                          )}
                          {overdue > 0 && groupBy !== 'due' && (
                            <span className="rounded-full bg-tone-danger-bg px-1.5 font-medium text-tone-danger-fg">
                              {overdue} overdue
                            </span>
                          )}
                        </button>
                      </th>
                    </tr>
                  )}
                  {!isCollapsed &&
                    shown.map((r) => {
                      const hint = dueHint(r.task, todayKey)
                      return (
                        <tr key={r.key} className="border-t border-line-subtle align-top transition hover:bg-fill-1">
                          <td className="px-3 py-2.5">
                            <Link
                              to={`/tasks/${r.task.id}`}
                              state={{ backgroundLocation }}
                              onClick={() => onOpenTask(r.task.id)}
                              className="font-medium text-fg transition hover:text-brand hover:underline"
                            >
                              {r.task.title}
                            </Link>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-subtle">
                              {r.task.kind && r.task.kind !== 'task' && (
                                <span className="rounded bg-fill-3 px-1 capitalize text-fg-muted">{r.task.kind}</span>
                              )}
                              {r.task.parentTitle && <span className="truncate">in {r.task.parentTitle}</span>}
                              {r.role !== 'assigned' && (
                                <span className="rounded bg-tone-accent-bg px-1 text-tone-accent-fg">{ROLE_LABEL[r.role]}</span>
                              )}
                            </div>
                          </td>
                          {showPerson && <td className="whitespace-nowrap px-3 py-2.5 text-fg-muted">{personName(r.uid)}</td>}
                          <td className="px-3 py-2.5">
                            <Link
                              to={`/projects/${r.task.projectId}`}
                              className="text-fg-muted transition hover:text-fg hover:underline"
                            >
                              {r.task.projectTitle ?? '—'}
                            </Link>
                            {r.task.teamName && <div className="text-[11px] text-fg-subtle">{r.task.teamName}</div>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <TaskStatusPill status={r.task.status} />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs text-fg-muted">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ background: PRIORITY_COLOR[r.task.priority] ?? PRIORITY_COLOR.medium }}
                                aria-hidden
                              />
                              {PRIORITY_LABEL[r.task.priority] ?? r.task.priority}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                            <div className="text-fg-muted">{formatDue(r.task)}</div>
                            {hint && (
                              <div
                                className={
                                  r.bucket === 'overdue'
                                    ? 'font-medium text-tone-danger-fg'
                                    : r.bucket === 'today'
                                      ? 'font-medium text-tone-warn-fg'
                                      : 'text-fg-faint'
                                }
                              >
                                {hint}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums">
                            {rowEstimate(r) != null ? (
                              <span className="text-fg-muted">{formatDuration(rowEstimate(r) ?? 0)}</span>
                            ) : (
                              <span className="text-fg-faint" title="Not estimated — open the task to add one">
                                —
                              </span>
                            )}
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-fg-subtle md:table-cell">
                            {formatStamp(r.task.createdAt)}
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-fg-subtle xl:table-cell">
                            {formatStamp(r.task.updatedAt)}
                          </td>
                        </tr>
                      )
                    })}
                  {!isCollapsed && g.rows.length > PAGE && (
                    <tr>
                      <td colSpan={colSpan} className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => setExpanded((s) => toggleSet(s, g.key))}
                          className="text-xs font-medium text-brand hover:underline"
                        >
                          {showAll ? 'Show fewer' : `Show ${g.rows.length - PAGE} more`}
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              )
            })}
          </table>
        </div>
      )}
      {view === 'list' ? (
        <p className="border-t border-line-subtle px-4 py-2 text-[11px] text-fg-faint">
          “Created” is when the task was made; tasks don’t record when they were (re)assigned.
        </p>
      ) : (
        visibleCount > 0 && (
          <p className="border-t border-line-subtle px-4 py-2 text-[11px] text-fg-faint">
            Read across a row to compare people. Scroll sideways for more; an empty cell is room to delegate.
          </p>
        )
      )}
    </section>
  )
}

function FilterField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-fg-subtle">{label}</span>
      {children}
    </div>
  )
}
