import { useCallback, useRef } from 'react'
import { answerQuestion, fetchQuestions, postFeedback, uploadDocument } from '../api/client'
import type {
  AnswerInput,
  DocumentUploadOptions,
  DocumentUploadResult,
  FeedbackInput,
  IfNegative,
  OpenQuestion,
} from '../api/types'
import { NO_EXTRAS, useData, type TenderExtras } from '../data/useData'
import { useDemoStore } from '../state/store'
import { useToast } from '../ui/useToast'
import { keySetSignature, orderSignature, packFileStore } from './packFileState'

/**
 * Live mode's feedback loop: answering Kieth's open questions, attaching
 * documents, and mirroring bid-pack edits to the service. Static mode never
 * calls any of this (every caller is behind `live`), and `usePackActions`
 * degrades to the plain store calls there.
 */

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Open first, then answered, then dismissed; the service's order within each group. */
export function sortQuestions(list: OpenQuestion[]): OpenQuestion[] {
  const rank = { open: 0, answered: 1, dismissed: 2 } as const
  return list
    .map((q, i) => ({ q, i }))
    .sort((a, b) => (rank[a.q.status] ?? 3) - (rank[b.q.status] ?? 3) || a.i - b.i)
    .map((x) => x.q)
}

export function consequence(ifNegative: IfNegative): string | null {
  if (ifNegative === 'NO-GO') return 'This makes the bid a NO-GO'
  if (ifNegative === 'CONDITIONAL GO') return 'The bid stays CONDITIONAL GO at best'
  return null
}

/** The live extras for a tender, or the empty shape (static mode, or not loaded yet). */
export function useTenderExtras(id: string): TenderExtras {
  const { getExtras } = useData()
  return getExtras(id) ?? NO_EXTRAS
}

// Upload results by document id, so an answered question can still show what was read from its file.
const uploads = new Map<string, DocumentUploadResult & { name: string }>()

export function uploadFor(documentId: string | undefined) {
  return documentId ? uploads.get(documentId) : undefined
}

function replaceQuestion(x: TenderExtras, q: OpenQuestion): TenderExtras {
  const found = x.questions.some((o) => o.id === q.id)
  return { ...x, questions: found ? x.questions.map((o) => (o.id === q.id ? q : o)) : [...x.questions, q] }
}

/** Answer / attach for one tender's questions; each returns true when the service took it. */
export function useQuestionActions(slug: string) {
  const { patchExtras } = useData()
  const toast = useToast()

  /** Pull the service's own view of the questions (the answer may have touched others). */
  const resync = useCallback(() => {
    fetchQuestions(slug).then(
      (questions) => patchExtras(slug, (x) => ({ ...x, questions })),
      () => {
        // the local patch already shows the answer; the next tender refresh catches up
      },
    )
  }, [slug, patchExtras])

  const answer = useCallback(
    async (q: OpenQuestion, input: AnswerInput): Promise<boolean> => {
      try {
        const saved = await answerQuestion(slug, q.id, input)
        patchExtras(slug, (x) => replaceQuestion(x, saved && saved.id ? saved : { ...q, status: 'answered', answer: { ...input, at: new Date().toISOString() } }))
        resync()
        return true
      } catch (e) {
        toast(`HIVE did not save the answer — ${errText(e)}`, 'warn')
        return false
      }
    },
    [slug, patchExtras, resync, toast],
  )

  const attach = useCallback(
    async (q: OpenQuestion, file: File): Promise<DocumentUploadResult | null> => {
      try {
        const res = await uploadDocument(slug, file, { questionId: q.id })
        uploads.set(res.documentId, { ...res, name: file.name })
        if (res.factsError) toast(`Stored ${file.name}, but Kieth could not read it yet.`, 'warn')
        patchExtras(slug, (x) =>
          replaceQuestion(x, {
            ...q,
            status: 'answered',
            answer: { confirmed: true, documentId: res.documentId, at: new Date().toISOString() },
          }),
        )
        resync()
        return res
      } catch (e) {
        toast(`HIVE did not take ${file.name} — ${errText(e)}`, 'warn')
        return null
      }
    },
    [slug, patchExtras, resync, toast],
  )

  return { answer, attach }
}

