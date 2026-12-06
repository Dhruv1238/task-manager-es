import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { Reorder, useDragControls } from 'framer-motion'
import {
  ArrowDownWideNarrow,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck,
  FilePlus,
  FileWarning,
  FolderPlus,
  GripVertical,
  Layers,
  List,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Undo2,
  X,
  LoaderCircle,
} from 'lucide-react'
import { logoUrl } from '../api/client'
import { useData } from '../data/useData'
import type { RepositoryDoc, TenderBundle } from '../data/types'
import {
  buildItems,
  defaultOrder,
  EXCLUDE_LABEL,
  isSectionKey,
  listRows,
  packOrder,
  paginate,
  PASTWORK_KEY,
  readiness,
  rfpSorted,
  STATUS_LABEL,
  TEAM_KEY,
  type ItemStatus,
  type PackCtx,
  type PackItem,
  type Paged,
  type DraftInfo,
} from '../pack/model'
import { ItemPages } from '../pack/Pages'
import { downloadWord, packFileName, printPack, settleImages } from '../pack/output'
import { forgetUpload, nextUploadKey, rememberUpload } from '../pack/uploads'
import { usePaneScale } from '../pack/useScale'
import '../pack/paper.css'
import { useDemoStore, type UploadMeta } from '../state/store'
import { useDocumentUpload, usePackActions } from '../live/feedback'
import { useAuthoring } from '../live/authoring'
import { PackDownloads } from '../live/PackDownloads'
import { ItemFilePages, LivePackView } from '../live/PackFile'
import { keySetSignature, orderSignature, packFileStore, usePackFile } from '../live/packFileState'
import { usePackWork } from '../lib/packWork'
import { usePackTeam } from '../lib/packTeam'
import { SubmissionPanel } from '../live/SubmissionPanel'
import { FactChips } from '../live/Questions'
import { DraftEditor } from '../live/DraftEditor'
import { PastWorkPanel } from './PastWorkPanel'
import { TeamPanel } from './TeamPanel'
import { factsUnread } from '../api/types'
import { Button, Clamp, ClauseChip, Meter, Pill } from '../ui/primitives'
import type { Tone } from '../ui/tones'
import { useToast } from '../ui/useToast'

type TabId = 'overview' | 'eligibility' | 'documents' | 'scope' | 'financials' | 'risks' | 'plan'
type Filter = 'all' | 'missing' | 'draft' | 'ready'
type Job = { kind: 'print' | 'word'; keys?: string[]; filename: string }
/** What the list shows for a row: its status, or "out" for a generated page the user took out of the pack. */
type RowStatus = ItemStatus | 'out'

const STATUS_TONE: Record<RowStatus, Tone> = {
  ready: 'success',
  approved: 'success',
  attached: 'mint',
  draft: 'accent',
  missing: 'danger',
  generated: 'brandtone',
  out: 'neutral',
}
const READY: RowStatus[] = ['ready', 'approved', 'attached', 'generated']

function StatusIcon({ status, className = '' }: { status: RowStatus; className?: string }) {
  if (status === 'missing') return <FileWarning size={15} className={`shrink-0 text-danger-dot ${className}`} />
  if (status === 'draft') return <FilePlus size={15} className={`shrink-0 text-accent-dot ${className}`} />
  if (status === 'generated' || status === 'out') return <Sparkles size={15} className={`shrink-0 text-brand ${className}`} />
  return <FileCheck size={15} className={`shrink-0 text-success-dot ${className}`} />
}

function StatusPill({ status }: { status: RowStatus }) {
  return (
    <Pill tone={STATUS_TONE[status]} dot size="xs">
      {status === 'out' ? 'Not in pack' : STATUS_LABEL[status]}
    </Pill>
  )
}

const pageRange = (p?: Paged) => (p ? (p.start === p.end ? `p. ${p.start}` : `pp. ${p.start}–${p.end}`) : '')

/** The line that says why a generated section's include switch does nothing (one list per page). */
const FIXED_HINT_ID = 'pack-switch-past-work-hint'

/** Why a generated section stays in the pack: its picks put it there, and only removing them takes it out. */
const SECTION_FIXED: Record<string, { hint: string; packRow: string }> = {
  [PASTWORK_KEY]: {
    hint: 'Comes from Past work: the picked jobs go into the bid pack. Remove the picks there to take it out.',
    packRow: 'Comes from Past work: remove the picks there to take it out of the pack.',
  },
  [TEAM_KEY]: {
    hint: 'Comes from Team: the picked people go into the bid pack. Remove them there to take it out.',
    packRow: 'Comes from Team: remove the picked people there to take it out of the pack.',
  },
}

/** Live: attaching or removing a file changes what a made bid pack file should hold, unless it puts the files back as they were. */
function noteUploads(id: string, before: UploadMeta[], after: UploadMeta[]) {
  packFileStore.change(
    id,
    'uploads',
    keySetSignature(before.map((u) => u.key)),
    keySetSignature(after.map((u) => u.key)),
  )
}
// keys are document names now: escape each other character by its code so two ids never collide
const optionId = (key: string) => `doc-opt-${key.replace(/[^a-z0-9]/gi, (c) => `_${c.charCodeAt(0).toString(16)}`)}`
const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches

// ── Print / export host ────────────────────────────────────────────────────

