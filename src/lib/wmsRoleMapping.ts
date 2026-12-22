import type { BackendCompanyRole, BackendPermission, BackendRoleLevel } from './backendApi'
import type { HierarchyLevel, ModuleGrant, ModuleOp, RoleDef } from '../types/v2'

export type WmsCrudPermissionMap = Record<string, Partial<Record<ModuleOp, string>>>

const permissionPrefix = 'portal:work:'

export function wmsPermissionKey(permission: string): string {
  return permission.startsWith(permissionPrefix) ? permission : `${permissionPrefix}${permission}`
}

/** Mirrors WMS's human-name-to-key convention, independently of local draft IDs. */
export function normalizeWmsCompanyRoleKey(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

/** Reject unsafe role-key/name collisions before the editor writes any role. */
export function validateWmsCompanyRoleDrafts(roles: RoleDef[], existing: BackendCompanyRole[]): string | null {
  const existingById = new Map(existing.map((role) => [role.id, role]))
  const seen = new Set<string>()
  for (const role of roles) {
    const persisted = role.backendRoleId ? existingById.get(role.backendRoleId) : undefined
    if (role.backendRoleId && !persisted) return `Saved WMS role for “${role.label}” is no longer available. Reload roles before saving.`
    const key = persisted?.key ?? (role.backendRoleId ? role.id : normalizeWmsCompanyRoleKey(role.label))
    if (!key) return `“${role.label}” does not produce a valid WMS role key.`
    if (key.length > 64) return `The WMS role key for “${role.label}” exceeds 64 characters.`
    if (seen.has(key)) return `More than one role resolves to WMS key “${key}”. Resolve the duplicate before saving.`
    seen.add(key)
    if (!persisted && existing.some((candidate) => candidate.key === key)) {
      return `WMS key “${key}” already exists. Reload and edit the saved role instead of adding a duplicate.`
    }
    if (!persisted && existing.some((candidate) => candidate.name.trim().toLowerCase() === role.label.trim().toLowerCase())) {
      return `A WMS company role named “${role.label}” already exists. Reload the role list before saving.`
    }
  }
  return null
}

export function findDuplicateBackendHierarchyKeys(levels: Array<{ roles: string[] }>): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const level of levels) {
    for (const key of level.roles) {
      if (seen.has(key)) duplicates.add(key)
      seen.add(key)
    }
  }
  return [...duplicates]
}

export function supportedWmsPermissionKeys(permissionMap: WmsCrudPermissionMap, catalog: BackendPermission[]): Set<string> {
  const catalogKeys = new Set(catalog.map((permission) => permission.key))
  return new Set(Object.values(permissionMap).flatMap((operations) =>
    Object.values(operations).flatMap((permission) => {
      if (!permission) return []
      const fullKey = wmsPermissionKey(permission)
      return catalogKeys.has(fullKey) || catalogKeys.has(permission) ? [fullKey] : []
    }),
  ))
}

export function supportedWmsPermissionMap(permissionMap: WmsCrudPermissionMap, catalog: BackendPermission[]): WmsCrudPermissionMap {
  const catalogKeys = new Set(catalog.map((permission) => permission.key))
  return Object.fromEntries(Object.entries(permissionMap).map(([module, operations]) => [module,
    Object.fromEntries(Object.entries(operations).filter(([, permission]) => {
      if (!permission) return false
      return catalogKeys.has(wmsPermissionKey(permission)) || catalogKeys.has(permission)
    })),
  ]))
}

export function findUnresolvedWmsHierarchyEntries(levels: BackendRoleLevel[], roles: BackendCompanyRole[]): Array<{ levelName: string; roleKey: string }> {
  const keys = new Set(roles.flatMap((role) => role.key ? [role.key] : []))
  return levels.flatMap((level) => level.roles
    .filter((key) => !keys.has(key))
    .map((roleKey) => ({ levelName: level.name, roleKey })))
}

export function mapWmsCompanyRoles(
  roles: BackendCompanyRole[],
  levels: BackendRoleLevel[],
  permissionMap: WmsCrudPermissionMap,
  catalog: BackendPermission[],
): RoleDef[] {
  const catalogKeys = new Set(catalog.map((permission) => permission.key))
  return roles.map((role, index) => {
    const roleLevel = levels.find((level) => role.key !== undefined && level.roles.includes(role.key))
    const held = new Set(role.permissions ?? [])
    const moduleGrants: Record<string, ModuleGrant> = {}
    for (const [module, operations] of Object.entries(permissionMap)) {
      const grant = {} as ModuleGrant
      for (const op of ['view', 'create', 'update', 'delete'] as const) {
        const permission = operations[op]
        const fullKey = permission ? wmsPermissionKey(permission) : ''
        const supported = Boolean(permission && (catalogKeys.has(fullKey) || catalogKeys.has(permission)))
        grant[op] = supported && Boolean(role.allPermissions || held.has(fullKey) || held.has(permission!))
      }
      moduleGrants[module] = grant
    }
    return {
      id: role.key ?? role.id,
      backendRoleId: role.id,
      label: role.name,
      description: role.description ?? '',
      // Zero is an internal unranked sentinel; it is never serialized to WMS.
      level: roleLevel ? roleLevel.level ?? levels.indexOf(roleLevel) + 1 : 0,
      order: index,
      moduleGrants,
    }
  })
}

