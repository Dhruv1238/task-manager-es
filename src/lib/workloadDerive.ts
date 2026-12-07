/**
 * Pure derivations behind Workload Compare (/admin/workload).
 *
 * No Firestore here: the store hands over plain Task arrays and everything the
 * page shows — card numbers, table rows, groups, CSV — is computed from them.
 * Same doctrine as myTasksDerive.ts: every number on a card is the `.length` of
 * an array, and clicking it filters the table to exactly that array.
 */

import type { Task, TaskPriority, TaskStatus, Team, User } from '../types/models'
import { TASK_STATUS_META, isReviewStatus, isTerminal } from './taskStatus'
import { normalizeEstimate, shiftDateKey } from './duration'
import { isOnSubmittedProject } from './myTasksDerive'

// ─── Selection ───────────────────────────────────────────────────────────────

/** Hard cap on people compared at once — beyond this the cards stop scanning. */
export const MAX_PEOPLE = 12

/**
 * Every non-terminal status, flag-INDEPENDENT on purpose: with the tech set off,
 * a leftover dev_done / in_uat / ready_for_prod task is still open work and must
 * still be fetched. Display folds it via bucketForActiveSet.
 */
export const OPEN_STATUS_IDS: TaskStatus[] = (Object.keys(TASK_STATUS_META) as TaskStatus[]).filter(
  (s) => !isTerminal(s),
)

export function isActiveUser(u: Pick<User, 'status'> | null | undefined): boolean {
  return !!u && u.status !== 'deactivated'
}

/** `?people=a,b,c` → ['a','b','c']: trimmed, de-duplicated, capped. */
export function parsePeopleParam(raw: string | null | undefined): string[] {
  if (!raw) return []
  const out: string[] = []
  for (const part of raw.split(',')) {
    const uid = part.trim()
    if (!uid || out.includes(uid)) continue
    out.push(uid)
    if (out.length >= MAX_PEOPLE) break
  }
  return out
}

export function serializePeople(uids: string[]): string {
  return parsePeopleParam(uids.join(',')).join(',')
}

/**
 * A team's people in reading order: lead first, then members as stored.
 * Deactivated members are dropped when their user doc is known (a team roster
 * often still lists people who have left); unknown uids are kept so nothing is
 * silently lost while the directory loads.
 */
export function teamPeople(team: Team, usersById: Map<string, User>): string[] {
  const out: string[] = []
  for (const uid of [team.leadId, ...(team.memberIds ?? [])]) {
    if (!uid || out.includes(uid)) continue
    const u = usersById.get(uid)
    if (u && !isActiveUser(u)) continue
    out.push(uid)
  }
  return out
}

/**
 * Append people to a selection without duplicates, up to MAX_PEOPLE.
 * `overflow` is whatever did not fit, so the caller can say so.
 */
export function addPeople(current: string[], toAdd: string[]): { next: string[]; overflow: string[] } {
  const next = [...current]
  const overflow: string[] = []
  for (const uid of toAdd) {
    if (next.includes(uid)) continue
    if (next.length >= MAX_PEOPLE) overflow.push(uid)
    else next.push(uid)
  }
  return { next, overflow }
}

/**
 * The selection the page shows. `?people=` wins whenever present; `?team=` is
 * an inbound shortcut only ("open this team"), expanded to its people. The page
 * rewrites it to `?people=` on the first edit, so a removed member stays removed.
 */
export function resolveSelection(
  peopleParam: string | null,
  teamParam: string | null,
  teams: Team[],
  usersById: Map<string, User>,
): string[] {
  if (peopleParam != null) return parsePeopleParam(peopleParam)
  if (!teamParam) return []
  const team = teams.find((t) => t.id === teamParam)
  return team ? teamPeople(team, usersById).slice(0, MAX_PEOPLE) : []
}

// ─── Suggestions ─────────────────────────────────────────────────────────────

export interface Suggestion {
  uid: string
  reason: string
}

export function firstName(u: Pick<User, 'displayName' | 'email'> | null | undefined): string {
  return u?.displayName?.trim().split(/\s+/)[0] || u?.email?.split('@')[0] || 'Unknown'
}

function teamsOf(uid: string, teams: Team[]): Team[] {
  return teams.filter((t) => t.leadId === uid || (t.memberIds ?? []).includes(uid))
}

