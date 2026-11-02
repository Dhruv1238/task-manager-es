import { fileUrl } from '../api/client'
import { LIVE } from '../api/config'
import type { UploadMeta } from '../state/store'

/**
 * Object URLs for files attached during the demo. Kept in memory for the page
 * session only: the store persists the file's name and size, so after a
 * refresh the item still shows as attached but its preview is a summary page.
 */
const urls = new Map<string, string>()

export function rememberUpload(key: string, file: File): void {
  const prev = urls.get(key)
  if (prev) URL.revokeObjectURL(prev)
  urls.set(key, URL.createObjectURL(file))
}

export function uploadUrl(key: string): string | undefined {
  return urls.get(key)
}

export function forgetUpload(key: string): void {
  const prev = urls.get(key)
  if (prev) URL.revokeObjectURL(prev)
  urls.delete(key)
}

let seq = 0
/** A fresh key for an attached file (called from event handlers only). */
export function nextUploadKey(): string {
  seq += 1
  return `up:${Date.now().toString(36)}${seq}`
}

/** This session's copy of the file, else (live mode) the copy the service stored. */
export function previewUrl(u: UploadMeta): string | undefined {
  return urls.get(u.key) ?? (LIVE && u.documentId ? fileUrl(u.documentId) : undefined)
}
