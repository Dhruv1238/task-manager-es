import { afterEach, describe, expect, it, vi } from 'vitest'
import { getBackendTenderKpis, mapBackendWorkItem } from './backendApi'

describe('mapBackendWorkItem', () => {
  it('normalizes REST completion dates to Firebase-compatible timestamps for My Tasks charts', () => {
    const mapped = mapBackendWorkItem({
      id: 'work-item-1',
      status: 'DONE',
      completedAt: '2026-12-17T10:30:00.000Z',
    })

    expect(mapped.completedAt?.toDate().toISOString()).toBe('2026-12-17T10:30:00.000Z')
  })

  it('omits an invalid REST completion date instead of leaving an unsafe raw value', () => {
    const mapped = mapBackendWorkItem({
      id: 'work-item-2',
      completedAt: 'not-a-date',
    })

    expect(mapped.completedAt).toBeUndefined()
  })
})

describe('getBackendTenderKpis', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('unwraps the WMS data envelope and serializes only selected documented filters', async () => {
    const report = { projects: 0, tiles: { winRate: { won: 0, lost: 0, rate: null }, onTime: { month: '2026-10', submitted: 0, onTime: 0, unmeasurable: 0, rate: null }, activeUsers: null, cycleTime: { firstQuarter: null, firstMedianDays: null, latestQuarter: null, latestMedianDays: null, changePercent: null } }, cycleTime: [], onTime: [], throughput: [], rework: [], winRate: [], teamFlow: [], activeUsers: [], roster: null }
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ data: report, metaData: { report: { zone: 'Asia/Kolkata' } } }) }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-test', removeItem: vi.fn() })

    const result = await getBackendTenderKpis('token-kpi-test', { projectWorkflowId: '00000000-0000-4000-8000-000000000001', includeEscalation: true, onTimeMonth: '2026-10', rosterMonth: '2026-12' })

    expect(result.projects).toBe(0)
    expect(result.tiles.winRate.rate).toBeNull()
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0])
    expect(requestedUrl).toContain('includeEscalation=true')
    expect(requestedUrl).toContain('onTimeMonth=2026-10')
    expect(requestedUrl).toContain('rosterMonth=2026-12')
    expect(requestedUrl).toContain('projectWorkflowId=00000000-0000-4000-8000-000000000001')
  })

  it('deduplicates concurrent identical report requests', async () => {
    let resolveFetch: ((response: { ok: boolean; status: number; headers: Headers; json: () => Promise<unknown> }) => void) | undefined
    const fetchMock = vi.fn(() => new Promise((resolve) => { resolveFetch = resolve }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-dedup', removeItem: vi.fn() })
    const first = getBackendTenderKpis('token-kpi-dedup', { onTimeMonth: '2026-11' })
    const second = getBackendTenderKpis('token-kpi-dedup', { onTimeMonth: '2026-11' })
    resolveFetch?.({ ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { projects: 0, tiles: {}, cycleTime: [], onTime: [], throughput: [], rework: [], winRate: [], teamFlow: [], activeUsers: [], roster: null } }) })
    await Promise.all([first, second])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('preserves WMS authorization errors for the page to render as permission denied', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 403, headers: new Headers(), json: async () => ({ code: 'FORBIDDEN', detail: 'report_view required' }) })))
    vi.stubGlobal('localStorage', { getItem: () => 'token-kpi-forbidden', removeItem: vi.fn() })
    await expect(getBackendTenderKpis('token-kpi-forbidden')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' })
  })
})