/** A checklist / standalone upload (no question): returns the service's read of the file, or null. */
export function useDocumentUpload(slug: string) {
  const toast = useToast()
  const { patchExtras } = useData()
  return useCallback(
    async (file: File, opts: DocumentUploadOptions): Promise<DocumentUploadResult | null> => {
      try {
        const res = await uploadDocument(slug, file, opts)
        uploads.set(res.documentId, { ...res, name: file.name })
        if (res.factsError) toast(`Stored ${file.name}, but Kieth could not read it yet.`, 'warn')
        if (res.linkedQuestionId) {
          // a checklist upload answers its open question on the service: show that here too
          fetchQuestions(slug).then(
            (questions) => patchExtras(slug, (x) => ({ ...x, questions })),
            () => {},
          )
        }
        return res
      } catch (e) {
        toast(`Kept ${file.name} in this browser only — HIVE did not take it (${errText(e)}).`, 'warn')
        return null
      }
    },
    [slug, toast, patchExtras],
  )
}

const TOAST_GAP_MS = 8000

/**
 * The store's pack edits, mirrored to the service as feedback events in live
 * mode (fire-and-forget; a failure toasts at most once every few seconds).
 * Static mode: exactly the store calls.
 */
export function usePackActions(id: string) {
  const { live } = useData()
  const store = useDemoStore()
  const toast = useToast()
  const lastToast = useRef(0)

  const send = useCallback(
    (events: FeedbackInput[]) => {
      if (!live || !events.length) return
      Promise.all(events.map((e) => postFeedback(id, e))).catch((e) => {
        const now = Date.now()
        if (now - lastToast.current < TOAST_GAP_MS) return
        lastToast.current = now
        toast(`Pack change kept here but not saved to HIVE — ${errText(e)}`, 'warn')
      })
    },
    [live, id, toast],
  )

  /** `prev` is the order on screen before the change; `reset` is Kieth's default (sent when `next` is undefined). */
  const setOrder = useCallback(
    (next: string[] | undefined, prev: string[], reset?: string[]) => {
      store.setPackOrder(id, next)
      if (!live) return
      // a made bid pack file no longer matches, unless this puts the order back (see live/packFileState.ts)
      packFileStore.change(id, 'order', orderSignature(prev), orderSignature(next ?? reset ?? prev))
      if (!next) {
        send([{ kind: 'reorder', payload: { order: reset ?? [], reset: true } }])
        return
      }
      const before = new Set(prev)
      const after = new Set(next)
      const added = next.filter((k) => !before.has(k))
      const removed = prev.filter((k) => !after.has(k))
      const events: FeedbackInput[] = [
        ...added.map((k): FeedbackInput => ({ kind: 'include', targetKey: k, payload: { order: next } })),
        ...removed.map((k): FeedbackInput => ({ kind: 'exclude', targetKey: k, payload: { order: next } })),
      ]
      if (!events.length && next.join('|') !== prev.join('|')) events.push({ kind: 'reorder', payload: { order: next } })
      send(events)
    },
    [store, id, live, send],
  )

  const setApproved = useCallback(
    (keys: string[], on: boolean) => {
      const before = store.tender(id).pack?.approved ?? []
      store.setApproved(id, keys, on)
      if (live) packFileStore.change(id, 'approved', keySetSignature(before), keySetSignature(approvedAfter(before, keys, on)))
      send(keys.map((k) => ({ kind: on ? 'approve' : 'unapprove', targetKey: k })))
    },
    [store, id, send, live],
  )

  return { setOrder, setApproved }
}

/** The approved keys after approving (or taking back) `keys`. */
export function approvedAfter(before: readonly string[], keys: readonly string[], on: boolean): string[] {
  const drop = new Set(keys)
  return on ? [...before, ...keys] : before.filter((k) => !drop.has(k))
}
