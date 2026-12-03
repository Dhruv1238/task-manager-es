// File uploads to the external asset service (EES).
//
// Flow (CLM presigned upload, backend guide of 2026-12-03):
//   1. POST <base>/initiate  { folder, fileName, contentType, sizeBytes }  -> upload session + one PUT URL per part
//   2. PUT each slice of the file straight to S3 (no headers: an extra header breaks the signature)
//   3. POST <base>/complete  { key, uploadId }                              -> the same AssetUploadResult as before
// plus <base>/parts for a fresh URL when one expired and <base>/abort to cancel. Only steps 1 and 3 pass through
// Cloudflare, so its 100 MB body cap and 100 s timeout no longer limit the file: up to 2 GB goes through.
//
// TRANSITION: until the endpoints are on every EES host and the bucket's CORS rule allows this site, the new
// flow can be unreachable from a browser. In that case, and only then, a file small enough for the old
// single-request upload (VITE_ASSET_UPLOAD_URL) is sent that way, exactly as before. A file the service
// rejected for its own reasons (empty, over 2 GB, bad folder) is never retried on the old route. Remove
// `legacyUpload`, `Unavailable` and the fallback in `uploadAsset` once the rollout checklist in the guide is done.

export interface AssetUploadResult {
  url: string
  key: string
  contentType: string
  sizeBytes: number
  fileName: string
  tenantCode: string
}

export interface UploadAssetOptions {
  /** Whole percent of the file's bytes sent so far, 0–100. 100 is reported only once the upload is confirmed. */
  onProgress?: (percent: number) => void
  /** Abort to cancel: the upload session is cancelled on the service and the promise rejects with an AbortError. */
  signal?: AbortSignal
}

/** An upload failure whose `message` is ready to show to the user. */
export class UploadError extends Error {
  /** `msgid` from the service, when it gave one. */
  code?: string
  /** HTTP status, when there was a response. 0 = no response (network, CORS). */
  status?: number
  constructor(message: string, code?: string, status?: number) {
    super(message)
    this.name = 'UploadError'
    this.code = code
    this.status = status
  }
}

interface ApiEnvelope<T> {
  st: boolean
  msgid?: string | null
  msg: string | null
  data: T | null
}

interface PartUrl {
  partNumber: number
  url: string
}

interface InitiateData {
  uploadId: string
  key: string
  url: string
  fileName: string
  contentType: string
  sizeBytes: number
  partSizeBytes: number
  totalParts: number
  expiresAt: string
  parts: PartUrl[]
}

interface PartsData {
  expiresAt: string
  parts: PartUrl[]
}

/** The service's limit per file. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024
/** Largest file the old single-request route can carry (Cloudflare refuses request bodies over 100 MiB). */
export const LEGACY_MAX_BYTES = 100 * 1000 * 1000
const PRESIGNED_PATH = '/api/v1/assets/clm/presigned-upload'
const PART_CONCURRENCY = 4 // part PUTs in flight across ALL uploads on the page
const PART_ATTEMPTS = 3
const BLOCKED_MEMO_MS = 10 * 60 * 1000

// What the service says when it has looked at the request and refused it. Any other failure of `initiate`
// (no such route yet, network, 5xx) means the new flow is not available here.
const REQUEST_REFUSALS = new Set([
  'ASSET_FILE_EMPTY',
  'ASSET_FILE_TOO_LARGE',
  'LARGE_FILE_FOLDER_REQUIRED',
  'LARGE_FILE_FOLDER_INVALID',
  'TENANT_CODE_REQUIRED',
])

const EMPTY_FILE = 'The file you selected is empty.'
const TOO_LARGE = 'This file is too large. The limit is 2 GB per file.'
const UNEXPECTED = 'The upload service returned an unexpected reply. Please try again.'
const NOT_ENABLED = 'Files over 100 MB cannot be uploaded from this site yet. Please try a smaller file or contact support.'
const BLOCKED =
  'The file could not be sent to storage. Check your connection and try again; if it keeps happening, large uploads may not be enabled for this site yet.'

function env() {
  return {
    tenantCode: import.meta.env.VITE_TENANT_CODE as string,
    legacyUrl: import.meta.env.VITE_ASSET_UPLOAD_URL as string,
    presignedUrl: import.meta.env.VITE_ASSET_PRESIGNED_UPLOAD_URL as string | undefined,
  }
}

/**
 * Base URL of the presigned-upload endpoints: VITE_ASSET_PRESIGNED_UPLOAD_URL when set, otherwise the same
 * host as VITE_ASSET_UPLOAD_URL (so each environment file keeps pointing at its own EES host).
 */
