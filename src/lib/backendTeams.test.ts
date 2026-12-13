import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  listBackendGroups,
  mapBackendGroup,
  createBackendGroup,
  patchBackendGroup,
  setBackendGroupLead,
  setBackendGroupMember,
} from './backendApi'

const principal = {
  id: 'principal-internal-42',
  externalSubject: 'team-public-91',
  kind: 'GROUP',
  displayName: 'Production',
}

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('WMS team identifiers', () => {
  it('maps the external subject as the team ID and retains the internal principal ID', () => {
    expect(mapBackendGroup(principal)).toMatchObject({
      id: 'team-public-91',
      backendPrincipalId: 'principal-internal-42',
      name: 'Production',
    })
  })

  it('fetches members using externalSubject and exposes distinct IDs in team listings', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/api/v1/principals?')) {
        return response({ data: { items: [principal] }, metaData: { page: { hasMore: false } } })
      }
      if (url.endsWith('/api/v1/team-tree') || url.endsWith('/api/v1/team-roles')) {
        return response({ data: { items: [] } })
      }
      if (url.includes('/api/v1/principals/team-public-91/members')) {
        return response({ data: { items: [{ userId: 'member-1' }] }, metaData: { page: { hasMore: false } } })
      }
      throw new Error(`Unexpected WMS request: ${url}`)
    }))

    const teams = await listBackendGroups('access-token')

    expect(urls.some((url) => url.includes('/principals/team-public-91/members'))).toBe(true)
    expect(urls.some((url) => url.includes('/principals/principal-internal-42/members'))).toBe(false)
    expect(teams[0]).toMatchObject({
      id: 'team-public-91', backendPrincipalId: 'principal-internal-42', memberIds: ['member-1'],
    })
  })

  it('bounds concurrent membership lookups when a tenant has many teams', async () => {
    let activeMembershipRequests = 0
    let maximumActiveRequests = 0
    const groups = Array.from({ length: 9 }, (_, index) => ({
      id: `principal-${index}`,
      externalSubject: `team-${index}`,
      kind: 'GROUP',
      displayName: `Team ${index}`,
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/principals?')) {
        return response({ data: { items: groups }, metaData: { page: { hasMore: false } } })
      }
      if (url.endsWith('/api/v1/team-tree') || url.endsWith('/api/v1/team-roles')) {
        return response({ data: { items: [] } })
      }
      if (url.includes('/members?')) {
        activeMembershipRequests += 1
        maximumActiveRequests = Math.max(maximumActiveRequests, activeMembershipRequests)
        await new Promise((resolve) => setTimeout(resolve, 5))
        activeMembershipRequests -= 1
        return response({ data: { items: [] }, metaData: { page: { hasMore: false } } })
      }
      throw new Error(`Unexpected WMS request: ${url}`)
    }))

    const teams = await listBackendGroups('access-token')

    expect(teams).toHaveLength(9)
    expect(maximumActiveRequests).toBeGreaterThan(1)
    expect(maximumActiveRequests).toBeLessThanOrEqual(4)
  })

  it('coalesces simultaneous full team-list loads, including member lookups', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/api/v1/principals?')) {
        return response({ data: { items: [principal] }, metaData: { page: { hasMore: false } } })
      }
      if (url.endsWith('/api/v1/team-tree') || url.endsWith('/api/v1/team-roles')) {
        return response({ data: { items: [] } })
      }
      if (url.includes('/members?')) return response({ data: { items: [] }, metaData: { page: { hasMore: false } } })
      throw new Error(`Unexpected WMS request: ${url}`)
    }))

    await Promise.all([listBackendGroups('access-token'), listBackendGroups('access-token')])

    const principalsUrlCount = urls.filter((url) => url.includes('/api/v1/principals?')).length
    const treeUrlCount = urls.filter((url) => url.endsWith('/api/v1/team-tree')).length
    const rolesUrlCount = urls.filter((url) => url.endsWith('/api/v1/team-roles')).length
    const membersUrlCount = urls.filter((url) => url.includes('/members?')).length
    expect([principalsUrlCount, treeUrlCount, rolesUrlCount, membersUrlCount]).toEqual([1, 1, 1, 1])
  })

  it('uses externalSubject for lead and member routes, but internal ID for principal PATCH', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('window', { dispatchEvent: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return response({})
    }))

    await setBackendGroupLead('access-token', 'team-public-91', 'lead-user')
    await setBackendGroupMember('access-token', 'team-public-91', 'member-1', true)
    await patchBackendGroup('access-token', 'principal-internal-42', { displayName: 'Production' })

    expect(urls[0]).toContain('/principals/team-public-91/lead')
    expect(urls[1]).toContain('/principals/team-public-91/members/member-1')
    expect(urls[2]).toContain('/principals/principal-internal-42')
  })

  it('keeps the two returned IDs separate and reuses an idempotency key for retries', async () => {
    const keys: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('window', { dispatchEvent: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      keys.push(new Headers(init?.headers).get('Idempotency-Key') ?? '')
      return response({ ...principal })
    }))

    const first = await createBackendGroup('access-token', 'Production', 'team-public-91')
    const retry = await createBackendGroup('access-token', 'Production', 'team-public-91')

    expect(first).toEqual({ principalId: 'principal-internal-42', teamId: 'team-public-91' })
    expect(retry).toEqual(first)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
  })
})
