import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LEGACY_MAX_BYTES,
  MAX_UPLOAD_BYTES,
  UploadError,
  presignedBase,
  resetUploadStateForTests,
  uploadAsset,
} from './uploadAsset'

const LEGACY = 'https://ees.test/api/v1/assets/upload'
const BASE = 'https://ees.test/api/v1/assets/clm/presigned-upload'
const TENANT = 'acme'

// ---- fakes ------------------------------------------------------------------------------------------------

type PutOutcome = { status: number } | 'blocked' | 'dropped' | 'hang'
type PutCall = { url: string; size: number; headers: string[] }

let puts: PutCall[] = []
let putHandler: (call: PutCall, index: number) => PutOutcome = () => ({ status: 200 })
let putsInFlight = 0
let maxPutsInFlight = 0

class FakeXhr {
  status = 0
  upload: { onprogress: ((e: { loaded: number }) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  ontimeout: (() => void) | null = null
  onabort: (() => void) | null = null
  private call: PutCall = { url: '', size: 0, headers: [] }
  private over = false
  private timer: ReturnType<typeof setTimeout> | undefined

  open(method: string, url: string) {
    expect(method).toBe('PUT')
    this.call.url = url
  }
  setRequestHeader(name: string) {
    this.call.headers.push(name)
  }
  send(body: Blob) {
    this.call.size = body.size
    const index = puts.push(this.call) - 1
    putsInFlight++
    maxPutsInFlight = Math.max(maxPutsInFlight, putsInFlight)
    const outcome = putHandler(this.call, index)
    if (outcome === 'hang') return
    this.timer = setTimeout(() => {
      if (this.over) return
      this.over = true
      putsInFlight--
      if (outcome === 'blocked') return this.onerror?.()
      this.upload.onprogress?.({ loaded: Math.ceil(body.size / 2) })
      if (outcome === 'dropped') return this.onerror?.()
      this.upload.onprogress?.({ loaded: body.size })
      this.status = outcome.status
      this.onload?.()
    }, 10)
  }
  abort() {
    if (this.over) return
    this.over = true
    putsInFlight--
    clearTimeout(this.timer)
    this.onabort?.()
  }
}

type Reply = { status?: number; body: unknown } | 'network'
type FetchCall = { url: string; init: RequestInit; json?: Record<string, unknown> }
let calls: FetchCall[] = []
let routes: Record<string, Reply[] | ((call: FetchCall) => Reply)> = {}

function ok(data: unknown, msg = 'ok'): Reply {
  return { body: { st: true, msgid: null, msg, data } }
}
function no(msgid: string, msg: string, status = 400): Reply {
  return { status, body: { st: false, msgid, msg, data: null } }
}

function initData(size: number, partSize: number, key = 'clm/acme/any/uuid-a.bin') {
  const totalParts = Math.ceil(size / partSize)
  return {
    uploadId: 'up-1',
    key,
    url: `https://bucket.test/${key}`,
    fileName: 'a.bin',
    contentType: 'application/pdf',
    sizeBytes: size,
    partSizeBytes: partSize,
    totalParts,
    expiresAt: '2026-12-03T07:05:00Z',
    parts: Array.from({ length: totalParts }, (_, i) => ({ partNumber: i + 1, url: `https://s3.test/${key}?partNumber=${i + 1}` })),
  }
}
function done(size: number, key = 'clm/acme/any/uuid-a.bin') {
  return { url: `https://bucket.test/${key}`, key, contentType: 'application/pdf', sizeBytes: size, fileName: 'a.bin', tenantCode: TENANT }
}

function file(size: number, name = 'A.bin', type = 'application/pdf'): File {
  return new File([new Uint8Array(size)], name, { type })
}
/** A file of any size without its bytes: enough for the code paths that never read it. */
function hugeFile(size: number): File {
  return { name: 'big.bin', type: 'video/mp4', size, slice: () => new Blob([]) } as unknown as File
}

/** Let timers run until the upload settles. */
async function settle<T>(p: Promise<T>): Promise<T> {
  let over = false
  const watched = p.finally(() => {
    over = true
  })
  watched.catch(() => {})
  for (let i = 0; i < 500 && !over; i++) await vi.advanceTimersByTimeAsync(250)
  return watched
}

const called = (path: string) => calls.filter((c) => c.url === `${BASE}/${path}`)
const legacyCalls = () => calls.filter((c) => c.url === LEGACY)

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('VITE_TENANT_CODE', TENANT)
  vi.stubEnv('VITE_ASSET_UPLOAD_URL', LEGACY)
  vi.stubEnv('VITE_ASSET_PRESIGNED_UPLOAD_URL', '')
  puts = []
  calls = []
  routes = {}
  putsInFlight = 0
  maxPutsInFlight = 0
  putHandler = () => ({ status: 200 })
  resetUploadStateForTests()
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const call: FetchCall = { url, init, json: typeof init.body === 'string' ? JSON.parse(init.body) : undefined }
      calls.push(call)
      const route = routes[url.startsWith(BASE) ? url.slice(BASE.length + 1) : url]
      if (!route) throw new Error(`unexpected request to ${url}`)
      const reply = typeof route === 'function' ? route(call) : route.length > 1 ? route.shift()! : route[0]
      if (reply === 'network') throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 })
    }),
  )
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// ---- tests ------------------------------------------------------------------------------------------------

