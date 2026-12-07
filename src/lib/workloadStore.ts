/**
 * Workload Compare's data cache.
 *
 * Read-budget first (see fsUsage/thresholds.ts and the read-spike incident):
 *  - One-shot getDocs per person, never a live listener per person. Adding or
 *    removing someone fetches only that person; everyone else comes from here.
 *  - Every query is equality / `in` only with no orderBy, so it is served by
 *    the existing (assigneeId, status) composite or by single-field index
 *    merging — no new index to create in each Firebase project.
 *  - Entries go stale after STALE_MS and are refetched on the next ensure()
 *    (the page calls it on focus) or on an explicit refresh().
 *  - The ONE live listener is on the single task the viewer opened from the
 *    table, so edits made in the task modal land in the table straight away.
 *
 * Module-level on purpose: it survives the round trip to Member Tasks and back
 * (the page remounts; the cache doesn't), and it de-dupes React StrictMode's
 * double-invoked effects through the in-flight map.
 */

import {
  documentId,
  getDocs,
  onSnapshot,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore'
import type { Task } from '../types/models'
import { tenantCol, tenantDoc } from './firestore'
import { REVIEW_STATUSES, isReviewStatus, isTerminal } from './taskStatus'
import { OPEN_STATUS_IDS, type PersonTasks } from './workloadDerive'

export const STALE_MS = 5 * 60_000

// Firestore caps a query at 30 disjunctions: teamId-in × status-in must stay
// ≤ 30, and OPEN_STATUS_IDS has 7 → at most 4 teams per led-team query.
const TEAMS_PER_QUERY = Math.max(1, Math.floor(30 / OPEN_STATUS_IDS.length))
const IDS_PER_QUERY = 30

export interface PersonRequest {
  uid: string
  /** Teams this person leads — their unassigned open tasks are on the plate. */
  ledTeamIds: string[]
}

export interface PersonEntry {
  uid: string
  ledTeamKey: string
  ledTeamIds: string[]
  /** null until the first fetch lands; kept (not cleared) while refreshing. */
  tasks: PersonTasks | null
  loading: boolean
  /** The assigned-tasks query failed: the card can't be trusted. */
  error: string | null
  /** Led-team or review query failed: the card is right, the extras are not. */
  partialError: string | null
  fetchedAt: number | null
}

export interface WorkloadSnapshot {
  people: Record<string, PersonEntry>
  /** projectId → project status, for the "hide submitted projects" rule. */
  projectStatus: Map<string, string>
}

let snapshot: WorkloadSnapshot = { people: {}, projectStatus: new Map() }
let viewerUid: string | null = null
let generation = 0 // bumps on reset so late responses from a previous viewer are dropped
const inFlight = new Map<string, Promise<void>>()
const projectsRequested = new Set<string>()
const listeners = new Set<() => void>()
let watched: { taskId: string; unsub: Unsubscribe } | null = null

function emit() {
  for (const l of listeners) l()
}

function setPerson(uid: string, patch: Partial<PersonEntry>) {
  const prev = snapshot.people[uid]
  if (!prev) return
  snapshot = { ...snapshot, people: { ...snapshot.people, [uid]: { ...prev, ...patch } } }
  emit()
}

const toTasks = (docs: { id: string; data: () => unknown }[]): Task[] =>
  docs.map((d) => ({ ...(d.data() as Task), id: d.id }))

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function fetchAssigned(uid: string): Promise<Task[]> {
  const snap = await getDocs(
    query(tenantCol('tasks'), where('assigneeId', '==', uid), where('status', 'in', OPEN_STATUS_IDS)),
  )
  return toTasks(snap.docs)
}

async function fetchLed(teamIds: string[]): Promise<Task[]> {
  const parts = await Promise.all(
    chunk(teamIds, TEAMS_PER_QUERY).map((ids) =>
      getDocs(
        query(
          tenantCol('tasks'),
          where('teamId', 'in', ids),
          where('assigneeId', '==', null),
          where('status', 'in', OPEN_STATUS_IDS),
        ),
      ),
    ),
  )
  return parts.flatMap((s) => toTasks(s.docs))
}

async function fetchReviews(uid: string): Promise<Task[]> {
  const snap = await getDocs(
    query(tenantCol('tasks'), where('reviewerId', '==', uid), where('status', 'in', REVIEW_STATUSES)),
  )
  return toTasks(snap.docs)
}

/** Fetch status for projects we haven't seen yet (documentId-in, 30 per read). */
async function ensureProjects(ids: string[]) {
  const missing = Array.from(new Set(ids)).filter((id) => id && !projectsRequested.has(id))
  if (missing.length === 0) return
  for (const id of missing) projectsRequested.add(id)
  const gen = generation
  try {
    const parts = await Promise.all(
      chunk(missing, IDS_PER_QUERY).map((ids) =>
        getDocs(query(tenantCol('projects'), where(documentId(), 'in', ids))),
      ),
    )
    if (gen !== generation) return
    const next = new Map(snapshot.projectStatus)
    for (const s of parts) for (const d of s.docs) next.set(d.id, String(d.data().status ?? ''))
    snapshot = { ...snapshot, projectStatus: next }
    emit()
  } catch {
    // Fail open: unknown projects simply stay visible. Allow a retry later.
    for (const id of missing) projectsRequested.delete(id)
  }
}

async function load(req: PersonRequest, ledTeamKey: string) {
  const gen = generation
  const [assigned, led, reviews] = await Promise.allSettled([
    fetchAssigned(req.uid),
    req.ledTeamIds.length ? fetchLed(req.ledTeamIds) : Promise.resolve([] as Task[]),
    fetchReviews(req.uid),
  ])
  if (gen !== generation || !snapshot.people[req.uid]) return
  const prev = snapshot.people[req.uid]
  if (prev.ledTeamKey !== ledTeamKey) return // superseded by a newer request

  if (assigned.status === 'rejected') {
    setPerson(req.uid, { loading: false, error: message(assigned.reason) })
    return
  }
  const partial = [led, reviews].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined
  const tasks: PersonTasks = {
    assigned: assigned.value,
    led: led.status === 'fulfilled' ? led.value : (prev.tasks?.led ?? []),
    reviews: reviews.status === 'fulfilled' ? reviews.value : (prev.tasks?.reviews ?? []),
  }
  setPerson(req.uid, {
    tasks,
    loading: false,
    error: null,
    partialError: partial ? message(partial.reason) : null,
    fetchedAt: Date.now(),
  })
  void ensureProjects([...tasks.assigned, ...tasks.led, ...tasks.reviews].map((t) => t.projectId))
}

function start(req: PersonRequest, force: boolean) {
  const ledTeamIds = Array.from(new Set(req.ledTeamIds)).sort()
  const ledTeamKey = ledTeamIds.join(',')
  const prev = snapshot.people[req.uid]
  const fresh =
    prev && prev.ledTeamKey === ledTeamKey && prev.fetchedAt != null && Date.now() - prev.fetchedAt < STALE_MS
  const flightKey = `${req.uid}|${ledTeamKey}`
  if (!force && (fresh || inFlight.has(flightKey))) return
  if (!force && prev && prev.ledTeamKey === ledTeamKey && prev.error) return // don't hammer a failing query; Refresh retries

  snapshot = {
    ...snapshot,
    people: {
      ...snapshot.people,
      [req.uid]: {
        uid: req.uid,
        ledTeamKey,
        ledTeamIds,
        tasks: prev?.tasks ?? null,
        loading: true,
        error: null,
        partialError: prev?.partialError ?? null,
        fetchedAt: prev?.fetchedAt ?? null,
      },
    },
  }
  emit()
  const p = load({ uid: req.uid, ledTeamIds }, ledTeamKey).finally(() => inFlight.delete(flightKey))
  inFlight.set(flightKey, p)
}

export const workloadStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  getSnapshot(): WorkloadSnapshot {
    return snapshot
  },

  /** Drop everything when a different person signs in (or a persona switches). */
  setViewer(uid: string | null) {
    if (uid === viewerUid) return
    viewerUid = uid
    generation += 1
    inFlight.clear()
    projectsRequested.clear()
    workloadStore.unwatchTask()
    snapshot = { people: {}, projectStatus: new Map() }
    emit()
  },

  /** Fetch anyone missing or stale. Cheap to call often (on focus, on change). */
  ensure(reqs: PersonRequest[]) {
    for (const r of reqs) start(r, false)
  },

  /** Refetch these people now, and re-check their projects' status. */
  refresh(reqs: PersonRequest[]) {
    projectsRequested.clear()
    for (const r of reqs) start(r, true)
  },

  /**
   * Fold one task's latest state into every cached person: move it on or off
   * each list by the same rules the queries use. Keeps the table honest after an
   * edit in the task modal without refetching anyone.
   */
  patchTask(task: Task) {
    let changed = false
    const people = { ...snapshot.people }
    for (const [uid, e] of Object.entries(people)) {
      if (!e.tasks) continue
      const open = !isTerminal(task.status)
      const without = (list: Task[]) => list.filter((t) => t.id !== task.id)
      const assigned = without(e.tasks.assigned)
      if (open && task.assigneeId === uid) assigned.push(task)
      const led = without(e.tasks.led)
      if (open && !task.assigneeId && e.ledTeamIds.includes(task.teamId)) led.push(task)
      const reviews = without(e.tasks.reviews)
      if (task.reviewerId === uid && isReviewStatus(task.status)) reviews.push(task)
      people[uid] = { ...e, tasks: { assigned, led, reviews } }
      changed = true
    }
    if (!changed) return
    snapshot = { ...snapshot, people }
    emit()
    void ensureProjects([task.projectId])
  },

  /**
   * Follow the one task the viewer just opened, live, until they open another
   * or leave the page. The task modal listens to the same doc, so the SDK
   * shares the listener — effectively free.
   */
  watchTask(taskId: string) {
    if (watched?.taskId === taskId) return
    workloadStore.unwatchTask()
    const unsub = onSnapshot(
      tenantDoc('tasks', taskId),
      (snap) => {
        if (snap.exists()) workloadStore.patchTask({ ...(snap.data() as Task), id: snap.id })
        else workloadStore.removeTask(taskId)
      },
      () => workloadStore.unwatchTask(),
    )
    watched = { taskId, unsub }
  },

  unwatchTask() {
    watched?.unsub()
    watched = null
  },

  removeTask(taskId: string) {
    const people = { ...snapshot.people }
    for (const [uid, e] of Object.entries(people)) {
      if (!e.tasks) continue
      const drop = (list: Task[]) => list.filter((t) => t.id !== taskId)
      people[uid] = { ...e, tasks: { assigned: drop(e.tasks.assigned), led: drop(e.tasks.led), reviews: drop(e.tasks.reviews) } }
    }
    snapshot = { ...snapshot, people }
    emit()
  },
}
