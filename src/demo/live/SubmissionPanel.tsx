import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Gavel, LoaderCircle, Package, Paperclip, PenLine, Scissors, Stamp, TextCursorInput } from 'lucide-react'
import { fetchChecklist } from '../api/client'
import type { ChecklistKind, SubmissionChecklist } from '../api/types'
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

const KIND_ORDER: ChecklistKind[] = ['sign_every_page', 'stamp_paper', 'notary', 'physical_original', 'blank', 'unembedded', 'approval', 'separate']
const KIND_META: Record<ChecklistKind, { label: string; icon: typeof PenLine }> = {
  sign_every_page: { label: 'Signatures', icon: PenLine },
  stamp_paper: { label: 'Stamp paper', icon: Stamp },
  notary: { label: 'Notary', icon: Gavel },
  physical_original: { label: 'Originals to send', icon: Package },
  blank: { label: 'Blanks to fill', icon: TextCursorInput },
  unembedded: { label: 'Files to insert', icon: Paperclip },
  approval: { label: 'Approvals', icon: Check },
  separate: { label: 'Submitted separately', icon: Scissors },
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

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoading(true)
      try {
        const res: SubmissionChecklist = await fetchChecklist(slug)
        if (cancelled) return
        patchExtras(slug, (x) => ({ ...x, checklist: res }))
        setError(null)
      } catch (e) {
        if (!cancelled) setError(errText(e))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [slug, version, patchExtras])

  const groups = useMemo(() => {
    const list = checklist?.items ?? []
    return KIND_ORDER.map((k) => ({ kind: k, rows: list.filter((i) => i.kind === k) })).filter((g) => g.rows.length > 0)
  }, [checklist])

  const total = checklist?.items.length ?? 0
  const countsLine = checklist
    ? KIND_ORDER.filter((k) => (checklist.counts[k] ?? 0) > 0)
        .map((k) => `${checklist.counts[k]} ${KIND_META[k].label.toLowerCase()}`)
        .join(' · ')
    : ''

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
