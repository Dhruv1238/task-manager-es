import { useState, type ReactNode } from 'react'
import { Check, ChevronDown, LoaderCircle, Pencil, Plus, Sparkles, Tags } from 'lucide-react'
import { categorizeTender, setInputCategories } from '../api/client'
import { normalizeCategories, type CategoryOption, type TenderCategories } from '../api/types'
import { useData } from '../data/useData'
import { fmtDateTime } from '../lib/format'
import { Button, Pill } from '../ui/primitives'
import type { Tone } from '../ui/tones'
import { useToast } from '../ui/useToast'

/**
 * Live mode, Overview: the tender's categories two ways, side by side. Kieth's
 * row is its own multi-select read of the report; "Your input" is what a person
 * tagged. The input is stored for comparison only and never reaches Kieth (the
 * service keeps it out of every prompt), so the two are independent takes.
 */

type Agreement = 'match' | 'partial' | 'differs'

const AGREEMENT: Record<Agreement, { tone: Tone; label: string; title: string }> = {
  match: { tone: 'success', label: 'Match', title: 'Kieth picked exactly the categories you did' },
  partial: { tone: 'warn', label: 'Partial match', title: 'Kieth and you share some categories, not all' },
  differs: { tone: 'danger', label: 'Differs', title: 'Kieth and you have no category in common' },
}

/** Match when the two sets are equal, partial when they overlap, differs when they do not; null if either is empty. */
function agreementOf(a: string[], b: string[]): Agreement | null {
  if (!a.length || !b.length) return null
  const bs = new Set(b)
  const shared = a.filter((x) => bs.has(x)).length
  if (shared === a.length && shared === b.length) return 'match'
  return shared ? 'partial' : 'differs'
}

