import { useCallback, useRef, useState } from 'react'
import { fetchPackManifest, generatePack, packFileUrl, recordOutcome } from '../api/client'
import type { OutcomeInput, OutcomeResponse, OutcomeResult, PackFiles, PackFormat, PackGenerateResult, TenderOutcome } from '../api/types'
import { useData } from '../data/useData'
import { useDemoStore, type Outcome } from '../state/store'
import { useToast } from '../ui/useToast'
import { fileIsCurrent, makePackFile, packFileStore, type MakeDeps } from './packFileState'

/**
 * Live mode only: the server-rendered bid pack (PDF / Word) and the bid
 * outcome that Kieth turns into lessons. Every caller sits behind `live`, so
 * static mode never reaches the service from here.
 */

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const FORMAT_LABEL: Record<PackFormat, string> = { pdf: 'PDF', docx: 'Word file' }

export const RESULT_LABEL: Record<OutcomeResult, string> = { won: 'Won', lost: 'Lost', not_submitted: 'Not submitted' }

/** The walkthrough store's older outcome vocabulary (it drives the pipeline board). */
const STORE_RESULT: Record<OutcomeResult, Outcome['result']> = { won: 'won', lost: 'lost', not_submitted: 'dropped' }

/** A tab this page opened: what the download needs of `Window`. */
export interface TabHandle {
  opener: unknown
  closed: boolean
  location: { href: string }
  document?: { title: string; body: { textContent: string | null } | null }
  close: () => void
}

/** Opens a URL in a new tab without handing it this page; null when the browser blocked the tab. */
export function openTab(open: (url: string) => TabHandle | null, url: string): TabHandle | null {
  const w = open(url)
  if (!w) return null
  try {
    w.opener = null
  } catch {
    // already navigated cross-origin — nothing to detach
  }
  return w
}

function say(tab: TabHandle, title: string, text: string) {
  try {
    if (tab.document) {
      tab.document.title = title
      if (tab.document.body) tab.document.body.textContent = text
    }
  } catch {
    // not this page's tab any more
  }
}

/** A tab still on the blank page after the file was sent to it (the file downloaded) closes after this long. */
export const CLOSE_BLANK_MS = 10_000

export interface DownloadDeps extends MakeDeps {
  fmt: PackFormat
  /** The files the screen shows. */
  files: PackFiles | null
  /** The file's address (the latest file of that format). */
  url: string
  /** `window.open(url, '_blank')`. */
  open: (url: string) => TabHandle | null
  /** `setTimeout`. */
  later?: (fn: () => void, ms: number) => void
}

export type DownloadResult =
  | { outcome: 'opened' | 'blocked' | 'busy' }
  | { outcome: 'made'; res: PackGenerateResult; blocked: boolean }
  | { outcome: 'failed'; error: string }

/**
 * The clicked format, opened in a new tab. A file made in this session from the pack as it stands
 * opens straight away. Otherwise the file is made again first (both formats, so they match), which
 * takes several seconds on a real tender, longer than a browser lets a click open a tab: the tab
 * opens on a blank page at the click and is sent to the file once it is made (closed if that
 * fails).
 */
export async function runDownload(d: DownloadDeps): Promise<DownloadResult> {
  if (d.store.get(d.slug).busy) return { outcome: 'busy' }
  if (fileIsCurrent(d.store.get(d.slug), d.files, d.fmt)) return { outcome: openTab(d.open, d.url) ? 'opened' : 'blocked' }
  // before any await, while the click still counts
  const tab = openTab(d.open, 'about:blank')
  if (tab) say(tab, 'Bid pack', 'HIVE is making the bid pack file. It opens here when it is ready.')
  const made = await makePackFile(d)
  if (!made.ok) {
    try {
      tab?.close()
    } catch {
      // already gone
    }
    return made.busy ? { outcome: 'busy' } : { outcome: 'failed', error: made.error }
  }
  // The files were made, but not the one asked for (the Word copy can fail while the PDF is kept).
  if (!made.res[d.fmt]) {
    try {
      tab?.close()
    } catch {
      // already gone
    }
    return { outcome: 'failed', error: (d.fmt === 'docx' ? made.res.errors?.docx : undefined) ?? 'the file was not made' }
  }
  if (!tab || tab.closed) return { outcome: 'made', res: made.res, blocked: !openTab(d.open, d.url) }
  say(tab, 'Bid pack', 'The bid pack file is downloading. This tab closes by itself.')
  tab.location.href = d.url
  // the file comes as a download, which leaves the tab blank: close it (a tab showing the file is another origin and stays)
  ;(d.later ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
    try {
      if (!tab.closed && tab.location.href === 'about:blank') tab.close()
    } catch {
      // showing the file
    }
  }, CLOSE_BLANK_MS)
  return { outcome: 'made', res: made.res, blocked: false }
}

