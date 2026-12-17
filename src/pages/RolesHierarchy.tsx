import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ShieldCheck, Save, Sparkles, ArrowRight, Users } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useOrgStructure, useAppConfigContext } from '../contexts/AppConfigContext'
import { useAllUsers } from '../hooks/useAllUsers'
import RoleHierarchyBuilder from '../components/authoring/RoleHierarchyBuilder'
import ModuleAccessGrid from '../components/authoring/ModuleAccessGrid'
import UserPicker from '../components/ui/UserPicker'
import {
  saveRoleHierarchy,
  starterHierarchy,
} from '../lib/permissions/roleHierarchyAuthoring'
import { setUserRoles } from '../lib/firestore'
import { createBackendCompanyRole, listBackendCompanyRoleHolders, listBackendCompanyRoles, listBackendPermissions, listBackendRoleLevels, patchBackendCompanyRole, retireBackendCompanyRole, setBackendCompanyRoleHolder, setBackendCompanyRolePermissions, setBackendRoleLevels } from '../lib/backendApi'
import type { BackendCompanyRole, BackendPermission, BackendRoleLevel } from '../lib/backendApi'
import type { HierarchyLevel, ModuleGrant, RoleDef } from '../types/v2'

const WMS_MODULE_RIGHTS: Record<string, Partial<Record<'view' | 'create' | 'update' | 'delete', string>>> = {
  projects: { view: 'space_view', create: 'space_create', update: 'space_manage' },
  tasks: { view: 'item_view', create: 'item_create', update: 'item_update', delete: 'item_delete' },
  teams: { view: 'space_view', create: 'role_assign', update: 'role_assign' },
  workflows: { view: 'space_view', create: 'workflow_manage', update: 'workflow_manage' },
  settings: { view: 'tenant_configure', update: 'tenant_configure' },
}
const WMS_MAPPED_RIGHTS = new Set(Object.values(WMS_MODULE_RIGHTS).flatMap((ops) => Object.values(ops).filter(Boolean).map((key) => `portal:work:${key}`)))

function companyRoleKey(role: RoleDef): string {
  return role.id.trim().toLowerCase().replace(/-/g, '_')
}

function matchingCompanyRole(companyRoles: BackendCompanyRole[], localRole: RoleDef) {
  const key = companyRoleKey(localRole)
  return companyRoles.find((role) => String(role.key ?? '').toLowerCase() === key)
}