/** "Haiku" / "Sonnet" / "Opus" from a model id; the service categorises with Haiku unless configured otherwise. */
function modelFamily(model: string | null | undefined): string {
  const m = (model ?? '').toLowerCase()
  if (!m || m.includes('haiku')) return 'Haiku'
  if (m.includes('sonnet')) return 'Sonnet'
  if (m.includes('opus')) return 'Opus'
  return model ?? 'Haiku'
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

function Row({ label, note, title, children }: { label: string; note?: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
      <div className="flex w-24 shrink-0 items-baseline gap-1.5 pt-1 text-xs font-medium text-fg" title={title}>
        {label}
        {note && <span className="font-mono text-[10px] font-normal text-fg-faint">{note}</span>}
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  )
}

export function Categories({ slug, value }: { slug: string; value: TenderCategories | null }) {
  const { live, categories: options, patchExtras } = useData()
  const toast = useToast()
  const [busy, setBusy] = useState<'categorize' | 'save' | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  const [why, setWhy] = useState(false)
  if (!live || !options.length) return null

  /** The known categories among `ids`, in canonical order, as labelled options (never raw ids). */
  const known = (ids: string[] | undefined): CategoryOption[] => (ids ? options.filter((o) => ids.includes(o.id)) : [])
  const canonical = (ids: string[]) => known(ids).map((o) => o.id)

  const model = value?.model ?? null
  const input = value?.input ?? null
  const picks = known(model?.categories)
  const mine = known(input?.categories)
  const pickIds = picks.map((o) => o.id)
  const mineIds = mine.map((o) => o.id)
  const agreement = agreementOf(pickIds, mineIds)
  const reasons = picks.filter((o) => model?.reasons[o.id])
  const dirty = canonical(draft).join('|') !== mineIds.join('|')

  const categorise = async () => {
    if (busy) return
    setBusy('categorize')
    try {
      const next = normalizeCategories(await categorizeTender(slug))
      if (next) patchExtras(slug, (x) => ({ ...x, categories: next }))
      if (!next?.model) toast('Kieth did not return any categories for this tender.', 'warn')
    } catch (e) {
      toast(`Kieth could not categorise the tender — ${errText(e)}`, 'warn')
    } finally {
      setBusy(null)
    }
  }

  const startEdit = () => {
    setDraft(mineIds)
    setEditing(true)
  }

  const toggle = (id: string) => setDraft((cur) => canonical(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  const save = async () => {
    if (busy) return
    const ids = canonical(draft)
    setBusy('save')
    try {
      const next = normalizeCategories(await setInputCategories(slug, ids))
      patchExtras(slug, (x) => ({
        ...x,
        categories: next ?? {
          input: ids.length ? { categories: ids, updatedAt: new Date().toISOString() } : null,
          model: x.categories?.model ?? null,
        },
      }))
      setEditing(false)
    } catch (e) {
      toast(`HIVE did not save your categories — ${errText(e)}`, 'warn')
    } finally {
      setBusy(null)
    }
  }

  const modelTitle = model
    ? [
        model.at ? `Categorised ${fmtDateTime(model.at)}` : 'Categorised',
        model.reportVersion ? `from report v${model.reportVersion}` : '',
        model.model ? `· ${model.model}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    : 'Kieth reads the report and picks every category its scope calls for'
  const inputTitle = `${input?.updatedAt ? `Saved ${fmtDateTime(input.updatedAt)}. ` : ''}Kept for comparison only; Kieth never sees it.`

  return (
    <div className="rounded-2xl border border-line bg-card px-4 py-3" data-testid="tender-categories">
      <div className="flex flex-wrap items-center gap-2">
        <Tags size={14} className="shrink-0 text-brand" />
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Category</span>
        {agreement && (
          <Pill tone={AGREEMENT[agreement].tone} size="xs" dot title={AGREEMENT[agreement].title} className="ml-auto">
            {AGREEMENT[agreement].label}
          </Pill>
        )}
      </div>

      <div className="mt-2.5 space-y-2.5">
        <Row label="Kieth" note={modelFamily(model?.model)} title={modelTitle}>
          {picks.length > 0 ? (
            <>
              {picks.map((o) => (
                <Pill key={o.id} tone="brandtone" title={model?.reasons[o.id] || o.label}>
                  {mineIds.includes(o.id) && <Check size={10} className="shrink-0" aria-label="Also in your input" />}
                  {o.label}
                </Pill>
              ))}
              {reasons.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWhy((v) => !v)}
                  aria-expanded={why}
                  className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-subtle transition hover:bg-fill-2 hover:text-fg"
                >
                  Why
                  <ChevronDown size={12} className={`transition ${why ? 'rotate-180' : ''}`} />
                </button>
              )}
              {why && reasons.length > 0 && (
                <ul className="basis-full space-y-0.5 pt-0.5 text-xs text-fg-muted">
                  {reasons.map((o) => (
                    <li key={o.id}>
                      <span className="font-medium text-fg">{o.label}:</span> {model?.reasons[o.id]}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <span className="text-xs text-fg-subtle">Not categorised yet</span>
              <Button size="sm" variant="secondary" className="h-7" onClick={() => void categorise()} disabled={busy !== null}>
                {busy === 'categorize' ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {busy === 'categorize' ? 'Categorising…' : 'Categorise now'}
              </Button>
            </>
          )}
        </Row>

        <Row label="Your input" title={inputTitle}>
          {editing ? (
            <>
              <div role="group" aria-label="Your categories" className="flex flex-wrap gap-1.5">
                {options.map((o) => {
                  const on = draft.includes(o.id)
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => toggle(o.id)}
                      aria-pressed={on}
                      disabled={busy !== null}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-50 ${
                        on ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${on ? 'bg-brand' : 'bg-fg-faint'}`} />
                      <span className="truncate">{o.label}</span>
                    </button>
                  )
                })}
              </div>
              <div className="flex basis-full flex-wrap items-center gap-1.5 pt-0.5">
                <Button size="sm" variant="primary" className="h-7" onClick={() => void save()} disabled={busy !== null || !dirty}>
                  {busy === 'save' && <LoaderCircle size={13} className="animate-spin" />}
                  {busy === 'save' ? 'Saving…' : draft.length ? 'Save' : 'Save (clear)'}
                </Button>
                <Button size="sm" variant="ghost" className="h-7" onClick={() => setEditing(false)} disabled={busy !== null}>
                  Cancel
                </Button>
                <span className="text-[11px] text-fg-faint">Kept for comparison only. Kieth never sees it.</span>
              </div>
            </>
          ) : mine.length > 0 ? (
            <>
              {mine.map((o) => (
                <Pill key={o.id} tone="neutral" title={o.label}>
                  {pickIds.includes(o.id) && <Check size={10} className="shrink-0" aria-label="Kieth picked it too" />}
                  {o.label}
                </Pill>
              ))}
              <button
                type="button"
                onClick={startEdit}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-fg-subtle transition hover:bg-fill-2 hover:text-fg"
              >
                <Pencil size={11} />
                Edit
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand transition hover:bg-brand-soft"
            >
              <Plus size={12} />
              Add your input
            </button>
          )}
        </Row>
      </div>
    </div>
  )
}
