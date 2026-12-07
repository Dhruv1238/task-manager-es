import { useState } from 'react'
import { Plus, TriangleAlert, X } from 'lucide-react'
import { saveDocumentEdit } from '../api/client'
import type { DraftDocument, DraftSection, PackEdit } from '../api/types'
import { useData } from '../data/useData'
import type { PackItem } from '../pack/model'
import { Button, Pill } from '../ui/primitives'
import { useToast } from '../ui/useToast'

const INPUT =
  'w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-fg placeholder:text-fg-faint focus:border-brand-edge focus:outline-none focus:ring-2 focus:ring-brand-ring'
const LABEL = 'text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle'

/** A textarea that grows with its content (no scrollbars inside the editor). */
function Area({ value, onChange, label, rows = 2 }: { value: string; onChange: (v: string) => void; label: string; rows?: number }) {
  return (
    <textarea
      value={value}
      rows={Math.max(rows, Math.min(12, Math.ceil(value.length / 90)))}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      className={`${INPUT} resize-y leading-snug`}
    />
  )
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className={LABEL}>{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  )
}

/**
 * "Fill the blanks": the fields and wording of a document HIVE drafted (live mode), typed in on
 * the page. It changes the draft itself (saved on the service as a new version), so what is filled
 * in here stays when the document is drafted again from the records; "Edit" (WordEdit.tsx) instead
 * replaces the printed document with the team's own copy. The section structure is fixed and
 * tables are filled by the service.
 *
 * `wordCopy`: the team's own copy is stored for this document. That copy is what prints, so the
 * editor says that what is saved here does not reach the bid pack until the copy is removed.
 */
