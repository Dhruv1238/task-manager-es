import { afterEach, describe, expect, it, vi } from 'vitest'
import { addUMSTenantMember, createUMSUser, getUMSUser, listBackendMembers, patchBackendPrincipal, resolveBackendPrincipal, searchBackendProfiles, setBackendCompanyRoleHolder, updateUMSUserName } from './backendApi'

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => vi.unstubAllGlobals())

describe('UPS member directory', () => {
  it('paginates UPS profiles and maps registration attributes', async () => {
    const requests: Array<{ url: string; body?: string; headers?: Headers }> = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined, headers: new Headers(init?.headers) })
      if (url.includes('/api/v1/principals?')) return response({ data: { items: [] }, metaData: { page: { hasMore: false } } })
      if (String(init?.body).includes('userIds')) return response({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true })
      return response({
        data: {
          content: [{
            id: 'ups-profile-1', userId: 'ums-user-1', cohort: 'USER', status: 'ACTIVE',
            attributes: { firstName: 'Pat', lastName: 'Member', email: 'pat@example.com', designation: 'Coordinator', registrationCode: 'PACE-1' },
          }],
          page: 0, size: 20, totalElements: 21, totalPages: 2, last: false,
        },
      })
    }))

    const page = await listBackendMembers('token', { page: 0, size: 20 })

    expect(page).toMatchObject({ page: 0, size: 20, totalElements: 21, totalPages: 2, last: false })
    expect(page.members[0]).toMatchObject({
      id: 'ups-profile-1', profileId: 'ups-profile-1', userId: 'ums-user-1', uid: 'ums-user-1',
      displayName: 'Pat Member', email: 'pat@example.com', designation: 'Coordinator',
      attributes: { designation: 'Coordinator', registrationCode: 'PACE-1' },
    })
    expect(requests[0].url).toContain('/api/v1/profiles/search?page=0&size=20')
    expect(JSON.parse(requests[0].body ?? '{}')).toEqual({ eventId: expect.any(String) })
    expect(requests[0].headers?.get('x_tenant_code')).toBe('test-irfan')
    expect(requests.some((request) => request.url.includes('/principals?kind=USER'))).toBe(true)
  })

  it('merges a WMS admin without a UPS profile and shares that member with selectors', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/principals?kind=USER')) return response({
        data: { items: [
          { id: 'admin-principal-id', externalSubject: 'admin-user-id', kind: 'USER', displayName: 'Event Admin', email: 'admin@example.com' },
          { id: 'unrelated-principal-id', externalSubject: 'unrelated-user-id', kind: 'USER', displayName: 'Other Tenant User', email: 'other@example.com' },
        ] },
        metaData: { page: { hasMore: false } },
      })
      if (String(init?.body).includes('userIds')) return response({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true })
      return response({ content: [{ id: 'pace-profile-id', userId: 'pace-user-id', status: 'ACTIVE', attributes: { name: 'PACE Member', email: 'pace@example.com' } }], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })
    }))

    const page = await listBackendMembers('admin-without-profile-token', { authenticatedUser: { userId: 'admin-user-id', displayName: 'Event Admin', email: 'admin@example.com' } })
    expect(page.members).toHaveLength(2)
    expect(page.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: 'pace-user-id', profileId: 'pace-profile-id', displayName: 'PACE Member' }),
      expect.objectContaining({ userId: 'admin-user-id', uid: 'admin-user-id', backendPrincipalId: 'admin-principal-id', email: 'admin@example.com' }),
    ]))
    expect(page.members.find((member) => member.userId === 'admin-user-id')).not.toHaveProperty('profileId')

    const selectorMembers = await searchBackendProfiles('selector-admin-without-profile-token', '', undefined, { userId: 'admin-user-id', displayName: 'Event Admin', email: 'admin@example.com' })
    expect(selectorMembers.map((member) => member.userId)).toContain('admin-user-id')
    expect(selectorMembers.map((member) => member.userId)).not.toContain('unrelated-user-id')
  })

  it('resolves names and emails from UMS with a deduplicated identity request', async () => {
    let requestUrl = ''
    let requestHeaders = new Headers()
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestHeaders = new Headers(init?.headers)
      return response({ id: 'ums-id-identity-cache-test', name: 'Verified Member Name', email: 'verified@example.com', status: 'ACTIVE', createdDate: '2026-01-01T00:00:00Z' })
    })
    vi.stubGlobal('fetch', fetchMock)

    const [first, second] = await Promise.all([
      getUMSUser('ums-identity-cache-token', 'ums-id-identity-cache-test'),
      getUMSUser('ums-identity-cache-token', 'ums-id-identity-cache-test'),
    ])

    expect(first).toMatchObject({ id: 'ums-id-identity-cache-test', name: 'Verified Member Name', email: 'verified@example.com' })
    expect(second).toEqual(first)
    expect(requestUrl).toContain('/users/ums-id-identity-cache-test')
    expect(requestHeaders.get('Authorization')).toBe('Bearer ums-identity-cache-token')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('uses UMS details for a WMS-only authenticated member without exposing unrelated principals', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/v1/principals?kind=USER')) return response({ data: { items: [
        { id: 'admin-principal-id-identity-test', externalSubject: 'admin-user-id-identity-test', kind: 'USER', displayName: 'admin.login', email: '' },
        { id: 'unrelated-principal-id-identity-test', externalSubject: 'unrelated-user-id-identity-test', kind: 'USER', displayName: 'Unrelated', email: 'unrelated@example.com' },
      ] }, metaData: { page: { hasMore: false } } })
      if (String(init?.body).includes('userIds')) return response({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true })
      if (url.includes('/users/admin-user-id-identity-test')) return response({ id: 'admin-user-id-identity-test', name: 'Verified Admin', email: 'admin@example.com', status: 'ACTIVE' })
      return response({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true })
    }))

    const page = await listBackendMembers('ums-only-admin-identity-test-token', {
      authenticatedUser: { userId: 'admin-user-id-identity-test', displayName: 'admin.login', email: '' },
    })
    expect(page.members).toHaveLength(1)
    expect(page.members[0]).toMatchObject({ userId: 'admin-user-id-identity-test', displayName: 'Verified Admin', email: 'admin@example.com' })
  })

  it('rediscovers a tenant member without an UPS profile after a fresh directory load', async () => {
    const tenantId = import.meta.env.VITE_TENANT_ID ?? ''
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      urls.push(url)
      const requestBody = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {}
      if (url.includes('/api/v1/principals?kind=USER') && !url.includes('cursor=')) return response({
        data: { items: [
          { id: 'admin-principal-fresh', externalSubject: 'admin-user-fresh', kind: 'USER', displayName: 'Event Admin', email: 'admin@example.com' },
          { id: 'pace-principal-fresh', externalSubject: 'pace-user-fresh', kind: 'USER', displayName: 'PACE Member', email: 'pace@example.com' },
        ] },
        metaData: { page: { hasMore: true, nextCursor: 'cursor-fresh-2' } },
      })
      if (url.includes('/api/v1/principals?kind=USER&limit=200&cursor=cursor-fresh-2')) return response({
        data: { items: [
          { id: 'created-principal-fresh', externalSubject: 'created-user-fresh', kind: 'USER', status: 'ACTIVE' },
          { id: 'unregistered-principal-fresh', externalSubject: 'unregistered-user-fresh', kind: 'USER', displayName: 'Not a tenant member', email: 'other@example.com' },
        ] }, metaData: { page: { hasMore: false } },
      })
      if (url.includes(`/tenants/${tenantId}/members`)) return response({ data: { items: [
        { id: 'membership-admin', userId: 'admin-user-fresh', tenantId, roleId: 'tenant-user-role', status: 'ACTIVE', createdDate: '2026-02-01T00:00:00Z' },
        { id: 'membership-created', userId: 'created-user-fresh', tenantId, roleId: 'tenant-user-role', status: 'ACTIVE', createdDate: '2026-03-01T00:00:00Z' },
        { id: 'membership-other-tenant', userId: 'unregistered-user-fresh', tenantId: 'different-tenant', roleId: 'other-role', status: 'ACTIVE' },
      ] } })
      if (url.includes('/api/v1/profiles/search') && Array.isArray(requestBody.userIds)) return response({ content: [
        { id: 'pace-profile-fresh', userId: 'pace-user-fresh', cohort: 'USER', status: 'ACTIVE', attributes: { name: 'PACE Member', email: 'pace@example.com' } },
      ], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })
      if (url.includes('/api/v1/profiles/search')) return response({ content: [
        { id: 'pace-profile-fresh', userId: 'pace-user-fresh', cohort: 'USER', status: 'ACTIVE', attributes: { name: 'PACE Member', email: 'pace@example.com' } },
      ], page: 0, size: 20, totalElements: 1, totalPages: 1, last: true })
      if (url.includes('/users/created-user-fresh')) return response({ id: 'created-user-fresh', name: 'New Task Tracker Member', email: 'new-member@example.com', status: 'ACTIVE', createdDate: '2026-03-01T00:00:00Z' })
      return response({})
    }))

    const members = await listBackendMembers('fresh-member-directory-token', {
      page: 0,
      authenticatedUser: { userId: 'admin-user-fresh', displayName: 'Event Admin', email: 'admin@example.com' },
    })
    const createdMember = members.members.find((member) => member.userId === 'created-user-fresh')
    expect(createdMember).toMatchObject({
      userId: 'created-user-fresh', uid: 'created-user-fresh', backendPrincipalId: 'created-principal-fresh',
      displayName: 'New Task Tracker Member', email: 'new-member@example.com',
      tenantMembershipId: 'membership-created', tenantMembershipRoleId: 'tenant-user-role',
      tenantMembershipStatus: 'ACTIVE', status: 'active',
    })
    expect(createdMember).not.toHaveProperty('profileId')
    expect(members.members.map((member) => member.userId)).toEqual(expect.arrayContaining(['admin-user-fresh', 'pace-user-fresh']))
    expect(members.members.map((member) => member.userId)).not.toContain('unregistered-user-fresh')
    expect(urls.some((url) => url.includes('cursor=cursor-fresh-2'))).toBe(true)
    expect(urls.filter((url) => url.includes(`/tenants/${tenantId}/members`))).toHaveLength(1)

    const selectorRows = await searchBackendProfiles('fresh-member-directory-token', '', undefined, {
      userId: 'admin-user-fresh', displayName: 'Event Admin', email: 'admin@example.com',
    })
    expect(selectorRows.map((member) => member.userId)).toContain('created-user-fresh')
    expect(selectorRows.map((member) => member.userId)).not.toContain('unregistered-user-fresh')
  })

  it('sends search text and subsequent page while preserving profile lookup errors', async () => {
    const requests: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input))
      if (String(input).includes('/principals?kind=USER')) return response({ data: { items: [] }, metaData: { page: { hasMore: false } } })
      if (String(input).includes('page=1')) return response({ code: 'PROFILE_LOOKUP_DENIED', detail: 'Profiles unavailable' }, 403)
      return response({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true })
    }))

    await listBackendMembers('token', { page: 0, size: 20, searchQuery: 'Pat' })
    await expect(listBackendMembers('token', { page: 1, size: 20, searchQuery: 'Pat' })).rejects.toThrow('PROFILE_LOOKUP_DENIED: Profiles unavailable')
    expect(requests.some((url) => url.includes('/profiles/search?page=0&size=20'))).toBe(true)
    expect(requests.some((url) => url.includes('/profiles/search?page=1&size=20'))).toBe(true)
  })
})

