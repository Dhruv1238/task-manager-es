import { describe, expect, it } from 'vitest'
import { extractBackendProfiles, getBackendProfileName, mapBackendProfile } from './backendApi'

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
})
