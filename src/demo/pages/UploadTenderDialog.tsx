import { useEffect, useId, useState, type DragEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { FileText, FileUp, LoaderCircle, Sparkles, TriangleAlert, X } from 'lucide-react'
import { uploadTender } from '../api/client'
import { SOURCE_META } from '../data/feed'
import type { SourcePlatform } from '../data/types'
import { useData } from '../data/useData'
import { DEMO_BASE } from '../routes'
import { Button } from '../ui/primitives'
import { useToast } from '../ui/useToast'

/** The service rejects anything larger (413) and more than this many files (422). */
const MAX_BYTES = 32 * 1024 * 1024
const MAX_FILES = 12
const PLATFORMS = Object.keys(SOURCE_META) as SourcePlatform[]
const ACCEPT = 'application/pdf,.pdf,.xlsx,.xlsm,.xls,.docx'

function isSupported(file: File): boolean {
  return file.type === 'application/pdf' || /\.(pdf|xlsx|xlsm|xls|docx)$/i.test(file.name)
}

function validate(file: File): string | null {
  if (!isSupported(file)) return `${file.name}: only PDF, Excel (BoQ) and Word files can be analysed.`
  if (file.size > MAX_BYTES) return `${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 32 MB.`
  if (file.size === 0) return `${file.name} is empty.`
  return null
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(2)} MB`

const field =
  'w-full rounded-lg border border-line bg-fill-1 px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-brand-edge focus:outline-none'

/**
 * Live mode only: send an RFP to the hive-intel service (POST /api/tenders with
 * autorun), refresh the feed, then open the new tender's workspace, which
 * attaches to the run the upload started.
 */
export default function UploadTenderDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <AnimatePresence>{open && <Dialog onClose={onClose} />}</AnimatePresence>
}

function Dialog({ onClose }: { onClose: () => void }) {
  const { refresh, categories: options } = useData()
  const navigate = useNavigate()
  const toast = useToast()
  const titleId = useId()
  const [files, setFiles] = useState<File[]>([])
  const [platform, setPlatform] = useState<SourcePlatform>('cppp')
  const [title, setTitle] = useState('')
  /** Category ids the person tags the tender with; stored for comparison only, never sent to Kieth. */
  const [picked, setPicked] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  /** Adds files (deduplicated by name and size); the first problem found is shown and that file skipped. */
  const pick = (list: FileList | File[] | null | undefined) => {
    if (!list) return
    const incoming = Array.from(list)
    if (!incoming.length) return
    let problem: string | null = null
    const next = [...files]
    for (const f of incoming) {
      const p = validate(f)
      if (p) {
        problem = problem ?? p
        continue
      }
      if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f)
    }
    if (next.length > MAX_FILES) {
      problem = problem ?? `At most ${MAX_FILES} files per tender.`
      next.length = MAX_FILES
    }
    setError(problem)
    setFiles(next)
  }
  const remove = (name: string, size: number) => setFiles((fs) => fs.filter((f) => !(f.name === name && f.size === size)))
  /** Toggles a category, keeping the list in the service's canonical order. */
  const togglePick = (id: string) =>
    setPicked((cur) => {
      const on = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      return options.filter((o) => on.includes(o.id)).map((o) => o.id)
    })

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault()
    setDragging(false)
    pick(e.dataTransfer.files)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!files.length || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await uploadTender(files, {
        platform,
        title: title.trim() || undefined,
        categories: picked.length ? picked : undefined,
        autorun: true,
      })
      await refresh()
      const pages = res.documents.reduce((n, d) => n + d.pages, 0)
      toast(
        files.length === 1
          ? `${pages} pages received — Kieth is reading ${files[0].name}.`
          : `${files.length} files · ${pages} pages received — Kieth is sorting and reading them.`,
        'ok',
      )
      onClose()
      navigate(`${DEMO_BASE}/tenders/${res.tender.slug}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <motion.div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-canvas/70 px-4 py-8 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <motion.form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={submit}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-lg rounded-3xl border border-line bg-elevated p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-brand">Live · HIVE service</div>
            <h2 id={titleId} className="mt-1 text-xl font-semibold tracking-tight text-fg">
              Upload an RFP
            </h2>
            <p className="mt-1 text-sm text-fg-muted">
              Add everything the buyer published: the RFP, corrigenda, the GeM bid sheet, pre-bid replies, the BoQ
              spreadsheet. Kieth sorts the files, reads them together, fills the 19-section report, checks eligibility
              and drafts the plan. A run usually takes 3–6 minutes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-fg-subtle transition hover:bg-fill-2 hover:text-fg disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-7 text-center transition ${
            dragging ? 'border-brand-edge bg-brand-soft' : 'border-line bg-fill-1 hover:border-line-strong hover:bg-fill-2'
          }`}
        >
          <input
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              pick(e.target.files)
              e.target.value = ''
            }}
          />
          <FileUp size={22} className={files.length ? 'text-brand' : 'text-fg-faint'} />
          <div className="mt-2 text-sm font-medium text-fg">
            {files.length ? 'Drop more files, or click to add' : 'Drop the tender files here, or click to browse'}
          </div>
          <div className="mt-0.5 text-xs text-fg-subtle">PDF, Excel BoQ or Word · up to 32 MB each · up to {MAX_FILES} files</div>
        </label>

        {files.length > 0 && (
          <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-fill-1">
            {files.map((f) => (
              <li key={`${f.name}:${f.size}`} className="flex items-center gap-2.5 px-3 py-2">
                <FileText size={15} className="shrink-0 text-brand" />
                <span className="min-w-0 flex-1 truncate text-sm text-fg">{f.name}</span>
                <span className="shrink-0 text-xs text-fg-subtle">{mb(f.size)}</span>
                <button
                  type="button"
                  onClick={() => remove(f.name, f.size)}
                  disabled={busy}
                  aria-label={`Remove ${f.name}`}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-fg-subtle transition hover:bg-fill-2 hover:text-fg disabled:opacity-50"
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Source</span>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as SourcePlatform)}
              disabled={busy}
              className={field}
            >
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {SOURCE_META[p].label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-fg-subtle">Title (optional)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={busy}
              placeholder="Kieth reads it from the RFP"
              className={field}
            />
          </label>
        </div>
        <div className="mt-1.5 text-[11px] text-fg-faint">{SOURCE_META[platform].description}</div>

        {options.length > 0 && (
          <fieldset className="mt-4" disabled={busy}>
            <legend className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-fg-subtle">
              Category (your call) <span className="normal-case tracking-normal text-fg-faint">· optional, pick any</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {options.map((o) => {
                const on = picked.includes(o.id)
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => togglePick(o.id)}
                    aria-pressed={on}
                    className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
                      on ? 'border-brand-edge bg-brand-soft text-fg' : 'border-line bg-surface text-fg-muted hover:text-fg'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${on ? 'bg-brand' : 'bg-fg-faint'}`} />
                    <span className="truncate">{o.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="mt-1.5 text-[11px] text-fg-faint">
              Stored only to compare with Kieth&apos;s own pick later. Kieth never sees it.
            </div>
          </fieldset>
        )}

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-tone-danger-bd bg-tone-danger-bg px-3 py-2.5 text-xs text-tone-danger-fg">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!files.length || busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
            {busy ? 'Uploading…' : files.length > 1 ? `Upload ${files.length} files and analyse` : 'Upload and analyse'}
          </Button>
        </div>
      </motion.form>
    </motion.div>
  )
}
