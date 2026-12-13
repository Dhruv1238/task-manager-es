import { describe, expect, it } from 'vitest'
import { hasBackendCapability, hasBackendModuleAccess } from './backendPermissions'

describe('backend effective access', () => {
  it('uses the final allowed decision instead of the capability gate alone', () => {
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: false, allowed: false }] }, 'space_view')).toBe(false)
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: true, allowed: true }] }, 'space_view')).toBe(true)
  })

  it('allows tenant-wide controls from a held tenant-scoped capability', () => {
    const access = { permissions: [{
      key: 'portal:work:role_assign', capability: true, held: true,
      scopes: ['TENANT'], allowed: null,
    }] }
    expect(hasBackendCapability(access, 'role_assign')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'update')).toBe(true)
  })

  it('does not treat a narrow grant or missing token capability as tenant-wide access', () => {
    expect(hasBackendCapability({ permissions: [{
      key: 'portal:work:role_assign', capability: true, held: true, scopes: ['GROUP:abc'],
    }] }, 'role_assign')).toBe(false)
    expect(hasBackendCapability({ permissions: [{
      key: 'portal:work:role_assign', capability: false, held: true, scopes: ['TENANT'],
    }] }, 'role_assign')).toBe(false)
  })

  it('maps only documented module actions and denies unknown operations', () => {
    const access = { permissions: [{ key: 'portal:work:item_create', allowed: true }] }
    expect(hasBackendModuleAccess(access, 'tasks', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'reports', 'view')).toBe(false)
    expect(hasBackendModuleAccess(access, 'projects', 'delete')).toBe(false)
  })
})
