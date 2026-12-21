import { describe, expect, it } from 'vitest'
import { buildBackendRosterCsv } from './backendRosterCsv'

describe('WMS roster CSV', () => {
  it('exports resolved names and unresolved identities without exposing an empty name', () => {
    expect(buildBackendRosterCsv([
      { uid: 'ums-1', displayName: 'A "User"', email: 'a@example.com' },
      { uid: 'ums-2', displayName: 'Unknown user', email: '' },
    ])).toContain('"Unknown user","","ums-2"')
    expect(buildBackendRosterCsv([{ uid: 'ums-1', displayName: 'A "User"', email: 'a@example.com' }])).toContain('"A ""User""","a@example.com","ums-1"')
  })
})
