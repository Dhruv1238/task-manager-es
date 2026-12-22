  import { describe, expect, it } from 'vitest'
import type { BackendCompanyRole, BackendPermission, BackendRoleLevel } from './backendApi'
import { BACKEND_MODULE_RIGHTS } from './backendPermissions'
import {
  buildWmsRolePermissionList,
  findDuplicateBackendHierarchyKeys,
  findUnresolvedWmsHierarchyEntries,
  mapWmsCompanyRoles,
  normalizeWmsCompanyRoleKey,
  shouldInheritRolePermissions,
  supportedWmsPermissionMap,
  serializeWmsHierarchyDraft,
  validateWmsCompanyRoleDrafts,
  updateRolePermissionGrant,
  wmsHierarchySaveDecision,
  wmsRolePermissionsChanged,
} from './wmsRoleMapping'

const roles: BackendCompanyRole[] = [
  { id: 'id-member', key: 'member', name: 'Member', everyone: true, allPermissions: false, version: 1, permissions: ['portal:work:comment_create', 'portal:work:item_view', 'portal:work:space_view'] },
  { id: 'id-test-member', key: 'test_member', name: 'Test Member', version: 1, permissions: ['portal:work:item_view'] },
  { id: 'id-new-role', key: 'new_role', name: 'specilist', version: 1, permissions: [] },
  { id: 'id-super-admin', key: 'super_admin', name: 'Super Admin', allPermissions: true, version: 1, permissions: [] },
  { id: 'id-work-member', key: 'work_member', name: 'Work Member', version: 1, permissions: ['portal:work:comment_create', 'portal:work:item_transition', 'portal:work:item_view', 'portal:work:space_view', 'portal:work:timelog_write'] },
]

const levels: BackendRoleLevel[] = [{ level: 1, name: 'CXO', roles: ['test_member', 'specilist'] }]
const permissions: BackendPermission[] = [...new Set(Object.values(BACKEND_MODULE_RIGHTS).flatMap((entry) => Object.values(entry).filter((value): value is string => Boolean(value))))]
  .map((key) => ({ key: `portal:work:${key}` }))
const supportedMap = supportedWmsPermissionMap(BACKEND_MODULE_RIGHTS, permissions)

