import { createContext, useContext } from 'react'
import type { VaultFacts } from '../api/types'

/**
 * In-memory walkthrough state for the prototype, mirrored to sessionStorage so
 * a refresh does not reset the demo mid-presentation. No Firestore, no auth.
 */

export type TenderStatus =
  | 'new'
  | 'analyzing'
  | 'ready'
  | 'tasks_created'
  | 'submitted'
  | 'won'
  | 'lost'
  | 'dropped'

export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done'

export type Outcome = {
  result: 'won' | 'lost' | 'dropped'
  reason: string
  recordedAt: string
}

/** A file the user attached in the demo. The bytes live in memory only (see pack/uploads.ts). */
export interface UploadMeta {
  key: string
  name: string
  type: string
  size: number
  /** Set when the file resolves a missing checklist row; unset for a standalone extra. */
  forKey?: string
  /** Live mode: the service's id for the stored file (previewable after a refresh). */
  documentId?: string
  /** Live mode: what Kieth read from the file. */
  facts?: VaultFacts
  /** Live mode: the stored file's page count; the preview draws and the file embeds that many pages. */
  pages?: number
}

/** The bid pack the user is assembling for one tender. */
export interface PackState {
  /** Included items, in submission order. Undefined until the user changes the default. */
  order?: string[]
  /** Kieth drafts the user has approved. */
  approved?: string[]
  uploads?: UploadMeta[]
}

export interface TenderState {
  status: TenderStatus
  analyzedAt?: string
  tasksCreatedAt?: string
  taskStatus: Record<string, TaskStatus>
  outcome?: Outcome
  pack?: PackState
}

export interface DemoState {
  tenders: Record<string, TenderState>
  speed: 1 | 2 | 4
  autoplay: boolean
}

export interface DemoStore extends DemoState {
  tender: (id: string) => TenderState
  setStatus: (id: string, status: TenderStatus) => void
  markAnalyzed: (id: string) => void
  createTasks: (id: string, taskIds: string[]) => void
  setTaskStatus: (id: string, taskId: string, status: TaskStatus) => void
  recordOutcome: (id: string, outcome: Outcome) => void
  setPackOrder: (id: string, order: string[] | undefined) => void
  setApproved: (id: string, keys: string[], on: boolean) => void
  addUpload: (id: string, upload: UploadMeta) => void
  removeUpload: (id: string, key: string) => void
  /** Patches an upload that is still attached; a no-op once it was removed. */
  updateUpload: (id: string, key: string, patch: Partial<UploadMeta>) => void
  setSpeed: (speed: 1 | 2 | 4) => void
  setAutoplay: (on: boolean) => void
  reset: () => void
}

export const STORAGE_KEY = 'tender-intel-demo:v1'
export const EMPTY: TenderState = { status: 'new', taskStatus: {} }
export const INITIAL: DemoState = { tenders: {}, speed: 1, autoplay: true }

export function load(): DemoState {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return INITIAL
    const parsed = JSON.parse(raw) as Partial<DemoState>
    return { ...INITIAL, ...parsed, tenders: parsed.tenders ?? {} }
  } catch {
    return INITIAL
  }
}

export const Ctx = createContext<DemoStore | undefined>(undefined)

export function useDemoStore(): DemoStore {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useDemoStore must be used within DemoStoreProvider')
  return ctx
}
