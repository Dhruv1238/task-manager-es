import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackendHttpError, buildBackendProfileUpdate, extractBackendProfiles, getAuthenticatedDisplayName, getBackendProfileName, getMyBackendProfile, mapBackendProfile, resolveAuthenticatedIdentity, updateBackendProfile } from './backendApi'

afterEach(() => vi.unstubAllGlobals())

describe('UPS profile response mapping', () => {
  it('extracts content and uses user identity ids for active USER and EVENT_ADMIN profiles', () => {
    const profiles = extractBackendProfiles({
      content: [
        {
          id: 'profile-id', userId: 'user-identity-id', eventId: 'event-id',
          cohort: 'USER', status: 'ACTIVE',
          attributes: { firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com' },
        },
        {
          id: 'another-profile-id', userId: 'another-user-identity-id', eventId: 'event-id',
          cohort: 'EVENT_ADMIN', status: 'ACTIVE',
          attributes: { name: 'Event Admin', email: 'admin@example.com' },
        },
      ],
      page: 0, size: 20, totalElements: 2, totalPages: 1, last: true,
    })

    expect(profiles).toHaveLength(2)
    expect(profiles[0]).toMatchObject({
      id: 'profile-id', uid: 'user-identity-id', displayName: 'Jane Doe',
      email: 'jane@example.com', status: 'active', cohort: 'USER',
    })
    expect(profiles[1]).toMatchObject({
      id: 'another-profile-id', uid: 'another-user-identity-id', displayName: 'Event Admin',
      email: 'admin@example.com', status: 'active', cohort: 'EVENT_ADMIN',
    })
  })

  it('supports fullName and email fallbacks and excludes records without a user identity id', () => {
    expect(mapBackendProfile({ userId: 'full-name-user', attributes: { fullName: 'Full Name', email: 'full@example.com' } }))
      .toMatchObject({ uid: 'full-name-user', displayName: 'Full Name', email: 'full@example.com' })
    expect(mapBackendProfile({ userId: 'email-user', attributes: { email: 'email@example.com' } }))
      .toMatchObject({ uid: 'email-user', displayName: 'email@example.com' })
    expect(mapBackendProfile({ id: 'profile-only-id', attributes: { name: 'No identity' } })).toBeNull()
  })

  it('resolves actual names without using email as a name', () => {
    expect(getBackendProfileName({ attributes: { name: 'Name First', fullName: 'Full Name' } })).toBe('Name First')
    expect(getBackendProfileName({ attributes: { fullName: 'Full Name' } })).toBe('Full Name')
    expect(getBackendProfileName({ attributes: { firstName: 'First', lastName: 'Last' } })).toBe('First Last')
    expect(getBackendProfileName({ attributes: { email: 'person@example.com' } })).toBe('')
  })

  it('uses authenticated names when present and falls back to email instead of a login handle', () => {
    expect(getAuthenticatedDisplayName({ displayName: 'Irfan Ahmad' }, 'irfan@example.com')).toBe('Irfan Ahmad')
    expect(getAuthenticatedDisplayName({ displayName: 'irfan.ahmad.c1' }, 'irfan.ahmad.c1@example.com')).toBe('irfan.ahmad.c1@example.com')
    expect(getAuthenticatedDisplayName({ userId: '12345678-1234-1234-1234-123456789012', displayName: '12345678-1234-1234-1234-123456789012' }, 'irfan@example.com')).toBe('irfan@example.com')
    expect(getAuthenticatedDisplayName({}, 'irfan@example.com')).toBe('irfan@example.com')
  })

  it('resolves authenticated name and email from UMS without requesting an UPS event profile', async () => {
    const urls: string[] = []
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return new Response(JSON.stringify({ data: { id: 'ums-auth-user', name: 'Verified Admin Name', email: 'ums-admin@example.com', status: 'ACTIVE' } }), { status: 200 })
    }))

    await expect(resolveAuthenticatedIdentity('auth-identity-token', {
      userId: 'ums-auth-user', displayName: 'admin.login', email: 'wms-email@example.com',
    }, 'otp-email@example.com')).resolves.toEqual({
      userId: 'ums-auth-user', email: 'ums-admin@example.com', displayName: 'Verified Admin Name',
    })
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('/users/ums-auth-user')
    expect(urls.some((url) => url.includes('/api/v1/profiles/my'))).toBe(false)
  })

  it('falls back only for a missing UMS identity and propagates other identity API errors', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'USER_NOT_FOUND' }), { status: 404 })))
    await expect(resolveAuthenticatedIdentity('auth-identity-404-token', { userId: 'missing-user', displayName: 'Actual Name' }, 'fallback@example.com'))
      .resolves.toMatchObject({ userId: 'missing-user', email: 'fallback@example.com', displayName: 'Actual Name' })

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'UMS_UNAVAILABLE' }), { status: 503 })))
    await expect(resolveAuthenticatedIdentity('auth-identity-error-token', { userId: 'user-1' }))
      .rejects.toMatchObject({ name: 'BackendHttpError', status: 503 } satisfies Partial<BackendHttpError>)
  })

  it('preserves UPS profile cohort, status and existing attributes when editing fields', () => {
    const profile = mapBackendProfile({
      id: 'profile-actual-id', userId: 'user-id', cohort: 'EVENT_ADMIN', status: 'ACTIVE',
      attributes: { name: 'Old Name', firstName: 'Old', lastName: 'Name', email: 'old@example.com', locale: 'en', custom: { key: 'value' } },
    })!
    expect(buildBackendProfileUpdate(profile, { displayName: 'Updated Person', email: 'new@example.com' })).toEqual({
      cohort: 'EVENT_ADMIN', status: 'ACTIVE',
      attributes: { name: 'Updated Person', firstName: 'Updated', lastName: 'Person', email: 'new@example.com', locale: 'en', custom: { key: 'value' } },
    })
  })

  it('updates the UPS profile row using its profile ID and tenant header', async () => {
    let requestUrl = ''
    let requestBody: Record<string, unknown> = {}
    let tenantCode: string | null = null
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      tenantCode = new Headers(init?.headers).get('x_tenant_code')
      requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>
      return new Response(JSON.stringify({ data: { id: 'profile-row-id', userId: 'ums-user-id', cohort: 'USER', status: 'ACTIVE', attributes: requestBody.attributes } }), { status: 200 })
    }))
    const profile = mapBackendProfile({ id: 'profile-row-id', userId: 'ums-user-id', cohort: 'USER', status: 'ACTIVE', attributes: { firstName: 'Old', lastName: 'Name', email: 'old@example.com', registrationField: 'keep' } })!

    await updateBackendProfile('token', profile, { displayName: 'New Name', email: 'new@example.com' })

    expect(requestUrl).toContain('/api/v1/profiles/profile-row-id')
    expect(requestUrl).not.toContain('ums-user-id')
    expect(tenantCode).toBe('test-irfan')
    expect(requestBody).toMatchObject({ cohort: 'USER', status: 'ACTIVE', attributes: { firstName: 'New', lastName: 'Name', email: 'new@example.com', registrationField: 'keep' } })
  })

  it('treats profile-not-found as optional but preserves other UPS API errors', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, removeItem: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'PROFILE_NOT_FOUND' }), { status: 404 })))
    await expect(getMyBackendProfile('token')).resolves.toBeNull()

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'UPS_UNAVAILABLE' }), { status: 503 })))
    await expect(getMyBackendProfile('token')).rejects.toMatchObject({ name: 'BackendHttpError', status: 503 } satisfies Partial<BackendHttpError>)
  })
})