/**
 * "Who else should I look at?" — computed from the user and team lists the page
 * already holds; costs no reads.
 *
 *  1. Another account with the same email as someone selected (the Google
 *     sign-in bridge can split one person across two uids — their tasks too).
 *  2. People who share teams with the selection, most shared teams first; a
 *     team's lead gets a small boost (they own its unassigned work).
 *  3. Nothing selected: the viewer's own teammates, or — for a viewer on no team,
 *     which is typical for leadership — every team's lead.
 *
 * Deactivated users, the current selection and (when nothing is selected) the
 * viewer themselves are never suggested.
 */
export function recommendPeople(
  selection: string[],
  viewer: User | null,
  users: User[],
  teams: Team[],
  limit = 8,
): Suggestion[] {
  const usersById = new Map(users.map((u) => [u.uid, u]))
  const chosen = new Set(selection)
  const scored = new Map<string, { score: number; reason: string }>()

  const offer = (uid: string, score: number, reason: string) => {
    if (chosen.has(uid)) return
    const u = usersById.get(uid)
    if (!u || !isActiveUser(u)) return
    const prev = scored.get(uid)
    if (!prev) scored.set(uid, { score, reason })
    else prev.score += score // keep the first (strongest-ordered) reason
  }

  if (selection.length > 0) {
    // 1. Same-email twins.
    for (const uid of selection) {
      const email = usersById.get(uid)?.email?.trim().toLowerCase()
      if (!email) continue
      for (const u of users) {
        if (u.uid !== uid && u.email?.trim().toLowerCase() === email) {
          offer(u.uid, 1000, 'Same email, second account')
        }
      }
    }
    // 2. Shared teams. A team counts once however many selected people are on it.
    const relevant = new Map<string, Team>()
    for (const uid of selection) for (const t of teamsOf(uid, teams)) relevant.set(t.id, t)
    for (const t of relevant.values()) {
      for (const uid of [t.leadId, ...(t.memberIds ?? [])]) {
        if (!uid) continue
        const isLead = uid === t.leadId
        offer(uid, 10 + (isLead ? 3 : 0), isLead ? `Leads ${t.name}` : `Same team · ${t.name}`)
      }
    }
  } else if (viewer) {
    const mine = teamsOf(viewer.uid, teams)
    if (mine.length > 0) {
      for (const t of mine) {
        for (const uid of [t.leadId, ...(t.memberIds ?? [])]) {
          if (uid && uid !== viewer.uid) offer(uid, 10, `Your team · ${t.name}`)
        }
      }
    } else {
      for (const t of teams) {
        if (t.leadId && t.leadId !== viewer.uid) offer(t.leadId, 10, `Leads ${t.name}`)
      }
    }
  }

  return Array.from(scored.entries())
    .sort(
      ([a, x], [b, y]) =>
        y.score - x.score ||
        (usersById.get(a)?.displayName ?? '').localeCompare(usersById.get(b)?.displayName ?? ''),
    )
    .slice(0, limit)
    .map(([uid, { reason }]) => ({ uid, reason }))
}

// ─── Due dates ───────────────────────────────────────────────────────────────

export type DueBucket = 'overdue' | 'today' | 'week' | 'later' | 'none'

export const DUE_BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'week', 'later', 'none']

export const DUE_BUCKET_LABEL: Record<DueBucket, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  later: 'Later',
  none: 'No due date',
}

/**
 * Calendar day a task is due, as 'YYYY-MM-DD'. Due dates are stored as UTC
 * midnight (date-only — NewTaskModal / TaskDetailContent), so the day is read
 * in UTC; reading it locally would shift it a day for anyone west of UTC.
 */
export function dueDayKey(t: Pick<Task, 'dueDate'>): string | null {
  if (!t.dueDate) return null
  const d = t.dueDate.toDate()
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 10)
}

/**
 * Day-based, not instant-based: a task due today is "Due today" all day, not
 * overdue from 00:00 UTC the way isOverdueTask would have it. `todayKey` is the
 * viewer's local calendar day (todayDateKey()). 'week' = the 6 days after today.
 */
export function dueBucket(t: Pick<Task, 'dueDate'>, todayKey: string): DueBucket {
  const key = dueDayKey(t)
  if (!key) return 'none'
  if (key < todayKey) return 'overdue'
  if (key === todayKey) return 'today'
  if (key <= shiftDateKey(todayKey, 6)) return 'week'
  return 'later'
}

