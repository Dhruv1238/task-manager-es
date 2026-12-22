import { describe, expect, it } from 'vitest'
import { canCreateProjectAction, hasBackendCapability, hasBackendItemPermission, hasBackendModuleAccess } from './backendPermissions'

describe('backend effective access', () => {
  it('shows project creation from space_create capability even when allowed is null', () => {
    const access = { permissions: [{
      key: 'portal:work:space_create', capability: true, held: true,
      scopes: ['TENANT'], reason: null, allowed: null,
    }] }
    expect(canCreateProjectAction(true, access, false)).toBe(true)
    expect(hasBackendModuleAccess(access, 'projects', 'create')).toBe(true)
  })

  it('hides project creation when space_create is false or absent', () => {
    expect(canCreateProjectAction(true, {
      permissions: [{ key: 'portal:work:space_create', capability: false, held: true, allowed: null }],
    }, true)).toBe(false)
    expect(canCreateProjectAction(true, { permissions: [] }, true)).toBe(false)
    expect(canCreateProjectAction(true, null, true)).toBe(false)
  })

  it('keeps Firebase project creation role checks in Firebase mode only', () => {
    const access = { permissions: [{ key: 'portal:work:space_create', capability: false }] }
    expect(canCreateProjectAction(false, access, true)).toBe(true)
    expect(canCreateProjectAction(false, access, false)).toBe(false)
    expect(canCreateProjectAction(true, access, true)).toBe(false)
  })

  it('separates project-workflow read from workflow management', () => {
    const reader = { permissions: [{ key: 'portal:work:space_view', capability: true }] }
    expect(hasBackendModuleAccess(reader, 'workflows', 'view')).toBe(true)
    expect(hasBackendModuleAccess(reader, 'workflows', 'create')).toBe(false)
    expect(hasBackendModuleAccess(reader, 'workflows', 'update')).toBe(false)

    const manager = { permissions: [{ key: 'portal:work:workflow_manage', capability: true }] }
    expect(hasBackendModuleAccess(manager, 'workflows', 'view')).toBe(false)
    expect(hasBackendModuleAccess(manager, 'workflows', 'create')).toBe(true)
    expect(hasBackendModuleAccess(manager, 'workflows', 'update')).toBe(true)
  })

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