export function presignedBase(legacyUrl: string, override?: string): string {
  const o = override?.trim()
  if (o) return o.replace(/\/+$/, '')
  return new URL(legacyUrl).origin + PRESIGNED_PATH
}

/**
 * The new flow cannot be used from here right now. `message` is what to show when the old route cannot
 * take the file either (it is too big for it).
 */
class Unavailable extends Error {}

function abortError(): Error {
  return new DOMException('The upload was cancelled.', 'AbortError')
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const stop = () => {
      clearTimeout(t)
      reject(abortError())
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

// --- part PUTs: at most PART_CONCURRENCY in flight on the page, however many files are uploading ---------

let partsInFlight = 0
const partWaiters: Array<() => void> = []

async function withPartSlot<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (partsInFlight >= PART_CONCURRENCY) {
    // Wait for a slot to be handed over; a cancelled upload leaves the queue at once (it holds no slot yet).
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(abortError())
      const waiter = () => {
        signal.removeEventListener('abort', leave)
        resolve()
      }
      const leave = () => {
        const i = partWaiters.indexOf(waiter)
        if (i >= 0) partWaiters.splice(i, 1)
        reject(abortError())
      }
      partWaiters.push(waiter)
      signal.addEventListener('abort', leave, { once: true })
    })
  } else partsInFlight++
  try {
    return await run()
  } finally {
    const next = partWaiters.shift()
    if (next) next() // hand the slot over: partsInFlight stays the same
    else partsInFlight--
  }
}

class PartError extends Error {
  /** HTTP status from storage; 0 = no response (network, or blocked by CORS before it was sent). */
  status: number
  constructor(status: number) {
    super(status ? `S3 ${status}` : 'network')
    this.name = 'PartError'
    this.status = status
  }
}

/** PUT one slice to S3; resolves on HTTP 200. `onBytes` gets the bytes sent so far for this part. */
function putPart(url: string, blob: Blob, onBytes: (n: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError())
    const xhr = new XMLHttpRequest()
    const stop = () => xhr.abort()
    const finish = (fn: () => void) => {
      signal.removeEventListener('abort', stop)
      fn()
    }
    xhr.open('PUT', url) // no headers: they would break the signature
    xhr.upload.onprogress = (e) => onBytes(e.loaded)
    xhr.onload = () => finish(() => (xhr.status === 200 ? resolve() : reject(new PartError(xhr.status))))
    xhr.onerror = () => finish(() => reject(new PartError(0)))
    xhr.ontimeout = () => finish(() => reject(new PartError(0)))
    xhr.onabort = () => finish(() => reject(abortError()))
    signal.addEventListener('abort', stop, { once: true })
    xhr.send(blob)
  })
}

// --- EES calls ---------------------------------------------------------------------------------------------

/** 'refused': the service read the request and said no. 'unreachable': no usable answer (network, 5xx). */
type FailureKind = 'refused' | 'unreachable'

function failure(kind: FailureKind, error: UploadError): UploadError {
  return Object.assign(error, { failure: kind })
}

function failureKind(err: unknown): FailureKind | undefined {
  return (err as { failure?: FailureKind } | null)?.failure
}

/** POST a JSON body to one of the presigned-upload endpoints; resolves with the envelope's `data`. */
async function api<T>(base: string, path: string, body: unknown, tenantCode: string, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${base}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', x_tenant_code: tenantCode },
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if (isAbort(err) || signal?.aborted) throw abortError()
    throw failure('unreachable', new UploadError('Upload failed: the upload service could not be reached.', undefined, 0))
  }
  let json: ApiEnvelope<T> | null = null
  try {
    json = (await res.json()) as ApiEnvelope<T>
  } catch {
    if (signal?.aborted) throw abortError()
  }
  if (res.ok && json && typeof json === 'object' && json.st !== false) return json.data as T
  const refused = res.status >= 400 && res.status < 500 && json?.st === false
  throw failure(
    refused ? 'refused' : 'unreachable',
    new UploadError(json?.msg || `Upload failed: HTTP ${res.status}`, json?.msgid ?? undefined, res.status),
  )
}

// --- the old single-request upload (see TRANSITION at the top) ---------------------------------------------

// The endpoint expects a multipart form with `file` and `folder` parts plus the tenant header; never set
// Content-Type manually — the browser must add the multipart boundary.
async function legacyUpload(file: File, folder: string, signal?: AbortSignal): Promise<AssetUploadResult> {
  const { legacyUrl, tenantCode } = env()
  const formData = new FormData()
  formData.append('file', file)
  formData.append('folder', folder)

  const res = await fetch(legacyUrl, {
    method: 'POST',
    headers: { accept: '*/*', x_tenant_code: tenantCode },
    body: formData,
    signal,
  })
  if (!res.ok) throw new UploadError(`Upload failed: HTTP ${res.status}`, undefined, res.status)

  const json = (await res.json()) as ApiEnvelope<AssetUploadResult>
  if (!json.st || !json.data) throw new UploadError(json.msg || 'Upload failed', json.msgid ?? undefined, res.status)
  return json.data
}