/** Whole days from today to the due day (negative = days late). */
export function daysUntilDue(t: Pick<Task, 'dueDate'>, todayKey: string): number | null {
  const key = dueDayKey(t)
  if (!key) return null
  const a = Date.UTC(+todayKey.slice(0, 4), +todayKey.slice(5, 7) - 1, +todayKey.slice(8, 10))
  const b = Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

// ─── Rows ────────────────────────────────────────────────────────────────────

/**
 * Why a task sits on a person's plate:
 *  - assigned: they are the assignee (what Member Tasks calls "Open").
 *  - lead:     unassigned task on a team they lead — implicitly theirs to
 *              delegate (effectiveAssignee.ts).
 *  - review:   someone else's task waiting on their review.
 */
export type RowRole = 'assigned' | 'lead' | 'review'

export const ROLE_LABEL: Record<RowRole, string> = {
  assigned: 'Assigned',
  lead: 'Unassigned · on a team they lead',
  review: 'Waiting on their review',
}

export interface WorkloadRow {
  key: string
  uid: string
  role: RowRole
  task: Task
  bucket: DueBucket
}

export interface PersonTasks {
  assigned: Task[]
  led: Task[]
  reviews: Task[]
}

/**
 * Flatten per-person task lists into table rows. Terminal tasks are dropped
 * defensively (the queries only ask for open statuses, but a patched doc may
 * have just been closed), and so are tasks on submitted projects unless asked —
 * the same rule Member Tasks applies, so the two pages count alike.
 */
export function buildRows(
  uids: string[],
  byUid: Map<string, PersonTasks>,
  todayKey: string,
  opts: { projectStatusById: Map<string, string>; showSubmitted: boolean },
): WorkloadRow[] {
  const rows: WorkloadRow[] = []
  const keep = (t: Task) =>
    !isTerminal(t.status) && (opts.showSubmitted || !isOnSubmittedProject(t, opts.projectStatusById))
  for (const uid of uids) {
    const p = byUid.get(uid)
    if (!p) continue
    const push = (role: RowRole, list: Task[]) => {
      for (const task of list) {
        if (!keep(task)) continue
        rows.push({ key: `${role}:${uid}:${task.id}`, uid, role, task, bucket: dueBucket(task, todayKey) })
      }
    }
    push('assigned', p.assigned)
    // An unassigned task can't also be "assigned"; a reviewed task assigned to
    // this same person is already on the list as assigned — skip the echo.
    push('lead', p.led.filter((t) => !t.assigneeId))
    push('review', p.reviews.filter((t) => t.assigneeId !== uid && isReviewStatus(t.status)))
  }
  return rows
}

// ─── Effort estimates ────────────────────────────────────────────────────────

/** A row's estimate in minutes, or null when the task isn't estimated. */
export function rowEstimate(r: WorkloadRow): number | null {
  return normalizeEstimate(r.task.estimateMinutes)
}

/**
 * Total estimated minutes across rows, and how many rows had no estimate —
 * the two always travel together, because "14h" means little without "and 9
 * tasks nobody has sized yet".
 */
export function sumEstimates(rows: WorkloadRow[]): { minutes: number; estimated: number; missing: number } {
  let minutes = 0
  let estimated = 0
  for (const r of rows) {
    const e = rowEstimate(r)
    if (e == null) continue
    minutes += e
    estimated += 1
  }
  return { minutes, estimated, missing: rows.length - estimated }
}

/**
 * Compact duration for tight spots (column headers, group rows): "45m",
 * "1h 30m", and whole hours from 10h up ("14h"), where minutes are noise.
 */
export function formatHoursCompact(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h >= 10 || m === 0) return `${Math.round(minutes / 60)}h`
  return `${h}h ${m}m`
}

export interface PersonSummary {
  open: WorkloadRow[]
  overdue: WorkloadRow[]
  today: WorkloadRow[]
  week: WorkloadRow[]
  blocked: WorkloadRow[]
  led: WorkloadRow[]
  reviews: WorkloadRow[]
  byStatus: { status: TaskStatus; count: number }[]
  /** Sum of estimates over `open` (assigned) rows; each task counts for its own assignee. */
  estimatedMinutes: number
  /** Open assigned rows with no estimate. */
  unestimated: WorkloadRow[]
}