export function serializeWmsHierarchyDraft(levels: HierarchyLevel[], roles: RoleDef[]): string {
  const assignments: Array<[string, number]> = roles.filter((role) => role.level > 0).map((role) => [role.id, role.level])
  return JSON.stringify({
    levels: [...levels].sort((a, b) => a.level - b.level).map((level) => ({ level: level.level, label: level.label })),
    assignments: assignments.sort(([a], [b]) => a.localeCompare(b)),
  })
}

export function wmsHierarchySaveDecision(initial: string | null, current: string, unresolvedCount: number): { save: boolean; blocked: boolean } {
  if (initial === current) return { save: false, blocked: false }
  if (unresolvedCount > 0) return { save: false, blocked: true }
  return { save: true, blocked: false }
}

export function buildWmsRolePermissionList(
  role: RoleDef,
  currentPermissions: string[],
  permissionMap: WmsCrudPermissionMap,
  catalog: BackendPermission[],
): string[] {
  const catalogKeys = new Set(catalog.map((permission) => permission.key))
  const represented = supportedWmsPermissionKeys(permissionMap, catalog)
  const permissions = new Set<string>()
  for (const [module, operations] of Object.entries(permissionMap)) {
    for (const op of ['view', 'create', 'update', 'delete'] as const) {
      if (!role.moduleGrants?.[module]?.[op]) continue
      const permission = operations[op]
      if (!permission) continue
      const fullKey = wmsPermissionKey(permission)
      if (catalogKeys.has(fullKey)) permissions.add(fullKey)
      else if (catalogKeys.has(permission)) permissions.add(permission)
    }
  }
  for (const permission of currentPermissions) {
    if (!represented.has(wmsPermissionKey(permission))) permissions.add(permission)
  }
  return [...permissions]
}

export function wmsRolePermissionsChanged(current: string[], next: string[], permissionMap: WmsCrudPermissionMap, catalog: BackendPermission[]): boolean {
  const represented = supportedWmsPermissionKeys(permissionMap, catalog)
  const normalize = (keys: string[]) => [...new Set(keys.map(wmsPermissionKey).filter((key) => represented.has(key)))].sort()
  return JSON.stringify(normalize(current)) !== JSON.stringify(normalize(next))
}

export function serializeBackendHierarchy(levels: HierarchyLevel[], roles: RoleDef[], roleKeys: Map<string, string>): Array<{ name: string; roles: string[] }> {
  return [...levels].sort((a, b) => a.level - b.level).flatMap((level) => {
    const keys = roles.filter((role) => role.level === level.level).map((role) => roleKeys.get(role.id))
    if (keys.some((key) => !key)) throw new Error('A ranked role has not been saved to WMS yet. Save role definitions before ranking it.')
    const resolvedKeys = keys.filter((key): key is string => Boolean(key))
    return resolvedKeys.length ? [{ name: level.label, roles: resolvedKeys }] : []
  })
}

export function shouldInheritRolePermissions(backendMode: boolean, roleLevel: number, otherLevel: number, otherHasPermission: boolean): boolean {
  return !backendMode && roleLevel > 0 && otherLevel > roleLevel && otherHasPermission
}

export function updateRolePermissionGrant(role: RoleDef, moduleId: string, op: ModuleOp, next: boolean, permissionMap?: WmsCrudPermissionMap): RoleDef {
  const selectedPermission = permissionMap?.[moduleId]?.[op]
  const moduleGrants = { ...role.moduleGrants }
  if (!selectedPermission || !permissionMap) {
    const current = moduleGrants[moduleId] ?? { view: false, create: false, update: false, delete: false }
    moduleGrants[moduleId] = { ...current, [op]: next }
    return { ...role, moduleGrants }
  }
  for (const [mappedModule, operations] of Object.entries(permissionMap)) {
    for (const [mappedOp, permission] of Object.entries(operations)) {
      if (permission === selectedPermission) {
        const current = moduleGrants[mappedModule] ?? { view: false, create: false, update: false, delete: false }
        moduleGrants[mappedModule] = { ...current, [mappedOp]: next }
      }
    }
  }
  return { ...role, moduleGrants }
}
