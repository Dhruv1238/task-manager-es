import { useCallback, useEffect, useRef, useState } from 'react'
import { useData } from '../data/useData'
import type { PackItem } from '../pack/model'
import { forgetUpload, nextUploadKey, rememberUpload } from '../pack/uploads'
import { useDemoStore, type UploadMeta } from '../state/store'
import type { PushToast } from '../ui/useToast'
import { useToast } from '../ui/useToast'
import { readCheck, uploadChecks } from './attachCheck'
import { insertAfter } from './docActions'
import { useDocumentUpload, usePackActions } from './feedback'
import { keySetSignature, orderSignature, packFileStore, usePackFile } from './packFileState'

/**
 * Attaching a file to one document of the tender, from wherever the button is (the list row, the
 * preview header, the "Before you submit" strip). Static mode keeps the file in this browser. Live
 * mode also sends a PDF to the service against that document; once the service has stored it, a
 * bid pack file that was already made is marked as changed and made again, as it is after a Word
 * copy is uploaded.
 */

/** What "Attach file" takes, said next to the button. */
export const ATTACH_ACCEPT = 'application/pdf,image/*'
export const ATTACH_HINT = 'PDF or image'
export const attachable = (f: { name: string; type: string }) =>
  f.type === 'application/pdf' || f.type.startsWith('image/') || /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?)$/i.test(f.name)

/** What became of a file sent to the service: stored there, turned down (it stays in this browser), or never sent (an image). */
export type SendResult = 'stored' | 'failed' | 'local'
/** A line under a document's attach control: a file on its way, or what went wrong. */
export type AttachNote = { kind: 'sending' | 'error' | 'info'; text: string }

/** Live: attaching or removing a file changes what a made bid pack file should hold, unless it puts the files back as they were. */
export function noteUploads(id: string, before: UploadMeta[], after: UploadMeta[]) {
  packFileStore.change(
    id,
    'uploads',
    keySetSignature(before.map((u) => u.key)),
    keySetSignature(after.map((u) => u.key)),
  )
}

export type AttachTarget = Pick<PackItem, 'key' | 'title' | 'kind' | 'upload'>

export interface AttachDeps {
  live: boolean
  /** The files attached to the tender so far. */
  uploads: () => UploadMeta[]
  add: (meta: UploadMeta) => void
  remove: (key: string) => void
  /** Keeps (or drops) this browser's copy of the file, for the preview. */
  remember: (key: string, file: File) => void
  forget: (key: string) => void
  nextKey: () => string
  /** Live: sends the file to the service for the document named `forKey`. */
  send: (meta: UploadMeta, file: File, forKey?: string) => Promise<SendResult>
  /** Live: the attached files changed (a made bid pack file no longer matches). */
  noteUploads: (before: UploadMeta[], after: UploadMeta[]) => void
  setNote: (key: string, note: AttachNote | null) => void
  toast: PushToast
  /** A bid pack file was already made. */
  hasFile: () => boolean
  /** Makes the bid pack file again. */
  regenerate: () => Promise<boolean>
}

/**
 * Attaches `file` to `target`. Live: a file the pack cannot show is turned away with a sentence;
 * a PDF goes to the service for exactly that document, and once stored a made bid pack file is
 * made again. Answers what became of the file.
 */