/** Card numbers for one person — every figure is an array of that person's rows. */
export function summarizePerson(uid: string, rows: WorkloadRow[]): PersonSummary {
  const mine = rows.filter((r) => r.uid === uid)
  const open = mine.filter((r) => r.role === 'assigned')
  const counts = new Map<TaskStatus, number>()
  for (const r of open) counts.set(r.task.status, (counts.get(r.task.status) ?? 0) + 1)
  return {
    open,
    overdue: open.filter((r) => r.bucket === 'overdue'),
    today: open.filter((r) => r.bucket === 'today'),
    week: open.filter((r) => r.bucket === 'week'),
    blocked: open.filter((r) => r.task.status === 'blocked'),
    led: mine.filter((r) => r.role === 'lead'),
    reviews: mine.filter((r) => r.role === 'review'),
    byStatus: OPEN_STATUS_IDS.filter((s) => counts.has(s)).map((s) => ({
      status: s,
      count: counts.get(s) ?? 0,
    })),
    estimatedMinutes: sumEstimates(open).minutes,
    unestimated: open.filter((r) => rowEstimate(r) == null),
  }
}

// ─── Filter / sort / group ───────────────────────────────────────────────────

/** What a card click narrows the table to. */
export type Focus =
  | 'open'
  | 'overdue'
  | 'today'
  | 'week'
  | 'blocked'
  | 'led'
  | 'reviews'
  | 'unestimated'

export const FOCUS_LABEL: Record<Focus, string> = {
  open: 'Open',
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  blocked: 'Blocked',
  led: 'Unassigned on their teams',
  reviews: 'Waiting on their review',
  unestimated: 'Not estimated',
}

export function matchesFocus(r: WorkloadRow, focus: Focus): boolean {
  switch (focus) {
    case 'open':
      return r.role === 'assigned'
    case 'overdue':
    case 'today':
    case 'week':
      return r.role === 'assigned' && r.bucket === focus
    case 'blocked':
      return r.role === 'assigned' && r.task.status === 'blocked'
    case 'led':
      return r.role === 'lead'
    case 'reviews':
      return r.role === 'review'
    case 'unestimated':
      return r.role === 'assigned' && rowEstimate(r) == null
  }
}

export interface RowFilter {
  /** Narrow to one person + one card figure (set by clicking a card number). */
  focus: { uid: string; focus: Focus } | null
  search: string
  status: TaskStatus | 'all'
  projectId: string | 'all'
  priority: TaskPriority | 'all'
  due: DueBucket | 'all'
  /** 'missing' = only tasks nobody has estimated yet. */
  estimate: 'all' | 'missing'
  /** Rows the person isn't the assignee of (lead / review) — on by default. */
  includeIndirect: boolean
}

export const EMPTY_FILTER: RowFilter = {
  focus: null,
  search: '',
  status: 'all',
  projectId: 'all',
  priority: 'all',
  due: 'all',
  estimate: 'all',
  includeIndirect: true,
}

