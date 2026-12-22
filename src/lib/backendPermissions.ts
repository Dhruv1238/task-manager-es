import { canPerform as evaluatorCanPerform } from './workflowEvaluator'
import type { OrgStructure, Project, Team, User } from '../types/models'
import type { Workflow } from '../types/workflow'

/** Reads a WMS effective-access snapshot without coupling screens to its envelope. */
type BackendRecord = Record<string, unknown>

function isRecord(value: unknown): value is BackendRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readBackendKey(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  const key = value.key ?? value.permission ?? value.name
  return typeof key === 'string' ? key : undefined
}

export function hasBackendCapability(access: unknown, permission: string): boolean {
  const key = permission.startsWith('portal:work:') || permission.startsWith('app:') ? permission : `portal:work:${permission}`
  const keys = permission === 'report_view' ? [key, 'app:app_work:report_view'] : [key]
  const source = isRecord(access) ? access : {}
  const rows = source.permissions ?? source.capabilities ?? source.items ?? source.access ?? []
  if (Array.isArray(rows)) {
    const entry = rows.find((row: unknown) => keys.includes(readBackendKey(row) ?? '') || readBackendKey(row) === permission)
    // Global UI visibility follows the WMS capability signal. The backend
    // still authorizes every operation and can deny it for a specific resource.
    const record = isRecord(entry) ? entry : {}
    return entry === true || record.capability === true
  }
  if (isRecord(rows)) {
    return keys.some((candidate) => {
      const scoped = rows[candidate]
      return scoped === true || (isRecord(scoped) && scoped.capability === true)
    }) || rows[permission] === true
  }
  return false
}

/** Resource-specific WMS access is authoritative only when `allowed` is true. */
export function hasBackendItemPermission(access: unknown, permission: string): boolean {
  const key = permission.startsWith('portal:work:') ? permission : `portal:work:${permission}`
  const source = isRecord(access) ? access : {}
  const rows = source.permissions ?? source.capabilities ?? source.items ?? source.access ?? []
  if (Array.isArray(rows)) {
    const entry = rows.find((row: unknown) => readBackendKey(row) === key || readBackendKey(row) === permission)
    return isRecord(entry) && entry.allowed === true
  }
  if (isRecord(rows)) {
    const scoped = rows[key] ?? rows[permission]
    return isRecord(scoped) && scoped.allowed === true
  }
  return false
}

export const BACKEND_MODULE_RIGHTS: Record<string, Partial<Record<'view' | 'create' | 'update' | 'delete', string>>> = {
  projects: { view: 'space_view', create: 'space_create', update: 'space_manage' },
  tasks: { view: 'item_view', create: 'item_create', update: 'item_update', delete: 'item_delete' },
  teams: { view: 'team_view', create: 'role_assign', update: 'role_assign' },
  // The role editor maps this read control to team_view; the administrative
  // member directory route has a separate role_assign guard.
  members: { view: 'team_view' },
  workflows: { view: 'space_view', create: 'workflow_manage', update: 'workflow_manage' },
  settings: { view: 'tenant_configure', update: 'tenant_configure' },
  // WMS role listing is readable with space_view; role management uses role_define.
  roles: { view: 'space_view', create: 'role_define', update: 'role_define', delete: 'role_define' },
}

/** Maps only app actions with a documented WMS capability. Unknown actions deny. */
export function hasBackendModuleAccess(access: unknown, moduleId: string, op: 'view' | 'create' | 'update' | 'delete'): boolean {
  const right = BACKEND_MODULE_RIGHTS[moduleId]?.[op]
  const granted = Boolean(right && hasBackendCapability(access, right))
  return moduleId === 'teams' && op === 'view'
    ? granted || hasBackendCapability(access, 'role_assign')
    : granted
}

/** Backend sessions must use WMS capability only; Firebase role grants apply only in Firebase mode. */
export function canCreateProjectAction(backendMode: boolean, access: unknown, firebaseAllowed: boolean): boolean {
  return backendMode ? hasBackendModuleAccess(access, 'projects', 'create') : firebaseAllowed
}

/** Maps documented WMS company role keys to workflow global-role actors. */
export function wmsWorkflowActorGlobalRole(roleKeys: readonly string[]): 'super_admin' | 'admin' | 'user' {
  if (roleKeys.includes('super_admin')) return 'super_admin'
  if (roleKeys.includes('admin')) return 'admin'
  return 'user'
}

/** Evaluates a WMS-backed project action using the same project/workflow supplied by its caller. */
export function canPerformWmsWorkflowAction(
  project: Project,
  workflow: Workflow,
  user: User,
  teams: Team[],
  org: OrgStructure,
  actionId: string,
  roleKeys: readonly string[],
): boolean {
  return evaluatorCanPerform(project, workflow, user, teams, org, actionId, {
    roles: [],
    effective: null,
    companyRoleKeys: new Set(roleKeys),
  })
}
