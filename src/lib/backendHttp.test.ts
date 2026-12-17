import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCurrentUser, sendOtp } from './backendApi'

function response(status: number, body: unknown, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(new Headers(headers).entries()) } })
}

afterEach(() => vi.unstubAllGlobals())

describe('backend HTTP request policy', () => {
  it('deduplicates concurrent identical authenticated GET requests', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn(async () => response(200, { data: { id: 'user-1' } }))
    vi.stubGlobal('fetch', fetchMock)

    const [first, second] = await Promise.all([
      getCurrentUser('same-token'),
      getCurrentUser('same-token'),
    ])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(first).toEqual(second)
  })

  it('retries a rate-limited GET after the Retry-After delay', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const waits: number[] = []
    vi.stubGlobal('setTimeout', ((callback: TimerHandler, milliseconds = 0) => {
      waits.push(Number(milliseconds))
      queueMicrotask(callback as () => void)
      return 1 as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '6' }))
      .mockResolvedValueOnce(response(200, { data: { id: 'user-1' } }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getCurrentUser('same-token')).resolves.toMatchObject({ id: 'user-1' })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(waits).toEqual([6000])
  })

  it('does not retry a mutation after a 429 response', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn(async () => response(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '1' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendOtp('person@example.com')).rejects.toThrow('RATE_LIMITED')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
