/**
 * Pure derivations behind the My Tasks surface (/me and /admin/member-tasks).
 *
 * Everything here works off arrays the hooks already streamed — no Firestore
 * reads, no re-queries. The tiles, charts and their drill-down panels all read
 * from the SAME array produced here, so a number and the list behind it can
 * never disagree (same doctrine as timeReport.ts).
 */

import type { Project, Task } from '../types/models'
import { isTerminal } from './taskStatus'
import { parseDateKey, shiftDateKey, todayDateKey } from './duration'

export type ProjectBucket = {
  projectId: string
  projectTitle: string
  teams: Map<string, TeamBucket>
}
export type TeamBucket = {
  teamId: string
  teamName: string
  tasks: Task[]
}

/** Adds project display titles from the project list already loaded by the view. */
export function attachProjectTitles(tasks: Task[], projects: Pick<Project, 'id' | 'title'>[]): Task[] {
  const titleById = new Map(projects.map((project) => [project.id, project.title]))
  return tasks.map((task) => ({
    ...task,
    projectTitle: titleById.get(task.projectId) ?? task.projectTitle,
  }))
}

export function groupByProjectTeam(tasks: Task[]): ProjectBucket[] {
  const projects = new Map<string, ProjectBucket>()
  for (const t of tasks) {
    let p = projects.get(t.projectId)
    if (!p) {
      p = {
        projectId: t.projectId,
        projectTitle: t.projectTitle ?? '(Untitled project)',
        teams: new Map(),
      }
      projects.set(t.projectId, p)
    }
    let tm = p.teams.get(t.teamId)
    if (!tm) {
      tm = {
        teamId: t.teamId,
        teamName: t.teamName ?? '(Untitled team)',
        tasks: [],
      }
      p.teams.set(t.teamId, tm)
    }
    tm.tasks.push(t)
  }
  return Array.from(projects.values())
}

/**
 * Concatenates task lists, keeping the FIRST occurrence of each id.
 *
 * The two /me streams overlap: a task on a team you lead that is also assigned
 * to you arrives from both useMyTasks and useMyLedTeamTasks. Before this, the
 * charts and the overdue number counted it twice.
 */
export function mergeUniqueById(...lists: Task[][]): Task[] {
  const seen = new Set<string>()
  const out: Task[] = []
  for (const list of lists) {
    for (const t of list) {
      if (seen.has(t.id)) continue
      seen.add(t.id)
      out.push(t)
    }
  }
  return out
}

/**
 * Past its due date and still live. Terminal (done/cancelled) is never overdue
 * however late it landed — status semantics stay in taskStatus.ts.
 * `nowMs` is injectable so callers can freeze the clock (tests, one shared
 * timestamp across a whole render).
 */
export function isOverdueTask(t: Task, nowMs: number = Date.now()): boolean {
  if (isTerminal(t.status)) return false
  if (!t.dueDate) return false
  return t.dueDate.toDate().getTime() < nowMs
}

/**
 * Is this task on a project that has been submitted? Such work is off the
 * person's plate, so My Tasks / Member Tasks and Workload Compare all hide it by
 * default. Fails open: a project missing from the map (still loading, deleted)
 * keeps its tasks visible. One definition so the pages can't count differently.
 */
export function isOnSubmittedProject(
  t: Pick<Task, 'projectId'>,
  projectStatusById: Map<string, string>,
): boolean {
  return projectStatusById.get(t.projectId) === 'submitted'
}

// ─── "Show completed" time window ────────────────────────────────────────────

/**
 * How far back "Show completed" reaches. A preset, or a day the viewer picked.
 * Without a window the toggle dumped a person's entire finished history into
 * the lists — years of it — when the question is nearly always "what got done
 * lately?".
 */
export type CompletedRange = '7d' | '30d' | 'month' | 'all' | { since: string }

export const DEFAULT_COMPLETED_RANGE: CompletedRange = '7d'

export const COMPLETED_PRESETS: { value: Exclude<CompletedRange, { since: string }>; label: string }[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' },
  { value: 'all', label: 'All time' },
]

/**
 * The first calendar day (local, 'YYYY-MM-DD') the range includes, or null for
 * "all time". "Last 7 days" counts today as day one, so it starts 6 days back.
 */
export function completedSinceKey(range: CompletedRange, todayKey: string = todayDateKey()): string | null {
  if (typeof range === 'object') return parseDateKey(range.since) ? range.since : null
  switch (range) {
    case '7d':
      return shiftDateKey(todayKey, -6)
    case '30d':
      return shiftDateKey(todayKey, -29)
    case 'month':
      return `${todayKey.slice(0, 7)}-01`
    case 'all':
      return null
  }
}

/**
 * When a finished task was finished. `completedAt` is stamped only on Done, so
 * a cancelled task (and a legacy Done doc that predates the stamp) falls back
 * to its last update — for a terminal task that is the moment it was closed,
 * or later if someone has touched it since.
 */
export function finishedAtMs(t: Pick<Task, 'completedAt' | 'updatedAt'>): number {
  return (t.completedAt ?? t.updatedAt)?.toDate().getTime() ?? 0
}

/**
 * The list filter behind "Show completed": open work always stays; finished
 * work (done or cancelled) shows only when asked for, and only if it was
 * finished on or after `sinceKey` (local midnight of that day). null = no limit.
 */
export function filterCompleted(tasks: Task[], showCompleted: boolean, sinceKey: string | null): Task[] {
  if (!showCompleted) return tasks.filter((t) => !isTerminal(t.status))
  const sinceMs = sinceKey ? (parseDateKey(sinceKey)?.getTime() ?? null) : null
  if (sinceMs == null) return tasks
  return tasks.filter((t) => !isTerminal(t.status) || finishedAtMs(t) >= sinceMs)
}

export interface ProjectTaskCount {
  projectId: string
  projectTitle: string
  tasks: Task[]
}

export interface TasksByProjectOptions {
  limit?: number
  /**
   * Count finished work too. Off by default: a wrapped-up project would
   * otherwise top the chart forever. The /me surface turns it on with the
   * "Show completed" toggle, so the chart matches the lists beside it.
   */
  includeCompleted?: boolean
}

/**
 * Work per project, biggest pile first — answers "which project is all this
 * on". Open-only unless told otherwise; the result is capped so the bar chart
 * stays readable, and each row carries its own tasks for the drill-down.
 */
export function tasksByProject(
  tasks: Task[],
  { limit = 8, includeCompleted = false }: TasksByProjectOptions = {},
): ProjectTaskCount[] {
  const byProject = new Map<string, ProjectTaskCount>()
  for (const t of tasks) {
    if (!includeCompleted && isTerminal(t.status)) continue
    let row = byProject.get(t.projectId)
    if (!row) {
      row = {
        projectId: t.projectId,
        projectTitle: t.projectTitle ?? '(Untitled project)',
        tasks: [],
      }
      byProject.set(t.projectId, row)
    }
    row.tasks.push(t)
  }
  return Array.from(byProject.values())
    .sort((a, b) => b.tasks.length - a.tasks.length || a.projectTitle.localeCompare(b.projectTitle))
    .slice(0, limit)
}