/** Renders the pack unscaled into #ti-print-root, then prints it or saves it as Word. */
function PrintHost({ job, ctx, onDone }: { job: Job | null; ctx: PackCtx; onDone: () => void }) {
  const [root] = useState(() => {
    const el = document.createElement('div')
    el.id = 'ti-print-root'
    return el
  })
  useEffect(() => {
    document.body.appendChild(root)
    return () => root.remove()
  }, [root])

  useEffect(() => {
    if (!job) return
    let cancelled = false
    const run = async () => {
      await new Promise((r) => window.requestAnimationFrame(() => r(null)))
      await settleImages(root)
      if (cancelled) return
      if (job.kind === 'print') printPack(job.filename, onDone)
      else {
        downloadWord(root, job.filename)
        onDone()
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [job, root, onDone])

  if (!job) return null
  const list = job.keys ? ctx.paged.filter((p) => job.keys?.includes(p.item.key)) : ctx.paged
  return createPortal(
    <div>
      {list.map((p) => (
        <ItemPages key={p.item.key} item={p.item} ctx={ctx} start={p.start} total={ctx.total} sno={p.sno} mode={job.kind} />
      ))}
    </div>,
    root,
  )
}

// ── Shared preview of one item ─────────────────────────────────────────────

function SinglePreview({ ctx, paged, total }: { ctx: PackCtx; paged: Paged; total: number }) {
  const [ref, scale] = usePaneScale<HTMLDivElement>()
  return (
    <div ref={ref} className="flex flex-col items-center gap-3">
      <ItemPages item={paged.item} ctx={ctx} start={paged.start} total={total} sno={paged.sno} mode="screen" scale={scale} />
    </div>
  )
}

// ── List view ──────────────────────────────────────────────────────────────

function ListView({
  items,
  byKey,
  order,
  pagedByKey,
  ctx,
  bundle,
  rowStatus,
  onGo,
  openPack,
  onPrint,
}: {
  items: PackItem[]
  byKey: Map<string, PackItem>
  order: string[]
  pagedByKey: Map<string, Paged>
  ctx: PackCtx
  bundle: TenderBundle
  rowStatus: (d: PackItem) => RowStatus
  onGo: (t: TabId) => void
  openPack: (focus?: string) => void
  onPrint: (job: Job) => void
}) {
  const id = bundle.feed.id
  const store = useDemoStore()
  const { live } = useData()
  const packActions = usePackActions(id)
  const sendUpload = useLiveUpload(id)
  // Live with a made file: page numbers are the file's own, so the list, the preview and the pack agree.
  const madeFile = usePackFile(id).pdf
  const pagesOf = (key: string, p?: Paged) => {
    const row = live ? madeFile?.manifest.find((r) => r.key === key && r.startPage > 0) : undefined
    return row ? (row.startPage === row.endPage ? `p. ${row.startPage}` : `pp. ${row.startPage}–${row.endPage}`) : pageRange(p)
  }
  const toast = useToast()
  // Live, with past work or people picked: each section is a row of its own, before the first row it stands in for.
  const docs = useMemo(() => listRows(items), [items])
  const workJobs = ctx.pastWork?.jobs.length ?? 0
  const teamPeople = ctx.team?.members.length ?? 0
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>(() => (docs.find((d) => d.status === 'missing') ?? docs[0])?.key ?? '')
  const fileRef = useRef<HTMLInputElement>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)

  const matches = (d: PackItem, f: Filter) => {
    const s = rowStatus(d)
    return f === 'all' ? true : f === 'missing' ? s === 'missing' : f === 'draft' ? s === 'draft' : READY.includes(s)
  }
  const counts: Record<Filter, number> = {
    all: docs.length,
    missing: docs.filter((d) => matches(d, 'missing')).length,
    draft: docs.filter((d) => matches(d, 'draft')).length,
    ready: docs.filter((d) => matches(d, 'ready')).length,
  }
  const q = query.trim().toLowerCase()
  const visible = docs.filter((d) => matches(d, filter) && (!q || `${d.title} ${d.format ?? ''} ${d.owner ?? ''}`.toLowerCase().includes(q)))

  // The preview always follows the list: a filter or search that hides the selection moves it.
  const item = visible.find((d) => d.key === selected) ?? visible[0]
  const sysKey = item?.generatedBy ? `sys:${item.generatedBy}` : undefined
  const previewItem = sysKey ? byKey.get(sysKey) : item
  const inPack = item ? order.includes(sysKey ?? item.key) : false
  // A generated section (past work, team) leaves the pack when its picks are removed, not from here.
  const fixed = SECTION_FIXED[sysKey ?? item?.key ?? '']
  const fixedInPack = Boolean(fixed)
  const status = item ? rowStatus(item) : undefined
  const packed = previewItem ? pagedByKey.get(previewItem.key) : undefined
  // A document outside the pack still previews with its own page numbers.
  const shownPaged = previewItem ? (packed ?? paginate([previewItem.key], byKey, bundle).paged[0]) : undefined

  const select = (key: string) => {
    setSelected(key)
    document.getElementById(optionId(key))?.scrollIntoView({ block: 'nearest' })
  }
  const onListKey = (e: ReactKeyboardEvent) => {
    if (!visible.length) return
    const i = visible.findIndex((v) => v.key === item?.key)
    let next: PackItem | undefined
    if (e.key === 'ArrowDown') next = visible[i < 0 ? 0 : Math.min(visible.length - 1, i + 1)]
    else if (e.key === 'ArrowUp') next = visible[i < 0 ? visible.length - 1 : Math.max(0, i - 1)]
    else if (e.key === 'Home') next = visible[0]
    else if (e.key === 'End') next = visible[visible.length - 1]
    if (next) {
      e.preventDefault()
      select(next.key)
    }
  }

  const togglePack = () => {
    if (!item || fixedInPack) return
    const key = sysKey ?? item.key
    packActions.setOrder(inPack ? order.filter((k) => k !== key) : [...order, key], order)
    toast(inPack ? 'Removed from the bid pack.' : 'Added to the end of the bid pack.', 'ok')
  }

  const attach = (file: File) => {
    if (!item) return
    const key = nextUploadKey()
    rememberUpload(key, file)
    const meta: UploadMeta = { key, name: file.name, type: file.type, size: file.size, forKey: item.key }
    const before = store.tender(id).pack?.uploads ?? []
    store.addUpload(id, meta)
    if (live) noteUploads(id, before, [...before, meta])
    toast(`${file.name} attached to “${item.title}”.`, 'ok')
    // Live: the service stores it against the checklist row and reads its facts.
    if (live && item.kind === 'doc') sendUpload(meta, file, item.title)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
      {/* List */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-fill-1 p-0.5" role="group" aria-label="Filter documents">
          {(
            [
              ['all', 'All'],
              ['missing', 'Missing'],
              ['draft', 'Drafts'],
              ['ready', 'Ready'],
            ] as [Filter, string][]
          ).map(([f, label]) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={`flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                filter === f ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'
              }`}
            >
              {label} <span className="font-mono text-[10px] text-fg-faint">{counts[f]}</span>
            </button>
          ))}
        </div>
        <label className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-fill-1 px-2.5 py-1.5 focus-within:border-brand-edge">
          <Search size={13} className="shrink-0 text-fg-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents, annexures, owners"
            aria-label="Search documents"
            className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-faint focus:outline-none"
          />
        </label>
        <ul
          className="scrollbar-themed mt-2 max-h-[45vh] overflow-y-auto rounded-xl border border-line bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring lg:max-h-none lg:overflow-visible"
          role="listbox"
          aria-label="Documents"
          aria-activedescendant={item ? optionId(item.key) : undefined}
          tabIndex={0}
          onKeyDown={onListKey}
        >
          {visible.length === 0 && (
            <li role="presentation" className="px-4 py-8 text-center text-sm text-fg-subtle">
              No documents match.
            </li>
          )}
          {visible.map((d) => {
            const active = d.key === item?.key
            const s = rowStatus(d)
            const p = pagedByKey.get(d.generatedBy ? `sys:${d.generatedBy}` : d.key)
            return (
              <li
                key={d.key}
                id={optionId(d.key)}
                role="option"
                aria-selected={active}
                onClick={() => setSelected(d.key)}
                className={`flex min-w-0 cursor-pointer scroll-mt-32 scroll-mb-4 items-start gap-2.5 border-t border-line-subtle px-3 py-2.5 transition first:border-t-0 ${
                  active ? 'bg-brand-soft' : 'hover:bg-fill-2'
                }`}
              >
                <StatusIcon status={s} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className={`line-clamp-1 text-sm ${active ? 'font-semibold text-fg' : 'font-medium text-fg-strong'}`} title={d.title}>
                    {d.mandatory && <span className="mr-1 text-warn-dot">★</span>}
                    {d.title}
                  </span>
                  <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-subtle">
                    <span className="truncate">
                      {d.key === PASTWORK_KEY
                        ? `${workJobs} ${workJobs === 1 ? 'job' : 'jobs'} · from Past work`
                        : d.key === TEAM_KEY
                          ? `${teamPeople} ${teamPeople === 1 ? 'person' : 'people'} · from Team`
                          : (d.format ?? d.owner)}
                    </span>
                    {d.generatedBy && isSectionKey(`sys:${d.generatedBy}`) ? (
                      <span className="shrink-0 text-fg-faint">· {EXCLUDE_LABEL.generated}</span>
                    ) : p ? (
                      <span className="shrink-0 font-mono text-fg-faint">· {pagesOf(d.key, p)}</span>
                    ) : d.defaultOut && d.defaultOut !== 'generated' ? (
                      <span className="shrink-0 text-fg-faint">· {EXCLUDE_LABEL[d.defaultOut]}</span>
                    ) : null}
                  </span>
                  {live && d.upload && (
                    <span
                      className={`mt-0.5 block truncate text-[11px] ${factsUnread(d.upload.facts) ? 'text-fg-subtle' : 'text-tone-success-fg'}`}
                      title={factsUnread(d.upload.facts) ? d.upload.name : (d.upload.facts?.summary ?? d.upload.name)}
                    >
                      <Paperclip size={10} className="mr-1 inline" />
                      {d.upload.name}
                      {factsUnread(d.upload.facts) ? (
                        <span className="text-fg-subtle"> · Stored · Kieth could not read it yet</span>
                      ) : d.upload.facts?.summary ? (
                        <span className="text-fg-subtle"> · {d.upload.facts.summary}</span>
                      ) : null}
                    </span>
                  )}
                </span>
                <StatusPill status={s} />
              </li>
            )
          })}
        </ul>
        <Button variant="primary" className="mt-3 w-full" onClick={() => openPack()}>
          <BookOpenCheck size={15} />
          Build the bid pack
        </Button>
      </div>

      {/* Preview */}
      <div className={`min-w-0 ${live && item && editingKey === item.key && item.draft ? '' : 'lg:sticky lg:top-[7.25rem]'}`}>
        {item && previewItem && shownPaged && status ? (
          <div className="flex h-[80vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-[calc(100vh-8.25rem)]">
            <div className="border-b border-line-subtle px-4 py-3">
              <div className="line-clamp-2 text-[15px] font-semibold leading-snug text-fg">{item.title}</div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                <StatusPill status={status} />
                {item.mandatory && (
                  <Pill tone="warn" size="xs">
                    ★ mandatory
                  </Pill>
                )}
                {item.format && (
                  <Pill tone="neutral" size="xs" className="max-w-[180px]">
                    {item.format}
                  </Pill>
                )}
                <ClauseChip refText={item.requiredBy} />
              </div>
              {live && item.draft && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-subtle">
                  <Pill tone="brandtone" size="xs">
                    Drafted by HIVE · v{item.draft.version}
                  </Pill>
                  <span>
                    {item.draft.pages} page{item.draft.pages > 1 ? 's' : ''}
                    {item.draft.content.missing.length ? ` · ${item.draft.content.missing.length} blank${item.draft.content.missing.length > 1 ? 's' : ''} to fill` : ' · no blanks'}
                    {item.draft.content.annexure ? ` · ${item.draft.content.annexure}` : ''}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-expanded={editingKey === item.key}
                    onClick={() => setEditingKey((k) => (k === item.key ? null : item.key))}
                  >
                    {editingKey === item.key ? 'Close editor' : 'Edit draft'}
                  </Button>
                  {item.draft.content.missing.length > 0 && (
                    <span className="block w-full truncate text-fg-faint" title={item.draft.content.missing.join('; ')}>
                      {item.draft.content.missing.join('; ')}
                    </span>
                  )}
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {status === 'draft' && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      packActions.setApproved([item.key], true)
                      // live: the made file changes only when it is made again (and it has no DRAFT watermark)
                      toast(live ? 'Draft approved. Update the bid pack file to include it.' : 'Draft approved — the DRAFT watermark is gone from the pack.', 'ok')
                    }}
                  >
                    <Check size={13} />
                    Approve draft
                  </Button>
                )}
                {status === 'approved' && (
                  <Button size="sm" variant="secondary" onClick={() => packActions.setApproved([item.key], false)}>
                    <Undo2 size={13} />
                    Undo approval
                  </Button>
                )}
                {status === 'missing' && (
                  <>
                    <Button size="sm" variant="primary" onClick={() => fileRef.current?.click()}>
                      <Paperclip size={13} />
                      Attach file
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => onGo('plan')}>
                      View task
                    </Button>
                  </>
                )}
                {/* a file the service stored (srv:…) has no local copy to remove */}
                {status === 'attached' && item.upload && !item.upload.key.startsWith('srv:') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const u = item.upload
                      if (!u) return
                      forgetUpload(u.key)
                      const before = store.tender(id).pack?.uploads ?? []
                      store.removeUpload(id, u.key)
                      if (live) {
                        noteUploads(id, before, before.filter((x) => x.key !== u.key))
                        // the store drops a removed file from the order too
                        if (order.includes(u.key)) packFileStore.change(id, 'order', orderSignature(order), orderSignature(order.filter((k) => k !== u.key)))
                      }
                      toast('Attachment removed.', 'ok')
                    }}
                  >
                    <X size={13} />
                    Remove attachment
                  </Button>
                )}
                {sysKey && inPack && (
                  <Button size="sm" variant="secondary" onClick={() => openPack(sysKey)}>
                    <Layers size={13} />
                    Open in bid pack
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!packed}
                  title={packed ? 'Download this document as an editable Word file' : 'Add it to the bid pack to export it'}
                  onClick={() =>
                    onPrint({
                      kind: 'word',
                      keys: [previewItem.key],
                      filename: `${packFileName(bundle.feed.referenceNo)}_${(packed?.sno ?? 0).toString().padStart(2, '0')}`,
                    })
                  }
                >
                  <Download size={13} />
                  Word
                </Button>
                <span className="ml-auto flex items-center gap-2 text-xs text-fg-subtle">
                  {inPack ? (
                    <span className="font-mono">{pagesOf(previewItem?.key ?? item.key, packed)}</span>
                  ) : item.defaultOut && item.defaultOut !== 'generated' ? (
                    EXCLUDE_LABEL[item.defaultOut]
                  ) : (
                    'Not in pack'
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={inPack}
                    aria-label="Include in the bid pack"
                    onClick={togglePack}
                    // still focusable, with the reason read out from the line below
                    aria-disabled={fixedInPack || undefined}
                    aria-describedby={fixedInPack ? FIXED_HINT_ID : undefined}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition ${inPack ? 'bg-brand' : 'bg-fill-4'}${fixedInPack ? ' cursor-not-allowed opacity-60' : ''}`}
                  >
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${inPack ? 'left-[18px]' : 'left-0.5'}`} />
                  </button>
                </span>
              </div>
              {fixed && (
                <p id={FIXED_HINT_ID} className="mt-2 text-[11px] text-fg-subtle">
                  {fixed.hint}
                </p>
              )}
              {item.note && status !== 'missing' && <Clamp key={item.key} text={item.note} lines={2} className="mt-2 text-xs text-fg-subtle" />}
              {live && item.upload?.facts && factsUnread(item.upload.facts) && (
                <div className="mt-2 rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-2 text-xs text-fg-muted">
                  {item.upload.name}: Stored · Kieth could not read it yet
                </div>
              )}
              {live && item.upload?.facts && !factsUnread(item.upload.facts) && (
                <div className="mt-2 rounded-lg border border-line-subtle bg-fill-1 px-2.5 py-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Kieth read {item.upload.name}</div>
                  <FactChips facts={item.upload.facts} className="mt-1" />
                  {item.upload.facts.summary && <Clamp text={item.upload.facts.summary} lines={2} className="mt-1 text-xs text-fg-muted" />}
                </div>
              )}
            </div>
            <div key={previewItem.key} className="scrollbar-themed min-h-0 flex-1 overflow-y-auto bg-fill-2 p-4">
              {live ? (
                // Live: the part's real pages from the made file; the in-browser preview until there is one.
                <ItemFilePages slug={id} itemKey={previewItem.key}>
                  <SinglePreview ctx={ctx} paged={shownPaged} total={packed ? ctx.total : shownPaged.end} />
                </ItemFilePages>
              ) : (
                <SinglePreview ctx={ctx} paged={shownPaged} total={packed ? ctx.total : shownPaged.end} />
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line p-10 text-center text-sm text-fg-subtle">
            {visible.length ? 'Pick a document to preview it.' : 'No documents match this filter.'}
          </div>
        )}
        {live && item?.draft && editingKey === item.key && (
          <DraftEditor key={`${item.key}:${item.draft.version}`} slug={id} item={item} onClose={() => setEditingKey(null)} />
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) attach(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}

/**
 * Live mode: sends an attached PDF to the service (against a checklist row
 * when `forKey` is given) and records the stored id and the facts Kieth read
 * on the upload. Images and failures stay local to this browser.
 */
function useLiveUpload(id: string) {
  const store = useDemoStore()
  const toast = useToast()
  const upload = useDocumentUpload(id)
  const { updateUpload } = store
  return useCallback(
    (meta: UploadMeta, file: File, forKey?: string) => {
      if (file.type !== 'application/pdf') return
      void upload(file, forKey ? { forKey } : { packKey: meta.key }).then((res) => {
        if (!res) return
        updateUpload(id, meta.key, { documentId: res.documentId, facts: res.facts, pages: res.pages })
        if (!res.factsError)
          toast(`Kieth read ${file.name}: ${res.facts.docType || 'document'}${res.facts.issuer ? ` from ${res.facts.issuer}` : ''}.`, 'ok')
      })
    },
    [upload, updateUpload, id, toast],
  )
}

// ── Bid pack builder ───────────────────────────────────────────────────────

function PackRow({
  k,
  item,
  paged,
  active,
  onFocus,
  onUp,
  onDown,
  onRemove,
  onDragStart,
  onDragEnd,
}: {
  k: string
  item: PackItem
  paged?: Paged
  active: boolean
  onFocus: () => void
  onUp?: () => void
  onDown?: () => void
  /** Absent for a generated section (past work, team), which leaves the pack when its picks are removed. */
  onRemove?: () => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const controls = useDragControls()
  return (
    <Reorder.Item
      value={k}
      dragListener={false}
      dragControls={controls}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      whileDrag={{ scale: 1.015, boxShadow: '0 12px 28px -8px rgba(0,0,0,0.45)', zIndex: 5 }}
      className={`group relative flex min-w-0 items-center gap-1.5 border-t border-line-subtle bg-surface px-1.5 py-1.5 first:border-t-0 ${
        active ? 'shadow-[inset_3px_0_0_var(--color-brand)]' : ''
      }`}
    >
      <span
        onPointerDown={(e) => controls.start(e)}
        className="grid h-7 w-6 shrink-0 cursor-grab touch-none place-items-center rounded text-fg-faint hover:bg-fill-3 hover:text-fg active:cursor-grabbing"
        aria-hidden
      >
        <GripVertical size={14} />
      </span>
      <button type="button" onClick={onFocus} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-current={active ? 'true' : undefined}>
        <span className="w-6 shrink-0 text-right font-mono text-[10.5px] text-fg-faint">{paged?.sno || '—'}</span>
        <StatusIcon status={item.status} />
        <span className="min-w-0 flex-1">
          <span className={`line-clamp-1 text-[13px] ${active ? 'font-semibold text-fg' : 'font-medium text-fg-strong'}`} title={item.title}>
            {item.title}
          </span>
          <span className="block truncate font-mono text-[10.5px] text-fg-faint">
            {pageRange(paged)}
            {item.status === 'draft' ? ' · draft' : item.status === 'missing' ? ' · pending' : ''}
          </span>
        </span>
      </button>
      <span className="flex shrink-0 items-center opacity-70 transition group-hover:opacity-100 group-focus-within:opacity-100">
        <button type="button" onClick={onUp} disabled={!onUp} aria-label={`Move ${item.title} up`} className="rounded p-1 text-fg-subtle hover:bg-fill-3 hover:text-fg disabled:opacity-30">
          <ChevronUp size={13} />
        </button>
        <button type="button" onClick={onDown} disabled={!onDown} aria-label={`Move ${item.title} down`} className="rounded p-1 text-fg-subtle hover:bg-fill-3 hover:text-fg disabled:opacity-30">
          <ChevronDown size={13} />
        </button>
        {onRemove ? (
          <button type="button" onClick={onRemove} aria-label={`Remove ${item.title} from the pack`} className="rounded p-1 text-fg-subtle hover:bg-tone-danger-bg hover:text-tone-danger-fg">
            <X size={13} />
          </button>
        ) : (
          <span className="inline-block w-[21px]">
            <span className="sr-only">{(SECTION_FIXED[k] ?? SECTION_FIXED[PASTWORK_KEY]).packRow}</span>
          </span>
        )}
      </span>
    </Reorder.Item>
  )
}

/**
 * Stays mounted so keyboard focus survives Move up / Move down. The local
 * draft follows the committed order whenever it changes; during a drag the
 * committed order cannot change, so the drag is never interrupted.
 */
function PackList({
  committed,
  byKey,
  pagedByKey,
  focus,
  onFocus,
  onCommit,
}: {
  committed: string[]
  byKey: Map<string, PackItem>
  pagedByKey: Map<string, Paged>
  focus: string | null
  onFocus: (k: string) => void
  onCommit: (order: string[]) => void
}) {
  const [draft, setDraft] = useState(committed)
  const [synced, setSynced] = useState(committed)
  if (synced !== committed) {
    setSynced(committed)
    setDraft(committed)
  }
  const latest = useRef(committed)
  const swap = (i: number, j: number) => {
    const next = [...draft]
    ;[next[i], next[j]] = [next[j], next[i]]
    onCommit(next)
  }
  return (
    <Reorder.Group
      axis="y"
      values={draft}
      onReorder={(next: string[]) => {
        latest.current = next
        setDraft(next)
      }}
      className="overflow-hidden rounded-xl border border-line"
    >
      {draft.map((k, i) => {
        const item = byKey.get(k)
        if (!item) return null
        return (
          <PackRow
            key={k}
            k={k}
            item={item}
            paged={pagedByKey.get(k)}
            active={focus === k}
            onFocus={() => onFocus(k)}
            onUp={i > 0 ? () => swap(i, i - 1) : undefined}
            onDown={i < draft.length - 1 ? () => swap(i, i + 1) : undefined}
            onRemove={isSectionKey(k) ? undefined : () => onCommit(draft.filter((x) => x !== k))}
            onDragStart={() => {
              latest.current = draft
            }}
            onDragEnd={() => {
              if (latest.current.join('|') !== committed.join('|')) onCommit(latest.current)
            }}
          />
        )
      })}
    </Reorder.Group>
  )
}

function VaultMenu({ choices, onPick }: { choices: RepositoryDoc[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        wrap.current?.querySelector<HTMLButtonElement>('button[aria-haspopup]')?.focus()
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div ref={wrap} className="sm:relative">
      <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu">
        <FolderPlus size={13} />
        Add from vault
      </Button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-elevated shadow-xl sm:right-auto sm:top-9 sm:mt-0 sm:w-72">
          {choices.length === 0 && <div className="px-3 py-3 text-xs text-fg-subtle">Every vault document is already in the pack.</div>}
          {choices.map((r) => (
            <button
              key={r.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                onPick(r.id)
              }}
              className="flex w-full items-center gap-2 border-t border-line-subtle px-3 py-2 text-left text-xs text-fg-muted first:border-t-0 hover:bg-fill-2 hover:text-fg focus:bg-fill-2 focus:outline-none"
            >
              <FileCheck size={13} className="shrink-0 text-success-dot" />
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="shrink-0 font-mono text-[10px] text-fg-faint">{r.pages}p</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function PackView({
  items,
  byKey,
  order,
  pagedByKey,
  ctx,
  bundle,
  initialFocus,
  onPrint,
  busy,
}: {
  items: PackItem[]
  byKey: Map<string, PackItem>
  order: string[]
  pagedByKey: Map<string, Paged>
  ctx: PackCtx
  bundle: TenderBundle
  initialFocus: string | null
  onPrint: (job: Job) => void
  busy: boolean
}) {
  const id = bundle.feed.id
  const store = useDemoStore()
  const { live } = useData()
  const packActions = usePackActions(id)
  const sendUpload = useLiveUpload(id)
  const toast = useToast()
  const [focus, setFocus] = useState<string | null>(initialFocus)
  const [showOut, setShowOut] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const [scaleRef, scale] = usePaneScale<HTMLDivElement>()
  // Defer the whole context so every preview frame is internally consistent.
  const shown = useDeferredValue(ctx)
  const ready = readiness(order, byKey)
  // Attached files the exported pack cannot carry: images, and (static mode) PDFs this browser holds but the service does not.
  const unembedded = order
    .map((k) => byKey.get(k))
    .filter((i): i is PackItem => Boolean(i?.upload) && i?.status === 'attached' && !i?.upload?.type.startsWith('image/') && !i?.upload?.documentId)
  const excluded = items.filter((i) => !order.includes(i.key) && !(i.kind === 'doc' && i.generatedBy))
  const docsIn = ctx.paged.filter((p) => p.item.kind !== 'sys' || isSectionKey(p.item.key)).length
  const setOrder = packActions.setOrder
  const commit = useCallback((next: string[]) => setOrder(next, order), [setOrder, order])
  const fileName = packFileName(bundle.feed.referenceNo)

  const scrollTo = useCallback((k: string) => {
    const pane = paneRef.current
    const el = pane?.querySelector<HTMLElement>(`[data-pack-key="${CSS.escape(k)}"]`)
    if (!pane || !el) return
    if (!isDesktop()) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    pane.scrollTo({ top: el.offsetTop - 12, behavior: 'smooth' })
  }, [])

  // Arriving from the list's "Open in bid pack": land on that page once.
  useEffect(() => {
    if (!initialFocus) return
    const t = window.setTimeout(() => scrollTo(initialFocus), 120)
    return () => window.clearTimeout(t)
  }, [initialFocus, scrollTo])

  const focusItem = (k: string) => {
    setFocus(k)
    scrollTo(k)
  }

  // Scroll to a newly added item once its pages are actually in the deferred preview.
  const pendingScroll = useRef<string | null>(null)
  useEffect(() => {
    const k = pendingScroll.current
    if (k && shown.paged.some((p) => p.item.key === k)) {
      pendingScroll.current = null
      window.requestAnimationFrame(() => scrollTo(k))
    }
  }, [shown, scrollTo])

  const add = (k: string) => {
    pendingScroll.current = k
    commit([...order, k])
    toast('Added to the end of the pack — drag it into place.', 'ok')
  }

  const vaultChoices = ctx.company.repository.filter((r) => !order.includes(`vault:${r.id}`))

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
      {/* Builder */}
      <div className="min-w-0 space-y-3">
        <div className={`rounded-xl border p-3.5 ${ready.ready ? 'border-tone-success-bd bg-tone-success-bg' : 'border-tone-warn-bd bg-tone-warn-bg'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className={`text-sm font-semibold ${ready.ready ? 'text-tone-success-fg' : 'text-tone-warn-fg'}`}>
              {ready.ready ? 'Ready to submit' : 'Not ready to submit yet'}
            </span>
            <span className="font-mono text-xs text-fg-subtle">
              {docsIn} docs · {ctx.total} pages
            </span>
          </div>
          {!ready.ready && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              {ready.missing.length > 0 && (
                <Pill tone="danger" dot size="xs">
                  {ready.missing.length} pending
                </Pill>
              )}
              {ready.drafts.length > 0 && (
                <Pill tone="accent" dot size="xs">
                  {ready.drafts.length} drafts to approve
                </Pill>
              )}
              {ready.drafts.length > 0 && (
                <button
                  type="button"
                  className="font-medium text-brand hover:underline"
                  onClick={() => {
                    packActions.setApproved(
                      ready.drafts.map((d) => d.key),
                      true,
                    )
                    toast(`${ready.drafts.length} drafts approved.`, 'ok')
                  }}
                >
                  Approve all drafts
                </button>
              )}
              {ready.missing.length > 0 && (
                <button
                  type="button"
                  className="font-medium text-brand hover:underline"
                  onClick={() => {
                    const pending = new Set(ready.missing.map((m) => m.key))
                    commit(order.filter((k) => !pending.has(k)))
                    toast('Pending documents moved out of the pack.', 'ok')
                  }}
                >
                  Move pending out
                </button>
              )}
            </div>
          )}
          {unembedded.length > 0 && (
            <p className="mt-2 text-[11px] text-fg-muted">
              {unembedded.length} attached PDF{unembedded.length > 1 ? 's are' : ' is'} shown in the preview but not embedded in the print or Word file — insert{' '}
              {unembedded.length > 1 ? 'them' : 'it'} at the marked page.
            </p>
          )}
          <Meter
            value={order.length ? 1 - (ready.missing.length + ready.drafts.length) / order.length : 0}
            tone={ready.ready ? 'success' : 'warn'}
            className="mt-2.5"
            height={4}
          />
        </div>

        <div className="relative flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => commit(rfpSorted(order, byKey))} title="Generated pages first, then documents in the order the RFP asks for them">
            <ArrowDownWideNarrow size={13} />
            RFP order
          </Button>
          <VaultMenu choices={vaultChoices} onPick={(rid) => add(`vault:${rid}`)} />
          <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>
            <Paperclip size={13} />
            Attach file
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              packActions.setOrder(undefined, order, defaultOrder(items))
              toast("Back to Kieth's default pack.", 'ok')
            }}
            title="Reset to Kieth's default pack"
          >
            <RotateCcw size={13} />
            Reset
          </Button>
        </div>

        <PackList committed={order} byKey={byKey} pagedByKey={pagedByKey} focus={focus} onFocus={focusItem} onCommit={commit} />
        <p className="text-[11px] text-fg-faint">Drag the handle or use the arrows to reorder. The index and page numbers update as you go.</p>

        <div className="rounded-xl border border-line bg-card">
          <button type="button" onClick={() => setShowOut((v) => !v)} className="flex w-full items-center justify-between px-3 py-2.5 text-left" aria-expanded={showOut}>
            <span className="text-xs font-semibold text-fg">Not in the pack · {excluded.length}</span>
            <ChevronDown size={14} className={`text-fg-subtle transition ${showOut ? 'rotate-180' : ''}`} />
          </button>
          {showOut && (
            <ul className="border-t border-line-subtle">
              {excluded.map((i) => (
                <li key={i.key} className="flex min-w-0 items-center gap-2 border-t border-line-subtle px-3 py-2 first:border-t-0">
                  <StatusIcon status={i.status} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-1 text-xs font-medium text-fg-muted" title={i.title}>
                      {i.title}
                    </span>
                    <span className="block truncate text-[10.5px] text-fg-faint">{i.defaultOut ? EXCLUDE_LABEL[i.defaultOut] : 'Removed by you'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => add(i.key)}
                    aria-label={`Add ${i.title} to the pack`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-brand hover:bg-brand-soft"
                  >
                    <Plus size={12} />
                    Add
                  </button>
                </li>
              ))}
              {excluded.length === 0 && <li className="px-3 py-3 text-xs text-fg-subtle">Everything is in the pack.</li>}
            </ul>
          )}
        </div>
      </div>

      {/* Live preview */}
      <div ref={cardRef} className="min-w-0 scroll-mt-32 lg:sticky lg:top-[7.25rem]">
        <div className="flex h-[80vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-[calc(100vh-8.25rem)]">
          <div className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-fg">Live preview</div>
              <div className="truncate font-mono text-[11px] text-fg-subtle">{fileName}.pdf</div>
            </div>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onPrint({ kind: 'word', filename: fileName })} title="Download an editable Word copy">
              <Download size={13} />
              Word
            </Button>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => onPrint({ kind: 'print', filename: fileName })} title="Print, or choose Save as PDF">
              <Printer size={13} />
              Print / PDF
            </Button>
          </div>
          <div ref={paneRef} className="scrollbar-themed relative min-h-0 flex-1 overflow-y-auto bg-fill-2 p-4">
            <div ref={scaleRef} className="flex flex-col items-center gap-4">
              {shown.paged.map((p) => (
                <div
                  key={p.item.key}
                  data-pack-key={p.item.key}
                  className={`flex flex-col items-center gap-3 rounded-md transition ${focus === p.item.key ? 'ring-2 ring-brand-edge ring-offset-4 ring-offset-transparent' : ''}`}
                >
                  <ItemPages item={p.item} ctx={shown} start={p.start} total={shown.total} sno={p.sno} mode="screen" scale={scale} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            const key = nextUploadKey()
            rememberUpload(key, f)
            const meta: UploadMeta = { key, name: f.name, type: f.type, size: f.size }
            const before = store.tender(id).pack?.uploads ?? []
            store.addUpload(id, meta)
            if (live) noteUploads(id, before, [...before, meta])
            pendingScroll.current = key
            commit([...order, key])
            toast(`${f.name} added to the end of the pack.`, 'ok')
            if (live) sendUpload(meta, f)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}

// ── Tab ────────────────────────────────────────────────────────────────────

export default function DocumentsTab({ bundle, onGo }: { bundle: TenderBundle; onGo: (t: TabId) => void }) {
  const id = bundle.feed.id
  const store = useDemoStore()
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'pack' ? 'pack' : 'list'
  const [packFocus, setPackFocus] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const pack = store.tender(id).pack
  const { company, experience, live, getExtras, getSummary, brandLogo } = useData()
  const serverPack = live ? getExtras(id)?.pack : undefined

  const serverUploads = serverPack?.uploads
  const authored = live ? getExtras(id)?.documents : undefined
  const drafts = useMemo(() => {
    if (!authored?.length) return undefined
    return new Map<string, DraftInfo>(
      authored.map((a) => [a.key, { key: a.key, typeId: a.typeId, title: a.title, pages: a.pages, approved: a.status === 'approved', version: a.version, content: a.content }]),
    )
  }, [authored])
  // Live: the jobs picked in Past work, and the people picked in Team, each go into the pack as one
  // section (the rows a section stands in for read "Generated in the pack").
  const work = usePackWork(id, live)
  const pastWork = live && work.jobs.length > 0
  const people = usePackTeam(id, live)
  const team = live && people.members.length > 0
  const items = useMemo(
    () => buildItems(bundle, company.repository, pack, serverUploads, drafts, pastWork, team),
    [bundle, company, pack, serverUploads, drafts, pastWork, team],
  )
  const authoring = useAuthoring(id)
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const savedOrder = pack?.order
  const order = useMemo(() => packOrder(items, { order: savedOrder }), [items, savedOrder])
  const { paged, total } = useMemo(() => paginate(order, byKey, bundle), [order, byKey, bundle])
  const pagedByKey = useMemo(() => new Map(paged.map((p) => [p.item.key, p])), [paged])
  const logo = live && brandLogo ? logoUrl() : undefined
  const shownWork = pastWork ? work : undefined
  const shownTeam = team ? people : undefined
  const ctx = useMemo<PackCtx>(
    () => ({ bundle, company, experience, paged, total, logoUrl: logo, pastWork: shownWork, team: shownTeam }),
    [bundle, company, experience, paged, total, logo, shownWork, shownTeam],
  )
  // Live: drafts, stored uploads and a new analysis that change after the file was made are watched
  // for every tender from the first load (useWatchPackInputs, beside the data provider).
  const done = useCallback(() => setJob(null), [])

  // Live: a browser with no local pack edits starts from the pack the service mirrored from feedback.
  const hydrated = useRef(false)
  useEffect(() => {
    if (!live || hydrated.current || !serverPack) return
    hydrated.current = true
    if (pack?.order || pack?.approved?.length) return
    // A generated section keeps its place even before its picks have loaded (packOrder ignores it until then).
    const known = serverPack.order.filter((k) => byKey.has(k) || isSectionKey(k))
    if (known.length) store.setPackOrder(id, known)
    if (serverPack.approved.length) store.setApproved(id, serverPack.approved, true)
  }, [live, serverPack, pack, byKey, store, id])

  // A checklist row the pack generates (covering letter, compliance table) only counts while its page is in the pack.
  const rowStatus = useCallback(
    (d: PackItem): RowStatus => (d.generatedBy && !pagedByKey.has(`sys:${d.generatedBy}`) ? 'out' : d.status),
    [pagedByKey],
  )
  const docs = items.filter((i) => i.kind === 'doc')
  const readyCount = docs.filter((d) => READY.includes(rowStatus(d))).length
  const missingCount = docs.filter((d) => d.status === 'missing').length
  // Live: changes whenever what the service checks changes (a new analysis, what is in the pack, approvals, drafts, stored files, past-work jobs, picked people).
  const packVersion = JSON.stringify([
    live ? (getSummary(id)?.reportVersion ?? null) : null,
    [...order].sort(),
    items.filter((i) => i.status === 'approved').map((i) => i.key),
    authored?.map((a) => `${a.key}@${a.version}`) ?? [],
    Object.keys(serverUploads ?? {}).sort(),
    work.jobs.map((j) => j.jobId),
    people.members.map((m) => m.personId),
  ])

  const setView = (next: 'list' | 'pack', focus?: string) => {
    setPackFocus(focus ?? null)
    const p = new URLSearchParams(params)
    if (next === 'pack') p.set('view', 'pack')
    else p.delete('view')
    setParams(p, { replace: true })
  }

  const header: ReactNode = (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[15px] font-semibold text-fg">Documents</span>
          <span className="text-xs text-fg-subtle">
            {readyCount} of {docs.length} ready · {missingCount} missing
          </span>
        </div>
        <Meter value={docs.length ? readyCount / docs.length : 0} tone="success" className="mt-1.5 max-w-sm" height={4} />
      </div>
      <div className="flex rounded-lg border border-line bg-fill-1 p-0.5" role="group" aria-label="Documents view">
        {(
          [
            ['list', 'Documents', <List key="l" size={13} />],
            ['pack', 'Bid pack', <BookOpenCheck key="p" size={13} />],
          ] as const
        ).map(([v, label, icon]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              view === v ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'
            }`}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>
      {live && (
        <Button
          size="sm"
          variant={drafts?.size ? 'secondary' : 'primary'}
          disabled={authoring.busy}
          aria-busy={authoring.busy}
          onClick={() => void authoring.draft({ force: Boolean(drafts?.size) })}
          title="Kieth reads the RFP's prescribed formats once and fills every document it can from the company facts; nothing is invented, blanks stay blank"
        >
          {authoring.busy ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {authoring.busy ? 'Drafting…' : drafts?.size ? 'Redraft documents' : 'Draft the documents'}
        </Button>
      )}
      {/* Live: the pack rendered by the service, next to the in-browser print / Word copies. */}
      {live && <PackDownloads slug={id} />}
    </div>
  )

  // Live: the checklist, Past work and Team, kept mounted across a view switch (Past work and Team publish the picks the pack reads).
  const panels = live ? (
    <div key="panels" className={view === 'pack' ? 'mt-4' : undefined}>
      <SubmissionPanel slug={id} items={items} order={order} version={packVersion} />
      <PastWorkPanel tenderId={id} />
      <TeamPanel tenderId={id} />
    </div>
  ) : null
  const body = (
    <Fragment key="body">
      {view === 'list' ? (
        <ListView
          items={items}
          byKey={byKey}
          order={order}
          pagedByKey={pagedByKey}
          ctx={ctx}
          bundle={bundle}
          rowStatus={rowStatus}
          onGo={onGo}
          openPack={(focus) => setView('pack', focus)}
          onPrint={setJob}
        />
      ) : live ? (
        // Live: the file HIVE made, once there is one; the builder below stays one click away (Arrange).
        <LivePackView slug={id} focus={packFocus}>
          <PackView
            items={items}
            byKey={byKey}
            order={order}
            pagedByKey={pagedByKey}
            ctx={ctx}
            bundle={bundle}
            initialFocus={packFocus}
            onPrint={setJob}
            busy={job !== null}
          />
        </LivePackView>
      ) : (
        <PackView
          items={items}
          byKey={byKey}
          order={order}
          pagedByKey={pagedByKey}
          ctx={ctx}
          bundle={bundle}
          initialFocus={packFocus}
          onPrint={setJob}
          busy={job !== null}
        />
      )}
    </Fragment>
  )

  return (
    <div>
      {header}
      {/* Live, Bid pack view: the file and its strip come first, the panels under it (keyed, so moving them keeps their state). */}
      {live && view === 'pack' ? [body, panels] : [panels, body]}
      <PrintHost job={job} ctx={ctx} onDone={done} />
    </div>
  )
}
