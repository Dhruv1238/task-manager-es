import { describe, expect, it } from 'vitest'
import { hasBackendCapability, hasBackendItemPermission, hasBackendModuleAccess } from './backendPermissions'

describe('backend effective access', () => {
  it('uses capability for general visibility regardless of held or allowed', () => {
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: false, allowed: false }] }, 'space_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: true, held: false, allowed: null }] }, 'space_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:space_view', capability: false, held: true, allowed: true }] }, 'space_view')).toBe(false)
  })

  it('allows global controls from capability without requiring a grant or scope', () => {
    const access = { permissions: [{
      key: 'portal:work:role_assign', capability: true, held: true,
      scopes: [], allowed: null,
    }] }
    expect(hasBackendCapability(access, 'role_assign')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'teams', 'update')).toBe(true)
  })

  it('does not treat held alone as capability', () => {
    expect(hasBackendCapability({ permissions: [{
      key: 'portal:work:role_assign', capability: false, held: true, scopes: ['TENANT'],
    }] }, 'role_assign')).toBe(false)
  })

  it('separates read-only team/member visibility from team management permissions', () => {
    const readOnly = { permissions: [{ key: 'portal:work:team_view', capability: true }] }
    expect(hasBackendModuleAccess(readOnly, 'teams', 'view')).toBe(true)
    expect(hasBackendModuleAccess(readOnly, 'members', 'view')).toBe(true)
    expect(hasBackendModuleAccess(readOnly, 'teams', 'create')).toBe(false)
    expect(hasBackendModuleAccess(readOnly, 'teams', 'update')).toBe(false)
    expect(hasBackendCapability(readOnly, 'role_assign')).toBe(false)

    const manager = { permissions: [{ key: 'portal:work:role_assign', capability: true }] }
    expect(hasBackendModuleAccess(manager, 'teams', 'view')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'teams', 'create')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'teams', 'update')).toBe(true)
    expect(hasBackendCapability(manager, 'role_assign')).toBe(true)
  })

  it('requires item-level allowed for task-specific permissions', () => {
    const access = { permissions: [
      { key: 'portal:work:item_update', capability: true, held: false, allowed: false },
      { key: 'portal:work:item_transition', capability: true, allowed: true },
    ] }
    expect(hasBackendCapability(access, 'item_update')).toBe(true)
    expect(hasBackendItemPermission(access, 'item_update')).toBe(false)
    expect(hasBackendItemPermission(access, 'item_transition')).toBe(true)
  })

  it('maps only documented module actions and denies unknown operations', () => {
    const access = { permissions: [{ key: 'portal:work:item_create', capability: true, allowed: null }] }
    expect(hasBackendModuleAccess(access, 'tasks', 'create')).toBe(true)
    expect(hasBackendModuleAccess(access, 'reports', 'view')).toBe(false)
    expect(hasBackendModuleAccess(access, 'projects', 'delete')).toBe(false)
  })

  it('accepts either documented WMS report capability for report visibility', () => {
    expect(hasBackendCapability({ permissions: [{ key: 'portal:work:report_view', capability: true }] }, 'report_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'app:app_work:report_view', capability: true }] }, 'report_view')).toBe(true)
    expect(hasBackendCapability({ permissions: [{ key: 'app:app_work:report_view', capability: false }] }, 'report_view')).toBe(false)
  })
})