export function filterRows(rows: WorkloadRow[], f: RowFilter): WorkloadRow[] {
  const q = f.search.trim().toLowerCase()
  return rows.filter((r) => {
    if (f.focus) {
      if (r.uid !== f.focus.uid || !matchesFocus(r, f.focus.focus)) return false
    } else if (!f.includeIndirect && r.role !== 'assigned') {
      return false
    }
    if (f.status !== 'all' && r.task.status !== f.status) return false
    if (f.projectId !== 'all' && r.task.projectId !== f.projectId) return false
    if (f.priority !== 'all' && r.task.priority !== f.priority) return false
    if (f.due !== 'all' && r.bucket !== f.due) return false
    if (f.estimate === 'missing' && rowEstimate(r) != null) return false
    if (q) {
      const hay = `${r.task.title} ${r.task.projectTitle ?? ''} ${r.task.teamName ?? ''} ${
        r.task.parentTitle ?? ''
      }`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function isFilterActive(f: RowFilter): boolean {
  return (
    f.focus !== null ||
    f.search.trim() !== '' ||
    f.status !== 'all' ||
    f.projectId !== 'all' ||
    f.priority !== 'all' ||
    f.due !== 'all' ||
    f.estimate !== 'all' ||
    !f.includeIndirect
  )
}

export type SortKey =
  | 'due'
  | 'title'
  | 'person'
  | 'project'
  | 'status'
  | 'priority'
  | 'estimate'
  | 'created'
  | 'updated'
export interface SortState {
  key: SortKey
  dir: 'asc' | 'desc'
}
export const DEFAULT_SORT: SortState = { key: 'due', dir: 'asc' }

const PRIORITY_RANK: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 }
const STATUS_RANK = new Map(OPEN_STATUS_IDS.map((s, i) => [s, i]))
const ms = (ts: Task['createdAt'] | undefined) => ts?.toDate().getTime() ?? 0

/**
 * Stable sort. Rows with no due date always sink to the bottom when sorting by
 * due (either direction) — "no deadline" is never the most urgent thing. Ties
 * fall back to priority then title, so the order is deterministic.
 */
export function sortRows(
  rows: WorkloadRow[],
  sort: SortState,
  personName: (uid: string) => string,
): WorkloadRow[] {
  const dir = sort.dir === 'asc' ? 1 : -1
  const cmp = (a: WorkloadRow, b: WorkloadRow): number => {
    switch (sort.key) {
      case 'due': {
        const x = dueDayKey(a.task)
        const y = dueDayKey(b.task)
        // Not multiplied by dir: undated rows sink in both directions.
        if (!x && !y) return 0
        if (!x) return 1
        if (!y) return -1
        return x.localeCompare(y) * dir
      }
      case 'title':
        return a.task.title.localeCompare(b.task.title) * dir
      case 'person':
        return personName(a.uid).localeCompare(personName(b.uid)) * dir
      case 'project':
        return (a.task.projectTitle ?? '').localeCompare(b.task.projectTitle ?? '') * dir
      case 'status':
        return ((STATUS_RANK.get(a.task.status) ?? 99) - (STATUS_RANK.get(b.task.status) ?? 99)) * dir
      case 'priority':
        return (PRIORITY_RANK[a.task.priority] - PRIORITY_RANK[b.task.priority]) * dir
      case 'estimate': {
        // Like due: unestimated rows sink in both directions.
        const x = rowEstimate(a)
        const y = rowEstimate(b)
        if (x == null && y == null) return 0
        if (x == null) return 1
        if (y == null) return -1
        return (x - y) * dir
      }
      case 'created':
        return (ms(a.task.createdAt) - ms(b.task.createdAt)) * dir
      case 'updated':
        return (ms(a.task.updatedAt) - ms(b.task.updatedAt)) * dir
    }
  }
  return rows
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        cmp(a.r, b.r) ||
        PRIORITY_RANK[a.r.task.priority] - PRIORITY_RANK[b.r.task.priority] ||
        a.r.task.title.localeCompare(b.r.task.title) ||
        a.i - b.i,
    )
    .map(({ r }) => r)
}

export type GroupBy = 'person' | 'project' | 'due' | 'none'

export interface RowGroup {
  key: string
  label: string
  rows: WorkloadRow[]
}

/**
 * Group already-sorted rows. Person groups follow the selection order (the
 * order of the cards above); due groups follow urgency; project groups put the
 * biggest pile first.
 */
export function groupRows(
  rows: WorkloadRow[],
  by: GroupBy,
  opts: { selection: string[]; personName: (uid: string) => string },
): RowGroup[] {
  if (by === 'none') return [{ key: 'all', label: 'All tasks', rows }]
  const groups = new Map<string, RowGroup>()
  for (const r of rows) {
    const key = by === 'person' ? r.uid : by === 'project' ? r.task.projectId : r.bucket
    let g = groups.get(key)
    if (!g) {
      const label =
        by === 'person'
          ? opts.personName(r.uid)
          : by === 'project'
            ? r.task.projectTitle ?? '(Untitled project)'
            : DUE_BUCKET_LABEL[r.bucket]
      g = { key, label, rows: [] }
      groups.set(key, g)
    }
    g.rows.push(r)
  }
  const list = Array.from(groups.values())
  if (by === 'person') {
    return list.sort((a, b) => opts.selection.indexOf(a.key) - opts.selection.indexOf(b.key))
  }
  if (by === 'due') {
    return list.sort(
      (a, b) =>
        DUE_BUCKET_ORDER.indexOf(a.key as DueBucket) - DUE_BUCKET_ORDER.indexOf(b.key as DueBucket),
    )
  }
  return list.sort((a, b) => b.rows.length - a.rows.length || a.label.localeCompare(b.label))
}

// ─── Side-by-side matrix ─────────────────────────────────────────────────────

/** What the rows of the side-by-side view are; its columns are always people. */
export type CompareBy = 'due' | 'project' | 'status'

export interface MatrixRow {
  key: string
  label: string
  /** Rows that deserve colour: overdue and due-today when comparing by due. */
  tone: 'danger' | 'warn' | 'none'
  total: number
  /** uid → that person's tasks in this row, in the order they were given. */
  cells: Map<string, WorkloadRow[]>
}

/**
 * Pivot already-sorted rows into a people × attribute grid, product-comparison
 * style: one column per person, one row per due bucket / project / status, so
 * the same slice of everyone's plate lines up horizontally. Rows nobody has
 * anything in are omitted; a person with nothing still keeps their column —
 * an empty column IS the finding ("this person has room").
 */
export function buildMatrix(
  rows: WorkloadRow[],
  by: CompareBy,
  columns: string[],
  statusLabel: (status: string) => string,
): MatrixRow[] {
  const cols = new Set(columns)
  const out = new Map<string, MatrixRow>()
  for (const r of rows) {
    if (!cols.has(r.uid)) continue
    const key = by === 'due' ? r.bucket : by === 'project' ? r.task.projectId : r.task.status
    let row = out.get(key)
    if (!row) {
      row = {
        key,
        label:
          by === 'due'
            ? DUE_BUCKET_LABEL[r.bucket]
            : by === 'project'
              ? r.task.projectTitle ?? '(Untitled project)'
              : statusLabel(r.task.status),
        tone: by === 'due' ? (r.bucket === 'overdue' ? 'danger' : r.bucket === 'today' ? 'warn' : 'none') : 'none',
        total: 0,
        cells: new Map(),
      }
      out.set(key, row)
    }
    row.total += 1
    const cell = row.cells.get(r.uid)
    if (cell) cell.push(r)
    else row.cells.set(r.uid, [r])
  }
  const list = Array.from(out.values())
  if (by === 'due') {
    return list.sort(
      (a, b) => DUE_BUCKET_ORDER.indexOf(a.key as DueBucket) - DUE_BUCKET_ORDER.indexOf(b.key as DueBucket),
    )
  }
  if (by === 'status') {
    return list.sort(
      (a, b) =>
        (STATUS_RANK.get(a.key as TaskStatus) ?? 99) - (STATUS_RANK.get(b.key as TaskStatus) ?? 99),
    )
  }
  return list.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
}

/** Distinct projects across the rows, for the project filter. */
export function projectOptions(rows: WorkloadRow[]): { id: string; title: string }[] {
  const m = new Map<string, string>()
  for (const r of rows) if (!m.has(r.task.projectId)) m.set(r.task.projectId, r.task.projectTitle ?? '(Untitled project)')
  return Array.from(m, ([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title))
}

// ─── Formatting / CSV ────────────────────────────────────────────────────────

/** Due day for display — UTC, matching how it was entered. */
export function formatDue(t: Pick<Task, 'dueDate'>, now: Date = new Date()): string {
  if (!t.dueDate) return '—'
  const d = t.dueDate.toDate()
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(d.getUTCFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** A real event instant (created / updated) in the viewer's timezone. */
export function formatStamp(ts: Task['createdAt'] | undefined, now: Date = new Date()): string {
  if (!ts) return '—'
  const d = ts.toDate()
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/** "3d late" / "today" / "in 2d" — the at-a-glance due hint. */
export function dueHint(t: Pick<Task, 'dueDate'>, todayKey: string): string | null {
  const n = daysUntilDue(t, todayKey)
  if (n == null) return null
  if (n < 0) return `${-n}d late`
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  return `in ${n}d`
}

/**
 * Spreadsheet-safe cell: quoted, quotes doubled, and a leading = + - @ (or tab /
 * CR) neutralised with an apostrophe — task titles are user input, and a title
 * like `=HYPERLINK(...)` must not execute when the export is opened.
 */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export function toCsv(
  rows: WorkloadRow[],
  lookups: { personName: (uid: string) => string; statusLabel: (s: string) => string },
): string {
  const header = ['Person', 'Why on their plate', 'Task', 'Kind', 'Parent', 'Project', 'Team', 'Status', 'Priority', 'Due', 'Due bucket', 'Estimate (minutes)', 'Created', 'Last updated']
  const iso = (ts: Task['createdAt'] | undefined) => (ts ? ts.toDate().toISOString().slice(0, 10) : '')
  const lines = rows.map((r) =>
    [
      lookups.personName(r.uid),
      ROLE_LABEL[r.role],
      r.task.title,
      r.task.kind ?? '',
      r.task.parentTitle ?? '',
      r.task.projectTitle ?? '',
      r.task.teamName ?? '',
      lookups.statusLabel(r.task.status),
      r.task.priority,
      dueDayKey(r.task) ?? '',
      DUE_BUCKET_LABEL[r.bucket],
      rowEstimate(r) ?? '',
      iso(r.task.createdAt),
      iso(r.task.updatedAt),
    ]
      .map(csvCell)
      .join(','),
  )
  return [header.map(csvCell).join(','), ...lines].join('\r\n')
}
