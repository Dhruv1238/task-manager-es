import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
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
import { createBackendCompanyRole, formatBackendRoleError, listBackendCompanyRoleHolders, listBackendCompanyRoles, listBackendPermissions, listBackendRoleLevels, patchBackendCompanyRole, retireBackendCompanyRole, setBackendCompanyRoleHolder, setBackendCompanyRolePermissions, setBackendRoleLevels } from '../lib/backendApi'
import type { BackendCompanyRole, BackendPermission, BackendRoleLevel } from '../lib/backendApi'
import type { HierarchyLevel, ModuleGrant, RoleDef } from '../types/v2'
import { BACKEND_MODULE_RIGHTS } from '../lib/backendPermissions'
import { buildWmsRolePermissionList, findDuplicateBackendHierarchyKeys, findUnresolvedWmsHierarchyEntries, mapWmsCompanyRoles, normalizeWmsCompanyRoleKey, serializeBackendHierarchy, serializeWmsHierarchyDraft, supportedWmsPermissionMap, validateWmsCompanyRoleDrafts, wmsHierarchySaveDecision, wmsRolePermissionsChanged } from '../lib/wmsRoleMapping'

const WMS_MODULE_RIGHTS = BACKEND_MODULE_RIGHTS

function companyRoleKey(role: RoleDef): string {
  return role.backendRoleId ? role.id : normalizeWmsCompanyRoleKey(role.label)
}