/**
 * Open the clicked format in a new tab, making the file first unless the one shown was made in
 * this session from the pack as it stands. `busy` is the clicked format.
 */
export function usePackDownload(slug: string) {
  const { getExtras, patchExtras } = useData()
  const toast = useToast()
  const [busy, setBusy] = useState<PackFormat | null>(null)
  const busyRef = useRef(false)

  const download = useCallback(
    async (fmt: PackFormat) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(fmt)
      try {
        // shared with the bid pack view's "Update the file": one file is made at a time
        const r = await runDownload({
          slug,
          fmt,
          files: getExtras(slug)?.packFiles ?? null,
          url: packFileUrl(slug, fmt),
          open: (url) => window.open(url, '_blank'),
          store: packFileStore,
          generate: generatePack,
          fetchManifest: fetchPackManifest,
          patchFiles: (fn) => patchExtras(slug, (x) => ({ ...x, packFiles: fn(x.packFiles) })),
        })
        const blocked = `The browser blocked the new tab — use “Open ${FORMAT_LABEL[fmt]}” beside the buttons.`
        if (r.outcome === 'blocked') toast(blocked, 'warn')
        else if (r.outcome === 'failed') toast(`HIVE could not make the bid pack ${FORMAT_LABEL[fmt]}: ${r.error}`, 'warn')
        else if (r.outcome === 'made') {
          if (r.blocked) toast(blocked, 'warn')
          else toast(r.res.pdf ? `Bid pack file made · ${r.res.pdf.pages} pages.` : `Bid pack ${FORMAT_LABEL[fmt]} made.`, 'ok')
        }
      } finally {
        busyRef.current = false
        setBusy(null)
      }
    },
    [slug, getExtras, patchExtras, toast],
  )

  return { busy, download }
}

/** Record (or replace) the outcome; resolves to the service's answer, or null after a toast. */
export function useOutcomeActions(slug: string) {
  const { patchExtras } = useData()
  const store = useDemoStore()
  const toast = useToast()

  const save = useCallback(
    async (input: OutcomeInput): Promise<OutcomeResponse | null> => {
      let res: OutcomeResponse
      try {
        res = await recordOutcome(slug, input)
      } catch (e) {
        toast(`HIVE did not record the outcome — ${errText(e)}`, 'warn')
        return null
      }
      const outcome: TenderOutcome = res.outcome?.result ? res.outcome : { ...input, recordedAt: new Date().toISOString() }
      const lessons = Array.isArray(res.lessons) ? res.lessons : []
      patchExtras(slug, (x) => ({ ...x, outcome, lessons }))
      store.recordOutcome(slug, { result: STORE_RESULT[outcome.result], reason: outcome.reason ?? '', recordedAt: outcome.recordedAt })
      if (res.lessonsError) {
        toast(
          `Outcome recorded, but Kieth could not draw lessons — ${res.lessonsError}${lessons.length ? ' (earlier lessons kept)' : ''}`,
          'warn',
        )
      } else {
        toast(
          lessons.length
            ? `Outcome recorded · Kieth drew ${lessons.length} lesson${lessons.length > 1 ? 's' : ''} for similar tenders.`
            : 'Outcome recorded.',
          'ok',
        )
      }
      return { ...res, outcome, lessons }
    },
    [slug, patchExtras, store, toast],
  )

  return { save }
}
