import { afterEach, describe, expect, it, vi } from 'vitest'
import { getBackendUsersByIds, mapBackendProject } from './backendApi'

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('targeted WMS identity references', () => {
  it('resolves known user names from UPS without enumerating the WMS member directory', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/api/v1/profiles/search')) return response({ content: [
        { id: 'ups-profile-id', userId: 'ums-user-id', cohort: 'USER', status: 'ACTIVE', attributes: { firstName: 'Sam', lastName: 'Member', email: 'sam@example.com' } },
      ], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })
      return response({})
    }))

    const users = await getBackendUsersByIds('targeted-identity-token', ['ums-user-id'])
    expect(users).toMatchObject([{ userId: 'ums-user-id', uid: 'ums-user-id', displayName: 'Sam Member', email: 'sam@example.com' }])
    expect(urls.some((url) => url.includes('/principals?kind=USER'))).toBe(false)
    expect(urls.some((url) => url.includes('/tenants/') && url.includes('/members'))).toBe(false)
  })

  it('uses authorized UMS identity lookup when a known UPS profile is unavailable', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/api/v1/profiles/search')) return response({ code: 'PROFILE_NOT_FOUND' }, 404)
      if (url.endsWith('/users/ums-only-id')) return response({ id: 'ums-only-id', name: 'UMS Person', email: 'person@example.com', status: 'ACTIVE' })
      return response({})
    }))

    const users = await getBackendUsersByIds('ums-only-identity-token', ['ums-only-id'])
    expect(users).toMatchObject([{ userId: 'ums-only-id', displayName: 'UMS Person', email: 'person@example.com' }])
    expect(urls.some((url) => url.endsWith('/users/ums-only-id'))).toBe(true)
    expect(urls.some((url) => url.includes('/principals?kind=USER'))).toBe(false)
  })

  it('resolves a mapped project creator by the creator UMS ID using targeted profile lookup', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.includes('/api/v1/profiles/search')) return response({ content: [
        { id: 'ups-creator-profile', userId: 'project-creator-ums-id', cohort: 'USER', status: 'ACTIVE', attributes: { name: 'Project Creator', email: 'creator@example.com' } },
      ], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })
      return response({})
    }))

    const project = mapBackendProject({ id: 'space-creator-lookup', createdByUserId: 'project-creator-ums-id', leadUserId: 'different-lead-ums-id' })
    const [creator] = await getBackendUsersByIds('project-creator-token', [project.createdBy])

    expect(project.createdBy).toBe('project-creator-ums-id')
    expect(project.leadUid).toBe('different-lead-ums-id')
    expect(creator).toMatchObject({ uid: 'project-creator-ums-id', displayName: 'Project Creator', email: 'creator@example.com' })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('/api/v1/profiles/search')
    expect(urls.some((url) => url.includes('/principals?kind=USER'))).toBe(false)
  })
})