function matchingCompanyRole(companyRoles: BackendCompanyRole[], localRole: RoleDef) {
  return localRole.backendRoleId
    ? companyRoles.find((role) => role.id === localRole.backendRoleId)
    : undefined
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
  const [backendReady, setBackendReady] = useState(false)
  const [backendPermissions, setBackendPermissions] = useState<BackendPermission[]>([])
  const [backendHolders, setBackendHolders] = useState<Record<string, string[]>>({})
  const [backendLevels, setBackendLevels] = useState<BackendRoleLevel[]>([])
  const pendingCreateKeys = useRef(new Map<string, string>())
  const initialHierarchyDraft = useRef<string | null>(null)

  // Membership is assigned against the PERSISTED roles (a stable id must exist on
  // a user's roleIds), independent of the in-progress hierarchy edit above.
  const savedRoles = useMemo(() => backendMode
    ? mapWmsCompanyRoles(backendRoles, backendLevels, {}, [])
    : org.roleHierarchy ?? [], [backendMode, backendRoles, backendLevels, org.roleHierarchy])

  // Add/remove members for one role by rewriting each affected user's roleIds.
  // useAllUsers is a live snapshot, so the lists refresh on commit.
  async function saveRoleMembers(roleId: string, nextUids: string[]) {
    if (!user) return
    const token = localStorage.getItem('es_access_token')
    if (token) {
      const companyRole = backendRoles.find((role) => role.key === roleId || role.id === roleId)
      if (!companyRole?.id) { setError(`This role has not been saved to WMS yet. Save the role definitions before assigning members.`); return }
      if (companyRole.everyone) { setError('The everyone role applies automatically and cannot be assigned to individual members.'); return }
      const current = backendHolders[companyRole.id] ?? []
      const next = new Set(nextUids)
      try {
        for (const uid of nextUids.filter((value) => !current.includes(value))) await setBackendCompanyRoleHolder(token, companyRole.id, uid, true)
        for (const uid of current.filter((value) => !next.has(value))) await setBackendCompanyRoleHolder(token, companyRole.id, uid, false)
        const refreshed = (await listBackendCompanyRoleHolders(token, companyRole.id)).map((holder) => holder.userId)
        setBackendHolders((prev) => ({ ...prev, [companyRole.id]: refreshed }))
        setError(null)
      } catch (saveError) {
        try {
          const refreshed = (await listBackendCompanyRoleHolders(token, companyRole.id)).map((holder) => holder.userId)
          setBackendHolders((prev) => ({ ...prev, [companyRole.id]: refreshed }))
        } catch { /* Preserve the last known holders while reporting the failed operation. */ }
        setError(formatBackendRoleError(saveError))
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

  const seeded = useMemo(() => backendMode ? { levels: [], roles: [] } : starterHierarchy(org), [backendMode, org])
  const [levelDraft, setLevelDraft] = useState<HierarchyLevel[] | null>(null)
  const [roleDraft, setRoleDraft] = useState<RoleDef[] | null>(null)
  const levels = levelDraft ?? (backendMode ? [] : org.hierarchyLevels ?? seeded.levels)
  const roles = roleDraft ?? (backendMode ? [] : org.roleHierarchy ?? seeded.roles)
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
  const unresolvedHierarchyEntries = useMemo(
    () => backendMode ? findUnresolvedWmsHierarchyEntries(backendLevels, backendRoles) : [],
    [backendMode, backendLevels, backendRoles],
  )
  const hierarchyWarning = unresolvedHierarchyEntries.length
    ? `WMS hierarchy contains unrecognized role key${unresolvedHierarchyEntries.length === 1 ? '' : 's'}: ${unresolvedHierarchyEntries.map((entry) => `“${entry.roleKey}” in ${entry.levelName}`).join(', ')}. The hierarchy is preserved and cannot be changed until these keys are resolved in WMS.`
    : null
  const supportedPermissionKeys = useMemo(
    () => supportedWmsPermissionMap(WMS_MODULE_RIGHTS, backendPermissions),
    [backendPermissions],
  )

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
        const mappedRoles = mapWmsCompanyRoles(companyRoles, roleLevels, WMS_MODULE_RIGHTS, catalog)
        const mappedLevels = roleLevels.map((level, index) => ({ level: level.level ?? index + 1, label: level.name }))
        setRoles(mappedRoles)
        setLevels(mappedLevels)
        initialHierarchyDraft.current = serializeWmsHierarchyDraft(mappedLevels, mappedRoles)
        const unresolved = findUnresolvedWmsHierarchyEntries(roleLevels, companyRoles)
        if (unresolved.length) setError(`WMS hierarchy contains unrecognized role key${unresolved.length === 1 ? '' : 's'}: ${unresolved.map((entry) => `“${entry.roleKey}” in ${entry.levelName}`).join(', ')}. The hierarchy is preserved and cannot be changed until these keys are resolved in WMS.`)
        setBackendReady(true)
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
      if (token) {
        if (!backendReady) throw new Error('WMS company roles did not load. Reload the page before saving role definitions.')
        const hierarchyDecision = wmsHierarchySaveDecision(initialHierarchyDraft.current, serializeWmsHierarchyDraft(levels, roles), unresolvedHierarchyEntries.length)
        if (hierarchyDecision.blocked) {
          throw new Error(hierarchyWarning ?? 'The WMS hierarchy contains unresolved role keys and cannot be safely changed.')
        }
        for (const role of roles) {
          const existingRole = matchingCompanyRole(backendRoles, role)
          if (existingRole?.allPermissions) {
            const allMapped = Object.entries(supportedPermissionKeys).every(([module, operations]) =>
              Object.keys(operations).every((op) => role.moduleGrants?.[module]?.[op as keyof ModuleGrant] === true))
            if (!allMapped) {
              throw new Error(`“${role.label}” has allPermissions=true. Its work permissions cannot be narrowed through this matrix.`)
            }
          }
        }

        // Read immediately before saving so a prior successful/ambiguous request is
        // discovered by its stable WMS key instead of being created a second time.
        const existing = await listBackendCompanyRoles(token)
        const roleValidation = validateWmsCompanyRoleDrafts(roles, existing)
        if (roleValidation) throw new Error(roleValidation)
        const currentHierarchyDuplicates = findDuplicateBackendHierarchyKeys(backendLevels)
        if (currentHierarchyDuplicates.length) {
          throw new Error(`The saved WMS hierarchy contains duplicate role keys: ${currentHierarchyDuplicates.join(', ')}. Resolve them before changing role definitions.`)
        }
        const plannedRoleKeys = new Map(roles.map((role) => {
          const persisted = matchingCompanyRole(existing, role)
          return [role.id, persisted?.key ?? companyRoleKey(role)] as const
        }))
        const plannedHierarchy = hierarchyDecision.save
          ? serializeBackendHierarchy(levels, roles, plannedRoleKeys)
          : null
        const duplicateHierarchyKeys = plannedHierarchy ? findDuplicateBackendHierarchyKeys(plannedHierarchy) : []
        if (duplicateHierarchyKeys.length) {
          throw new Error(`The hierarchy contains duplicate WMS role key${duplicateHierarchyKeys.length === 1 ? '' : 's'}: ${duplicateHierarchyKeys.join(', ')}.`)
        }
        const failures: string[] = []
        const createdByDraftId = new Map<string, BackendCompanyRole>()
        for (const role of roles) {
          const key = companyRoleKey(role)
          let companyRole = matchingCompanyRole(existing, role)
          const permissions = buildWmsRolePermissionList(role, companyRole?.permissions ?? [], WMS_MODULE_RIGHTS, backendPermissions)
          if (!companyRole) {
            try {
              const createInput = { key, name: role.label, description: role.description ?? '', permissions }
              const actionKey = `${key}:${JSON.stringify(createInput)}`
              const idempotencyKey = pendingCreateKeys.current.get(actionKey) ?? crypto.randomUUID()
              pendingCreateKeys.current.set(actionKey, idempotencyKey)
              companyRole = await createBackendCompanyRole(token, createInput, idempotencyKey)
              const createdRoleId = companyRole.id
              const createdRoleKey = companyRole.key
              if (!createdRoleId || !createdRoleKey) throw new Error('WMS did not return the created role ID and key.')
              pendingCreateKeys.current.delete(actionKey)
              createdByDraftId.set(role.id, companyRole)
              setRoleDraft((current) => (current ?? roles).map((draft) => draft.id === role.id
                ? { ...draft, id: createdRoleKey, backendRoleId: createdRoleId }
                : draft))
            } catch (createError) {
              failures.push(`${role.label}: ${formatBackendRoleError(createError)}`)
              continue
            }
          } else {
            try {
              if (companyRole.name !== role.label || (companyRole.description ?? '') !== (role.description ?? '')) {
                companyRole = await patchBackendCompanyRole(token, companyRole.id, companyRole.version, { name: role.label, description: role.description ?? '', everyone: companyRole.everyone, allPermissions: companyRole.allPermissions })
                if (!companyRole?.version) throw new Error('WMS did not return the updated role version; permissions were not changed.')
              }
              if (!companyRole.allPermissions && wmsRolePermissionsChanged(companyRole.permissions ?? [], permissions, WMS_MODULE_RIGHTS, backendPermissions)) {
                companyRole = await setBackendCompanyRolePermissions(token, companyRole.id, companyRole.version, permissions)
                if (!companyRole?.version) throw new Error('WMS did not return the updated role version.')
              }
            } catch (updateError) {
              failures.push(`${role.label}: ${formatBackendRoleError(updateError)}`)
            }
          }
        }
        // Always reload after writes, including partial failures. Assignment uses
        // this backend response (and its generated id), never the local draft.
        const refreshedRoles = await listBackendCompanyRoles(token)
        setBackendRoles(refreshedRoles)
        const persistedDraftRoles = roles.map((role) => {
          const created = createdByDraftId.get(role.id)
          return created?.key ? { ...role, id: created.key, backendRoleId: created.id } : role
        })
        if (createdByDraftId.size) setRoleDraft(persistedDraftRoles)
        if (failures.length) {
          setError(`Some role changes were not saved: ${failures.join('; ')}`)
          return
        }
        const removedRoles = savedRoles.filter((previous) => !roles.some((role) => role.id === previous.id))
        for (const previous of removedRoles) {
          const retiring = refreshedRoles.find((item) => item.key === previous.id || item.id === previous.id)
          if (!retiring?.id) continue
          try { await retireBackendCompanyRole(token, retiring.id) }
          catch (retireError) { failures.push(`${retiring.name}: ${formatBackendRoleError(retireError)}`) }
        }
        setBackendRoles(await listBackendCompanyRoles(token))
        if (failures.length) {
          setError(`Some role changes were not saved: ${failures.join('; ')}`)
          return
        }
        if (hierarchyDecision.save) {
          const roleKeys = new Map<string, string>()
          for (const role of roles) {
            const savedRole = role.backendRoleId
              ? refreshedRoles.find((candidate) => candidate.id === role.backendRoleId)
              : createdByDraftId.get(role.id) ?? refreshedRoles.find((candidate) => candidate.key === companyRoleKey(role))
            if (savedRole?.key) roleKeys.set(role.id, savedRole.key)
          }
          const hierarchy = serializeBackendHierarchy(levels, roles, roleKeys)
          const duplicateKeys = findDuplicateBackendHierarchyKeys(hierarchy)
          if (duplicateKeys.length) throw new Error(`The hierarchy contains duplicate WMS role keys: ${duplicateKeys.join(', ')}.`)
          await setBackendRoleLevels(token, hierarchy)
        }
        initialHierarchyDraft.current = serializeWmsHierarchyDraft(levels, persistedDraftRoles)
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
      if (backendMode && hierarchyWarning) setError(hierarchyWarning)
      setTimeout(() => setSaved(false), 2500)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the hierarchy.')
    } finally {
      setSaving(false)
    }
  }

  function applyStarter() {
    if (backendMode) return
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
              {backendMode
                ? 'WMS role levels determine workflow eligibility. Direct company-role permissions determine access.'
                : <>Define your authority levels and what each role can touch. Higher levels inherit lower levels&rsquo; access.</>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!backendMode && !roles.length && (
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
            backendMode={backendMode}
          />
        </section>

        {roles.length > 0 && (
          <section>
            <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-subtle">
              Module access
            </h2>
            <ModuleAccessGrid roles={roles} onChange={setRoles} backendMode={backendMode} permissionKeys={backendMode ? supportedPermissionKeys : undefined} />
          </section>
        )}

        {!onboarding && savedRoles.length > 0 && (users.length > 0 || backendMode) && (
          <section>
            <h2 className="mb-1 flex items-center gap-1.5 text-sm font-medium uppercase tracking-wider text-fg-subtle">
              <Users size={14} /> Members
            </h2>
            <p className="mb-3 text-xs text-fg-subtle">
              {backendMode
                ? 'Assign people to explicit WMS company roles. The everyone role applies automatically; hierarchy levels do not grant permissions.'
                : <>Assign people to each role. A person also inherits every lower-authority role&rsquo;s access.</>}{' '}
              {savedRoles.length !== roles.length && 'Save the hierarchy above to assign members to new roles.'}
            </p>
            <div className="space-y-3 rounded-2xl border border-line bg-card p-5">
              {[...savedRoles]
                .sort((a, b) => a.level - b.level || a.order - b.order)
                .map((role) => {
                  const backendRole = backendRoles.find((item) => item.key === role.id || item.id === role.id)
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
                        <div className="text-[11px] text-fg-subtle">{role.level > 0 ? `Level ${role.level}` : 'Unranked'}</div>
                      </div>
                      <div className="min-w-0 flex-1">
                        {backendRole?.everyone ? (
                          <span className="text-xs text-fg-subtle">Automatically applies to everyone</span>
                        ) : (
                          <UserPicker
                            mode="multi"
                            value={holders}
                            onChange={(v) => void saveRoleMembers(role.id, v)}
                            placeholder={`Add people to ${role.label}`}
                          />
                        )}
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
