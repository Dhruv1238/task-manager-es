import { afterEach, describe, expect, it, vi } from 'vitest'
import { listBackendTeams } from './backendApi'

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('WMS read-only team routes', () => {
  it('pages teams and rosters by teamId without calling restricted principal listing', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      urls.push(url.toString())
      if (url.pathname === '/api/v1/teams' && !url.searchParams.has('cursor')) {
        return response(200, {
          data: [{ teamId: 'team-ext-1', name: 'Production', leadUserId: 'lead-1', status: 'ACTIVE' }],
          metaData: { page: { hasMore: true, nextCursor: 'teams-next' } },
        })
      }
      if (url.pathname === '/api/v1/teams' && url.searchParams.get('cursor') === 'teams-next') {
        return response(200, {
          data: [
            { teamId: 'team-ext-2', name: 'Empty team', leadUserId: null, status: 'ACTIVE' },
            { teamId: 'team-ext-3', name: 'Design', leadUserId: null, status: 'ACTIVE' },
          ],
          metaData: { page: { hasMore: false } },
        })
      }
      if (url.pathname === '/api/v1/teams/team-ext-1/members' && !url.searchParams.has('cursor')) {
        return response(200, { data: [{ userId: 'member-1' }], metaData: { page: { hasMore: true, nextCursor: 'members-next' } } })
      }
      if (url.pathname === '/api/v1/teams/team-ext-1/members' && url.searchParams.get('cursor') === 'members-next') {
        return response(200, { data: [{ userId: 'member-2' }], metaData: { page: { hasMore: false } } })
      }
      if (url.pathname.endsWith('/members')) return response(200, { data: [], metaData: { page: { hasMore: false } } })
      throw new Error(`Unexpected WMS request: ${url}`)
    }))

    const teams = await listBackendTeams('team-view-token')

    expect(teams.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: 'team-ext-1', name: 'Production' },
      { id: 'team-ext-2', name: 'Empty team' },
      { id: 'team-ext-3', name: 'Design' },
    ])
    expect(teams[0]).toMatchObject({ leadId: 'lead-1', memberIds: ['lead-1', 'member-1', 'member-2'], backendPrincipalId: '' })
    expect(teams[1]).toMatchObject({ leadId: '', memberIds: [] })
    expect(urls.some((url) => url.includes('cursor=teams-next'))).toBe(true)
    expect(urls.some((url) => url.includes('cursor=members-next'))).toBe(true)
    expect(urls.every((url) => !url.includes('/api/v1/principals'))).toBe(true)
  })

  it('resolves the internal principal ID only when a manager needs rename operations', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      urls.push(url.toString())
      if (url.pathname === '/api/v1/teams') {
        return response(200, { data: [{ teamId: 'public-team', name: 'Team', leadUserId: null }], metaData: { page: { hasMore: false } } })
      }
      if (url.pathname === '/api/v1/principals') {
        return response(200, { data: [{ id: 'principal-internal', externalSubject: 'public-team' }], metaData: { page: { hasMore: false } } })
      }
      if (url.pathname === '/api/v1/team-tree' || url.pathname === '/api/v1/team-roles') return response(200, { data: [] })
      if (url.pathname.endsWith('/members')) return response(200, { data: [] })
      throw new Error(`Unexpected WMS request: ${url}`)
    }))

    const [team] = await listBackendTeams('manager-token', { includePrincipalIds: true })

    expect(team).toMatchObject({ id: 'public-team', backendPrincipalId: 'principal-internal', leadId: '' })
    expect(urls.some((url) => url.includes('/api/v1/principals?kind=GROUP'))).toBe(true)
  })

  it('surfaces forbidden read responses rather than using administrative or Firebase fallback data', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async () => response(403, { code: 'PERMISSION_DENIED', detail: 'team_view required' })))

    await expect(listBackendTeams('denied-token')).rejects.toThrow('PERMISSION_DENIED: team_view required')
  })
})