describe('presignedBase', () => {
  it('uses the host of the configured upload URL, whatever its path', () => {
    expect(presignedBase('https://ees-stg.example.ai/api/v1/assets/upload')).toBe(
      'https://ees-stg.example.ai/api/v1/assets/clm/presigned-upload',
    )
    expect(presignedBase('https://ees.example.ai/api/v1/assets/clm/stream-upload')).toBe(
      'https://ees.example.ai/api/v1/assets/clm/presigned-upload',
    )
  })
  it('prefers an explicit override and drops a trailing slash', () => {
    expect(presignedBase(LEGACY, ' https://other.test/x/presigned-upload/ ')).toBe('https://other.test/x/presigned-upload')
  })
})

describe('uploadAsset: presigned flow', () => {
  it('initiates, PUTs each slice with no headers, completes, and returns what complete returns', async () => {
    routes = { initiate: [ok(initData(10, 6))], complete: [ok(done(10))] }
    const progress: number[] = []
    const result = await settle(uploadAsset(file(10, 'Site Plan.PDF'), 'chat', { onProgress: (p) => progress.push(p) }))

    expect(result).toEqual(done(10))
    const init = called('initiate')[0]
    expect(init.json).toEqual({ folder: 'chat', fileName: 'Site Plan.PDF', contentType: 'application/pdf', sizeBytes: 10 })
    expect((init.init.headers as Record<string, string>).x_tenant_code).toBe(TENANT)
    expect(puts.map((p) => [p.url.split('partNumber=')[1], p.size]).sort()).toEqual([
      ['1', 6],
      ['2', 4],
    ])
    expect(puts.every((p) => p.headers.length === 0)).toBe(true)
    expect(called('complete')[0].json).toEqual({ key: 'clm/acme/any/uuid-a.bin', uploadId: 'up-1' })
    expect(called('abort')).toHaveLength(0)
    expect(legacyCalls()).toHaveLength(0)
    expect(progress.at(-1)).toBe(100)
    expect(progress.slice(0, -1).every((p) => p < 100)).toBe(true)
    expect([...progress].sort((a, b) => a - b)).toEqual(progress)
  })

  it('asks for a fresh URL after a 403 and retries only that part', async () => {
    routes = {
      initiate: [ok(initData(10, 6))],
      parts: [ok({ expiresAt: 'x', parts: [{ partNumber: 2, url: 'https://s3.test/fresh?partNumber=2' }] })],
      complete: [ok(done(10))],
    }
    putHandler = (call) => ({ status: call.url.includes('partNumber=2') && !call.url.includes('fresh') ? 403 : 200 })
    await settle(uploadAsset(file(10)))

    expect(called('parts')).toHaveLength(1)
    expect(called('parts')[0].json).toEqual({ key: 'clm/acme/any/uuid-a.bin', uploadId: 'up-1', partNumbers: [2] })
    expect(puts.filter((p) => p.url.includes('partNumber=1'))).toHaveLength(1)
    expect(puts.at(-1)!.url).toBe('https://s3.test/fresh?partNumber=2')
    expect(called('complete')).toHaveLength(1)
  })

  it('retries a part after a 5xx', async () => {
    routes = { initiate: [ok(initData(4, 6))], complete: [ok(done(4))] }
    putHandler = (_c, i) => ({ status: i === 0 ? 503 : 200 })
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(done(4))
    expect(puts).toHaveLength(2)
  })

  it('gives up on a part that keeps failing: cancels the session, no complete, no old-route retry', async () => {
    routes = { initiate: [ok(initData(4, 6))], abort: [ok(null)] }
    putHandler = () => ({ status: 500 })
    const err = await settle(uploadAsset(file(4))).catch((e) => e)

    expect(err).toBeInstanceOf(UploadError)
    expect(err.status).toBe(500)
    expect(puts).toHaveLength(3)
    expect(called('abort')).toHaveLength(1)
    expect(called('complete')).toHaveLength(0)
    expect(legacyCalls()).toHaveLength(0)
  })

  it('does not retry a status that cannot change (400)', async () => {
    routes = { initiate: [ok(initData(4, 6))], abort: [ok(null)] }
    putHandler = () => ({ status: 400 })
    await expect(settle(uploadAsset(file(4)))).rejects.toBeInstanceOf(UploadError)
    expect(puts).toHaveLength(1)
  })

  it('reports a connection lost mid-part as an error, not as "unavailable"', async () => {
    routes = { initiate: [ok(initData(4, 6))], abort: [ok(null)] }
    putHandler = (_c, i) => (i === 0 ? 'dropped' : 'blocked') // bytes went out once, then nothing gets through
    const err = await settle(uploadAsset(file(4))).catch((e) => e)
    expect(err).toBeInstanceOf(UploadError)
    expect(err.message).toMatch(/connection was lost/)
    expect(legacyCalls()).toHaveLength(0)
  })

  it('stops the other parts when one fails for good', async () => {
    routes = { initiate: [ok(initData(24, 6))], abort: [ok(null)] }
    putHandler = (call) => (call.url.includes('partNumber=1') ? { status: 400 } : 'hang')
    await expect(settle(uploadAsset(file(24)))).rejects.toBeInstanceOf(UploadError)
    expect(putsInFlight).toBe(0) // the hanging PUTs were aborted
    expect(called('abort')).toHaveLength(1)
  })

  it('cancels: aborts the PUTs, cancels the session and rejects with an AbortError', async () => {
    routes = { initiate: [ok(initData(10, 6))], abort: [ok(null)] }
    putHandler = () => 'hang'
    const controller = new AbortController()
    const p = uploadAsset(file(10), 'any', { signal: controller.signal })
    await vi.advanceTimersByTimeAsync(50)
    expect(puts).toHaveLength(2)
    controller.abort()
    const err = await settle(p).catch((e) => e)

    expect(err.name).toBe('AbortError')
    expect(putsInFlight).toBe(0)
    expect(called('abort')).toHaveLength(1)
    expect(called('complete')).toHaveLength(0)
  })

  it('shows the service message when complete is refused, and cancels the session', async () => {
    routes = {
      initiate: [ok(initData(4, 6))],
      complete: [no('CLM_UPLOAD_INCOMPLETE', 'Some parts of the file did not finish uploading. Please try again.')],
      abort: [ok(null)],
    }
    const err = await settle(uploadAsset(file(4))).catch((e) => e)
    expect(err.message).toBe('Some parts of the file did not finish uploading. Please try again.')
    expect(err.code).toBe('CLM_UPLOAD_INCOMPLETE')
    expect(called('complete')).toHaveLength(1)
    expect(called('abort')).toHaveLength(1)
  })

  it('treats "session invalid" on a repeated complete as done when the first answer was lost', async () => {
    routes = {
      initiate: [ok(initData(4, 6))],
      complete: ['network', no('CLM_UPLOAD_SESSION_INVALID', 'This upload has expired or was cancelled.')],
    }
    const result = await settle(uploadAsset(file(4)))
    expect(result).toEqual(done(4))
    expect(called('complete')).toHaveLength(2)
    expect(called('abort')).toHaveLength(0)
  })

  it('does not assume success when the first complete was a real service error', async () => {
    routes = {
      initiate: [ok(initData(4, 6))],
      complete: [no('ASSET_UPLOAD_FAILED', 'Upload failed.', 500), no('CLM_UPLOAD_SESSION_INVALID', 'This upload has expired or was cancelled.')],
      abort: [ok(null)],
    }
    const err = await settle(uploadAsset(file(4))).catch((e) => e)
    expect(err.code).toBe('CLM_UPLOAD_SESSION_INVALID')
    expect(called('abort')).toHaveLength(1)
  })

  it('cancels the session when cancelled while waiting to repeat complete', async () => {
    routes = { initiate: [ok(initData(4, 6))], complete: ['network'], abort: [ok(null)] }
    const controller = new AbortController()
    const p = uploadAsset(file(4), 'any', { signal: controller.signal })
    await vi.advanceTimersByTimeAsync(500) // parts done, first complete lost, now in the pause
    expect(called('complete')).toHaveLength(1)
    controller.abort()
    const err = await settle(p).catch((e) => e)
    expect(err.name).toBe('AbortError')
    expect(called('abort')).toHaveLength(1)
  })

  it('asks again when the request for a fresh URL gets no answer', async () => {
    routes = {
      initiate: [ok(initData(4, 6))],
      parts: [no('ASSET_UPLOAD_FAILED', 'Upload failed.', 500), ok({ expiresAt: 'x', parts: [{ partNumber: 1, url: 'https://s3.test/fresh?partNumber=1' }] })],
      complete: [ok(done(4))],
    }
    putHandler = (call) => ({ status: call.url.includes('fresh') ? 200 : 403 })
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(done(4))
    expect(called('parts')).toHaveLength(2)
  })

  it('a queued upload can be cancelled while another upload holds every slot', async () => {
    let n = 0
    routes = { initiate: () => ok(initData(24, 6, `clm/acme/any/uuid-${n++}.bin`)), abort: [ok(null)] }
    putHandler = () => 'hang'
    const first = new AbortController()
    const second = new AbortController()
    const a = uploadAsset(file(24), 'any', { signal: first.signal })
    await vi.advanceTimersByTimeAsync(50)
    const b = uploadAsset(file(24), 'any', { signal: second.signal })
    await vi.advanceTimersByTimeAsync(50)
    expect(puts).toHaveLength(4) // all four slots are the first upload's; the second is queued
    second.abort()
    const err = await settle(b).catch((e) => e)
    expect(err.name).toBe('AbortError')
    expect(called('abort')).toHaveLength(1)
    expect(putsInFlight).toBe(4) // the first upload is untouched
    first.abort()
    await settle(a).catch(() => {})
    expect(putsInFlight).toBe(0)
  })

  it('repeats complete once after a 5xx', async () => {
    routes = { initiate: [ok(initData(4, 6))], complete: [no('ASSET_UPLOAD_FAILED', 'Upload failed.', 500), ok(done(4))] }
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(done(4))
  })

  it('keeps at most 4 part PUTs in flight across several files', async () => {
    let n = 0
    routes = {
      initiate: () => ok(initData(30, 6, `clm/acme/any/uuid-${n++}.bin`)),
      complete: (c) => ok(done(30, c.json!.key as string)),
    }
    const results = await settle(Promise.all([uploadAsset(file(30)), uploadAsset(file(30)), uploadAsset(file(30))]))
    expect(results).toHaveLength(3)
    expect(puts).toHaveLength(15)
    expect(maxPutsInFlight).toBe(4)
  })
})

