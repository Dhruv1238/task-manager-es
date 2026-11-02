import { useCallback, useRef, useState } from 'react'
import { fetchPackManifest, generatePack, packFileUrl, recordOutcome } from '../api/client'
import type { OutcomeInput, OutcomeResponse, OutcomeResult, PackFiles, PackFormat, PackGenerateResult, TenderOutcome } from '../api/types'
import { useData } from '../data/useData'
import { useDemoStore, type Outcome } from '../state/store'
import { useToast } from '../ui/useToast'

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

/** A generate answer carries only the formats it rendered; keep any other one from before. */
function mergeFiles(prev: PackFiles | null, res: PackGenerateResult): PackFiles {
  return { generatedAt: res.generatedAt, pdf: res.pdf ?? prev?.pdf ?? null, docx: res.docx ?? prev?.docx ?? null }
}

/** Opens a URL in a new tab without handing it this page; false when the browser blocked the tab. */
function openTab(url: string): boolean {
  const w = window.open(url, '_blank')
  if (!w) return false
  try {
    w.opener = null
  } catch {
    // already navigated cross-origin — nothing to detach
  }
  return true
}

/**
 * Generate both formats on the service (so the PDF and the Word file always match the same pack
 * state and timestamp), then open the clicked one in a new tab. `busy` is the clicked format.
 */
export function usePackDownload(slug: string) {
  const { patchExtras } = useData()
  const toast = useToast()
  const [busy, setBusy] = useState<PackFormat | null>(null)
  const busyRef = useRef(false)

  const download = useCallback(
    async (fmt: PackFormat) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(fmt)
      try {
        const res = await generatePack(slug)
        patchExtras(slug, (x) => ({ ...x, packFiles: mergeFiles(x.packFiles, res) }))
        const opened = openTab(packFileUrl(slug, fmt))
        if (!opened) toast(`The browser blocked the new tab — use “Open ${FORMAT_LABEL[fmt]}” beside the buttons.`, 'warn')
        else toast(res.pdf ? `Bid pack generated · ${res.pdf.pages} pages.` : `Bid pack ${FORMAT_LABEL[fmt]} generated.`, 'ok')
        // The service's own record of the files (same answer, unless another tab generated since).
        fetchPackManifest(slug).then(
          (files) => {
            if (files && files.generatedAt) patchExtras(slug, (x) => ({ ...x, packFiles: files }))
          },
          () => {
            // the merged generate answer is already shown
          },
        )
      } catch (e) {
        toast(`HIVE could not generate the bid pack ${FORMAT_LABEL[fmt]} — ${errText(e)}`, 'warn')
      } finally {
        busyRef.current = false
        setBusy(null)
      }
    },
    [slug, patchExtras, toast],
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
