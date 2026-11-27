import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Hourglass } from 'lucide-react'
import type { User } from '../../types/models'
import Avatar from '../ui/Avatar'
import { formatDuration } from '../../lib/duration'
import { resolveTaskStatusMeta } from '../../lib/taskStatus'
import {
  ROLE_LABEL,
  dueHint,
  formatDue,
  formatHoursCompact,
  rowEstimate,
  sumEstimates,
  type CompareBy,
  type MatrixRow,
  type WorkloadRow,
} from '../../lib/workloadDerive'

interface Props {
  /** People across the top, in card order. */
  columns: string[]
  matrix: MatrixRow[]
  by: CompareBy
  usersById: Map<string, User>
  personName: (uid: string) => string
  todayKey: string
  onOpenTask: (taskId: string) => void
}

/** Tasks shown per cell before "+N more" (which opens the whole row). */
const CELL_LIMIT = 4

// The card surface is translucent; sticky headers need an opaque fill or the
// scrolling cells show through. Card tint composited over the page surface.
const STICKY_BG = {
  background: 'linear-gradient(var(--color-card), var(--color-card)), var(--color-surface)',
} as const

const ROW_TONE = {
  danger: 'text-tone-danger-fg',
  warn: 'text-tone-warn-fg',
  none: 'text-fg-strong',
} as const

/**
 * The side-by-side view: one column per person, one row per due bucket (or
 * project / status), like a product comparison table. Reading ACROSS a row
 * answers "who has what in this slice" — an empty cell next to a full one is
 * exactly where a task can move. Scrolls sideways as people are added; the
 * person header and the row labels stay pinned.
 */
