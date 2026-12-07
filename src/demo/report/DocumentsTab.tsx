import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { Reorder, useDragControls } from 'framer-motion'
import {
  ArrowDownWideNarrow,
  BookOpenCheck,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck,
  FilePlus,
  FileWarning,
  FolderCheck,
  FolderPlus,
  GripVertical,
  List,
  Paperclip,
  PencilLine,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Undo2,
  Users,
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
import { nextUploadKey, rememberUpload } from '../pack/uploads'
import { usePaneScale } from '../pack/useScale'
import '../pack/paper.css'
import { useDemoStore, type UploadMeta } from '../state/store'
import { usePackActions } from '../live/feedback'
import { ATTACH_ACCEPT, ATTACH_HINT, attachable, noteUploads, useAttach, useLiveUpload, type AttachApi, type AttachNote } from '../live/attach'
import { usePackChecks, type ChecksApi } from '../live/attachCheck'
import { CheckLine, CheckMark } from '../live/CheckLine'
import { fileState, insertAfter, isExtra, moreActions, packKeysOf, putBack, standInKey, withExtras, type MoreActionId } from '../live/docActions'
import { DocMenu } from '../live/DocMenu'
import { HeldSuggestions } from '../live/HeldSuggestions'
import { useHeld, type HeldApi } from '../live/held'
import { SubmitStrip } from '../live/SubmitStrip'
import type { RowDoc } from '../live/checklist'
import { useAuthoring } from '../live/authoring'
import { PackDownloads } from '../live/PackDownloads'
import { ItemFilePages, LiveFilePane, LivePackView } from '../live/PackFile'
import { usePackFile } from '../live/packFileState'
import { usePackEdits, type PackEditsApi } from '../live/packEdits'
import { EditedTag, ROW_BUTTON_PLAIN, ROW_BUTTON_STRONG, WordEditControls } from '../live/WordEdit'
import { EDIT_HERE_READY, EditHereHost } from '../live/EditHere'
import { pastWorkPicks, usePackWork } from '../lib/packWork'
import { teamPicks, usePackTeam } from '../lib/packTeam'
import { docsStatus, packStatus, readSubView, subViewsFor, teamStatus, withSubView, workStatus, type SubStatus, type SubView } from '../live/subViews'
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
/** What the file picker is open for: a file for the document itself, pages after it, or a new copy of an added file. */
type PickMode = 'attach' | 'after' | 'replace-extra'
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

function AttachNoteLine({ note, className = '' }: { note: AttachNote; className?: string }) {
  if (note.kind === 'sending')
    return (
      <span role="status" className={`flex min-w-0 items-center gap-1.5 text-[11px] text-fg-muted ${className}`}>
        <LoaderCircle size={11} className="shrink-0 animate-spin" aria-hidden />
        <span className="min-w-0 truncate">{note.text}</span>
      </span>
    )
  return (
    <span role={note.kind === 'error' ? 'alert' : 'status'} className={`block min-w-0 break-words text-[11px] ${note.kind === 'error' ? 'text-tone-danger-fg' : 'text-fg-muted'} ${className}`}>
      {note.text}
    </span>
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
  attachApi,
  held,
  pickFileFor,
  checks,
  selected,
  onSelect,
  editingKey,
  setEditingKey,
  wordEdits,
  onEditHere,
  menuAsk,
  onAskEdit,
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
  /** Attaching files: shared with the "Before you submit" strip. */
  attachApi: AttachApi
  /** Live: files the company already holds for the documents still to insert. */
  held: HeldApi
  /** Opens the file picker for one document (a file for it, pages after it, or a new copy of an added file). */
  pickFileFor: (key: string, mode?: PickMode) => void
  /** Live: whether each attached file looks like what its document asks for. */
  checks: ChecksApi
  /** The document picked in the list (null: the first that needs a file). */
  selected: string | null
  onSelect: (key: string) => void
  /** The document whose blanks are being filled. */
  editingKey: string | null
  setEditingKey: (key: string | null) => void
  /** Live: which documents can be edited, and the copies the team already stored. */
  wordEdits: PackEditsApi
  /** Opens the in-app editor for a document (by the key its copy is stored under). */
  onEditHere: (key: string, title: string) => void
  /** The document whose list of ways to edit was asked for (from the strip, or a row's "Edit"); `n` changes with each ask. */
  menuAsk: { key: string; n: number } | null
  /** Asks for a document's ways to edit. */
  onAskEdit: (key: string) => void
}) {
  const id = bundle.feed.id
  const { live } = useData()
  const packActions = usePackActions(id)
  // Live with a made file: page numbers are the file's own, so the list, the preview and the pack agree.
  const packFile = usePackFile(id)
  const madeFile = packFile.pdf
  const pagesOf = (key: string, p?: Paged) => {
    const row = live ? madeFile?.manifest.find((r) => r.key === key && r.startPage > 0) : undefined
    return row ? (row.startPage === row.endPage ? `p. ${row.startPage}` : `pp. ${row.startPage}–${row.endPage}`) : pageRange(p)
  }
  const toast = useToast()
  // Live, with past work or people picked: each section is a row of its own, before the first row it stands in for.
  // The generated page a row prints as (its own `generatedBy`, or live, the covering letter a letter row folds into).
  const standInOf = useCallback((d: PackItem) => standInKey(d, { live, order }), [live, order])
  // Files added to the pack on their own sit under the document they follow, so "Add pages after" shows where it went.
  const docs = useMemo(() => {
    const rows = listRows(items)
    const rowOf = new Map<string, string>()
    for (const r of rows) {
      const s = standInOf(r)
      if (s && !rowOf.has(s)) rowOf.set(s, r.key)
    }
    return withExtras(rows, items, order, (k) => rowOf.get(k))
  }, [items, order, standInOf])
  const workJobs = ctx.pastWork?.jobs.length ?? 0
  const teamPeople = ctx.team?.members.length ?? 0
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const { notes: attachNotes, setNote, removeLocal } = attachApi
  const setSelected = onSelect
  /** The key a document's edits are stored under: its own, or the generated page that stands in for it (the list row and the preview use the same). */
  const wordKeyOf = (d: PackItem) => standInOf(d) ?? d.key
  /** The keys that put a row in the pack, and whether it is there now. */
  const packKeysFor = (d: PackItem) => packKeysOf(d, standInOf(d))
  const inPackRow = (d: PackItem) => order.includes(standInOf(d) ?? d.key)
  /** Taken out of the pack by the team (not left out by Kieth, not a section its picks decide): greyed, with "Put back". */
  const removedRow = (d: PackItem) => !inPackRow(d) && !SECTION_FIXED[standInOf(d) ?? d.key] && !(d.defaultOut && d.defaultOut !== 'generated')
  const setInPack = (d: PackItem, on: boolean) => {
    const keys = packKeysFor(d)
    packActions.setOrder(on ? putBack(order, keys, defaultOrder(items)) : order.filter((k) => !keys.includes(k)), order)
    toast(on ? 'Back in the bid pack.' : 'Taken out of the bid pack. It stays in this list: Put back brings it back.', 'ok')
  }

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
  const wanted = selected ?? (docs.find((d) => rowStatus(d) === 'missing') ?? docs[0])?.key
  const item = visible.find((d) => d.key === wanted) ?? visible[0]
  const sysKey = item ? standInOf(item) : undefined
  const previewItem = sysKey ? byKey.get(sysKey) : item
  const inPack = item ? inPackRow(item) : false
  // A generated section (past work, team) leaves the pack when its picks are removed, not from here.
  const fixed = SECTION_FIXED[sysKey ?? item?.key ?? '']
  const fixedInPack = Boolean(fixed)
  const status = item ? rowStatus(item) : undefined
  const packed = previewItem ? pagedByKey.get(previewItem.key) : undefined
  // A document outside the pack still previews with its own page numbers.
  const shownPaged = previewItem ? (packed ?? paginate([previewItem.key], byKey, bundle).paged[0]) : undefined
  // Live: the selected document through Word and back, under the same key as its list row (its own,
  // or the generated page that stands in for it).
  const wordKey = item ? wordKeyOf(item) : ''
  const canWord = Boolean(wordKey) && wordEdits.editable(wordKey)
  const wordCopy = canWord ? wordEdits.edit(wordKey) : null
  // the made file shows the Word copy once it is made (again) after the upload
  const wordCopyShown = Boolean(madeFile?.manifest.some((r) => r.key === wordKey && r.startPage > 0)) && !packFile.stale && !packFile.busy
  const itemNote = item ? attachNotes[item.key] : undefined
  const itemSending = itemNote?.kind === 'sending'
  // The blanks editor: for a draft with blanks to fill, and the only editor where a document cannot be edited any other way.
  const blanks = item?.draft?.content.missing.length ?? 0
  const fillBlanks =
    live && item?.draft && (blanks > 0 || !canWord) ? (
      <Button
        size="sm"
        variant={!canWord && status === 'draft' && blanks > 0 ? 'primary' : 'secondary'}
        aria-expanded={editingKey === item.key}
        title={blanks > 0 ? 'Type in what the records did not give' : 'Change the wording of this draft'}
        onClick={() => setEditingKey(editingKey === item.key ? null : item.key)}
      >
        <PencilLine size={13} aria-hidden />
        {editingKey === item.key ? 'Close' : blanks > 0 ? 'Fill the blanks' : 'Edit'}
      </Button>
    ) : null
  // One main action at a time. Editable and not yet edited: "Edit" leads (after "Attach file" for a document with no file).
  const editFirst = canWord && !wordCopy && status !== 'missing'
  const blanksFirst = !canWord && status === 'draft' && blanks > 0
  // The rest of what is known about the document, one click away.
  const [details, setDetails] = useState(false)
  const detailsId = useId()
  const shownNote = item?.note && status !== 'missing' ? item.note : ''
  const hasDetails = Boolean(shownNote || (live && (item?.draft || item?.upload?.facts)))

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
    setInPack(item, !inPack)
  }

  // ── What can be done to the selected document besides its main action ──
  const itemFile = item ? fileState(item, live, held.inserted) : 'none'
  const itemRemoved = item ? removedRow(item) : false
  const itemCheck = item ? checks.of(item) : undefined
  /** A new file for the document: a new copy of an added file, else a file the pack prints for it. */
  const replaceFor = (d: PackItem) => {
    setSelected(d.key)
    pickFileFor(d.key, isExtra(d) ? 'replace-extra' : 'attach')
  }
  const removeFile = (d: PackItem) => {
    const st = fileState(d, live, held.inserted)
    if (st === 'held') {
      void held.undo(d.key)
      return
    }
    if (st !== 'local' || !d.upload) return
    removeLocal(d.upload)
    setNote(d.key, null)
    toast(isExtra(d) ? 'Added file removed from the pack.' : 'File removed.', 'ok')
  }
  const more = item
    ? moreActions({
        live,
        kind: item.kind,
        status: status ?? item.status,
        generatedBy: item.generatedBy,
        inPack,
        fixed: fixedInPack,
        leftOut: Boolean(item.defaultOut && item.defaultOut !== 'generated'),
        file: itemFile,
        hasPages: Boolean(packed),
        canWord,
        standIn: Boolean(sysKey),
      })
    : []
  const onMore = (id: MoreActionId) => {
    if (!item || !previewItem) return
    if (id === 'replace') pickFileFor(item.key, 'attach')
    else if (id === 'remove-file') removeFile(item)
    // the new pages follow what prints for this document (the generated page standing in for it, if any)
    else if (id === 'add-after') pickFileFor(sysKey ?? item.key, 'after')
    else if (id === 'remove') setInPack(item, false)
    else if (id === 'put-back') setInPack(item, true)
    else if (id === 'open-in-pack') openPack(sysKey)
    else if (id === 'view-task') onGo('plan')
    else if (id === 'word')
      onPrint({
        kind: 'word',
        keys: [previewItem.key],
        filename: `${packFileName(bundle.feed.referenceNo)}_${(packed?.sno ?? 0).toString().padStart(2, '0')}`,
      })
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
              {q ? 'No document matches that search. Clear it, or try another word.' : 'No documents under this filter. Pick All to see every document.'}
            </li>
          )}
          {visible.map((d) => {
            const active = d.key === item?.key
            const s = rowStatus(d)
            const printKey = standInOf(d) ?? d.key
            const p = pagedByKey.get(printKey)
            // a row a generated section stands in for has nothing of its own to edit: the section's row has the controls
            const standIn = Boolean(d.generatedBy && isSectionKey(`sys:${d.generatedBy}`))
            const note = attachNotes[d.key]
            const sending = note?.kind === 'sending'
            // taken out of the pack by the team: greyed, one click from going back
            const removed = removedRow(d)
            const extra = isExtra(d)
            const faded = removed ? 'opacity-55' : ''
            return (
              <li
                key={d.key}
                id={optionId(d.key)}
                role="option"
                aria-selected={active}
                data-removed={removed || undefined}
                onClick={() => setSelected(d.key)}
                className={`flex min-w-0 cursor-pointer scroll-mt-32 scroll-mb-4 items-start gap-2.5 border-t border-line-subtle py-2.5 pr-3 transition first:border-t-0 ${extra ? 'pl-7' : 'pl-3'} ${
                  active ? 'bg-brand-soft' : 'hover:bg-fill-2'
                }`}
              >
                <StatusIcon status={s} className={`mt-0.5 ${faded}`} />
                <div className="min-w-0 flex-1">
                  <span className={`line-clamp-1 text-sm ${active ? 'font-semibold text-fg' : 'font-medium text-fg-strong'} ${faded}`} title={d.title}>
                    {d.mandatory && <span className="mr-1 text-warn-dot">★</span>}
                    {d.title}
                  </span>
                  <span className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-fg-subtle ${faded}`}>
                    <span className="truncate">
                      {d.key === PASTWORK_KEY
                        ? `${workJobs} ${workJobs === 1 ? 'job' : 'jobs'} · from Past work`
                        : d.key === TEAM_KEY
                          ? `${teamPeople} ${teamPeople === 1 ? 'person' : 'people'} · from Team`
                          : extra
                            ? `Added pages · ${d.kind === 'vault' ? 'from the vault' : 'attached by you'}`
                            : (d.format ?? d.owner)}
                    </span>
                    {d.generatedBy && isSectionKey(`sys:${d.generatedBy}`) ? (
                      <span className="shrink-0 text-fg-faint">· {EXCLUDE_LABEL.generated}</span>
                    ) : removed ? (
                      <span className="shrink-0 text-fg-faint">· Taken out of the pack</span>
                    ) : p ? (
                      <span className="shrink-0 font-mono text-fg-faint">· {pagesOf(printKey, p)}</span>
                    ) : d.defaultOut && d.defaultOut !== 'generated' ? (
                      <span className="shrink-0 text-fg-faint">· {EXCLUDE_LABEL[d.defaultOut]}</span>
                    ) : null}
                  </span>
                  {live && d.upload && (
                    <span className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] ${faded}`}>
                      <span
                        className={`min-w-0 truncate ${factsUnread(d.upload.facts) ? 'text-fg-subtle' : 'text-tone-success-fg'}`}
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
                      {/* whether the file looks like what is asked: amber or red only, a file that looks right shows nothing extra */}
                      <CheckMark check={checks.of(d)} />
                    </span>
                  )}
                  {/* One action per row. Taken out of the pack: put it back. A document the team has to supply: attach it; an attached one: replace it. */}
                  {removed ? (
                    <span data-put-back-row className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Put ${d.title} back in the bid pack`}
                        onClick={(e) => {
                          e.stopPropagation()
                          setInPack(d, true)
                        }}
                        className={ROW_BUTTON_PLAIN}
                      >
                        <Undo2 size={12} aria-hidden />
                        Put back
                      </button>
                    </span>
                  ) : s === 'missing' || s === 'attached' ? (
                    <span data-attach-row className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <button
                        type="button"
                        disabled={sending}
                        aria-busy={sending}
                        aria-label={`${s === 'missing' ? 'Attach a file for' : 'Replace the file of'} ${d.title} (${ATTACH_HINT})`}
                        onClick={(e) => {
                          e.stopPropagation()
                          replaceFor(d)
                        }}
                        className={s === 'missing' ? ROW_BUTTON_STRONG : ROW_BUTTON_PLAIN}
                      >
                        {sending ? <LoaderCircle size={12} className="animate-spin" aria-hidden /> : <Paperclip size={12} aria-hidden />}
                        {sending ? 'Sending…' : s === 'missing' ? 'Attach file' : 'Replace file'}
                      </button>
                      {!note && <span className="text-[11px] text-fg-subtle">{ATTACH_HINT}</span>}
                      {s === 'missing' && !note && (held.byKey.get(d.key)?.suggestions.length ?? 0) > 0 && (
                        <span data-held-chip className="inline-flex items-center gap-1 text-[11px] font-medium text-brand" title="The company already holds a file for this. Select the document to insert it.">
                          <FolderCheck size={11} aria-hidden />
                          In the vault
                        </span>
                      )}
                      {note && note.kind !== 'sending' && <AttachNoteLine note={note} className="w-full" />}
                    </span>
                  ) : !standIn && wordEdits.editable(wordKeyOf(d)) ? (
                    // A document HIVE typed: edit it (the preview header has every way to do it).
                    <span data-edit-row className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Edit ${d.title}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          // the in-app editor when it is there; else this document's ways to edit, in the preview header
                          if (EDIT_HERE_READY) {
                            setSelected(d.key)
                            onEditHere(wordKeyOf(d), d.title)
                          } else onAskEdit(d.key)
                        }}
                        className={s === 'draft' && !wordEdits.edit(wordKeyOf(d)) ? ROW_BUTTON_STRONG : ROW_BUTTON_PLAIN}
                      >
                        <PencilLine size={12} aria-hidden />
                        Edit
                      </button>
                      <EditedTag api={wordEdits} itemKey={wordKeyOf(d)} short />
                    </span>
                  ) : null}
                </div>
                <StatusPill status={removed ? 'out' : s} />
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
      {/* self-start: the pane is as tall as itself, not as the list, so it stays in sight while the list scrolls */}
      <div className={`min-w-0 lg:self-start ${live && item && editingKey === item.key && item.draft ? '' : 'lg:sticky lg:top-[7.25rem]'}`}>
        {item && previewItem && shownPaged && status ? (
          <div className="flex h-[80vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-[calc(100vh-8.25rem)]">
            {/* Short: the title with where it sits in the pack, its state, then what to do next. The rest is behind "Details". */}
            <div data-preview-header className="border-b border-line-subtle px-4 py-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="line-clamp-2 min-w-0 flex-1 text-[15px] font-semibold leading-snug text-fg" title={item.title}>
                  {item.title}
                </div>
                <span className="flex shrink-0 items-center gap-2 pt-0.5 text-xs text-fg-subtle">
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
                    title={fixedInPack ? undefined : inPack ? 'In the bid pack: switch off to take it out' : 'Not in the bid pack: switch on to add it'}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card ${inPack ? 'bg-brand' : 'bg-fill-4'}${fixedInPack ? ' cursor-not-allowed opacity-60' : ''}`}
                  >
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${inPack ? 'left-[18px]' : 'left-0.5'}`} />
                  </button>
                </span>
              </div>
              <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                <StatusPill status={itemRemoved ? 'out' : status} />
                {isExtra(item) && (
                  <Pill tone="neutral" size="xs" title="A file added to the pack on its own, after the document above it in the list">
                    Added pages
                  </Pill>
                )}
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
                {live && item.draft && (
                  <Pill tone="brandtone" size="xs" title={`Drafted by HIVE from the company's records · version ${item.draft.version}`}>
                    Drafted · v{item.draft.version}
                  </Pill>
                )}
                {live && blanks > 0 && (
                  <Pill tone="warn" size="xs" title={item.draft?.content.missing.join('; ')}>
                    {blanks} blank{blanks > 1 ? 's' : ''} to fill
                  </Pill>
                )}
                <EditedTag api={wordEdits} itemKey={wordKey} />
              </div>
              <div data-preview-actions className="mt-2.5 flex flex-wrap items-center gap-2">
                {/* Taken out of the pack by the team: putting it back is the step to take. */}
                {itemRemoved && (
                  <Button size="sm" variant="primary" onClick={() => setInPack(item, true)}>
                    <Undo2 size={13} aria-hidden />
                    Put back in the pack
                  </Button>
                )}
                {status === 'missing' && (
                  <>
                    <Button size="sm" variant={itemRemoved ? 'secondary' : 'primary'} disabled={itemSending} aria-busy={itemSending} onClick={() => pickFileFor(item.key)}>
                      {itemSending ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <Paperclip size={13} aria-hidden />}
                      {itemSending ? 'Sending…' : 'Attach file'}
                    </Button>
                    <span className="text-[11px] text-fg-subtle">{ATTACH_HINT}</span>
                  </>
                )}
                {status === 'attached' && (
                  <>
                    <Button
                      size="sm"
                      // a file that looks like something else: replacing it is the step to take
                      variant={!itemRemoved && (itemCheck?.status === 'mismatch' || itemCheck?.status === 'unread') ? 'primary' : 'secondary'}
                      disabled={itemSending}
                      aria-busy={itemSending}
                      onClick={() => replaceFor(item)}
                    >
                      {itemSending ? <LoaderCircle size={13} className="animate-spin" aria-hidden /> : <Paperclip size={13} aria-hidden />}
                      {itemSending ? 'Sending…' : 'Replace file'}
                    </Button>
                    <span className="text-[11px] text-fg-subtle">{ATTACH_HINT}</span>
                  </>
                )}
                {/* Live, a document HIVE typed: "Edit" (here, or through Word), then the team's own copy if there is one. */}
                <WordEditControls
                  // the list of ways opens when the strip asks for this document's editing choices
                  key={`${wordKey}:${menuAsk?.key === item.key ? menuAsk.n : ''}`}
                  api={wordEdits}
                  itemKey={wordKey}
                  title={item.title}
                  layout="header"
                  variant={editFirst ? 'primary' : 'secondary'}
                  menuOpen={menuAsk?.key === item.key}
                  onEditHere={() => onEditHere(wordKey, item.title)}
                />
                {fillBlanks}
                {status === 'draft' && (
                  <Button
                    size="sm"
                    // one main action at a time: the wording first, approval once it is settled
                    variant={editFirst || blanksFirst ? 'secondary' : 'primary'}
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
                {/* The rest (replace with a file, add pages after, take it out, remove its file, Word, open in the pack): one menu. */}
                <DocMenu key={item.key} title={item.title} actions={itemRemoved ? more.filter((a) => a.id !== 'put-back') : more} onAction={onMore} />
                {hasDetails && (
                  <button
                    type="button"
                    onClick={() => setDetails((v) => !v)}
                    aria-expanded={details}
                    aria-controls={detailsId}
                    className="ml-auto inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium text-fg-subtle hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring"
                  >
                    Details
                    <ChevronDown size={11} className={`transition ${details ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                )}
              </div>
              {itemNote && itemNote.kind !== 'sending' && <AttachNoteLine note={itemNote} className="mt-2" />}
              {/* Live: whether the attached file looks like what is asked (HIVE compares what it read with this document).
                  "Replace file" is the header's main button then, so the line does not repeat it. */}
              {!itemSending && <CheckLine check={itemCheck} className="mt-2" />}
              {/* Live: a file the company already holds for this document, one click from being inserted. */}
              {live && <HeldSuggestions itemKey={item.key} held={held} className="mt-2.5" />}
              {fixed && (
                <p id={FIXED_HINT_ID} className="mt-2 text-[11px] text-fg-subtle">
                  {fixed.hint}
                </p>
              )}
              {hasDetails && (
                <div id={detailsId} hidden={!details} data-preview-details>
                  {live && item.draft && (
                    <p className="mt-2 text-[11px] text-fg-subtle">
                      Drafted by HIVE · {item.draft.pages} page{item.draft.pages > 1 ? 's' : ''}
                      {item.draft.content.annexure ? ` · ${item.draft.content.annexure}` : ''}
                      {blanks > 0 ? ` · Blanks: ${item.draft.content.missing.join('; ')}` : ' · no blanks'}
                    </p>
                  )}
                  {shownNote && <p className="mt-2 text-xs text-fg-subtle">{shownNote}</p>}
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
              )}
            </div>
            <div key={previewItem.key} className="scrollbar-themed min-h-0 flex-1 overflow-y-auto bg-fill-2 p-4">
              {wordCopy && !wordCopyShown && (
                <p data-word-copy-note role="status" className="mb-3 flex items-start gap-2 rounded-lg border border-tone-info-bd bg-tone-info-bg px-3 py-2 text-xs text-tone-info-fg">
                  {packFile.busy && <LoaderCircle size={13} className="mt-px shrink-0 animate-spin" aria-hidden />}
                  <span className="min-w-0">
                    {packFile.busy
                      ? 'Updating the bid pack file with your edited copy…'
                      : madeFile
                        ? 'Your edited copy is what prints. These pages are from before it: update the bid pack file to see it.'
                        : 'Your edited copy is what prints. It shows here once the bid pack file is made.'}
                  </span>
                </p>
              )}
              {live ? (
                // Live: the part's real pages from the made file, or a loader until there are some.
                <ItemFilePages slug={id} itemKey={previewItem.key} />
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
          <DraftEditor key={`${item.key}:${item.draft.version}`} slug={id} item={item} wordCopy={wordCopy} onClose={() => setEditingKey(null)} />
        )}
      </div>
    </div>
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
      <div ref={cardRef} className="min-w-0 scroll-mt-32 lg:sticky lg:top-[7.25rem] lg:self-start">
        <div className="flex h-[80vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-[calc(100vh-8.25rem)]">
          <div className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-fg">{live ? 'The bid pack file' : 'Live preview'}</div>
              <div className="truncate font-mono text-[11px] text-fg-subtle">{fileName}.pdf</div>
            </div>
            {/* live: the made files are downloaded from the top of the tab (the browser print has no letterhead) */}
            {!live && (
              <>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => onPrint({ kind: 'word', filename: fileName })} title="Download an editable Word copy">
                  <Download size={13} />
                  Word
                </Button>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => onPrint({ kind: 'print', filename: fileName })} title="Print, or choose Save as PDF">
                  <Printer size={13} />
                  Print / PDF
                </Button>
              </>
            )}
          </div>
          <div ref={paneRef} className="scrollbar-themed relative min-h-0 flex-1 overflow-y-auto bg-fill-2 p-4">
            {/* Live: only the made file's pages (with the letterhead), else a loader; never browser-drawn pages. */}
            {live && <LiveFilePane slug={id} focus={focus} />}
            <div ref={scaleRef} className="flex flex-col items-center gap-4" hidden={live}>
              {!live && shown.paged.map((p) => (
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
        accept={ATTACH_ACCEPT}
        className="hidden"
        tabIndex={-1}
        aria-hidden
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
            if (live) void sendUpload(meta, f)
          }
          e.target.value = ''
        }}
      />
    </div>
  )
}

// ── Sub-views ──────────────────────────────────────────────────────────────

const SUB_META: Record<SubView, { label: string; icon: typeof List }> = {
  docs: { label: 'Documents', icon: List },
  work: { label: 'Past work', icon: Briefcase },
  team: { label: 'Team', icon: Users },
  pack: { label: 'Bid pack', icon: BookOpenCheck },
}

/** The mark beside a sub-view's name: a tick when all is covered, an amber count for what is open. */
function SubMark({ status }: { status: SubStatus }) {
  if (status.kind === 'none') return null
  return (
    <span data-sub-status={status.kind} title={status.title} className="inline-flex items-center">
      {status.kind === 'ok' && <Check size={12} strokeWidth={3} className="text-success-dot" aria-hidden />}
      {status.kind === 'open' && (
        <span className="rounded-full border border-tone-warn-bd bg-tone-warn-bg px-1.5 font-mono text-[10px] font-semibold leading-4 text-tone-warn-fg">{status.n}</span>
      )}
      {status.kind === 'count' && <span className="font-mono text-[10px] text-fg-faint">{status.n}</span>}
      {status.kind === 'changed' && <span className="h-1.5 w-1.5 rounded-full bg-warn-dot" aria-hidden />}
      <span className="sr-only">: {status.title}</span>
    </span>
  )
}

/** The switch between the tab's sub-views, in the header card. */
function SubViewSwitch({ views, current, status, onPick }: { views: SubView[]; current: SubView; status: Record<SubView, SubStatus>; onPick: (v: SubView) => void }) {
  return (
    <div className="scrollbar-themed flex max-w-full overflow-x-auto rounded-lg border border-line bg-fill-1 p-0.5" role="group" aria-label="Documents view">
      {views.map((v) => {
        const Icon = SUB_META[v].icon
        return (
          <button
            key={v}
            type="button"
            data-sub-view={v}
            aria-pressed={current === v}
            onClick={() => onPick(v)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring ${
              current === v ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'
            }`}
          >
            <Icon size={13} aria-hidden />
            {SUB_META[v].label}
            <SubMark status={status[v]} />
          </button>
        )
      })}
    </div>
  )
}