export function DraftEditor({ slug, item, wordCopy = null, onClose }: { slug: string; item: PackItem; wordCopy?: PackEdit | null; onClose: () => void }) {
  const draft = item.draft
  const { patchExtras } = useData()
  const toast = useToast()
  const [doc, setDoc] = useState<DraftDocument | null>(() => (draft ? structuredClone(draft.content) : null))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!draft || !doc) return null
  const blanks = draft.content.missing
  const heading = blanks.length > 0 ? 'Fill the blanks' : 'Edit the wording'

  const setTop = (patch: Partial<DraftDocument>) => setDoc((d) => (d ? { ...d, ...patch } : d))
  const setSection = (i: number, fn: (s: DraftSection) => DraftSection) =>
    setDoc((d) => (d ? { ...d, sections: d.sections.map((s, j) => (j === i ? fn(s) : s)) } : d))
  const setList = (i: number, key: 'paragraphs' | 'numbered', j: number, v: string) =>
    setSection(i, (s) => ({ ...s, [key]: s[key].map((x, k) => (k === j ? v : x)) }))

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const saved = await saveDocumentEdit(slug, draft.key, doc)
      patchExtras(slug, (x) => ({
        ...x,
        documents: x.documents.some((d) => d.key === saved.key) ? x.documents.map((d) => (d.key === saved.key ? saved : d)) : [...x.documents, saved],
      }))
      toast(`Saved as version ${saved.version}`, 'ok')
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={`${heading}: ${draft.title}`}
      className="mt-3 rounded-2xl border border-line bg-card p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) onClose()
        else if (e.key === 's' && (e.ctrlKey || e.metaKey) && !busy) {
          e.preventDefault()
          void save()
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm font-semibold text-fg">{heading}</div>
        <Pill tone="brandtone" size="xs">
          Version {draft.version} · saves as version {draft.version + 1}
        </Pill>
        <span className="ml-auto text-[11px] text-fg-subtle">Ctrl+S saves · Esc cancels</span>
      </div>
      {wordCopy && (
        <p data-word-copy-prints role="note" className="mt-3 flex items-start gap-2 rounded-lg border border-tone-warn-bd bg-tone-warn-bg px-2.5 py-2 text-xs text-tone-warn-fg">
          <TriangleAlert size={13} className="mt-px shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            Your edited copy ({wordCopy.filename}) is what prints in the bid pack. Changes saved here stay with the generated version and do not print
            until you remove that copy.
          </span>
        </p>
      )}

      {blanks.length > 0 && (
        <p data-blanks className="mt-3 rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-2 text-xs text-fg-muted">
          <span className="font-semibold text-fg">Not on record, still blank:</span> {blanks.join('; ')}
        </p>
      )}

      <div className="mt-3 space-y-3">
        <Labeled label="Title">
          <input value={doc.title} aria-label="Title" onChange={(e) => setTop({ title: e.target.value })} className={INPUT} />
        </Labeled>
        <div className="grid gap-3 sm:grid-cols-2">
          <Labeled label="Addressee">
            <Area label="Addressee" value={doc.addressee} onChange={(v) => setTop({ addressee: v })} />
          </Labeled>
          <Labeled label="Subject">
            <Area label="Subject" value={doc.subject} onChange={(v) => setTop({ subject: v })} />
          </Labeled>
        </div>

        {doc.sections.map((s, i) => (
          <fieldset key={i} className="rounded-xl border border-line-subtle bg-fill-1 p-3">
            <legend className="px-1 text-[11px] text-fg-faint">Section {i + 1}</legend>
            <div className="space-y-2">
              <Labeled label="Heading">
                <input
                  value={s.heading}
                  onChange={(e) => setSection(i, (x) => ({ ...x, heading: e.target.value }))}
                  className={INPUT}
                />
              </Labeled>

              {s.paragraphs.map((p, j) => (
                <div key={j} className="flex items-start gap-1.5">
                  <div className="min-w-0 flex-1">
                    <Area label={`Section ${i + 1} paragraph ${j + 1}`} value={p} onChange={(v) => setList(i, 'paragraphs', j, v)} />
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove paragraph ${j + 1} of section ${i + 1}`}
                    title="Remove paragraph"
                    onClick={() => setSection(i, (x) => ({ ...x, paragraphs: x.paragraphs.filter((_, k) => k !== j) }))}
                  >
                    <X size={13} />
                  </Button>
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setSection(i, (x) => ({ ...x, paragraphs: [...x.paragraphs, ''] }))}>
                <Plus size={13} />
                Add paragraph
              </Button>

              {s.numbered.map((n, j) => (
                <div key={j} className="flex items-start gap-2">
                  <span className="mt-1.5 w-6 shrink-0 text-right text-xs tabular-nums text-fg-subtle">{j + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <Area label={`Section ${i + 1} clause ${j + 1}`} value={n} onChange={(v) => setList(i, 'numbered', j, v)} />
                  </div>
                </div>
              ))}

              {s.fields.map((f, j) => (
                <label key={j} className="grid items-center gap-1.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
                  <span className="text-xs text-fg-muted" title={f.source ? `Source: ${f.source}` : undefined}>
                    {f.label}
                  </span>
                  <input
                    value={f.value}
                    onChange={(e) =>
                      setSection(i, (x) => ({ ...x, fields: x.fields.map((y, k) => (k === j ? { ...y, value: e.target.value } : y)) }))
                    }
                    className={INPUT}
                  />
                </label>
              ))}

              {s.table && (
                <p className="rounded-lg border border-dashed border-line px-2.5 py-1.5 text-xs text-fg-subtle">
                  Table{s.table.caption ? ` “${s.table.caption}”` : ''}: {s.table.rows.length} row{s.table.rows.length === 1 ? '' : 's'}. Tables are filled in
                  from the company records and cannot be changed here.
                </p>
              )}
            </div>
          </fieldset>
        ))}

        <Labeled label="Notes">
          <Area label="Notes" value={doc.notes} onChange={(v) => setTop({ notes: v })} />
        </Labeled>
      </div>

      {error && (
        <div role="alert" className="mt-3 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-2.5 py-1.5 text-xs text-tone-danger-fg">
          The changes were not saved: {error}
        </div>
      )}
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : `Save as version ${draft.version + 1}`}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </section>
  )
}
