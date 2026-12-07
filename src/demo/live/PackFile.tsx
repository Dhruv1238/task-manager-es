import { memo, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, FileCheck2, FileClock, FileDown, FileText, Layers, ListOrdered, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { packFileUrl } from '../api/client'
import { useData } from '../data/useData'
import { PAGE_H, PAGE_W, usePaneScale } from '../pack/useScale'
import { Button, Pill } from '../ui/primitives'
import {
  afterPageFailure,
  EDITED_LABEL,
  fileSize,
  jumpBehavior,
  madeLabel,
  ownNotes,
  PAGE_GAP as GAP,
  PAGE_RETRY_MS,
  pageImageSrc,
  pageImageWidth,
  pagesInView,
  picturesUnavailable,
  reasonCount,
  settle,
  usePackFile,
  type ManifestRow,
  type PackPdfInfo,
} from './packFileState'

/**
 * Live mode, the Bid pack view: once HIVE has made the bid pack file, the screen shows THAT file
 * (its pages as images, loaded as they scroll into view, with a list of what is in it); before
 * that, the in-browser preview with a clear way to make the file. A strip on top says how many
 * pages, whether it is ready to submit or a review copy (and why), and whether the pack changed
 * since the file was made, with "Update the file".
 */

export type PackFileMode = 'file' | 'arrange'

const pageSpan = (start: number, end: number) => (start === end ? `p. ${start}` : `pp. ${start}–${end}`)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ── The strip ──────────────────────────────────────────────────────────────

/** The reasons behind "Review copy" (and any notes or open points), plain words for the screen. */
function Reasons({ pdf, id }: { pdf: PackPdfInfo; id: string }) {
  // notes that only count the lists below are left out
  const notes = ownNotes(pdf)
  return (
    <div id={id} className="mt-2 grid gap-3 rounded-lg border border-line-subtle bg-fill-1 px-3 py-2.5 text-xs sm:grid-cols-2">
      {pdf.toInsert.length > 0 && (
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Still to insert · {pdf.toInsert.length}</div>
          <ul className="mt-1 space-y-1">
            {pdf.toInsert.map((t, i) => (
              <li key={`${i}:${t.key}`} className="min-w-0 break-words text-fg-muted">
                <span className="text-fg-strong">{t.title}</span>
                {t.reason && <span className="text-fg-subtle"> · {t.reason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {notes.length > 0 && (
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">Notes · {notes.length}</div>
          <ul className="mt-1 space-y-1">
            {notes.map((n, i) => (
              <li key={`${i}:${n}`} className="min-w-0 break-words text-fg-muted">
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}
      {pdf.openPoints.length > 0 && (
        <div className="min-w-0 sm:col-span-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
            Left out of the compliance statement · {pdf.openPoints.length}
          </div>
          <ul className="mt-1 space-y-1">
            {pdf.openPoints.map((p, i) => (
              <li key={`${i}:${p.requirement}`} className="min-w-0 break-words text-fg-muted">
                {p.requirement}
                {p.status && <span className="text-fg-subtle"> · {p.status}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * The strip above the Bid pack view. Without a file: what the file is and "Generate the bid pack".
 * With one: pages and size, made when, final or review copy (reasons behind a disclosure), changed
 * since, the file / arrange switch and "Update the file".
 */
export function PackFileStrip({
  pdf,
  generatedAt,
  madeHere = false,
  clockFrozen = false,
  stale,
  busy,
  mode,
  onMode,
  onUpdate,
  reasonsOpen = false,
}: {
  pdf: PackPdfInfo | null
  generatedAt: string | null
  /** The file was made in this session. */
  madeHere?: boolean
  /** The service runs on a frozen clock: its times say nothing. */
  clockFrozen?: boolean
  stale: boolean
  busy: boolean
  mode: PackFileMode
  onMode: (mode: PackFileMode) => void
  onUpdate: () => void
  /** The reasons start open (tests). */
  reasonsOpen?: boolean
}) {
  const [open, setOpen] = useState(reasonsOpen)
  const reasonsId = useId()

  if (!pdf) {
    return (
      <div data-pack-file="none" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-card px-4 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-fill-2 text-fg-subtle">
          <FileDown size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1 basis-72">
          <div className="text-sm font-semibold text-fg">No bid pack file yet</div>
          <p className="mt-0.5 text-xs text-fg-subtle">
            Below is a quick preview. The file HIVE makes is the one to submit: the letterhead on every page, a title page before each
            section, page numbers throughout, the work orders and certificates of the picked past jobs, and the CVs of the picked people.
          </p>
        </div>
        <Button variant="primary" disabled={busy} aria-busy={busy} onClick={onUpdate}>
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <FileDown size={15} />}
          {busy ? 'Making the file…' : 'Generate the bid pack'}
        </Button>
      </div>
    )
  }

  const reasons = reasonCount(pdf)
  const size = fileSize(pdf.bytes)
  const made = madeLabel(generatedAt, { madeHere, clockFrozen })
  return (
    <div data-pack-file={pdf.copy ?? 'file'} className="mb-4 rounded-xl border border-line bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-fill-2 text-fg-subtle">
          {pdf.copy === 'final' ? <FileCheck2 size={16} className="text-success-dot" aria-hidden /> : <FileClock size={16} aria-hidden />}
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-semibold text-fg">Bid pack file</span>
            <span className="text-xs text-fg-subtle">
              {plural(pdf.pages, 'page', 'pages')}
              {size ? ` · ${size}` : ''}
              {made ? ` · ${made}` : ''}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {pdf.copy === 'final' && (
              <Pill tone="success" dot size="xs" title="No review tag on its pages. Signatures, stamp paper and originals are listed under Before you submit">
                Final copy
              </Pill>
            )}
            {pdf.copy === 'review' && (
              <Pill tone="warn" dot size="xs" title="Every page carries a review tag until nothing is left to insert, approve or fill">
                Review copy
              </Pill>
            )}
            {reasons > 0 && (
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={reasonsId}
                className="inline-flex items-center gap-1 rounded text-[11px] font-medium text-fg-muted hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring"
              >
                {pdf.copy === 'review' ? `What is left (${reasons})` : `Notes (${reasons})`}
                <ChevronDown size={11} className={`transition ${open ? 'rotate-180' : ''}`} aria-hidden />
              </button>
            )}
            {stale && (
              <Pill tone="warn" size="xs" title="The pack order, approvals, uploads, drafts, Word copies, past-work picks or team changed after this file was made">
                <TriangleAlert size={10} aria-hidden />
                Changed since this file was made
              </Pill>
            )}
            {pdf.pastWork && (
              <span className="text-[11px] text-fg-subtle">
                Past work: {plural(pdf.pastWork.jobs, 'job', 'jobs')} · {plural(pdf.pastWork.pages, 'page', 'pages')} of work orders and certificates
              </span>
            )}
            {pdf.team && (
              <span className="text-[11px] text-fg-subtle">
                Team: {plural(pdf.team.people, 'person', 'people')} · {plural(pdf.team.pages, 'page', 'pages')} of CVs and certificates
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-line bg-fill-1 p-0.5" role="group" aria-label="Bid pack view">
            {(
              [
                ['file', 'File', <ListOrdered key="f" size={13} />],
                ['arrange', 'Arrange', <Layers key="a" size={13} />],
              ] as const
            ).map(([m, label, icon]) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => onMode(m)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                  mode === m ? 'bg-fill-4 text-fg' : 'text-fg-muted hover:text-fg'
                }`}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
          <Button size="sm" variant={stale ? 'primary' : 'secondary'} disabled={busy} aria-busy={busy} onClick={onUpdate}>
            {busy ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {busy ? 'Updating…' : 'Update the file'}
          </Button>
        </div>
      </div>
      {open && reasons > 0 && <Reasons pdf={pdf} id={reasonsId} />}
    </div>
  )
}

// ── The file: what is in it, and its pages ─────────────────────────────────

const isDesktop = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches

function ManifestList({ rows, current, onGo }: { rows: ManifestRow[]; current: number; onGo: (page: number) => void }) {
  const within = (s: number, e: number) => current >= s && current <= e
  return (
    <ol className="scrollbar-themed max-h-[40vh] overflow-y-auto lg:max-h-[calc(100vh-11.5rem)]">
      {rows.map((r) => {
        const here = within(r.startPage, r.endPage)
        return (
          <li key={r.key} data-manifest-key={r.key} className="border-t border-line-subtle first:border-t-0">
            <button
              type="button"
              onClick={() => onGo(r.startPage)}
              aria-current={here ? 'location' : undefined}
              className={`flex w-full min-w-0 items-start gap-2.5 px-3 py-2 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-ring ${
                here ? 'bg-brand-soft' : 'hover:bg-fill-2'
              }`}
            >
              <span className="w-[4.5rem] shrink-0 pt-px font-mono text-[10.5px] text-fg-faint">{pageSpan(r.startPage, r.endPage)}</span>
              <span className={`min-w-0 flex-1 break-words text-[13px] leading-snug ${here ? 'font-semibold text-fg' : 'font-medium text-fg-strong'}`}>{r.title}</span>
              {r.edited && (
                <Pill tone="info" size="xs" className="mt-px shrink-0" title="Prints from the copy the team edited">
                  {EDITED_LABEL}
                </Pill>
              )}
            </button>
            {r.children.length > 0 && (
              <ol data-manifest-children className="pb-1">
                {r.children.map((c, i) => {
                  const on = within(c.startPage, c.endPage)
                  return (
                    <li key={`${i}:${c.startPage}`}>
                      <button
                        type="button"
                        onClick={() => onGo(c.startPage)}
                        aria-current={on ? 'location' : undefined}
                        className={`flex w-full min-w-0 items-start gap-2.5 py-1 pl-8 pr-3 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-ring ${
                          on ? 'text-fg' : 'text-fg-muted hover:bg-fill-2 hover:text-fg'
                        }`}
                      >
                        <span className="w-[4.5rem] shrink-0 pt-px font-mono text-[10px] text-fg-faint">{pageSpan(c.startPage, c.endPage)}</span>
                        <span className={`min-w-0 flex-1 break-words text-xs leading-snug ${on ? 'font-medium' : ''}`}>{c.title}</span>
                        {c.edited && (
                          <Pill tone="info" size="xs" className="shrink-0" title="Prints from the copy the team edited">
                            {EDITED_LABEL}
                          </Pill>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/**
 * One page of the file: a numbered blank until its image is asked for, the image over that blank
 * (the blank shows while it loads), and a retry for a page that did not load.
 */
export const PageSlot = memo(function PageSlot({
  n,
  total,
  width,
  height,
  src,
  failed,
  onLoad,
  onFail,
  onRetry,
}: {
  n: number
  total: number
  width: number
  height: number
  src: string | null
  failed: boolean
  onLoad: (n: number) => void
  onFail: (n: number) => void
  onRetry: (n: number) => void
}) {
  return (
    <div
      data-page={n}
      className="relative shrink-0 overflow-hidden rounded-[3px] bg-white shadow-[0_10px_34px_-12px_rgba(0,0,0,0.45)] ring-1 ring-black/5"
      style={{ width, height }}
    >
      {failed ? (
        // near the top, so it is in sight when the page is
        <span className="absolute inset-x-0 top-16 flex flex-col items-center gap-1.5 px-3 text-center text-xs text-black/60">
          Page {n} did not load.
          <button
            type="button"
            onClick={() => onRetry(n)}
            aria-label={`Load page ${n} again`}
            className="rounded-md border border-black/20 bg-white px-2 py-0.5 font-medium text-black/75 hover:bg-black/5"
          >
            Try again
          </button>
        </span>
      ) : (
        <>
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs text-black/35">
            Page {n}
            {src && <LoaderCircle size={14} className="animate-spin" aria-hidden />}
          </span>
          {src && (
            <img
              src={src}
              alt={`Page ${n} of ${total}`}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
              onLoad={() => onLoad(n)}
              onError={() => onFail(n)}
            />
          )}
        </>
      )}
    </div>
  )
})

/**
 * The page pictures that failed, and how often each was asked for again. A picture that does not
 * load is asked for once more by itself after a moment; only then does its page offer "Try again".
 */
function usePagePictures() {
  const [failed, setFailed] = useState<ReadonlySet<number>>(() => new Set())
  const [retries, setRetries] = useState<Record<number, number>>({})
  // automatic retries so far, per page (a manual "Try again" starts the count over)
  const auto = useRef(new Map<number, number>())
  const timers = useRef(new Set<number>())
  useEffect(() => {
    const pending = timers.current
    return () => pending.forEach((t) => window.clearTimeout(t))
  }, [])
  const again = useCallback((n: number) => setRetries((r) => ({ ...r, [n]: (r[n] ?? 0) + 1 })), [])
  const onFail = useCallback(
    (n: number) => {
      const tries = auto.current.get(n) ?? 0
      if (afterPageFailure(tries) === 'failed') {
        setFailed((prev) => new Set(prev).add(n))
        return
      }
      auto.current.set(n, tries + 1)
      const t = window.setTimeout(() => {
        timers.current.delete(t)
        again(n)
      }, PAGE_RETRY_MS)
      timers.current.add(t)
    },
    [again],
  )
  const onRetry = useCallback(
    (n: number) => {
      auto.current.delete(n)
      setFailed((prev) => {
        const next = new Set(prev)
        next.delete(n)
        return next
      })
      again(n)
    },
    [again],
  )
  return { failed, retries, onFail, onRetry }
}

const devicePixelRatio = () => (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1)

/** The made file: what is in it (past jobs and the team's people indented under their section) beside its pages. `focusKey` opens at that part. */
export function PackFilePages({ slug, pdf, focusKey = null }: { slug: string; pdf: PackPdfInfo; focusKey?: string | null }) {
  const total = pdf.pages
  const cardRef = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLDivElement>(null)
  const [colRef, scale] = usePaneScale<HTMLDivElement>()
  const w = Math.round(PAGE_W * scale)
  const h = Math.round(PAGE_H * scale)
  const imageW = pageImageWidth(w, devicePixelRatio())
  // none until the pane has its size (the first settle), so no picture is asked for at a width about to change
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(() => new Set())
  const [current, setCurrent] = useState(1)
  const { failed, retries, onFail, onRetry: retry } = usePagePictures()
  const [anyLoaded, setAnyLoaded] = useState(false)
  const frame = useRef<number | null>(null)

  // The pages in view (and one either side) are asked for once scrolling stops, so a long jump
  // does not ask the service for every page on the way.
  const loadInView = useCallback(() => {
    const pane = paneRef.current
    if (!pane) return
    const view = pagesInView(pane.scrollTop, pane.clientHeight, h, total)
    setLoaded((prev) => {
      let missing = false
      for (let n = view.first; n <= view.last; n++) if (!prev.has(n)) missing = true
      if (!missing) return prev
      const next = new Set(prev)
      for (let n = view.first; n <= view.last; n++) next.add(n)
      return next
    })
  }, [h, total])
  const loader = useRef<ReturnType<typeof settle> | null>(null)
  useEffect(() => {
    const l = settle(loadInView)
    loader.current = l
    return () => {
      l.cancel()
      if (loader.current === l) loader.current = null
    }
  }, [loadInView])

  // The page being read follows every frame.
  const measure = useCallback(() => {
    frame.current = null
    const pane = paneRef.current
    if (!pane) return
    setCurrent(pagesInView(pane.scrollTop, pane.clientHeight, h, total).current)
    loader.current?.poke()
  }, [h, total])

  // first paint, and again whenever the page size changes
  useEffect(() => {
    measure()
  }, [measure])
  useEffect(
    () => () => {
      if (frame.current !== null) window.cancelAnimationFrame(frame.current)
    },
    [],
  )
  const onScroll = () => {
    if (frame.current === null) frame.current = window.requestAnimationFrame(measure)
  }

  const topOf = (page: number) => Math.max(0, GAP + (page - 1) * (h + GAP) - 8)
  const go = (page: number) => {
    const pane = paneRef.current
    if (!pane) return
    if (!isDesktop()) cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    // a distant part: straight there, not through every page on the way
    pane.scrollTo({ top: topOf(page), behavior: jumpBehavior(current, page) })
  }

  // Arriving from the list's "Open in bid pack": land on that part of the file once.
  const focusPage = (focusKey && pdf.manifest.find((r) => r.key === focusKey)?.startPage) || 0
  const landed = useRef(false)
  useEffect(() => {
    if (!focusPage || landed.current) return
    // after the pane has its size (a size change before then reschedules with the real page height)
    const t = window.setTimeout(() => {
      landed.current = true
      paneRef.current?.scrollTo({ top: Math.max(0, GAP + (focusPage - 1) * (h + GAP) - 8) })
    }, 120)
    return () => window.clearTimeout(t)
  }, [focusPage, h])

  const onLoad = useCallback(() => setAnyLoaded(true), [])
  const size = fileSize(pdf.bytes)
  const unavailable = picturesUnavailable(failed, anyLoaded ? 1 : 0)

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <div className="overflow-hidden rounded-xl border border-line bg-card lg:sticky lg:top-[7.25rem]">
          <div className="flex items-baseline justify-between gap-2 border-b border-line-subtle px-3 py-2.5">
            <span className="text-xs font-semibold text-fg">In this file</span>
            <span className="font-mono text-[10.5px] text-fg-faint">{plural(pdf.manifest.length, 'part', 'parts')}</span>
          </div>
          {pdf.manifest.length ? (
            <ManifestList rows={pdf.manifest} current={current} onGo={go} />
          ) : (
            <p className="px-3 py-3 text-xs text-fg-subtle">This file came without a list of its parts.</p>
          )}
        </div>
      </div>

      <div ref={cardRef} className="min-w-0 scroll-mt-32 lg:sticky lg:top-[7.25rem]">
        <div className="flex h-[80vh] min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-card lg:h-[calc(100vh-8.25rem)]">
          <div className="flex flex-wrap items-center gap-2 border-b border-line-subtle px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-fg">The file</div>
              {/* not announced: it changes on every scroll */}
              <div className="font-mono text-[11px] text-fg-subtle">
                Page {current} of {total}
              </div>
            </div>
            <a
              href={packFileUrl(slug, 'pdf')}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand hover:bg-brand-soft focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-ring"
            >
              <FileDown size={12} aria-hidden />
              Download this PDF{size ? ` (${size})` : ''}
            </a>
            {unavailable && (
              <p role="status" className="w-full text-xs text-tone-warn-fg">
                Page pictures are not available right now. Download the PDF to read the file.
              </p>
            )}
          </div>
          <div ref={paneRef} onScroll={onScroll} data-pack-pages className="scrollbar-themed relative min-h-0 flex-1 overflow-y-auto bg-fill-2 p-4">
            <div ref={colRef} className="flex flex-col items-center gap-4">
              {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
                <PageSlot
                  key={n}
                  n={n}
                  total={total}
                  width={w}
                  height={h}
                  src={loaded.has(n) ? pageImageSrc(slug, n, imageW, pdf.documentId, retries[n]) : null}
                  failed={failed.has(n)}
                  onLoad={onLoad}
                  onFail={onFail}
                  onRetry={retry}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── The view ───────────────────────────────────────────────────────────────

/**
 * One part of the made file, shown as its real pages (letterhead, page numbers and all), so a single
 * document looks exactly as it does in the bid pack. `children` (the in-browser preview) shows when
 * there is no file yet or the file does not hold this part.
 */
export function ItemFilePages({ slug, itemKey }: { slug: string; itemKey: string }) {
  const file = usePackFile(slug)
  // The wrapper is always there, so the pane is measured from the first paint, file or not.
  const [ref, scale] = usePaneScale<HTMLDivElement>()
  const pdf = file.pdf && file.pdf.pages > 0 ? file.pdf : null
  const row = pdf?.manifest.find((r) => r.key === itemKey && r.startPage > 0 && r.endPage >= r.startPage) ?? null
  return (
    <div ref={ref} data-item-file-pages={pdf && row ? itemKey : undefined}>
      {pdf && row ? (
        // a file made again starts over: no failure of the old file's pictures is carried along
        <ItemPagesOfFile key={pdf.documentId} slug={slug} pdf={pdf} startPage={row.startPage} endPage={row.endPage} scale={scale} stale={file.stale} />
      ) : (
        // no file with this document's pages yet: wait for it, never pages drawn in the browser
        <FileWait slug={slug} what="document" />
      )}
    </div>
  )
}

function ItemPagesOfFile({ slug, pdf, startPage, endPage, scale, stale }: { slug: string; pdf: PackPdfInfo; startPage: number; endPage: number; scale: number; stale: boolean }) {
  const { failed, retries, onFail, onRetry } = usePagePictures()
  const onLoad = useCallback(() => {}, [])
  const w = Math.round(PAGE_W * scale)
  const h = Math.round(PAGE_H * scale)
  const imageW = pageImageWidth(w, devicePixelRatio())
  const pages = Array.from({ length: endPage - startPage + 1 }, (_, i) => startPage + i)
  return (
    <div className="flex flex-col items-center gap-3">
      <p className="self-stretch text-xs text-fg-muted">
        As printed in the bid pack file · {pages.length === 1 ? `page ${startPage}` : `pages ${startPage} to ${endPage}`} of {pdf.pages}
        {stale ? ' · the pack changed since this file was made' : ''}
      </p>
      {pages.map((n) => (
        <PageSlot
          key={n}
          n={n}
          total={pdf.pages}
          width={w}
          height={h}
          src={pageImageSrc(slug, n, imageW, pdf.documentId, retries[n] ?? 0)}
          failed={failed.has(n)}
          onLoad={onLoad}
          onFail={onFail}
          onRetry={onRetry}
        />
      ))}
    </div>
  )
}

/**
 * Live mode's Bid pack view: the strip, then the made file (or, before there is one, or when the
 * reviewer chooses Arrange, `children`: the pack builder with its in-browser preview).
 */
export function LivePackView({ slug, focus = null, children }: { slug: string; focus?: string | null; children: ReactNode }) {
  const file = usePackFile(slug)
  const { clockFrozen } = useData()
  const [mode, setMode] = useState<PackFileMode>('file')
  const pdf = file.pdf && file.pdf.pages > 0 ? file.pdf : null
  const shown: PackFileMode = pdf && mode === 'file' ? 'file' : 'arrange'
  const update = () => {
    void file.regenerate().then((made) => {
      if (made) setMode('file')
    })
  }
  return (
    <div data-live-pack={shown}>
      <PackFileStrip
        pdf={pdf}
        generatedAt={file.files?.generatedAt ?? null}
        madeHere={file.madeHere}
        clockFrozen={clockFrozen}
        stale={file.stale}
        busy={file.busy}
        mode={shown}
        onMode={setMode}
        onUpdate={update}
      />
      {pdf && shown === 'file' ? <PackFilePages key={pdf.documentId} slug={slug} pdf={pdf} focusKey={focus} /> : children}
    </div>
  )
}

/**
 * Live mode, where pages would show but the bid pack file is not there to show them (not made yet,
 * being made, or out of date): a loader or a plain message, never pages drawn in the browser. Those
 * have no letterhead and are not what the file will hold, so they are never passed off as the pack.
 */
export function FileWait({ slug, what = 'pack' }: { slug: string; what?: 'pack' | 'document' }) {
  const file = usePackFile(slug)
  const made = Boolean(file.pdf && file.pdf.pages > 0)
  const busy = file.busy
  const title = busy
    ? made
      ? 'Updating the bid pack file…'
      : 'Making the bid pack file…'
    : made
      ? 'The bid pack file is out of date'
      : 'No bid pack file yet'
  const line = busy
    ? 'Its pages show here as soon as it is ready, letterhead and all. This takes about a minute.'
    : made
      ? `The pack changed since the file was made. Update it to see ${what === 'pack' ? 'the pages' : 'this document'} as they will print.`
      : `Make the file to see ${what === 'pack' ? 'its pages' : "this document's pages"} as they will print.`
  return (
    <div data-file-wait={busy ? 'busy' : made ? 'stale' : 'none'} role="status" className="flex min-h-[320px] flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      {busy ? (
        <LoaderCircle size={28} aria-hidden className="animate-spin text-brand" />
      ) : (
        <FileText size={28} aria-hidden className="text-fg-faint" />
      )}
      <div className="text-sm font-semibold text-fg">{title}</div>
      <p className="max-w-sm text-xs leading-relaxed text-fg-muted">{line}</p>
      {!busy && (
        // the document pane's header already has the document's main action: this one stays secondary there
        <Button size="sm" variant={what === 'pack' ? 'primary' : 'secondary'} onClick={() => void file.regenerate()}>
          <RefreshCw size={13} aria-hidden />
          {made ? 'Update the file' : 'Generate the bid pack'}
        </Button>
      )}
    </div>
  )
}

/** Live mode's page pane in Arrange: the made file when it matches the pack, else `FileWait`. */
export function LiveFilePane({ slug, focus = null }: { slug: string; focus?: string | null }) {
  const file = usePackFile(slug)
  const pdf = file.pdf && file.pdf.pages > 0 ? file.pdf : null
  if (!pdf || file.stale || file.busy) return <FileWait slug={slug} />
  return <PackFilePages key={pdf.documentId} slug={slug} pdf={pdf} focusKey={focus} />
}