describe('uploadAsset: local checks', () => {
  it('rejects an empty file and a file over 2 GB without calling the service', async () => {
    await expect(uploadAsset(file(0))).rejects.toMatchObject({ code: 'ASSET_FILE_EMPTY' })
    await expect(uploadAsset(hugeFile(MAX_UPLOAD_BYTES + 1))).rejects.toMatchObject({ code: 'ASSET_FILE_TOO_LARGE' })
    expect(calls).toHaveLength(0)
  })

  it('does not start when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(uploadAsset(file(4), 'any', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(0)
  })
})

describe('uploadAsset: while the new flow is not available everywhere', () => {
  const legacyData = { url: 'https://cdn.test/assets/acme/x-a.bin', key: 'assets/acme/x-a.bin', contentType: 'application/pdf', sizeBytes: 4, fileName: 'a.bin', tenantCode: TENANT }
  const noRoute = no('INVALID_MASTER_TEMPLATE_REQUEST', 'Something went wrong. Please try again.')

  it('uses the old single request when the host has no presigned route, then skips the attempt for a while', async () => {
    routes = { initiate: [noRoute], [LEGACY]: [ok(legacyData)] }
    const progress: number[] = []
    const first = await settle(uploadAsset(file(4), 'chat', { onProgress: (p) => progress.push(p) }))

    expect(first).toEqual(legacyData)
    expect(called('initiate')).toHaveLength(1)
    const legacy = legacyCalls()[0]
    expect(legacy.init.body).toBeInstanceOf(FormData)
    expect((legacy.init.body as FormData).get('folder')).toBe('chat')
    expect(((legacy.init.body as FormData).get('file') as File).size).toBe(4)
    expect((legacy.init.headers as Record<string, string>).x_tenant_code).toBe(TENANT)
    expect(progress).toEqual([100])

    await settle(uploadAsset(file(4)))
    expect(called('initiate')).toHaveLength(1) // remembered
    expect(legacyCalls()).toHaveLength(2)

    await vi.advanceTimersByTimeAsync(11 * 60 * 1000)
    await settle(uploadAsset(file(4)))
    expect(called('initiate')).toHaveLength(2) // tried again later
  })

  it('uses the old single request when storage blocks the browser (CORS), and cancels the session', async () => {
    routes = { initiate: [ok(initData(4, 6))], abort: [ok(null)], [LEGACY]: [ok(legacyData)] }
    putHandler = () => 'blocked'
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(legacyData)
    expect(puts).toHaveLength(3)
    expect(called('abort')).toHaveLength(1)
    expect(called('complete')).toHaveLength(0)
  })

  it('tells the user when a file too big for the old request cannot use the new flow', async () => {
    routes = { initiate: [noRoute] }
    const err = await settle(uploadAsset(hugeFile(LEGACY_MAX_BYTES + 1))).catch((e) => e)
    expect(err).toBeInstanceOf(UploadError)
    expect(err.message).toMatch(/over 100 MB cannot be uploaded from this site yet/)
    expect(legacyCalls()).toHaveLength(0)
  })

  it('still tries the new flow for a big file while the memo is set', async () => {
    routes = { initiate: [noRoute], [LEGACY]: [ok(legacyData)] }
    await settle(uploadAsset(file(4)))
    await settle(uploadAsset(hugeFile(LEGACY_MAX_BYTES + 1))).catch(() => {})
    expect(called('initiate')).toHaveLength(2)
  })

  it('never sends a file the service refused down the old route', async () => {
    routes = { initiate: [no('LARGE_FILE_FOLDER_INVALID', 'The folder name may only use letters, digits, hyphens, underscores and slashes.')] }
    const err = await settle(uploadAsset(file(4), 'Bad Folder')).catch((e) => e)
    expect(err.code).toBe('LARGE_FILE_FOLDER_INVALID')
    expect(err.message).toMatch(/folder name may only use/)
    expect(legacyCalls()).toHaveLength(0)
  })

  it('asks initiate once more when the service cannot be reached, before falling back', async () => {
    routes = { initiate: ['network', ok(initData(4, 6))], complete: [ok(done(4))] }
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(done(4))
    expect(called('initiate')).toHaveLength(2)
    expect(legacyCalls()).toHaveLength(0)
  })

  it('does not remember "unavailable" when the old route fails too (no network)', async () => {
    routes = { initiate: ['network'], [LEGACY]: ['network'] }
    await expect(settle(uploadAsset(file(4)))).rejects.toBeInstanceOf(TypeError)
    routes = { initiate: [ok(initData(4, 6))], complete: [ok(done(4))] }
    await expect(settle(uploadAsset(file(4)))).resolves.toEqual(done(4))
  })
})
