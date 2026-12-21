import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  listBackendWorkItemTime,
  logBackendWorkItemTime,
  mapBackendTimeEntry,
  patchBackendTimeEntry,
  reverseBackendTimeEntry,
} from './backendApi'

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('WMS time entry ledger integration', () => {
  it('loads the current entries view so reversed and replaced rows are excluded', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn<typeof fetch>(async () => response({ data: [{ id: 'active-entry', minutes: 30 }] }))
    vi.stubGlobal('fetch', fetchMock)

    const rows = await listBackendWorkItemTime('token-current', 'task-current')

    const requestUrl = new URL(String(fetchMock.mock.calls[0][0]))
    expect(requestUrl.pathname).toContain('/work-items/task-current/time-entries')
    expect(requestUrl.searchParams.get('current')).toBe('true')
    expect(rows[0].id).toBe('active-entry')
  })

  it('creates only valid positive durations and retains the idempotency header', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn<typeof fetch>(async () => response({ data: { id: 'created-entry' } }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(logBackendWorkItemTime('token-create', 'task-create', 1440, '2026-12-18T12:00:00.000Z', 'note'))
      .resolves.toMatchObject({ id: 'created-entry' })
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const headers = new Headers(init.headers)
    expect(headers.get('Idempotency-Key')).toBeTruthy()
    expect(JSON.parse(String(init.body))).toMatchObject({ minutes: 1440, note: 'note', billable: true })
    await expect(logBackendWorkItemTime('token-create', 'task-create', 1441, '2026-12-18T12:00:00.000Z'))
      .rejects.toThrow('between 1 and 1440')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('PATCHes documented edit fields and returns the replacement row ID', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn<typeof fetch>(async () => response({ data: { id: 'replacement-entry', minutes: 45 } }))
    vi.stubGlobal('fetch', fetchMock)

    const replacement = await patchBackendTimeEntry('token-edit', 'active-entry', {
      minutes: 45,
      spentOn: '2026-12-17',
      note: '',
      billable: false,
    })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/api/v1/time-entries/active-entry')
    expect(init.method).toBe('PATCH')
    expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy()
    expect(JSON.parse(String(init.body))).toEqual({ minutes: 45, spentOn: '2026-12-17', note: '', billable: false })
    expect(replacement.id).toBe('replacement-entry')
  })

  it('returns the DELETE compensating row and maps only valid active entries', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn<typeof fetch>(async () => response({ data: { id: 'reversal-entry', minutes: -45, reversesEntryId: 'active-entry' } }))
    vi.stubGlobal('fetch', fetchMock)

    const reversal = await reverseBackendTimeEntry('token-delete', 'active-entry')

    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/time-entries/active-entry')
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('DELETE')
    expect(reversal).toMatchObject({ id: 'reversal-entry', minutes: -45 })
    expect(mapBackendTimeEntry(reversal, 'task-delete')).toBeNull()
    expect(mapBackendTimeEntry({ id: 'zero-entry', minutes: 0, spentOn: '2026-12-17' }, 'task-delete')).toBeNull()
    expect(mapBackendTimeEntry({ id: 'active-entry', minutes: 45, spentOn: '2026-12-17', billable: false }, 'task-delete'))
      .toMatchObject({ id: 'active-entry', minutes: 45, dateKey: '2026-12-17', billable: false })
  })
})
