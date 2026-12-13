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
  const key = permission.startsWith('portal:work:') ? permission : `portal:work:${permission}`
  const source = isRecord(access) ? access : {}
  const rows = source.permissions ?? source.capabilities ?? source.items ?? source.access ?? []
  if (Array.isArray(rows)) {
    const entry = rows.find((row: unknown) => readBackendKey(row) === key || readBackendKey(row) === permission)
    // Item-scoped answers include `allowed`, which folds capability, grant,
    // and resource reach. The no-item endpoint intentionally omits `allowed`
    // and reports `capability`, `held`, and `scopes` instead. A tenant-scoped
    // grant is sufficient for tenant-wide controls such as team management;
    // narrower scopes must not open global controls.
    const record = isRecord(entry) ? entry : {}
    return entry === true || record.allowed === true || (
      record.capability === true &&
      record.held === true &&
      Array.isArray(record.scopes) &&
      record.scopes.some((scope: unknown) => typeof scope === 'string' && scope.toUpperCase() === 'TENANT')
    )
  }
  if (isRecord(rows)) {
    const scoped = rows[key]
    return scoped === true || rows[permission] === true || (isRecord(scoped) && scoped.allowed === true)
  }
  return false
}

const MODULE_RIGHTS: Record<string, Partial<Record<'view' | 'create' | 'update' | 'delete', string>>> = {
  projects: { view: 'space_view', create: 'space_create', update: 'space_manage' },
  tasks: { view: 'item_view', create: 'item_create', update: 'item_update', delete: 'item_delete' },
  teams: { view: 'space_view', create: 'role_assign', update: 'role_assign' },
  workflows: { view: 'space_view', create: 'workflow_manage', update: 'workflow_manage' },
  settings: { view: 'tenant_configure', update: 'tenant_configure' },
  // The Members surface includes company-role assignment; WMS documents
  // role_assign for granting a company role to a person. Do not derive this
  // access from a UMS global role.
  members: { view: 'role_assign' },
  roles: { view: 'role_define', create: 'role_define', update: 'role_define', delete: 'role_define' },
}

/** Maps only app actions with a documented WMS capability. Unknown actions deny. */
export function hasBackendModuleAccess(access: unknown, moduleId: string, op: 'view' | 'create' | 'update' | 'delete'): boolean {
  const right = MODULE_RIGHTS[moduleId]?.[op]
  return Boolean(right && hasBackendCapability(access, right))
}