// Set when the new flow was unavailable and the old route then worked: the cause is this site's setup, not
// the network, so files the old route can carry skip the doomed attempt for a while.
let presignedUnavailableUntil = 0

/** For tests. */
export function resetUploadStateForTests() {
  presignedUnavailableUntil = 0
  partsInFlight = 0
  partWaiters.length = 0
}

// --- the upload --------------------------------------------------------------------------------------------

async function presignedUpload(
  file: File,
  folder: string,
  { onProgress, signal }: UploadAssetOptions,
): Promise<AssetUploadResult> {
  const { tenantCode, legacyUrl, presignedUrl } = env()
  const base = presignedBase(legacyUrl, presignedUrl)
  const abortSession = (session: { key: string; uploadId: string }) =>
    void api(base, 'abort', session, tenantCode).catch(() => {}) // best effort; S3 also cleans up after a day

  const initBody = { folder, fileName: file.name, contentType: file.type, sizeBytes: file.size }
  let init: InitiateData
  try {
    try {
      init = await api<InitiateData>(base, 'initiate', initBody, tenantCode, signal)
    } catch (err) {
      // No usable answer (network, 5xx): ask once more before giving up on the new flow.
      if (isAbort(err) || failureKind(err) !== 'unreachable') throw err
      await sleep(1000, signal)
      init = await api<InitiateData>(base, 'initiate', initBody, tenantCode, signal)
    }
  } catch (err) {
    if (isAbort(err)) throw err
    const e = err as UploadError
    if (failureKind(e) === 'refused') {
      if (e.code && REQUEST_REFUSALS.has(e.code)) throw e
      throw new Unavailable(NOT_ENABLED) // an answer, but not this endpoint's: the route is not on this host yet
    }
    throw new Unavailable(e.message)
  }
  if (!init?.key || !init.uploadId || !Array.isArray(init.parts) || !(init.partSizeBytes > 0) || !(init.totalParts > 0)) {
    if (init?.key && init.uploadId) abortSession({ key: init.key, uploadId: init.uploadId })
    throw new Unavailable(UNEXPECTED)
  }

  const session = { key: init.key, uploadId: init.uploadId }
  const urls = new Map<number, string>(init.parts.map((p) => [p.partNumber, p.url]))
  const sent = new Map<number, number>()
  let lastPercent = -1
  let anyPartDone = false
  let anyByteSent = false // over the whole upload: once the browser has sent bytes, storage is reachable from this site
  const report = () => {
    if (!onProgress) return
    let bytes = 0
    for (const n of sent.values()) bytes += n
    // 100 is kept for "confirmed by the service".
    const percent = Math.min(99, Math.max(0, Math.floor((bytes / file.size) * 100)))
    if (percent !== lastPercent) {
      lastPercent = percent
      onProgress(percent)
    }
  }

  // One failed part stops the others: `parts` aborts with the caller's signal and on the first failure.
  const parts = new AbortController()
  const onUserAbort = () => parts.abort()
  if (signal?.aborted) parts.abort()
  signal?.addEventListener('abort', onUserAbort, { once: true })

  const uploadPart = async (n: number) => {
    const blob = file.slice((n - 1) * init.partSizeBytes, n * init.partSizeBytes)
    for (let attempt = 1; ; attempt++) {
      try {
        let url = urls.get(n)
        if (!url) {
          const fresh = await api<PartsData>(base, 'parts', { ...session, partNumbers: [n] }, tenantCode, parts.signal)
          url = fresh?.parts?.find((p) => p.partNumber === n)?.url
          if (!url) throw new UploadError(UNEXPECTED)
          urls.set(n, url)
        }
        const target = url
        await withPartSlot(
          () =>
            putPart(
              target,
              blob,
              (b) => {
                if (b > 0) anyByteSent = true
                sent.set(n, Math.min(b, blob.size))
                report()
              },
              parts.signal,
            ),
          parts.signal,
        )
        sent.set(n, blob.size)
        anyPartDone = true
        anyByteSent = true
        report()
        return
      } catch (err) {
        if (parts.signal.aborted) throw abortError()
        sent.set(n, 0)
        report()
        const status = err instanceof PartError ? err.status : undefined
        // Retry what can change: no response, a 5xx, a slow-down, an expired URL (403 -> ask for a new one), or
        // no usable answer when asking for that new URL.
        const retryable =
          status === 0 ||
          status === 403 ||
          status === 429 ||
          (status !== undefined && status >= 500) ||
          failureKind(err) === 'unreachable'
        if (!retryable || attempt >= PART_ATTEMPTS) throw err
        if (status === 403) urls.delete(n)
        await sleep(1000 * attempt, parts.signal)
      }
    }
  }

  let firstError: unknown
  let next = 1
  const worker = async () => {
    while (!parts.signal.aborted && next <= init.totalParts) {
      const n = next++
      try {
        await uploadPart(n)
      } catch (err) {
        if (firstError === undefined && !parts.signal.aborted) firstError = err
        parts.abort()
        return
      }
    }
  }
  // Every worker has returned before the session is touched again, so no PUT outlives an abort.
  await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, init.totalParts) }, worker))
  signal?.removeEventListener('abort', onUserAbort)

  if (signal?.aborted || parts.signal.aborted) {
    abortSession(session)
    if (signal?.aborted || firstError === undefined) throw abortError()
    if (firstError instanceof PartError) {
      // Nothing ever left the browser: the request was blocked before it started (the bucket's CORS rule does
      // not allow this site), or there is no network at all.
      if (firstError.status === 0 && !anyByteSent && !anyPartDone) throw new Unavailable(BLOCKED)
      throw new UploadError(
        firstError.status === 0
          ? 'Upload failed: the connection was lost. Please check your network and try again.'
          : `Upload failed: storage answered HTTP ${firstError.status}. Please try again.`,
        undefined,
        firstError.status,
      )
    }
    throw firstError
  }

  // Every part is in. `complete` is a small JSON call; if it gives no usable answer, ask once more.
  let result: AssetUploadResult
  try {
    try {
      result = await api<AssetUploadResult>(base, 'complete', session, tenantCode, signal)
    } catch (first) {
      if (isAbort(first) || failureKind(first) === 'refused') throw first
      await sleep(1500, signal)
      try {
        result = await api<AssetUploadResult>(base, 'complete', session, tenantCode, signal)
      } catch (second) {
        // A finished session cannot be completed twice. So when the first ask got NO answer from the service
        // (network, or a gateway page: no `msgid`) and the second says "session invalid", the first one went
        // through and only its answer was lost. Everything `complete` returns was already in `initiate`.
        // After a real error from the service (a `msgid`, e.g. ASSET_UPLOAD_FAILED) that cannot be assumed.
        const lostAnswer = (first as UploadError).code === undefined
        if (isAbort(second) || !lostAnswer || (second as UploadError).code !== 'CLM_UPLOAD_SESSION_INVALID') throw second
        result = {
          url: init.url,
          key: init.key,
          contentType: init.contentType,
          sizeBytes: init.sizeBytes,
          fileName: init.fileName,
          tenantCode,
        }
      }
    }
  } catch (err) {
    abortSession(session) // harmless if `complete` did go through: the stored file stays
    throw err
  }
  if (!result?.url || !result.key) throw new UploadError(UNEXPECTED)
  onProgress?.(100)
  return result
}