export async function attachFile(d: AttachDeps, target: AttachTarget, file: File): Promise<SendResult | 'rejected'> {
  // Live: say so rather than keep a file the pack cannot show (the picker can be set to "All files").
  if (d.live && !attachable(file)) {
    d.setNote(target.key, { kind: 'error', text: `“${file.name}” is not a PDF or an image. Attach a PDF, JPG or PNG.` })
    return 'rejected'
  }
  const key = d.nextKey()
  d.remember(key, file)
  const meta: UploadMeta = { key, name: file.name, type: file.type, size: file.size, forKey: target.key }
  const before = d.uploads()
  // "Replace file": the earlier file this browser attached gives way to the new one (a file the
  // service stored is replaced there, by the document's name).
  const old = target.upload && !target.upload.key.startsWith('srv:') ? target.upload : undefined
  if (old) {
    d.forget(old.key)
    d.remove(old.key)
  }
  d.add(meta)
  if (d.live) d.noteUploads(before, [...before.filter((u) => u.key !== old?.key), meta])
  d.toast(`${file.name} attached to “${target.title}”.`, 'ok')
  // Static mode, and files that are not a checklist document's: kept here, nothing to send.
  if (!d.live || target.kind !== 'doc') {
    d.setNote(target.key, null)
    return 'local'
  }
  // Live: the service stores it against the checklist row and reads its facts.
  d.setNote(target.key, { kind: 'sending', text: `Sending ${file.name}…` })
  const result = await d.send(meta, file, target.title)
  d.setNote(
    target.key,
    result === 'failed'
      ? { kind: 'error', text: `HIVE did not store ${file.name}. It is kept in this browser only: attach it again to retry.` }
      : result === 'local'
        ? { kind: 'info', text: `${file.name} is kept in this browser only. Attach a PDF to put it in the bid pack file.` }
        : null,
  )
  if (result === 'stored' && d.hasFile()) {
    d.toast('Updating the bid pack file…', 'ok')
    void d.regenerate()
  }
  return result
}

export interface AddAfterDeps extends Omit<AttachDeps, 'send'> {
  /** The pack order on screen now. */
  order: () => readonly string[]
  setOrder: (next: string[], prev: string[]) => void
  /** Live: sends the file to the service as a file added to the pack on its own (`up:…`). */
  send: (meta: UploadMeta, file: File) => Promise<SendResult>
}

/**
 * Adds `file` to the pack on its own, right after the pack item `after` ("Add pages after"), or in
 * place of the added file `replaces` ("Replace file" on one). The new key goes into the pack order
 * there, so the made file and the list agree. A replaced file this browser holds is dropped; one
 * HIVE stored stays with the service (nothing removes a team upload there) but leaves the pack.
 * Answers the new file's key, or null when it was turned away.
 */
export async function addFileAfter(d: AddAfterDeps, file: File, opts: { after: string; replaces?: { key: string; local: boolean } }): Promise<string | null> {
  const noteKey = opts.replaces?.key ?? opts.after
  if (d.live && !attachable(file)) {
    d.setNote(noteKey, { kind: 'error', text: `“${file.name}” is not a PDF or an image. Attach a PDF, JPG or PNG.` })
    return null
  }
  const key = d.nextKey()
  d.remember(key, file)
  const meta: UploadMeta = { key, name: file.name, type: file.type, size: file.size }
  const before = d.uploads()
  const prev = [...d.order()]
  const old = opts.replaces
  let next = insertAfter(prev, old?.key ?? opts.after, key)
  if (old) {
    next = next.filter((k) => k !== old.key)
    if (old.local) {
      d.forget(old.key)
      d.remove(old.key)
    }
    d.setNote(old.key, null)
  }
  d.add(meta)
  if (d.live) d.noteUploads(before, [...before.filter((u) => !(old?.local && u.key === old.key)), meta])
  d.setOrder(next, prev)
  d.toast(old ? `${file.name} replaces the added file.` : `${file.name} added after this document.`, 'ok')
  if (!d.live) return key
  d.setNote(key, { kind: 'sending', text: `Sending ${file.name}…` })
  const result = await d.send(meta, file)
  d.setNote(
    key,
    result === 'failed'
      ? { kind: 'error', text: `HIVE did not store ${file.name}. It is kept in this browser only: add it again to retry.` }
      : result === 'local'
        ? { kind: 'info', text: `${file.name} is kept in this browser only. Attach a PDF to put it in the bid pack file.` }
        : null,
  )
  if (result === 'stored' && d.hasFile()) {
    d.toast('Updating the bid pack file…', 'ok')
    void d.regenerate()
  }
  return key
}

/**
 * Live mode: sends an attached PDF to the service (against a checklist row
 * when `forKey` is given) and records the stored id and the facts Kieth read
 * on the upload. Images and failures stay local to this browser.
 */