describe('WMS roles in Roles & access', () => {
  it('keeps a new-role draft distinct from the persisted new_role company role', () => {
    const persisted = roles.find((role) => role.key === 'new_role')!
    const mapped = mapWmsCompanyRoles([persisted], [], BACKEND_MODULE_RIGHTS, permissions)[0]
    const draft = { id: 'new-role', label: 'Admin', level: 1, order: 1, moduleGrants: {} }

    expect(mapped.backendRoleId).toBe(persisted.id)
    expect(draft.id).not.toBe(mapped.id)
    expect(normalizeWmsCompanyRoleKey(draft.label)).toBe('admin')
    expect(validateWmsCompanyRoleDrafts([mapped, draft], [persisted])).toBeNull()
    expect(normalizeWmsCompanyRoleKey('New Role')).toBe('new_role')
    expect(validateWmsCompanyRoleDrafts([
      mapped,
      { ...draft, label: 'New Role' },
    ], [persisted])).toContain('new_role')
  })

  it('derives Admin key and rejects duplicate hierarchy keys before save', () => {
    expect(normalizeWmsCompanyRoleKey('Admin')).toBe('admin')
    expect(findDuplicateBackendHierarchyKeys([
      { roles: ['test_member', 'new_role'] },
      { roles: ['new_role'] },
    ])).toEqual(['new_role'])
  })

  it('uses exact role keys, keeps unranked roles unranked, and reports unresolved hierarchy entries', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const byKey = new Map(mapped.map((role) => [role.id, role]))

    expect(byKey.get('member')?.level).toBe(0)
    expect(byKey.get('test_member')?.level).toBe(1)
    expect(byKey.get('new_role')?.level).toBe(0)
    expect(mapped).toHaveLength(5)
    expect(findUnresolvedWmsHierarchyEntries(levels, roles)).toEqual([{ levelName: 'CXO', roleKey: 'specilist' }])
  })

  it('maps direct WMS permissions only and does not infer permission inheritance in REST mode', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const member = mapped.find((role) => role.id === 'member')!
    const specialist = mapped.find((role) => role.id === 'new_role')!
    const superAdmin = mapped.find((role) => role.id === 'super_admin')!
    const workMember = mapped.find((role) => role.id === 'work_member')!

    expect(member.moduleGrants.projects.view).toBe(true)
    expect(member.moduleGrants.tasks.view).toBe(true)
    expect(member.moduleGrants.tasks.create).toBe(false)
    expect(specialist.moduleGrants.tasks.view).toBe(false)
    expect(superAdmin.moduleGrants.tasks.delete).toBe(true)
    expect(superAdmin.moduleGrants.reports).toBeUndefined()
    expect(workMember.moduleGrants.tasks.view).toBe(true)
    expect(shouldInheritRolePermissions(true, 1, 4, true)).toBe(false)
    expect(shouldInheritRolePermissions(false, 1, 4, true)).toBe(true)
  })

  it('uses documented WMS keys and leaves unsupported CRUD operations unavailable', () => {
    expect(BACKEND_MODULE_RIGHTS.roles).toMatchObject({ view: 'space_view', create: 'role_define', update: 'role_define', delete: 'role_define' })
    expect(BACKEND_MODULE_RIGHTS.workflows?.view).toBe('space_view')
    expect(BACKEND_MODULE_RIGHTS.projects?.delete).toBeUndefined()
    expect(BACKEND_MODULE_RIGHTS.teams?.delete).toBeUndefined()
    expect(supportedMap.reports).toBeUndefined()
    expect(supportedMap.credentials).toBeUndefined()
    expect(supportedMap.projects?.delete).toBeUndefined()
  })

  it('keeps unmapped WMS permissions and does not report an unchanged mapped set as edited', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const workMember = mapped.find((role) => role.id === 'work_member')!
    const current = roles.find((role) => role.key === 'work_member')!.permissions
    const unchanged = buildWmsRolePermissionList(workMember, current, BACKEND_MODULE_RIGHTS, permissions)
    expect(unchanged).toEqual(expect.arrayContaining(['portal:work:comment_create', 'portal:work:item_transition', 'portal:work:timelog_write']))
    expect(wmsRolePermissionsChanged(current, unchanged, BACKEND_MODULE_RIGHTS, permissions)).toBe(false)

    const edited = { ...workMember, moduleGrants: {
      ...workMember.moduleGrants,
      tasks: { ...workMember.moduleGrants.tasks, view: false },
      workflows: { ...workMember.moduleGrants.workflows, view: false },
    } }
    const editedPermissions = buildWmsRolePermissionList(edited, current, BACKEND_MODULE_RIGHTS, permissions)
    expect(editedPermissions).toEqual(expect.arrayContaining(['portal:work:comment_create', 'portal:work:item_transition', 'portal:work:timelog_write']))
    expect(editedPermissions).not.toContain('portal:work:item_view')
    expect(wmsRolePermissionsChanged(current, editedPermissions, BACKEND_MODULE_RIGHTS, permissions)).toBe(true)
  })

  it('preserves role_assign and unrelated permissions when the shared read grant changes', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const member = mapped.find((role) => role.id === 'member')!
    const roleWithWrite = {
      ...member,
      moduleGrants: {
        ...member.moduleGrants,
        teams: { view: true, create: true, update: true, delete: false },
        members: { view: true, create: false, update: false, delete: false },
      },
    }
    const current = ['portal:work:team_view', 'portal:work:role_assign', 'portal:work:comment_create']
    const changed = updateRolePermissionGrant(roleWithWrite, 'members', 'view', false, supportedMap)
    const next = buildWmsRolePermissionList(changed, current, BACKEND_MODULE_RIGHTS, permissions)

    expect(changed.moduleGrants.teams.view).toBe(false)
    expect(changed.moduleGrants.members.view).toBe(false)
    expect(changed.moduleGrants.teams.create).toBe(true)
    expect(changed.moduleGrants.teams.update).toBe(true)
    expect(next).toContain('portal:work:role_assign')
    expect(next).toContain('portal:work:comment_create')
    expect(next).not.toContain('portal:work:team_view')
  })

  it('keeps duplicate controls synchronized for shared WMS permission keys', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const member = mapped.find((role) => role.id === 'member')!
    const readChanged = updateRolePermissionGrant(member, 'teams', 'view', true, supportedMap)
    expect(readChanged.moduleGrants.teams).toMatchObject({ view: true, create: false, update: false })
    expect(readChanged.moduleGrants.members.view).toBe(true)

    const writeChanged = updateRolePermissionGrant(readChanged, 'teams', 'create', true, supportedMap)
    expect(writeChanged.moduleGrants.teams).toMatchObject({ view: true, create: true, update: true })
    expect(writeChanged.moduleGrants.members.view).toBe(true)
  })

  it('skips unchanged hierarchy writes and blocks edits that would drop unresolved entries', () => {
    const mapped = mapWmsCompanyRoles(roles, levels, BACKEND_MODULE_RIGHTS, permissions)
    const uiLevels = [{ level: 1, label: 'CXO' }]
    const unchangedDraft = serializeWmsHierarchyDraft(uiLevels, mapped)
    expect(wmsHierarchySaveDecision(unchangedDraft, unchangedDraft, 1)).toEqual({ save: false, blocked: false })

    const changedRoles = mapped.map((role) => role.id === 'test_member' ? { ...role, level: 2 } : role)
    const changedDraft = serializeWmsHierarchyDraft([...uiLevels, { level: 2, label: 'Level 2' }], changedRoles)
    expect(wmsHierarchySaveDecision(unchangedDraft, changedDraft, 1)).toEqual({ save: false, blocked: true })
    expect(wmsHierarchySaveDecision(unchangedDraft, changedDraft, 0)).toEqual({ save: true, blocked: false })
  })
})