// Phase 3: the "who and what they can touch" surface — N-level hierarchy +
// module × CRUD access. Additive: it writes roleHierarchy/hierarchyLevels onto
// the orgStructure doc and never touches setupCompleted / leadRoleName /
// teamRoles, so the sandbox Phase-B gate and seeded team_role actors are
// untouched (no-break minimum). Reachable at /admin/roles.
export default function RolesHierarchy() {
  const { user, profile } = useAuth()
  const org = useOrgStructure()
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const onboarding = search.get('onboarding') === '1'
  const { setOrgStructureOptimistic } = useAppConfigContext()
  const { users } = useAllUsers()
  const backendMode = Boolean(localStorage.getItem('es_access_token'))
  const [backendRoles, setBackendRoles] = useState<BackendCompanyRole[]>([])
  const [backendPermissions, setBackendPermissions] = useState<BackendPermission[]>([])
  const [backendHolders, setBackendHolders] = useState<Record<string, string[]>>({})
  const [backendLevels, setBackendLevels] = useState<BackendRoleLevel[]>([])

  // Membership is assigned against the PERSISTED roles (a stable id must exist on
  // a user's roleIds), independent of the in-progress hierarchy edit above.
  const savedRoles = useMemo(() => backendMode
    ? backendRoles.map((role, index) => ({ id: role.key ?? role.id, label: role.name, description: role.description ?? '', level: backendLevels.findIndex((level) => level.roles.some((name) => name.toLowerCase() === role.name.toLowerCase())) + 1 || index + 1, order: index, moduleGrants: {} })) as RoleDef[]
    : org.roleHierarchy ?? [], [backendMode, backendRoles, backendLevels, org.roleHierarchy])

  // Add/remove members for one role by rewriting each affected user's roleIds.
  // useAllUsers is a live snapshot, so the lists refresh on commit.
  async function saveRoleMembers(roleId: string, nextUids: string[]) {
    if (!user) return
    const token = localStorage.getItem('es_access_token')
    if (token) {
      const companyRole = backendRoles.find((role) => (role.key && role.key === roleId.replace(/-/g, '_')) || (role.key && role.key === roleId) || role.id === roleId)
      if (!companyRole?.id) { setError(`This role has not been saved to WMS yet. Save the role definitions before assigning members.`); return }
      const current = backendHolders[companyRole.id] ?? []
      const next = new Set(nextUids)
      try {
        await Promise.all([
          ...nextUids.filter((uid) => !current.includes(uid)).map((uid) => setBackendCompanyRoleHolder(token, companyRole.id, uid, true)),
          ...current.filter((uid) => !next.has(uid)).map((uid) => setBackendCompanyRoleHolder(token, companyRole.id, uid, false)),
        ])
        setBackendHolders((prev) => ({ ...prev, [companyRole.id]: nextUids }))
        setError(null)
      } catch (saveError) {
        setError(saveError instanceof Error ? saveError.message : 'Could not update role holders.')
      }
      return
    }
    const actorName = profile?.displayName ?? user.email ?? 'Admin'
    const current = users.filter((u) => (u.roleIds ?? []).includes(roleId)).map((u) => u.uid)
    const nextSet = new Set(nextUids)
    const curSet = new Set(current)
    const added = nextUids.filter((uid) => !curSet.has(uid))
    const removed = current.filter((uid) => !nextSet.has(uid))
    for (const uid of [...added, ...removed]) {
      const u = users.find((x) => x.uid === uid)
      if (!u) continue
      const from = u.roleIds ?? []
      const to = added.includes(uid) ? [...from, roleId] : from.filter((r) => r !== roleId)
      await setUserRoles({
        uid,
        roleIds: to,
        fromRoleIds: from,
        actorId: user.uid,
        actorName,
        targetName: u.displayName,
      })
    }
  }

  const seeded = useMemo(() => starterHierarchy(org), [org])
  const [levelDraft, setLevelDraft] = useState<HierarchyLevel[] | null>(null)
  const [roleDraft, setRoleDraft] = useState<RoleDef[] | null>(null)
  const levels = levelDraft ?? org.hierarchyLevels ?? seeded.levels
  const roles = roleDraft ?? org.roleHierarchy ?? seeded.roles
  const setLevels = useCallback<Dispatch<SetStateAction<HierarchyLevel[]>>>((update) => {
    setLevelDraft((current) => {
      const previous = current ?? org.hierarchyLevels ?? seeded.levels
      return typeof update === 'function' ? update(previous) : update
    })
  }, [org.hierarchyLevels, seeded.levels])
  const setRoles = useCallback<Dispatch<SetStateAction<RoleDef[]>>>((update) => {
    setRoleDraft((current) => {
      const previous = current ?? org.roleHierarchy ?? seeded.roles
      return typeof update === 'function' ? update(previous) : update
    })
  }, [org.roleHierarchy, seeded.roles])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const token = localStorage.getItem('es_access_token')
    if (!token) return
    let cancelled = false
    void Promise.all([listBackendCompanyRoles(token), listBackendPermissions(token), listBackendRoleLevels(token)])
      .then(async ([companyRoles, catalog, roleLevels]) => {
        const holderRows = await Promise.all(companyRoles.map(async (role) => [role.id, (await listBackendCompanyRoleHolders(token, role.id)).map((holder) => holder.userId)] as const))
        if (cancelled) return
        setBackendRoles(companyRoles)
        setBackendPermissions(catalog)
        setBackendHolders(Object.fromEntries(holderRows))
        setBackendLevels(roleLevels)
        const levelFor = (name: string, index: number) => roleLevels.findIndex((level) => level.roles.some((roleName) => roleName.toLowerCase() === name.toLowerCase())) + 1 || index + 1
        setRoles(companyRoles.map((role, index) => {
          const held = new Set(role.permissions ?? [])
          const moduleGrants: Record<string, ModuleGrant> = {}
          for (const [module, operations] of Object.entries(WMS_MODULE_RIGHTS)) {
            const allowed = (key?: string) => Boolean(role.allPermissions || (key && (held.has(`portal:work:${key}`) || held.has(key))))
            moduleGrants[module] = { view: allowed(operations.view), create: allowed(operations.create), update: allowed(operations.update), delete: allowed(operations.delete) }
          }
          return { id: role.key ?? role.id, label: role.name, description: role.description ?? '', level: levelFor(role.name, index), order: index, moduleGrants }
        }))
        if (roleLevels.length) setLevels(roleLevels.map((level, index) => ({ level: index + 1, label: level.name })))
      })
      .catch((loadError) => { if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load WMS roles.') })
    return () => { cancelled = true }
  }, [setLevels, setRoles])

  async function handleSave() {
    if (!user) return
    setSaving(true)
    setError(null)
    try {
      const token = localStorage.getItem('es_access_token')
      const unsupportedGrants: string[] = []
      if (token) {
        const catalogKeys = new Set(backendPermissions.map((permission) => permission.key))
        const rightsByRole = new Map<string, string[]>()
        for (const role of roles) {
          const rights = new Set<string>()
          const existingRole = matchingCompanyRole(backendRoles, role)
          if (existingRole?.allPermissions) {
            const allMapped = Object.entries(WMS_MODULE_RIGHTS).every(([module, operations]) =>
              Object.entries(operations).every(([op]) => role.moduleGrants?.[module]?.[op as keyof ModuleGrant] === true))
            if (!allMapped) throw new Error(`“${role.label}” grants every WMS permission. Its all-permissions flag cannot be narrowed through this UI.`)
            rightsByRole.set(role.id, existingRole.permissions ?? [])
            continue
          }
          for (const [module, grant] of Object.entries(role.moduleGrants ?? {})) {
            for (const op of ['view', 'create', 'update', 'delete'] as const) {
              if (!grant?.[op as keyof ModuleGrant]) continue
              const right = WMS_MODULE_RIGHTS[module]?.[op]
              if (!right) {
                unsupportedGrants.push(`${role.label}: ${module}.${op}`)
                continue
              }
              const key = `portal:work:${right}`
              if (!catalogKeys.has(key) && !catalogKeys.has(right)) {
                unsupportedGrants.push(`${role.label}: ${key} (not in WMS permission catalogue)`)
                continue
              }
              rights.add(catalogKeys.has(key) ? key : right)
            }
          }
          rightsByRole.set(role.id, [...rights])
        }

        // Read immediately before saving so a prior successful/ambiguous request is
        // discovered by its stable WMS key instead of being created a second time.
        const existing = await listBackendCompanyRoles(token)
        const rolesByKey = new Map<string, BackendCompanyRole>(existing.filter((role) => role.key).map((role) => [role.key!.toLowerCase(), role]))
        const failures: string[] = []
        for (const role of roles) {
          const key = companyRoleKey(role)
          let companyRole = rolesByKey.get(key)
          const permissions = [...new Set([
            ...(rightsByRole.get(role.id) ?? []),
            ...(companyRole?.permissions ?? []).filter((permission) => !WMS_MAPPED_RIGHTS.has(permission.startsWith('portal:work:') ? permission : `portal:work:${permission}`)),
          ])]
          if (!companyRole) {
            try {
              companyRole = await createBackendCompanyRole(token, { key, name: role.label, description: role.description ?? '', permissions })
              if (companyRole?.key) rolesByKey.set(String(companyRole.key).toLowerCase(), companyRole)
            } catch (createError) {
              failures.push(`${role.label}: ${createError instanceof Error ? createError.message : 'WMS role creation failed.'}`)
              continue
            }
          } else {
            try {
              if (companyRole.name !== role.label || (companyRole.description ?? '') !== (role.description ?? '')) {
                companyRole = await patchBackendCompanyRole(token, companyRole.id, companyRole.version, { name: role.label, description: role.description ?? '', everyone: companyRole.everyone, allPermissions: companyRole.allPermissions })
                if (!companyRole?.version) throw new Error('WMS did not return the updated role version; permissions were not changed.')
                rolesByKey.set(key, companyRole)
              }
              if (!companyRole.allPermissions && JSON.stringify([...(companyRole.permissions ?? [])].sort()) !== JSON.stringify([...permissions].sort())) {
                companyRole = await setBackendCompanyRolePermissions(token, companyRole.id, companyRole.version, permissions)
                if (!companyRole?.version) throw new Error('WMS did not return the updated role version.')
                rolesByKey.set(key, companyRole)
              }
            } catch (updateError) {
              failures.push(`${role.label}: ${updateError instanceof Error ? updateError.message : 'WMS role update failed.'}`)
            }
          }
        }
        // Always reload after writes, including partial failures. Assignment uses
        // this backend response (and its generated id), never the local draft.
        const refreshedRoles = await listBackendCompanyRoles(token)
        setBackendRoles(refreshedRoles)
        if (failures.length) {
          setError(`Some role changes were not saved: ${failures.join('; ')}`)
          return
        }
        const removedRoles = savedRoles.filter((previous) => !roles.some((role) => companyRoleKey(role) === String(previous.id).toLowerCase().replace(/-/g, '_')))
        for (const previous of removedRoles) {
          const retiring = refreshedRoles.find((item) => item.key === String(previous.id).toLowerCase().replace(/-/g, '_'))
          if (!retiring?.id) continue
          try { await retireBackendCompanyRole(token, retiring.id) }
          catch (retireError) { failures.push(`${retiring.name}: ${retireError instanceof Error ? retireError.message : 'WMS role could not be retired.'}`) }
        }
        setBackendRoles(await listBackendCompanyRoles(token))
        if (failures.length) {
          setError(`Some role changes were not saved: ${failures.join('; ')}`)
          return
        }
        await setBackendRoleLevels(token, [...levels].sort((a, b) => a.level - b.level).map((level) => ({
          name: level.label,
          roles: roles.filter((role) => role.level === level.level).map((role) => role.label),
        })).filter((level) => level.roles.length > 0))
      } else {
        await saveRoleHierarchy(user.uid, levels, roles)
      }
      if (!token) {
        setOrgStructureOptimistic({
          ...org,
          roleHierarchy: roles,
          hierarchyLevels: levels,
        })
      }
      if (onboarding) {
        // Hand off to flow authoring — the next gated onboarding step.
        navigate('/admin/workflows/new?onboarding=1', { replace: true })
        return
      }
      setSaved(true)
      if (backendMode && unsupportedGrants.length) {
        setError(`WMS roles were saved, but these UI permissions have no documented WMS mapping and were not applied: ${unsupportedGrants.join(', ')}.`)
      }
      setTimeout(() => setSaved(false), 2500)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the hierarchy.')
    } finally {
      setSaving(false)
    }
  }

  function applyStarter() {
    setLevels(seeded.levels)
    setRoles(seeded.roles)
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-md shadow-purple-900/30">
            <ShieldCheck size={18} />
          </span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-fg">Roles &amp; access</h1>
            <p className="text-xs text-fg-subtle">
              Define your authority levels and what each role can touch. Higher levels inherit lower
              levels&rsquo; access.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!roles.length && (
            <button
              type="button"
              onClick={applyStarter}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-fill-2 px-3 py-2 text-sm text-fg-muted transition hover:bg-fill-3 hover:text-fg"
            >
              <Sparkles size={14} /> Suggest a starter
            </button>
          )}
          {onboarding && (
            <button
              type="button"
              onClick={() => navigate('/admin/workflows/new?onboarding=1', { replace: true })}
              className="text-sm text-fg-subtle transition hover:text-fg"
            >
              Skip for now
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-gradient px-4 py-2 text-sm font-medium text-white shadow-md shadow-purple-900/30 transition hover-brand-gradient disabled:opacity-60"
          >
            {onboarding ? <ArrowRight size={15} /> : <Save size={15} />}{' '}
            {saving ? 'Saving…' : onboarding ? 'Save & continue' : saved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-tone-danger-bd bg-tone-danger-bg px-4 py-3 text-sm text-tone-danger-fg">
          {error}
        </div>
      )}

      <div className="space-y-8">
        <section>
          <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-subtle">
            Hierarchy
          </h2>
          <RoleHierarchyBuilder
            levels={levels}
            roles={roles}
            onChangeLevels={setLevels}
            onChangeRoles={setRoles}
          />
        </section>

        {roles.length > 0 && (
          <section>
            <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-subtle">
              Module access
            </h2>
            <ModuleAccessGrid roles={roles} onChange={setRoles} />
          </section>
        )}

        {!onboarding && savedRoles.length > 0 && (users.length > 0 || backendMode) && (
          <section>
            <h2 className="mb-1 flex items-center gap-1.5 text-sm font-medium uppercase tracking-wider text-fg-subtle">
              <Users size={14} /> Members
            </h2>
            <p className="mb-3 text-xs text-fg-subtle">
              Assign people to each role. A person also inherits every lower-authority role&rsquo;s
              access. {savedRoles.length !== roles.length && 'Save the hierarchy above to assign members to new roles.'}
            </p>
            <div className="space-y-3 rounded-2xl border border-line bg-card p-5">
              {[...savedRoles]
                .sort((a, b) => a.level - b.level || a.order - b.order)
                .map((role) => {
                  const backendRole = backendRoles.find((item) => item.key === role.id || item.key === role.id.replace(/-/g, '_') || item.id === role.id)
                  const holders = backendMode
                    ? (backendRole ? backendHolders[backendRole.id] ?? [] : [])
                    : users.filter((u) => (u.roleIds ?? []).includes(role.id)).map((u) => u.uid)
                  return (
                    <div
                      key={role.id}
                      className="flex flex-col gap-2 border-b border-line-subtle pb-3 last:border-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 sm:w-44 sm:shrink-0">
                        <div className="truncate text-sm font-medium text-fg">{role.label}</div>
                        <div className="text-[11px] text-fg-subtle">Level {role.level}</div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <UserPicker
                          mode="multi"
                          value={holders}
                          onChange={(v) => void saveRoleMembers(role.id, v)}
                          placeholder={`Add people to ${role.label}`}
                        />
                      </div>
                    </div>
                  )
                })}
            </div>
          </section>
        )}
      </div>

      <div className="mt-8 flex justify-end">
        <button
          type="button"
          onClick={() => navigate('/admin/config')}
          className="text-xs text-fg-subtle transition hover:text-fg"
        >
          Back to config
        </button>
      </div>
    </div>
  )
}