export default function WorkloadCompareMatrix({
  columns,
  matrix,
  by,
  usersById,
  personName,
  todayKey,
  onOpenTask,
}: Props) {
  const location = useLocation()
  const backgroundLocation =
    (location.state as { backgroundLocation?: typeof location } | null)?.backgroundLocation ?? location
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  // Per person: tasks shown in the grid, and the sum of their estimates.
  const totalsFor = (uid: string) => sumEstimates(matrix.flatMap((row) => row.cells.get(uid) ?? []))

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <div className="scrollbar-themed max-h-[78vh] overflow-auto">
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
        style={{ minWidth: `calc(7.5rem + ${columns.length} * 15rem)` }}
      >
        <thead>
          <tr>
            <th
              scope="col"
              style={STICKY_BG}
              className="sticky left-0 top-0 z-30 w-[7.5rem] border-b border-line px-3 py-2.5 text-left text-[11px] font-medium uppercase tracking-wider text-fg-subtle"
            >
              {by === 'due' ? 'Due' : by === 'project' ? 'Project' : 'Status'}
            </th>
            {columns.map((uid) => {
              const u = usersById.get(uid)
              const t = totalsFor(uid)
              const n = t.estimated + t.missing
              return (
                <th
                  key={uid}
                  scope="col"
                  style={STICKY_BG}
                  className="sticky top-0 z-20 border-b border-l border-line px-3 py-2.5 text-left font-normal"
                >
                  <span className="flex items-center gap-2">
                    <Avatar user={u} name={personName(uid)} size={24} />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-strong">
                      {personName(uid)}
                    </span>
                    <span
                      className="shrink-0 text-xs tabular-nums text-fg-subtle"
                      title={
                        t.minutes > 0
                          ? `${n} tasks · ≈ ${formatDuration(t.minutes)} estimated${
                              t.missing ? ` (${t.missing} not estimated)` : ''
                            }`
                          : `${n} tasks · none estimated`
                      }
                    >
                      {n}
                      {t.minutes > 0 && <span className="text-fg-faint"> · {formatHoursCompact(t.minutes)}</span>}
                    </span>
                  </span>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row) => (
            <tr key={row.key}>
              <th
                scope="row"
                style={STICKY_BG}
                className="sticky left-0 z-10 border-b border-line px-3 py-3 text-left align-top"
              >
                <span className={`block text-xs font-semibold leading-snug ${ROW_TONE[row.tone]}`}>{row.label}</span>
                <span className="mt-0.5 block text-[11px] font-normal tabular-nums text-fg-faint">
                  {row.total} {row.total === 1 ? 'task' : 'tasks'}
                </span>
              </th>
              {columns.map((uid) => {
                const cell = row.cells.get(uid) ?? []
                // Expansion is per ROW, not per cell: opening one person's
                // "+N more" makes the whole row taller anyway, so every other
                // person's hidden tasks in that row open into the same space.
                const open = expanded.has(row.key)
                const shown = open ? cell : cell.slice(0, CELL_LIMIT)
                return (
                  <td key={uid} className="border-b border-l border-line-subtle p-2 align-top">
                    {cell.length === 0 ? (
                      <span className="block px-1 py-1 text-xs text-fg-faint" aria-label="Nothing">
                        —
                      </span>
                    ) : (
                      <ul className="space-y-1.5">
                        {shown.map((r) => (
                          <TaskChip
                            key={r.key}
                            row={r}
                            by={by}
                            todayKey={todayKey}
                            backgroundLocation={backgroundLocation}
                            onOpenTask={onOpenTask}
                          />
                        ))}
                        {cell.length > CELL_LIMIT && (
                          <li>
                            <button
                              type="button"
                              onClick={() => toggle(row.key)}
                              title={
                                open
                                  ? `Collapse ${row.label} for everyone`
                                  : `Show all ${row.label} tasks for everyone`
                              }
                              className="px-1 text-[11px] font-medium text-brand hover:underline"
                            >
                              {open ? 'Show fewer' : `+${cell.length - CELL_LIMIT} more`}
                            </button>
                          </li>
                        )}
                      </ul>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TaskChip({
  row,
  by,
  todayKey,
  backgroundLocation,
  onOpenTask,
}: {
  row: WorkloadRow
  by: CompareBy
  todayKey: string
  backgroundLocation: unknown
  onOpenTask: (taskId: string) => void
}) {
  const { task } = row
  const status = resolveTaskStatusMeta(task.status)
  const hint = dueHint(task, todayKey)
  return (
    <li className="rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-2 transition hover:border-line hover:bg-fill-2">
      <Link
        to={`/tasks/${task.id}`}
        state={{ backgroundLocation }}
        onClick={() => onOpenTask(task.id)}
        className="line-clamp-2 text-[13px] font-medium leading-snug text-fg transition hover:text-brand hover:underline"
        title={task.title}
      >
        {task.title}
      </Link>
      {/* One quiet line: whatever the row itself doesn't already say. */}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-subtle">
        {by !== 'status' && (
          <span className="inline-flex items-center gap-1">
            <span className={`h-1.5 w-1.5 rounded-full ${status.dotCls}`} aria-hidden />
            {status.label}
          </span>
        )}
        {by !== 'project' && <span className="max-w-full truncate">{task.projectTitle ?? '—'}</span>}
        {hint && (
          <span
            className={
              row.bucket === 'overdue'
                ? 'font-medium text-tone-danger-fg'
                : row.bucket === 'today'
                  ? 'font-medium text-tone-warn-fg'
                  : ''
            }
            title={`Due ${formatDue(task)}`}
          >
            {row.bucket === 'week' || row.bucket === 'later' ? formatDue(task) : hint}
          </span>
        )}
        {task.priority === 'high' && <span className="font-medium text-tone-danger-fg">High</span>}
        {rowEstimate(row) != null && (
          <span className="inline-flex items-center gap-0.5 tabular-nums" title="Estimated effort">
            <Hourglass size={10} aria-hidden />
            {formatDuration(rowEstimate(row) ?? 0)}
          </span>
        )}
      </div>
      {row.role !== 'assigned' && (
        <div className="mt-1 inline-block rounded bg-tone-accent-bg px-1 text-[10px] text-tone-accent-fg">
          {ROLE_LABEL[row.role]}
        </div>
      )}
    </li>
  )
}