// ── Tab ────────────────────────────────────────────────────────────────────

export default function DocumentsTab({ bundle, onGo }: { bundle: TenderBundle; onGo: (t: TabId) => void }) {
  const id = bundle.feed.id
  const store = useDemoStore()
  const [params, setParams] = useSearchParams()
  const [packFocus, setPackFocus] = useState<string | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  const pack = store.tender(id).pack
  const { company, experience, live, getExtras, getSummary, brandLogo } = useData()
  // Which part of the tab shows: the documents (default), Past work, Team or the bid pack. Kept in the URL.
  const sub = readSubView(params, live)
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
  const workCriteria = useSyncExternalStore(pastWorkPicks.subscribe, () => (live ? pastWorkPicks.get(id) : null), () => (live ? pastWorkPicks.get(id) : null))
  const teamRoles = useSyncExternalStore(teamPicks.subscribe, () => (live ? teamPicks.get(id) : null), () => (live ? teamPicks.get(id) : null))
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

  // Live: the documents the bid pack file prints a "To be inserted" page for (as the made file and the service's check say).
  const packFile = usePackFile(id)
  const checklist = live ? getExtras(id)?.checklist : undefined
  const madeToInsert = packFile.pdf?.toInsert
  const toInsert = useMemo(() => {
    const keys = new Set<string>()
    if (!live) return keys
    for (const t of madeToInsert ?? []) keys.add(t.key)
    for (const i of checklist?.items ?? []) if (i.kind === 'unembedded') for (const k of i.keys) keys.add(k)
    return keys
  }, [live, madeToInsert, checklist])
  // A checklist row the pack generates (covering letter, compliance table) only counts while its page is in the pack.
  // Live: a document with a format but nothing typed or attached yet still needs its file, whatever the row says.
  const rowStatus = useCallback(
    (d: PackItem): RowStatus =>
      d.generatedBy && !pagedByKey.has(`sys:${d.generatedBy}`)
        ? 'out'
        : (d.status === 'draft' || d.status === 'approved') && !d.draft && toInsert.has(d.key)
          ? 'missing'
          : d.status,
    [pagedByKey, toInsert],
  )
  const docs = items.filter((i) => i.kind === 'doc')
  const readyCount = docs.filter((d) => READY.includes(rowStatus(d))).length
  const missingCount = docs.filter((d) => rowStatus(d) === 'missing').length
  const wordEdits = usePackEdits(id)
  const wordCopies = wordEdits.signature
  // Live: changes whenever what the service checks changes (a new analysis, what is in the pack, approvals, drafts, stored files, past-work jobs, picked people, Word copies).
  const packVersion = JSON.stringify([
    live ? (getSummary(id)?.reportVersion ?? null) : null,
    [...order].sort(),
    items.filter((i) => i.status === 'approved').map((i) => i.key),
    authored?.map((a) => `${a.key}@${a.version}`) ?? [],
    Object.keys(serverUploads ?? {}).sort(),
    // files this browser attached, once the service has them
    (pack?.uploads ?? []).map((u) => u.documentId).filter(Boolean).sort(),
    work.jobs.map((j) => j.jobId),
    people.members.map((m) => m.personId),
    wordCopies,
  ])

  // Attaching a file to a document: one picker for the list, the preview header and the strip.
  const attachApi = useAttach(id, items, order)
  // Live: files the company already holds for the documents still to insert. Inserting one (or taking
  // it out) changes what a made bid pack file should hold, so that file is made again.
  const madeFile = useRef(packFile)
  useEffect(() => {
    madeFile.current = packFile
  }, [packFile])
  const onHeldChanged = useCallback(() => {
    if (madeFile.current.pdf) void madeFile.current.regenerate()
  }, [])
  const held = useHeld(id, live, packVersion, onHeldChanged)
  // Live: whether each attached file looks like what its document asks for (read again with the pack).
  const checks = usePackChecks(id, live, packVersion)
  const packActions = usePackActions(id)
  const fileRef = useRef<HTMLInputElement>(null)
  const attachFor = useRef<{ key: string; mode: PickMode } | null>(null)
  const pickFileFor = (key: string, mode: PickMode = 'attach') => {
    attachFor.current = { key, mode }
    fileRef.current?.click()
  }
  /** The file picked: for the document itself, as pages after it, or in place of an added file. */
  const onPicked = (f: File, { key, mode }: { key: string; mode: PickMode }) => {
    if (mode === 'after') return attachApi.addAfter(f, key)
    const target = byKey.get(key)
    if (mode === 'replace-extra') return attachApi.replaceExtra(f, key, target ? fileState(target, live, held.inserted) === 'local' : false)
    attachApi.attach(f, key)
    // A row folded into Past work or Team leaves the section once it has a file of its own: it goes in the pack next to it.
    const section = target?.generatedBy ? `sys:${target.generatedBy}` : undefined
    if (section && isSectionKey(section) && (!live || attachable(f)) && !order.includes(key)) packActions.setOrder(insertAfter(order, section, key), order)
  }
  // The document picked in the list, and the one whose blanks are being filled (the strip sets both).
  const [selected, setSelected] = useState<string | null>(null)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  // The document whose ways to edit were asked for from the strip, and the one open in the in-app editor.
  const [menuAsk, setMenuAsk] = useState<{ key: string; n: number } | null>(null)
  const [hereDoc, setHereDoc] = useState<{ key: string; title: string } | null>(null)
  // What the strip needs of each document, and the ones whose file the service already has.
  const stripDocs = useMemo(() => new Map<string, RowDoc>(items.map((i) => [i.key, { key: i.key, status: i.status, drafted: Boolean(i.draft) }])), [items])
  const stored = useMemo(() => new Set(items.filter((i) => i.upload?.documentId).map((i) => i.key)), [items])

  const setSub = (next: SubView, focus?: string) => {
    setPackFocus(focus ?? null)
    setParams(withSubView(params, next), { replace: true })
  }

  // The small mark on each sub-view: what is still open there.
  const packOpen = useMemo(() => {
    const r = readiness(order, byKey)
    return r.missing.length + r.drafts.length
  }, [order, byKey])
  const subStatus: Record<SubView, SubStatus> = {
    docs: docsStatus(missingCount, docs.length),
    work: workStatus(workCriteria),
    team: teamStatus(teamRoles),
    pack: packStatus({ pages: live ? (packFile.pdf?.pages ?? null) : null, stale: packFile.stale, open: live ? 0 : packOpen }),
  }

  const header: ReactNode = (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-2xl border border-line bg-card px-4 py-3">
      <div className="min-w-0 flex-1 basis-40">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[15px] font-semibold text-fg">Documents</span>
          <span className="text-xs text-fg-subtle">
            {readyCount} of {docs.length} ready · {missingCount} missing
          </span>
        </div>
        <Meter value={docs.length ? readyCount / docs.length : 0} tone="success" className="mt-1.5 max-w-sm" height={4} />
      </div>
      <SubViewSwitch views={subViewsFor(live)} current={sub} status={subStatus} onPick={(v) => setSub(v)} />
      {live && (
        <Button
          size="sm"
          variant={drafts?.size ? 'secondary' : 'primary'}
          disabled={authoring.busy}
          aria-busy={authoring.busy}
          onClick={() => void authoring.draft({ force: Boolean(drafts?.size) })}
          title="Kieth fills every document the tender gives a format for, from the company's records. Nothing is made up: what is not on record stays blank"
        >
          {authoring.busy ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {authoring.busy ? 'Drafting…' : drafts?.size ? 'Redraft documents' : 'Draft the documents'}
        </Button>
      )}
      {/* Live: the bid pack file's downloads. While nothing is drafted yet, drafting is the step to take, so they stay quiet. */}
      {live && <PackDownloads slug={id} quiet={!drafts?.size} />}
    </div>
  )

  /** From the strip: the document picked in the list, with its editor open when it has blanks to fill. */
  const showInList = (key: string, edit: boolean) => {
    const item = byKey.get(key)
    // a row a generated page stands in for is picked by its own key
    setSelected(key)
    const storedAs = (item && standInKey(item, { live, order })) ?? key
    const choices = edit && wordEdits.editable(storedAs)
    // the ways to edit it, where there is a choice; else the blanks editor of a draft
    setMenuAsk((prev) => (choices ? { key, n: (prev?.n ?? 0) + 1 } : null))
    setEditingKey(edit && !choices && item?.draft ? key : null)
    if (sub !== 'docs') setSub('docs')
  }

  const builder = (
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
  )

  return (
    <div data-documents-sub={sub}>
      {header}
      {/* Live: what is left before submitting, compact; out of the way on Past work and Team. */}
      {live && (
        <div hidden={sub === 'work' || sub === 'team'}>
          <SubmitStrip
            slug={id}
            version={packVersion}
            docs={stripDocs}
            stored={stored}
            notes={attachApi.notes}
            on={{
              onAttach: pickFileFor,
              onEdit: (key) => showInList(key, true),
              onShow: (key) => showInList(key, false),
              onOpenCv: () => setSub('team'),
            }}
          />
        </div>
      )}
      {sub === 'docs' && (
        <ListView
          items={items}
          byKey={byKey}
          order={order}
          pagedByKey={pagedByKey}
          ctx={ctx}
          bundle={bundle}
          rowStatus={rowStatus}
          onGo={onGo}
          openPack={(focus) => setSub('pack', focus)}
          onPrint={setJob}
          attachApi={attachApi}
          held={held}
          pickFileFor={pickFileFor}
          checks={checks}
          selected={selected}
          onSelect={(key) => {
            setSelected(key)
            setMenuAsk(null)
          }}
          editingKey={editingKey}
          setEditingKey={setEditingKey}
          wordEdits={wordEdits}
          onEditHere={(key, title) => setHereDoc({ key, title })}
          menuAsk={menuAsk}
          onAskEdit={(key) => showInList(key, true)}
        />
      )}
      {/* Live: the file HIVE made, once there is one; the builder stays one click away (Arrange). */}
      {sub === 'pack' && (live ? <LivePackView slug={id} focus={packFocus}>{builder}</LivePackView> : builder)}
      {/* Live: Past work and Team show in their own sub-views only. They stay mounted, because they hold the
          picks the document list and the bid pack read. */}
      {live && (
        <>
          <div data-sub-panel="work" hidden={sub !== 'work'}>
            <PastWorkPanel tenderId={id} />
          </div>
          <div data-sub-panel="team" hidden={sub !== 'team'}>
            <TeamPanel tenderId={id} />
          </div>
        </>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={ATTACH_ACCEPT}
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          const pick = attachFor.current
          if (f && pick) onPicked(f, pick)
          e.target.value = ''
        }}
      />
      {/* Live: the in-app editor, over the page. What it saves is the copy that prints, so the file is made again. */}
      {live && hereDoc && (
        <EditHereHost slug={id} itemKey={hereDoc.key} title={hereDoc.title} onClose={() => setHereDoc(null)} onSaved={() => void wordEdits.saved()} />
      )}
      <PrintHost job={job} ctx={ctx} onDone={done} />
    </div>
  )
}
