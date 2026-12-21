import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Hourglass, Plus } from 'lucide-react'
import type { Task } from '../../types/models'
import { useAuth } from '../../contexts/AuthContext'
import { setTaskEstimate } from '../../lib/firestore'
import { setBackendWorkItemEstimate } from '../../lib/backendApi'
import { formatDuration, normalizeEstimate } from '../../lib/duration'
import EstimateFields from './EstimateFields'
import { draftError, draftFromMinutes, draftToMinutes, type EstimateDraft } from '../../lib/estimateDraft'

const QUICK_PICKS: { minutes: number; label: string }[] = [
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 120, label: '2h' },
  { minutes: 240, label: '4h' },
  { minutes: 480, label: '8h' },
]

// Popover geometry. Width is fixed so the quick picks fit on one row; the
// height is an upper bound used only to decide whether to open upwards.
const POPOVER_WIDTH = 320
const POPOVER_HEIGHT = 250
const GAP = 8
const EDGE = 12

type Pos = { left: number; top?: number; bottom?: number }

/**
 * The task's effort estimate, in the task header beside the due date.
 *
 * Empty, it is a brand-tinted "+ Add estimate" button (a faint dashed chip
 * was easy to miss); set, it reads "Est. 3h 30m" in a neutral chip. It
 * sits under an "Estimate" label in the task header's action bar, beside
 * Status and Assignee, so it is found with the other things you can change.
 * Clicking opens a popover with one-click sizes, exact hours + minutes, and
 * Clear.
 *
 * The popover renders in a portal with fixed positioning: inside the task
 * modal's scrolling body an absolutely positioned box was clipped at the
 * modal's edge. It is placed under the chip, shifted left to stay on screen,
 * and flips above the chip when there isn't room below.
 *
 * Open to everyone who can view the task (by product decision); every change
 * is audited with who made it, and shows in the Activity section.
 */
export default function EstimateControl({ task, onBackendMutation, disabled = false }: { task: Task; onBackendMutation?: () => void; disabled?: boolean }) {
  const { user, profile } = useAuth()
  const current = normalizeEstimate(task.estimateMinutes)
  const [pos, setPos] = useState<Pos | null>(null)
  const open = pos !== null
  const [draft, setDraft] = useState<EstimateDraft>(() => draftFromMinutes(current))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  function measure(): Pos | null {
    const t = triggerRef.current
    if (!t) return null
    const r = t.getBoundingClientRect()
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - EDGE * 2)
    const left = Math.max(EDGE, Math.min(r.left, window.innerWidth - width - EDGE))
    const spaceBelow = window.innerHeight - r.bottom
    const flip = spaceBelow < POPOVER_HEIGHT + GAP && r.top > spaceBelow
    return flip ? { left, bottom: window.innerHeight - r.top + GAP } : { left, top: r.bottom + GAP }
  }

  // While open: follow the chip on scroll / resize (setState inside the
  // listener, never in the effect body), and close on outside click / Escape.
  useEffect(() => {
    if (!open) return
    const follow = () => setPos(measure())
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || popRef.current?.contains(target)) return
      setPos(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Don't let Escape also close the task modal underneath.
        e.stopPropagation()
        setPos(null)
      }
    }
    window.addEventListener('resize', follow)
    window.addEventListener('scroll', follow, true)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('resize', follow)
      window.removeEventListener('scroll', follow, true)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  function toggle() {
    if (open) {
      setPos(null)
      return
    }
    // Start from what is saved now (it may have changed since last open).
    setDraft(draftFromMinutes(current))
    setError(null)
    setPos(measure())
  }

  async function save(minutes: number | null) {
    if (!user || !profile || saving) return
    setSaving(true)
    setError(null)
    try {
      const token = localStorage.getItem('es_access_token')
      if (token) {
        const version = (task as Task & { version?: number }).version
        if (version == null) throw new Error('Task version is missing. Reload the task and try again.')
        await setBackendWorkItemEstimate(token, task.id, version, task.points, minutes)
        onBackendMutation?.()
        setPos(null)
        return
      }
      await setTaskEstimate({
        taskId: task.id,
        minutes,
        actorId: user.uid,
        actorName: profile.displayName,
      })
      setPos(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save the estimate. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function saveDraft() {
    const problem = draftError(draft)
    if (problem) {
      setError(problem)
      return
    }
    const minutes = draftToMinutes(draft)
    if (minutes == null) {
      setError('Enter hours or minutes, or use Clear to remove the estimate.')
      return
    }
    void save(minutes)
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={current ? 'Expected effort. Click to change' : 'How long should this take? Click to add an estimate'}
        className={`inline-flex items-center gap-1.5 rounded-full border text-xs transition ${
          current
            ? 'border-line bg-fill-2 px-2.5 py-0.5 text-fg-muted hover:bg-fill-4 hover:text-fg'
            : // Empty = a call to action: brand-tinted fill, solid brand
              // border, brand text and a plus, so it reads as a button to
              // press rather than a placeholder to skip past.
              'border-brand-edge bg-brand-soft px-3 py-1 font-medium text-brand shadow-sm hover:bg-brand-soft hover:brightness-125'
        } ${open ? 'ring-2 ring-brand-ring' : ''}`}
      >
        {current ? (
          <>
            <Hourglass size={12} aria-hidden />
            <span>
              Est. <span className="font-medium tabular-nums text-fg">{formatDuration(current)}</span>
            </span>
          </>
        ) : (
          <>
            <Plus size={13} strokeWidth={2.5} aria-hidden />
            Add estimate
          </>
        )}
      </button>

      {open &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label="Effort estimate"
            style={{
              position: 'fixed',
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              width: Math.min(POPOVER_WIDTH, window.innerWidth - EDGE * 2),
              zIndex: 60,
            }}
            className="rounded-xl border border-line bg-elevated p-4 shadow-2xl"
          >
            <p className="text-sm font-medium text-fg-strong">How long should this take?</p>

            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Quick estimates">
              {QUICK_PICKS.map((q) => (
                <button
                  key={q.minutes}
                  type="button"
                  onClick={() => void save(q.minutes)}
                  disabled={saving}
                  aria-pressed={current === q.minutes}
                  className={`rounded-full border px-2.5 py-1 text-xs tabular-nums transition disabled:opacity-60 ${
                    current === q.minutes
                      ? 'border-brand-edge bg-brand-soft font-medium text-fg-strong'
                      : 'border-line bg-fill-1 text-fg-muted hover:bg-fill-3 hover:text-fg'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>

            <div className="mt-3 border-t border-line-subtle pt-3">
              <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
                Or exactly
              </span>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <EstimateFields
                  idPrefix={`estimate-${task.id}`}
                  value={draft}
                  onChange={(d) => {
                    setDraft(d)
                    setError(null)
                  }}
                  disabled={saving}
                  autoFocus
                  onEnter={saveDraft}
                />
                <button
                  type="button"
                  onClick={saveDraft}
                  disabled={saving}
                  className="rounded-lg bg-brand-gradient px-3 py-2 text-xs font-medium text-white transition hover-brand-gradient disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="mt-2 text-xs text-tone-danger-fg">
                {error}
              </p>
            )}

            {current != null && (
              <button
                type="button"
                onClick={() => void save(null)}
                disabled={saving}
                className="mt-3 text-xs text-fg-subtle underline-offset-2 transition hover:text-tone-danger-fg hover:underline disabled:opacity-60"
              >
                Clear estimate
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}