describe('WMS member operations', () => {
  it('uses the verified UMS creation, tenant membership and WMS role-holder contracts', async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
      return response({ data: { id: 'new-ums-member-id', name: 'New Member', email: 'new@example.com' } })
    }))

    const created = await createUMSUser('member-flow-test-token', { identifier: 'new@example.com', name: 'New Member' })
    await addUMSTenantMember('member-flow-test-token', 'new@example.com')
    await resolveBackendPrincipal('member-flow-test-token', { externalSubject: created.id, displayName: created.name, email: created.email })
    await setBackendCompanyRoleHolder('member-flow-test-token', 'saved-role-id', created.id, true)

    expect(requests[0]).toMatchObject({ method: 'POST', url: expect.stringContaining('/users'), body: JSON.stringify({ identifier: 'new@example.com', name: 'New Member' }) })
    expect(requests[1]).toMatchObject({ method: 'POST', url: expect.stringContaining('/tenants/'), body: JSON.stringify({ identifier: 'new@example.com', roleName: 'USER' }) })
    expect(requests[2]).toMatchObject({ method: 'POST', url: expect.stringContaining('/api/v1/principals:resolve'), body: JSON.stringify({ externalSubject: 'new-ums-member-id', displayName: 'New Member', email: 'new@example.com' }) })
    expect(requests[3]).toMatchObject({ method: 'PUT', url: expect.stringContaining('/api/v1/company-roles/saved-role-id/holders/new-ums-member-id'), body: undefined })
  })

  it('updates only the UMS name and treats an explicit duplicate membership as already linked', async () => {
    const requests: Array<{ url: string; method: string; body?: string }> = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? init.body : undefined })
      if (String(input).includes('/tenants/')) return response({ code: 'MEMBERSHIP_ALREADY_EXISTS', detail: 'Membership already exists' }, 409)
      return response({ data: { id: 'ums-member-name-edit', name: 'Updated Name', email: 'unchanged@example.com' } })
    }))

    await expect(addUMSTenantMember('duplicate-membership-token', 'unchanged@example.com')).resolves.toBeUndefined()
    const updated = await updateUMSUserName('profile-edit-token', 'ums-member-name-edit', 'Updated Name')
    expect(updated.name).toBe('Updated Name')
    expect(requests[0]).toMatchObject({ method: 'POST', body: JSON.stringify({ identifier: 'unchanged@example.com', roleName: 'USER' }) })
    expect(requests[1]).toMatchObject({ method: 'PUT', url: expect.stringContaining('/users/ums-member-name-edit'), body: JSON.stringify({ name: 'Updated Name' }) })
  })

  it('resolves a principal only when requested and returns the backend ID', async () => {
    let requestBody = ''
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = typeof init?.body === 'string' ? init.body : ''
      return response({ data: { id: 'wms-principal-id', created: false } })
    }))

    await expect(resolveBackendPrincipal('token', { externalSubject: 'ums-user-id', displayName: 'Member', email: 'member@example.com' }))
      .resolves.toEqual({ id: 'wms-principal-id', created: false })
    expect(JSON.parse(requestBody)).toEqual({ externalSubject: 'ums-user-id', displayName: 'Member', email: 'member@example.com' })
  })

  it('PATCHes by internal principal ID, not UPS profile or UMS identity ID', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { urls.push(String(input)); return response({}) }))
    await patchBackendPrincipal('token', 'wms-principal-id', { status: 'SUSPENDED' })
    expect(urls[0]).toContain('/api/v1/principals/wms-principal-id')
    expect(urls[0]).not.toContain('ums-user-id')
    expect(urls[0]).not.toContain('ups-profile-id')
  })
})