export function useLiveUpload(id: string) {
  const store = useDemoStore()
  const toast = useToast()
  const upload = useDocumentUpload(id)
  const { updateUpload } = store
  return useCallback(
    (meta: UploadMeta, file: File, forKey?: string): Promise<SendResult> => {
      if (file.type !== 'application/pdf') return Promise.resolve('local')
      return upload(file, forKey ? { forKey } : { packKey: meta.key }).then((res) => {
        if (!res) return 'failed'
        // whether the file looks like what it was attached to, shown under the document
        const check = readCheck(res.check)
        if (check) uploadChecks.set(res.documentId, check)
        updateUpload(id, meta.key, { documentId: res.documentId, facts: res.facts, pages: res.pages })
        if (!res.factsError)
          toast(`Kieth read ${file.name}: ${res.facts.docType || 'document'}${res.facts.issuer ? ` from ${res.facts.issuer}` : ''}.`, 'ok')
        return 'stored'
      })
    },
    [upload, updateUpload, id, toast],
  )
}

export interface AttachApi {
  /** The line to show under each document's attach control, by document key. */
  notes: Readonly<Record<string, AttachNote>>
  setNote: (key: string, note: AttachNote | null) => void
  /** Attaches `file` to the document `forKey`. */
  attach: (file: File, forKey: string) => void
  /** Takes a file this browser attached off its document (a file the service stored has no local copy to remove). */
  removeLocal: (u: UploadMeta) => void
  /** Adds `file` to the pack on its own right after the item `after`. */
  addAfter: (file: File, after: string) => void
  /** Puts `file` in place of the added file `key` (`local`: only this browser holds the old one). */
  replaceExtra: (file: File, key: string, local: boolean) => void
}

/** The attach actions of one tender, shared by the list, the preview header and the strip. */
export function useAttach(id: string, items: readonly PackItem[], order: readonly string[]): AttachApi {
  const store = useDemoStore()
  const { live } = useData()
  const toast = useToast()
  const send = useLiveUpload(id)
  const packActions = usePackActions(id)
  const file = usePackFile(id)
  const [notes, setNotes] = useState<Record<string, AttachNote>>({})
  // what an upload that finishes later needs: the made file as it is then
  const latest = useRef({ hasFile: Boolean(file.pdf), regenerate: file.regenerate })
  useEffect(() => {
    latest.current = { hasFile: Boolean(file.pdf), regenerate: file.regenerate }
  }, [file.pdf, file.regenerate])

  const setNote = useCallback(
    (key: string, note: AttachNote | null) =>
      setNotes((prev) => {
        const next = { ...prev }
        if (note) next[key] = note
        else delete next[key]
        return next
      }),
    [],
  )

  const deps = {
    live,
    uploads: () => store.tender(id).pack?.uploads ?? [],
    add: (meta: UploadMeta) => store.addUpload(id, meta),
    remove: (key: string) => store.removeUpload(id, key),
    remember: rememberUpload,
    forget: forgetUpload,
    nextKey: nextUploadKey,
    noteUploads: (before: UploadMeta[], after: UploadMeta[]) => noteUploads(id, before, after),
    setNote,
    toast,
    hasFile: () => latest.current.hasFile,
    regenerate: () => latest.current.regenerate(),
  }

  const attach = (f: File, forKey: string) => {
    const target = items.find((d) => d.key === forKey)
    if (!target) return
    void attachFile({ ...deps, send }, target, f)
  }

  const added = (f: File, opts: { after: string; replaces?: { key: string; local: boolean } }) =>
    void addFileAfter(
      {
        ...deps,
        order: () => order,
        setOrder: packActions.setOrder,
        send: (meta, file) => send(meta, file),
      },
      f,
      opts,
    )
  const addAfter = (f: File, after: string) => added(f, { after })
  const replaceExtra = (f: File, key: string, local: boolean) => added(f, { after: key, replaces: { key, local } })

  const removeLocal = (u: UploadMeta) => {
    forgetUpload(u.key)
    const before = store.tender(id).pack?.uploads ?? []
    store.removeUpload(id, u.key)
    if (live) {
      noteUploads(id, before, before.filter((x) => x.key !== u.key))
      // the store drops a removed file from the order too
      if (order.includes(u.key)) packFileStore.change(id, 'order', orderSignature([...order]), orderSignature(order.filter((k) => k !== u.key)))
    }
  }

  return { notes, setNote, attach, removeLocal, addAfter, replaceExtra }
}
