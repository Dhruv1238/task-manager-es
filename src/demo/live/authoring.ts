import { useCallback, useRef, useState } from 'react'
import { fetchRun, generateDocuments } from '../api/client'
import { useData } from '../data/useData'
import { useToast } from '../ui/useToast'

const POLL_MS = 2500
const MAX_WAIT_MS = 10 * 60 * 1000

/**
 * Live mode: ask the service to draft the pack's documents (an authoring run: the RFP's formats
 * are read once, every fillable checklist row is filled from the company facts), wait for the
 * run, then reload the tender so the drafts land in the preview.
 */
export function useAuthoring(slug: string) {
  const { refreshTender } = useData()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  const draft = useCallback(
    async (opts: { keys?: string[]; force?: boolean } = {}) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy(true)
      try {
        const { runId } = await generateDocuments(slug, opts)
        const started = Date.now()
        let status = 'queued'
        let error: string | null = null
        while (Date.now() - started < MAX_WAIT_MS) {
          await new Promise((r) => window.setTimeout(r, POLL_MS))
          const run = await fetchRun(runId)
          status = run.status
          error = run.error ?? null
          if (status === 'done' || status === 'failed') break
        }
        await refreshTender(slug)
        if (status === 'done') toast(opts.keys?.length === 1 ? 'Draft regenerated.' : 'Kieth drafted the pack’s documents — review them in the bid pack.', 'ok')
        else toast(`Drafting ${status === 'failed' ? 'failed' : 'is still running'}${error ? ` — ${error}` : ''}.`, 'warn')
      } catch (e) {
        toast(`Could not start drafting — ${e instanceof Error ? e.message : String(e)}`, 'warn')
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [slug, refreshTender, toast],
  )

  return { busy, draft }
}
