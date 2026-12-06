import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, LoaderCircle } from 'lucide-react'
import { fetchChecklist } from '../api/client'
import type { SubmissionChecklist } from '../api/types'
import { CHECKLIST_WAIT_MS, checklistGroups, KIND_META } from './checklist'
import { useData } from '../data/useData'
import type { PackItem } from '../pack/model'
import { useTenderExtras } from './feedback'

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A collapsible card; the body mounts only while open, but the parent keeps the data. */
function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const bodyId = useId()
  return (
    <section className="min-w-0 rounded-xl border border-line bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring"
      >
        <span className="text-sm font-semibold text-fg">{title}</span>
        {hint && <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">{hint}</span>}
        <ChevronDown size={14} className={`ml-auto shrink-0 text-fg-subtle transition ${open ? 'rotate-180' : ''}`} />
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line-subtle px-3.5 py-3">
        {children}
      </div>
    </section>
  )
}

function ChecklistBlock({ slug, items, version }: { slug: string; items: PackItem[]; version: string }) {
  const { patchExtras } = useData()
  const { checklist } = useTenderExtras(slug)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const titleOf = useMemo(() => {
    const byKey = new Map(items.map((i) => [i.key, i.title]))
    return (k: string) => byKey.get(k) ?? k
  }, [items])

  // At once on the first read; after a pack edit, once edits pause, with a superseded check dropped.
  const firstRead = useRef(true)
  useEffect(() => {
    let cancelled = false
    const ctl = new AbortController()
    const run = async () => {
      setLoading(true)
      try {
        const res: SubmissionChecklist = await fetchChecklist(slug, { signal: ctl.signal })
        if (cancelled) return
        patchExtras(slug, (x) => ({ ...x, checklist: res }))
        setError(null)
      } catch (e) {
        if (!cancelled) setError(errText(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    // (marked read only once it starts, so a mount the cleanup undoes, as StrictMode does, keeps the quick first read)
    const timer = setTimeout(
      () => {
        firstRead.current = false
        void run()
      },
      firstRead.current ? 0 : CHECKLIST_WAIT_MS,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
      ctl.abort()
    }
  }, [slug, version, patchExtras])

  const { groups, total, countsLine } = useMemo(() => checklistGroups(checklist), [checklist])

  return (
    <Section title="Before you submit" hint={checklist ? (total ? plural(total, 'step') : 'nothing left to do by hand') : undefined}>
      {!checklist ? (
        error ? (
          <p className="text-xs text-fg-subtle">Could not read the submission checklist — {error}</p>
        ) : (
          <p className="flex items-center gap-1.5 text-xs text-fg-subtle">
            <LoaderCircle size={12} className="animate-spin" />
            Reading the tender conditions…
          </p>
        )
      ) : (
        <div className="space-y-3" aria-busy={loading}>
          {total === 0 && <p className="text-xs text-fg-subtle">Nothing left to do by hand: the pack is ready to upload.</p>}
          {groups.map((g) => {
            const meta = KIND_META[g.kind]
            const Icon = meta.icon
            return (
              <div key={g.kind}>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <Icon size={12} />
                  {meta.label}
                  <span className="font-mono text-fg-faint">{g.rows.length}</span>
                </div>
                <ul className="mt-1 space-y-1">
                  {g.rows.map((i) => (
                    <li key={i.id} className="rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-1.5">
                      <div className="text-xs font-medium text-fg">{i.title}</div>
                      {i.detail && <div className="mt-0.5 text-[11px] text-fg-subtle">{i.detail}</div>}
                      {i.keys.length > 0 && (
                        <div className="mt-0.5 truncate text-[10.5px] text-fg-faint" title={i.keys.map(titleOf).join(', ')}>
                          {i.keys.map(titleOf).join(', ')}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          {countsLine && <p className="font-mono text-[10.5px] text-fg-faint">{countsLine}</p>}
        </div>
      )}
    </Section>
  )
}

/**
 * Live mode only, under the downloads row of the Documents tab: how the pack
 * splits into the portal's uploads (and the built PDF parts), and what is left
 * to do by hand before submitting. `version` changes whenever the pack does.
 */
export function SubmissionPanel({ slug, items, version }: { slug: string; items: PackItem[]; order?: string[]; version: string }) {
  return (
    <div className="mb-4">
      <ChecklistBlock slug={slug} items={items} version={version} />
    </div>
  )
}