/**
 * Uploads a single file to the asset service and resolves with its public URL and metadata.
 *
 * `folder` organizes uploads server-side (e.g. "chat", "tasks", "projects"): lowercase letters, digits,
 * `-`, `_` and `/` only. Defaults to "any" to keep existing callers working unchanged.
 */
export async function uploadAsset(
  file: File,
  folder: string = 'any',
  options: UploadAssetOptions = {},
): Promise<AssetUploadResult> {
  if (options.signal?.aborted) throw abortError()
  if (file.size === 0) throw new UploadError(EMPTY_FILE, 'ASSET_FILE_EMPTY')
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError(TOO_LARGE, 'ASSET_FILE_TOO_LARGE')

  const fitsLegacy = file.size <= LEGACY_MAX_BYTES
  const viaLegacy = async () => {
    const result = await legacyUpload(file, folder, options.signal)
    options.onProgress?.(100)
    return result
  }
  if (fitsLegacy && Date.now() < presignedUnavailableUntil) return viaLegacy()

  try {
    return await presignedUpload(file, folder, options)
  } catch (err) {
    if (!(err instanceof Unavailable)) throw err
    if (!fitsLegacy) throw new UploadError(err.message, undefined, 0)
    console.warn('[uploadAsset] presigned upload unavailable, using the single-request upload:', err.message)
    const result = await viaLegacy()
    presignedUnavailableUntil = Date.now() + BLOCKED_MEMO_MS
    return result
  }
}
