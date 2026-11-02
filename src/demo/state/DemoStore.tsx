import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Ctx, EMPTY, INITIAL, load, STORAGE_KEY, type DemoState, type DemoStore, type TenderState } from './store'

/** Provides the walkthrough state; the hook and types live in ./store. */
export function DemoStoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>(() => load())

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // private mode / quota — the demo still works for this page view
    }
  }, [state])

  const patch = useCallback((id: string, fn: (t: TenderState) => TenderState) => {
    setState((s) => ({ ...s, tenders: { ...s.tenders, [id]: fn(s.tenders[id] ?? EMPTY) } }))
  }, [])

  const value = useMemo<DemoStore>(
    () => ({
      ...state,
      tender: (id) => state.tenders[id] ?? EMPTY,
      setStatus: (id, status) => patch(id, (t) => ({ ...t, status })),
      markAnalyzed: (id) =>
        patch(id, (t) => ({
          ...t,
          status: t.status === 'new' || t.status === 'analyzing' ? 'ready' : t.status,
          analyzedAt: t.analyzedAt ?? new Date().toISOString(),
        })),
      createTasks: (id, taskIds) =>
        patch(id, (t) => ({
          ...t,
          status: 'tasks_created',
          tasksCreatedAt: new Date().toISOString(),
          taskStatus: Object.fromEntries(taskIds.map((tid) => [tid, t.taskStatus[tid] ?? 'todo'])),
        })),
      setTaskStatus: (id, taskId, status) =>
        patch(id, (t) => ({ ...t, taskStatus: { ...t.taskStatus, [taskId]: status } })),
      recordOutcome: (id, outcome) =>
        patch(id, (t) => ({ ...t, outcome, status: outcome.result })),
      setPackOrder: (id, order) => patch(id, (t) => ({ ...t, pack: { ...t.pack, order } })),
      setApproved: (id, keys, on) =>
        patch(id, (t) => {
          const approved = new Set(t.pack?.approved ?? [])
          keys.forEach((k) => (on ? approved.add(k) : approved.delete(k)))
          return { ...t, pack: { ...t.pack, approved: [...approved] } }
        }),
      addUpload: (id, upload) =>
        patch(id, (t) => ({
          ...t,
          pack: { ...t.pack, uploads: [...(t.pack?.uploads ?? []).filter((u) => u.key !== upload.key), upload] },
        })),
      removeUpload: (id, key) =>
        patch(id, (t) => ({
          ...t,
          pack: {
            ...t.pack,
            uploads: (t.pack?.uploads ?? []).filter((u) => u.key !== key),
            order: t.pack?.order?.filter((k) => k !== key),
          },
        })),
      updateUpload: (id, key, upd) =>
        patch(id, (t) =>
          t.pack?.uploads?.some((u) => u.key === key)
            ? { ...t, pack: { ...t.pack, uploads: t.pack.uploads.map((u) => (u.key === key ? { ...u, ...upd, key } : u)) } }
            : t,
        ),
      setSpeed: (speed) => setState((s) => ({ ...s, speed })),
      setAutoplay: (autoplay) => setState((s) => ({ ...s, autoplay })),
      reset: () => setState(INITIAL),
    }),
    [state, patch],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

